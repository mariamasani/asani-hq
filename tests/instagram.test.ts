// Instagram, read-only: connecting with OAuth, syncing insights and posts into history, and the numbers the
// Overview and Reporting tabs show. Instagram's servers are replaced by a fake that answers like the real API.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../functions/_lib/core';
import { needsSync } from '../functions/_lib/instagram';
import { call, makeUser, startEnv } from './helpers';

let env: Env, dispose: () => Promise<void>;
let owner: { id: string; cookie: string }, admin: { id: string; cookie: string }, outsider: { id: string; cookie: string };
const realFetch = globalThis.fetch;
const seen: { method: string; url: string }[] = [];
const DAY = 86400000;
const iso = (daysAgo: number) => new Date(Date.now() - daysAgo * DAY).toISOString();
const UID = '17841400000000001';
const MEDIA = [
  { id: 'm1', caption: 'Glow serum\nmore', media_type: 'IMAGE', media_product_type: 'FEED', media_url: 'https://cdn.ig/m1.jpg', permalink: 'https://www.instagram.com/p/AAA/', timestamp: iso(2), like_count: 40, comments_count: 4 },
  { id: 'm2', caption: 'Routine reel', media_type: 'VIDEO', media_product_type: 'REELS', media_url: 'https://cdn.ig/m2.mp4', thumbnail_url: 'https://cdn.ig/m2.jpg', permalink: 'https://www.instagram.com/reel/BBB/', timestamp: iso(3), like_count: 90, comments_count: 9 },
  { id: 'm3', caption: 'Old carousel', media_type: 'CAROUSEL_ALBUM', media_product_type: 'FEED', media_url: 'https://cdn.ig/m3.jpg', permalink: 'https://www.instagram.com/p/CCC/', timestamp: iso(45), like_count: 10, comments_count: 1 },
];
const MEDIA_INSIGHTS: Record<string, Record<string, number>> = {
  m1: { reach: 400, views: 600, likes: 40, comments: 4, shares: 6, saved: 10, total_interactions: 60 },
  m2: { reach: 1000, views: 2500, likes: 90, comments: 9, shares: 21, saved: 30, total_interactions: 150 },
  m3: { reach: 100, likes: 10, comments: 1, saved: 1, shares: 0 },
};
let followers = 1200;
const fb = { assigned: true, granular: true, insights: true };   // what the fake Meta shares on a unified login
const reply = (body: any, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const graphError = (message: string, code = 100) => reply({ error: { message, type: 'OAuthException', code } }, 400);

async function fakeInstagram(input: RequestInfo | URL, init?: RequestInit) {
  const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (!/(^|\.)instagram\.com$/.test(u.hostname) && u.hostname !== 'graph.facebook.com') return realFetch(input as any, init);
  seen.push({ method: init?.method || 'GET', url: u.href });
  const q = u.searchParams, path = u.pathname;
  // Unified login (Facebook Login for Business) on graph.facebook.com
  if (u.hostname === 'graph.facebook.com') {
    if (path.endsWith('/oauth/access_token')) {
      if (q.get('grant_type') === 'fb_exchange_token') return reply({ access_token: 'FB_LONG_TOKEN', token_type: 'bearer', expires_in: 5184000 });
      return q.get('code') === 'fb-code' ? reply({ access_token: 'SYSTEM_USER_TOKEN', token_type: 'bearer' }) : reply({ error: { message: 'Invalid verification code format.', code: 100 } }, 400);
    }
    if (path.endsWith('/me/assigned_instagram_accounts')) return reply({ data: fb.assigned ? [{ id: UID, username: 'asanibeauty' }] : [] });
    if (path.endsWith('/me/accounts')) return reply({ data: [] });
    if (path.endsWith('/debug_token')) {
      expect(q.get('access_token')).toBe('META_APP|meta-secret');
      const scopes = fb.insights ? ['instagram_basic', 'instagram_manage_insights'] : ['instagram_basic'];
      if (!fb.granular) return reply({ data: { is_valid: true, scopes, granular_scopes: [] } });
      return reply({ data: { is_valid: true, scopes, granular_scopes: scopes.map(scope => ({ scope, target_ids: [UID] })) } });
    }
    if (path.endsWith(`/${UID}`)) {
      expect(q.get('fields')).not.toContain('account_type');
      return reply({ id: UID, username: 'asanibeauty', name: 'Aṣani', profile_picture_url: 'https://cdn.ig/me.jpg', followers_count: followers, follows_count: 210, media_count: 3 });
    }
  }
  if (u.hostname === 'api.instagram.com' && path === '/oauth/access_token') {
    const body = new URLSearchParams(String(init?.body));
    return body.get('code') === 'good-code' ? reply({ access_token: 'SHORT_TOKEN', user_id: UID, permissions: ['instagram_business_basic'] }) : reply({ error_message: 'Invalid code' }, 400);
  }
  if (path === '/access_token') return reply({ access_token: 'LONG_TOKEN_abc123', token_type: 'bearer', expires_in: 5184000 });
  if (path === '/refresh_access_token') return reply({ access_token: 'REFRESHED_TOKEN_xyz', expires_in: 5184000 });
  if (path.endsWith('/me')) return reply({ user_id: UID, username: 'asanibeauty', name: 'Aṣani', profile_picture_url: 'https://cdn.ig/me.jpg', followers_count: followers, follows_count: 210, media_count: 3, account_type: 'BUSINESS' });
  if (path.endsWith(`/${UID}/media`)) return reply({ data: MEDIA });
  if (path.endsWith(`/${UID}/insights`)) {
    const metric = q.get('metric')!;
    if (metric === 'follower_count') return reply({ data: [{ name: 'follower_count', period: 'day', values: [1, 2, 3].map(n => ({ value: 5, end_time: iso(n) })) }] });
    if (metric === 'follower_demographics') {
      const rows: Record<string, [string, number][]> = { age: [['25-34', 600], ['18-24', 400]], gender: [['F', 900], ['M', 100]], country: [['GB', 700], ['US', 300]] };
      return reply({ data: [{ name: 'follower_demographics', total_value: { breakdowns: [{ dimension_keys: [q.get('breakdown')], results: rows[q.get('breakdown')!].map(([k, v]) => ({ dimension_values: [k], value: v })) }] } }] });
    }
    const names = metric.split(',');
    if (names.includes('website_clicks')) return graphError('(#100) website_clicks is not available for this account');
    const values: Record<string, number> = { reach: 300, views: 900, accounts_engaged: 40, total_interactions: 70, likes: 50, comments: 6, shares: 5, saves: 9, profile_views: 25 };
    return reply({ data: names.map(n => ({ name: n, period: 'day', total_value: { value: values[n] } })) });
  }
  const m = path.match(/\/(m\d)\/insights$/);
  if (m) {
    const want = q.get('metric')!.split(','), have = MEDIA_INSIGHTS[m[1]];
    if (want.some(w => !(w in have))) return graphError('(#100) metric not supported for this media');
    return reply({ data: want.map(n => ({ name: n, period: 'lifetime', values: [{ value: have[n] }] })) });
  }
  return reply({ error: { message: 'Unknown fake endpoint ' + path } }, 404);
}

const req = (who: { cookie: string }, path: string, method = 'GET', body?: any) =>
  call(env, path, { method, cookie: who.cookie, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
const json = async (who: { cookie: string }, path: string, method = 'GET', body?: any) => { const r = await req(who, path, method, body); return { status: r.status, body: await r.json() as any }; };
const setting = async (key: string) => (await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?').bind(key).first<{ value: string }>())?.value ?? null;

beforeAll(async () => {
  ({ env, dispose } = await startEnv());
  globalThis.fetch = fakeInstagram as any;
  owner = await makeUser(env, 'super_admin');
  admin = await makeUser(env, 'admin');
  outsider = await makeUser(env, 'viewer');
});
afterAll(async () => { globalThis.fetch = realFetch; await dispose?.(); });

describe('connecting an Instagram account', () => {
  it('shows as not connected, with nothing made up', async () => {
    const s = await json(owner, '/instagram/status');
    expect(s.body).toMatchObject({ configured: false, connected: false, account: null });
    const o = await json(owner, '/instagram/overview');
    expect(o.body).toMatchObject({ connected: false, followers: null, posts_this_month: null, engagement_rate: null });
  });
  it('the app keys are saved in Settings › Integrations like the other apps', async () => {
    const r = await req(owner, '/admin/integrations/instagram/keys', 'PUT', { values: { INSTAGRAM_APP_ID: '123456', INSTAGRAM_APP_SECRET: 'app-secret-value' } });
    expect(r.status).toBe(200);
    const keys = await json(owner, '/admin/integrations/keys');
    expect(keys.body.instagramRedirect).toBe('https://hq.test/api/instagram/callback');
    expect(keys.body.providers.instagram.find((f: any) => f.key === 'INSTAGRAM_APP_SECRET').value).not.toContain('app-secret');
    const list = await json(owner, '/admin/integrations');
    expect(list.body.find((i: any) => i.key === 'instagram')).toMatchObject({ configured: true, connected: false });
  });
  it('only a Super Admin can start the sign-in, which asks only to read the profile and insights', async () => {
    const no = await req(admin, '/instagram/connect');
    expect(no.headers.get('location')).toContain('instagram=forbidden');
    const r = await req(owner, '/instagram/connect');
    expect(r.status).toBe(302);
    const to = new URL(r.headers.get('location')!);
    expect(to.origin + to.pathname).toBe('https://www.instagram.com/oauth/authorize');
    expect(to.searchParams.get('client_id')).toBe('123456');
    expect(to.searchParams.get('redirect_uri')).toBe('https://hq.test/api/instagram/callback');
    expect(to.searchParams.get('scope')).toBe('instagram_business_basic,instagram_business_manage_insights');
    expect(to.searchParams.get('scope')).not.toMatch(/publish|content/);
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM oauth_states WHERE id = ? AND purpose = 'instagram'").bind(to.searchParams.get('state')).first('n')).toBe(1);
  });
  it('refuses a sign-in it didn’t start', async () => {
    const r = await req(owner, '/instagram/callback?code=good-code&state=made-up');
    expect(r.headers.get('location')).toContain('instagram=expired');
    expect((await json(owner, '/instagram/status')).body.connected).toBe(false);
  });
  it('finishes the sign-in, keeps the token encrypted and logs who connected it', async () => {
    const start = await req(owner, '/instagram/connect');
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    const r = await req(owner, `/instagram/callback?code=good-code%23_&state=${state}`);
    expect(r.headers.get('location')).toBe('/settings?tab=integrations&instagram=connected');
    const s = await json(owner, '/instagram/status');
    expect(s.body).toMatchObject({ connected: true, account: { username: 'asanibeauty', followers: 1200, follows: 210, media_count: 3 } });
    expect(await setting('instagram_token')).not.toContain('LONG_TOKEN');
    expect(await setting('instagram_account')).not.toContain('LONG_TOKEN');
    expect(await env.DB.prepare("SELECT summary FROM audit_log WHERE entity_id = 'instagram' ORDER BY id DESC LIMIT 1").first('summary')).toBe('Connected Instagram @asanibeauty');
  });
});

describe('syncing', () => {
  let linked: string, sameDay: string;
  beforeAll(async () => {
    // planner posts: one with its Instagram link pasted in, one planned for the same day as the Reel
    linked = (await json(owner, '/records/posts', 'POST', { title: 'Serum launch', status: 'published', date: MEDIA[0].timestamp, permalink: 'https://instagram.com/p/AAA', format: 'static', pillar: 'Product', platform: ['instagram'] })).body.id;
    sameDay = (await json(owner, '/records/posts', 'POST', { title: 'Routine', status: 'scheduled', date: MEDIA[1].timestamp, format: 'reel', pillar: 'Education', platform: ['instagram'] })).body.id;
  });
  it('people without Brand & Marketing can’t see or sync Instagram', async () => {
    expect((await req(outsider, '/instagram/overview')).status).toBe(403);
    expect((await req(outsider, '/instagram/report')).status).toBe(403);
    expect((await req(outsider, '/instagram/sync', 'POST')).status).toBe(403);
  });
  it('stores daily history, posts and their insights, a little at a time', async () => {
    const before = await env.DB.prepare("SELECT data FROM records WHERE collection = 'posts'").all<any>();
    const r = await json(owner, '/instagram/sync', 'POST');
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    const days = await env.DB.prepare("SELECT COUNT(*) AS n FROM ig_daily WHERE metrics LIKE '%_done%'").first<number>('n');
    expect(days).toBeGreaterThanOrEqual(10);
    // a second sync carries on where the first stopped
    await json(owner, '/instagram/sync', 'POST');
    expect(await env.DB.prepare("SELECT COUNT(*) AS n FROM ig_daily WHERE metrics LIKE '%_done%'").first<number>('n')).toBe(30);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM ig_media WHERE insights_at IS NOT NULL').first('n')).toBe(3);
    // planner records are never changed by a sync
    const after = await env.DB.prepare("SELECT data FROM records WHERE collection = 'posts'").all<any>();
    expect(after.results).toEqual(before.results);
    // nothing was ever sent to Instagram except reads and the sign-in
    expect(seen.filter(s => s.method !== 'GET' && !s.url.startsWith('https://api.instagram.com/oauth/access_token'))).toEqual([]);
  });
  it('matches Instagram posts to planner posts by link, or by being the only one that day', async () => {
    const links = Object.fromEntries((await json(owner, '/instagram/media')).body.map((m: any) => [m.id, m.post_id]));
    expect(links).toEqual({ m1: linked, m2: sameDay, m3: null });
  });
  it('a metric Instagram refuses is remembered and shown as unavailable, not as zero', async () => {
    const o = (await json(owner, '/instagram/overview')).body;
    expect(o.unsupported).toEqual(['website_clicks']);
    expect(o.totals.website_clicks).toBeNull();
    expect(o.totals.profile_views).toBe(25 * 30);
  });
  it('the Overview: followers, 30-day reach and engagement, and the comparison only where history exists', async () => {
    const o = (await json(owner, '/instagram/overview')).body;
    expect(o.followers).toBe(1200);
    expect(o.totals.reach).toBe(300 * 30);
    expect(o.totals.accounts_engaged).toBe(40 * 30);
    expect(o.new_followers).toBe(15);
    // m1 60/400 and m2 150/1000, averaged; m3 is older than 30 days
    expect(o.engagement_rate).toBeCloseTo((0.15 + 0.15) / 2);
    expect(o.posts_rated).toBe(2);
    expect(o.previous).toBeNull();
    expect(o.history.at(-1)).toMatchObject({ followers: 1200 });
  });
  it('follower growth comes from the daily totals once there are two', async () => {
    await env.DB.prepare('UPDATE ig_daily SET followers = 1150 WHERE day = ?').bind(new Date(Date.now() - 5 * DAY).toISOString().slice(0, 10)).run();
    const o = (await json(owner, '/instagram/overview')).body;
    expect(o.followers_change).toBe(1200 - 1150);
  });
  it('the report: totals, best posts and Reels, formats, pillars, audience', async () => {
    const to = new Date(Date.now() - DAY).toISOString().slice(0, 10), from = new Date(Date.now() - 7 * DAY).toISOString().slice(0, 10);
    const r = (await json(owner, `/instagram/report?from=${from}&to=${to}`)).body;
    expect(r).toMatchObject({ from, to, days: 7, days_covered: 7, posts: 2 });
    expect(r.totals).toMatchObject({ likes: 350, comments: 42, shares: 35, saves: 63, reach: 2100, website_clicks: null });
    expect(r.previous.likes).toBe(350);
    expect(r.best_posts.map((p: any) => p.id)).toEqual(['m1']);
    expect(r.best_reels.map((p: any) => p.id)).toEqual(['m2']);
    expect(r.best_reels[0]).toMatchObject({ title: 'Routine', interactions: 150, rate: 0.15, pillar: 'Education' });
    expect(r.formats.map((f: any) => f.name)).toEqual(['reel', 'static']);
    expect(r.pillars.map((f: any) => [f.name, f.posts])).toEqual([['Education', 1], ['Product', 1]]);
    expect(r.audience).toMatchObject({ available: true, gender: [{ label: 'F', value: 900 }, { label: 'M', value: 100 }] });
    expect(r.daily).toHaveLength(7);
  });
  it('rejects a backwards period', async () => {
    expect((await req(owner, '/instagram/report?from=2026-12-10&to=2026-12-01')).status).toBe(400);
  });
  it('refreshes the 60-day token before it runs out', async () => {
    const a = JSON.parse((await setting('instagram_account'))!);
    a.token_expires_at = new Date(Date.now() + 10 * DAY).toISOString();
    await env.DB.prepare("UPDATE app_settings SET value = ? WHERE key = 'instagram_account'").bind(JSON.stringify(a)).run();
    seen.length = 0;
    await json(owner, '/instagram/sync', 'POST');
    expect(seen.some(s => s.url.includes('/refresh_access_token'))).toBe(true);
    expect(seen.filter(s => s.url.includes('/me?')).at(-1)!.url).toContain('access_token=REFRESHED_TOKEN_xyz');
    expect(new Date(JSON.parse((await setting('instagram_account'))!).token_expires_at).getTime()).toBeGreaterThan(Date.now() + 50 * DAY);
  });
  it('syncs again by itself only when the last one is over 6 hours old', () => {
    expect(needsSync({ connected: true, last_sync: iso(0) })).toBe(false);
    expect(needsSync({ connected: true, last_sync: new Date(Date.now() - 7 * 3600000).toISOString() })).toBe(true);
    expect(needsSync({ connected: false, last_sync: null })).toBe(false);
    expect(needsSync({ connected: true, last_sync: null, last_error_at: iso(0) })).toBe(false);
  });
  it('a revoked sign-in says to reconnect', async () => {
    globalThis.fetch = (async (i: any, init?: any) => String(i).includes('graph.instagram.com') ? graphError('Error validating access token', 190) : fakeInstagram(i, init)) as any;
    const r = await json(owner, '/instagram/sync', 'POST');
    globalThis.fetch = fakeInstagram as any;
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/Connect it again/);
    expect((await json(owner, '/instagram/status')).body.last_error).toMatch(/Connect it again/);
  });
});

describe('disconnecting', () => {
  it('only a Super Admin can, and the history stays', async () => {
    expect((await req(admin, '/instagram/disconnect', 'POST')).status).toBe(403);
    const rows = await env.DB.prepare('SELECT COUNT(*) AS n FROM ig_daily').first<number>('n');
    expect((await req(owner, '/instagram/disconnect', 'POST')).status).toBe(200);
    expect((await json(owner, '/instagram/status')).body.connected).toBe(false);
    expect(await setting('instagram_token')).toBe('null');
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM ig_daily').first<number>('n')).toBe(rows);
  });
});

describe('Unified login (Meta apps created from late 2026)', () => {
  it('signs in through Facebook Login for Business with the configuration ID, asking for no scopes itself', async () => {
    await req(owner, '/instagram/disconnect', 'POST');
    const k = await req(owner, '/admin/integrations/instagram/keys', 'PUT', { values: { INSTAGRAM_APP_ID: 'META_APP', INSTAGRAM_APP_SECRET: 'meta-secret', INSTAGRAM_CONFIG_ID: '998877' } });
    expect(k.status).toBe(200);
    const r = await req(owner, '/instagram/connect');
    const to = new URL(r.headers.get('location')!);
    expect(to.origin).toBe('https://www.facebook.com');
    expect(to.pathname).toMatch(/^\/v\d+\.\d+\/dialog\/oauth$/);
    expect(to.searchParams.get('client_id')).toBe('META_APP');
    expect(to.searchParams.get('config_id')).toBe('998877');
    expect(to.searchParams.get('response_type')).toBe('code');
    expect(to.searchParams.get('redirect_uri')).toBe('https://hq.test/api/instagram/callback');
    expect(to.searchParams.get('scope')).toBeNull();
  });
  it('finds the shared Instagram account, keeps the token sealed and syncs from graph.facebook.com', async () => {
    const start = await req(owner, '/instagram/connect');
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    seen.length = 0;
    const r = await req(owner, `/instagram/callback?code=fb-code&state=${state}`);
    expect(r.headers.get('location')).toBe('/settings?tab=integrations&instagram=connected');
    const s = await json(owner, '/instagram/status');
    expect(s.body).toMatchObject({ connected: true, account: { username: 'asanibeauty', followers: 1200 } });
    expect(await setting('instagram_token')).not.toContain('SYSTEM_USER_TOKEN');
    const acc = JSON.parse((await setting('instagram_account'))!);
    expect(acc).toMatchObject({ login: 'unified', user_id: UID, token_expires_at: null });
    // a non-expiring token isn't swapped
    expect(seen.some(x => x.url.includes('fb_exchange_token'))).toBe(false);
    seen.length = 0;
    const sync = await json(owner, '/instagram/sync', 'POST');
    expect(sync.body.ok).toBe(true);
    expect(seen.length).toBeGreaterThan(3);
    expect(seen.every(x => new URL(x.url).hostname === 'graph.facebook.com')).toBe(true);
    expect(seen.some(x => x.url.includes('refresh_access_token'))).toBe(false);
    expect(seen.every(x => x.method === 'GET')).toBe(true); // read-only
    const o = await json(owner, '/instagram/overview');
    expect(o.body.connected).toBe(true);
  });
  it('falls back to the token’s permissions, and says what it checked when no account was shared', async () => {
    const connectWith = async () => {
      const start = await req(owner, '/instagram/connect');
      const state = new URL(start.headers.get('location')!).searchParams.get('state');
      return req(owner, `/instagram/callback?code=fb-code&state=${state}`);
    };
    fb.assigned = false;
    expect((await connectWith()).headers.get('location')).toContain('instagram=connected');
    fb.granular = false;
    await req(owner, '/instagram/disconnect', 'POST');
    // the first sync, started in the background by the sign-in above, mustn't reconnect the account
    await new Promise(r => setTimeout(r, 400));
    expect((await json(owner, '/instagram/status')).body.connected).toBe(false);
    expect((await connectWith()).headers.get('location')).toContain('instagram=failed');
    const list = await json(owner, '/admin/integrations');
    const err = list.body.find((i: any) => i.key === 'instagram').last_error;
    expect(err).toContain('didn\'t share an Instagram account');
    expect(err).toContain('assigned Instagram accounts: none');
    expect(err).toContain('permissions granted: instagram_basic');
    fb.assigned = true; fb.granular = true;
    expect((await connectWith()).headers.get('location')).toContain('instagram=connected');
  });
  it('without the insights permission, syncs what it can, says what’s missing, and picks insights up after a reconnect', async () => {
    const connectWith = async () => {
      const start = await req(owner, '/instagram/connect');
      const state = new URL(start.headers.get('location')!).searchParams.get('state');
      return req(owner, `/instagram/callback?code=fb-code&state=${state}`);
    };
    await new Promise(r => setTimeout(r, 300)); // let the last background sync finish
    fb.insights = false;
    expect((await connectWith()).headers.get('location')).toContain('instagram=connected');
    await new Promise(r => setTimeout(r, 300));
    const st = await json(owner, '/instagram/status');
    expect(st.body).toMatchObject({ connected: true, login: 'unified', insights: false, scopes: ['instagram_basic'] });
    seen.length = 0;
    const sync = await json(owner, '/instagram/sync', 'POST');
    expect(sync.body.ok).toBe(true);
    expect(sync.body.message).toContain('instagram_manage_insights');
    expect(seen.some(x => x.url.includes('/insights'))).toBe(false);          // no calls Meta would refuse
    expect(seen.some(x => x.url.includes(`/${UID}/media`))).toBe(true);        // posts, likes and comments still come in
    const o = await json(owner, '/instagram/overview');
    expect(o.body.insights).toBe(false);
    expect(o.body.unsupported).toEqual(expect.arrayContaining(['reach', 'views', 'new_followers']));
    expect(o.body.followers).toBe(1200);
    const list = await json(owner, '/admin/integrations');
    expect(list.body.find((i: any) => i.key === 'instagram').detail).toContain('instagram_manage_insights');
    // after the permission is added to the configuration, a reconnect brings insights back
    fb.insights = true;
    await connectWith();
    // the account is re-read in the background after a connect: wait for it rather than a fixed time
    await expect.poll(async () => (await json(owner, '/instagram/status')).body.insights, { timeout: 5000, interval: 100 }).toBe(true);
    seen.length = 0;
    await json(owner, '/instagram/sync', 'POST');
    expect(seen.some(x => x.url.includes(`/${UID}/insights`))).toBe(true);
    expect((await json(owner, '/instagram/overview')).body.unsupported).not.toContain('reach');
  });
  it('reports a sign-in Meta refuses, and older apps without a configuration ID keep Instagram login', async () => {
    const start = await req(owner, '/instagram/connect');
    const state = new URL(start.headers.get('location')!).searchParams.get('state');
    const bad = await req(owner, `/instagram/callback?code=wrong&state=${state}`);
    expect(bad.headers.get('location')).toContain('instagram=failed');
    await req(owner, '/admin/integrations/instagram/keys', 'PUT', { values: { INSTAGRAM_CONFIG_ID: '' } });
    const r = await req(owner, '/instagram/connect');
    expect(new URL(r.headers.get('location')!).origin).toBe('https://www.instagram.com');
  });
});
