// Campaign maths shared by the server and the page, so progress, budget and timing read the same everywhere.
import { campaignStage, type ListItem } from './collections';

type Row = Record<string, any>;

// A touchpoint with a Planner task follows that task: the task is the one record of the work.
export const touchDone = (t: Row, tasks: Row[] = []) => {
  const task = t.task ? tasks.find(x => x.id === t.task) : null;
  return task ? task.status === 'completed' : t.status === 'completed';
};

// Progress counts each piece of work once: every campaign task, plus touchpoints that have no task of their own.
export function campaignProgress(tasks: Row[], touchpoints: Row[]) {
  const linked = new Set(touchpoints.map(t => t.task).filter(Boolean));
  const items = [...tasks.map(t => ({ done: t.status === 'completed', due: t.due })),
    ...touchpoints.filter(t => !t.task || !tasks.some(x => x.id === t.task)).map(t => ({ done: t.status === 'completed', due: t.due }))];
  const done = items.filter(i => i.done).length;
  const today = new Date().toISOString().slice(0, 10);
  return {
    total: items.length, done, outstanding: items.length - done,
    overdue: items.filter(i => !i.done && i.due && String(i.due).slice(0, 10) < today).length,
    progress: items.length ? done / items.length : null,
    linkedTasks: linked.size,
  };
}

// Allocated is the budget. Actual is what was really spent: a touchpoint's linked expense (or its own actual cost),
// plus campaign expenses no touchpoint points at, so nothing is counted twice.
export function budgetSummary(campaign: Row, touchpoints: Row[], expenses: Row[]) {
  const n = (v: any) => (typeof v === 'number' && isFinite(v) ? v : Number(v) || 0);
  const byId = new Map(expenses.map(e => [e.id, e]));
  const claimed = new Set<string>();
  let actual = 0, estimated = 0, anyEstimate = false;
  const lines = touchpoints.map(t => {
    const exp = t.expense ? byId.get(t.expense) : null;
    if (exp) claimed.add(exp.id);
    const act = exp ? n(exp.amount) : t.actual_cost != null ? n(t.actual_cost) : null;
    if (t.est_cost != null) { estimated += n(t.est_cost); anyEstimate = true; }
    if (act != null) actual += act;
    return { id: t.id, title: t.title, channel: t.channel || null, estimated: t.est_cost ?? null, actual: act, fromExpense: !!exp };
  }).filter(l => l.estimated != null || l.actual != null);
  const other = expenses.filter(e => !claimed.has(e.id));
  actual += other.reduce((a, e) => a + n(e.amount), 0);
  const allocated = campaign.budget != null && campaign.budget !== '' ? n(campaign.budget) : null;
  const r = (x: number) => Math.round(x * 100) / 100;
  return {
    allocated, estimated: anyEstimate ? r(estimated) : null, actual: r(actual),
    remaining: allocated != null ? r(allocated - actual) : null,
    lines, expenses: other.map(e => ({ id: e.id, name: e.name, amount: n(e.amount), date: e.date || null })),
  };
}

// before / during / after the campaign's dates
export type Phase = 'before' | 'during' | 'after' | 'undated';
export function phaseOf(date: string | null | undefined, start?: string | null, end?: string | null): Phase {
  if (!date) return 'undated';
  const d = String(date).slice(0, 10);
  if (start && d < String(start).slice(0, 10)) return 'before';
  const last = end || start;
  if (last && d > String(last).slice(0, 10)) return 'after';
  return start ? 'during' : 'undated';
}
export const PHASE_LABEL: Record<Phase, string> = { before: 'Before launch', during: 'During the campaign', after: 'After', undated: 'No date yet' };

// stage counts for the page header
export function stageCounts(campaigns: Row[]) {
  const c = { planning: 0, upcoming: 0, active: 0, completed: 0 } as Record<string, number>;
  for (const x of campaigns) c[campaignStage(x.status)]++;
  return c;
}

export const colourOf = (list: ListItem[] | undefined, name?: string | null) =>
  (name && list?.find(i => i.name.toLowerCase() === String(name).toLowerCase())?.colour) || '#E4DFD8';

// what a channel name most likely creates elsewhere in HQ, so a touchpoint links to the right record type
export function channelKind(name?: string | null): 'post' | 'send' | 'creator' | null {
  const s = String(name || '').toLowerCase();
  if (/social|instagram|tiktok|content/.test(s)) return 'post';
  if (/email|sms|klaviyo/.test(s)) return 'send';
  if (/influencer|\bpr\b|press|creator/.test(s)) return 'creator';
  return null;
}

// a copy of a touchpoint: same plan, but it does not take over the original's post, send, task or expense
export function duplicateTouchpoint(t: Row) {
  const out: Row = {};
  for (const k of ['campaign', 'channel', 'description', 'due', 'owner', 'milestone', 'link', 'est_cost', 'notes', 'creator']) if (t[k] != null) out[k] = t[k];
  out.title = `${t.title} (copy)`;
  out.status = 'planned';
  return out;
}

// ROAS only from figures someone has entered or confirmed
export const roas = (revenue?: number | null, spend?: number | null) => (revenue != null && spend ? Math.round((revenue / spend) * 100) / 100 : null);


// ═══ the Activity list: everything linked to a campaign, from wherever it lives in HQ ═══
// Posts, email/SMS sends, influencer & PR contacts, Planner tasks and ad-spend expenses keep their own records;
// a manual activity (a touchpoint) that links one of them is folded into it, so each piece of work is listed once
// and opens its own record. A touchpoint holds the activity's estimated and actual cost, and its Finance expense.
export type ActivityGroup = 'social' | 'email' | 'influencer' | 'paid' | 'other' | 'tasks';
export const ACTIVITY_GROUPS: { key: ActivityGroup; label: string }[] = [
  { key: 'social', label: 'Social' }, { key: 'email', label: 'Email & SMS' }, { key: 'influencer', label: 'Influencer & PR' },
  { key: 'paid', label: 'Paid ads' }, { key: 'other', label: 'Other' }, { key: 'tasks', label: 'Tasks' },
];
export type Activity = {
  key: string; id: string; collection: 'posts' | 'crm' | 'creators' | 'touchpoints' | 'tasks' | 'expenses';
  group: ActivityGroup; kind: string; title: string; date: string | null; status: string | null; done: boolean;
  thumb: string | null; owner: string | null; channel: string | null; milestone: boolean;
  estimated: number | null; actual: number | null; expense: string | null; touch: string | null; elsewhere?: boolean;
};
const PAID = /paid|\bads?\b|advert|meta ads|google ads|ppc|sponsor|boost/i;
export function groupOfChannel(name?: string | null): ActivityGroup {
  const k = channelKind(name);
  if (PAID.test(String(name || ''))) return 'paid';
  return k === 'post' ? 'social' : k === 'send' ? 'email' : k === 'creator' ? 'influencer' : 'other';
}
const DONE: Record<string, (s: string) => boolean> = {
  posts: s => s === 'published', crm: s => s === 'sent', creators: s => s === 'posted' || s === 'no post', tasks: s => s === 'completed',
};
const num = (v: any) => (v === '' || v == null || !isFinite(Number(v)) ? null : Number(v));

export function campaignActivities(w: { campaign: Row; touchpoints: Row[]; tasks: Row[]; posts: Row[]; sends: Row[]; creators: Row[]; expenses: Row[] }): Activity[] {
  const cid = w.campaign.id;
  const exp = new Map(w.expenses.map(e => [e.id, e]));
  const wrapOf = (field: string, id: string) => w.touchpoints.find(t => t[field] === id);
  const used = new Set<string>();       // touchpoints folded into a record
  const usedTasks = new Set<string>();  // tasks a touchpoint already stands for
  const costs = (t?: Row | null, fallbackEst: number | null = null) => {
    const e = t?.expense ? exp.get(t.expense) : null;
    return { estimated: num(t?.est_cost) ?? fallbackEst, actual: e ? num(e.amount) : num(t?.actual_cost), expense: e ? e.id : null };
  };
  const base = (collection: Activity['collection'], r: Row, t: Row | undefined, extra: Partial<Activity>): Activity => {
    if (t) { used.add(t.id); if (t.task) usedTasks.add(t.task); }
    const status = r.status || null;
    return { key: `${collection}:${r.id}`, id: r.id, collection, group: 'other', kind: collection, title: r.title || r.name || 'Untitled', date: null, status,
      done: !!status && !!DONE[collection]?.(status), thumb: null, owner: r.owner || r.assignee || t?.owner || null, channel: t?.channel || null,
      milestone: !!t?.milestone, touch: t?.id || null, elsewhere: r.campaign !== cid || undefined, ...costs(t), ...extra } as Activity;
  };
  // records that point at the campaign, plus those a touchpoint points at from elsewhere
  const pick = (rows: Row[], field: string) => rows.filter(r => r.campaign === cid || w.touchpoints.some(t => t[field] === r.id));
  const out: Activity[] = [
    ...pick(w.posts, 'post').map(p => base('posts', p, wrapOf('post', p.id), { group: 'social', kind: 'post', date: p.date || p.published_at || null, thumb: p.image || p.asset || null })),
    ...pick(w.sends, 'send').map(s => base('crm', s, wrapOf('send', s.id), { group: 'email', kind: s.channel === 'sms' ? 'sms' : 'email', date: s.send_at || null })),
    ...pick(w.creators, 'creator').map(c => { const t = wrapOf('creator', c.id);
      return base('creators', c, t, { group: 'influencer', kind: 'influencer', date: c.delivered_on || c.contacted_on || t?.due || null, ...costs(t, num(c.cost)) }); }),
  ];
  for (const t of w.touchpoints) {
    if (used.has(t.id)) continue;
    const task = t.task ? w.tasks.find(x => x.id === t.task) : null;
    if (task) usedTasks.add(task.id);
    const done = task ? task.status === 'completed' : t.status === 'completed';
    out.push({ key: `touchpoints:${t.id}`, id: t.id, collection: 'touchpoints', group: groupOfChannel(t.channel), kind: 'activity', title: t.title || 'Untitled', date: t.due || null,
      status: done ? 'completed' : t.status || 'planned', done, thumb: null, owner: t.owner || null, channel: t.channel || null, milestone: !!t.milestone, touch: t.id, ...costs(t) });
  }
  for (const k of w.tasks) if (!usedTasks.has(k.id) && k.campaign === cid)
    out.push(base('tasks', k, undefined, { group: 'tasks', kind: 'task', date: k.due || null }));
  // ad spend logged in Finance against the campaign, that no activity already accounts for
  const claimed = new Set(out.map(a => a.expense).filter(Boolean));
  for (const e of w.expenses) if (e.campaign === cid && !claimed.has(e.id) && /advertis/i.test(e.category || ''))
    out.push({ key: `expenses:${e.id}`, id: e.id, collection: 'expenses', group: 'paid', kind: 'ad spend', title: e.name || 'Ad spend', date: e.date || null, status: 'spent', done: true,
      thumb: null, owner: null, channel: null, milestone: false, estimated: null, actual: num(e.amount), expense: e.id, touch: null });
  return out.sort((a, b) => String(a.date || '￿').localeCompare(String(b.date || '￿')) || a.title.localeCompare(b.title));
}

// progress counts the work: everything but money already spent
export function activityProgress(items: Activity[], today = new Date().toISOString().slice(0, 10)) {
  const work = items.filter(a => a.collection !== 'expenses');
  const done = work.filter(a => a.done).length;
  return { total: work.length, done, outstanding: work.length - done, overdue: work.filter(a => !a.done && a.date && String(a.date).slice(0, 10) < today).length,
    progress: work.length ? done / work.length : null };
}

// Estimated is the sum of activity estimates. Actual is what was really spent: each activity's Finance expense (or its own
// actual cost), plus campaign expenses no activity accounts for, so nothing counts twice. Remaining is the budget less actual.
export function campaignSpend(campaign: Row, items: Activity[], expenses: Row[]) {
  const r = (x: number) => Math.round(x * 100) / 100;
  const claimed = new Set(items.map(a => a.expense).filter(Boolean));
  const other = expenses.filter(e => e.campaign === campaign.id && !claimed.has(e.id));
  const est = items.filter(a => a.estimated != null);
  const actual = items.reduce((s, a) => s + (a.actual || 0), 0) + other.reduce((s, e) => s + (num(e.amount) || 0), 0);
  const allocated = num(campaign.budget);
  return {
    allocated, estimated: est.length ? r(est.reduce((s, a) => s + (a.estimated || 0), 0)) : null, actual: r(actual),
    remaining: allocated != null ? r(allocated - actual) : null,
    fromFinance: r(items.filter(a => a.expense).reduce((s, a) => s + (a.actual || 0), 0) + other.reduce((s, e) => s + (num(e.amount) || 0), 0)),
    other: other.map(e => ({ id: e.id, name: e.name, amount: num(e.amount) || 0, date: e.date || null })),
  };
}

export const roi = (revenue?: number | null, spend?: number | null) => (revenue != null && spend ? Math.round(((revenue - spend) / spend) * 1000) / 10 : null);
