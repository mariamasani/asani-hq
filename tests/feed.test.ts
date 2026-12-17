// The Instagram feed preview reads and saves our own posts; content pillars; the Drive media routes.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../functions/_lib/core';
import { feedFormat, media, toFeedPost } from '../functions/_lib/feed';
import { driveRoute } from '../functions/_lib/drive-route';
import { JPEG, PNG, call, makeUser, startEnv } from './helpers';

let env: Env, dispose: () => Promise<void>;
let admin: { id: string; cookie: string }, viewer: { id: string; cookie: string }, contributor: { id: string; cookie: string };
const json = (body: any) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const post = async (who: { cookie: string }, data: any) => {
  const r = await call(env, '/records/posts', { ...json(data), cookie: who.cookie });
  expect(r.status).toBeLessThan(300);
  return (await r.json() as any).id as string;
};
const data = async (id: string) => JSON.parse((await env.DB.prepare('SELECT data FROM records WHERE id = ?').bind(id).first<{ data: string }>())!.data);
const feed = async (who = admin) => (await call(env, '/feed', { cookie: who.cookie })).json() as Promise<any>;

beforeAll(async () => {
  ({ env, dispose } = await startEnv());
  admin = await makeUser(env, 'admin');
  viewer = await makeUser(env, 'viewer');
  contributor = await makeUser(env, 'contributor');
  // give the viewer and contributor Brand & Marketing through a team
  await env.DB.prepare(`INSERT INTO teams (id, name, sections) VALUES ('team_mkt', 'Feed test team', '["marketing"]')`).run();
  for (const u of [viewer, contributor]) await env.DB.prepare('INSERT INTO team_members (team_id, user_id) VALUES (?, ?)').bind('team_mkt', u.id).run();
});
afterAll(async () => { await dispose?.(); });

describe('feed data comes from our posts', () => {
  it('Instagram posts only, with Drive links by id and uploads by address', async () => {
    const drive = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012345/view';
    const reel = await post(admin, { title: 'Reel', date: '2026-12-20T18:00:00.000Z', platform: ['instagram'], format: 'reel', asset: drive, image: '/api/files/file_1/cover.png', pillar: 'product', caption: 'hi #asani' });
    const idea = await post(admin, { title: 'Undated idea', platform: ['instagram'], format: 'carousel' });
    const story = await post(admin, { title: 'Story', date: '2026-12-21T18:00:00.000Z', platform: ['instagram'], format: 'story' });
    const tiktok = await post(admin, { title: 'TikTok', date: '2026-12-21T18:00:00.000Z', platform: ['tiktok'] });
    const f = await feed();
    expect(f.canEdit).toBe(true);
    const ids = f.posts.map((p: any) => p.id);
    expect(ids).toContain(reel);
    expect(ids).not.toContain(idea);   // unscheduled: it joins the feed once it has a date
    expect(ids).not.toContain(story);
    expect(ids).not.toContain(tiktok);
    const r = f.posts.find((p: any) => p.id === reel);
    expect(r).toMatchObject({ title: 'Reel', format: 'Reel', pillar: 'Product', caption: 'hi #asani', date: '2026-12-20T18:00:00.000Z',
      video: { id: '1AbCdEfGhIjKlMnOpQrStUvWxYz012345', raw: drive }, cover: { src: '/api/files/file_1/cover.png' }, url: `/marketing/content?post=${reel}` });
    expect(f.pillarColors.Product).toMatch(/^#[0-9a-f]{6}$/);
  });
  it('maps formats and media the way the feed expects', () => {
    expect([feedFormat('reel'), feedFormat('video'), feedFormat('carousel'), feedFormat('static'), feedFormat(null, true)]).toEqual(['Reel', 'Reel', 'Carousel', 'Photo', 'Carousel']);
    expect(media('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz0')).toEqual({ id: '1AbCdEfGhIjKlMnOpQrStUvWxYz0', raw: 'https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz0' });
    expect(media('https://example.com/a.jpg')).toEqual({ src: 'https://example.com/a.jpg' });
    expect(media('')).toBeNull();
    const photo = toFeedPost({ id: 'x', data: { format: 'static', asset: 'https://example.com/a.jpg', pinned: true } }, []);
    expect(photo).toMatchObject({ format: 'Photo', cover: { src: 'https://example.com/a.jpg' }, pinned: true, video: null });
  });
  it('is a preview of the plan only: not synced with the real Instagram account', async () => {
    const { ensureTables } = await import('../functions/_lib/instagram');
    await ensureTables(env);
    // a connected account and a real post that isn't in the plan
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('instagram_account', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(JSON.stringify({ user_id: '1', username: 'realaccount', name: 'Real Name', picture: 'https://cdn.example.com/me.jpg' })).run();
    await env.DB.prepare("INSERT INTO ig_media (id, post_id, caption, media_type, product_type, media_url, permalink, timestamp, updated_at) VALUES ('real1', NULL, 'A real post', 'IMAGE', 'FEED', 'https://cdn.example.com/1.jpg', 'https://instagram.com/p/real1', '2026-11-01T10:00:00Z', '2026-11-02')").run();
    const f = await feed();
    expect(f.posts.some((p: any) => String(p.id).startsWith('ig:') || p.readOnly)).toBe(false);
    expect(f.profile.handle).not.toBe('realaccount');
    expect(f.profile.name).not.toBe('Real Name');
    expect(JSON.stringify(f.profile)).not.toContain('cdn.example.com');
    // the profile in the feed's own settings still shows
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('feed', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .bind(JSON.stringify({ profile: { name: 'Aṣani', handle: 'asani.plan', bio: '', website: '', image: '' }, highlights: [] })).run();
    expect((await feed()).profile).toMatchObject({ handle: 'asani.plan', name: 'Aṣani' });
    await env.DB.prepare("DELETE FROM app_settings WHERE key IN ('instagram_account', 'feed')").run();
    await env.DB.prepare("DELETE FROM ig_media WHERE id = 'real1'").run();
  });
  it('needs Brand & Marketing access', async () => {
    const outsider = await makeUser(env, 'viewer');
    expect((await call(env, '/feed', { cookie: outsider.cookie })).status).toBe(403);
    expect((await call(env, '/feed')).status).toBe(401);
  });
});

describe('the plan grid saves dates to the calendar', () => {
  it('changes dates, clears them, and records who did it', async () => {
    const a = await post(admin, { title: 'A', date: '2026-12-01T18:00:00.000Z', platform: ['instagram'] });
    const b = await post(admin, { title: 'B', date: '2026-12-05T18:00:00.000Z', platform: ['instagram'] });
    const r = await call(env, '/feed/save', { ...json({ updates: [{ id: a, date: '2026-12-05T18:00:00.000Z' }, { id: b, date: null }] }), cookie: admin.cookie });
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true, updated: 2 });
    expect((await data(a)).date).toBe('2026-12-05T18:00:00.000Z');
    expect((await data(b)).date).toBeUndefined();
    expect((await data(b)).status).toBe('unscheduled');   // same rule as dragging it off the calendar
    const log = await env.DB.prepare("SELECT summary FROM audit_log WHERE entity_id = ? AND action = 'update'").bind(a).first<{ summary: string }>();
    expect(log?.summary).toMatch(/scheduled date/);
  });
  it('ignores anything but dates, and refuses people who may not edit', async () => {
    const a = await post(admin, { title: 'Keep', date: '2026-12-01T18:00:00.000Z', platform: ['instagram'] });
    await call(env, '/feed/save', { ...json({ updates: [{ id: a, date: 'soon', title: 'Hacked' }] }), cookie: admin.cookie });
    expect(await data(a)).toMatchObject({ title: 'Keep', date: '2026-12-01T18:00:00.000Z' });
    const r = await call(env, '/feed/save', { ...json({ updates: [{ id: a, date: '2026-12-09' }] }), cookie: viewer.cookie });
    expect(r.status).toBe(403);
    expect((await data(a)).date).toBe('2026-12-01T18:00:00.000Z');
  });
  it('needs the request header that blocks other sites', async () => {
    const r = await call(env, '/feed/save', { ...json({ updates: [] }), cookie: admin.cookie, csrf: false });
    expect(r.status).toBe(400);
  });
});

describe('content pillars', () => {
  const settings = async () => (await call(env, '/feed/settings', { cookie: admin.cookie })).json() as Promise<any>;
  const save = (pillars: any[], who = admin) => call(env, '/feed/settings', { ...json({ pillars }), cookie: who.cookie });

  it('start with the defaults and come with the signed-in person', async () => {
    const me: any = await (await call(env, '/me', { cookie: admin.cookie })).json();
    expect(me.pillars.map((p: any) => p.name)).toContain('Product');
    const s = await settings();
    expect(s.pillars[0]).toMatchObject({ optionId: expect.any(String), name: expect.any(String), colour: expect.stringMatching(/^#/), posts: expect.any(Number) });
  });
  it('renaming one moves every post and idea across; recolour and reorder are kept', async () => {
    const p = await post(admin, { title: 'Pillar post', platform: ['instagram'], pillar: 'Education' });
    const idea = await call(env, '/records/ideas', { ...json({ title: 'An idea', pillar: 'education' }), cookie: admin.cookie }).then(r => r.json() as any);
    const s = await settings();
    const next = s.pillars.map((x: any) => x.name === 'Education' ? { ...x, name: 'How to', colour: '#123456' } : x).reverse();
    expect((await save(next)).status).toBe(200);
    expect((await data(p)).pillar).toBe('How to');
    expect((await data(idea.id)).pillar).toBe('How to');
    const after = await settings();
    expect(after.pillars.map((x: any) => x.name)).toEqual(next.map((x: any) => x.name));
    expect(after.pillars.find((x: any) => x.name === 'How to')).toMatchObject({ colour: '#123456', posts: 2 });
    expect((await feed()).pillarColors['How to']).toBe('#123456');
  });
  it('adding one works; removing one leaves its posts without a pillar', async () => {
    const p = await post(admin, { title: 'Launch post', platform: ['instagram'], pillar: 'Launch' });
    const s = await settings();
    const next = [...s.pillars.filter((x: any) => x.name !== 'Launch'), { optionId: null, name: 'Founder', colour: '#abcdef' }];
    expect((await save(next)).status).toBe(200);
    expect((await data(p)).pillar).toBeUndefined();
    const names = (await settings()).pillars.map((x: any) => x.name);
    expect(names).toContain('Founder');
    expect(names).not.toContain('Launch');
  });
  it('refuses two pillars with the same name, and people without edit access', async () => {
    const s = await settings();
    const r = await save([...s.pillars, { optionId: null, name: s.pillars[0].name.toUpperCase(), colour: '#000000' }]);
    expect(r.status).toBe(400);
    expect(((await r.json()) as any).error).toMatch(/two pillars/);
    expect((await save(s.pillars, viewer)).status).toBe(403);
  });
});

describe('feed profile', () => {
  it('saves the profile and highlights, keeping only real links', async () => {
    const r = await call(env, '/feed/settings', { ...json({ profile: { name: 'Aṣani', handle: '@asani', bio: 'body care', website: 'javascript:alert(1)', image: '' }, highlights: [{ name: 'Shop', image: 'https://example.com/s.jpg' }, { name: '' }] }), cookie: admin.cookie });
    expect(r.status).toBe(200);
    const f = await feed();
    expect(f.profile).toMatchObject({ handle: 'asani', name: 'Aṣani', website: '' });
    expect(f.highlights).toEqual([expect.objectContaining({ name: 'Shop', image: { src: 'https://example.com/s.jpg' } })]);
  });
  it('takes a profile photo and refuses files that are not images', async () => {
    const ok = await call(env, '/feed/photo', { method: 'POST', body: JPEG(), headers: { 'content-type': 'image/jpeg' }, cookie: admin.cookie });
    expect(ok.status).toBe(200);
    const { url } = await ok.json() as any;
    expect((await feed()).profile.image).toEqual({ src: url });
    const bad = await call(env, '/feed/photo', { method: 'POST', body: new TextEncoder().encode('<html>'), headers: { 'content-type': 'image/jpeg' }, cookie: admin.cookie });
    expect(bad.status).toBe(400);
    expect((await call(env, '/feed/photo', { method: 'POST', body: PNG(), cookie: viewer.cookie })).status).toBe(403);
  });
});

describe('Drive media routes (/t, /v, /f)', () => {
  const run = (kind: 't' | 'v' | 'f', id: string, cookie?: string) => driveRoute(kind)({
    request: new Request(`https://hq.test/${kind}/${id}`, { headers: cookie ? { cookie } : {} }), env, params: { id },
  } as any);
  it('only answer signed-in people, and only for Drive-shaped ids', async () => {
    for (const k of ['t', 'v', 'f'] as const) {
      expect((await run(k, '1AbCdEfGhIjKlMnOpQrStUvWxYz012345')).status).toBe(401);
      expect((await run(k, '../etc', admin.cookie)).status).toBe(404);
    }
  });
  it('are routed to the functions, alongside the API', () => {
    expect(JSON.parse(readFileSync('public/_routes.json', 'utf8')).include).toEqual(expect.arrayContaining(['/api/*', '/t/*', '/v/*', '/f/*']));
    for (const k of ['t', 'v', 'f']) expect(readFileSync(`functions/${k}/[id].ts`, 'utf8')).toContain(`driveRoute('${k}')`);
  });
});

describe('the feed pages are built from the uploaded widget', () => {
  it('inlines Sortable, switches to live data and keeps the media routes', () => {
    execFileSync('node', ['scripts/build-feed.mjs', 'node_modules/.cache/feed-test'], { stdio: 'pipe' });
    const app = readFileSync('node_modules/.cache/feed-test/feed/index.html', 'utf8');
    const settings = readFileSync('node_modules/.cache/feed-test/feed/settings.html', 'utf8');
    for (const page of [app, settings]) {
      expect(page).toContain('/*CONFIG*/{"mode":"edit"}');
      expect(page).not.toContain('/*SORTABLE*/');
      expect(page).toMatch(/Sortable/);
      expect(page).not.toMatch(/notion/i);
    }
    expect(app).toContain('fetch("/api/feed", {cache:"no-store"');
    expect(app).toContain('fetch("/api/feed/save"');
    expect(app).toContain('"x-asani":"1"');
    expect(app).toMatch(/"\/t\/" \+ encodeURIComponent\(m\.id\)/);
    expect(app).toMatch(/"\/v\/" \+ encodeURIComponent\(m\.id\)/);
    expect(settings).toContain('post("/api/feed/settings"');
    expect(settings).toContain('post("/api/feed/photo"');
  });
  it('can be shown inside our own pages but not on other sites', () => {
    const h = readFileSync('public/_headers', 'utf8');
    expect(h).toMatch(/\/feed\/\*\n  ! X-Frame-Options\n  X-Frame-Options: SAMEORIGIN\n  Content-Security-Policy: frame-ancestors 'self'/);
  });
});
