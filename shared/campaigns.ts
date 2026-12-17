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

// ── Campaign reporting: every piece of content that went into a campaign, its live link and its results.
// Figures come only from what's recorded or reported: an Instagram post's insights once it's matched, a send's
// Klaviyo report once its campaign ID is on it, and what was noted on an influencer. Nothing is estimated.
const sumOf = (xs: (number | null | undefined)[]) => { const v = xs.filter((x): x is number => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
const num = (v: any) => (typeof v === 'number' && isFinite(v) ? v : v != null && v !== '' && isFinite(Number(v)) ? Number(v) : null);

export function campaignReport(input: { posts: Row[]; sends: Row[]; creators: Row[]; media: Row[]; klaviyo: Row[] | null; igConnected: boolean; klaviyoConnected: boolean }) {
  const mediaByPost = new Map(input.media.filter(m => m.post_id).map(m => [m.post_id, m]));
  const influencers = input.creators.map(r => ({
    id: r.id, name: r.name || 'Contact', handle: r.handle || null, platform: r.platform || null, status: r.status || null,
    gifted: r.gifting || null, products: Array.isArray(r.products_sent) ? r.products_sent : [], delivered_on: r.delivered_on || null,
    live: r.content_link || null, audience: num(r.audience), engagement: num(r.engagement), cost: num(r.cost), results: r.results || null,
  }));
  const content = input.posts.map(p => {
    const m = mediaByPost.get(p.id), ins = m?.insights || {};
    const pick = (k: string, alt?: any) => num(ins[k] ?? alt);
    return {
      id: p.id, title: p.title || 'Untitled post', status: p.status || null, format: p.format || null, date: (p.status === 'published' && p.published_at) || p.date || m?.timestamp || null,
      live: m?.permalink || p.permalink || null, image: m?.image || null, matched: !!m,
      reach: m ? pick('reach') : null, views: m ? pick('views') : null, likes: m ? pick('likes', m.likes) : null, comments: m ? pick('comments', m.comments) : null,
      shares: m ? pick('shares') : null, saves: m ? pick('saved', ins.saves) : null, interactions: m ? num(m.interactions ?? ins.total_interactions) : null,
    };
  });
  const emails = input.sends.map(s => {
    const k = s.klaviyo_id && input.klaviyo ? input.klaviyo.find(x => x.id === s.klaviyo_id) || null : null;
    return {
      id: s.id, name: s.name || 'Untitled send', channel: s.channel === 'sms' ? 'sms' : 'email', send_at: s.send_at || null, status: s.status || null,
      creative: s.creative || null, live: s.live_link || null, klaviyo_id: s.klaviyo_id || null, found: !!k,
      recipients: k ? num(k.recipients) : null, delivered: k ? num(k.delivered) : null, open_rate: k && s.channel !== 'sms' ? num(k.open_rate) : null,
      click_rate: k ? num(k.click_rate) : null, conversions: k ? num(k.conversions) : null, revenue: k ? num(k.conversion_value ?? k.revenue) : null,
    };
  });
  return {
    influencers, content, emails,
    connected: { instagram: input.igConnected, klaviyo: input.klaviyoConnected },
    totals: {
      pieces: influencers.length + content.length + emails.length,
      influencers: influencers.length, influencer_live: influencers.filter(i => i.live).length, influencer_cost: sumOf(influencers.map(i => i.cost)),
      posts: content.length, posts_live: content.filter(c => c.live).length, reach: sumOf(content.map(c => c.reach)), interactions: sumOf(content.map(c => c.interactions)),
      emails: emails.length, recipients: sumOf(emails.map(e => e.recipients)), email_revenue: sumOf(emails.map(e => e.revenue)),
    },
  };
}
