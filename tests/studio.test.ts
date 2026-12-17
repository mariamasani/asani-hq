// Content Studio: the shared planner logic, the new idea and post fields, publication dates and turning ideas into posts.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COLLECTION_MAP, POST_STATUS, placePostStatus } from '../shared/collections';
import { formatName, postBlurb, unscheduledPosts } from '../src/studio';
import {
  DATE_RANGES, change, duplicateOf, feedTiles, filterPosts, periodBounds, postItems, postWhen, sortPosts, studioTab, swapDates, thumbUrl, toneOf,
} from '../src/studio';
import { changeText, pdfText } from '../src/report-pdf';
import { rangeFor } from '../src/calendar';
import type { Env } from '../functions/_lib/core';
import { call, makeUser, startEnv } from './helpers';

const pillars = [{ name: 'Product', colour: '#c98b6b' }, { name: 'Education', colour: '#8a9a7b' }];
const DRIVE = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view';
const rows = [
  { id: 'a', title: 'Launch', date: '2026-12-18T18:00:00Z', status: 'planned', format: 'reel', pillar: 'product', image: DRIVE, platform: ['instagram'] },
  { id: 'b', title: 'Behind', date: '2026-12-10T18:00:00Z', published_at: '2026-12-11T09:00:00Z', status: 'published', format: 'static', pillar: 'Education' },
  { id: 'c', title: 'Gift guide', status: 'idea', pillar: 'Product' },
  { id: 'd', title: 'Countdown', date: '2026-12-20T18:00:00Z', status: 'scheduled', format: 'story' },
  { id: 'e', title: 'Pinterest only', date: '2026-12-21T18:00:00Z', status: 'planned', platform: ['pinterest'] },
];

describe('one set of posts for the calendar, list and feed', () => {
  it('a published post sits on the day it went out; others on their planned date', () => {
    expect(postWhen(rows[1])).toBe('2026-12-11T09:00:00Z');
    expect(postWhen(rows[0])).toBe('2026-12-18T18:00:00Z');
    expect(postWhen(rows[2])).toBeNull();
  });
  it('calendar cards carry a thumbnail, the format and a status colour; published ones stay put', () => {
    const items = postItems(rows, pillars);
    expect(items.map(i => i.id)).toEqual(['a', 'b', 'd', 'e']);
    expect(items[0]).toMatchObject({ card: true, sub: 'Reel', tone: 'pink', colour: '#c98b6b', locked: false, thumb: '/t/1AbCdEfGhIjKlMnOpQrStUvWxYz?w=240' });
    expect(items[1]).toMatchObject({ locked: true, tone: 'good', start: '2026-12-11T09:00:00Z' });
    expect(toneOf('scheduled')).toBe('blue');
    expect(toneOf('idea')).toBe('');
  });
  it('a matched Instagram post gives the card its real picture when the plan has none', () => {
    const items = postItems([rows[1]], pillars, new Map([['b', { image: 'https://cdn.example/ig.jpg' }]]));
    expect(items[0].thumb).toBe('https://cdn.example/ig.jpg');
  });
  it('thumbnails: Drive through our route, pictures as they are, videos get an icon instead', () => {
    expect(thumbUrl(DRIVE, 100)).toBe('/t/1AbCdEfGhIjKlMnOpQrStUvWxYz?w=100');
    expect(thumbUrl('/api/files/f1/cover.png')).toBe('/api/files/f1/cover.png');
    expect(thumbUrl('/api/files/f1/clip.mp4')).toBeNull();
    expect(thumbUrl(null)).toBeNull();
  });
  it('filters by status, format and the dates on show', () => {
    const from = new Date('2026-12-14T00:00:00'), to = new Date('2026-12-21T00:00:00');
    const f = (p: any) => filterPosts(rows, { status: '', format: '', range: 'thisweek', ...p }, from, to, true).map(r => r.id);
    expect(f({})).toEqual(['a', 'd']);
    expect(f({ status: 'scheduled' })).toEqual(['d']);
    expect(f({ format: 'reel' })).toEqual(['a']);
    expect(f({ range: 'all' })).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(DATE_RANGES.map(r => r.key)).toEqual(['thisweek', 'twoweeks', 'month', 'all']);
  });
  it('sorts the list by date, title or status, either way', () => {
    expect(sortPosts(rows, 'date', 1).map(r => r.id)).toEqual(['b', 'a', 'd', 'e', 'c']);
    expect(sortPosts(rows, 'title', -1).map(r => r.id)[0]).toBe('e');
    expect(sortPosts(rows, 'status', 1).map(r => r.status)).toEqual(['idea', 'planned', 'planned', 'scheduled', 'published']);
  });
  it('duplicating keeps the content but not the date or publication: the copy waits in Unscheduled Posts', () => {
    const copy = duplicateOf({ ...rows[1], caption: 'Hello', image: DRIVE, permalink: 'https://instagram.com/p/x', idea: 'idea_1', pinned: true, _created_by: 'u', id: 'b' });
    expect(copy).toMatchObject({ title: 'Behind (copy)', status: 'unscheduled', format: 'static', pillar: 'Education', caption: 'Hello', image: DRIVE });
    for (const k of ['id', 'date', 'published_at', 'permalink', 'idea', 'pinned', '_created_by']) expect(copy).not.toHaveProperty(k);
  });
  it('the feed: newest first, Instagram posts only, no stories, and real posts not in the plan are added', () => {
    const media = [
      { id: 'm1', post_id: 'b', timestamp: '2026-12-11T09:00:00Z', image: 'https://cdn/1.jpg', media_type: 'IMAGE' },
      { id: 'm2', post_id: null, timestamp: '2026-11-30T09:00:00Z', image: 'https://cdn/2.jpg', media_type: 'CAROUSEL_ALBUM', caption: 'Old favourite\nmore' },
      { id: 'm3', post_id: null, timestamp: '2026-12-01T09:00:00Z', product_type: 'STORY' },
    ];
    const t = feedTiles(rows, media);
    expect(t.map(x => x.key)).toEqual(['a', 'b', 'ig:m2']);
    expect(t.map(x => x.state)).toEqual(['planned', 'published', 'published']);
    expect(t[1].image).toBe('https://cdn/1.jpg');
    expect(t[2]).toMatchObject({ movable: false, format: 'carousel', title: 'Old favourite', post: null });
    expect(t[0].movable).toBe(true);
    expect(feedTiles([{ ...rows[1], pinned: true }, rows[0]]).map(x => x.key)).toEqual(['b', 'a']);
  });
  it('rearranging the feed swaps two planned posts’ dates, never a published one', () => {
    expect(swapDates(rows, 'a', 'e')).toEqual([{ id: 'a', date: rows[4].date }, { id: 'e', date: rows[0].date }]);
    expect(swapDates(rows, 'a', 'b')).toBeNull();
    expect(swapDates(rows, 'a', 'c')).toBeNull();
    expect(swapDates(rows, 'a', 'a')).toBeNull();
  });
  it('comparisons are only shown when there is something to compare with', () => {
    expect(change(120, 100)).toBeCloseTo(.2);
    expect(change(5, 0)).toBeNull();
    expect(change(null, 3)).toBeNull();
  });
  it('report periods are whole days ending yesterday, or calendar months', () => {
    const today = new Date(2026, 11, 16);
    expect(periodBounds('7', today)).toEqual({ from: '2026-12-09', to: '2026-12-15' });
    expect(periodBounds('30', today)).toEqual({ from: '2026-11-16', to: '2026-12-15' });
    expect(periodBounds('this_month', today)).toEqual({ from: '2026-12-01', to: '2026-12-15' });
    expect(periodBounds('last_month', today)).toEqual({ from: '2026-11-01', to: '2026-11-30' });
  });
  it('the calendar runs Monday to Sunday', () => {
    expect(rangeFor('month', new Date(2026, 11, 16)).from.getDay()).toBe(1);
    expect(rangeFor('thisweek', new Date(2026, 11, 16)).from.getDay()).toBe(1);
  });
});

describe('Unscheduled Posts', () => {
  it('a date makes a post Planned, no date makes it Unscheduled; later stages and published posts keep theirs', () => {
    expect(POST_STATUS.slice(0, 3)).toEqual(['idea', 'unscheduled', 'planned']);
    expect(placePostStatus({ status: 'unscheduled', date: '2026-12-20' })).toBe('planned');
    expect(placePostStatus({ status: 'idea', date: '2026-12-20' })).toBe('planned');
    expect(placePostStatus({ date: '2026-12-20' })).toBe('planned');
    expect(placePostStatus({ status: 'planned', date: null })).toBe('unscheduled');
    expect(placePostStatus({ status: 'idea' })).toBe('unscheduled');
    expect(placePostStatus({})).toBe('unscheduled');
    expect(placePostStatus({ status: 'scheduled', date: null })).toBe('scheduled');
    expect(placePostStatus({ status: 'in progress', date: '2026-12-20' })).toBe('in progress');
    expect(placePostStatus({ status: 'published', date: null })).toBe('published');
  });
  it('lists posts without a date, newest first, filtered by pillar; never published ones', () => {
    const list = [
      { id: 'old', title: 'Old', status: 'unscheduled', pillar: 'Product', _created_at: '2026-12-01' },
      { id: 'new', title: 'New', status: 'unscheduled', pillar: 'education', _created_at: '2026-12-10' },
      { id: 'dated', title: 'Dated', status: 'planned', date: '2026-12-20', _created_at: '2026-12-12' },
      { id: 'pub', title: 'Pub', status: 'published', _created_at: '2026-12-13' },
    ];
    expect(unscheduledPosts(list).map(r => r.id)).toEqual(['new', 'old']);
    expect(unscheduledPosts(list, 'Education').map(r => r.id)).toEqual(['new']);
    expect(formatName('static')).toBe('Static Post');
    expect(formatName('story')).toBe('Stories');
    expect(postBlurb({ id: 'x', brief: '\n  First line\nSecond' })).toBe('First line');
    expect(postBlurb({ id: 'y', caption: 'From the caption' })).toBe('From the caption');
  });
});

describe('Content Studio pages', () => {
  const page = readFileSync('src/pages/ContentStudio.tsx', 'utf8');
  it('has five tabs, Overview first, Pillars in their own place, and no separate Grid tab', () => {
    expect(studioTab(null)).toBe('overview');
    expect(studioTab('grid')).toBe('overview');
    expect(studioTab('reporting')).toBe('reporting');
    expect(studioTab('pillars')).toBe('pillars');
    expect(readFileSync('src/studio.ts', 'utf8')).toMatch(/\{ key: 'overview', label: 'Overview' \}, \{ key: 'calendar', label: 'Calendar' \}, \{ key: 'ideas', label: 'Ideas' \}, \{ key: 'pillars', label: 'Pillars' \}, \{ key: 'reporting', label: 'Reporting' \}/);
  });
  it('the feed preview opens a post as the Instagram mock-up first, sized to the screen, without pillars', () => {
    const app = readFileSync('feed/app.html', 'utf8');
    expect(app).toContain('cur = {list:o, i:idx, raw:false}');
    expect(app).toMatch(/\.post\{[^}]*width:min\(100%, 560px, calc\(\(100vh - 330px\) \* 4 \/ 5\)\)/);   // larger when it has the room (in HQ the viewer takes the whole window), still fits the screen
    expect(app).not.toContain('tgRow("contentMap"');
    expect(app).not.toContain('l2.push(esc(x.pillar))');
    expect(readFileSync('feed/settings.html', 'utf8')).not.toContain('<h2>Content pillars</h2>');
  });
  it('the feed preview beside the planner is the original widget, not a simplified copy', () => {
    expect(page).toMatch(/<div className=\{'studio-split'[\s\S]*<section className="card planner">[\s\S]*<FeedFrame/);
    expect(page).toContain('<iframe ref={ref} src="/feed/"');
    expect(page).not.toContain('function FeedPanel');
    const app = readFileSync('feed/app.html', 'utf8');
    for (const part of ['id="bPlan"', 'bReadyOut', 'id="bMenu"', '/feed/settings', 'function openPost', 'carousel', '<video', 'View preview', 'showHighlights', 'Duplicate post'])
      expect(app, part).toContain(part);
  });
  it('the post editor has no Owner field', () => {
    expect(COLLECTION_MAP.posts.fields.map(f => f.key)).not.toContain('owner');
  });
  it('never offers publishing or scheduling to Instagram', () => {
    const all = page + readFileSync('functions/_lib/instagram.ts', 'utf8') + readFileSync('src/studio.ts', 'utf8');
    expect(all).not.toMatch(/content_publish|media_publish|\/media\?[^'"]*image_url|publish to instagram/i);
    expect(readFileSync('functions/_lib/instagram.ts', 'utf8')).toContain("IG_SCOPES = 'instagram_business_basic,instagram_business_manage_insights'");
  });
  it('the PDF only has letters its font can draw', () => {
    expect(pdfText('Aṣani “glow” — 💄 launch')).toBe('Asani "glow" - launch');
    expect(changeText(110, 100)).toBe('+10% vs previous period');
    expect(changeText(90, 0)).toBe('');
  });
  it('gradients stay subtle: pastel fading into white, none in the charts', () => {
    const css = readFileSync('src/styles.css', 'utf8');
    // every gradient fades a pastel tint into white or transparency; no strong colour-to-colour blends
    for (const g of css.match(/linear-gradient\([^;]*\)/g) || []) {
      const paleOnly = (g.match(/var\(--[a-z-]+\)/g) || []).every(v => /-(100|50)\)$|--tint\)$/.test(v));
      expect(/#fff|rgba\(255, 255, 255|transparent/.test(g) || paleOnly, g).toBe(true);
    }
    // the sidebar is where the gradient lives, with a faint wash on Unscheduled Posts; the Planner has its own
    // soft pastel-into-white light on its tiles (and nothing else does)
    const withGradient = [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{[^{}]*gradient\([^{}]*\}/g)].map(m => m[1].trim());
    expect(withGradient.slice(0, 2)).toEqual(['.side', '.unscheduled']);
    const planner = /^(\.pln |\.pl-|\.pj-|\.next-meet|\.evp-|\.ws-day)/;
    // the Sales revenue panel is petal pink into white (its brief asks for it there and nowhere else on the page); hatching marks unattributed sales
    const sales = /^(\.rev-hero|\.ch-sw\.hatch|\.ch-bar\.hatch)/;
    // Home's globe card glows blush into white behind the globe (its brief asks for it)
    const home = /^\.hero-globe$/;
    expect(withGradient.slice(2).filter(sel => !sel.split(',').every(x => planner.test(x.trim()) || sales.test(x.trim()) || home.test(x.trim())))).toEqual([]);
    expect(css).toMatch(/\.side \{[^}]*var\(--blush/);
    expect(readFileSync('src/ui.tsx', 'utf8')).not.toMatch(/Gradient|gradient\(/);
    expect(readFileSync('src/charts.tsx', 'utf8')).not.toMatch(/Gradient|gradient\(/);
  });
});

describe('ideas and posts: new fields, publication dates, ideas into posts', () => {
  let env: Env, dispose: () => Promise<void>, admin: { id: string; cookie: string };
  beforeAll(async () => { ({ env, dispose } = await startEnv()); admin = await makeUser(env, 'super_admin'); });
  afterAll(async () => { await dispose?.(); });
  const json = (path: string, method = 'GET', body?: any) => call(env, path, { method, cookie: admin.cookie, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ status: r.status, body: await r.json() as any }));
  const stored = async (id: string) => JSON.parse((await env.DB.prepare('SELECT data FROM records WHERE id = ?').bind(id).first<{ data: string }>())!.data);

  it('ideas hold a description, hook, reference image and URL, pillar, suggested format and notes', () => {
    const keys = COLLECTION_MAP.ideas.fields.map(f => f.key);
    for (const k of ['title', 'description', 'hook', 'image', 'reference', 'pillar', 'format', 'notes']) expect(keys).toContain(k);
    expect(COLLECTION_MAP.ideas.fields.find(f => f.key === 'image')!.type).toBe('media');
    expect(COLLECTION_MAP.posts.fields.find(f => f.key === 'published_at')!.type).toBe('datetime');
  });
  it('marking a post Published records when it went out: its planned time if that has passed', async () => {
    const past = new Date(Date.now() - 2 * 86400000).toISOString();
    const r = await json('/records/posts', 'POST', { title: 'Went out', date: past, status: 'published' });
    expect((await stored(r.body.id)).published_at).toBe(past);
  });
  it('…or now, if it was planned for later', async () => {
    const r = await json('/records/posts', 'POST', { title: 'Early', date: new Date(Date.now() + 5 * 86400000).toISOString(), status: 'planned' });
    expect((await stored(r.body.id)).published_at).toBeUndefined();
    const t = Date.now();
    await json(`/records/posts/${r.body.id}`, 'PATCH', { status: 'published' });
    expect(Math.abs(new Date((await stored(r.body.id)).published_at).getTime() - t)).toBeLessThan(60000);
  });
  it('a date typed in by hand is kept, and saving again doesn’t move it', async () => {
    const r = await json('/records/posts', 'POST', { title: 'Manual', status: 'published', published_at: '2026-10-01T10:00:00.000Z' });
    expect((await stored(r.body.id)).published_at).toBe('2026-10-01T10:00:00.000Z');
    await json(`/records/posts/${r.body.id}`, 'PATCH', { caption: 'Edited later' });
    expect((await stored(r.body.id)).published_at).toBe('2026-10-01T10:00:00.000Z');
  });
  it('an idea becomes a planned post with everything carried across, and the idea stays', async () => {
    const idea = await json('/records/ideas', 'POST', {
      title: 'Glass skin routine', description: 'Three steps, morning light.', hook: 'Your skin, but glassier', image: '/api/files/f1/ref.png',
      reference: 'https://example.com/ref', pillar: 'Education', format: 'reel', notes: 'Use the new serum.', platform: ['instagram', 'tiktok'],
    });
    const when = new Date(Date.now() + 3 * 86400000).toISOString();
    const conv = await json(`/records/ideas/${idea.body.id}/convert`, 'POST', { date: when });
    expect(conv.status).toBe(200);
    const post = await stored(conv.body.id);
    expect(post).toMatchObject({ title: 'Glass skin routine', status: 'planned', format: 'reel', pillar: 'Education', image: '/api/files/f1/ref.png',
      caption: 'Your skin, but glassier', idea: idea.body.id, date: when, platform: ['instagram', 'tiktok'] });
    expect(post.brief).toContain('Three steps, morning light.');
    expect(post.brief).toContain('Use the new serum.');
    expect(post.brief).toContain('https://example.com/ref');
    const kept = await env.DB.prepare('SELECT archived, data FROM records WHERE id = ?').bind(idea.body.id).first<any>();
    expect(kept.archived).toBe(0);
    expect(JSON.parse(kept.data)).toMatchObject({ title: 'Glass skin routine', hook: 'Your skin, but glassier', status: 'scheduled' });
  });
  it('an idea with no date becomes an unscheduled post', async () => {
    const idea = await json('/records/ideas', 'POST', { title: 'Someday' });
    const conv = await json(`/records/ideas/${idea.body.id}/convert`, 'POST', {});
    expect(await stored(conv.body.id)).toMatchObject({ title: 'Someday', status: 'unscheduled', platform: ['instagram'] });
  });
  it('“Make a post” can set the format, keeps everything else, and never schedules it', async () => {
    const idea = await json('/records/ideas', 'POST', { title: 'Texture shot', hook: 'Look closer', description: 'Macro of the butter.', pillar: 'Product', image: '/api/files/f9/x.png', format: 'static' });
    const conv = await json(`/records/ideas/${idea.body.id}/convert`, 'POST', { format: 'reel' });
    expect(await stored(conv.body.id)).toMatchObject({ title: 'Texture shot', status: 'unscheduled', format: 'reel', pillar: 'Product', caption: 'Look closer', image: '/api/files/f9/x.png' });
    expect((await stored(conv.body.id)).date).toBeUndefined();
    const odd = await json(`/records/ideas/${idea.body.id}/convert`, 'POST', { format: 'hologram' });
    expect((await stored(odd.body.id)).format).toBe('static');   // an unknown format is ignored
  });
  it('a post’s place follows its date: one record, never copied', async () => {
    const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM records WHERE collection = 'posts'").first<any>()).n;
    const n0 = await count();
    const p = await json('/records/posts', 'POST', { title: 'Queue me', status: 'planned', caption: 'Keep this', format: 'carousel', pillar: 'Product' });
    expect((await stored(p.body.id)).status).toBe('unscheduled');          // no date yet
    const when = '2026-12-24T18:00:00.000Z';
    const planned = await json(`/records/posts/${p.body.id}`, 'PATCH', { date: when });
    expect(planned.body).toMatchObject({ status: 'planned', date: when });
    const back = await json(`/records/posts/${p.body.id}`, 'PATCH', { date: null, status: 'unscheduled' });
    expect(back.body.status).toBe('unscheduled');
    expect(await stored(p.body.id)).toMatchObject({ caption: 'Keep this', format: 'carousel', pillar: 'Product', title: 'Queue me' });
    expect((await stored(p.body.id)).date).toBeUndefined();
    // further-along and published posts keep their status
    const wip = await json('/records/posts', 'POST', { title: 'Editing', status: 'in progress' });
    expect((await stored(wip.body.id)).status).toBe('in progress');
    await json(`/records/posts/${wip.body.id}`, 'PATCH', { date: when });
    expect((await stored(wip.body.id)).status).toBe('in progress');
    expect(await count()).toBe(n0 + 2);
  });
  it('duplicating a post or an idea makes a separate record and leaves the original alone', async () => {
    const p = await json('/records/posts', 'POST', { title: 'Glow reel', date: '2026-12-28T18:00:00.000Z', status: 'scheduled', caption: 'Hi #asani', pillar: 'Product', format: 'reel', image: '/api/files/f1/a.png', asset: 'https://drive.google.com/file/d/abc/view', permalink: 'https://instagram.com/p/z', pinned: true });
    const before = await stored(p.body.id);
    const d = await json(`/records/posts/${p.body.id}/duplicate`, 'POST', {});
    expect(d.status).toBe(200);
    expect(d.body.id).not.toBe(p.body.id);
    expect(await stored(d.body.id)).toMatchObject({ title: 'Glow reel (copy)', caption: 'Hi #asani', pillar: 'Product', format: 'reel', image: '/api/files/f1/a.png', asset: 'https://drive.google.com/file/d/abc/view', status: 'unscheduled' });
    for (const k of ['date', 'permalink', 'pinned', 'published_at']) expect(await stored(d.body.id)).not.toHaveProperty(k);
    expect(await stored(p.body.id)).toEqual(before);
    const idea = await json('/records/ideas', 'POST', { title: 'Texture', hook: 'Look closer', pillar: 'Product', status: 'scheduled', image: '/api/files/f2/b.png' });
    const di = await json(`/records/ideas/${idea.body.id}/duplicate`, 'POST', {});
    expect(await stored(di.body.id)).toMatchObject({ title: 'Texture (copy)', hook: 'Look closer', pillar: 'Product', image: '/api/files/f2/b.png', status: 'new' });
    expect((await json(`/records/tasks/${p.body.id}/duplicate`, 'POST', {})).status).toBe(400);
    expect((await json('/records/posts/nope/duplicate', 'POST', {})).status).toBe(404);
  });
  it('deleting a post from the list archives it rather than erasing it', async () => {
    const r = await json('/records/posts', 'POST', { title: 'To bin' });
    await json(`/records/posts/${r.body.id}`, 'DELETE');
    expect((await env.DB.prepare('SELECT archived FROM records WHERE id = ?').bind(r.body.id).first<any>()).archived).toBe(1);
  });
});
