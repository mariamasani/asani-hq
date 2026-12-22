import { cached, getSetting, markSync, setSetting, type Env } from './core';
import { COUNTRY_CENTRES } from '../../shared/globe-data';
import { attributeOrder, campaignBreakdown, channelBreakdown, visitTags } from '../../shared/attribution';

// Nothing here ever invents numbers. If an integration is not connected the API says so
// and the screens show a "connect" state instead of sample data.

const DAY = 86400000;
const TZ = 'Europe/London';

// ═════════════════════════════ dates (UK time) ═════════════════════════════
function tzOffsetMs(t: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(t)).map(x => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - t;
}
function ukMidnight(y: number, m: number, d: number) { const g = Date.UTC(y, m, d); return new Date(g - tzOffsetMs(g)); }
function ukParts(t = Date.now()) { const d = new Date(t + tzOffsetMs(t)); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), dow: (d.getUTCDay() + 6) % 7 }; }

export type Range = 'today' | 'yesterday' | 'this_week' | 'last_week' | 'this_month' | 'last_month' | 'last_30_days' | 'last_90_days' | 'last_12_months' | 'last_3_years' | 'custom';
export function rangeBounds(range: Range, from?: string, to?: string) {
  const n = ukParts();
  const today = ukMidnight(n.y, n.m, n.d);
  let start: Date, end: Date;
  switch (range) {
    case 'today': start = today; end = new Date(); break;
    case 'yesterday': start = ukMidnight(n.y, n.m, n.d - 1); end = today; break;
    case 'this_week': start = ukMidnight(n.y, n.m, n.d - n.dow); end = new Date(); break;
    case 'last_week': start = ukMidnight(n.y, n.m, n.d - n.dow - 7); end = ukMidnight(n.y, n.m, n.d - n.dow); break;
    case 'this_month': start = ukMidnight(n.y, n.m, 1); end = new Date(); break;
    case 'last_month': start = ukMidnight(n.y, n.m - 1, 1); end = ukMidnight(n.y, n.m, 1); break;
    case 'last_30_days': start = ukMidnight(n.y, n.m, n.d - 29); end = new Date(); break;
    case 'last_90_days': start = ukMidnight(n.y, n.m, n.d - 89); end = new Date(); break;
    case 'last_12_months': start = ukMidnight(n.y, n.m - 11, 1); end = new Date(); break;
    case 'last_3_years': start = ukMidnight(n.y - 2, 0, 1); end = new Date(); break;   // this year so far and the two before it
    case 'custom': {
      const [fy, fm, fd] = (from || '').split('-').map(Number), [ty, tm, td] = (to || '').split('-').map(Number);
      if (!fy || !ty) throw new Error('Choose a start and end date');
      start = ukMidnight(fy, fm - 1, fd); end = ukMidnight(ty, tm - 1, td + 1); break;
    }
  }
  const len = end.getTime() - start.getTime();
  let prevStart: Date, prevEnd: Date;
  if (range === 'last_3_years') { prevStart = ukMidnight(n.y - 5, 0, 1); prevEnd = new Date(prevStart.getTime() + len); }
  else if (range === 'this_month' || range === 'last_month') {
    const s = ukParts(start.getTime() + 3600000); prevStart = ukMidnight(s.y, s.m - 1, 1); prevEnd = new Date(prevStart.getTime() + len);
  } else { prevEnd = start; prevStart = new Date(start.getTime() - Math.max(len, DAY)); }
  const days = len / DAY;
  const bucket: 'hour' | 'day' | 'week' | 'month' | 'year' = days <= 1.01 ? 'hour' : days <= 62 ? 'day' : days <= 200 ? 'week' : days <= 500 ? 'month' : 'year';
  return { start, end, prevStart, prevEnd, bucket };
}

export function bucketIndex(t: number, start: Date, bucket: string) {
  if (bucket === 'hour') return Math.floor((t - start.getTime()) / 3600000);
  if (bucket === 'day') return Math.floor((t - start.getTime()) / DAY);
  if (bucket === 'week') return Math.floor((t - start.getTime()) / (7 * DAY));
  const a = ukParts(t), b = ukParts(start.getTime() + 3600000);
  if (bucket === 'year') return a.y - b.y;
  return (a.y - b.y) * 12 + a.m - b.m;
}
export function bucketLabels(start: Date, end: Date, bucket: string) {
  const out: string[] = [];
  const f = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString('en-GB', { timeZone: TZ, ...o });
  if (bucket === 'hour') { const h = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / 3600000)); for (let i = 0; i < Math.min(24, h); i++) out.push(`${String(i).padStart(2, '0')}:00`); }
  else if (bucket === 'day') for (let t = start.getTime(); t < end.getTime(); t += DAY) out.push(f(t + 3600000, { day: 'numeric', month: 'short' }));
  else if (bucket === 'week') for (let t = start.getTime(); t < end.getTime(); t += 7 * DAY) out.push('w/c ' + f(t + 3600000, { day: 'numeric', month: 'short' }));
  else if (bucket === 'year') { const s = ukParts(start.getTime() + 3600000); for (let i = 0; ukMidnight(s.y + i, 0, 1) < end || i === 0; i++) out.push(String(s.y + i)); }
  else { const s = ukParts(start.getTime() + 3600000); for (let i = 0; ukMidnight(s.y, s.m + i, 1) < end; i++) out.push(f(ukMidnight(s.y, s.m + i, 1).getTime() + 3600000, { month: 'short', year: '2-digit' })); }
  return out;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

// ═════════════════════════════ shopify ═════════════════════════════
export const shopifyConfigured = (env: Env) =>
  !!env.SHOPIFY_STORE_DOMAIN && (!!env.SHOPIFY_ADMIN_TOKEN || (!!env.SHOPIFY_CLIENT_ID && !!env.SHOPIFY_CLIENT_SECRET));
const notConnected = (what: string) => ({ connected: false, message: `${what} isn't connected yet. A super admin can connect it in Settings > Integrations.` });

async function shopifyToken(env: Env): Promise<string> {
  if (env.SHOPIFY_ADMIN_TOKEN) return env.SHOPIFY_ADMIN_TOKEN;
  // Dev Dashboard apps (2026+): client credentials are swapped for a token that lasts ~24h
  const t = await cached(env, 'shopify:token', 60 * 60 * 20, async () => {
    const res = await fetch(`https://${env.SHOPIFY_STORE_DOMAIN}/admin/oauth/access_token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: env.SHOPIFY_CLIENT_ID!, client_secret: env.SHOPIFY_CLIENT_SECRET! }),
    });
    if (!res.ok) throw new Error(`Shopify sign-in failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
    return { token: ((await res.json()) as any).access_token as string };
  });
  return t.token;
}

async function shopifyGql(env: Env, query: string, variables: Record<string, unknown> = {}) {
  try {
    const res = await fetch(`https://${env.SHOPIFY_STORE_DOMAIN}/admin/api/${env.SHOPIFY_API_VERSION || '2026-07'}/graphql.json`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': await shopifyToken(env) },
      body: JSON.stringify({ query, variables }),
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok || j.errors) throw new Error('Shopify: ' + JSON.stringify(j.errors || res.status).slice(0, 300));
    await markSync(env, 'shopify');
    return j.data;
  } catch (e: any) { await markSync(env, 'shopify', e.message); throw e; }
}

const storeHandle = (env: Env) => (env.SHOPIFY_STORE_DOMAIN || '').replace('.myshopify.com', '');
const orderLink = (env: Env, gid: string) => `https://admin.shopify.com/store/${storeHandle(env)}/orders/${gid.split('/').pop()}`;

export interface Line { title: string; sku: string | null; qty: number; gross: number; net: number; productId?: string | null; image?: string | null }
export interface Order { id: string; name: string; createdAt: string; total: number; gross: number; discounts: number; refunds: number; currency: string;
  financial: string; fulfilment: string; customer: string; lines: Line[]; codes: string[]; units?: number }

// light: totals only (no line items), so long periods need far fewer pages
async function fetchOrders(env: Env, since: Date, until: Date, light = false) {
  const q = `query($q: String!, $after: String) {
    orders(first: ${light ? 250 : 50}, after: $after, query: $q, sortKey: CREATED_AT, reverse: true) {
      pageInfo { hasNextPage endCursor }
      nodes { id name createdAt cancelledAt test displayFinancialStatus displayFulfillmentStatus
        currentTotalPriceSet { shopMoney { amount currencyCode } }
        totalDiscountsSet { shopMoney { amount } }
        totalRefundedSet { shopMoney { amount } }${light ? ' subtotalPriceSet { shopMoney { amount } } subtotalLineItemsQuantity' : ''}
        customer { displayName } discountCodes
        ${light ? '' : `lineItems(first: 15) { nodes { title sku quantity image { url } product { id featuredMedia { preview { image { url } } } } originalTotalSet { shopMoney { amount } } discountedTotalSet { shopMoney { amount } } } }`} } } }`;
  const orders: Order[] = [];
  let after: string | null = null, pages = 0, truncated = false;
  do {
    const d: any = await shopifyGql(env, q, { q: `created_at:>='${since.toISOString()}' AND created_at:<'${until.toISOString()}'`, after });
    for (const o of d.orders.nodes) {
      if (o.test || o.cancelledAt) continue;
      const lines: Line[] = (o.lineItems?.nodes || []).map((l: any) => ({ title: l.title, sku: l.sku, qty: l.quantity, gross: +l.originalTotalSet.shopMoney.amount, net: +l.discountedTotalSet.shopMoney.amount,
        productId: l.product?.id || null, image: l.product?.featuredMedia?.preview?.image?.url || l.image?.url || null }));
      const discounts = +o.totalDiscountsSet.shopMoney.amount, refunds = +o.totalRefundedSet.shopMoney.amount, total = +o.currentTotalPriceSet.shopMoney.amount;
      orders.push({
        id: o.id, name: o.name, createdAt: o.createdAt, currency: o.currentTotalPriceSet.shopMoney.currencyCode,
        total, discounts, refunds,
        gross: light ? +(o.subtotalPriceSet?.shopMoney?.amount ?? 0) + discounts : lines.reduce((a, l) => a + l.gross, 0),   // the subtotal is after discounts
        units: light ? +(o.subtotalLineItemsQuantity ?? 0) : undefined, financial: o.displayFinancialStatus, fulfilment: o.displayFulfillmentStatus,
        customer: o.customer?.displayName || 'Guest', lines, codes: Array.isArray(o.discountCodes) ? o.discountCodes : [],
      });
    }
    after = d.orders.pageInfo.hasNextPage ? d.orders.pageInfo.endCursor : null;
    if (++pages >= 40 && after) { truncated = true; break; }
  } while (after);
  return { orders, truncated };
}

export function totals(orders: Order[]) {
  const gross = orders.reduce((a, o) => a + o.gross, 0), discounts = orders.reduce((a, o) => a + o.discounts, 0), refunds = orders.reduce((a, o) => a + o.refunds, 0);
  const total = orders.reduce((a, o) => a + o.total, 0);
  return { totalSales: r2(total), grossSales: r2(gross), discounts: r2(discounts), refunds: r2(refunds), netSales: r2(gross - discounts - refunds),
    orders: orders.length, aov: orders.length ? r2(total / orders.length) : 0, units: orders.reduce((a, o) => a + (o.units ?? o.lines.reduce((b, l) => b + l.qty, 0)), 0) };
}

// Store revenue in a campaign's dates, with each order's channel from its visit and the orders whose visit carried the
// campaign's utm_campaign tag. Only those tagged orders are attributed to the campaign; the rest is general store revenue.
export async function campaignSales(env: Env, from: string, to: string, tag: string) {
  if (!shopifyConfigured(env)) return notConnected('Shopify');
  const start = new Date(from.slice(0, 10) + 'T00:00:00Z');
  const endDay = new Date(to.slice(0, 10) + 'T00:00:00Z'); endDay.setUTCDate(endDay.getUTCDate() + 1);
  const end = new Date(Math.min(endDay.getTime(), Date.now()));
  if (start.getTime() >= Date.now()) return { connected: true, notStarted: true };
  return cached(env, `shopify:campaign2:${from}:${to}:${tag}`, 1800, async () => {
    const j = await journeyOrders(env, start, end);
    if (!j.ok) return { connected: true, error: j.message };
    return { connected: true, from: start.toISOString(), to: end.toISOString(), truncated: j.truncated, currency: j.currency, tag, ...campaignBreakdown(j.rows, tag) };
  });
}

// Sales for a period, with the period before it. The chart comes in every view that has at least two points
// (hourly for a single day; daily, weekly and monthly otherwise), so switching views needs no new Shopify call.
export function summariseSales(orders: Order[], prevOrders: Order[], b: { start: Date; end: Date; prevStart: Date; bucket: string }, links: { order: (id: string) => string; product: (id: string) => string }) {
  const { start, end, prevStart } = b;
  const shift = start.getTime() - prevStart.getTime();
  const chart = (bucket: string) => {
    const labels = bucketLabels(start, end, bucket);
    const series = labels.map(() => 0), previous = labels.map(() => 0), count = labels.map(() => 0);
    for (const o of orders) { const i = bucketIndex(new Date(o.createdAt).getTime(), start, bucket); if (i >= 0 && i < series.length) { series[i] += o.total; count[i]++; } }
    for (const o of prevOrders) { const i = bucketIndex(new Date(o.createdAt).getTime() + shift, start, bucket); if (i >= 0 && i < previous.length) previous[i] += o.total; }
    return { labels, series: series.map(r2), previous: previous.map(r2), orders: count };
  };
  const views: Record<string, ReturnType<typeof chart>> = {};
  const most: Record<string, number> = { day: 400, week: 160, month: 120, year: 50 };
  for (const k of b.bucket === 'hour' ? ['hour'] : ['day', 'week', 'month', 'year']) { const c = chart(k); if (c.labels.length >= 2 && c.labels.length <= most[k]) views[k] = c; }
  const main = views[b.bucket] || chart(b.bucket);
  type P = { key: string; title: string; sku: string | null; productId: string | null; image: string | null; units: number; revenue: number; prevUnits: number; prevRevenue: number; orders: number; series: number[]; unitSeries: number[] };
  const byProduct: Record<string, P> = {};
  const keyOf = (l: Line) => l.productId || l.title;
  const one = (l: Line) => (byProduct[keyOf(l)] ||= { key: keyOf(l), title: l.title, sku: l.sku, productId: l.productId || null, image: null, units: 0, revenue: 0, prevUnits: 0, prevRevenue: 0, orders: 0, series: main.labels.map(() => 0), unitSeries: main.labels.map(() => 0) });
  for (const o of orders) {
    const seen = new Set<string>();
    for (const l of o.lines) {
      const p = one(l);
      p.units += l.qty; p.revenue += l.net; p.image ||= l.image || null;
      if (!seen.has(p.key)) { p.orders++; seen.add(p.key); }
      const i = bucketIndex(new Date(o.createdAt).getTime(), start, b.bucket); if (i >= 0 && i < p.series.length) { p.series[i] += l.net; p.unitSeries[i] += l.qty; }
    }
  }
  for (const o of prevOrders) for (const l of o.lines) { const p = byProduct[keyOf(l)]; if (p) { p.prevUnits += l.qty; p.prevRevenue += l.net; } }
  const total = Object.values(byProduct).reduce((a, p) => a + p.revenue, 0);
  return {
    connected: true, from: start.toISOString(), to: end.toISOString(),
    currency: orders[0]?.currency || prevOrders[0]?.currency || 'GBP', bucket: b.bucket, labels: main.labels, series: main.series, previous: main.previous, views,
    current: totals(orders), prior: totals(prevOrders),
    products: Object.values(byProduct).sort((x, y) => y.revenue - x.revenue || y.units - x.units).map(p => ({
      ...p, revenue: r2(p.revenue), prevRevenue: r2(p.prevRevenue), share: total ? p.revenue / total : null, avgPrice: p.units ? r2(p.revenue / p.units) : null,
      series: p.series.map(r2), link: p.productId ? links.product(p.productId) : null })),
    orders: orders.slice(0, 25).map(o => orderOut(o, links.order)),
  };
}
const orderOut = (o: Order, link: (id: string) => string) => ({ id: o.id, name: o.name, createdAt: o.createdAt, total: o.total, currency: o.currency, customer: o.customer,
  financial: o.financial, fulfilment: o.fulfilment, items: o.lines.reduce((a, l) => a + l.qty, 0), firstItem: o.lines[0]?.title || null,
  image: o.lines.find(l => l.image)?.image || null, link: link(o.id) });
const productLink = (env: Env, gid: string) => `https://admin.shopify.com/store/${storeHandle(env)}/products/${gid.split('/').pop()}`;

export async function salesSummary(env: Env, range: Range, from?: string, to?: string, force = false) {
  if (!shopifyConfigured(env)) return notConnected('Shopify');
  const bounds = rangeBounds(range, from, to);
  return cached(env, `shopify:sales2:${range}:${from || ''}:${to || ''}`, ['today', 'this_week', 'this_month', 'last_30_days'].includes(range) ? 300 : 900, async () => {
    // beyond about 13 months, only totals are fetched: products aren't broken down for such long periods
    const light = bounds.end.getTime() - bounds.start.getTime() > 400 * DAY;
    const [{ orders, truncated }, prev] = await Promise.all([fetchOrders(env, bounds.start, bounds.end, light), fetchOrders(env, bounds.prevStart, bounds.prevEnd, light)]);
    return { ...summariseSales(orders, prev.orders, bounds, { order: id => orderLink(env, id), product: id => productLink(env, id) }),
      range, light, limit: light ? 10000 : 2000, truncated: truncated || prev.truncated, ordersLink: `https://admin.shopify.com/store/${storeHandle(env)}/orders` };
  }, force);
}

// ═══ where revenue comes from ═══
// Each order's channel is read from the visit Shopify recorded before it (see shared/attribution.ts). Orders
// Shopify has no visit for, or whose visit says nothing about its source, are counted as "Not attributed".
const VISIT = 'source sourceType referrerUrl landingPage utmParameters { source medium campaign } marketingEvent { channel type }';
async function journeyOrders(env: Env, start: Date, end: Date) {
  const hosts = [String(env.SHOPIFY_STORE_DOMAIN || '').toLowerCase()];
  try { const d: any = await shopifyGql(env, '{ shop { primaryDomain { host } } }'); if (d?.shop?.primaryDomain?.host) hosts.push(String(d.shop.primaryDomain.host).toLowerCase().replace(/^www\./, '')); } catch { /* the store address is enough */ }
  const q = `query($q: String!, $after: String) { orders(first: 50, after: $after, query: $q, sortKey: CREATED_AT, reverse: true) {
    pageInfo { hasNextPage endCursor }
    nodes { id createdAt cancelledAt test sourceName currentTotalPriceSet { shopMoney { amount currencyCode } }
      customerJourneySummary { ready firstVisit { ${VISIT} } lastVisit { ${VISIT} } } } } }`;
  const rows: { total: number; attribution: ReturnType<typeof attributeOrder>; tags: string[] }[] = [];
  let after: string | null = null, pages = 0, truncated = false, currency = 'GBP';
  try {
    do {
      const d: any = await shopifyGql(env, q, { q: `created_at:>='${start.toISOString()}' AND created_at:<'${end.toISOString()}'`, after });
      for (const o of d.orders.nodes) {
        if (o.test || o.cancelledAt) continue;
        currency = o.currentTotalPriceSet.shopMoney.currencyCode || currency;
        rows.push({ total: +o.currentTotalPriceSet.shopMoney.amount, attribution: attributeOrder({ sourceName: o.sourceName, journey: o.customerJourneySummary }, { storeHosts: hosts }), tags: visitTags(o.customerJourneySummary) });
      }
      after = d.orders.pageInfo.hasNextPage ? d.orders.pageInfo.endCursor : null;
      if (++pages >= 80 && after) { truncated = true; break; }
    } while (after);
  } catch (e: any) {
    // say what Shopify said, and leave the rest of the page alone
    return { ok: false as const, message: /access|scope|permission|denied/i.test(e.message)
      ? 'Shopify didn’t share customer visit data with Aṣani HQ. In Shopify, check the app has permission to read orders (read_orders), then refresh.'
      : 'Shopify didn’t return visit data for these orders: ' + e.message };
  }
  return { ok: true as const, rows, currency, truncated };
}

export async function channelSales(env: Env, range: Range, from?: string, to?: string, force = false) {
  if (!shopifyConfigured(env)) return notConnected('Shopify');
  const b = rangeBounds(range, from, to);
  return cached(env, `shopify:channels:${range}:${from || ''}:${to || ''}`, ['today', 'this_week', 'this_month', 'last_30_days'].includes(range) ? 300 : 900, async () => {
    const j = await journeyOrders(env, b.start, b.end);
    if (!j.ok) return { connected: true, available: false, message: j.message };
    const { rows, currency, truncated } = j;
    return { connected: true, available: true, from: b.start.toISOString(), to: b.end.toISOString(), range, currency, truncated, ...channelBreakdown(rows) };
  }, force);
}

// The newest orders, for the live activity feed. Real Shopify orders only; the page asks again every so often
// and shows anything new as it arrives. Kept for 20 seconds so several open tabs share one request.
export async function latestOrders(env: Env, force = false) {
  if (!shopifyConfigured(env)) return notConnected('Shopify');
  return cached(env, 'shopify:latest', 20, async () => {
    const d: any = await shopifyGql(env, `{ orders(first: 12, sortKey: CREATED_AT, reverse: true) { nodes { id name createdAt cancelledAt test displayFinancialStatus displayFulfillmentStatus
      currentTotalPriceSet { shopMoney { amount currencyCode } } customer { displayName }
      lineItems(first: 5) { nodes { title quantity image { url } product { featuredMedia { preview { image { url } } } } } } } } }`);
    const orders = d.orders.nodes.filter((o: any) => !o.test && !o.cancelledAt).slice(0, 10).map((o: any) => {
      const lines = o.lineItems.nodes;
      return { id: o.id, name: o.name, createdAt: o.createdAt, total: +o.currentTotalPriceSet.shopMoney.amount, currency: o.currentTotalPriceSet.shopMoney.currencyCode,
        customer: o.customer?.displayName || 'Guest', financial: o.displayFinancialStatus, fulfilment: o.displayFulfillmentStatus,
        items: lines.reduce((a: number, l: any) => a + l.quantity, 0), firstItem: lines[0]?.title || null,
        image: lines.map((l: any) => l.product?.featuredMedia?.preview?.image?.url || l.image?.url).find(Boolean) || null, link: orderLink(env, o.id) };
    });
    return { connected: true, orders, ordersLink: `https://admin.shopify.com/store/${storeHandle(env)}/orders`, checkedAt: new Date().toISOString() };
  }, force);
}

// ═══ where orders come from, for the Home globe ═══
// Real orders only, from the last 7 days, grouped by country: how many orders and how much revenue, today and this week.
// Each country's marker sits at the average of its orders' shipping (or billing) coordinates, rounded to about 10 km,
// or at the country's centre when Shopify only gives a country. Orders with no address at all (e.g. a shop sale) are
// counted apart. Nothing about a customer or a street address leaves the server.
export type OrderPlace = { country: string; lat: number; lng: number; ordersToday: number; revenueToday: number; ordersWeek: number; revenueWeek: number; lastAt: string };
export async function orderLocations(env: Env, force = false) {
  if (!shopifyConfigured(env)) return notConnected('Shopify');
  return cached(env, 'shopify:globe2', 60, async () => {
    const n = ukParts(), today = ukMidnight(n.y, n.m, n.d), since = ukMidnight(n.y, n.m, n.d - 6);
    const addr = 'latitude longitude countryCodeV2';
    const q = `query($q: String!, $after: String) { orders(first: 100, after: $after, query: $q, sortKey: CREATED_AT, reverse: true) {
      pageInfo { hasNextPage endCursor } nodes { id createdAt cancelledAt test currentTotalPriceSet { shopMoney { amount currencyCode } }
      shippingAddress { ${addr} } billingAddress { ${addr} } } } }`;
    const acc: Record<string, OrderPlace & { sLat: number; sLng: number; nPrecise: number }> = {};
    let unplaced = 0, currency = 'GBP', after: string | null = null, pages = 0;
    const r2 = (x: number) => Math.round(x * 100) / 100;
    try {
      do {
        const d: any = await shopifyGql(env, q, { q: `created_at:>='${since.toISOString()}'`, after });
        for (const o of d.orders.nodes) {
          if (o.test || o.cancelledAt) continue;
          const total = +(o.currentTotalPriceSet?.shopMoney?.amount ?? 0); currency = o.currentTotalPriceSet?.shopMoney?.currencyCode || currency;
          const a = [o.shippingAddress, o.billingAddress].find((x: any) => x && (x.latitude != null || x.countryCodeV2));
          const code = a?.countryCodeV2 ? String(a.countryCodeV2).toUpperCase() : null;
          const precise = a?.latitude != null && a?.longitude != null;
          const centre = code ? COUNTRY_CENTRES[code] : null;
          if (!precise && !centre) { unplaced++; continue; }
          const key = code || `${Math.round(+a.latitude)},${Math.round(+a.longitude)}`;
          const p = acc[key] ||= { country: code || '', lat: 0, lng: 0, ordersToday: 0, revenueToday: 0, ordersWeek: 0, revenueWeek: 0, lastAt: o.createdAt, sLat: 0, sLng: 0, nPrecise: 0 };
          if (precise) { p.sLat += +a.latitude; p.sLng += +a.longitude; p.nPrecise++; }
          p.ordersWeek++; p.revenueWeek += total;
          if (new Date(o.createdAt) >= today) { p.ordersToday++; p.revenueToday += total; }
          if (o.createdAt > p.lastAt) p.lastAt = o.createdAt;
        }
        after = d.orders.pageInfo.hasNextPage ? d.orders.pageInfo.endCursor : null;
      } while (after && ++pages < 5);
    } catch (e: any) {
      // the token may not be allowed to read addresses (Shopify's protected customer data): say so, and place nothing
      return { connected: true, available: false, places: [], unplaced: 0,
        note: /access|denied|protected|scope|permission/i.test(e.message) ? 'Shopify didn’t share order addresses with Aṣani HQ, so orders can’t be placed on the globe. Allow the app to read customer addresses (protected customer data) in Shopify.' : 'Order locations couldn’t be loaded: ' + e.message };
    }
    const places: OrderPlace[] = Object.values(acc).map(({ sLat, sLng, nPrecise, ...p }) => {
      const c = p.country ? COUNTRY_CENTRES[p.country] : null;
      const lat = nPrecise ? sLat / nPrecise : c![0], lng = nPrecise ? sLng / nPrecise : c![1];
      return { ...p, lat: Math.round(lat * 10) / 10, lng: Math.round(lng * 10) / 10, revenueToday: r2(p.revenueToday), revenueWeek: r2(p.revenueWeek) };
    }).sort((x, y) => y.ordersWeek - x.ordersWeek);
    return { connected: true, available: true, currency, places, unplaced, checkedAt: new Date().toISOString() };
  }, force);
}

export async function inventory(env: Env, force = false) {
  if (!shopifyConfigured(env)) return notConnected('Shopify');
  const settings = await getSetting(env, 'restock', { lowStockUnits: 50, leadTimeDays: 60 });
  const { results } = await env.DB.prepare("SELECT data FROM records WHERE collection = 'products' AND archived = 0").all<{ data: string }>();
  const points: Record<string, number> = {};
  for (const r of results) { const d = JSON.parse(r.data); if (d.sku && d.reorder_point != null) points[d.sku] = Number(d.reorder_point); }
  const data = await cached(env, 'shopify:inventory', 900, async () => {
    const d: any = await shopifyGql(env, `{ products(first: 100, query: "status:active") { nodes { id title totalInventory
      featuredMedia { preview { image { url } } }
      variants(first: 20) { nodes { title sku inventoryQuantity } } } } }`);
    const since = new Date(Date.now() - 30 * DAY);
    const { orders } = await fetchOrders(env, since, new Date());
    const sold: Record<string, number> = {};
    for (const o of orders) for (const l of o.lines) { sold[l.sku || l.title] = (sold[l.sku || l.title] || 0) + l.qty; }
    return { connected: true, products: d.products.nodes.map((p: any) => ({
      id: p.id, title: p.title, image: p.featuredMedia?.preview?.image?.url || null, link: productLink(env, p.id),
      variants: p.variants.nodes.map((v: any) => ({ title: v.title, sku: v.sku, stock: v.inventoryQuantity ?? 0, sold30: sold[v.sku] || 0 })),
      soldByTitle: sold[p.title] || 0,
    })) };
  }, force);
  const rows = data.products.map((p: any) => {
    const variants = p.variants.map((v: any) => {
      const sold30 = v.sold30 || (p.variants.length === 1 ? p.soldByTitle : 0);
      const perDay = sold30 / 30, daysLeft = perDay > 0 ? Math.round(v.stock / perDay) : null;
      const point = v.sku && points[v.sku] != null ? points[v.sku] : settings.lowStockUnits;
      const state = v.stock <= 0 ? 'out' : (daysLeft !== null && daysLeft <= settings.leadTimeDays) || v.stock <= point ? 'reorder' : 'ok';
      return { ...v, sold30, perDay: Math.round(perDay * 10) / 10, daysLeft, reorderPoint: point, state,
        runsOut: daysLeft !== null ? new Date(Date.now() + daysLeft * DAY).toISOString().slice(0, 10) : null };
    });
    const worst = variants.some((v: any) => v.state === 'out') ? 'out' : variants.some((v: any) => v.state === 'reorder') ? 'reorder' : 'ok';
    return { id: p.id, title: p.title, image: p.image, link: p.link, stock: variants.reduce((a: number, v: any) => a + v.stock, 0), variants, state: worst };
  });
  const order: any = { out: 0, reorder: 1, ok: 2 };
  rows.sort((a: any, b: any) => order[a.state] - order[b.state]);
  return { connected: true, settings, products: rows, needsAction: rows.filter((r: any) => r.state !== 'ok').length, _cachedAt: (data as any)._cachedAt };
}

export async function shopifyOrderSearch(env: Env, q: string) {
  if (!shopifyConfigured(env)) return [];
  const d: any = await shopifyGql(env, `query($q: String!) { orders(first: 5, query: $q, sortKey: CREATED_AT, reverse: true) { nodes { id name createdAt customer { displayName } currentTotalPriceSet { shopMoney { amount currencyCode } } } } }`,
    { q: q.replace(/^#/, '') });
  return d.orders.nodes.map((o: any) => ({ id: o.id, name: o.name, sub: `${o.customer?.displayName || 'Guest'} · ${new Date(o.createdAt).toLocaleDateString('en-GB')}`, link: orderLink(env, o.id) }));
}

// ═════════════════════════════ klaviyo ═════════════════════════════
export const klaviyoConfigured = (env: Env) => !!env.KLAVIYO_PRIVATE_KEY;

export async function kfetch(env: Env, path: string, body?: unknown) {
  try {
    const res = await fetch('https://a.klaviyo.com/api' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Klaviyo-API-Key ${env.KLAVIYO_PRIVATE_KEY}`, revision: env.KLAVIYO_REVISION || '2025-07-15', accept: 'application/vnd.api+json', 'content-type': 'application/vnd.api+json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err: any = new Error('Klaviyo: ' + (j.errors?.[0]?.detail || res.status));
      err.status = res.status;
      const ra = Number(res.headers.get('retry-after'));
      if (Number.isFinite(ra) && ra >= 0) err.retryAfter = ra;
      throw err;
    }
    await markSync(env, 'klaviyo');
    return j;
  } catch (e: any) { await markSync(env, 'klaviyo', e.message); throw e; }
}

// The account's "Placed Order" metrics (revenue is attributed to one), best first, and one other metric:
// the reporting API needs a conversion metric on every request, even when no revenue is asked for.
// An account can have several "Placed Order" metrics (Shopify's, and others from an API or another app);
// Shopify's comes first, then other shop integrations, then the rest.
const integrationRank = (m: any) => {
  const i = m.attributes?.integration || {}, k = String(i.key || i.name || '').toLowerCase(), cat = String(i.category || '').toLowerCase();
  return k.includes('shopify') ? 0 : /commerce|shop/.test(cat) ? 1 : k === 'api' || !k ? 3 : 2;
};
export async function klaviyoMetrics(env: Env) {
  // checked again hourly until a Placed Order metric exists (it appears with the first order)
  return cached<{ placed: string[]; other: string }>(env, 'klaviyo:metrics:v2', v => v.placed.length ? 86400 : 3600, async () => {
    let url: string | null = '/metrics/', other = '';
    const placed: any[] = [];
    for (let page = 0; url && page < 10; page++) {
      const j: any = await kfetch(env, url);
      for (const x of j.data || []) {
        if (String(x.attributes?.name || '').trim().toLowerCase() === 'placed order') placed.push(x);
        else if (!other) other = x.id;
      }
      url = j.links?.next ? j.links.next.replace('https://a.klaviyo.com/api', '') : null;
    }
    return { placed: placed.sort((a, b) => integrationRank(a) - integrationRank(b)).map(x => x.id as string), other };
  });
}

// Which Placed Order metric Klaviyo accepts for revenue. A refusal ("does not support querying for values
// data") is remembered for a day, so report requests (tightly rate-limited) aren't spent retrying it.
export const NO_VALUES = /does not support querying for values/i;
type Verdicts = Record<string, { ok: boolean; at: number }>;
const DAY_MS = 86400000;
export async function metricVerdicts(env: Env): Promise<Verdicts> { return getSetting<Verdicts>(env, 'klaviyo_metric_values', {}); }
export async function setMetricVerdict(env: Env, id: string, ok: boolean) {
  const v = await metricVerdicts(env); v[id] = { ok, at: Date.now() }; await setSetting(env, 'klaviyo_metric_values', v);
}
// Placed Order metrics worth trying for revenue, best first: known-good ones, then untried, then ones refused over a day ago
export async function revenueMetrics(env: Env) {
  const [{ placed }, v] = await Promise.all([klaviyoMetrics(env), metricVerdicts(env)]);
  const usable = placed.filter(id => !v[id] || v[id].ok || Date.now() - v[id].at > DAY_MS);
  return usable.sort((a, b) => Number(!v[a]?.ok) - Number(!v[b]?.ok));
}
export async function placedOrderMetric(env: Env) {
  return (await revenueMetrics(env))[0] || '';
}

const KSTATS = ['recipients', 'delivered', 'open_rate', 'click_rate', 'conversion_rate', 'conversions', 'conversion_value', 'unsubscribe_rate'];

export async function klaviyoSummary(env: Env, force = false) {
  if (!klaviyoConfigured(env)) return notConnected('Klaviyo');
  return cached(env, 'klaviyo:summary', 3 * 3600, async () => {
    const metric = await placedOrderMetric(env);
    const list = (ch: string) => kfetch(env, `/campaigns/?filter=${encodeURIComponent(`equals(messages.channel,'${ch}')`)}&sort=-scheduled_at`);
    const [emailC, smsC] = await Promise.all([list('email'), list('sms').catch(() => ({ data: [] }))]);
    const all = [...emailC.data.map((c: any) => ({ ...c, channel: 'email' })), ...smsC.data.map((c: any) => ({ ...c, channel: 'sms' }))];
    const stats: Record<string, any> = {}; let flows: any[] = []; let reportError: string | null = null;
    if (!metric) reportError = 'No "Placed Order" metric in Klaviyo yet, so revenue and conversion stats can’t be calculated.';
    else {
      try {
        // Klaviyo reports per message (campaign_message_id / flow_message_id are required groupings): add them up per campaign
        const rep: any = await kfetch(env, '/campaign-values-reports/', { data: { type: 'campaign-values-report', attributes: { statistics: KSTATS, timeframe: { key: 'last_90_days' }, conversion_metric_id: metric, group_by: ['campaign_id', 'campaign_message_id', 'send_channel'] } } });
        for (const r of rep.data.attributes.results || []) {
          const id = r.groupings.campaign_id, x = r.statistics || {}, n = x.recipients || 0;
          const a = (stats[id] ||= { recipients: 0, delivered: 0, conversions: 0, conversion_value: 0, _o: 0, _c: 0, _v: 0, _u: 0 });
          a.recipients += n; a.delivered += x.delivered || 0; a.conversions += x.conversions || 0; a.conversion_value += x.conversion_value || 0;
          a._o += (x.open_rate || 0) * n; a._c += (x.click_rate || 0) * n; a._v += (x.conversion_rate || 0) * n; a._u += (x.unsubscribe_rate || 0) * n;
        }
        for (const a of Object.values(stats) as any[]) {
          const n = a.recipients;
          Object.assign(a, { open_rate: n ? a._o / n : null, click_rate: n ? a._c / n : null, conversion_rate: n ? a._v / n : null, unsubscribe_rate: n ? a._u / n : null });
          delete a._o; delete a._c; delete a._v; delete a._u;
        }
        const fr: any = await kfetch(env, '/flow-values-reports/', { data: { type: 'flow-values-report', attributes: { statistics: KSTATS, timeframe: { key: 'last_90_days' }, conversion_metric_id: metric, group_by: ['flow_id', 'flow_message_id', 'send_channel'] } } });
        const fl: any = await kfetch(env, '/flows/');
        const names: Record<string, string> = Object.fromEntries(fl.data.map((f: any) => [f.id, f.attributes.name]));
        const agg: Record<string, any> = {};
        for (const r of fr.data.attributes.results || []) {
          const s = r.statistics, a = (agg[r.groupings.flow_id] ||= { id: r.groupings.flow_id, name: names[r.groupings.flow_id] || 'Flow', recipients: 0, revenue: 0, conversions: 0, o: 0, c: 0, u: 0 });
          a.recipients += s.recipients || 0; a.revenue += s.conversion_value || 0; a.conversions += s.conversions || 0;
          a.o += (s.open_rate || 0) * (s.recipients || 0); a.c += (s.click_rate || 0) * (s.recipients || 0); a.u += (s.unsubscribe_rate || 0) * (s.recipients || 0);
        }
        flows = Object.values(agg).map((a: any) => ({ id: a.id, name: a.name, recipients: a.recipients, revenue: r2(a.revenue), conversions: a.conversions,
          open_rate: a.recipients ? a.o / a.recipients : null, click_rate: a.recipients ? a.c / a.recipients : null,
          conversion_rate: a.recipients ? a.conversions / a.recipients : null, unsubscribe_rate: a.recipients ? a.u / a.recipients : null }))
          .sort((a, b) => b.revenue - a.revenue);
      } catch (e: any) {
        reportError = e.message;
        // that Placed Order metric can't carry revenue: remember it, so the next look tries another one
        if (NO_VALUES.test(String(e.message))) { await setMetricVerdict(env, metric, false); reportError = 'Klaviyo won’t report revenue against this “Placed Order” metric. Check that the Shopify integration in Klaviyo is connected and syncing orders.'; }
      }
    }
    const campaigns = all.map((c: any) => ({ id: c.id, name: c.attributes.name, status: c.attributes.status, channel: c.channel,
      sendTime: c.attributes.send_time || c.attributes.scheduled_at, ...(stats[c.id] || {}) }))
      .sort((a, b) => String(b.sendTime || '').localeCompare(String(a.sendTime || ''))).slice(0, 30);
    const sent = campaigns.filter((c: any) => c.recipients);
    const w = (k: string, ch: string) => { const s = sent.filter((c: any) => c.channel === ch); const r = s.reduce((a: number, c: any) => a + c.recipients, 0);
      return r ? s.reduce((a: number, c: any) => a + (c[k] || 0) * c.recipients, 0) / r : null; };
    return {
      connected: true, campaigns, flows, reportError,
      totals: {
        campaignRevenue: r2(sent.reduce((a: number, c: any) => a + (c.conversion_value || 0), 0)), flowRevenue: r2(flows.reduce((a, f) => a + f.revenue, 0)),
        email: { open: w('open_rate', 'email'), click: w('click_rate', 'email'), conversion: w('conversion_rate', 'email'), unsub: w('unsubscribe_rate', 'email') },
        sms: { click: w('click_rate', 'sms'), conversion: w('conversion_rate', 'sms'), unsub: w('unsubscribe_rate', 'sms') },
        sends: sent.length,
      },
    };
  }, force);
}

// ═════════════════════════════ google calendar ═════════════════════════════
// lives in gcal.ts; re-exported so existing imports keep working
import { googleAccess, googleConfigured } from './gcal';
export { googleAccess, googleConfigured, calendarEvents, createCalendarEvent } from './gcal';

// ═════════════════════════════ connection tests ═════════════════════════════
export async function testIntegration(env: Env, provider: string, userId: string) {
  if (provider === 'shopify') {
    if (!shopifyConfigured(env)) throw new Error('Shopify keys are not set.');
    const d: any = await shopifyGql(env, '{ shop { name currencyCode } }');
    return `Connected to ${d.shop.name} (${d.shop.currencyCode}).`;
  }
  if (provider === 'klaviyo') {
    if (!klaviyoConfigured(env)) throw new Error('The Klaviyo key is not set.');
    const j: any = await kfetch(env, '/accounts/');
    return `Connected to ${j.data?.[0]?.attributes?.contact_information?.organization_name || 'your Klaviyo account'}.`;
  }
  if (provider === 'google') {
    if (!googleConfigured(env)) throw new Error('Google keys are not set.');
    const t = await googleAccess(env, userId);
    if (!t) throw new Error('Google is set up, but your calendar isn’t connected. Use Settings > Profile > connect.');
    // one event from today: the same access the Planner uses (the calendar list needs a wider permission we don't ask for)
    const from = new Date(), to = new Date(Date.now() + 86400000);
    const q = new URLSearchParams({ maxResults: '1', singleEvents: 'true', timeMin: from.toISOString(), timeMax: to.toISOString() });
    const r = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events?' + q, { headers: { Authorization: `Bearer ${t}` } });
    if (!r.ok) {
      const j: any = await r.json().catch(() => ({}));
      const why = String(j.error?.message || '');
      const m = /has not been used|is disabled/i.test(why) ? 'Turn on the Google Calendar API in console.cloud.google.com for this project.'
        : /insufficient|scope/i.test(why) ? 'Google needs your permission again: Settings › Profile › Google Calendar › Reconnect.'
        : `Google Calendar refused the request (${r.status}${why ? ': ' + why.slice(0, 200) : ''})`;
      await markSync(env, 'google', m); throw new Error(m);
    }
    await markSync(env, 'google');
    return 'Your Google Calendar is connected.';
  }
  if (provider === 'drive') {
    if (!env.GOOGLE_API_KEY) throw new Error('The Google API key is not set.');
    // asking for a file that doesn't exist: 404 means the key works, anything else says what's wrong
    const r = await fetch(`https://www.googleapis.com/drive/v3/files/asani-key-check?fields=id&key=${encodeURIComponent(env.GOOGLE_API_KEY)}`);
    if (r.status === 404) { await markSync(env, 'drive'); return 'The Drive API key works.'; }
    const j: any = await r.json().catch(() => ({}));
    const m = j.error?.message || `Google said ${r.status}`;
    await markSync(env, 'drive', m);
    throw new Error(/not valid/i.test(m) ? 'Google says that API key is not valid.' : /has not been used|disabled/i.test(m) ? 'Turn on the Google Drive API for this key in console.cloud.google.com.' : m);
  }
  if (provider === 'instagram') {
    const { igConfigured, getAccount, sync } = await import('./instagram');
    if (!igConfigured(env)) throw new Error('The Instagram app ID and secret are not set.');
    if (!(await getAccount(env))) throw new Error('The keys are saved. Now press Connect Instagram and sign in with the business account.');
    const r = await sync(env);
    if (!r.ok) throw new Error(r.message);
    return r.message;
  }
  if (provider === 'meta') {
    const m = await import('./meta');
    if (!m.metaConfigured(env)) throw new Error('The Meta ad account ID and access token are not set.');
    const a = await m.accountName(env);
    return `Connected to the ${a.name} ad account (${a.currency}).`;
  }
  throw new Error('Unknown integration');
}
