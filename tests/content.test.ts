// Social content: calendar and Instagram feed share one list; uploads and Drive links for creative assets.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COLLECTION_MAP } from '../shared/collections';
import { driveThumb, mediaKind } from '../src/ui';
import { contentItems, ideasByPillar } from '../src/pages/Marketing';
import { movedValue, rangeFor } from '../src/calendar';
import type { Env } from '../functions/_lib/core';
import { PNG, call, makeUser, startEnv, upload } from './helpers';

describe('content planning page', () => {
  const pillars = [{ name: 'Product', colour: '#c98b6b' }, { name: 'Education', colour: '#8a9a7b' }];
  const rows = [
    { id: 'a', title: 'Launch', date: '2026-12-01T18:00:00Z', pillar: 'product' },
    { id: 'b', title: 'How to layer', pillar: 'Education' },
    { id: 'c', title: 'Gift guide', pillar: 'Product' },
    { id: 'd', title: 'Loose idea' },
    { id: 'e', title: 'Old pillar', pillar: 'Retired' },
  ];
  it('dated posts go on the calendar in their pillar colour', () => {
    expect(contentItems(rows, pillars)).toEqual([expect.objectContaining({ id: 'a', start: '2026-12-01T18:00:00Z', colour: '#c98b6b' })]);
  });
  it('posts without a date are ideas, grouped by pillar in pillar order', () => {
    const g = ideasByPillar(rows, pillars);
    expect(g.map(x => [x.name, x.posts.map(p => p.id)])).toEqual([['Product', ['c']], ['Education', ['b']], ['No pillar', ['d', 'e']]]);
  });
  it('taking the date off a post moves it from the calendar into ideas', () => {
    const moved = rows.map(r => r.id === 'a' ? { ...r, date: null } : r);
    expect(contentItems(moved, pillars)).toEqual([]);
    expect(ideasByPillar(moved, pillars)[0].posts.map(p => p.id)).toEqual(['a', 'c']);
  });
  it('the calendar offers this week, the next 2 weeks and the month', () => {
    const page = readFileSync('src/pages/Marketing.tsx', 'utf8');
    expect(page).toContain("[{ key: 'thisweek', label: 'This week' }, { key: 'twoweeks', label: 'Next 2 weeks' }, { key: 'month', label: 'Month' }]");
    const a = new Date('2026-12-16T10:00:00'); // a Wednesday
    expect(rangeFor('thisweek', a).from.toDateString()).toBe(new Date('2026-12-14T00:00:00').toDateString());
    expect((rangeFor('twoweeks', a).to.getTime() - rangeFor('twoweeks', a).from.getTime()) / 86400000).toBeCloseTo(14, 0);
  });
  it('dropping an idea on a day gives it an evening time; moving a post keeps its time', () => {
    const idea = movedValue({ id: 'b', collection: 'posts', source: 'hq', title: '', start: '', category: 'content' }, '2026-12-20');
    expect(new Date(idea!).getHours()).toBe(18);
    const post = movedValue({ id: 'a', collection: 'posts', source: 'hq', title: '', start: new Date('2026-12-01T09:30:00').toISOString(), category: 'content' }, '2026-12-20');
    expect(new Date(post!).getHours()).toBe(9);
    expect(new Date(post!).getMinutes()).toBe(30);
  });
  it('calendar, feed and ideas sit on one page and keep each other up to date', () => {
    const page = readFileSync('src/pages/Marketing.tsx', 'utf8');
    expect(page).toMatch(/<div className="content-split">[\s\S]*<Calendar[\s\S]*<iframe ref=\{frame\} src="\/feed\/"[\s\S]*<IdeasPanel/);
    expect(page).toContain("postMessage({ type: 'asani:refresh' }, location.origin)");
    expect(page).toContain("e.data?.type === 'asani:changed'");
    const feed = readFileSync('feed/app.html', 'utf8');
    expect(feed).toContain('e.data.type==="asani:refresh"');
    expect(feed).toContain('parent.postMessage({type:"asani:changed"}, location.origin)');
  });
});

describe('creative assets take an upload or a Drive link', () => {
  it('post covers, post assets, campaign assets and brand library files', () => {
    expect(COLLECTION_MAP.posts.fields.find(f => f.key === 'image')!.type).toBe('media');
    expect(COLLECTION_MAP.posts.fields.find(f => f.key === 'asset')!.type).toBe('media');
    expect(COLLECTION_MAP.campaigns.fields.find(f => f.key === 'assets')!.type).toBe('media');
    expect(COLLECTION_MAP.library.fields.find(f => f.key === 'link')!.type).toBe('media');
  });
  it('the field offers both an upload button for images and video and a link box', () => {
    const records = readFileSync('src/records.tsx', 'utf8');
    expect(records).toMatch(/case 'media':[\s\S]*accept="image\/\*,video\/\*"[\s\S]*<MediaPreview src=\{v\} \/>/);
  });
  it('knows how to show each kind of link', () => {
    expect(mediaKind('/api/files/file_1/launch.mp4')).toBe('video');
    expect(mediaKind('/api/files/file_1/cover.JPG')).toBe('image');
    expect(mediaKind('https://drive.google.com/file/d/abc123/view?usp=sharing')).toBe('embed');
    expect(mediaKind('https://drive.google.com/drive/folders/xyz')).toBe('embed');
    expect(mediaKind('/api/files/file_1/brief.pdf')).toBe('link');
    expect(mediaKind('')).toBeNull();
  });
  it('uses the Drive thumbnail for Drive files in the feed', () => {
    expect(driveThumb('https://drive.google.com/file/d/abc123/view')).toBe('https://drive.google.com/thumbnail?id=abc123&sz=w800');
    expect(driveThumb('https://drive.google.com/open?id=q9')).toBe('https://drive.google.com/thumbnail?id=q9&sz=w800');
    expect(driveThumb('https://example.com/x.png')).toBeNull();
  });
});

describe('uploading and playing files', () => {
  let env: Env, dispose: () => Promise<void>, editor: { cookie: string };
  beforeAll(async () => { ({ env, dispose } = await startEnv()); editor = await makeUser(env, 'admin'); });
  afterAll(async () => { await dispose?.(); });

  const send = async (bytes: Uint8Array, name: string, type: string) => {
    const r = await call(env, '/files', { method: 'POST', body: upload(bytes, name, type), cookie: editor.cookie });
    expect(r.status).toBe(200);
    return r.json() as Promise<any>;
  };

  it('an uploaded video gets a link that says it is a video, and plays inline', async () => {
    const video = new Uint8Array(1000).map((_, i) => i % 256);
    const up = await send(video, 'Launch reel.mp4', 'video/mp4');
    expect(up.url).toMatch(/^\/api\/files\/file_\w+\/Launch_reel\.mp4$/);
    expect(mediaKind(up.url)).toBe('video');
    const r = await call(env, up.url.replace(/^\/api/, ''), { cookie: editor.cookie });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('video/mp4');
    expect(r.headers.get('content-disposition')).toMatch(/^inline/);
    expect(r.headers.get('accept-ranges')).toBe('bytes');
    expect((await r.arrayBuffer()).byteLength).toBe(1000);
  });

  it('serves byte ranges so videos can play and seek (Safari needs this)', async () => {
    const video = new Uint8Array(1000).map((_, i) => i % 256);
    const up = await send(video, 'clip.mov', 'video/quicktime');
    const path = up.url.replace(/^\/api/, '');
    const part = await call(env, path, { cookie: editor.cookie, headers: { range: 'bytes=100-199' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe('bytes 100-199/1000');
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(video.slice(100, 200));
    const tail = await call(env, path, { cookie: editor.cookie, headers: { range: 'bytes=-10' } });
    expect(tail.headers.get('content-range')).toBe('bytes 990-999/1000');
    await tail.arrayBuffer();
  });

  it('uploaded files can never run script on the site', async () => {
    const up = await send(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'), 'x.svg', 'image/svg+xml');
    const r = await call(env, up.url.replace(/^\/api/, ''), { cookie: editor.cookie });
    expect(r.headers.get('content-security-policy')).toMatch(/sandbox/);
    expect(r.headers.get('content-security-policy')).toMatch(/default-src 'none'/);
    await r.arrayBuffer();
  });

  it('files still need a signed-in person', async () => {
    const up = await send(PNG(), 'cover.png', 'image/png');
    expect((await call(env, up.url.replace(/^\/api/, ''))).status).toBe(401);
  });

  it('a post keeps an uploaded cover and a Drive link as they are', async () => {
    const up = await send(PNG(), 'cover.png', 'image/png');
    const drive = 'https://drive.google.com/file/d/abc/view';
    const r = await call(env, '/records/posts', { method: 'POST', cookie: editor.cookie, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Launch', platform: ['instagram'], image: up.url, asset: drive }) });
    expect(r.status).toBeLessThan(300);
    const saved: any = await r.json();
    const row = await env.DB.prepare('SELECT data FROM records WHERE id = ?').bind(saved.id).first<{ data: string }>();
    expect(JSON.parse(row!.data)).toMatchObject({ image: up.url, asset: drive });
  });
});
