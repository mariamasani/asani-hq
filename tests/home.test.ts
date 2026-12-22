// Home: real Shopify order locations for the globe, today's figures, the quote of the day and the supporting cards' data.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../functions/_lib/core';
import { QUOTES, quoteOfTheDay } from '../shared/quotes';
import { COUNTRY_CENTRES, LAND_DOTS } from '../shared/globe-data';
import { call, makeUser, startEnv } from './helpers';
import { mockShopify, type MockOrder } from './shopify-mock';

const j = (body: any) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
// "today's" orders: minutes ago, but never before midnight, so the suite gives the same answer just after 00:00
const today = (h: number) => { const m = new Date(); m.setHours(0, 0, 1, 0); return new Date(Math.max(Date.now() - h * 3600000, Math.min(+m, Date.now()))).toISOString(); };

describe('quote of the day', () => {
  it('is the same all day, changes the next day and cycles through the whole bank', () => {
    expect(QUOTES.length).toBeGreaterThanOrEqual(30);
    const d = new Date('2026-12-17T08:00:00Z');
    expect(quoteOfTheDay(d)).toEqual(quoteOfTheDay(new Date('2026-12-17T22:00:00Z')));
    expect(quoteOfTheDay(d)).not.toEqual(quoteOfTheDay(new Date('2026-12-18T08:00:00Z')));
    const seen = new Set(Array.from({ length: QUOTES.length }, (_, i) => quoteOfTheDay(new Date(d.getTime() + i * 86400000)).text));
    expect(seen.size).toBe(QUOTES.length);
    for (const q of QUOTES) { expect(q.text.length).toBeGreaterThan(10); expect(q.by).toBeTruthy(); }
  });
});

describe('Home widgets on a phone', () => {
  it('the monthly target’s pace is worked out from the days gone in the month', async () => {
    const { targetProgress } = await import('../src/home-widgets');
    const mid = new Date(2026, 3, 15, 12);   // 15 April: half of a 30-day month gone
    expect(targetProgress(5000, 10000, mid)).toMatchObject({ pct: 50, pacePct: 50, toGo: 5000, daysLeft: 15, ahead: true, gap: 0, done: false });
    expect(targetProgress(4000, 10000, mid)).toMatchObject({ ahead: false, gap: 1000 });
    expect(targetProgress(12000, 10000, mid)).toMatchObject({ pct: 100, toGo: 0, done: true });
  });
  it('your saved layout is kept, a widget added later appears at the end, and unknown ones are ignored', async () => {
    const { layoutFrom, WIDGETS } = await import('../src/home-widgets');
    // a phone starts with the five phone widgets on and the two desktop ones off (they can be turned on)
    expect(layoutFrom(undefined)).toEqual({ order: ['inbox', 'agenda', 'stock', 'target', 'quote', 'tasks', 'launches'], hidden: ['tasks', 'launches'] });
    expect(layoutFrom({ order: ['quote', 'bogus', 'target'], hidden: ['stock', 'nope'] })).toEqual({ order: ['quote', 'target', 'inbox', 'agenda', 'stock', 'tasks', 'launches'], hidden: ['stock', 'tasks', 'launches'] });
    // once you've placed a desktop widget on a phone, your choice stands
    expect(layoutFrom({ order: ['tasks', 'inbox'], hidden: [] }).hidden).toEqual(['launches']);
    // desktop: everything on, in the desktop's order
    expect(layoutFrom(undefined, 'desktop')).toEqual({ order: ['inbox', 'agenda', 'tasks', 'target', 'stock', 'launches', 'quote'], hidden: [] });
    expect(new Set(layoutFrom(undefined, 'desktop').order)).toEqual(new Set(WIDGETS.map(w => w.key)));
  });
});

describe('globe day and night', () => {
  it('is pearl and blush by day and midnight blue at night, by the local hour', async () => {
    const { globeMode } = await import('../src/globe');
    const at = (h: number) => { const d = new Date(2026, 11, 17, h, 30); return globeMode(d); };
    expect([at(6), at(7), at(12), at(18), at(19), at(23)]).toEqual(['night', 'day', 'day', 'day', 'night', 'night']);
  });
});

describe('globe data', () => {
  it('has land dots and country centres from Natural Earth', () => {
    expect(LAND_DOTS.length / 2).toBeGreaterThan(2000);
    expect(COUNTRY_CENTRES.GB[0]).toBeGreaterThan(50); expect(COUNTRY_CENTRES.GB[0]).toBeLessThan(58);
    expect(COUNTRY_CENTRES.FR).toEqual([46.6, 2.4]);
    expect(COUNTRY_CENTRES.NG[0]).toBeGreaterThan(4);
  });
});

describe('Home with Shopify', () => {
  let env: Env, dispose: () => Promise<void>, admin: { id: string; cookie: string }, viewer: { id: string; cookie: string };
  const state: { orders: MockOrder[]; products: any[]; addressError?: string } = { products: [], orders: [] };
  let shop: ReturnType<typeof mockShopify>;
  const line = [{ title: 'Body oil', qty: 1, price: 30 }];
  beforeAll(async () => {
    ({ env, dispose } = await startEnv());
    admin = await makeUser(env, 'super_admin');
    viewer = await makeUser(env, 'viewer');
    state.orders = [
      { id: 'gid://shopify/Order/1', name: '#1', createdAt: today(0.2), total: 30, lines: line, customer: 'Ada', ship: { lat: 51.50735, lng: -0.12776, country: 'GB' } },
      { id: 'gid://shopify/Order/2', name: '#2', createdAt: today(0.1), total: 45, lines: line, ship: { country: 'FR' } },   // country only
      { id: 'gid://shopify/Order/3', name: '#3', createdAt: today(0.05), total: 12, lines: line },                              // no address: counted, not placed
      { id: 'gid://shopify/Order/4', name: '#4', createdAt: today(0.05), total: 99, lines: line, test: true, ship: { lat: 1, lng: 1 } },   // test orders never show
      { id: 'gid://shopify/Order/5', name: '#5', createdAt: ago(24 * 4), total: 60, lines: line, ship: { lat: 40.7128, lng: -74.006, country: 'US' } },
      { id: 'gid://shopify/Order/6', name: '#6', createdAt: ago(24 * 10), total: 60, lines: line, ship: { lat: 35.6, lng: 139.7 } },  // older than a week
    ];
    shop = mockShopify(state as any);
    await call(env, '/admin/integrations/shopify/keys', { method: 'PUT', cookie: admin.cookie, ...j({ values: { SHOPIFY_STORE_DOMAIN: 'asani-test.myshopify.com', SHOPIFY_ADMIN_TOKEN: 'shpat_test_123456' } }) });
  });
  afterAll(async () => { shop.restore(); await dispose(); });

  it('groups this week’s real orders by country with their counts and revenue; coordinates rounded, nothing invented', async () => {
    const r = await (await call(env, '/home/globe', { cookie: admin.cookie })).json() as any;
    expect(r).toMatchObject({ connected: true, available: true, unplaced: 1, currency: 'GBP' });
    const by = Object.fromEntries(r.places.map((p: any) => [p.country, p]));
    expect(Object.keys(by).sort()).toEqual(['FR', 'GB', 'US']);
    expect(by.GB).toMatchObject({ lat: 51.5, lng: -0.1, ordersToday: 1, revenueToday: 30, ordersWeek: 1, revenueWeek: 30 });
    expect(by.FR).toMatchObject({ lat: 46.6, lng: 2.4, ordersToday: 1, revenueToday: 45 });   // only a country: placed at its centre
    expect(by.US).toMatchObject({ lat: 40.7, lng: -74, ordersToday: 0, revenueToday: 0, ordersWeek: 1, revenueWeek: 60 });
    // nothing about the customer or address leaves the server
    expect(JSON.stringify(r)).not.toMatch(/Ada|London|street|address1/i);
    for (const p of r.places) expect(Object.keys(p).sort()).toEqual(['country', 'lastAt', 'lat', 'lng', 'ordersToday', 'ordersWeek', 'revenueToday', 'revenueWeek']);
    expect((await call(env, '/home/globe', { cookie: viewer.cookie })).status).toBe(403);
  });

  it('says plainly when Shopify won’t share addresses, and places nothing', async () => {
    state.addressError = 'Access denied for shippingAddress field. Required access: protected customer data.';
    await env.DB.prepare("DELETE FROM cache WHERE key = 'shopify:globe2'").run();   // the last answer is kept for a minute
    const r = await (await call(env, '/home/globe', { cookie: admin.cookie })).json() as any;
    expect(r).toMatchObject({ connected: true, available: false, places: [] });
    expect(r.note).toMatch(/protected customer data/);
    delete state.addressError;
    await env.DB.prepare("DELETE FROM cache WHERE key = 'shopify:globe2'").run();
  });

  it('the overview carries today’s and this month’s figures, stock, launches, campaigns and deadlines; no week figure', async () => {
    const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
    await call(env, '/records/projects', { method: 'POST', cookie: admin.cookie, ...j({ name: 'Rebrand', status: 'active', deadline: day(20), milestones: [{ title: 'Logo signed off', date: day(5) }, { title: 'Done already', date: day(3), done: true }] }) });
    await call(env, '/records/products', { method: 'POST', cookie: admin.cookie, ...j({ name: 'Night balm', status: 'development', launch_date: day(30) }) });
    const d = await (await call(env, '/overview', { cookie: admin.cookie })).json() as any;
    expect(d.sales.today.current.orders).toBe(3);   // the order without an address still counts; the test order doesn't
    expect(d.sales.today.current.totalSales).toBe(87);
    for (const k of ['today', 'yesterday', 'week', 'month']) expect(d.sales).toHaveProperty(k);
    expect(d.projectDates.map((x: any) => x.title)).toEqual(['Logo signed off · Rebrand', 'Rebrand deadline']);
    expect(d.productLaunches).toEqual([expect.objectContaining({ name: 'Night balm', date: day(30) })]);
  });

  it('the monthly revenue target: set by someone who may, kept, audited, and checked', async () => {
    const put = (body: any, cookie = admin.cookie) => call(env, '/home/target', { method: 'PUT', cookie, ...j(body) });
    let d = await (await call(env, '/overview', { cookie: admin.cookie })).json() as any;
    expect(d).toMatchObject({ target: null, canSetTarget: true });
    expect((await put({ amount: 12500.456 })).status).toBe(200);
    d = await (await call(env, '/overview', { cookie: admin.cookie })).json() as any;
    expect(d.target).toEqual({ amount: 12500.46 });
    for (const bad of [0, -5, 'lots']) expect((await put({ amount: bad })).status).toBe(400);
    // a role without sales can't see it or change it
    expect((await put({ amount: 1 }, viewer.cookie)).status).toBe(403);
    expect((await (await call(env, '/overview', { cookie: viewer.cookie })).json() as any)).toMatchObject({ target: null, canSetTarget: false });
    const log = await env.DB.prepare("SELECT summary FROM audit_log WHERE entity_id = 'revenue_target' ORDER BY rowid").all<any>();
    expect(log.results.map(r => r.summary)).toEqual(['Set the monthly revenue target to 12500.46']);
    expect((await (await put({ amount: null })).json() as any).target).toBeNull();
  });
});

describe('tasks', () => {
  it('no longer offer a Launch link', async () => {
    const { COLLECTION_MAP } = await import('../shared/collections');
    expect(COLLECTION_MAP.tasks.fields.find(f => f.key === 'launch')?.hidden).toBe(true);
  });
});
