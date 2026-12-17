import { audit, getSetting, now, setSetting, type Env } from './core';
import { LISTS, campaignStage, type ListItem, type ListKey } from '../../shared/collections';
import { activityProgress, campaignActivities, campaignSpend } from '../../shared/campaigns';

// ── editable lists: campaign types and channels ──
const LIST_USE: Record<ListKey, { collection: string; field: string }> = {
  campaign_types: { collection: 'campaigns', field: 'type' },
  campaign_channels: { collection: 'touchpoints', field: 'channel' },
  product_categories: { collection: 'products', field: 'category' },
};
export const isListKey = (k: string): k is ListKey => k in LISTS;
export const getList = (env: Env, key: ListKey) => getSetting<ListItem[]>(env, `list:${key}`, LISTS[key].defaults);
export async function getLists(env: Env) {
  const out = {} as Record<ListKey, ListItem[]>;
  for (const k of Object.keys(LISTS) as ListKey[]) out[k] = await getList(env, k);
  return out;
}

// Renamed entries carry their records with them; removed entries leave records as they are, so nothing is lost.
export async function saveList(env: Env, actor: string, key: ListKey, input: { from?: string | null; name: string; colour: string }[]) {
  const old = await getList(env, key);
  const want = (Array.isArray(input) ? input : []).slice(0, 40).map(x => ({
    from: x.from && old.some(o => o.name === x.from) ? x.from : null,
    name: String(x.name || '').replace(/\s+/g, ' ').trim().slice(0, 60),
    colour: /^#[0-9a-f]{6}$/i.test(x.colour || '') ? x.colour.toUpperCase() : '#E4DFD8',
  })).filter(x => x.name);
  if (!want.length) throw new Error('Keep at least one entry.');
  const seen = new Set<string>();
  for (const x of want) {
    if (seen.has(x.name.toLowerCase())) throw new Error(`“${x.name}” is in the list twice. Rename one and save again.`);
    seen.add(x.name.toLowerCase());
  }
  const renames = want.filter(x => x.from && x.from !== x.name);
  let moved = 0;
  if (renames.length) {
    const use = LIST_USE[key];
    const { results } = await env.DB.prepare('SELECT id, data FROM records WHERE collection = ?').bind(use.collection).all<{ id: string; data: string }>();
    const stmts = [];
    for (const r of results) {
      const d = JSON.parse(r.data);
      const to = renames.find(x => String(d[use.field] || '').toLowerCase() === x.from!.toLowerCase());
      if (!to) continue;
      d[use.field] = to.name;
      stmts.push(env.DB.prepare('UPDATE records SET data = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(d), actor, now(), r.id));
    }
    for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
    moved = stmts.length;
  }
  const next: ListItem[] = want.map(x => ({ name: x.name, colour: x.colour }));
  await setSetting(env, `list:${key}`, next);
  return { items: next, moved };
}

// ── a touchpoint and its Planner task share one status ──
const touchFromTask = (taskStatus: string, current: string) =>
  taskStatus === 'completed' ? 'completed' : current === 'completed' ? 'in progress' : current;
const taskFromTouch = (touchStatus: string, current: string) =>
  touchStatus === 'completed' ? 'completed' : current === 'completed' ? 'in progress' : current;

async function setStatus(env: Env, id: string, status: string) {
  const row = await env.DB.prepare('SELECT data FROM records WHERE id = ?').bind(id).first<{ data: string }>();
  if (!row) return false;
  const d = JSON.parse(row.data);
  if (d.status === status) return false;
  d.status = status;
  await env.DB.prepare('UPDATE records SET data = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(d), now(), id).run();
  return true;
}

export async function syncTouchTask(env: Env, actor: string, collection: string, id: string, before: any, after: any) {
  if (before?.status === after.status) return null;
  if (collection === 'tasks') {
    const { results } = await env.DB.prepare("SELECT id, data FROM records WHERE collection = 'touchpoints' AND archived = 0 AND json_extract(data, '$.task') = ?").bind(id).all<any>();
    let n = 0;
    for (const r of results) { const d = JSON.parse(r.data); if (await setStatus(env, r.id, touchFromTask(after.status, d.status || 'planned'))) n++; }
    if (n) await audit(env, actor, 'automation', 'touchpoints', results[0].id, `Updated ${n} campaign touchpoint${n > 1 ? 's' : ''} to match the task “${after.title}”`);
    return null;
  }
  if (collection === 'touchpoints' && after.task) {
    const task = await env.DB.prepare("SELECT data FROM records WHERE id = ? AND collection = 'tasks' AND archived = 0").bind(after.task).first<{ data: string }>();
    if (!task) return null;
    const d = JSON.parse(task.data);
    if (await setStatus(env, after.task, taskFromTouch(after.status, d.status || 'not started'))) {
      await audit(env, actor, 'automation', 'tasks', after.task, `Task “${d.title}” updated to match its campaign touchpoint`);
      return 'The linked Planner task was updated too';
    }
  }
  return null;
}

// ── reading a campaign and everything linked to it ──
const out = (r: any) => ({ id: r.id, ...JSON.parse(r.data), _created_by: r.created_by, _updated_at: r.updated_at, _created_at: r.created_at });
async function linked(env: Env, collection: string, field: string, id: string) {
  const { results } = await env.DB.prepare(`SELECT * FROM records WHERE collection = ? AND archived = 0 AND json_extract(data, '$.${field}') = ?`).bind(collection, id).all<any>();
  return results.map(out);
}
export const normaliseCampaign = (d: any) => (d && 'status' in d ? { ...d, status: campaignStage(d.status) } : d);

export async function summary(env: Env, canTasks: boolean) {
  const q = (col: string, linkedOnly = true) => env.DB.prepare(`SELECT * FROM records WHERE collection = ? AND archived = 0${linkedOnly ? " AND json_extract(data, '$.campaign') IS NOT NULL" : ''}`).bind(col).all<any>();
  const [cs, ts, tks, ps, ss, cr, ex] = await Promise.all([q('campaigns', false), q('touchpoints'), q('tasks'), q('posts'), q('crm'), q('creators'), q('expenses')]);
  const [touches, tasks, posts, sends, creators, expenses] = [ts, tks, ps, ss, cr, ex].map(x => x.results.map(out));
  const of = (rows: any[], id: string) => rows.filter(r => r.campaign === id);
  return cs.results.map(r => {
    const c = normaliseCampaign(out(r));
    const tp = of(touches, c.id);
    const items = campaignActivities({ campaign: c, touchpoints: tp, tasks: of(tasks, c.id), posts: of(posts, c.id), sends: of(sends, c.id), creators: of(creators, c.id), expenses: of(expenses, c.id) })
      .filter(a => canTasks || a.collection !== 'tasks');
    const p = activityProgress(items);
    return { ...c, _progress: p.progress, _outstanding: p.outstanding, _overdue: p.overdue, _items: p.total, _touchpoints: tp.length, _tasksVisible: canTasks };
  });
}

export async function workspace(env: Env, id: string, see: (section: string) => boolean) {
  const row = await env.DB.prepare("SELECT * FROM records WHERE id = ? AND collection = 'campaigns' AND archived = 0").bind(id).first<any>();
  if (!row) return null;
  const campaign = normaliseCampaign(out(row));
  const [touchpoints, tasks, posts, sends, creators, expenses, launches] = await Promise.all([
    linked(env, 'touchpoints', 'campaign', id), linked(env, 'tasks', 'campaign', id), linked(env, 'posts', 'campaign', id),
    linked(env, 'crm', 'campaign', id), linked(env, 'creators', 'campaign', id), linked(env, 'expenses', 'campaign', id), linked(env, 'launches', 'campaign', id),
  ]);
  // records a touchpoint links to that sit outside this campaign still show their name and status
  const extra = async (col: string, key: string, have: any[]) => {
    const ids = [...new Set(touchpoints.map(t => t[key]).filter(x => x && !have.some(h => h.id === x)))];
    if (!ids.length) return have;
    const { results } = await env.DB.prepare(`SELECT * FROM records WHERE collection = ? AND archived = 0 AND id IN (${ids.map(() => '?').join(',')})`).bind(col, ...ids).all<any>();
    return [...have, ...results.map(r => ({ ...out(r), _elsewhere: true }))];
  };
  const [allTasks, allPosts, allSends, allCreators, allExpenses] = await Promise.all([
    extra('tasks', 'task', tasks), extra('posts', 'post', posts), extra('crm', 'send', sends), extra('creators', 'creator', creators), extra('expenses', 'expense', expenses),
  ]);
  const all = campaignActivities({ campaign, touchpoints, tasks: allTasks, posts: allPosts, sends: allSends, creators: allCreators, expenses: allExpenses });
  const activities = all.filter(a => see('planner') || a.collection !== 'tasks');
  const progress = activityProgress(activities);
  const budget = campaignSpend(campaign, all, allExpenses);
  const ids = [id, ...touchpoints.map(t => t.id), ...activities.map(a => a.id)].slice(0, 90);
  const { results: activity } = await env.DB.prepare(`SELECT a.id, a.action, a.entity_type, a.entity_id, a.summary, a.created_at, u.name AS actor_name FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
    WHERE a.entity_id IN (${ids.map(() => '?').join(',')}) ORDER BY a.id DESC LIMIT 12`).bind(...ids).all<any>();
  const hide = (section: string, rows: any[]) => (see(section) ? rows : []);
  return {
    campaign, touchpoints, activities, progress, activity, budget: see('finance') ? budget : { ...budget, other: [] },
    tasks: hide('planner', allTasks), posts: allPosts, sends: allSends, creators: allCreators, launches: hide('products', launches),
    expenses: hide('finance', allExpenses), canSee: { planner: see('planner'), finance: see('finance') },
  };
}
