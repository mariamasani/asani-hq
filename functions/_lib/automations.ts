import { audit, newId, type Env } from './core';

// Records that create their own Planner tasks. Each task stores how many days it sits
// from the anchor date, so moving a launch or campaign moves its open tasks with it.

type Step = { title: string; offset: number; category: string; anchor?: 'start' | 'end' };

const LAUNCH_STEPS: Step[] = [
  { title: 'Confirm production order and delivery date', offset: -90, category: 'product' },
  { title: 'Check compliance documents are in place', offset: -75, category: 'product' },
  { title: 'Book product photography', offset: -60, category: 'content' },
  { title: 'Build the influencer gifting list', offset: -45, category: 'campaign' },
  { title: 'Shopify product page ready (copy, images, price)', offset: -30, category: 'admin' },
  { title: 'Plan launch emails + SMS in Klaviyo', offset: -21, category: 'email' },
  { title: 'Stock arrives at the warehouse', offset: -21, category: 'product' },
  { title: 'Send influencer gifting', offset: -14, category: 'campaign' },
  { title: 'Launch social content scheduled', offset: -7, category: 'content' },
  { title: 'Launch day', offset: 0, category: 'launch' },
  { title: 'Launch results review', offset: 7, category: 'admin' },
];

const CAMPAIGN_STEPS: Step[] = [
  { title: 'Write the campaign brief', offset: -21, category: 'campaign' },
  { title: 'Creative assets ready', offset: -14, category: 'content' },
  { title: 'Email + SMS planned and built', offset: -10, category: 'email' },
  { title: 'Social content scheduled', offset: -5, category: 'content' },
  { title: 'Campaign goes live', offset: 0, category: 'campaign' },
  { title: 'Record campaign results', offset: 3, category: 'admin', anchor: 'end' },
];

const addDays = (date: string, n: number) => { const d = new Date(date.slice(0, 10) + 'T09:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString(); };

async function createSteps(env: Env, actor: string, steps: Step[], anchors: { start: string; end?: string }, link: Record<string, any>, from: string) {
  const stmts = [];
  for (const s of steps) {
    const anchor = s.anchor === 'end' ? anchors.end || anchors.start : anchors.start;
    // steps that would already be in the past land on today instead of showing up overdue
    const today = new Date(); today.setUTCHours(9, 0, 0, 0);
    let due = addDays(anchor, s.offset); if (due < today.toISOString()) due = today.toISOString();
    const data = { title: s.title, status: 'not started', priority: s.offset === 0 ? 'high' : 'normal', category: s.category, due,
      assignee: actor, ...link, auto_from: from, offset_days: s.offset, anchor: s.anchor || 'start' };
    stmts.push(env.DB.prepare('INSERT INTO records (id, collection, data, created_by, updated_by) VALUES (?,?,?,?,?)').bind(newId('task'), 'tasks', JSON.stringify(data), actor, actor));
  }
  if (stmts.length) await env.DB.batch(stmts);
  return stmts.length;
}

// move open generated tasks when the anchor date changes
async function shiftSteps(env: Env, linkKey: string, id: string, anchors: { start?: string; end?: string }, from: string) {
  const { results } = await env.DB.prepare("SELECT id, data FROM records WHERE collection = 'tasks' AND archived = 0 AND json_extract(data, '$.' || ?) = ? AND json_extract(data, '$.auto_from') = ? AND json_extract(data, '$.offset_days') IS NOT NULL")
    .bind(linkKey, id, from).all<{ id: string; data: string }>();
  let moved = 0;
  for (const r of results) {
    const d = JSON.parse(r.data);
    if (d.status === 'completed') continue;
    const anchor = d.anchor === 'end' ? anchors.end || anchors.start : anchors.start;
    if (!anchor) continue;
    const due = addDays(anchor, Number(d.offset_days));
    if (due === d.due) continue;
    d.due = due;
    await env.DB.prepare("UPDATE records SET data = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").bind(JSON.stringify(d), r.id).run();
    moved++;
  }
  return moved;
}

export async function afterCreate(env: Env, actor: string, collection: string, id: string, data: Record<string, any>) {
  if (collection === 'launches' && data.target) {
    const n = await createSteps(env, actor, LAUNCH_STEPS, { start: data.target }, { launch: id, product: data.product || null, campaign: data.campaign || null }, 'launch plan');
    await audit(env, actor, 'automation', 'tasks', id, `Created ${n} launch tasks for “${data.name}”`);
    return `${n} launch tasks added to the Planner`;
  }
  if (collection === 'campaigns' && data.make_tasks && data.start) {
    const n = await createSteps(env, actor, CAMPAIGN_STEPS, { start: data.start, end: data.end }, { campaign: id }, 'campaign');
    await audit(env, actor, 'automation', 'tasks', id, `Created ${n} campaign tasks for “${data.name}”`);
    return `${n} campaign tasks added to the Planner`;
  }
  return null;
}

export async function afterUpdate(env: Env, actor: string, collection: string, id: string, before: Record<string, any>, after: Record<string, any>) {
  if (collection === 'launches' && after.target && before.target !== after.target) {
    const n = await shiftSteps(env, 'launch', id, { start: after.target }, 'launch plan');
    if (n) await audit(env, actor, 'automation', 'tasks', id, `Moved ${n} launch tasks to fit the new launch date`);
    return n ? `${n} launch tasks moved to fit the new date` : null;
  }
  if (collection === 'campaigns') {
    if (after.make_tasks && !before.make_tasks && after.start) return afterCreate(env, actor, collection, id, after);
    if ((before.start !== after.start || before.end !== after.end) && after.start) {
      const n = await shiftSteps(env, 'campaign', id, { start: after.start, end: after.end }, 'campaign');
      if (n) await audit(env, actor, 'automation', 'tasks', id, `Moved ${n} campaign tasks to fit the new dates`);
      return n ? `${n} campaign tasks moved to fit the new dates` : null;
    }
  }
  return null;
}
