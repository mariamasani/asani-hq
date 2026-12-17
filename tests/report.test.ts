// Reporting and the Content Studio Overview: which numbers lead, how posts rank, when a change is shown,
// and that unavailable figures stay apart from zero. The report API is checked against seeded Instagram history.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { METRICS, activityWeek, contentInsights, engagementTotal, highlights, periodChange, sortByMetric, topPosts } from '../src/report';
import { areaPath, linePath, niceMax } from '../src/charts';
import { postMetrics } from '../functions/_lib/instagram';
import type { Env } from '../functions/_lib/core';
import { call, makeUser, startEnv } from './helpers';

const post = (id: string, m: Partial<Record<'shares' | 'saves' | 'comments' | 'likes', number | null>>, extra: any = {}) =>
  ({ id, metrics: { shares: null, saves: null, comments: null, likes: null, ...m }, interactions: 0, ...extra });

describe('reporting rules', () => {
  it('leads with shares, saves, comments and likes, in that order', () => {
    expect(METRICS.map(m => m.key)).toEqual(['shares', 'saves', 'comments', 'likes']);
  });
  it('keeps a missing figure apart from zero', () => {
    expect(postMetrics({ insights: { shares: 0, saved: 4, likes: 10 }, likes: 9, comments: 2 })).toEqual({ shares: 0, saves: 4, comments: 2, likes: 10 });
    expect(postMetrics({ insights: {}, likes: 9, comments: 2 })).toEqual({ shares: null, saves: null, comments: 2, likes: 9 });
    expect(engagementTotal({ shares: 0, saves: 0, comments: 0, likes: 0 })).toBe(0);
    expect(engagementTotal({ shares: 1, saves: null, comments: 2, likes: 3 })).toBeNull();
  });
  it('sorts posts by any key metric, with unknown figures last', () => {
    const list = [post('a', { shares: 2 }), post('b', { shares: null }), post('c', { shares: 0 }), post('d', { shares: 9 })];
    expect(sortByMetric(list, 'shares').map(p => p.id)).toEqual(['d', 'a', 'c', 'b']);
  });
  it('ranks the Overview’s top posts by shares, then saves, comments, likes, and skips posts without figures', () => {
    const list = [post('a', { shares: 3, saves: 1 }), post('b', { shares: 3, saves: 5 }), post('c', {}), post('d', { shares: 0, likes: 99 }), post('e', { shares: 1 })];
    expect(topPosts(list, 3).map(p => p.id)).toEqual(['b', 'a', 'e']);
    expect(topPosts([post('x', {})]).length).toBe(0);
  });
  it('shows a change only against a comparable earlier period', () => {
    expect(periodChange(120, 100, true)).toBeCloseTo(0.2);
    expect(periodChange(120, 100, false)).toBeNull();
    expect(periodChange(120, 0, true)).toBeNull();
    expect(periodChange(null, 100, true)).toBeNull();
  });
  it('builds at-a-glance highlights only from figures that exist', () => {
    const d = { post_list: [post('a', { shares: 4, saves: 0 }, { title: 'Reel A' }), post('b', { shares: 1, saves: 6 }, { title: 'Carousel B' })],
      totals: { shares: 10, saves: 10, comments: 10, likes: 10 }, previous: { shares: 5, saves: 5, comments: 5, likes: 5 }, comparable: true, followers: { change: 12 }, pillars: [] };
    const h = highlights(d);
    expect(h.map(x => x.key)).toEqual(['top-shares', 'top-saves', 'engagement', 'growth']);
    expect(h[0].text).toBe('Reel A · 4 shares');
    expect(h[2].text).toBe('Up 100% on the previous period');
    expect(highlights({ post_list: [post('z', { shares: 0 })], comparable: false, followers: { change: null } })).toEqual([]);
  });
  it('offers content insights only when there is enough to compare', () => {
    const fmt = (name: string, posts: number, shares: number | null, saves: number | null = 1) => ({ name, posts, metrics: { shares: { avg: shares }, saves: { avg: saves } } });
    const d = { formats: [fmt('reel', 3, 12), fmt('carousel', 4, 4)], pillars: [{ ...fmt('Rituals', 2, 5, 5), name: 'Rituals' }, { ...fmt('Product', 3, 1, 1), name: 'Product' }],
      comparable: true, days: 30, totals: { saves: 30, shares: 20 }, previous: { saves: 20, shares: 19 } };
    const ins = contentInsights(d);
    expect(ins.map(i => i.key)).toEqual(['format', 'pillar', 'change']);
    expect(ins[0].title).toBe('Reels get shared most');
    expect(ins[0].detail).toContain('12 shares per post, against 4.0 for carousels');
    expect(ins[1].title).toBe('Rituals resonates most');
    expect(ins[2].title).toBe('Saves up 50%');
    // a single post per format, no comparable period, one pillar: nothing honest to say
    expect(contentInsights({ formats: [fmt('reel', 1, 9), fmt('static', 1, 1)], pillars: [{ ...fmt('X', 5, 3), name: 'X' }], comparable: false })).toEqual([]);
    expect(contentInsights(null)).toEqual([]);
  });
  it('counts the next seven days of planned, scheduled and published posts from the posts store', () => {
    const today = new Date(2026, 11, 17, 9);
    const at = (d: number, h = 10) => new Date(2026, 11, 17 + d, h).toISOString();
    const week = activityWeek([
      { status: 'planned', date: at(0) }, { status: 'in progress', date: at(0) }, { status: 'scheduled', date: at(2) },
      { status: 'published', date: at(-3), published_at: at(1) }, { status: 'idea', date: at(1) }, { status: 'planned', date: at(7) }, { status: 'planned', date: null },
    ], today);
    expect(week).toHaveLength(7);
    expect(week[0]).toMatchObject({ planned: 2, scheduled: 0, published: 0 });
    expect(week[1]).toMatchObject({ planned: 0, published: 1 });   // ideas aren't planned work yet
    expect(week[2]).toMatchObject({ scheduled: 1 });
    expect(week.reduce((s, d) => s + d.planned + d.scheduled + d.published, 0)).toBe(4);
  });
  it('draws gaps for missing days instead of zeros', () => {
    const pts = [{ label: 'a', value: 1 }, { label: 'b', value: null }, { label: 'c', value: 3 }, { label: 'd', value: 4 }];
    const x = (i: number) => i * 10, y = (v: number) => 100 - v;
    expect(linePath(pts, x, y)).toBe('M0.0,99.0M20.0,97.0L30.0,96.0');
    expect(areaPath(pts, x, y, 100).match(/Z/g)).toHaveLength(2);
    expect(niceMax(0)).toBe(1);
    expect(niceMax(87)).toBe(100);
    expect(niceMax(1200)).toBe(2000);
  });
});

describe('report API', () => {
  let env: Env, dispose: () => Promise<void>, owner: { id: string; cookie: string };
  const DAY = 86400000;
  const day = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
  const get = async (path: string) => (await call(env, path, { cookie: owner.cookie })).json() as Promise<any>;
  beforeAll(async () => {
    ({ env, dispose } = await startEnv());
    owner = await makeUser(env, 'super_admin');
    const { ensureTables } = await import('../functions/_lib/instagram');
    await ensureTables(env);
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('instagram_account', ?)").bind(JSON.stringify({ user_id: '1', username: 'asanibeauty', name: 'A', picture: null, account_type: 'BUSINESS',
      followers: 500, follows: 1, media_count: 3, connected_at: new Date().toISOString(), connected_by: owner.id, token_expires_at: null, unsupported: ['website_clicks'], unsupported_checked_at: new Date().toISOString() })).run();
    // 20 days of history: enough for a 7-day period to compare, not for 30 days
    for (let n = 1; n <= 20; n++) await env.DB.prepare('INSERT INTO ig_daily (day, followers, metrics, updated_at) VALUES (?,?,?,?)')
      .bind(day(n), 500 - n, JSON.stringify({ shares: n <= 7 ? 3 : 1, saves: 2, likes: 10, comments: 1, reach: 100, views: 300, ...(n === 4 ? {} : { profile_views: 5 }), _done: 1 }), new Date().toISOString()).run();
    const p = await (await call(env, '/records/posts', { method: 'POST', cookie: owner.cookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Planned reel', status: 'published', pillar: 'Rituals', format: 'reel' }) })).json() as any;
    const media = [['r1', p.id, 'REELS', 2, { shares: 9, saved: 4, likes: 50, comments: 3, reach: 800 }], ['f1', null, 'FEED', 3, { shares: 0, saved: 7, likes: 20, comments: 1, reach: 300 }], ['f2', null, 'FEED', 4, {}]] as const;
    for (const [id, post_id, product, ago, ins] of media)
      await env.DB.prepare('INSERT INTO ig_media (id, post_id, caption, media_type, product_type, permalink, timestamp, like_count, comments_count, insights, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, post_id, 'Caption ' + id, product === 'REELS' ? 'VIDEO' : 'IMAGE', product, `https://instagram.com/p/${id}`, new Date(Date.now() - ago * DAY).toISOString(), 12, 2, JSON.stringify(ins), new Date().toISOString()).run();
  }, 60_000);
  afterAll(async () => { await dispose?.(); });

  it('gives every post its four key figures, keeping unknown ones null', async () => {
    const r = await get(`/instagram/report?from=${day(7)}&to=${day(1)}`);
    const byId = Object.fromEntries(r.post_list.map((p: any) => [p.id, p]));
    expect(byId.r1.metrics).toEqual({ shares: 9, saves: 4, comments: 3, likes: 50 });
    expect(byId.f1.metrics.shares).toBe(0);
    expect(byId.f2.metrics).toEqual({ shares: null, saves: null, comments: 2, likes: 12 });   // public counts only
    expect(byId.r1).toMatchObject({ reel: true, pillar: 'Rituals', title: 'Planned reel' });
  });
  it('compares with the period before only when it has as much history', async () => {
    const week = await get(`/instagram/report?from=${day(7)}&to=${day(1)}`);
    expect(week.comparable).toBe(true);
    expect(week.totals.shares).toBe(21);
    expect(week.previous.shares).toBe(7);
    const month = await get(`/instagram/report?from=${day(30)}&to=${day(1)}`);
    expect(month.comparable).toBe(false);
  });
  it('charts each day, leaving gaps where a figure is missing or unsupported', async () => {
    const r = await get(`/instagram/report?from=${day(7)}&to=${day(1)}`);
    expect(r.daily).toHaveLength(7);
    expect(r.daily.every((d: any) => d.shares === 3 && d.views === 300)).toBe(true);
    expect(r.daily.find((d: any) => d.day === day(4)).profile_views).toBeNull();
    expect(r.daily.every((d: any) => d.website_clicks === null)).toBe(true);
    expect(r.unsupported).toContain('website_clicks');
  });
  it('groups by format and pillar with per-post averages, and never invents a pillar', async () => {
    const r = await get(`/instagram/report?from=${day(7)}&to=${day(1)}`);
    const reel = r.formats.find((f: any) => f.name === 'reel');
    expect(reel.metrics.shares).toEqual({ total: 9, avg: 9, posts: 1 });
    const stat = r.formats.find((f: any) => f.name === 'static');
    expect(stat.metrics.shares).toEqual({ total: 0, avg: 0, posts: 1 });   // f2 has no shares figure, so it isn't counted as 0
    expect(r.pillars.map((p: any) => p.name)).toEqual(['Rituals']);
    expect(r.unmatched_posts).toBe(2);
  });
});
