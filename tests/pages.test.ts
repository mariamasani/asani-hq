// Influencer & PR, Brand Library and content pillars: the small rules behind the pages.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COLLECTION_MAP, LIBRARY_CATEGORIES, libraryCategory, libraryItem } from '../shared/collections';
import { campaignReport } from '../shared/campaigns';
import { rateTip, sendItems } from '../src/sends';
import { STEPS, compactNumber, outreach } from '../src/creators';
import { fileKind } from '../src/library';
import { pillarUsage } from '../src/studio';
import type { Env } from '../functions/_lib/core';
import { call, makeUser, startEnv } from './helpers';

describe('Influencer & PR', () => {
  it('tracks every relationship detail on the contact itself', () => {
    const keys = COLLECTION_MAP.creators.fields.map(f => f.key);
    for (const k of ['name', 'handle', 'platform', 'contact', 'audience', 'engagement', 'status', 'contacted_on', 'agreed', 'products_sent', 'delivered_on', 'content_link', 'notes', 'gifting', 'cost', 'results'])
      expect(keys, k).toContain(k);
  });
  it('works out how far along each relationship is', () => {
    expect(STEPS).toEqual(['contacted', 'agreed', 'sent', 'delivered', 'content']);
    expect(outreach({ status: 'shortlist' })).toEqual({ contacted: false, agreed: false, sent: false, delivered: false, content: false });
    expect(outreach({ status: 'contacted' })).toMatchObject({ contacted: true, agreed: false });
    expect(outreach({ status: 'shortlist', contacted_on: '2026-12-01', agreed: true })).toMatchObject({ contacted: true, agreed: true, sent: false });
    expect(outreach({ status: 'gifted', products_sent: ['p1'], delivered_on: '2026-12-05' })).toMatchObject({ agreed: true, sent: true, delivered: true, content: false });
    expect(outreach({ status: 'posted' })).toMatchObject({ content: true });
    expect(outreach({ status: 'agreed', content_link: 'https://instagram.com/p/x' }).content).toBe(true);
  });
  it('calls the gifting field “Product gifted”', () => {
    expect(COLLECTION_MAP.creators.fields.find(f => f.key === 'gifting')!.label).toBe('Product gifted');
  });
  it('shows audience sizes the way people read them', () => {
    expect([compactNumber(950), compactNumber(1200), compactNumber(15400), compactNumber(2_300_000), compactNumber(null)]).toEqual(['950', '1.2K', '15K', '2.3M', null]);
  });
});

describe('Brand Library', () => {
  it('has the simple category list: Branding instead of brand guidelines, logos, typography and colour palette', () => {
    expect(LIBRARY_CATEGORIES).toEqual(['brand strategy', 'branding', 'brand messaging', 'photography', 'packaging', 'creative assets', 'other']);
    for (const old of ['brand guidelines', 'logos', 'logo files', 'typography', 'colour palette']) expect(libraryCategory(old), old).toBe('branding');
    expect(libraryCategory('packaging designs')).toBe('packaging');
    expect(libraryCategory('photography')).toBe('photography');
    expect(COLLECTION_MAP.library.fields.find(f => f.key === 'link')!.accept).toBe('*/*');   // any file, not just images
    expect(COLLECTION_MAP.library.fields.map(f => f.key)).toContain('folder');
  });
  it('files from the removed categories keep their place, in a folder of the old name', () => {
    expect(libraryItem({ type: 'logos' })).toEqual({ type: 'branding', folder: 'Logos' });
    expect(libraryItem({ type: 'logo files' })).toEqual({ type: 'branding', folder: 'Logos' });
    expect(libraryItem({ type: 'typography' })).toEqual({ type: 'branding', folder: 'Typography' });
    expect(libraryItem({ type: 'colour palette' })).toEqual({ type: 'branding', folder: 'Colour palette' });
    expect(libraryItem({ type: 'brand guidelines' })).toEqual({ type: 'branding' });
    expect(libraryItem({ type: 'typography', folder: 'Fonts' })).toEqual({ type: 'branding', folder: 'Fonts' });   // a folder chosen later wins
    expect(libraryItem({ type: 'photography', folder: '  Shoot / 2026 ' })).toEqual({ type: 'photography', folder: 'Shoot 2026' });
    expect(libraryItem({ title: 'x' } as any)).toEqual({ title: 'x' });
  });
  it('knows what each file is', () => {
    expect(fileKind('/api/files/f1/guidelines.pdf')).toMatchObject({ label: 'PDF', uploaded: true, ext: 'pdf' });
    expect(fileKind('/api/files/f2/logo.png')).toMatchObject({ label: 'Image', image: true });
    expect(fileKind('/api/files/f3/brand.otf').label).toBe('Font');
    expect(fileKind('https://drive.google.com/drive/folders/abc').label).toBe('Drive folder');
    expect(fileKind('https://docs.google.com/document/d/abc/edit')).toMatchObject({ label: 'Google Doc', uploaded: false });
    expect(fileKind('https://www.figma.com/file/x').label).toBe('Figma');
    expect(fileKind('https://example.com/page').label).toBe('Link');
    expect(fileKind(null).label).toBe('No file yet');
  });
  let env: Env, dispose: () => Promise<void>, admin: { cookie: string };
  beforeAll(async () => { ({ env, dispose } = await startEnv()); admin = await makeUser(env, 'super_admin'); }, 60_000);
  afterAll(async () => { await dispose?.(); });
  const post = async (body: any) => (await call(env, '/records/library', { method: 'POST', cookie: admin.cookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json() as Promise<any>;
  const folders = async (method = 'GET', body?: any) => call(env, '/library/folders', { method, cookie: admin.cookie, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  it('keeps older items, showing their category under the new name', async () => {
    await env.DB.prepare("INSERT INTO records (id, collection, data, created_by, updated_by) VALUES ('lib_old', 'library', ?, 'x', 'x')").bind(JSON.stringify({ title: 'Logo pack', type: 'logo files', link: 'https://drive.google.com/drive/folders/abc' })).run();
    const r = await (await call(env, '/records/library/lib_old', { cookie: admin.cookie })).json() as any;
    expect(r).toMatchObject({ title: 'Logo pack', type: 'branding', folder: 'Logos', link: 'https://drive.google.com/drive/folders/abc' });
    const saved = await post({ title: 'Box', type: 'packaging designs', link: '/api/files/f9/box.pdf' });
    expect(saved.type).toBe('packaging');
    const g = await post({ title: 'Guidelines', type: 'brand guidelines' });
    expect(g.type).toBe('branding');
    expect(g.folder ?? null).toBeNull();
    // saved under an old category, it lands in the folder of that name
    expect(await post({ title: 'Fonts', type: 'typography' })).toMatchObject({ type: 'branding', folder: 'Typography' });
    expect(await post({ title: 'Fonts 2', type: 'typography', folder: 'Licences' })).toMatchObject({ type: 'branding', folder: 'Licences' });
    // the old Logos category shows as a folder in Branding
    const list = (await (await folders()).json() as any).folders;
    expect(list).toContainEqual({ category: 'branding', name: 'Logos', count: 1 });
  });
  it('folders: make one, file into it, rename it (its files go with it), remove it (its files stay)', async () => {
    expect((await folders('POST', { category: 'photography', name: 'Campaign shoots' })).status).toBe(200);
    expect((await folders('POST', { category: 'photography', name: 'campaign shoots' })).status).toBe(400);   // already there
    expect((await folders('POST', { category: 'nowhere', name: 'X' })).status).toBe(400);
    expect((await folders('POST', { category: 'photography', name: '  ' })).status).toBe(400);
    let list = (await (await folders()).json() as any).folders;
    expect(list).toContainEqual({ category: 'photography', name: 'Campaign shoots', count: 0 });   // empty folders are kept
    const a = await post({ title: 'Hero shot', type: 'photography', folder: 'Campaign shoots', link: '/api/files/f1/hero.jpg' });
    const b = await post({ title: 'Loose shot', type: 'photography' });
    expect(a.folder).toBe('Campaign shoots');
    list = (await (await folders()).json() as any).folders;
    expect(list).toContainEqual({ category: 'photography', name: 'Campaign shoots', count: 1 });

    const ren = await folders('PATCH', { category: 'photography', name: 'Campaign shoots', to: 'Shoots 2026' });
    expect(ren.status).toBe(200);
    expect(((await ren.json()) as any).folders).toContainEqual({ category: 'photography', name: 'Shoots 2026', count: 1 });
    expect((await (await call(env, `/records/library/${a.id}`, { cookie: admin.cookie })).json() as any).folder).toBe('Shoots 2026');

    const del = await folders('DELETE', { category: 'photography', name: 'Shoots 2026' });
    expect(((await del.json()) as any).moved).toBe(1);
    const after = await (await call(env, `/records/library/${a.id}`, { cookie: admin.cookie })).json() as any;
    expect(after).toMatchObject({ title: 'Hero shot', type: 'photography', link: '/api/files/f1/hero.jpg' });
    expect(after.folder ?? null).toBeNull();
    expect((await (await call(env, `/records/library/${b.id}`, { cookie: admin.cookie })).json() as any).title).toBe('Loose shot');
    const { results } = await env.DB.prepare("SELECT id FROM records WHERE collection = 'library' AND archived = 1").all();
    expect(results).toEqual([]);   // nothing removed
  });
  it('a viewer can see folders but not change them', async () => {
    const viewer = await makeUser(env, 'viewer');
    expect((await call(env, '/library/folders', { method: 'POST', cookie: viewer.cookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ category: 'other', name: 'Nope' }) })).status).toBe(403);
  });
});

describe('Email & SMS', () => {
  it('a send carries its creative (a Figma link or an upload) and its live link', () => {
    const f = COLLECTION_MAP.crm.fields;
    expect(f.find(x => x.key === 'creative')).toMatchObject({ type: 'media', accept: '*/*' });
    expect(f.find(x => x.key === 'live_link')!.type).toBe('url');
  });
  it('the send plan on the calendar: dated sends only, channel and stage underneath, sent ones stay put', () => {
    const items = sendItems([
      { id: 'a', name: 'Launch email', channel: 'email', status: 'design', send_at: '2026-12-20T09:00:00.000Z', creative: 'https://www.figma.com/design/abc/Launch' },
      { id: 'b', name: 'Flash SMS', channel: 'sms', status: 'sent', send_at: '2026-12-02T18:00:00.000Z', creative: '/api/files/f1/sms.png' },
      { id: 'c', name: 'Someday', channel: 'email' },
    ]);
    expect(items.map(i => i.id)).toEqual(['a', 'b']);
    expect(items[0]).toMatchObject({ collection: 'crm', title: 'Launch email', sub: 'Email · Design', card: true, locked: false, thumb: null, start: '2026-12-20T09:00:00.000Z' });
    expect(items[1]).toMatchObject({ sub: 'SMS · Sent', locked: true, thumb: '/api/files/f1/sms.png' });
    expect(items[0].colour).not.toBe(items[1].colour);
  });
  it('the hover on open and click rate: how many received it and how many acted, from Klaviyo’s own counts', () => {
    expect(rateTip({ channel: 'email', delivered: 1200, opens: 540, clicks: 61 }, 'open')).toBe('Received by 1,200 people · Opened by 540 people');
    expect(rateTip({ channel: 'email', delivered: 1200, opens: 540, clicks: 61 }, 'click')).toBe('Received by 1,200 people · Clicked by 61 people');
    // totals: opens count against email deliveries only
    expect(rateTip({ delivered: 1500, email_delivered: 1200, opens: 1, clicks: 0 }, 'open')).toBe('Received by 1,200 people · Opened by 1 person');
    expect(rateTip({ delivered: 1500, email_delivered: 1200, opens: 1, clicks: 0 }, 'click')).toBe('Received by 1,500 people · Clicked by 0 people');
    // a count Klaviyo didn't give says so; nothing at all, no hover
    expect(rateTip({ channel: 'email', delivered: 800, clicks: null }, 'click')).toBe('Received by 800 people · Clicks: not available');
    expect(rateTip({ channel: 'email' }, 'open')).toBeNull();
  });
});

describe('Campaign reporting', () => {
  it('gathers every piece: influencer collabs, posts and sends, with live links and only reported figures', () => {
    const r = campaignReport({
      creators: [{ id: 'c1', name: 'Ada', handle: '@ada', status: 'posted', gifting: 'Body butter', content_link: 'https://instagram.com/p/ada', cost: 150, results: '2 stories, 1 reel' },
        { id: 'c2', name: 'Bea', status: 'gifted', cost: '50' }],
      posts: [{ id: 'p1', title: 'Launch reel', status: 'published', published_at: '2026-12-01T10:00:00Z', format: 'reel' }, { id: 'p2', title: 'Teaser', status: 'planned', date: '2026-12-20T10:00:00Z', permalink: null }],
      media: [{ id: 'm1', post_id: 'p1', permalink: 'https://instagram.com/p/m1', image: 'https://cdn/x.jpg', likes: 30, comments: 2, insights: { reach: 900, views: 2000, shares: 14, saved: 9 }, interactions: 55 }],
      sends: [{ id: 's1', name: 'Launch email', channel: 'email', klaviyo_id: 'K1', creative: 'https://www.figma.com/design/abc', live_link: 'https://view.klaviyo.com/x' },
        { id: 's2', name: 'Launch SMS', channel: 'sms', klaviyo_id: 'K2' }, { id: 's3', name: 'Reminder', channel: 'email' }],
      klaviyo: [{ id: 'K1', recipients: 1000, delivered: 990, open_rate: 0.5, click_rate: 0.04, conversion_value: 320.5, conversions: 6 }, { id: 'K2', recipients: 400, delivered: 398, open_rate: 0.9, click_rate: 0.1, conversion_value: 0 }],
      igConnected: true, klaviyoConnected: true,
    });
    expect(r.influencers[0]).toMatchObject({ name: 'Ada', gifted: 'Body butter', live: 'https://instagram.com/p/ada', cost: 150, results: '2 stories, 1 reel' });
    expect(r.influencers[1]).toMatchObject({ live: null, cost: 50 });
    expect(r.content[0]).toMatchObject({ title: 'Launch reel', live: 'https://instagram.com/p/m1', matched: true, reach: 900, views: 2000, likes: 30, comments: 2, shares: 14, saves: 9, interactions: 55, date: '2026-12-01T10:00:00Z' });
    expect(r.content[1]).toMatchObject({ live: null, matched: false, reach: null, likes: null });   // not published: nothing made up
    expect(r.emails[0]).toMatchObject({ creative: 'https://www.figma.com/design/abc', live: 'https://view.klaviyo.com/x', found: true, recipients: 1000, delivered: 990, open_rate: 0.5, revenue: 320.5 });
    expect(r.emails[1]).toMatchObject({ channel: 'sms', open_rate: null, click_rate: 0.1, revenue: 0 });   // SMS has no opens; zero revenue stays zero
    expect(r.emails[2]).toMatchObject({ found: false, recipients: null, revenue: null });
    expect(r.totals).toMatchObject({ pieces: 7, influencers: 2, influencer_live: 1, influencer_cost: 200, posts: 2, posts_live: 1, reach: 900, interactions: 55, emails: 3, recipients: 1400, email_revenue: 320.5 });
    const empty = campaignReport({ creators: [], posts: [], sends: [], media: [], klaviyo: null, igConnected: false, klaviyoConnected: false });
    expect(empty.totals).toMatchObject({ pieces: 0, reach: null, recipients: null, email_revenue: null, influencer_cost: null });
  });
});

describe('content pillars', () => {
  it('shows how each pillar is used across posts and ideas', () => {
    const posts = [{ id: 'a', pillar: 'Product', status: 'published', date: '2026-12-01' }, { id: 'b', pillar: 'product', status: 'planned', date: '2026-12-20' },
      { id: 'c', pillar: 'Product', status: 'unscheduled' }, { id: 'd', pillar: 'Education', status: 'planned', date: '2026-12-21' }, { id: 'e', status: 'planned' }];
    const ideas = [{ id: 'i', pillar: 'Education' }, { id: 'j', pillar: 'Education' }];
    const [p, e, x] = pillarUsage([{ name: 'Product' }, { name: 'Education' }, { name: 'Lifestyle' }], posts, ideas);
    expect(p).toMatchObject({ posts: 3, published: 1, planned: 1, unscheduled: 1, ideas: 0, share: 0.75 });
    expect(e).toMatchObject({ posts: 1, planned: 1, ideas: 2, share: 0.25 });
    expect(x).toMatchObject({ posts: 0, share: 0 });
  });

  let env: Env, dispose: () => Promise<void>, admin: { cookie: string }, viewer: { cookie: string };
  beforeAll(async () => { ({ env, dispose } = await startEnv()); admin = await makeUser(env, 'super_admin'); viewer = await makeUser(env, 'viewer'); }, 60_000);
  afterAll(async () => { await dispose?.(); });
  const req = (path: string, body?: any, who = admin) => call(env, path, { method: body ? 'POST' : 'GET', cookie: who.cookie, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    .then(async r => ({ status: r.status, body: await r.json() as any }));
  const pillar = async (name: string) => (await req('/pillars')).body.pillars.find((p: any) => p.name === name);

  it('each pillar keeps its own write-up: description, goal, guidelines, examples, hashtags and notes', async () => {
    const edu = await pillar('Education');
    expect(edu.details).toEqual({});
    const r = await req(`/pillars/${edu.optionId}`, { details: { description: ' How-tos and ingredients. ', guidelines: 'Short, clear steps.', notes: 'Film at the studio', nonsense: 'x' } });
    expect(r.status).toBe(200);
    expect(r.body.pillar.details).toEqual({ description: 'How-tos and ingredients.', guidelines: 'Short, clear steps.', notes: 'Film at the studio' });
    expect((await pillar('Education')).details.guidelines).toBe('Short, clear steps.');
  });
  it('saving the list (reordering, the feed settings) keeps every pillar’s write-up', async () => {
    const list = (await req('/pillars')).body.pillars.reverse().map((p: any) => ({ optionId: p.optionId, name: p.name, colour: p.colour }));
    expect((await req('/feed/settings', { pillars: list })).status).toBe(200);
    const after = (await req('/pillars')).body.pillars;
    expect(after[0].name).toBe(list[0].name);
    expect(after.find((p: any) => p.name === 'Education').details.description).toBe('How-tos and ingredients.');
  });
  it('renaming on its page moves its posts across; a new pillar can be added; names must be unique', async () => {
    await req('/records/posts', { title: 'How I layer', pillar: 'Education', status: 'unscheduled' });
    const edu = await pillar('Education');
    expect((await req(`/pillars/${edu.optionId}`, { name: 'Learn', colour: '#97c2cc' })).status).toBe(200);
    const posts = (await req('/records/posts')).body;
    expect((posts.rows || posts).find((p: any) => p.title === 'How I layer').pillar).toBe('Learn');
    expect((await pillar('Learn')).details.description).toBe('How-tos and ingredients.');
    const added = await req('/pillars', { name: 'Rituals', colour: '#c9dccb', details: { goal: 'Show the routine' } });
    expect(added.body.pillar).toMatchObject({ name: 'Rituals', colour: '#c9dccb', details: { goal: 'Show the routine' } });
    expect((await req('/pillars', { name: 'rituals' })).status).toBe(400);
    expect((await req('/pillars', { name: '  ' })).status).toBe(400);
    expect((await req('/pillars/pil_nope', { name: 'X' })).status).toBe(404);
  });
  it('only people who can edit Brand & Marketing change pillars', async () => {
    expect((await req('/pillars', { name: 'Sneaky' }, viewer)).status).toBe(403);
    expect(await pillar('Sneaky')).toBeUndefined();
  });
});
