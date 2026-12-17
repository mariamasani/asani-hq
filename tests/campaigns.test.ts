// Campaigns: stages, touchpoints that link (never copy), Planner tasks, budget, results and editable lists.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CAMPAIGN_STAGES, COLLECTION_MAP, LISTS, campaignStage } from '../shared/collections';
import { activityProgress, budgetSummary, campaignActivities, campaignProgress, campaignSpend, channelKind, duplicateTouchpoint, groupOfChannel, phaseOf, roas, roi, stageCounts, touchDone } from '../shared/campaigns';
import { attributeOrder, campaignBreakdown, campaignTag, visitTags } from '../shared/attribution';
import { adFigures, adAccount } from '../functions/_lib/meta';
import type { Env } from '../functions/_lib/core';
import { call, makeUser, startEnv } from './helpers';
import { mockShopify } from './shopify-mock';

describe('campaign activity', () => {
  const campaign = { id: 'c1', budget: 1000 };
  const posts = [{ id: 'p1', title: 'Reveal', status: 'scheduled', date: '2026-05-02T09:00:00Z', image: 'https://x/a.jpg', campaign: 'c1' },
    { id: 'p2', title: 'Recap', status: 'published', date: '2026-05-10', campaign: 'c1' }];
  const sends = [{ id: 's1', name: 'Launch email', channel: 'email', status: 'sent', send_at: '2026-05-03', campaign: 'c1' }];
  const creators = [{ id: 'cr1', name: 'Ada', status: 'gifted', cost: 80, campaign: 'c1' }];
  const expenses = [{ id: 'e1', name: 'Meta ads', amount: 200, date: '2026-05-04', category: 'advertising', campaign: 'c1' },
    { id: 'e2', name: 'Shoot', amount: 150, date: '2026-05-01', category: 'production', campaign: 'c1' }];
  const touchpoints = [{ id: 't1', title: 'Reveal post', campaign: 'c1', post: 'p1', est_cost: 50, actual_cost: 40 },
    { id: 't2', title: 'Pop-up', campaign: 'c1', channel: 'Events', due: '2026-05-06', status: 'planned', est_cost: 300, expense: 'e2' },
    { id: 't3', title: 'Print', campaign: 'c1', status: 'completed', task: 'k1' }];
  const tasks = [{ id: 'k1', title: 'Print', status: 'in progress', campaign: 'c1' }, { id: 'k2', title: 'Brief designer', status: 'completed', campaign: 'c1', due: '2026-04-30' }];
  const items = campaignActivities({ campaign, touchpoints, tasks, posts, sends, creators, expenses });

  it('pulls every linked record into one dated list, once each, scheduled posts with their pictures', () => {
    const keys = items.map(a => a.key);
    expect(keys).toEqual(['tasks:k2', 'posts:p1', 'crm:s1', 'expenses:e1', 'touchpoints:t2', 'posts:p2', 'creators:cr1', 'touchpoints:t3']);
    const p1 = items.find(a => a.key === 'posts:p1')!;
    expect(p1).toMatchObject({ group: 'social', status: 'scheduled', done: false, thumb: 'https://x/a.jpg', estimated: 50, actual: 40, touch: 't1' });
    expect(items.find(a => a.key === 'posts:p2')!.done).toBe(true);
    expect(items.find(a => a.key === 'crm:s1')).toMatchObject({ group: 'email', done: true });
    expect(items.find(a => a.key === 'creators:cr1')).toMatchObject({ group: 'influencer', estimated: 80 });
    expect(items.find(a => a.key === 'expenses:e1')).toMatchObject({ group: 'paid', actual: 200, done: true });
    // the touchpoint's linked Finance expense is its actual cost, and that expense isn't listed twice
    expect(items.find(a => a.key === 'touchpoints:t2')).toMatchObject({ actual: 150, expense: 'e2', group: 'other' });
    expect(keys).not.toContain('expenses:e2');
    // a touchpoint with a task follows the task, and the task isn't listed again
    expect(items.find(a => a.key === 'touchpoints:t3')!.done).toBe(false);
    expect(keys).not.toContain('tasks:k1');
  });

  it('works out progress and spend from the activities', () => {
    const p = activityProgress(items, '2026-05-05');
    expect(p).toMatchObject({ total: 7, done: 3, outstanding: 4 });   // expenses aren't work
    const sp = campaignSpend(campaign, items, expenses);
    expect(sp).toMatchObject({ allocated: 1000, actual: 40 + 150 + 200, fromFinance: 350 });
    expect(sp.estimated).toBe(50 + 300 + 80);
    expect(sp.remaining).toBe(1000 - 390);
    expect(roi(800, 400)).toBe(100);
    expect(roi(100, 0)).toBeNull();
    expect(groupOfChannel('Paid advertising')).toBe('paid');
    expect(groupOfChannel('Meta ads')).toBe('paid');
    expect(groupOfChannel('Email marketing')).toBe('email');
  });
});

describe('campaign logic', () => {
  it('reads old stages as the new ones and defaults to planning', () => {
    expect(CAMPAIGN_STAGES).toEqual(['planning', 'upcoming', 'active', 'completed']);
    expect(campaignStage('in production')).toBe('upcoming');
    expect(campaignStage('live')).toBe('active');
    expect(campaignStage('completed')).toBe('completed');
    expect(campaignStage(null)).toBe('planning');
    expect(campaignStage('nonsense')).toBe('planning');
    expect(stageCounts([{ status: 'live' }, { status: 'active' }, { status: 'in production' }, {}])).toEqual({ planning: 1, upcoming: 1, active: 2, completed: 0 });
  });

  it('counts each piece of work once for progress', () => {
    const tasks = [{ id: 't1', status: 'completed' }, { id: 't2', status: 'in progress', due: '2000-01-01' }];
    const touches = [{ id: 'a', task: 't1', status: 'planned' }, { id: 'b', status: 'completed' }, { id: 'c', status: 'planned' }];
    const p = campaignProgress(tasks, touches);
    expect(p.total).toBe(4); // two tasks + two touchpoints without a task
    expect(p.done).toBe(2);
    expect(p.outstanding).toBe(2);
    expect(p.overdue).toBe(1);
    expect(p.progress).toBe(0.5);
    expect(campaignProgress([], []).progress).toBeNull();
    // a touchpoint with a task follows the task
    expect(touchDone(touches[0], tasks)).toBe(true);
    expect(touchDone({ status: 'completed', task: 't2' }, tasks)).toBe(false);
  });

  it('adds up the budget without counting an expense twice', () => {
    const touches = [
      { id: 'a', title: 'Ads', est_cost: 200, expense: 'e1', actual_cost: 999 },
      { id: 'b', title: 'Gifting', est_cost: 100, actual_cost: 80 },
      { id: 'c', title: 'Post' },
    ];
    const expenses = [{ id: 'e1', name: 'Meta ads', amount: 150 }, { id: 'e2', name: 'Courier', amount: 20 }];
    const b = budgetSummary({ budget: 500 }, touches, expenses);
    expect(b.allocated).toBe(500);
    expect(b.estimated).toBe(300);
    expect(b.actual).toBe(250); // 150 from the linked expense + 80 + the unlinked 20
    expect(b.remaining).toBe(250);
    expect(b.lines.map(l => l.title)).toEqual(['Ads', 'Gifting']);
    expect(b.lines[0]).toMatchObject({ actual: 150, fromExpense: true });
    expect(b.expenses.map(e => e.id)).toEqual(['e2']);
    expect(budgetSummary({}, [], []).allocated).toBeNull();
    expect(budgetSummary({}, [], []).remaining).toBeNull();
  });

  it('places dates before, during or after the campaign', () => {
    expect(phaseOf('2026-03-01', '2026-03-10', '2026-03-20')).toBe('before');
    expect(phaseOf('2026-03-10T08:00:00Z', '2026-03-10', '2026-03-20')).toBe('during');
    expect(phaseOf('2026-03-20', '2026-03-10', '2026-03-20')).toBe('during');
    expect(phaseOf('2026-03-21', '2026-03-10', '2026-03-20')).toBe('after');
    expect(phaseOf('2026-03-11', '2026-03-10', null)).toBe('after');
    expect(phaseOf(null, '2026-03-10')).toBe('undated');
    expect(phaseOf('2026-03-10', null, null)).toBe('undated');
  });

  it('duplicates a touchpoint without taking over its linked records', () => {
    const d = duplicateTouchpoint({ id: 'x', title: 'Email 1', campaign: 'c', channel: 'Email marketing', status: 'completed', post: 'p', send: 's', task: 't', expense: 'e', actual_cost: 5, est_cost: 10 });
    expect(d).toEqual({ title: 'Email 1 (copy)', campaign: 'c', channel: 'Email marketing', status: 'planned', est_cost: 10 });
  });

  it('knows which record a channel usually links to, and works out ROAS only from real figures', () => {
    expect(channelKind('Social media')).toBe('post');
    expect(channelKind('Email marketing')).toBe('send');
    expect(channelKind('SMS marketing')).toBe('send');
    expect(channelKind('Influencer & PR')).toBe('creator');
    expect(channelKind('Paid advertising')).toBeNull();
    expect(roas(1000, 250)).toBe(4);
    expect(roas(null, 250)).toBeNull();
    expect(roas(1000, 0)).toBeNull();
  });

  it('store revenue covers every order in the dates; only orders from links tagged with the campaign count as its own', () => {
    expect(campaignTag('Spring Glow  Édit!')).toBe('spring-glow-edit');
    expect(campaignTag('')).toBe('');
    const v = (campaign: string | null, extra: any = {}) => ({ utmParameters: campaign ? { source: 'instagram', medium: 'social', campaign } : null, ...extra });
    const journeys = [
      { total: 40, journey: { ready: true, firstVisit: v('Spring-Glow'), lastVisit: v(null, { referrerUrl: 'https://google.com/' }) } }, // tagged on the first visit
      { total: 25, journey: { ready: true, lastVisit: v('spring-glow') } },
      { total: 60, journey: { ready: true, lastVisit: v('black-friday') } },                                                         // another campaign's link
      { total: 15, journey: null },                                                                                                  // nothing known
    ];
    expect(visitTags(journeys[0].journey)).toEqual(['spring-glow']);
    const rows = journeys.map(o => ({ total: o.total, attribution: attributeOrder({ journey: o.journey as any }), tags: visitTags(o.journey as any) }));
    const b = campaignBreakdown(rows, 'spring-glow');
    expect(b.store).toEqual({ revenue: 140, orders: 4 });
    expect(b.tagged).toEqual({ revenue: 65, orders: 2 });
    expect(b.unattributed).toMatchObject({ revenue: 15, orders: 1 });   // never guessed into a channel
    expect(campaignBreakdown(rows, '').tagged).toEqual({ revenue: 0, orders: 0 });
  });

  it('Meta Ads: five figures, purchases counted once, revenue as Meta reports it', () => {
    expect(adAccount('1234567')).toBe('act_1234567');
    expect(adAccount('act_1234567')).toBe('act_1234567');
    const f = adFigures([
      { campaign_id: '11', campaign_name: 'Glow – prospecting', spend: '120.50', impressions: '30000', clicks: '640',
        actions: [{ action_type: 'link_click', value: '640' }, { action_type: 'omni_purchase', value: '9' }, { action_type: 'purchase', value: '9' }, { action_type: 'offsite_conversion.fb_pixel_purchase', value: '9' }],
        action_values: [{ action_type: 'omni_purchase', value: '410.25' }, { action_type: 'purchase', value: '410.25' }] },
      { campaign_id: '12', campaign_name: 'Glow – retargeting', spend: '79.50', impressions: '8000', clicks: '210' },
    ]);
    expect(f.totals).toEqual({ spend: 200, impressions: 38000, clicks: 850, conversions: 9, revenue: 410.25, roas: 2.05 });
    expect(f.campaigns[1]).toMatchObject({ conversions: null, revenue: null });
    expect(adFigures([{ campaign_id: '1', spend: '0', impressions: '0', clicks: '0' }]).totals).toMatchObject({ revenue: null, roas: null, conversions: null });
  });

  it('defines touchpoints as links to other records, and every type and channel the brief asks for', () => {
    const t = COLLECTION_MAP.touchpoints;
    expect(t.section).toBe('marketing');
    const rel = Object.fromEntries(t.fields.filter(f => f.type === 'relation').map(f => [f.key, f.relation]));
    expect(rel).toEqual({ campaign: 'campaigns', post: 'posts', send: 'crm', creator: 'creators', expense: 'expenses', task: 'tasks' });
    expect(LISTS.campaign_types.defaults.map(i => i.name)).toEqual(['Product Launch', 'Seasonal', 'Promotional', 'Brand Awareness', 'Influencer & PR', 'Event', 'Other']);
    expect(LISTS.campaign_channels.defaults.map(i => i.name)).toEqual(['Social media', 'Email marketing', 'SMS marketing', 'Influencer & PR', 'Events & activations', 'Website & Shopify', 'Paid advertising', 'Other']);
    const c = COLLECTION_MAP.campaigns.fields.map(f => f.key);
    for (const k of ['name', 'description', 'type', 'objective', 'start', 'end', 'status', 'audience', 'messaging', 'budget', 'cover', 'drive']) expect(c).toContain(k);
    expect(COLLECTION_MAP.campaigns.fields.filter(f => f.required).map(f => f.key)).toEqual(['name']);
  });
});

describe('campaigns API', () => {
  let env: Env, dispose: () => Promise<void>, admin: { id: string; cookie: string };
  const j = (body: any) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const post = async (path: string, body: any, cookie = admin.cookie) => call(env, path, { method: 'POST', cookie, ...j(body) });
  const patch = async (path: string, body: any) => call(env, path, { method: 'PATCH', cookie: admin.cookie, ...j(body) });
  const get = async (path: string, cookie = admin.cookie) => (await call(env, path, { cookie })).json() as Promise<any>;
  const make = async (col: string, body: any) => (await (await post(`/records/${col}`, body)).json() as any);

  beforeAll(async () => { ({ env, dispose } = await startEnv()); admin = await makeUser(env, 'super_admin'); }, 60_000);
  afterAll(async () => { await dispose?.(); });

  it('keeps existing campaigns: old stages read as the new ones, nothing else changes', async () => {
    const data = { name: 'Old summer', status: 'live', channels: ['email'], brief: 'Keep me', results: 'Went well' };
    await env.DB.prepare("INSERT INTO records (id, collection, data, created_by, updated_by) VALUES ('camp_old', 'campaigns', ?, ?, ?)").bind(JSON.stringify(data), admin.id, admin.id).run();
    const r = await get('/records/campaigns/camp_old');
    expect(r).toMatchObject({ name: 'Old summer', status: 'active', channels: ['email'], brief: 'Keep me', results: 'Went well' });
    const raw = await env.DB.prepare("SELECT data FROM records WHERE id = 'camp_old'").first<{ data: string }>();
    expect(JSON.parse(raw!.data).status).toBe('live'); // stored as it was until someone changes it
    const p = await (await patch('/records/campaigns/camp_old', { status: 'in production' })).json() as any;
    expect(p.status).toBe('upcoming');
    const s = await get('/campaigns/summary');
    expect(s.find((x: any) => x.id === 'camp_old').status).toBe('upcoming');
  });

  it('creates a campaign from just a name', async () => {
    const r = await post('/records/campaigns', { name: 'Quick idea' });
    expect(r.status).toBe(200);
    expect((await r.json() as any).name).toBe('Quick idea');
    expect((await post('/records/campaigns', { description: 'no name' })).status).toBe(400);
  });

  it('shares editable types and channels, renames records with them, and keeps removed values', async () => {
    const me = await get('/me');
    expect(me.lists.campaign_types.map((x: any) => x.name)).toContain('Product Launch');
    expect(me.lists.campaign_channels).toHaveLength(8);
    const camp = await make('campaigns', { name: 'Lists', type: 'Seasonal' });
    const tp = await make('touchpoints', { title: 'Story', campaign: camp.id, channel: 'Social media' });
    const tp2 = await make('touchpoints', { title: 'Old', campaign: camp.id, channel: 'Other' });
    const items = me.lists.campaign_channels.filter((x: any) => x.name !== 'Other').map((x: any) => ({ ...x, from: x.name }));
    items[0] = { from: 'Social media', name: 'Instagram & TikTok', colour: '#f3c6d0' };
    items.push({ name: 'Pop-up shop', colour: '#D3E8DA' });
    const r = await call(env, '/marketing/lists/campaign_channels', { method: 'PUT', cookie: admin.cookie, ...j({ items }) });
    expect(r.status).toBe(200);
    expect((await r.json() as any).moved).toBe(1);
    expect((await get(`/records/touchpoints/${tp.id}`)).channel).toBe('Instagram & TikTok');
    expect((await get(`/records/touchpoints/${tp2.id}`)).channel).toBe('Other'); // removed from the list, kept on the record
    const after = await get('/me');
    expect(after.lists.campaign_channels.map((x: any) => x.name)).toContain('Pop-up shop');
    expect(after.lists.campaign_channels[0]).toEqual({ name: 'Instagram & TikTok', colour: '#F3C6D0' });
    // duplicates, empty lists, unknown lists and people who can't edit are refused
    expect((await call(env, '/marketing/lists/campaign_types', { method: 'PUT', cookie: admin.cookie, ...j({ items: [{ name: 'A' }, { name: 'a' }] }) })).status).toBe(400);
    expect((await call(env, '/marketing/lists/campaign_types', { method: 'PUT', cookie: admin.cookie, ...j({ items: [] }) })).status).toBe(400);
    expect((await call(env, '/marketing/lists/nope', { method: 'PUT', cookie: admin.cookie, ...j({ items: [{ name: 'A' }] }) })).status).toBe(404);
    const viewer = await makeUser(env, 'viewer');
    expect((await call(env, '/marketing/lists/campaign_types', { method: 'PUT', cookie: viewer.cookie, ...j({ items: [{ name: 'A' }] }) })).status).toBe(403);
    expect((await call(env, '/marketing/lists/campaign_types', { method: 'PUT', cookie: admin.cookie, csrf: false, ...j({ items: [{ name: 'A' }] }) })).status).toBe(400);
  });

  it('needs a campaign for every touchpoint', async () => {
    expect((await post('/records/touchpoints', { title: 'Floating' })).status).toBe(400);
  });

  it('makes one Planner task from a touchpoint, and the two keep the same status', async () => {
    const camp = await make('campaigns', { name: 'Gifting drop', start: '2026-05-01', end: '2026-05-14' });
    const tp = await make('touchpoints', { title: 'Send product samples to influencers', campaign: camp.id, channel: 'Influencer & PR', due: '2026-04-20T09:00:00.000Z', owner: admin.id, milestone: true });
    const r = await (await post(`/touchpoints/${tp.id}/task`, {})).json() as any;
    expect(r.existing).toBe(false);
    const task = await get(`/records/tasks/${r.id}`);
    expect(task).toMatchObject({ title: 'Send product samples to influencers', campaign: camp.id, due: '2026-04-20T09:00:00.000Z', assignee: admin.id, status: 'not started', priority: 'high' });
    expect((await get(`/records/touchpoints/${tp.id}`)).task).toBe(r.id);
    // asking again gives the same task, not a second one
    const again = await (await post(`/touchpoints/${tp.id}/task`, {})).json() as any;
    expect(again).toEqual({ id: r.id, existing: true });
    const all = await get('/records/tasks');
    expect(all.filter((t: any) => t.campaign === camp.id)).toHaveLength(1);
    // the task shows the touchpoint and campaign it belongs to
    const links = await get(`/records/tasks/${r.id}/links`);
    expect(links.map((l: any) => l.collection)).toContain('touchpoints');

    // completing the task in the Planner completes the touchpoint and moves campaign progress
    await patch(`/records/tasks/${r.id}`, { status: 'completed' });
    expect((await get(`/records/touchpoints/${tp.id}`)).status).toBe('completed');
    const s = (await get('/campaigns/summary')).find((x: any) => x.id === camp.id);
    expect(s._progress).toBe(1);
    expect(s._outstanding).toBe(0);
    // reopening the touchpoint reopens the task
    const p = await (await patch(`/records/touchpoints/${tp.id}`, { status: 'in progress' })).json() as any;
    expect(p._automation).toMatch(/task/);
    expect((await get(`/records/tasks/${r.id}`)).status).toBe('in progress');
  });

  it('starts the post or send a touchpoint is about, in its own section, once', async () => {
    const camp = await make('campaigns', { name: 'Launch', start: '2026-06-01' });
    const tp = await make('touchpoints', { title: 'Launch reel', campaign: camp.id, channel: 'Social media', due: '2026-06-01T10:00:00.000Z' });
    const r = await (await post(`/touchpoints/${tp.id}/make`, { kind: 'post' })).json() as any;
    expect(r.collection).toBe('posts');
    expect(await get(`/records/posts/${r.id}`)).toMatchObject({ title: 'Launch reel', status: 'planned', campaign: camp.id, date: '2026-06-01T10:00:00.000Z', platform: ['instagram'] });
    expect((await get(`/records/touchpoints/${tp.id}`)).post).toBe(r.id);
    expect((await (await post(`/touchpoints/${tp.id}/make`, { kind: 'post' })).json() as any)).toMatchObject({ id: r.id, existing: true });
    const sms = await make('touchpoints', { title: 'Launch SMS', campaign: camp.id, channel: 'SMS marketing' });
    const s = await (await post(`/touchpoints/${sms.id}/make`, { kind: 'send' })).json() as any;
    expect(await get(`/records/crm/${s.id}`)).toMatchObject({ name: 'Launch SMS', channel: 'sms', status: 'planning', campaign: camp.id });
    expect((await post(`/touchpoints/${sms.id}/make`, { kind: 'banana' })).status).toBe(400);
    // an existing post can be linked instead of creating a new one
    const existing = await make('posts', { title: 'Already planned', status: 'planned' });
    const linked = await make('touchpoints', { title: 'Reuse', campaign: camp.id, post: existing.id });
    const w = await get(`/campaigns/${camp.id}/workspace`);
    expect(w.touchpoints.find((t: any) => t.id === linked.id).post).toBe(existing.id);
    expect(w.posts.find((p: any) => p.id === existing.id)._elsewhere).toBe(true);
    expect((await get('/records/posts')).filter((p: any) => p.title === 'Already planned')).toHaveLength(1);
  });

  it('brings everything together in the workspace: progress, budget and activity', async () => {
    const camp = await make('campaigns', { name: 'Black Friday', budget: 1000, start: '2026-11-20', end: '2026-11-30' });
    const exp = await make('expenses', { name: 'Meta ads', amount: 300, date: '2026-11-21', campaign: camp.id });
    await make('expenses', { name: 'Courier', amount: 25, date: '2026-11-22', campaign: camp.id });
    await make('touchpoints', { title: 'Ads', campaign: camp.id, channel: 'Paid advertising', est_cost: 400, expense: exp.id, status: 'completed' });
    await make('touchpoints', { title: 'Email', campaign: camp.id, channel: 'Email marketing', est_cost: 0, actual_cost: 0 });
    await make('tasks', { title: 'Brief the designer', status: 'not started', campaign: camp.id });
    const w = await get(`/campaigns/${camp.id}/workspace`);
    expect(w.campaign.name).toBe('Black Friday');
    expect(w.touchpoints).toHaveLength(2);
    expect(w.progress).toMatchObject({ total: 3, done: 1, outstanding: 2 });
    expect(w.budget).toMatchObject({ allocated: 1000, estimated: 400, actual: 325, remaining: 675 });
    expect(w.activity.length).toBeGreaterThan(0);
    expect(w.activity.some((a: any) => /Black Friday/.test(a.summary))).toBe(true);
    // a deleted touchpoint leaves the workspace but stays restorable
    const gone = await make('touchpoints', { title: 'Scrap me', campaign: camp.id });
    await call(env, `/records/touchpoints/${gone.id}`, { method: 'DELETE', cookie: admin.cookie });
    expect((await get(`/campaigns/${camp.id}/workspace`)).touchpoints.map((t: any) => t.title)).not.toContain('Scrap me');
    expect((await env.DB.prepare('SELECT archived FROM records WHERE id = ?').bind(gone.id).first<any>()).archived).toBe(1);
    expect((await call(env, '/campaigns/nope/workspace', { cookie: admin.cookie })).status).toBe(404);
  });

  it('lists linked posts, sends and creators as activities, and records costs on them (in Finance when asked)', async () => {
    const camp = await make('campaigns', { name: 'Activity costs', budget: 600 });
    const p = await make('posts', { title: 'Scheduled reveal', status: 'scheduled', date: '2026-07-01T09:00:00.000Z', campaign: camp.id });
    await make('crm', { name: 'Reveal email', channel: 'email', status: 'planning', campaign: camp.id });
    let w = await get(`/campaigns/${camp.id}/workspace`);
    expect(w.activities.map((a: any) => a.key)).toEqual([`posts:${p.id}`, expect.stringMatching(/^crm:/)]);
    expect(w.progress.total).toBe(2);
    const r = await (await call(env, `/campaigns/${camp.id}/activity-cost`, { method: 'PUT', cookie: admin.cookie, ...j({ collection: 'posts', id: p.id, estimated: 120, actual: 95, expense: 'new' }) })).json() as any;
    expect(r.ok).toBe(true);
    const exp = await get(`/records/expenses/${r.expense}`);
    expect(exp).toMatchObject({ amount: 95, campaign: camp.id });
    // one wrapper touchpoint holds the costs; the post itself is untouched and not copied
    const tp = await get(`/records/touchpoints/${r.touchpoint}`);
    expect(tp).toMatchObject({ post: p.id, est_cost: 120, expense: r.expense, campaign: camp.id });
    expect((await get('/records/posts')).filter((x: any) => x.title === 'Scheduled reveal')).toHaveLength(1);
    w = await get(`/campaigns/${camp.id}/workspace`);
    expect(w.activities).toHaveLength(2);
    expect(w.activities[0]).toMatchObject({ collection: 'posts', estimated: 120, actual: 95, expense: r.expense });
    expect(w.budget).toMatchObject({ allocated: 600, estimated: 120, actual: 95, remaining: 505, fromFinance: 95 });
    // saving again reuses the same touchpoint, and unlinking keeps the Finance expense
    const again = await (await call(env, `/campaigns/${camp.id}/activity-cost`, { method: 'PUT', cookie: admin.cookie, ...j({ collection: 'posts', id: p.id, estimated: 100, actual: 60, expense: 'none' }) })).json() as any;
    expect(again.touchpoint).toBe(r.touchpoint);
    expect((await get(`/records/touchpoints/${r.touchpoint}`))).toMatchObject({ est_cost: 100, actual_cost: 60 });
    expect((await get(`/records/expenses/${r.expense}`)).amount).toBe(95);
    expect((await call(env, `/campaigns/${camp.id}/activity-cost`, { method: 'PUT', cookie: admin.cookie, ...j({ collection: 'banana', id: 'x' }) })).status).toBe(400);
    // the results include the spend, influencer counts and post pictures
    const res = await get(`/campaigns/${camp.id}/results`);
    expect(res.spend.actual).toBe(60 + 95);   // the unlinked expense is still the campaign’s in Finance, so it still counts
    expect(res.influencer).toMatchObject({ contacts: 0 });
  });

  it('hides Finance lines from people who can’t see Finance', async () => {
    const camp = await make('campaigns', { name: 'Private bits', budget: 100 });
    await make('tasks', { title: 'Team task', campaign: camp.id });
    await make('expenses', { name: 'Secret spend', amount: 10, date: '2026-01-01', campaign: camp.id });
    await env.DB.prepare(`INSERT INTO teams (id, name, sections) VALUES ('team_mk', 'Campaign test team', '["marketing"]')`).run();
    const u = await makeUser(env, 'contributor');
    await env.DB.prepare("INSERT INTO team_members (team_id, user_id) VALUES ('team_mk', ?)").bind(u.id).run();
    const w = await get(`/campaigns/${camp.id}/workspace`, u.cookie);
    expect(w.campaign.name).toBe('Private bits');
    expect(w.tasks.map((t: any) => t.title)).toEqual(['Team task']); // the Planner is open to everyone
    expect(w.expenses).toEqual([]);
    expect(w.budget.other).toEqual([]);
    expect(w.activities.some((a: any) => a.collection === 'expenses')).toBe(false);
    expect(w.canSee).toEqual({ planner: true, finance: false });
    // and nothing at all without Brand & Marketing
    const outsider = await makeUser(env, 'contributor');
    expect((await call(env, `/campaigns/${camp.id}/workspace`, { cookie: outsider.cookie })).status).toBe(403);
    expect((await call(env, '/campaigns/summary', { cookie: outsider.cookie })).status).toBe(403);
  });

  it('labels results by source and never credits store-wide sales to the campaign', async () => {
    const camp = await make('campaigns', { name: 'Results', start: '2026-01-01', end: '2026-01-31', utm_campaign: 'New Year!' });
    const p1 = await make('posts', { title: 'Campaign reel', status: 'published', campaign: camp.id });
    await make('posts', { title: 'Not out yet', status: 'planned', campaign: camp.id });
    await make('crm', { name: 'Launch email', channel: 'email', campaign: camp.id });
    await call(env, '/instagram/status', { cookie: admin.cookie }); // makes sure the Instagram tables exist
    await env.DB.prepare("INSERT INTO ig_media (id, post_id, media_type, permalink, timestamp, like_count, comments_count, insights, updated_at) VALUES ('ig1', ?, 'VIDEO', 'https://instagram.com/p/1', '2026-01-05T10:00:00Z', 10, 2, ?, '2026-01-06')")
      .bind(p1.id, JSON.stringify({ reach: 1200, views: 3000, total_interactions: 90 })).run();
    const r = await get(`/campaigns/${camp.id}/results`);
    expect(r.period).toEqual({ from: '2026-01-01', to: '2026-01-31' });
    expect(r.shopify.connected).toBe(false); // not connected in tests: no made-up numbers
    expect(r.shopify.tagged).toBeUndefined();
    expect(r.tag).toBe('new-year');
    expect(r.meta).toEqual({ connected: false, linked: 0 });
    expect(r.klaviyo).toMatchObject({ connected: false, sends: 1, linked: 0 });
    expect(r.instagram).toMatchObject({ planned: 2, matched: 1, totals: { reach: 1200, views: 3000, interactions: 90 } });
    expect(r.instagram.posts[0]).toMatchObject({ title: 'Campaign reel', permalink: 'https://instagram.com/p/1' });
    // results typed in by hand are saved on the campaign
    const saved = await (await patch(`/records/campaigns/${camp.id}`, { r_revenue: '1200.50', r_spend: 300, r_worked: 'Reels', results: 'Start earlier' })).json() as any;
    expect(saved).toMatchObject({ r_revenue: 1200.5, r_spend: 300, r_worked: 'Reels', results: 'Start earlier' });
    expect((await call(env, `/campaigns/${camp.id}/reporting`, { cookie: admin.cookie })).status).toBe(404);   // the Reporting tab was taken out
    const nodates = await make('campaigns', { name: 'No dates' });
    expect((await get(`/campaigns/${nodates.id}/results`)).shopify.needsDates).toBe(true);
  });

});

describe('campaign results with Shopify and Meta Ads connected', () => {
  let env: Env, dispose: () => Promise<void>, admin: { id: string; cookie: string }, shop: ReturnType<typeof mockShopify>;
  const j = (body: any) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
  const at = (d: number) => new Date(Date.now() + d * 86400000).toISOString();
  const graphCalls: URL[] = [];
  let realFetch: typeof fetch;
  beforeAll(async () => {
    ({ env, dispose } = await startEnv());
    admin = await makeUser(env, 'super_admin');
    const line = [{ title: 'Body oil', qty: 1, price: 10 }];
    shop = mockShopify({ products: [], orders: [
      { id: 'gid://shopify/Order/1', name: '#1', createdAt: at(-3), total: 40, lines: line, visit: { utmParameters: { source: 'instagram', medium: 'paid', campaign: 'spring-glow' }, landingPage: '/?fbclid=1' } },
      { id: 'gid://shopify/Order/2', name: '#2', createdAt: at(-2), total: 25, lines: line, visit: { referrerUrl: 'https://www.google.com/' }, firstVisit: { utmParameters: { source: 'klaviyo', medium: 'email', campaign: 'Spring Glow' } } },
      { id: 'gid://shopify/Order/3', name: '#3', createdAt: at(-2), total: 60, lines: line, visit: { referrerUrl: 'https://l.instagram.com/' } },
      { id: 'gid://shopify/Order/4', name: '#4', createdAt: at(-1), total: 15, lines: line },
      { id: 'gid://shopify/Order/5', name: '#5', createdAt: at(-40), total: 500, lines: line, visit: { utmParameters: { campaign: 'spring-glow' } } },   // before the campaign
    ] });
    // Meta's Graph API, for tests only
    realFetch = globalThis.fetch;
    const inner = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input.url ?? input.href);
      if (u.hostname !== 'graph.facebook.com') return inner(input, init);
      graphCalls.push(u);
      const ok = (d: any) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
      if (new Headers(init?.headers).get('authorization') !== 'Bearer EAAtest') return new Response(JSON.stringify({ error: { message: 'Invalid OAuth access token' } }), { status: 400 });
      if (u.pathname.endsWith('/act_987/campaigns')) return ok({ data: [{ id: '111', name: 'Spring Glow – prospecting', effective_status: 'ACTIVE', start_time: at(-5) }, { id: '222', name: 'Always-on', effective_status: 'PAUSED', start_time: at(-90) }] });
      if (u.pathname.endsWith('/act_987/insights')) return ok({ data: [{ campaign_id: '111', campaign_name: 'Spring Glow – prospecting', spend: '50', impressions: '12000', clicks: '300',
        actions: [{ action_type: 'omni_purchase', value: '3' }, { action_type: 'purchase', value: '3' }], action_values: [{ action_type: 'omni_purchase', value: '150' }] }] });
      if (u.pathname.endsWith('/act_987')) return ok({ name: 'Aśani ads', currency: 'GBP' });
      return ok({});
    }) as any;
    for (const [p, values] of [['shopify', { SHOPIFY_STORE_DOMAIN: 'asani-test.myshopify.com', SHOPIFY_ADMIN_TOKEN: 'shpat_test_123456' }], ['meta', { META_AD_ACCOUNT_ID: '987', META_ADS_TOKEN: 'EAAtest' }]] as const)
      expect((await call(env, `/admin/integrations/${p}/keys`, { method: 'PUT', cookie: admin.cookie, ...j({ values }) })).status).toBeLessThan(300);
  }, 60_000);
  afterAll(async () => { globalThis.fetch = realFetch; shop?.restore(); await dispose?.(); });
  const get = async (path: string) => (await call(env, path, { cookie: admin.cookie })).json() as Promise<any>;

  it('no discount codes needed: store revenue for the dates, the campaign’s tracked orders, and where the rest came from', async () => {
    const camp = await (await call(env, '/records/campaigns', { method: 'POST', cookie: admin.cookie, ...j({ name: 'Spring Glow', start: day(-5), end: day(5) }) })).json() as any;
    const r = await get(`/campaigns/${camp.id}/results`);
    expect(r.tag).toBe('spring-glow');   // from the name, as no tag was set
    expect(r.shopify.store).toEqual({ revenue: 140, orders: 4 });          // every order in the dates, the one before them left out
    expect(r.shopify.tagged).toEqual({ revenue: 65, orders: 2 });          // only visits that carried utm_campaign=spring-glow
    expect(r.shopify.channels.find((c: any) => c.key === 'paid')).toMatchObject({ revenue: 40, orders: 1 });
    expect(r.shopify.unattributed).toMatchObject({ revenue: 15, orders: 1 });
    // a tag set on the campaign wins
    await call(env, `/records/campaigns/${camp.id}`, { method: 'PATCH', cookie: admin.cookie, ...j({ utm_campaign: 'Black Friday' }) });
    const r2 = await get(`/campaigns/${camp.id}/results`);
    expect(r2.tag).toBe('black-friday');
    expect(r2.shopify.tagged).toEqual({ revenue: 0, orders: 0 });
  });

  it('Meta Ads: lists the ad campaigns, and reports the linked ones over the campaign dates', async () => {
    expect((await get('/admin/integrations')).find((i: any) => i.key === 'meta')).toMatchObject({ configured: true, detail: 'act_987' });
    expect(await (await call(env, '/admin/integrations/meta/test', { method: 'POST', cookie: admin.cookie })).json()).toMatchObject({ message: expect.stringContaining('Aśani ads') });
    const list = await get('/marketing/meta/campaigns');
    expect(list.items.map((i: any) => i.name)).toEqual(['Spring Glow – prospecting', 'Always-on']);
    const camp = await (await call(env, '/records/campaigns', { method: 'POST', cookie: admin.cookie, ...j({ name: 'Paid push', start: day(-5), end: day(5) }) })).json() as any;
    expect((await get(`/campaigns/${camp.id}/results`)).meta).toEqual({ connected: true, linked: 0, campaigns: [], totals: null });
    const saved = await (await call(env, `/records/campaigns/${camp.id}`, { method: 'PATCH', cookie: admin.cookie, ...j({ meta_campaigns: ['111', '111', 'act_x', ''] }) })).json() as any;
    expect(saved.meta_campaigns).toEqual(['111']);
    const r = await get(`/campaigns/${camp.id}/results`);
    expect(r.meta.totals).toEqual({ spend: 50, impressions: 12000, clicks: 300, conversions: 3, revenue: 150, roas: 3 });
    const q = graphCalls.filter(u => u.pathname.endsWith('/insights')).at(-1)!;
    expect(JSON.parse(q.searchParams.get('time_range')!)).toEqual({ since: day(-5), until: day(0) });   // never past today
    expect(JSON.parse(q.searchParams.get('filtering')!)[0]).toMatchObject({ field: 'campaign.id', operator: 'IN', value: ['111'] });
  });

  it('a Meta error is shown on the card, and the rest of the results still load', async () => {
    await call(env, '/admin/integrations/meta/keys', { method: 'PUT', cookie: admin.cookie, ...j({ values: { META_ADS_TOKEN: 'EAAexpired' } }) });
    const camp = await (await call(env, '/records/campaigns', { method: 'POST', cookie: admin.cookie, ...j({ name: 'Broken token', start: day(-3), end: day(1), meta_campaigns: ['222'] }) })).json() as any;
    const r = await get(`/campaigns/${camp.id}/results`);
    expect(r.meta.error).toContain('Invalid OAuth access token');
    expect(r.shopify.store.orders).toBe(4);
  });
});
