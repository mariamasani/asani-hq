// Commerce: Sales (with live orders), Product Performance and Inventory. Everything comes from Shopify.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { summariseSales, type Order } from '../functions/_lib/integrations';
import { SALES_RANGES, breakdown, cover, mergeLive, pickView, rangeIsLive, statusWord, stockRows } from '../src/commerce';
import { SUBPAGES, redirectFor } from '../src/nav';
import type { Env } from '../functions/_lib/core';
import { call, makeUser, startEnv } from './helpers';
import { mockShopify, type MockOrder } from './shopify-mock';
import { attributeOrder, channelBreakdown, classifyVisit } from '../shared/attribution';
import { rangeBounds, bucketLabels } from '../functions/_lib/integrations';

const DAY = 86400000;
const order = (id: string, createdAt: string, total: number, lines: Order['lines'], extra: Partial<Order> = {}): Order => ({
  id, name: '#' + id, createdAt, total, gross: lines.reduce((a, l) => a + l.gross, 0), discounts: 0, refunds: 0, currency: 'GBP',
  financial: 'PAID', fulfilment: 'UNFULFILLED', customer: 'Ada', lines, codes: [], ...extra });
const line = (title: string, qty: number, each: number, productId: string | null = null, image: string | null = null) => ({ title, sku: null, qty, gross: qty * each, net: qty * each, productId, image });

describe('the Commerce menu', () => {
  it('is Sales, Product Performance and Inventory; old Orders links open Sales', () => {
    expect(SUBPAGES.commerce.map(p => p.label)).toEqual(['Sales', 'Product Performance', 'Inventory']);
    expect(redirectFor('commerce', 'orders', null)).toBe('/commerce/sales');
    expect(redirectFor('commerce', undefined, 'orders')).toBe('/commerce/sales');
    expect(SALES_RANGES.map(r => r.key)).toContain('last_12_months');
  });
});

describe('sales figures', () => {
  const start = new Date('2026-11-01T00:00:00Z'), end = new Date('2026-12-01T00:00:00Z'), prevStart = new Date('2026-10-01T00:00:00Z');
  const links = { order: (id: string) => `https://admin/orders/${id}`, product: (id: string) => `https://admin/products/${id.split('/').pop()}` };
  const orders = [
    order('3', '2026-11-20T10:00:00Z', 60, [line('Body butter', 2, 25, 'gid://shopify/Product/1', 'https://cdn/butter.jpg'), line('Body oil', 1, 10, 'gid://shopify/Product/2')]),
    order('2', '2026-11-03T10:00:00Z', 30, [line('Body oil', 3, 10, 'gid://shopify/Product/2', 'https://cdn/oil.jpg')], { discounts: 5, refunds: 2 }),
  ];
  const prev = [order('1', '2026-10-05T10:00:00Z', 25, [line('Body butter', 1, 25, 'gid://shopify/Product/1')])];
  const s = summariseSales(orders, prev, { start, end, prevStart, bucket: 'day' }, links);
  it('totals for the period and the one before', () => {
    expect(s.current).toMatchObject({ totalSales: 90, orders: 2, aov: 45, units: 6, discounts: 5, refunds: 2, grossSales: 90, netSales: 83 });
    expect(s.prior).toMatchObject({ totalSales: 25, orders: 1 });
  });
  it('the chart in daily, weekly and monthly views, with the previous period alongside', () => {
    expect(Object.keys(s.views)).toEqual(['day', 'week']);   // a single month has no monthly line
    expect(s.views.day.labels).toHaveLength(30);
    expect(s.views.day.series[2]).toBe(30);   // 3 November
    expect(s.views.day.series[19]).toBe(60);
    expect(s.views.day.previous[4]).toBe(25);   // 5 October lines up with 5 November
    expect(s.views.week.series.reduce((a, b) => a + b, 0)).toBe(90);
    const year = summariseSales(orders, prev, { start: new Date('2026-01-01T00:00:00Z'), end, prevStart: new Date('2025-01-01T00:00:00Z'), bucket: 'week' }, links);
    expect(Object.keys(year.views)).toEqual(['day', 'week', 'month']);
    expect(year.views.month.series[10]).toBe(90);
  });
  it('products by Shopify product, with their picture, the period before and a link to Shopify', () => {
    const [butter, oil] = s.products;   // by revenue: £50 then £40
    expect(oil).toMatchObject({ title: 'Body oil', units: 4, revenue: 40, orders: 2, image: 'https://cdn/oil.jpg', link: 'https://admin/products/2', prevRevenue: 0, avgPrice: 10 });
    expect(butter).toMatchObject({ title: 'Body butter', units: 2, revenue: 50, image: 'https://cdn/butter.jpg', prevRevenue: 25, prevUnits: 1 });
    expect(butter.share! + oil.share!).toBeCloseTo(1);
    expect(butter.series.reduce((a, b) => a + b, 0)).toBe(50);
    expect(butter.unitSeries.reduce((a, b) => a + b, 0)).toBe(2);
  });
  it('recent orders link to Shopify, with what was bought', () => {
    expect(s.orders[0]).toMatchObject({ name: '#3', items: 3, firstItem: 'Body butter', image: 'https://cdn/butter.jpg', link: 'https://admin/orders/3' });
  });
  it('an empty period is zeros, not made-up figures', () => {
    const e = summariseSales([], [], { start, end, prevStart, bucket: 'day' }, links);
    expect(e.current).toMatchObject({ totalSales: 0, orders: 0, aov: 0 });
    expect(e.products).toEqual([]);
    expect(e.views.day.series.every(v => v === 0)).toBe(true);
  });
});

describe('page rules', () => {
  it('the live feed: newest first, nothing twice, and which orders are new', () => {
    const o = (id: string, at: string) => ({ id, name: '#' + id, createdAt: at, total: 10, customer: 'A', items: 1, firstItem: null, image: null, link: '' });
    const first = mergeLive([], [o('1', '2026-12-01T10:00:00Z'), o('2', '2026-12-01T11:00:00Z')]);
    expect(first.list.map(x => x.id)).toEqual(['2', '1']);
    const next = mergeLive(first.list, [o('3', '2026-12-01T12:00:00Z'), o('2', '2026-12-01T11:00:00Z')]);
    expect(next.list.map(x => x.id)).toEqual(['3', '2', '1']);
    expect(next.fresh).toEqual(['3']);
    expect(mergeLive(next.list, [o('3', '2026-12-01T12:00:00Z')]).fresh).toEqual([]);
    expect(mergeLive([], Array.from({ length: 14 }, (_, i) => o(String(i), `2026-12-01T${String(i).padStart(2, '0')}:00:00Z`))).list).toHaveLength(10);
  });
  it('periods that run up to now take new orders; finished ones don’t', () => {
    for (const r of ['today', 'this_week', 'this_month', 'last_30_days', 'last_90_days', 'last_12_months']) expect(rangeIsLive(r), r).toBe(true);
    for (const r of ['yesterday', 'last_week', 'last_month']) expect(rangeIsLive(r), r).toBe(false);
    expect(rangeIsLive('custom', new Date().toISOString().slice(0, 10))).toBe(true);
    expect(rangeIsLive('custom', '2020-01-31')).toBe(false);
  });
  it('the revenue breakdown runs from gross to net on one scale', () => {
    const b = breakdown({ grossSales: 200, discounts: 20, refunds: 10, netSales: 170 });
    expect(b.map(r => [r.label, r.value])).toEqual([['Gross sales', 200], ['Discounts', -20], ['Refunds', -10], ['Net sales', 170]]);
    expect(b.map(r => r.width)).toEqual([1, 0.1, 0.05, 0.85]);
    expect(breakdown({ grossSales: 0, discounts: 0, refunds: 0, netSales: 0 }).every(r => r.width === 0)).toBe(true);
  });
  it('picks a chart view the period has', () => {
    expect(pickView({ day: 1, week: 1 }, 'week', 'day')).toBe('week');
    expect(pickView({ day: 1, week: 1 }, 'month', 'day')).toBe('day');
    expect(pickView({ hour: 1 }, 'day', 'hour')).toBe('hour');
    expect(statusWord('PARTIALLY_REFUNDED')).toBe('Partially refunded');
  });
  it('stock: every variant, the ones needing attention first, soonest to run out first', () => {
    const rows = stockRows([
      { id: 'a', title: 'Oil', image: 'i', link: 'l', variants: [{ title: 'Default Title', sku: 'OIL', stock: 80, reorderPoint: 50, sold30: 30, daysLeft: 80, runsOut: '2027-03-01', state: 'ok' }] },
      { id: 'b', title: 'Butter', image: null, link: 'l', variants: [
        { title: '100ml', sku: 'B1', stock: 0, reorderPoint: 50, sold30: 9, daysLeft: 0, runsOut: null, state: 'out' },
        { title: '200ml', sku: 'B2', stock: 40, reorderPoint: 50, sold30: 60, daysLeft: 20, runsOut: '2027-01-06', state: 'reorder' }] },
    ]);
    expect(rows.map(r => [r.title, r.variant, r.state])).toEqual([['Butter', '100ml', 'out'], ['Butter', '200ml', 'reorder'], ['Oil', null, 'ok']]);
    expect([cover(30, 60), cover(200, 60), cover(null, 60)]).toEqual([0.25, 1, null]);
  });
});

describe('where revenue comes from: only what Shopify recorded about the visit', () => {
  const v = (x: any) => classifyVisit(x, { storeHosts: ['asani.co.uk', 'asani-test.myshopify.com'] });
  it('campaign tags first', () => {
    expect(v({ utmParameters: { source: 'klaviyo', medium: 'email' } })).toMatchObject({ channel: 'email', source: 'Klaviyo', evidence: 'utm_medium=email' });
    expect(v({ utmParameters: { source: 'klaviyo', medium: 'sms' } })).toMatchObject({ channel: 'email', source: 'Klaviyo' });
    expect(v({ utmParameters: { source: 'facebook', medium: 'paid_social' } })).toMatchObject({ channel: 'paid', source: 'Facebook' });
    expect(v({ utmParameters: { source: 'google', medium: 'cpc' } })).toMatchObject({ channel: 'paid', source: 'Google' });
    expect(v({ utmParameters: { source: 'ig', medium: 'social' }, referrerUrl: 'https://l.instagram.com/' })).toMatchObject({ channel: 'social', source: 'Instagram' });
    expect(v({ utmParameters: { source: 'instagram', medium: 'bio' } })).toMatchObject({ channel: 'social', source: 'Instagram' });
    expect(v({ utmParameters: { source: 'google', medium: 'organic' } })).toMatchObject({ channel: 'search', source: 'Google' });
    expect(v({ utmParameters: { source: 'vogue', medium: 'referral' } })).toMatchObject({ channel: 'other', source: 'Vogue' });
    expect(v({ utmParameters: { source: 'instagram' } })).toMatchObject({ channel: 'social', source: 'Instagram', evidence: 'utm_source=instagram' });
  });
  it('ad click IDs mean paid; fbclid alone does not', () => {
    expect(v({ landingPage: 'https://asani.co.uk/?gclid=abc', referrerUrl: 'https://www.google.com/' })).toMatchObject({ channel: 'paid', source: 'Google Ads' });
    expect(v({ landingPage: 'https://asani.co.uk/?ttclid=1' })).toMatchObject({ channel: 'paid', source: 'TikTok Ads' });
    expect(v({ landingPage: 'https://asani.co.uk/?fbclid=1', referrerUrl: 'https://m.facebook.com/' })).toMatchObject({ channel: 'social', source: 'Facebook' });
  });
  it('Shopify’s marketing activity and visit type, then the referring site', () => {
    expect(v({ marketingEvent: { channel: 'SOCIAL', type: 'AD' } })).toMatchObject({ channel: 'paid' });
    expect(v({ marketingEvent: { channel: 'EMAIL', type: 'NEWSLETTER' } })).toMatchObject({ channel: 'email' });
    expect(v({ sourceType: 'ABANDONED_CART' })).toMatchObject({ channel: 'email' });
    expect(v({ sourceType: 'SEO', referrerUrl: 'https://www.bing.com/' })).toMatchObject({ channel: 'search', source: 'Bing' });
    expect(v({ referrerUrl: 'https://www.google.co.uk/' })).toMatchObject({ channel: 'search', source: 'Google' });
    expect(v({ referrerUrl: 'https://www.tiktok.com/' })).toMatchObject({ channel: 'social', source: 'TikTok' });
    expect(v({ referrerUrl: 'https://t.co/xyz' })).toMatchObject({ channel: 'social', source: 'X (Twitter)' });
    expect(v({ referrerUrl: 'https://mail.google.com/' })).toMatchObject({ channel: 'email', source: 'Gmail' });
    expect(v({ referrerUrl: 'https://www.vogue.co.uk/beauty' })).toMatchObject({ channel: 'other', source: 'vogue.co.uk' });
  });
  it('a visit with no referrer is direct; the store’s own pages are not a referrer', () => {
    expect(v({ source: 'direct', sourceType: 'DIRECT' })).toMatchObject({ channel: 'direct' });
    expect(v({ referrerUrl: null, landingPage: 'https://asani.co.uk/' })).toMatchObject({ channel: 'direct' });
    expect(v({ referrerUrl: 'https://asani.co.uk/collections/all' })).toMatchObject({ channel: 'direct' });
    expect(v(null)).toBeNull();
  });
  it('orders without evidence are not attributed, and say why', () => {
    expect(attributeOrder({ sourceName: 'pos', journey: null })).toMatchObject({ channel: 'unattributed', why: 'In-person sale (POS)' });
    expect(attributeOrder({ sourceName: 'shopify_draft_order' })).toMatchObject({ channel: 'unattributed', why: 'Draft order created in Shopify' });
    expect(attributeOrder({ sourceName: 'web', journey: null })).toMatchObject({ channel: 'unattributed', why: 'Shopify has no visit data for this order' });
    expect(attributeOrder({ sourceName: 'web', journey: { ready: false } })).toMatchObject({ channel: 'unattributed' });
    expect(attributeOrder({ sourceName: 'web', journey: { ready: true, firstVisit: null, lastVisit: null } })).toMatchObject({ channel: 'unattributed' });
    // the last visit wins over the first
    expect(attributeOrder({ journey: { ready: true, firstVisit: { referrerUrl: 'https://www.google.com/' }, lastVisit: { utmParameters: { source: 'klaviyo', medium: 'email' } } } }).channel).toBe('email');
  });
  it('adds up per channel; shares are of all revenue, unattributed included', () => {
    const b = channelBreakdown([
      { total: 60, attribution: { channel: 'email', source: 'Klaviyo', evidence: '' } },
      { total: 20, attribution: { channel: 'social', source: 'Instagram', evidence: '' } },
      { total: 20, attribution: { channel: 'unattributed', source: 'x', evidence: 'x', why: 'Shopify has no visit data for this order' } as any },
    ]);
    expect(b).toMatchObject({ total: 100, orders: 3, attributed: 80, attributedShare: 0.8 });
    expect(b.channels.map(c => c.key)).toEqual(['social', 'email', 'paid', 'search', 'direct', 'other']);
    expect(b.channels.find(c => c.key === 'email')).toMatchObject({ revenue: 60, share: 0.6, orders: 1, sources: [{ name: 'Klaviyo', revenue: 60, orders: 1 }] });
    expect(b.channels.find(c => c.key === 'paid')).toMatchObject({ revenue: 0, share: 0, orders: 0 });
    expect(b.unattributed).toMatchObject({ revenue: 20, share: 0.2, sources: [{ name: 'Shopify has no visit data for this order' }] });
  });
  it('a three-year period is counted by year, against the three years before', () => {
    const b = rangeBounds('last_3_years');
    const y = new Date().getFullYear();
    expect(bucketLabels(b.start, b.end, 'year')).toEqual([String(y - 2), String(y - 1), String(y)]);
    expect(b.bucket).toBe('year');
    expect(new Date(b.prevStart.getTime() + 864e5).getUTCFullYear()).toBe(y - 5);
  });
});

describe('the Commerce API with Shopify connected', () => {
  let env: Env, dispose: () => Promise<void>, admin: { cookie: string }, outsider: { cookie: string };
  const now = Date.now();
  const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
  const state: { orders: MockOrder[]; products: any[] } = {
    orders: [
      { id: 'gid://shopify/Order/1001', name: '#1001', createdAt: iso(3 * 60000), total: 48, customer: 'Ada Lovelace', visit: { utmParameters: { source: 'klaviyo', medium: 'email' } }, lines: [{ title: 'Body butter', qty: 2, price: 24, productId: 'gid://shopify/Product/1', image: 'https://cdn.shopify.com/butter.jpg' }] },
      { id: 'gid://shopify/Order/1000', name: '#1000', createdAt: iso(2 * 3600000), total: 22, customer: 'Bea', visit: { referrerUrl: 'https://l.instagram.com/' }, lines: [{ title: 'Body oil', qty: 1, price: 22, productId: 'gid://shopify/Product/2' }] },
      { id: 'gid://shopify/Order/999', name: '#999', createdAt: iso(3 * 3600000), total: 99, test: true, lines: [{ title: 'Test', qty: 1, price: 99 }] },
      { id: 'gid://shopify/Order/998', name: '#998', createdAt: iso(4 * 3600000), total: 15, cancelled: true, lines: [{ title: 'Body oil', qty: 1, price: 15 }] },
    ],
    products: [{ id: 'gid://shopify/Product/1', title: 'Body butter', image: 'https://cdn.shopify.com/butter.jpg', variants: [{ title: 'Default Title', sku: 'BB', stock: 3 }] }],
  };
  let shop: ReturnType<typeof mockShopify>;
  beforeAll(async () => {
    ({ env, dispose } = await startEnv());
    admin = await makeUser(env, 'super_admin');
    outsider = await makeUser(env, 'viewer');
    shop = mockShopify(state);
    const r = await call(env, '/admin/integrations/shopify/keys', { method: 'PUT', cookie: admin.cookie, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ values: { SHOPIFY_STORE_DOMAIN: 'asani-test.myshopify.com', SHOPIFY_ADMIN_TOKEN: 'shpat_test_123456' } }) });
    expect(r.status).toBeLessThan(300);
  }, 60_000);
  afterAll(async () => { shop?.restore(); await dispose?.(); });
  const get = async (path: string, who = admin) => { const r = await call(env, path, { cookie: who.cookie }); return { status: r.status, body: await r.json() as any }; };

  it('live orders: real orders only, newest first, each linking to Shopify', async () => {
    const { status, body } = await get('/commerce/live');
    expect(status).toBe(200);
    expect(body.orders.map((o: any) => o.name)).toEqual(['#1001', '#1000']);   // no test or cancelled orders
    expect(body.orders[0]).toMatchObject({ customer: 'Ada Lovelace', total: 48, items: 2, firstItem: 'Body butter', image: 'https://cdn.shopify.com/butter.jpg',
      link: 'https://admin.shopify.com/store/asani-test/orders/1001' });
    expect(body.ordersLink).toBe('https://admin.shopify.com/store/asani-test/orders');
  });
  it('a new order shows on the next check', async () => {
    state.orders.unshift({ id: 'gid://shopify/Order/1002', name: '#1002', createdAt: new Date().toISOString(), total: 30, customer: 'Cleo', lines: [{ title: 'Body oil', qty: 1, price: 30, productId: 'gid://shopify/Product/2' }] });
    await env.DB.prepare("DELETE FROM cache WHERE key = 'shopify:latest'").run();   // the 20-second cache
    expect((await get('/commerce/live')).body.orders[0].name).toBe('#1002');
  });
  it('sales: the four headline figures, chart views and products with pictures', async () => {
    const { body } = await get('/commerce/sales?range=last_30_days&refresh=1');
    expect(body.current).toMatchObject({ orders: 3, totalSales: 100, aov: 33.33 });
    expect(Object.keys(body.views)).toEqual(expect.arrayContaining(['day', 'week']));
    expect(body.products[0]).toMatchObject({ title: 'Body oil', revenue: 52, link: 'https://admin.shopify.com/store/asani-test/products/2' });
    expect(body.products.find((p: any) => p.title === 'Body butter').image).toBe('https://cdn.shopify.com/butter.jpg');
    expect(body.ordersLink).toBe('https://admin.shopify.com/store/asani-test/orders');
    expect((await get('/commerce/sales?range=last_12_months&refresh=1')).body.views.month).toBeTruthy();
  });
  it('revenue by channel: from each order’s visit, with unattributed sales kept apart', async () => {
    const { status, body } = await get('/commerce/channels?range=last_30_days&refresh=1');
    expect(status).toBe(200);
    expect(body).toMatchObject({ available: true, total: 100, orders: 3, attributed: 70 });   // no test or cancelled orders
    const by = Object.fromEntries(body.channels.map((c: any) => [c.key, c]));
    expect(by.email).toMatchObject({ revenue: 48, orders: 1, sources: [{ name: 'Klaviyo', revenue: 48, orders: 1 }] });
    expect(by.social).toMatchObject({ revenue: 22, sources: [{ name: 'Instagram' }] });
    expect(by.paid.revenue).toBe(0);
    expect(body.unattributed).toMatchObject({ revenue: 30, orders: 1, share: 0.3 });     // #1002 came with no visit data
    expect(body.unattributed.sources[0].name).toBe('Shopify has no visit data for this order');
    expect(shop.calls.some(q => q.includes('customerJourneySummary'))).toBe(true);
  });
  it('if Shopify won’t share visits, the channels say so and sales carry on', async () => {
    (state as any).journeyError = 'Access denied for customerJourneySummary field.';
    const { body } = await get('/commerce/channels?range=last_90_days&refresh=1');
    expect(body).toMatchObject({ connected: true, available: false });
    expect(body.message).toContain('read_orders');
    expect(body.channels).toBeUndefined();
    expect((await get('/commerce/sales?range=last_90_days&refresh=1')).body.current.orders).toBe(3);
    delete (state as any).journeyError;
  });
  it('three years by year, with totals only', async () => {
    const { body } = await get('/commerce/sales?range=last_3_years&refresh=1');
    expect(body).toMatchObject({ bucket: 'year', light: true, limit: 10000 });
    expect(body.current).toMatchObject({ orders: 3, totalSales: 100, units: 4, grossSales: 100 });
    expect(Object.keys(body.views)).toEqual(expect.arrayContaining(['month', 'year']));
    expect(body.views.year.series.reduce((a: number, b: number) => a + b, 0)).toBe(100);
    expect(shop.calls.some(q => q.includes('orders(first: 250'))).toBe(true);
  });
  it('inventory: low stock flagged with the product picture', async () => {
    const { body } = await get('/commerce/inventory?refresh=1');
    expect(body.products[0]).toMatchObject({ title: 'Body butter', image: 'https://cdn.shopify.com/butter.jpg', state: 'reorder' });
    expect(body.needsAction).toBe(1);
  });
  it('needs Commerce access', async () => {
    expect((await get('/commerce/live', outsider)).status).toBe(403);
    expect((await get('/commerce/sales', outsider)).status).toBe(403);
    expect((await get('/commerce/channels', outsider)).status).toBe(403);
  });
  it('without Shopify, says so instead of showing anything', async () => {
    await call(env, '/admin/integrations/shopify/keys', { method: 'DELETE', cookie: admin.cookie });
    await env.DB.prepare("DELETE FROM cache").run();
    expect((await get('/commerce/live')).body.connected).toBe(false);
    expect((await get('/commerce/sales')).body.connected).toBe(false);
    expect((await get('/commerce/channels')).body.connected).toBe(false);
  });
});
