// Commerce, Planner, Products, Finance and the phone layout in a real browser (set-up: tests/screens-setup.ts).
// Its own file, so it runs alongside screens.test.ts and screens-inbox.test.ts.
import { readFileSync } from 'node:fs';
import { mockShopify } from './shopify-mock';
import { mockGoogleCalendar, type MockEvent } from './google-mock';
import { mockGmail, type GmailState } from './gmail-mock';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SECTIONS } from '../shared/collections';
import { SUBPAGES, settingsPages } from '../src/nav';
import { PNG, call, makeUser } from './helpers';
import { adminCookie, adminId, base, browser, env, errors, ids, page, useScreens, visit } from './screens-setup';

useScreens('dist');

describe('Commerce with Shopify connected', () => {
  const ago = (min: number) => new Date(Date.now() - min * 60000).toISOString();
  const P = (n: number) => `gid://shopify/Product/${n}`;
  const state = {
    orders: [
      { id: 'gid://shopify/Order/2003', name: '#2003', createdAt: ago(4), total: 58, customer: 'Ada Lovelace', visit: { utmParameters: { source: 'klaviyo', medium: 'email' } }, lines: [{ title: 'Whipped body butter', qty: 2, price: 24, productId: P(1) }, { title: 'Glow body oil', qty: 1, price: 10, productId: P(2) }] },
      { id: 'gid://shopify/Order/2002', name: '#2002', createdAt: ago(90), total: 32, customer: 'Bea Jones', discounts: 4, visit: { referrerUrl: 'https://l.instagram.com/' }, lines: [{ title: 'Glow body oil', qty: 2, price: 18, productId: P(2) }] },
      { id: 'gid://shopify/Order/2001', name: '#2001', createdAt: ago(60 * 26), total: 24, customer: 'Cleo', refunds: 24, visit: { referrerUrl: 'https://www.google.com/' }, financial: 'REFUNDED', fulfilment: 'FULFILLED', lines: [{ title: 'Whipped body butter', qty: 1, price: 24, productId: P(1) }] },
      { id: 'gid://shopify/Order/2000', name: '#2000', createdAt: ago(60 * 24 * 9), total: 40, customer: 'Dee', lines: [{ title: 'Body mist', qty: 2, price: 20, productId: P(3) }] },
    ] as any[],
    products: [
      { id: P(1), title: 'Whipped body butter', variants: [{ title: '200ml', sku: 'WBB-200', stock: 4 }, { title: '100ml', sku: 'WBB-100', stock: 0 }] },
      { id: P(2), title: 'Glow body oil', variants: [{ title: 'Default Title', sku: 'GBO', stock: 400 }] },
    ],
  };
  let shop: ReturnType<typeof mockShopify>;
  const shots = '/tmp/claude-0/s/796917351034/scratchpad';
  beforeAll(async () => {
    shop = mockShopify(state);
    await call(env, '/admin/integrations/shopify/keys', { method: 'PUT', cookie: adminCookie, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ values: { SHOPIFY_STORE_DOMAIN: 'asani-test.myshopify.com', SHOPIFY_ADMIN_TOKEN: 'shpat_test_123456' } }) });
  });
  afterAll(async () => {
    shop?.restore();
    await call(env, '/admin/integrations/shopify/keys', { method: 'DELETE', cookie: adminCookie });
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'shopify:%'").run();
  });

  it('Sales: one big revenue picture with its comparison, views, live orders below, and the breakdowns', async () => {
    await visit('/commerce/sales', '.rev-hero');
    await page.selectOption('.rev-hero select[aria-label="Date range"]', 'last_30_days');
    await page.waitForSelector('.rev-stat[data-metric="orders"] .count-up[data-value="4"]');
    // the total, big, with the comparison against the period before
    await expect.poll(() => page.textContent('.rev-figure[data-metric="total"] .count-up')).toBe('£154.00');
    expect(await page.textContent('.rev-eyebrow')).toContain('Last 30 days');
    expect(await page.textContent('.rev-compare')).toMatch(/the 30 days before/);
    expect(await page.$$eval('.rev-stat .pm-label', l => l.map(x => x.textContent))).toEqual(['Net revenue', 'Orders', 'Average order']);
    // the pink gradient lives on this panel
    expect(await page.$eval('.rev-hero', el => getComputedStyle(el).backgroundImage)).toMatch(/linear-gradient/);
    expect(await page.$eval('.ch-card', el => getComputedStyle(el).backgroundImage)).toBe('none');
    // the smooth line draws in; daily, weekly, monthly and yearly views
    await page.waitForSelector('.rev-chart .rev-line');
    expect(await page.getAttribute('.rev-chart .rev-line', 'd')).toMatch(/C/);
    expect(await page.$$eval('.rev-views button', b => b.map(x => x.textContent))).toEqual(['Daily', 'Weekly', 'Monthly', 'Yearly']);
    await page.click('.rev-views button:has-text("Weekly")');
    await page.waitForSelector('.rev-views button.on:has-text("Weekly")');
    // hovering shows the day's revenue and orders
    const box = (await page.locator('.rev-chart svg').boundingBox())!;
    await page.mouse.move(box.x + box.width - 25, box.y + box.height / 2);
    await page.waitForSelector('.rev-tip');
    expect(await page.textContent('.rev-tip')).toMatch(/£[\d,.]+.*order/);
    // Yearly needs a longer period: choosing it switches to the last three years, counted by year
    await page.click('.rev-views button:has-text("Yearly")');
    await page.waitForSelector('.rev-views button.on:has-text("Yearly")');
    expect(await page.inputValue('.rev-hero select[aria-label="Date range"]')).toBe('last_3_years');
    const y = new Date().getFullYear();
    await page.waitForSelector(`.rev-axis:text-is("${y - 2}")`);
    await page.click('.rev-views button:has-text("Daily")');
    await page.waitForSelector('.rev-views button.on:has-text("Daily")');
    expect(await page.inputValue('.rev-hero select[aria-label="Date range"]')).toBe('last_30_days');
    // live orders: a slim row under the chart, newest first, each opening in Shopify
    await page.waitForSelector('.com-live .live-list li');
    expect(await page.$$eval('.live-list li', l => l.map(x => x.getAttribute('data-id')))).toEqual(state.orders.map(o => o.id));
    expect(await page.getAttribute('.live-list li a', 'href')).toBe('https://admin.shopify.com/store/asani-test/orders/2003');
    expect(await page.textContent('.live-badge')).toContain('Live');
    const hero = (await page.locator('.rev-hero').boundingBox())!, feed = (await page.locator('.com-live').boundingBox())!;
    expect(feed.y).toBeGreaterThan(hero.y + hero.height - 1);     // beneath the chart
    // a dashboard card, not a banner: figures on the left, the line on the right, on one row
    expect(hero.height).toBeLessThan(340);
    const left = (await page.locator('.rev-left').boundingBox())!, right = (await page.locator('.rev-chart').boundingBox())!;
    expect(right.x).toBeGreaterThan(left.x + left.width - 1);
    expect(Math.abs(right.y - left.y)).toBeLessThan(80);
    expect(await page.locator('.rev-left .rev-stat').count()).toBe(3);
    const views = (await page.locator('.rev-views').boundingBox())!;
    expect(views.y).toBeLessThan(right.y);                          // the views sit above the line
    // orders already there when the page opens are not news
    expect(await page.locator('.live-list li.arrive').count()).toBe(0);
    expect(await page.locator('.com-kpi.bump').count()).toBe(0);
    // where the revenue comes from: evidence only, unattributed kept apart
    await page.waitForSelector('.ch-row[data-key="email"]');
    expect(await page.$$eval('.ch-row:not(.head) .ch-name b', b => b.map(x => x.textContent))).toEqual(['Organic social', 'Email & SMS', 'Paid advertising', 'Organic search', 'Direct', 'Other & referral', 'Not attributed']);
    expect(await page.textContent('.ch-row[data-key="email"] .r.num')).toBe('£58.00');
    expect(await page.textContent('.ch-row[data-key="email"] .ch-src')).toBe('Klaviyo');
    expect(await page.textContent('.ch-row[data-key="social"] .ch-src')).toBe('Instagram');
    expect(await page.textContent('.ch-row[data-key="search"] .ch-share .num')).toBe(`${Math.round(24 / 154 * 100)}%`);
    expect(await page.textContent('.ch-row[data-key="paid"] .ch-src')).toBe('No sales');
    expect(await page.textContent('.ch-row[data-key="unattributed"]')).toContain('Shopify has no visit data');
    expect(await page.textContent('.donut-mid')).toContain('attributed');
    expect(await page.locator('.donut-seg').count()).toBe(4);   // social, email, search and unattributed
    // hovering a row picks out its slice
    await page.hover('.ch-row[data-key="email"]');
    expect(await page.locator('.donut-seg.on[data-key="email"]').count()).toBe(1);
    // its own date range
    await page.selectOption('select[aria-label="Channel date range"]', 'last_month');
    await page.waitForSelector('.ch-card .com-empty, .ch-row[data-key="email"]');
    await page.selectOption('select[aria-label="Channel date range"]', 'same');
    await page.waitForSelector('.ch-row[data-key="email"]');
    // gross to net, and recent orders
    expect(await page.$$eval('.brk-row .brk-label', l => l.map(x => x.textContent))).toEqual(['Gross sales', 'Discounts', 'Refunds', 'Net sales']);
    expect(await page.textContent('.brk-row[data-key="refunds"] .brk-val')).toBe('−£24.00');
    expect(await page.locator('.rec-list li').count()).toBe(4);
    expect(await page.getAttribute('.com-recent a:has-text("Manage orders in Shopify")', 'href')).toBe('https://admin.shopify.com/store/asani-test/orders');
    await page.mouse.move(5, 5);
    await page.waitForTimeout(1700);   // let the line draw in for the picture
    await page.screenshot({ path: `${shots}/commerce-sales.png`, fullPage: true });
    await page.locator('.rev-hero').screenshot({ path: `${shots}/commerce-sales-hero.png` });

    // a new order comes in: it slides into the feed, the total rolls up with a little +£ note, and the channels update
    state.orders.unshift({ id: 'gid://shopify/Order/2004', name: '#2004', createdAt: new Date().toISOString(), total: 46, customer: 'Eve Adams',
      visit: { utmParameters: { source: 'facebook', medium: 'paid_social' } }, lines: [{ title: 'Whipped body butter', qty: 1, price: 46, productId: P(1) }] });
    await env.DB.prepare("DELETE FROM cache WHERE key = 'shopify:latest'").run();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForSelector('.live-list li.arrive[data-id="gid://shopify/Order/2004"]');
    expect(await page.$$eval('.live-list li', l => l[0].getAttribute('data-id'))).toBe('gid://shopify/Order/2004');
    await page.waitForSelector('.rev-gain:has-text("+£46.00")');
    // the figures flash for a moment as the sale lands
    await page.waitForSelector('.com-kpi.bump');
    await page.waitForTimeout(1000);
    await page.locator('.rev-hero').screenshot({ path: `${shots}/commerce-sales-newsale.png` });
    await page.waitForSelector('.rev-stat[data-metric="orders"] .count-up[data-value="5"]');
    await expect.poll(() => page.textContent('.rev-figure[data-metric="total"] .count-up')).toBe('£200.00');
    await page.waitForSelector('.ch-row[data-key="paid"]:has-text("£46.00")');
    expect(await page.textContent('.ch-row[data-key="paid"] .ch-src')).toBe('Facebook');
    expect(errors).toEqual([]);
  });
  it('Sales: a period with no orders has calm empty states', async () => {
    await visit('/commerce/sales', '.rev-hero');
    await page.selectOption('.rev-hero select[aria-label="Date range"]', 'last_month');
    await page.waitForSelector('.rev-hero .com-empty, .rev-chart');
    if (!state.orders.some(o => new Date(o.createdAt) < new Date(new Date().getFullYear(), new Date().getMonth(), 1))) {
      expect(await page.textContent('.rev-hero .com-empty')).toContain('No sales in this period yet');
      expect(await page.textContent('.com-recent')).toContain('No orders in this period');
      await page.waitForSelector('.ch-card .com-empty:has-text("No sales in this period")');
    }
    await page.selectOption('.rev-hero select[aria-label="Date range"]', 'last_30_days');
    expect(errors).toEqual([]);
  });
  it('Sales: if Shopify won’t share visit data, the channels say why and the rest still works', async () => {
    (state as any).journeyError = 'Access denied for customerJourneySummary field.';
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'shopify:channels:%'").run();
    await visit('/commerce/sales', '.rev-hero');
    await page.waitForSelector('.ch-card .com-empty:has-text("Channel data isn’t available")');
    expect(await page.textContent('.ch-card')).toContain('read_orders');
    expect(await page.locator('.rev-chart .rev-line').count()).toBe(1);
    delete (state as any).journeyError;
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'shopify:channels:%'").run();
    expect(errors).toEqual([]);
  });
  it('Product Performance: bestsellers with pictures, revenue by product, comparison and every product', async () => {
    await visit('/commerce/products', '.best-card');
    expect(await page.$$eval('.best-card .best-title', b => b.map(x => x.textContent))).toEqual(['Whipped body butter', 'Glow body oil', 'Body mist']);
    expect(await page.locator('.best-card').first().locator('.com-thumb').count()).toBe(1);
    expect(await page.locator('.prod-bars li').count()).toBe(3);
    expect(await page.locator('.cmp-chip.on').count()).toBe(3);
    await page.click('.cmp-chip:has-text("Body mist")');
    expect(await page.locator('.cmp-chip.on').count()).toBe(2);
    await page.waitForSelector('.com-grid .trend-line');
    await page.click('.com-bar .seg button:has-text("Units sold")');
    expect(await page.textContent('.com-grid h2')).toBe('Units sold by product');
    expect(await page.locator('.com-table tbody tr').count()).toBe(3);
    expect(await page.getAttribute('.com-table tbody tr a[aria-label^="Open Whipped"]', 'href')).toBe('https://admin.shopify.com/store/asani-test/products/1');
    await page.click('.com-bar .seg button:has-text("Revenue")');
    await page.screenshot({ path: `${shots}/commerce-products.png`, fullPage: true });
    expect(errors).toEqual([]);
  });
  it('Inventory: stock, low-stock alerts, thresholds, units sold and days left', async () => {
    await visit('/commerce/inventory', '.stock-table');
    expect(await page.$$eval('.com-kpi .pm-label', l => l.map(x => x.textContent))).toEqual(['Active products', 'Units in stock', 'Low-stock alerts', 'Sold · last 30 days']);
    expect(await page.$$eval('.alert-list li .stock-tag', t => t.map(x => x.textContent))).toEqual(['Out of stock', expect.stringMatching(/days left|Below threshold/)]);
    expect(await page.$$eval('.stock-table thead th', t => t.map(x => x.textContent))).toEqual(['Product', 'In stock', 'Reorder at', 'Sold · 30 days', 'Days left est.', 'Runs out', 'Status']);
    expect(await page.$$eval('.stock-table tbody tr', r => r.map(x => x.getAttribute('data-state')))).toEqual(['out', 'reorder', 'ok']);
    await page.click('.stock-bar .seg button:has-text("Needs attention")');
    expect(await page.locator('.stock-table tbody tr').count()).toBe(2);
    await page.click('.stock-bar .seg button:has-text("All")');
    await page.screenshot({ path: `${shots}/commerce-inventory.png`, fullPage: true });
    expect(errors).toEqual([]);
  });
  it('Home: a masthead without a quote, the globe beside business performance, then the widgets in a grid', async () => {
    for (const o of state.orders) if (!o.ship) o.ship = { lat: 51.5, lng: -0.1, country: 'GB' };
    state.orders.push({ id: 'gid://shopify/Order/2010', name: '#2010', createdAt: new Date(Date.now() - 60000).toISOString(), total: 52, customer: 'Noa', lines: [{ title: 'Glow body oil', qty: 1, price: 52, productId: P(2) }], ship: { country: 'US' } });
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'shopify:%'").run();
    await visit('/', '.hero-globe .hg-value');
    // desktop: the same widgets as on a phone (plus tasks, and launches and campaigns), in a grid
    expect(await page.$$eval('.home [data-widget]', w => w.map(x => x.getAttribute('data-widget')))).toEqual(['orders', 'performance', 'inbox', 'agenda', 'tasks', 'target', 'stock', 'launches', 'quote']);
    expect(await page.$('.hw-area.hw-desk')).not.toBeNull();
    const cards = await page.$$eval('.hw-list > .hw-card', c => c.map(x => { const b = x.getBoundingClientRect(); return { k: x.getAttribute('data-widget'), x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width) }; }));
    const at = (k: string) => cards.find(c => c.k === k)!;
    expect(at('inbox').w).toBeGreaterThan(at('agenda').w * 1.8);                      // Priority inbox spans two columns
    expect(at('agenda').y).toBe(at('inbox').y);                                         // the agenda beside it
    expect(at('tasks').y).toBeGreaterThan(at('inbox').y); expect(new Set(cards.slice(2, 5).map(c => c.y)).size).toBe(1); // then three across
    expect(at('quote').w).toBeGreaterThan(at('stock').w * 1.8);                       // Daily inspiration spans two, to the right of launches
    expect(at('quote').y).toBe(at('launches').y); expect(at('quote').x).toBeGreaterThan(at('launches').x);
    // colours as on a phone: pale pink inbox, baby blue inspiration
    const bg = (w: string) => page.$eval(`.hw-list [data-widget=${w}]`, e => getComputedStyle(e).backgroundColor);
    expect(new Set([await bg('inbox'), await bg('quote'), await bg('stock')]).size).toBe(3);
    // the week strip, today's tasks with a quick add, launches and campaigns
    expect(await page.locator('[data-widget=agenda] .hw-day').count()).toBe(7);
    expect(await page.$('[data-widget=tasks] input')).not.toBeNull();
    // a task added here is due today and shows straight away in the widget
    await page.fill('[data-widget=tasks] .capture input', 'Reply to the stockist');
    await page.press('[data-widget=tasks] .capture input', 'Enter');
    await page.waitForSelector('[data-widget=tasks] :text("Reply to the stockist")');
    const hwTask = (await env.DB.prepare("SELECT id, data FROM records WHERE collection='tasks' AND json_extract(data,'$.title')='Reply to the stockist'").first()) as any;
    { const n = new Date(); expect(JSON.parse(hwTask.data).due?.slice(0, 10)).toBe(`${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`); }
    await env.DB.prepare('UPDATE records SET archived = 1 WHERE id = ?').bind(hwTask.id).run();   // keep the later tests' counts as they were
    expect(await page.textContent('[data-widget=launches] h3')).toBe('Launches and campaigns');
    const hero = await page.locator('.hero-globe').boundingBox(), band = await page.locator('.home-band').boundingBox(), perf = await page.locator('.home-perf').boundingBox();
    expect(Math.abs(hero!.width - hero!.height)).toBeLessThan(2);                     // square
    expect(Math.abs(perf!.height - hero!.height)).toBeLessThan(2);                    // performance sits beside it, the same height
    expect(hero!.width / band!.width).toBeGreaterThan(0.25); expect(hero!.width / band!.width).toBeLessThan(0.4);
    expect(await page.$('.home-quote')).toBeNull();                                   // no quote at the top
    const figs = await page.textContent('.hero-globe .hg-figs');
    for (const l of ['Revenue today', 'Orders today']) expect(figs).toContain(l);
    expect(figs).not.toContain('This month');                                          // no duplicate of the performance card
    for (const m of ['yesterday', 'week', 'month']) expect(await page.textContent(`.hp-fig[data-metric=${m}] .hp-value`)).toMatch(/£[\d,.]+/);
    expect(['day', 'night']).toContain(await page.getAttribute('.hero-globe', 'data-mode'));
    await page.waitForSelector('.hg-live');
    // hover a marker: the country, its orders and revenue
    const gb = await page.$eval('.hero-globe ul.sr-only', u => u.textContent);
    expect(gb).toContain('United Kingdom'); expect(gb).toContain('United States');
    // with motion reduced the globe holds still, so the UK marker's place can be worked out the way the globe draws it
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload(); await page.waitForSelector('.hg-live');
    const box = (await page.locator('.globe-canvas').boundingBox())!;
    const RAD = Math.PI / 180, rot = -20 * RAD, tilt = -18 * RAD, la = 51.5 * RAD, lo = -0.1 * RAD;
    const R = Math.min(box.width, box.height) * 0.3, cx = box.x + box.width / 2, cy = box.y + box.height * 0.4;
    const d = lo - rot, x = Math.cos(la) * Math.sin(d), y = Math.sin(tilt) * Math.cos(la) * Math.cos(d) + Math.cos(tilt) * Math.sin(la);
    await page.mouse.move(cx + x * R, cy - y * R);
    await page.waitForSelector('.hg-tip');
    const tip = await page.textContent('.hg-tip');
    expect(tip).toContain('United Kingdom');
    expect(tip).toMatch(/\d+ orders? today · £[\d,.]+/);
    expect(tip).toMatch(/\d+ this week · £/);
    await page.screenshot({ path: `${shots}/home-globe-hover.png` });
    await page.mouse.move(0, 0);
    await page.emulateMedia({ reducedMotion: null });
    expect(await page.textContent('[data-widget=performance]')).toMatch(/the same days last month/);
    expect(await page.textContent('[data-widget=tasks] h3')).toBe('Today’s tasks');
    expect(await page.$('#home-glance')).toBeNull();
    expect(await page.$('.quick-row')).toBeNull();
    await page.screenshot({ path: `${shots}/home-globe.png`, fullPage: true });
    // and at night: plum dusk, in a second tab with the clock set to 10pm
    // a separate context for the fixed clocks: Playwright's clock belongs to the context, and must not leak into later tests
    const clockCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await page.context().storageState() });
    const night = await clockCtx.newPage();
    const ten = new Date(); ten.setHours(22, 0, 0, 0);
    await night.clock.setFixedTime(ten);
    await night.goto(base + '/'); await night.waitForSelector('.hero-globe[data-mode=night] .hg-value');
    await night.waitForTimeout(400);
    await night.screenshot({ path: `${shots}/home-globe-night.png` });
    await night.close();
    const day = await clockCtx.newPage();
    const noon = new Date(); noon.setHours(12, 0, 0, 0);
    await day.clock.setFixedTime(noon);
    await day.goto(base + '/'); await day.waitForSelector('.hero-globe[data-mode=day] .hg-value');
    await day.waitForTimeout(400);
    await day.screenshot({ path: `${shots}/home-globe-day.png` });
    await clockCtx.close();
    expect(errors).toEqual([]);
  });

  it('Home on a phone: a small globe beside today’s orders, revenue in one row, and widgets you can hide and reorder', async () => {
    const { quoteOfTheDay } = await import('../shared/quotes');
    const json = (path: string, method: string, body: any) => call(env, path, { method, cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const todayIso = new Date(); todayIso.setHours(23, 0, 0, 0);
    const task = await (await json('/records/tasks', 'POST', { title: 'Send samples to Lumi', status: 'not started', due: todayIso.toISOString() })).json() as any;
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await page.context().storageState() });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    const p = await ctx.newPage();
    const pageErrors: string[] = []; p.on('pageerror', e => pageErrors.push(e.message));
    try {
      await p.goto(base + '/'); await p.waitForSelector('.hero-globe.compact .hg-value');
      // the globe is small (120–150px) and sits beside today's orders
      const globe = (await p.locator('.hero-globe .hg-globe').boundingBox())!, info = (await p.locator('.hero-globe .hg-info').boundingBox())!;
      expect(globe.width).toBeGreaterThanOrEqual(120); expect(globe.width).toBeLessThanOrEqual(150);
      expect(info.x).toBeGreaterThanOrEqual(globe.x + globe.width);
      expect(Math.abs((info.y + info.height / 2) - (globe.y + globe.height / 2))).toBeLessThan(30);
      expect(await p.textContent('.hero-globe .hg-figs')).toMatch(/Revenue today.*Orders today/);
      // revenue in three columns on one row; the chart is on Sales
      const figs = await p.$$eval('.home-perf .hp-fig', f => f.map(x => { const r = x.getBoundingClientRect(); return [Math.round(r.y), x.querySelector('.hp-label')!.textContent]; }));
      expect(figs.map(f => f[1])).toEqual(['Yesterday', 'This week', 'This month']);
      expect(new Set(figs.map(f => f[0])).size).toBe(1);
      expect(await p.$('.home-perf .hp-chart')).toBeNull();
      expect(await p.getAttribute('.home-perf .hp-head a', 'href')).toBe('/commerce/sales');
      // the widgets, in their standard order, in place of the desktop's Today and Business at a glance
      await p.waitForSelector('.hw-card[data-widget=agenda] .hw-agenda');
      expect(await p.$$eval('.hw-list > [data-widget]', w => w.map(x => x.getAttribute('data-widget')))).toEqual(['inbox', 'agenda', 'stock', 'target', 'quote']);
      expect(await p.$('#home-today')).toBeNull(); expect(await p.$('.home-glance')).toBeNull();
      await p.waitForSelector('[data-widget=inbox] .hw-empty:has-text("Connect Gmail")');
      expect(await p.textContent('[data-widget=agenda]')).toContain('Send samples to Lumi');
      expect(await p.textContent('[data-widget=agenda] li:has-text("Send samples to Lumi") .hw-kind')).toBe('Task');
      // a week strip, Monday to Sunday, today highlighted (and marked busy), a line, then today
      const days = await p.$$eval('[data-widget=agenda] .hw-day', b => b.map(x => ({ n: x.querySelector('.hw-dnum')!.textContent, today: x.getAttribute('aria-current') === 'date', bg: getComputedStyle(x.querySelector('.hw-dnum')!).backgroundColor, busy: x.querySelector('i')!.classList.contains('on') })));
      expect(days).toHaveLength(7);
      const t0 = new Date(), mon = new Date(t0.getFullYear(), t0.getMonth(), t0.getDate() - ((t0.getDay() + 6) % 7));
      expect(days.map(x => x.n)).toEqual(Array.from({ length: 7 }, (_, i) => String(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i).getDate())));
      const ti = (t0.getDay() + 6) % 7;
      expect(days.filter(x => x.today)).toHaveLength(1); expect(days[ti].today).toBe(true); expect(days[ti].busy).toBe(true);
      expect(days[ti].bg).not.toBe(days[(ti + 1) % 7].bg);
      expect(await p.textContent('[data-widget=agenda] .hw-day-label')).toBe('Today');
      expect(await p.$eval('[data-widget=agenda] .hw-day-label', e => getComputedStyle(e).borderTopStyle)).toBe('solid');
      // another day shows that day; back to today
      await p.tap(`[data-widget=agenda] .hw-day >> nth=${(ti + 1) % 7}`);
      expect(await p.textContent('[data-widget=agenda] .hw-day-label')).not.toBe('Today');
      expect(await p.textContent('[data-widget=agenda]')).not.toContain('Send samples to Lumi');
      await p.tap(`[data-widget=agenda] .hw-day >> nth=${ti}`);
      await p.waitForSelector('[data-widget=agenda] li:has-text("Send samples to Lumi")');
      // Priority inbox in pale pink, Daily inspiration in baby blue (phone only)
      const bg = (w: string) => p.$eval(`.hw-list [data-widget=${w}]`, e => getComputedStyle(e).backgroundColor);
      const [pink, blue, plain] = [await bg('inbox'), await bg('quote'), await bg('stock')];
      const rgb = (c: string) => c.match(/[\d.]+/g)!.map(Number);
      expect(rgb(pink)[0]).toBeGreaterThan(rgb(pink)[2]); expect(rgb(blue)[2]).toBeGreaterThan(rgb(blue)[0]);
      expect(new Set([pink, blue, plain]).size).toBe(3);
      // Stock watch: the products that need reordering, from Shopify
      await p.waitForSelector('[data-widget=stock] .hw-stock');
      expect(await p.$$eval('[data-widget=stock] .hw-stock li', l => l.map(x => [x.querySelector('.hw-a-title')!.textContent, x.querySelector('.hw-pill')!.textContent]))).toEqual([['Whipped body butter', 'Out of stock']]);
      // Monthly target: set one, then progress against this month's real revenue
      await p.tap('[data-widget=target] button:has-text("Set a target")');
      await p.fill('[data-widget=target] input', '5000');
      await p.tap('[data-widget=target] button:has-text("Save")');
      await p.waitForSelector('[data-widget=target] .hw-bar');
      const month = (await (await call(env, '/overview', { cookie: adminCookie })).json() as any).sales.month.current.totalSales;
      expect(await p.textContent('[data-widget=target] .hw-target-of')).toBe('of £5,000');
      expect(Number(await p.getAttribute('[data-widget=target] .hw-bar', 'aria-valuenow'))).toBe(Math.round(Math.min(100, month / 50)));
      // the bar fills up to how far along you are, with a mark for an even pace today
      await expect.poll(() => p.$eval('[data-widget=target] .hw-bar', b => Math.round((b.querySelector('i') as HTMLElement).getBoundingClientRect().width / b.getBoundingClientRect().width * 100))).toBe(Math.max(3, Math.round(Math.min(100, month / 50))));
      const t1 = new Date(), dim = new Date(t1.getFullYear(), t1.getMonth() + 1, 0).getDate();
      expect(parseFloat(await p.$eval('[data-widget=target] .hw-pace', e => (e as HTMLElement).style.left))).toBeCloseTo(t1.getDate() / dim * 100, 1);
      expect(await p.textContent('[data-widget=target] .hw-target-sub')).toMatch(/to go · \d+ days? left\. (Ahead of|Behind) pace by £/);
      // Daily inspiration: today's quote, and another on request
      expect(await p.textContent('[data-widget=quote] blockquote')).toBe(`“${quoteOfTheDay().text}”`);
      await p.tap('[data-widget=quote] button:has-text("Another")');
      expect(await p.textContent('[data-widget=quote] blockquote')).toBe(`“${quoteOfTheDay(new Date(Date.now() + 86400000)).text}”`);
      await p.screenshot({ path: `${shots}/home-phone.png`, fullPage: true });
      // Customise: hide the quote, put the target first; kept with your profile, so it's the same after a reload
      await p.tap('.hw-area .hs-head button:has-text("Customise")');
      await p.tap('[data-widget-option=quote] .hw-switch');
      for (let i = 0; i < 3; i++) await p.tap('[data-widget-option=target] button[aria-label="Move Monthly target up"]');
      await p.screenshot({ path: `${shots}/home-phone-customise.png` });
      await p.tap('.hw-area .hs-head button:has-text("Done")');
      const order = ['target', 'inbox', 'agenda', 'stock'];
      expect(await p.$$eval('.hw-list > [data-widget]', w => w.map(x => x.getAttribute('data-widget')))).toEqual(order);
      await expect.poll(async () => ((await (await call(env, '/me', { cookie: adminCookie })).json() as any).user?.settings?.home)).toEqual({ order: ['target', 'inbox', 'agenda', 'stock', 'quote', 'tasks', 'launches'], hidden: ['tasks', 'launches', 'quote'] });
      await p.reload(); await p.waitForSelector('.hw-list > [data-widget]');
      expect(await p.$$eval('.hw-list > [data-widget]', w => w.map(x => x.getAttribute('data-widget')))).toEqual(order);
      expect(pageErrors).toEqual([]);
    } finally {
      await ctx.close();
      await json('/home/target', 'PUT', { amount: null });
      await json('/me', 'PATCH', { settings: { home: null } });
      await json(`/records/tasks/${task.id}`, 'DELETE', {});
    }
  }, 60000);

  it('Campaign results: store revenue for the dates, tracked revenue apart from it, and Meta Ads linked from the card', async () => {
    const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
    state.orders.push({ id: 'gid://shopify/Order/2005', name: '#2005', createdAt: ago(30), total: 45, customer: 'Eve', lines: [{ title: 'Glow body oil', qty: 1, price: 45, productId: P(2) }],
      visit: { utmParameters: { source: 'instagram', medium: 'paid', campaign: 'summer-glow' }, landingPage: '/?fbclid=abc' } });
    // Meta's Graph API, for this test only
    const inner = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input.url ?? input.href);
      if (u.hostname !== 'graph.facebook.com') return inner(input, init);
      const ok = (d: any) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.pathname.endsWith('/campaigns')) return ok({ data: [{ id: '555', name: 'Summer Glow – Reels', effective_status: 'ACTIVE', start_time: new Date().toISOString() }, { id: '556', name: 'Evergreen', effective_status: 'PAUSED' }] });
      if (u.pathname.endsWith('/insights')) return ok({ data: [{ campaign_id: '555', spend: '30', impressions: '9000', clicks: '210', actions: [{ action_type: 'omni_purchase', value: '2' }], action_values: [{ action_type: 'omni_purchase', value: '90' }] }] });
      return ok({});
    }) as any;
    try {
      const camp = await (await call(env, '/records/campaigns', { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Summer Glow', start: day(-2), end: day(3), status: 'active' }) })).json() as any;
      await visit(`/marketing/campaigns/${camp.id}/results`, '.res-kpis');
      await page.waitForSelector('.res-kpi[data-metric=store]:has-text("£")');
      const inDates = state.orders.filter(o => Date.now() - +new Date(o.createdAt) < 2 * 86400000);   // every order in the dates, tracked or not
      expect(await page.textContent('.res-kpi[data-metric=store]')).toContain(`£${inDates.reduce((a, o) => a + o.total, 0).toFixed(2)}`);
      expect(await page.textContent('.res-kpi[data-metric=store]')).toContain(`${inDates.length} orders`);     // every order in the dates
      expect(await page.textContent('.res-kpi[data-metric=revenue]')).toContain('£45.00');    // only the one from a summer-glow link
      expect(await page.textContent('.res-kpi[data-metric=revenue]')).toContain('Tracked links');
      expect(await page.textContent('.res-intro')).toContain('utm_campaign=summer-glow');
      expect(await page.$$eval('.res-source .small', l => l.map(x => x.textContent))).toEqual(expect.arrayContaining(['Paid advertising', 'Email & SMS', 'Organic social']));
      expect(await page.textContent('.res-ch[data-channel=paid]')).toContain('Connect Meta Ads');
      // connect Meta Ads and link an ad campaign
      await call(env, '/admin/integrations/meta/keys', { method: 'PUT', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: { META_AD_ACCOUNT_ID: '321', META_ADS_TOKEN: 'EAAscreen' } }) });
      await visit(`/marketing/campaigns/${camp.id}/results`, '.res-ch[data-channel=paid] button:has-text("Link ad campaigns")');
      await page.click('.res-ch[data-channel=paid] button:has-text("Link ad campaigns")');
      await page.check('.meta-item:has-text("Summer Glow – Reels") input');
      await page.click('.meta-modal button:has-text("Save")');
      await page.waitForSelector('.res-ch[data-channel=paid] .meta-figs');
      expect(await page.textContent('.meta-figs [data-metric="ad spend"]')).toContain('£30.00');
      expect(await page.textContent('.meta-figs [data-metric=impressions]')).toContain('9,000');
      expect(await page.textContent('.meta-figs [data-metric="ad revenue"]')).toContain('3× ROAS');
      // Meta spend joins the campaign spend; Meta's revenue is not added to the tracked revenue
      expect(await page.textContent('.res-kpi[data-metric=spend]')).toContain('Meta Ads');
      expect(await page.textContent('.res-kpi[data-metric=revenue]')).toContain('£45.00');
      await page.screenshot({ path: `${shots}/campaign-results-connected.png`, fullPage: true });
      expect(errors).toEqual([]);
    } finally {
      globalThis.fetch = inner;
      state.orders.pop();
      await call(env, '/admin/integrations/meta/keys', { method: 'DELETE', cookie: adminCookie });
    }
  });
});

describe('Planner: one calendar for meetings, tasks, milestones and content', () => {
  const shots = '/tmp/claude-0/s/796917351034/scratchpad';
  const at = (dayOffset: number, h: number, m = 0) => { const d = new Date(); d.setDate(d.getDate() + dayOffset); d.setHours(h, m, 0, 0); return d.toISOString(); };
  const dk = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  // in 40 minutes, but still today when the tests run late in the evening
  const soon = new Date(Math.min(Date.now() + 40 * 60000, new Date().setHours(23, 58, 0, 0))); soon.setSeconds(0, 0);
  // the week view runs Monday to Sunday, so the dated items stay inside this week whatever day the suite runs on
  const wk = (7 - new Date().getDay()) % 7, d1 = Math.min(1, wk), d2 = Math.min(2, wk), d3 = Math.min(3, wk);
  const state: { events: MockEvent[] } = { events: [] };
  let g: ReturnType<typeof mockGoogleCalendar>;
  const post = async (path: string, body: any) => ((await (await call(env, path, { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as any);
  const rec: Record<string, any> = {};
  beforeAll(async () => {
    await call(env, '/admin/integrations/google/keys', { method: 'PUT', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: { GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'g-secret-1111' } }) });
    await env.DB.prepare("INSERT OR REPLACE INTO oauth_tokens (user_id, provider, refresh_token, access_token, expires_at, scope) VALUES (?, 'google', 'r1', 'ya29.ok', ?, 'openid email https://www.googleapis.com/auth/calendar.events')")
      .bind(adminId, Math.floor(Date.now() / 1000) + 7200).run();
    state.events = [
      { id: 'call1', summary: 'Packaging call with Ana', status: 'confirmed', start: { dateTime: soon.toISOString() }, end: { dateTime: new Date(+soon + 30 * 60000).toISOString() },
        organizer: { email: 'ana@printer.test', displayName: 'Ana Silva' }, hangoutLink: 'https://meet.google.com/abc-defg-hij', location: 'Studio 2, Hackney', description: 'Agenda:<br>1. Foil proofs<br>2. Lead times https://printer.test/specs',
        attendees: [{ email: 'ana@printer.test', displayName: 'Ana Silva', organizer: true, responseStatus: 'accepted' }, { email: 'me@asani.test', self: true, responseStatus: 'needsAction' }, { email: 'sam@studio.test', responseStatus: 'tentative' }],
        attachments: [{ fileUrl: 'https://drive.google.com/file/d/1/view', title: 'Proofs.pdf' }], reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] } },
      { id: 'mine1', summary: 'Weekly planning', status: 'confirmed', start: { dateTime: d1 ? at(1, 10) : at(0, 23, 30) }, end: { dateTime: d1 ? at(1, 11) : at(0, 23, 50) }, organizer: { email: 'me@asani.test', self: true } },
      { id: 'allday1', summary: 'Trade show', status: 'confirmed', start: { date: dk(d2) }, end: { date: dk(d2 + 1) }, organizer: { email: 'me@asani.test', self: true } },
    ];
    g = mockGoogleCalendar(state);
    rec.project = await post('/records/projects', { name: 'Spring relaunch', status: 'active', start: dk(-10), deadline: dk(40), category: 'launch', description: 'New packaging, new site, launch campaign.',
      milestones: [{ title: 'Packaging signed off', date: dk(d3) }, { title: 'Photography', date: dk(12), done: false }, { title: 'Brief written', date: dk(-5), done: true }] });
    rec.unscheduled = await post('/records/tasks', { title: 'Choose ribbon colour', status: 'not started', priority: 'high', category: 'product', project: rec.project.id });
    rec.today = await post('/records/tasks', { title: 'Approve label copy', status: 'in progress', due: at(0, 17), category: 'product', project: rec.project.id, subtasks: [{ text: 'Ingredients list' }, { text: 'Barcode', done: true }] });
    rec.late = await post('/records/tasks', { title: 'Send supplier invoice', status: 'not started', due: at(-2, 12), priority: 'urgent', category: 'admin' });
    rec.weekly = await post('/records/tasks', { title: 'Stock check', status: 'not started', due: at(1, 9), recurrence: 'weekly', category: 'admin', description: 'Count the shelf, then the warehouse.' });
  });
  afterAll(async () => {
    g?.restore();
    await call(env, '/admin/integrations/google/keys', { method: 'DELETE', cookie: adminCookie });
    await env.DB.prepare("DELETE FROM oauth_tokens WHERE user_id = ?").bind(adminId).run();
  });

  const panel = '.drawer .evp';
  it('Calendar: meetings beside tasks, milestones and content, with today in the rail', async () => {
    await visit('/planner/calendar', '.pl-hub');
    await page.click('.pl-toolbar .seg button:has-text("Week")');
    await page.waitForSelector('.tg .block[data-id="google:mine1"]');
    // Google events, tasks, a project milestone and a social post, all in one week
    for (const id of ['google:mine1', 'google:call1', `tasks:${rec.today.id}`, `tasks:${rec.weekly.id}`]) expect(await page.locator(`.tg [data-id="${id}"]`).count(), id).toBe(1);
    expect(await page.locator('.tg .allday .ev[data-id="google:allday1"]').count()).toBe(1);
    expect(await page.textContent(`.tg .allday .ev.milestone[data-id="projects:${rec.project.id}~${rec.project.milestones[0].id}"]`)).toContain('Packaging signed off');
    // today, inside the calendar: the next meeting with Join, what's due (late first) and quick add
    // one list in time order on a computer too: late first, the next meeting in its place, then later tasks
    expect(await page.textContent('.pl-today li.is-next')).toContain('Packaging call with Ana');
    expect(await page.getAttribute('.pl-today li.is-next a.join', 'href')).toBe('https://meet.google.com/abc-defg-hij');
    expect(await page.$('.pl-today .next-meet')).toBeNull();
    { const t = (await page.locator('.pl-today li.is-next .t-title').boundingBox())!, card = (await page.locator('.pl-today li.is-next').boundingBox())!;
      expect(t.width).toBeGreaterThan(card.width * 0.55); }                              // the meeting's name has room, not squeezed by Join
    const desk = await page.$$eval('.pl-today .today-list li', l => l.map(x => ({ t: x.querySelector('.t-title')?.textContent, at: x.getAttribute('data-at'), task: x.classList.contains('task') })));
    expect(desk.filter(r => r.task).map(r => r.t)).toEqual(['Send supplier invoice', 'Approve label copy']);
    expect(desk[0].t).toBe('Send supplier invoice');
    const dt = desk.filter(r => r.at).map(r => +new Date(r.at!)); expect(dt).toEqual([...dt].sort((a, b) => a - b));
    // a task typed into Today is due today, not left without a date
    // the hint says the day it will be saved for: today here, unless a date is typed
    await page.fill('.pl-today .capture input', 'Call the printer tomorrow');
    const tmr = new Date(); tmr.setDate(tmr.getDate() + 1);
    expect(await page.textContent('.pl-today .capture .hint')).toBe(tmr.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(tmr.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }));
    await page.fill('.pl-today .capture input', 'Call the printer');
    expect(await page.textContent('.pl-today .capture .hint')).toBe('today');
    await page.press('.pl-today .capture input', 'Enter');
    await page.waitForSelector('.toast:has-text("Added for today")');
    await page.waitForSelector('.pl-today .today-list li.task:has-text("Call the printer")');
    const typed = (await env.DB.prepare("SELECT data FROM records WHERE collection='tasks' AND json_extract(data,'$.title')='Call the printer'").first()) as any;
    const now = new Date(), todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    expect(JSON.parse(typed.data).due?.slice(0, 10)).toBe(todayKey);
    expect(await page.$$eval('.pl-drag-list li', l => l.map(x => x.textContent?.trim()))).not.toContain('Call the printer');
    // the task with no date waits in "To schedule"
    expect(await page.$$eval('.pl-drag-list li', l => l.map(x => x.textContent?.trim()))).toEqual(['Choose ribbon colour']);
    await page.screenshot({ path: `${shots}/planner-week.png` });
    // phone width: one list in time order, the next meeting keeps its blue card and Join in its place, late tasks at the top
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 390, height: 844 });
    try {
      await visit('/planner/calendar', '.pl-today.cards li.is-next');
      const next = page.locator('.pl-today .today-list li.is-next');
      expect(await next.textContent()).toContain('Packaging call with Ana');
      expect(await next.locator('.next-when').textContent()).toMatch(/^In /);
      expect(await next.locator('a.join').getAttribute('href')).toBe('https://meet.google.com/abc-defg-hij');
      expect(await page.$('.pl-today .next-meet')).toBeNull();                         // not pinned above the list
      const rows = await page.$$eval('.pl-today .today-list li', l => l.map(x => ({ t: x.querySelector('.t-title')?.textContent, at: x.getAttribute('data-at') })));
      expect(rows[0].t).toBe('Send supplier invoice');                                  // late, so first
      const timed = rows.filter(r => r.at).map(r => +new Date(r.at!));
      expect(timed.length).toBeGreaterThan(1);
      expect(timed).toEqual([...timed].sort((a, b) => a - b));                          // by the clock
      expect(rows.findIndex(r => r.at)).toBe(rows.length - timed.length);              // untimed before timed
      await page.screenshot({ path: `${shots}/planner-phone-today.png`, fullPage: true });
    } finally { await page.setViewportSize(size); }
    expect(errors).toEqual([]);
  });

  it('the calendar’s categories can be edited from the calendar: rename, recolour, add, remove an unused one', async () => {
    const original = ((await (await call(env, '/me', { cookie: adminCookie })).json()) as any).categories;
    try {
      await visit('/planner/calendar', '.pl-hub');
      await page.click('button[aria-label="Edit categories"]');
      const dlg = '[role=dialog][aria-label="Edit categories"]';
      await page.waitForSelector(dlg);
      // the app's own ones are locked against removal (they can still be renamed)
      await page.waitForSelector(`${dlg} [data-cat=meeting] .cat-lock`);
      expect(await page.$(`${dlg} [data-cat=meeting] button[aria-label^="Remove"]`)).toBeNull();
      await page.fill(`${dlg} [data-cat=admin] input[aria-label="Category name"]`, 'Admin and ops');
      await page.$eval(`${dlg} [data-cat=admin] input[type=color]`, (e: any) => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; set.call(e, '#336699'); e.dispatchEvent(new Event('input', { bubbles: true })); });
      await page.click(`${dlg} button:has-text("Add a category")`);
      await page.fill(`${dlg} [data-cat=""] input[aria-label="Category name"]`, 'Wholesale');
      await page.screenshot({ path: `${shots}/planner-categories.png` });
      await page.click(`${dlg} button:has-text("Save")`);
      await page.waitForSelector(dlg, { state: 'detached' });
      // the sidebar shows the new names and colour straight away
      await page.waitForSelector('.cat-chips .cat-chip:has-text("Admin and ops")');
      expect(await page.$eval('.cat-chips .cat-chip:has-text("Admin and ops") .swatch', e => getComputedStyle(e).backgroundColor)).toBe('rgb(51, 102, 153)');
      await page.waitForSelector('.cat-chips .cat-chip:has-text("Wholesale")');
      // and the new one can go again, as nothing uses it
      await page.click('button[aria-label="Edit categories"]');
      await page.click(`${dlg} button[aria-label="Remove Wholesale"]`);
      await page.click(`${dlg} button:has-text("Save")`);
      await page.waitForSelector(dlg, { state: 'detached' });
      expect(await page.$('.cat-chips .cat-chip:has-text("Wholesale")')).toBeNull();
      // a name can't be left empty
      await page.click('button[aria-label="Edit categories"]');
      await page.fill(`${dlg} [data-cat=admin] input[aria-label="Category name"]`, '');
      await page.click(`${dlg} button:has-text("Save")`);
      expect(await page.$eval(`${dlg} [data-cat=admin] input[aria-label="Category name"]`, (e: any) => e.validity.valueMissing)).toBe(true);
      await page.keyboard.press('Escape');
      await page.waitForSelector(dlg, { state: 'detached' });
      expect(errors).toEqual([]);
    } finally {
      await env.DB.prepare("UPDATE app_settings SET value = ? WHERE key = 'categories'").bind(JSON.stringify(original)).run();
      await page.reload(); await page.waitForSelector('.pl-hub');
    }
  });
  it('an event opens in Aṣani HQ: time, Join, guests and replies, place, description, attachments, reminders, notes', async () => {
    await page.click('.tg .block[data-id="google:call1"]');
    await page.waitForSelector(panel);
    expect(await page.textContent('.drawer header')).toContain('Packaging call with Ana');
    expect(await page.getAttribute(`${panel} .evp-join a.join`, 'href')).toBe('https://meet.google.com/abc-defg-hij');
    expect(await page.textContent(`${panel} .evp-join`)).toContain('Join Google Meet');
    expect(await page.textContent(panel)).toContain('3 guests');
    expect(await page.textContent(panel)).toContain('1 yes · 1 maybe · 1 awaiting');
    expect(await page.$$eval(`${panel} .guests li .g-name > span:first-child`, l => l.map(x => x.textContent))).toEqual(['Ana Silva', 'me@asani.test (you)', 'sam@studio.test']);
    expect(await page.textContent(panel)).toContain('Studio 2, Hackney');
    expect(await page.textContent(`${panel} .evp-desc`)).toBe('Agenda:\n1. Foil proofs\n2. Lead times https://printer.test/specs');
    expect(await page.getAttribute(`${panel} .evp-desc a`, 'href')).toBe('https://printer.test/specs');
    expect(await page.textContent(`${panel} a.attach`)).toContain('Proofs.pdf');
    expect(await page.textContent(panel)).toContain('Notification 10 minutes before');
    // not ours to change: no Edit or Delete, but we can reply and keep notes
    expect(await page.locator('.drawer footer button:has-text("Edit")').count()).toBe(0);
    await page.click(`${panel} .rsvp button:has-text("Yes")`);
    await page.waitForSelector(`${panel} .rsvp button.on:has-text("Yes")`);
    expect(state.events.find(e => e.id === 'call1')!.attendees.find((a: any) => a.self).responseStatus).toBe('accepted');
    await page.fill(`${panel} .evp-notes textarea`, 'Ask about matte foil');
    await page.click(`${panel} .evp-notes button:has-text("Save notes")`);
    await page.waitForSelector(`${panel} .evp-notes button:has-text("Save notes")`, { state: 'detached' });
    expect(state.events.find(e => e.id === 'call1')!.extendedProperties.private.asaniNotes).toBe('Ask about matte foil');
    await page.screenshot({ path: `${shots}/planner-event.png` });
    await page.keyboard.press('Escape');
    expect(errors).toEqual([]);
  });

  it('an event’s category can be changed from its panel and its editor; the calendar colours it to match', async () => {
    const cats = ((await (await call(env, '/me', { cookie: adminCookie })).json()) as any).categories;
    const colourOf = (id: string) => cats.find((c: any) => c.id === id).colour.toUpperCase();
    const evc = (id: string) => page.$eval(`.tg .block[data-id="google:${id}"]`, e => (e as HTMLElement).style.getPropertyValue('--evc').toUpperCase());
    expect(await evc('call1')).toBe('#86B8C4');                                       // a meeting, in Aṣani blue
    // a guest can file the organiser's event for themselves
    await page.click('.tg .block[data-id="google:call1"]');
    await page.waitForSelector(panel);
    expect(await page.inputValue(`${panel} .evp-cat select`)).toBe('meeting');
    await page.selectOption(`${panel} .evp-cat select`, 'content');
    await expect.poll(() => state.events.find(e => e.id === 'call1')!.extendedProperties?.private?.asaniCategory).toBe('content');
    expect(state.events.find(e => e.id === 'call1')!.extendedProperties.private.asaniNotes).toBe('Ask about matte foil');   // notes kept
    await expect.poll(() => evc('call1')).toBe(colourOf('content'));
    await page.screenshot({ path: `${shots}/planner-event-category.png` });
    await page.keyboard.press('Escape');
    // hiding Social content in Show hides it, as for any item in that category
    await page.click('.cat-chips .cat-chip:has-text("Social content")');
    await page.waitForSelector('.tg .block[data-id="google:call1"]', { state: 'detached' });
    await page.click('.cat-chips .cat-chip:has-text("Social content")');
    await page.waitForSelector('.tg .block[data-id="google:call1"]');
    // back to Meetings
    await page.click('.tg .block[data-id="google:call1"]');
    await page.selectOption(`${panel} .evp-cat select`, 'meeting');
    await expect.poll(() => state.events.find(e => e.id === 'call1')!.extendedProperties.private.asaniCategory).toBe('');
    await expect.poll(() => evc('call1')).toBe('#86B8C4');
    await page.keyboard.press('Escape');
    // our own event, from the Edit form
    await page.click('.tg .block[data-id="google:mine1"]');
    await page.click('.drawer footer button:has-text("Edit")');
    await page.selectOption('.evx select[aria-label="Category"]', 'campaign');
    const before = g.calls.length;
    await page.click('.drawer footer button:has-text("Save")');
    await expect.poll(() => state.events.find(e => e.id === 'mine1')!.extendedProperties?.private?.asaniCategory).toBe('campaign');
    expect(g.calls.slice(before).find(c => c.method === 'PATCH')!.body).toEqual({ extendedProperties: { private: { asaniCategory: 'campaign' } } });   // only the category changed
    await expect.poll(() => evc('mine1')).toBe(colourOf('campaign'));
    await page.keyboard.press('Escape');
    expect(errors).toEqual([]);
  });

  it('creating and editing an event writes to Google; deleting removes it', async () => {
    // a click anywhere else closes the menu
    await page.click('.pl-new > .btn');
    await page.waitForSelector('.pl-menu');
    await page.click('h1');
    await page.waitForSelector('.pl-menu', { state: 'detached' });
    await page.click('.pl-new > .btn');
    await page.click('.pl-menu button:has-text("Event")');
    await page.waitForSelector('.drawer .evx');
    await page.fill('.evx-title', 'Shoot planning');
    await page.fill('input[aria-label="Start date"]', dk(1));
    await page.fill('input[aria-label="Start time"]', '14:00');
    expect(await page.inputValue('input[aria-label="End time"]')).toBe('15:00');   // keeps an hour
    await page.check('text=Add a Google Meet video call');
    await page.fill('input[aria-label="Add guests"]', 'sam@studio.test');
    await page.keyboard.press('Enter');
    await page.fill('input[aria-label="Location"]', 'The studio');
    await page.screenshot({ path: `${shots}/planner-editor.png` });
    await page.click('.drawer footer button:has-text("Add event")');
    await page.waitForSelector('.drawer', { state: 'detached' });
    const made = state.events.find(e => e.summary === 'Shoot planning')!;
    expect(made).toMatchObject({ location: 'The studio', hangoutLink: 'https://meet.google.com/abc-defg-hij', attendees: [{ email: 'sam@studio.test' }] });
    expect(new Date(made.start.dateTime).getHours()).toBe(14);
    await page.waitForSelector(`.tg .block[data-id="google:${made.id}"]`);
    // edit: open, Edit, rename
    await page.click(`.tg .block[data-id="google:${made.id}"]`);
    await page.click('.drawer footer button:has-text("Edit")');
    await page.fill('.evx-title', 'Shoot planning (final)');
    await page.click('.drawer footer button:has-text("Save")');
    await page.waitForSelector(`${panel}`);
    expect(state.events.find(e => e.id === made.id)!.summary).toBe('Shoot planning (final)');
    expect(g.calls.filter(c => c.method === 'PATCH').at(-1)!.body).toEqual({ summary: 'Shoot planning (final)' });   // only what changed
    page.once('dialog', d => d.accept());
    await page.click('.drawer footer button:has-text("Delete")');
    await page.waitForSelector('.drawer', { state: 'detached' });
    expect(state.events.some(e => e.id === made.id)).toBe(false);
    await page.waitForSelector(`.tg .block[data-id="google:${made.id}"]`, { state: 'detached' });
    expect(errors).toEqual([]);
  });

  it('drag and drop: meetings and tasks move and save; a task from the rail gets a time', async () => {
    // move "Weekly planning" (tomorrow 10:00) to 15:30 the same day, or 13:30 when the "Launch teaser" post
    // (tomorrow, at the hour the tests run) is sitting on 15:00
    const to = Math.abs(new Date().getHours() - 15) <= 1 ? 13 : 15;
    const block = page.locator('.tg .block[data-id="google:mine1"]');
    const col = page.locator('.tg .colm').nth(await page.$$eval('.tg .h', (hs, d) => hs.findIndex(h => h.textContent!.endsWith(' ' + d)) - 1, String(new Date(Date.now() + 86400000).getDate())));
    const slot = col.locator('.slot').nth(to);
    // the grid opens scrolled to the current hour; late in the day the 10:00 meeting would sit under the sticky header
    await block.evaluate(b => b.scrollIntoView({ block: 'center' }));
    await block.dragTo(slot, { sourcePosition: { x: 20, y: 5 }, targetPosition: { x: 20, y: 30 } });
    await expect.poll(() => new Date(state.events.find(e => e.id === 'mine1')!.start.dateTime).getHours()).toBe(to);
    expect(new Date(state.events.find(e => e.id === 'mine1')!.start.dateTime).getMinutes()).toBe(30);
    expect(+new Date(state.events.find(e => e.id === 'mine1')!.end.dateTime) - +new Date(state.events.find(e => e.id === 'mine1')!.start.dateTime)).toBe(3600000);  // still an hour
    // the unscheduled task, dropped on today at a free hour: 11:00, or 06:00 when the "soon" packaging call sits there
    const callHour = new Date(state.events.find(e => e.id === 'call1')!.start.dateTime).getHours();
    const free = Math.abs(callHour - 11) <= 1 ? 6 : 11;
    const today = page.locator('.tg .colm').nth(await page.$$eval('.tg .h', (hs, d) => hs.findIndex(h => h.textContent!.endsWith(' ' + d)) - 1, String(new Date().getDate())));
    // (scrolled to the middle first: at some hours the slot sits under the sticky day headers)
    await today.locator('.slot').nth(free).evaluate(el => el.scrollIntoView({ block: 'center' }));
    await page.locator('.pl-drag-list li').first().dragTo(today.locator('.slot').nth(free), { targetPosition: { x: 20, y: 2 } });
    await page.waitForSelector(`.tg .block[data-id="tasks:${rec.unscheduled.id}"]`);
    const t = ((await (await call(env, `/records/tasks/${rec.unscheduled.id}`, { cookie: adminCookie })).json()) as any);
    expect(new Date(t.due).getHours()).toBe(free);
    expect(await page.locator('.pl-drag-list li').count()).toBe(0);
    // month view: a milestone dragged to another day moves on its project
    await page.click('.pl-toolbar .seg button:has-text("Month")');
    const ms = rec.project.milestones[0];
    await page.waitForSelector(`.cal .ev[data-id="projects:${rec.project.id}~${ms.id}"]`);
    await page.locator(`.cal .ev[data-id="projects:${rec.project.id}~${ms.id}"]`).dragTo(page.locator(`.cal .day[data-day="${dk(d3 - 1)}"]`));
    await expect.poll(async () => ((await (await call(env, `/records/projects/${rec.project.id}`, { cookie: adminCookie })).json()) as any).milestones[0].date).toBe(dk(d3 - 1));
    expect(errors).toEqual([]);
  });

  it('views, search, layers and keyboard: Day, Month and Agenda, with Join on meetings', async () => {
    await page.keyboard.press('d');
    await page.waitForSelector('.pl-toolbar .seg button.on:has-text("Day")');
    await page.keyboard.press('t');
    await page.waitForSelector('.tg .block[data-id="google:call1"]');
    await page.screenshot({ path: `${shots}/planner-day.png` });
    await page.keyboard.press('a');
    await page.waitForSelector('.agenda .ag-item');
    expect(await page.getAttribute('.ag-item:has-text("Packaging call with Ana") a.join', 'href')).toBe('https://meet.google.com/abc-defg-hij');
    await page.screenshot({ path: `${shots}/planner-agenda.png` });
    // search
    await page.keyboard.press('/');
    await page.keyboard.type('hackney');
    await expect.poll(() => page.locator('.agenda .ag-item').count()).toBe(1);
    expect(await page.textContent('.pl-searchnote')).toContain('1 match');
    await page.fill('input[aria-label="Search the calendar"]', 'zzz');
    await page.waitForSelector('.pl-empty:has-text("Nothing matches your search")');
    await page.fill('input[aria-label="Search the calendar"]', '');
    // turning off Meetings hides Google events
    await page.click('.layer[data-layer="meetings"]');
    await expect.poll(() => page.locator('.ag-item:has-text("Packaging call")').count()).toBe(0);
    await page.click('.layer[data-layer="meetings"]');
    await page.waitForSelector('.ag-item:has-text("Packaging call")');
    await page.keyboard.press('m');
    await page.waitForSelector('.cal .day');
    await page.screenshot({ path: `${shots}/planner-month.png` });
    await page.keyboard.press('w');
    expect(errors).toEqual([]);
  });

  it('Tasks: a compact list by due date, subtasks, repeats, filters, a board, and drag to a day', async () => {
    await visit('/planner/tasks', '.tk-groups');
    expect(await page.$$eval('.tk-group h4', h => h.map(x => x.firstChild!.textContent))).toEqual(['Overdue', 'Today', 'Tomorrow']);
    expect(await page.textContent(`.tk[data-id="${rec.late.id}"] .tk-due`)).toMatch(/\d+ \w{3}/);
    expect(await page.locator(`.tk[data-id="${rec.late.id}"] .pri.urgent`).count()).toBe(1);
    expect(await page.textContent(`.tk[data-id="${rec.weekly.id}"] .tk-rep`)).toContain('week');
    expect(await page.textContent(`.pl-stat:has-text("Overdue") .pl-stat-v`)).toBe('1');
    // no Mine / Everyone switch; Overdue and Done this week in different colours, and no gradients on these cards
    expect(await page.$('.tk-filters .seg button:has-text("Mine")')).toBeNull();
    expect(await page.textContent('.tk-filters')).not.toContain('Everyone');
    const colourOf = (l: string) => page.$eval(`.pl-stat:has-text("${l}") .pl-stat-v`, e => getComputedStyle(e).color);
    expect(await colourOf('Overdue')).not.toBe(await colourOf('Done this week'));
    expect(await page.$$eval('.pl-summary .pl-stat', s => s.map(x => getComputedStyle(x).backgroundImage))).toEqual(['none', 'none', 'none', 'none']);
    // subtasks open in place and tick off
    await page.click(`.tk[data-id="${rec.today.id}"] .tk-subs`);
    await page.click(`.tk[data-id="${rec.today.id}"] .tk-subpanel input[aria-label="Done: Ingredients list"]`);
    await expect.poll(async () => ((await (await call(env, `/records/tasks/${rec.today.id}`, { cookie: adminCookie })).json()) as any).subtasks.every((x: any) => x.done)).toBe(true);
    await page.screenshot({ path: `${shots}/planner-tasks.png`, fullPage: true });
    // ticking off the repeating task brings the next one
    await page.click(`.tk[data-id="${rec.weekly.id}"] .tk-check`);
    await page.waitForSelector('.toast:has-text("The next one is due")');
    await expect.poll(() => page.locator('.tk:has-text("Stock check")').count()).toBe(1);   // the done one leaves the open list
    // drag the overdue task onto the day after tomorrow in the week strip
    await page.locator(`.tk[data-id="${rec.late.id}"]`).dragTo(page.locator(`.ws-day[data-day="${dk(2)}"]`));
    await page.waitForSelector('.toast:has-text("Scheduled for")');
    expect(((await (await call(env, `/records/tasks/${rec.late.id}`, { cookie: adminCookie })).json()) as any).due.slice(0, 10) <= dk(3)).toBe(true);
    // filters and search, with a calm empty state
    await page.fill('input[aria-label="Search tasks"]', 'nothing like this');
    await page.waitForSelector('.pl-empty:has-text("No tasks match")');
    await page.click('.tk-filters button:has-text("Clear")');
    await page.selectOption('select[aria-label="Priority"]', 'urgent');
    await expect.poll(() => page.locator('.tk').count()).toBe(1);
    await page.click('.tk-filters button:has-text("Clear")');
    // the board: four slim columns, drag a card to change its status
    await page.click('.tk-filters .seg button:has-text("Board")');
    await page.waitForSelector('.tk-board');
    expect(await page.$$eval('.tk-col h4 .badge', b => b.map(x => x.textContent))).toEqual(['Not started', 'In progress', 'Awaiting approval', 'Completed']);
    expect(await page.locator('.tk-col[data-status="awaiting approval"] .tk-col-empty').count()).toBe(1);
    const emptyCol = (await page.locator('.tk-col[data-status="awaiting approval"]').boundingBox())!;
    expect(emptyCol.height).toBeLessThan(120);                     // no tall empty columns
    await page.locator(`.tk-card[data-id="${rec.today.id}"]`).dragTo(page.locator('.tk-col[data-status="awaiting approval"]'));
    await page.waitForSelector(`.tk-col[data-status="awaiting approval"] .tk-card[data-id="${rec.today.id}"]`);
    // (the card moves at once; the save follows a moment later)
    await expect.poll(async () => ((await (await call(env, `/records/tasks/${rec.today.id}`, { cookie: adminCookie })).json()) as any).status).toBe('awaiting approval');
    await page.screenshot({ path: `${shots}/planner-board.png` });
    await page.click('.tk-filters .seg button:has-text("List")');
    expect(errors).toEqual([]);
  });

  it('Projects: progress at a glance, and an overview with tasks, milestones and what’s coming', async () => {
    await visit('/planner/projects', '.pj-card');
    const card = page.locator(`.pj-card[data-id="${rec.project.id}"]`);
    expect(await card.textContent()).toContain('Spring relaunch');
    expect(await card.locator('.ring').getAttribute('aria-label')).toMatch(/^\d+% done$/);
    expect(await card.textContent()).toMatch(/\d\/\d tasks/);
    await page.screenshot({ path: `${shots}/planner-projects.png` });
    await card.click();
    await page.waitForURL(new RegExp(`/planner/projects/${rec.project.id}$`));
    await page.waitForSelector('.pj-hero');
    expect(await page.textContent('.pj-name')).toBe('Spring relaunch');
    expect(await page.locator('#menu-planner a.on:has-text("Projects")').count()).toBe(1);
    expect(await page.$$eval('.pj-body .tk .tk-title', t => t.map(x => x.textContent))).toEqual(expect.arrayContaining(['Approve label copy', 'Choose ribbon colour']));
    expect(await page.locator('.pj-timeline .pj-ms').count()).toBe(3);
    // add a milestone; it saves to the project and shows on the calendar
    await page.fill('input[aria-label="Add a milestone"]', 'Website live');
    await page.fill('input[aria-label="New milestone date"]', dk(6));
    await page.click('.milestones button:has-text("Add")');
    await expect.poll(async () => ((await (await call(env, `/records/projects/${rec.project.id}`, { cookie: adminCookie })).json()) as any).milestones.map((m: any) => m.title)).toContain('Website live');
    // a task added here belongs to the project
    await page.fill('.pj-body .capture input', 'Book the printer');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.pj-body .tk:has-text("Book the printer")');
    await page.screenshot({ path: `${shots}/planner-project.png`, fullPage: true });
    expect(errors).toEqual([]);
  });

  it('an old Today link opens the calendar', async () => {
    await visit('/planner/today', '.pl-hub');
    expect(new URL(page.url()).pathname).toBe('/planner/calendar');
  });

  it('a milestone or a task opens in Aṣani HQ too', async () => {
    await visit('/planner/calendar', '.tg .block');
    await page.click(`.tg .block[data-id="tasks:${rec.today.id}"]`);
    await page.waitForSelector('.drawer header:has-text("Approve label copy")');
    expect(await page.locator('.drawer .checklist .cl-row:not(.add)').count()).toBe(2);
    await page.keyboard.press('Escape');
  });
  it('the mini calendar dots every day of the month with something on, and add-task boxes carry no example', async () => {
    const now = new Date(), far = new Date(now.getFullYear(), now.getMonth(), now.getDate() > 14 ? 3 : 25, 12);
    const key = `${far.getFullYear()}-${String(far.getMonth() + 1).padStart(2, '0')}-${String(far.getDate()).padStart(2, '0')}`;
    await post('/records/tasks', { title: 'Far-off filing', status: 'not started', due: far.toISOString(), category: 'admin' });
    await visit('/planner/calendar', '.pl-hub');
    await page.click('.pl-toolbar .seg button:has-text("Week")');
    const label = far.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    await page.waitForSelector(`.mini-day.has[aria-label="${label}"]`);
    expect(key).toBeTruthy();
    const holders = await page.$$eval('input[placeholder], textarea[placeholder]', i => i.map(x => x.getAttribute('placeholder')!).filter(p => /^add/i.test(p)));
    expect(holders.length).toBeGreaterThan(0);
    for (const h of holders) expect(h).not.toMatch(/e\.g\.|“|"/);
    await visit('/planner/tasks', '.tk-groups');
    for (const h of await page.$$eval('input[placeholder]', i => i.map(x => x.getAttribute('placeholder')!).filter(p => /^add/i.test(p)))) expect(h).toBe('Add a task…');
    expect(errors).toEqual([]);
  });
});

describe('Products', () => {
  const shots = '/tmp/claude-0/s/796917351034/scratchpad';
  const data = async (id: string) => JSON.parse((await env.DB.prepare('SELECT data FROM records WHERE id = ?').bind(id).first<{ data: string }>())!.data);
  const post = async (col: string, body: any) => (await (await call(env, `/records/${col}`, { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as any;
  const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
  const drag = async (from: string, to: string) => {
    const dt = await page.evaluateHandle(() => new DataTransfer());
    await page.dispatchEvent(from, 'dragstart', { dataTransfer: dt });
    await page.dispatchEvent(to, 'dragover', { dataTransfer: dt });
    await page.dispatchEvent(to, 'drop', { dataTransfer: dt });
  };
  let lab = '', balm = '';
  beforeAll(async () => {
    lab = (await post('manufacturers', { name: 'Lumi Labs', kind: 'manufacturer', contact: 'Ines', moq: '1,000 units', lead: '8 weeks' })).id;
    await post('products', { name: 'Good Gloss', category: 'Lips', status: 'ready to launch', rrp: 18, manufacturer: lab, size: '8ml' });
    await post('products', { name: 'Body Oil', category: 'Body', status: 'live', rrp: 34 });
    // a product saved before the redesign, with an old status
    await env.DB.prepare("INSERT INTO records (id, collection, data, created_by, updated_by) VALUES ('prod_balm', 'products', ?, ?, ?)")
      .bind(JSON.stringify({ name: 'Cloud Balm', category: 'Lips', status: 'samples received', rrp: 16 }), adminId, adminId).run();
    balm = 'prod_balm';
  });

  it('opens on visual product cards with a quiet status, price and manufacturer, and filters by status', async () => {
    await visit('/products/products', '.pc-card');
    expect(await page.$$eval('.pc-card .pc-name', n => n.map(x => x.textContent))).toEqual(['Cloud Balm', 'Good Gloss', 'Body Oil']);
    const gloss = page.locator('.pc-card', { hasText: 'Good Gloss' });
    expect(await gloss.locator('.pd-status').textContent()).toBe('Ready to launch');
    expect(await gloss.locator('.pc-price').textContent()).toBe('£18.00');
    expect(await gloss.locator('.pc-maker').textContent()).toBe('Lumi Labs');
    expect(await page.locator('.pc-card', { hasText: 'Cloud Balm' }).locator('.pd-status').textContent()).toBe('Sampling');
    expect(await page.$('.pc-card .badge')).toBeNull();   // no colourful badges
    await page.screenshot({ path: `${shots}/products-cards.png`, fullPage: true });
    await page.click('.chips .chip:has-text("Live")');
    expect(await page.$$eval('.pc-card .pc-name', n => n.map(x => x.textContent))).toEqual(['Body Oil']);
    await page.click('.chips .chip:has-text("All")');
    await gloss.click();
    await page.waitForSelector('.pd-head h1');
    expect(new URL(page.url()).pathname).toMatch(/^\/products\/products\/prod_/);
    expect(await page.$$eval('.tabs button', b => b.map(x => x.textContent!.replace(/ \d+\/\d+$/, '')))).toEqual(['Overview', 'Development', 'Packaging', 'Documents', 'Launch']);
    expect(errors).toEqual([]);
  });

  it('a new product needs only a name, then its own page opens', async () => {
    await visit('/products/products', '.pc-card');
    await page.click('.pd-toolbar button:has-text("New product")');
    expect(await page.$$eval('.pd-modal label.field', l => l.map(x => x.childNodes[0].textContent))).toEqual(['Product name', 'Category', 'Status', 'Product image']);
    await page.fill('.pd-modal label.field:has-text("Product name") input', 'Lash Serum');
    await page.click('.pd-modal button:has-text("Add")');
    await page.waitForSelector('.pd-head h1:has-text("Lash Serum")');
    expect(await page.textContent('.pd-head .stage-select select option:checked')).toBe('Concept');
    expect(errors).toEqual([]);
  });

  it('the product page: overview, development stage and log, packaging, compliance and launch, all saved on the product', async () => {
    await visit(`/products/products/${balm}`, '.pd-head h1');
    // overview: details read as text and open into a short form
    await page.click('.pd-block:has(h2:text-is("About")) button:has-text("Add")');
    await page.fill('.pd-block:has(h2:text-is("About")) textarea', 'A cloud-soft overnight lip balm.');
    await page.click('.pd-block:has(h2:text-is("About")) button:has-text("Save")');
    await expect.poll(async () => (await data(balm)).description).toBe('A cloud-soft overnight lip balm.');
    expect(await page.textContent('.pd-glance:has-text("Development")')).toContain('Reviewing samples');
    await page.click('.pd-more summary');
    expect(await page.isVisible('.pd-more .pd-facts')).toBe(true);
    await page.screenshot({ path: `${shots}/products-overview.png`, fullPage: true });

    // development: a timeline of conversations and samples, each kind with its own form
    await page.click('.tabs button:has-text("Development")');
    await page.waitForSelector('.pd-steps');
    expect(await page.textContent('.pd-steps li.on')).toBe('Reviewing samples');
    expect(await page.$$eval('.dl-add button', b => b.map(x => x.textContent))).toEqual(['Formulator conversation', 'Sample requested', 'Sample received', 'Sample review']);
    const labels = () => page.$$eval('.dl-form .form-grid > .field', f => f.map(x => (x.firstChild?.textContent || '').trim()));
    // a manufacturer conversation
    await page.click('.dl-add button:has-text("Formulator conversation")');
    expect(await labels()).toEqual(['Formulator', 'Date', 'What was discussed', 'Quote or terms', 'Link']);
    await page.selectOption('.dl-form label.field:has-text("Formulator") select', { label: 'Lumi Labs' });
    await page.fill('.dl-form label.field:has-text("Date") input', '2026-01-12');
    // formatted notes: the toolbar makes a word bold and the lines a bulleted list
    await page.fill('.dl-form textarea', 'Agreed a tinted version');
    await page.$eval('.dl-form textarea', (t: any) => t.setSelectionRange(9, 15));   // "tinted"
    await page.click('.dl-form .rich-tool[aria-label="Bold"]');
    expect(await page.inputValue('.dl-form textarea')).toBe('Agreed a **tinted** version');
    await page.focus('.dl-form textarea'); await page.keyboard.press('End');
    await page.keyboard.press('Enter'); await page.keyboard.type('Three shades');
    await page.keyboard.press('Shift+Enter'); await page.keyboard.type('Samples by Feb');
    await page.$eval('.dl-form textarea', (t: any) => t.setSelectionRange(t.value.indexOf('Three'), t.value.length));   // the last two lines
    await page.click('.dl-form .rich-tool[aria-label="Bulleted list"]');
    expect(await page.inputValue('.dl-form textarea')).toBe('Agreed a **tinted** version\n- Three shades\n- Samples by Feb');
    await page.keyboard.press('End'); await page.keyboard.press('Enter');
    expect(await page.inputValue('.dl-form textarea')).toMatch(/\n- $/);                 // Enter carries the list on
    await page.keyboard.press('Enter');
    expect(await page.inputValue('.dl-form textarea')).toBe('Agreed a **tinted** version\n- Three shades\n- Samples by Feb\n');   // and twice ends it
    await page.fill('.dl-form label.field:has-text("Quote") input', '£2.10/unit at 1,000');
    await page.click('.dl-form button:has-text("Add to timeline")');
    await page.waitForSelector('.dl-entry[data-kind="conversation"]');
    expect(await page.textContent('.dl-entry[data-kind="conversation"] .dl-text strong')).toBe('tinted');
    expect(await page.$$eval('.dl-entry[data-kind="conversation"] .dl-text ul li', l => l.map(x => x.textContent))).toEqual(['Three shades', 'Samples by Feb']);
    // a sample request: version and what's asked for
    await page.click('.dl-add button:has-text("Sample requested")');
    expect(await labels()).toEqual(['Formulator', 'Version', 'What’s requested', 'Requested on', 'Expected by']);
    expect(await page.inputValue('.dl-form label.field:has-text("Formulator") select')).toBe(lab);   // the product has no manufacturer set, so the last one logged
    await page.fill('.dl-form label.field:has-text("Version") input', 'V2');
    await page.fill('.dl-form label.field:has-text("Requested on") input', '2026-01-20');
    await page.fill('.dl-form textarea', 'Three shades, 15ml each');
    await page.click('.dl-form button:has-text("Add to timeline")');
    await page.waitForSelector('.dl-entry[data-kind="sample requested"]');
    // the sample arrives: the version and maker carry over from the request; a photo is attached
    await page.click('.dl-add button:has-text("Sample received")');
    expect(await labels()).toEqual(['Arrived', 'Version', 'Formulator', 'Reference', 'Notes', 'Photos and files']);
    expect(await page.inputValue('.dl-form label.field:has-text("Version") input')).toBe('V2');
    await page.fill('.dl-form label.field:has-text("Arrived") input', '2026-02-03');
    await page.fill('.dl-form label.field:has-text("Reference") input', 'LUMI-114');
    await page.setInputFiles('.dl-form input[type=file]', { name: 'shades.png', mimeType: 'image/png', buffer: Buffer.from(PNG()) });
    await page.waitForSelector('.dl-form .dl-file:has-text("shades.png")');
    await page.click('.dl-form button:has-text("Add to timeline")');
    await page.waitForSelector('.dl-entry[data-kind="sample received"] .dl-thumb img');
    // the review: linked to that sample, four criteria, a verdict; approving moves the stage on
    await page.click('.dl-add button:has-text("Sample review")');
    expect(await labels()).toEqual(['Sample', 'Reviewed on', 'Assessment', 'Verdict', 'Changes requested', 'Overall notes']);
    expect(await page.$eval('.dl-form label.field:has-text("Sample") select', (s: any) => s.selectedOptions[0].textContent)).toContain('LUMI-114');
    await page.fill('.dl-form label.field:has-text("Reviewed on") input', '2026-02-10');
    await page.click('.dl-crit[data-criterion="texture"] [aria-label="4 out of 5"]');
    await page.fill('.dl-crit[data-criterion="texture"] input', 'Silky, no drag');
    await page.click('.dl-crit[data-criterion="scent"] [aria-label="5 out of 5"]');
    await page.click('.dl-verdicts button:has-text("Approved")');
    await page.fill('.dl-form .field:has-text("Changes requested") textarea', 'A touch less wax');
    await page.click('.dl-form button:has-text("Add to timeline")');
    await page.waitForSelector('.dl-entry[data-kind="sample review"]');
    await expect.poll(async () => (await data(balm)).dev_stage).toBe('approved');
    expect((await data(balm)).status).toBe('sampling');
    expect(await page.textContent('.pd-steps li.on')).toBe('Approved');
    // one timeline, newest first, with versions, the manufacturer and the links between entries
    expect(await page.$$eval('.dl-entry', l => l.map(x => x.getAttribute('data-kind')))).toEqual(['sample review', 'sample received', 'sample requested', 'conversation']);
    expect(await page.textContent('.dl-filters button.link')).toBe('Newest first');
    expect(await page.textContent('.dl-entry[data-kind="conversation"] .dl-maker')).toBe('Lumi Labs');
    expect(await page.getAttribute('.dl-entry[data-kind="conversation"] .dl-maker', 'href')).toBe(`/products/manufacturers/${lab}`);
    expect(await page.textContent('.dl-entry[data-kind="sample received"]')).toContain('Requested 20 Jan');
    expect(await page.textContent('.dl-entry[data-kind="sample review"]')).toContain('Sample received 3 Feb · LUMI-114');
    expect(await page.textContent('.dl-entry[data-kind="sample review"] .dl-verdict')).toBe('Approved');
    // the review card: version, sample and verdict in one header; one row per criterion, score and note lined up; changes set apart at the bottom
    const review = page.locator('.dl-entry[data-kind="sample review"]');
    expect(await review.locator('.dl-head .dl-sub').textContent()).toBe('V2·Lumi Labs·Sample received 3 Feb · LUMI-114');
    const rows = await review.locator('.dl-crit-row').evaluateAll(r => r.map(x => { const b = x.getBoundingClientRect(), s = x.querySelector('.dl-crit-score')!.getBoundingClientRect(), n = x.querySelector('.dl-crit-note')!.getBoundingClientRect();
      return { k: x.getAttribute('data-criterion'), x: b.left, y: b.top, score: s.left, note: n.left, dot: (x.querySelector('.dl-dots i') as HTMLElement).getBoundingClientRect().width }; }));
    expect(rows.map(r => r.k)).toEqual(['texture', 'scent']);
    expect(rows[1].y).toBeGreaterThan(rows[0].y); expect(rows[1].x).toBe(rows[0].x);            // stacked, not side by side
    expect(rows[1].score).toBe(rows[0].score); expect(rows[1].note).toBe(rows[0].note);          // columns line up
    expect(rows[0].dot).toBeLessThanOrEqual(7);                                                    // small dots
    expect(await review.locator('.dl-crit-row[data-criterion="texture"] .dl-crit-note').textContent()).toBe('Silky, no drag');
    const changes = (await review.locator('.dl-changes').boundingBox())!, lastRow = (await review.locator('.dl-crit-row').last().boundingBox())!;
    expect(changes.y).toBeGreaterThan(lastRow.y);
    expect(await review.locator('.dl-changes').evaluate(x => getComputedStyle(x).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
    await review.screenshot({ path: `${shots}/products-review-card.png` });
    const log = (await data(balm)).dev_log;
    expect(log).toHaveLength(4);
    const rec = log.find((e: any) => e.kind === 'sample received'), rev = log.find((e: any) => e.kind === 'sample review');
    expect(rec).toMatchObject({ version: 'V2', maker: lab, reference: 'LUMI-114', files: [expect.objectContaining({ name: 'shades.png' })] });
    expect(rev).toMatchObject({ sample: rec.id, version: 'V2', verdict: 'approved', changes: 'A touch less wax', criteria: { texture: { rating: 4, note: 'Silky, no drag' }, scent: { rating: 5 } } });
    // oldest first on request, and a filter by kind
    await page.click('.dl-filters button:has-text("Newest first")');
    expect(await page.getAttribute('.dl-entry >> nth=0', 'data-kind')).toBe('conversation');
    await page.click('.dl-filters button:has-text("Oldest first")');
    expect(await page.getAttribute('.dl-entry >> nth=0', 'data-kind')).toBe('sample review');
    await page.click('.dl-filters .chip:has-text("Received")');
    expect(await page.locator('.dl-entry').count()).toBe(1);
    await page.click('.dl-filters .chip:has-text("Everything")');
    await page.screenshot({ path: `${shots}/products-development.png`, fullPage: true });

    // packaging
    await page.click('.tabs button:has-text("Packaging")');
    await page.click('.pd-block:has(h2:text-is("Specification")) button:has-text("Add")');
    await page.fill('.pd-block:has(h2:text-is("Specification")) label.field:has-text("Materials") input', 'Recycled PP jar, aluminium lid');
    await page.click('.pd-block:has(h2:text-is("Specification")) button:has-text("Save")');
    await expect.poll(async () => (await data(balm)).pack_materials).toBe('Recycled PP jar, aluminium lid');
    expect((await data(balm)).dev_log).toHaveLength(4);   // saving one part never wipes another

    // documents: no set template; folders made as needed, documents added and removed
    await page.click('.tabs button:has-text("Documents")');
    await page.waitForSelector('.pd-empty');
    expect(await page.textContent('body')).not.toContain('legally compliant');   // no disclaimer on the product page
    expect(await page.$('.pd-cm')).toBeNull();
    await page.click('button:has-text("New folder")');
    await page.fill('input[aria-label="Folder name"]', 'PIF');
    await page.click('.doc-naming button:has-text("Add folder")');
    await page.waitForSelector('.doc-folder-name:text-is("PIF")');
    await expect.poll(async () => (await data(balm)).doc_folders).toEqual(['PIF']);
    for (const name of ['CPSR', 'Stability report']) {
      await page.click('.doc-folder:has(.doc-folder-name:text-is("PIF")) button:has-text("Add")');
      await page.fill('.pd-modal label.field:has-text("Document name") input', name);
      expect(await page.inputValue('.pd-modal label.field:has-text("Folder") select')).toBe('PIF');
      await page.click('.pd-modal button:has-text("Add")');
      await page.waitForSelector(`.doc-name:text-is("${name}")`);
    }
    expect(await page.textContent('.doc-folder:has(.doc-folder-name:text-is("PIF")) summary')).toContain('2 documents');
    page.once('dialog', d => d.accept());
    await page.click('button[aria-label="Stability report options"]');
    await page.click('.more-pop button:has-text("Remove")');
    await page.waitForSelector('.doc-name:text-is("Stability report")', { state: 'detached' });
    const docs = await env.DB.prepare("SELECT data, archived FROM records WHERE collection = 'compliance' AND json_extract(data, '$.product') = ? ORDER BY json_extract(data, '$.name')").bind(balm).all<{ data: string; archived: number }>();
    expect(docs.results.map(r => [JSON.parse(r.data).name, r.archived])).toEqual([['CPSR', 0], ['Stability report', 1]]);
    await page.screenshot({ path: `${shots}/products-documents.png`, fullPage: true });

    // launch: plan it, and the Planner tasks appear
    await page.click('.tabs button:has-text("Launch")');
    await page.fill('.pd-plan input[type=date]', day(100));
    await page.click('.pd-plan button:has-text("Plan the launch")');
    await page.waitForSelector('.pd-tasks li');
    expect(await page.$$eval('.pd-tasks .pd-task-title', t => t.map(x => x.textContent))).toEqual(['Finalise formulation', 'Approve packaging', 'Product photography',
      'Website product listing', 'Gifting and PR', 'Email campaign', 'SMS campaign', 'Social media content', 'Launch day']);
    expect(await page.textContent('.pd-launch-date')).toContain('100 days to go');
    await page.click('.pd-tasks li:first-child .tp-check');
    await page.waitForSelector('.pd-launch-prog:has-text("1 of 9 tasks done")');
    await page.screenshot({ path: `${shots}/products-launch.png`, fullPage: true });
    expect(errors).toEqual([]);
  });

  it('Development, Compliance and Launches are no longer separate pages; old links land on Products', async () => {
    for (const old of ['development', 'compliance', 'launches']) {
      await visit(`/products/${old}`, '.pc-card');
      expect(new URL(page.url()).pathname).toBe('/products/products');
    }
    expect(await page.$$eval('.subnav a', a => a.map(x => x.textContent!.trim()))).toEqual(['Products', 'Costing', 'Manufacturers']);
    // cards are small
    const w = await page.$eval('.pc-card', e => e.getBoundingClientRect().width);
    expect(w).toBeLessThanOrEqual(170);
    expect(errors).toEqual([]);
  });

  it('product categories can be edited, and a rename carries to the products', async () => {
    await visit('/products/products', '.pc-card');
    await page.click('.pd-toolbar button:has-text("Edit categories")');
    await page.waitForSelector('[aria-label="Edit lists"]');
    expect(await page.$$eval('input[aria-label="Product categories name"]', i => i.map(x => (x as HTMLInputElement).value))).toContain('Body oil');
    await page.click('[aria-label="Edit lists"] button:has-text("Add")');
    await page.fill('input[aria-label="Product categories name"] >> nth=-1', 'Lip care');
    await page.click('[aria-label="Edit lists"] button:has-text("Save")');
    await page.waitForSelector('[aria-label="Edit lists"]', { state: 'detached' });
    await page.click('.pd-toolbar button:has-text("New product")');
    expect(await page.$$eval('.pd-modal label.field:has-text("Category") option', o => o.map(x => x.textContent))).toContain('Lip care');
    expect(errors).toEqual([]);
  });

  it('Costing keeps the calculator, saves scenarios per product, applies one, and shows which is in use', async () => {
    await visit('/products/costing', '.card-head h2:has-text("Costs per unit")');
    const set = (label: string, v: string) => page.fill(`label.field:has-text("${label}") input`, v);
    await set('Manufacturing cost', '3'); await set('Packaging', '1'); await set('Retail price (inc VAT)', '16');
    expect(await page.textContent('.list-item:has-text("Landed cost per unit") b')).toBe('£4.00');
    expect(await page.textContent('.list-item:has-text("Gross margin") b')).toBe('70%');
    await page.fill('label.field:has-text("Scenario name") input', 'Balm at £16');
    await page.selectOption('label.field:has-text("Product") select', balm);
    await page.click('button:has-text("Use these prices on the product")');
    await expect.poll(async () => (await data(balm)).unit_cost).toBe(4);
    const p = await data(balm);
    expect(p).toMatchObject({ rrp: 16 });
    expect(p.costing).toMatch(/^cost/);
    await page.waitForSelector('.cs-save .cs-inuse');
    // a second scenario for the same product, compared with the first
    await set('Manufacturing cost', '2.5');
    await page.click('button:has-text("Save as new")');
    await page.waitForSelector('.cs-group:has(h3:text-is("Cloud Balm")) .cs-row >> nth=1');
    expect(await page.textContent('.cs-group:has(h3:text-is("Cloud Balm"))')).toContain('in use');
    await page.check('input[aria-label="Compare Balm at £16"] >> nth=0');
    await page.check('input[aria-label="Compare Balm at £16"] >> nth=1');
    expect(await page.$$eval('.cs-compare tbody td.soft', t => t.map(x => x.textContent))).toEqual(['Manufacturing', 'Packaging', 'Freight + duties', 'Landed cost', 'Retail (inc VAT)',
      'Wholesale (ex VAT)', 'Gross margin', 'Contribution / unit', 'Contribution margin', 'Wholesale margin', 'Break-even']);
    await page.screenshot({ path: `${shots}/products-costing.png`, fullPage: true });
    // the product page names the scenario in use and links back to it
    await visit(`/products/products/${balm}`, '.pd-head h1');
    expect(await page.textContent('.pd-block:has(h2:text-is("Pricing")) .pd-note')).toContain('“Balm at £16”');
    await page.click('.pd-block:has(h2:text-is("Pricing")) .pd-note a:has-text("Balm at £16")');
    await page.waitForSelector('.cs-save .cs-inuse');
    expect(await page.inputValue('label.field:has-text("Manufacturing cost") input')).toBe('3');
    expect(errors).toEqual([]);
  });

  it('Manufacturers is a simple directory: type, contact, terms and the products each supplies', async () => {
    await visit('/products/manufacturers', '.sp-rows li');
    expect(await page.textContent('.sp-rows li')).toContain('Lumi Labs');
    expect(await page.textContent('.sp-rows li')).toContain('Manufacturer · Ines');
    expect(await page.textContent('.sp-rows li')).toContain('1 product');
    expect(await page.$eval('.sp-rows li > button', e => getComputedStyle(e).borderTopStyle)).toBe('solid');
    await page.click('.pd-toolbar button:has-text("Add supplier")');
    expect(await page.$$eval('.pd-modal legend', l => l.map(x => x.textContent))).toEqual(['Company', 'Contact', 'Terms', 'Quotes, documents and notes']);
    expect(await page.textContent('.pd-modal')).not.toContain('Manufacturing costs');
    await page.fill('.pd-modal label.field:has-text("Company name") input', 'Jar & Co');
    await page.selectOption('.pd-modal label.field:has-text("Type") select', 'packaging supplier');
    await page.click('.pd-modal button:has-text("Add")');
    await page.waitForSelector('.pd-head h1:has-text("Jar & Co")');
    await page.selectOption('select[aria-label="Link a product"]', balm);
    await page.waitForSelector('.sp-linked li:has-text("Cloud Balm")');
    expect((await data(balm)).suppliers).toHaveLength(1);
    await page.screenshot({ path: `${shots}/products-supplier.png`, fullPage: true });
    await page.click('.sp-linked a:has-text("Cloud Balm")');
    await page.waitForSelector('.pd-head h1:has-text("Cloud Balm")');
    expect(errors).toEqual([]);
  });
});

describe('Finance', () => {
  const shots = '/tmp/claude-0/s/796917351034/scratchpad';
  const ym = new Date().toISOString().slice(0, 7);
  it('Expenses: add one with a PDF invoice, preview it, then edit it and replace the invoice with a photo', async () => {
    await visit('/finance/expenses', '.page-head h1');
    expect(await page.$$eval('#menu-finance a', a => a.map(x => x.textContent!.trim()))).toEqual(['Overview', 'Expenses']);
    await page.click('button:has-text("New expense")');
    await page.fill('.drawer label.field:has-text("Expense") input', 'Courier');
    await page.fill('.drawer label.field:has-text("Amount") input', '18.5');
    await page.fill('.drawer label.field:has-text("Supplier") input', 'DPD');
    await page.setInputFiles('.drawer .file-field input[type=file]', { name: 'invoice.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
    await page.waitForSelector('.drawer .file-name:text-is("invoice.pdf")');
    expect(await page.getAttribute('.drawer .file-field a:has-text("Download")', 'href')).toMatch(/\?download=1$/);
    await page.click('.drawer button:has-text("Add expense")');
    await page.waitForSelector('tr:has-text("Courier")');
    expect(await page.textContent('tr:has-text("Courier")')).toContain('Attached');
    // edit after creation, replacing the invoice
    await page.click('tr:has-text("Courier")');
    await page.waitForSelector('.drawer .file-name:text-is("invoice.pdf")');
    await page.setInputFiles('.drawer .file-field input[type=file]', { name: 'receipt.png', mimeType: 'image/png', buffer: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex') });
    await page.waitForSelector('.drawer .file-name:text-is("receipt.png")');
    expect(await page.$('.drawer .file-thumb img')).not.toBeNull();
    await page.fill('.drawer label.field:has-text("Amount") input', '19');
    await page.screenshot({ path: `${shots}/finance-expense.png` });
    await page.click('.drawer button:has-text("Save changes")');
    await expect.poll(async () => {
      const r = await env.DB.prepare("SELECT data FROM records WHERE collection = 'expenses' AND json_extract(data, '$.name') = 'Courier'").first<{ data: string }>();
      const d = JSON.parse(r!.data);
      const f = await env.DB.prepare('SELECT name FROM files WHERE id = ?').bind(d.attachment).first<{ name: string }>();
      return [d.amount, f?.name];
    }).toEqual([19, 'receipt.png']);
    expect(await page.isVisible('button:has-text("Export CSV")')).toBe(true);
    expect(errors).toEqual([]);
  });

  it('Overview: four figures, revenue vs expenses by month, spending by category, recent expenses and product profitability', async () => {
    await visit('/finance/overview', '.fin-kpis');
    expect(await page.$$eval('.fin-kpis .kpi-label, .fin-kpis .label, .fin-kpis > * > :first-child', l => l.map(x => x.textContent!.trim()).filter(Boolean))).toEqual(expect.arrayContaining(['Total revenue', 'Logged expenses', 'Gross profit', 'Estimated net profit']));
    expect(await page.$$eval('.card-head h2', h => h.map(x => x.textContent))).toEqual(expect.arrayContaining(['Revenue vs expenses', 'Spending by category', 'Recent expenses', 'Product profitability']));
    expect(await page.$$eval('.card-head h2', h => h.map(x => x.textContent))).not.toEqual(expect.arrayContaining(['Monthly budgets']));
    expect(await page.locator('.fin-month').count()).toBe(6);
    expect(await page.textContent('.fin-recent')).toContain('Courier');
    await page.hover('.fin-month >> nth=5');
    expect(await page.textContent('.fin-tip')).toContain('Expenses');
    expect(await page.textContent('.fin-kpis')).toMatch(/Logged expenses£[\d,]+/);
    await page.screenshot({ path: `${shots}/finance-overview.png`, fullPage: true });
    expect(ym).toBeTruthy();
    expect(errors).toEqual([]);
  });
});

describe('On a phone', () => {
  const shots = '/tmp/claude-0/s/796917351034/scratchpad';
  let p: Page, ctx: any, shop: ReturnType<typeof mockShopify>, pid = '';
  const real = globalThis.fetch;
  beforeAll(async () => {
    ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await page.context().storageState() });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    p = await ctx.newPage();
    const post = async (path: string, body: any) => ((await (await call(env, path, { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()) as any);
    const dk = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
    pid = (await post('/records/projects', { name: 'Phone launch', status: 'active', start: dk(-5), deadline: dk(30), milestones: [{ title: 'Samples approved', date: dk(4) }] })).id;
    // due in an hour, but still today when the tests run late in the evening
    await post('/records/tasks', { title: 'Send Anne final feedback', status: 'not started', due: new Date(Math.min(Date.now() + 3600000, new Date().setHours(23, 59, 0, 0))).toISOString(), project: pid });
    await post('/records/tasks', { title: 'Buy clothes for the shoot', status: 'not started', due: dk(12) + 'T17:00:00.000Z' });
    await post('/records/expenses', { name: 'Brand strategy', amount: 100, date: dk(-1), category: 'marketing' });
    shop = mockShopify({ orders: [], products: [
      { id: 'gid://shopify/Product/9', title: 'Sundae Best Body Glaze', variants: [{ title: '100ml', sku: 'SBBG100', stock: 0 }] },
      { id: 'gid://shopify/Product/8', title: 'Sweet Talk Body Glaze', variants: [{ title: '100ml', sku: 'STBG100', stock: 0 }] } ] });
    await call(env, '/admin/integrations/shopify/keys', { method: 'PUT', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: { SHOPIFY_STORE_DOMAIN: 'asani-test.myshopify.com', SHOPIFY_ADMIN_TOKEN: 'shpat_test_123456' } }) });
    const j = (b: any) => new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });
    const inner = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input.url ?? input.href);
      if (u.hostname !== 'a.klaviyo.com') return inner(input, init);
      if (u.pathname === '/api/metrics/') return j({ data: [{ id: 'M1', attributes: { name: 'Placed Order' } }] });
      if (u.pathname.endsWith('-reports/')) return j({ data: { attributes: { results: [], date_times: [] } } });
      return j({ data: [] });
    }) as any;
    await call(env, '/admin/integrations/klaviyo/keys', { method: 'PUT', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: { KLAVIYO_PRIVATE_KEY: 'pk_test_123456' } }) });
  });
  afterAll(async () => {
    globalThis.fetch = real; shop?.restore(); await ctx?.close();
    await call(env, '/admin/integrations/shopify/keys', { method: 'DELETE', cookie: adminCookie });
    await call(env, '/admin/integrations/klaviyo/keys', { method: 'DELETE', cookie: adminCookie });
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'shopify:%'").run();
  });
  const go = async (path: string, ready: string) => { await p.goto(base + path); await p.waitForSelector(ready); await p.waitForTimeout(400); };
  // nothing on the page reaches past the screen's right edge
  const overflow = () => p.evaluate(() => [...document.querySelectorAll('main *')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > 391 && !e.closest('.scroll-x, .table-wrap, .seg-scroll'); })
    .slice(0, 5).map(e => e.tagName.toLowerCase() + '.' + String((e as any).className).split(' ').join('.') + ' → ' + Math.round(e.getBoundingClientRect().right)));

  const dk = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  it('Email & SMS: the date ranges scroll inside their bar, so the cards fill the screen', async () => {
    await go('/marketing/email', '.pmetric');
    expect(await overflow()).toEqual([]);
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const card = (await p.locator('.pmetric').first().boundingBox())!;
    expect(card.width).toBeGreaterThan(150);                                         // two cards a row, across the full width
    await p.screenshot({ path: `${shots}/phone-email.png` });
  });
  it('Inventory: an alert shows the product name in full, with its figures and status underneath', async () => {
    await go('/commerce/inventory', '.alert-list li');
    await p.screenshot({ path: `${shots}/phone-inventory.png`, fullPage: true });
    expect(await overflow()).toEqual([]);
    const name = (await p.locator('.alert-list li .al-main b').first().boundingBox())!, figs = (await p.locator('.alert-list li .al-figs').first().boundingBox())!;
    expect((await p.locator('.alert-list li .al-main').first().boundingBox())!.width).toBeGreaterThan(180);   // the name has the row's width
    expect(name.height).toBeLessThan(50);                                             // a line or two, not a word a line
    expect(figs.y).toBeGreaterThan(name.y + name.height);                             // the figures sit underneath
  });
  it('every page has a home button at the top, beside the menu; home itself does not', async () => {
    for (const [path, ready] of [['/commerce/sales', '.rev-hero'], ['/planner/calendar', '.mini-grid'], [`/planner/projects/${pid}`, '.pj-hero'], ['/settings', 'h1']]) {
      await go(path, ready);
      const btn = p.locator('.topbar a[aria-label="Back to home"]');
      expect(await btn.isVisible(), path).toBe(true);
      const b = (await btn.boundingBox())!, menu = (await p.locator('.topbar [aria-label="Menu"]').boundingBox())!;
      expect(Math.abs(b.y - menu.y), path).toBeLessThan(2);                          // in the top bar, in line with the menu
      expect(b.x, path).toBeGreaterThan(menu.x); expect(b.x, path).toBeLessThan(menu.x + menu.width + 20);
      expect(b.width, path).toBeGreaterThanOrEqual(32);                              // an easy tap
      // the house sits in the middle of its box
      const off = await btn.evaluate(x => { const o = x.getBoundingClientRect(), i = x.querySelector('svg')!.getBoundingClientRect();
        return [Math.abs((o.left + o.right) / 2 - (i.left + i.right) / 2), Math.abs((o.top + o.bottom) / 2 - (i.top + i.bottom) / 2)]; });
      expect(off[0], path).toBeLessThan(1); expect(off[1], path).toBeLessThan(1);
      expect(await p.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
    }
    await p.screenshot({ path: `${shots}/phone-home-btn.png` });
    // the search box keeps its magnifier and its word in full
    const st = await p.locator('.topbar .search-trigger').evaluate(x => { const b = x.getBoundingClientRect(), i = x.querySelector('svg')!.getBoundingClientRect(), t = x.querySelector('span')!;
      return { iconIn: i.left >= b.left && i.right <= b.right, icon: i.width, full: t.scrollWidth <= t.clientWidth }; });
    expect(st).toEqual({ iconIn: true, icon: expect.any(Number), full: true }); expect(st.icon).toBeGreaterThan(12);
    await p.click('.topbar a[aria-label="Back to home"]');
    await p.waitForURL(u => new URL(u).pathname === '/');
    await p.waitForSelector('.hw-list');
    expect(await p.$('.topbar a[aria-label="Back to home"]')).toBeNull();
    // on a computer the sidebar is always there, so no extra button
    await page.goto(base + '/planner/calendar'); await page.waitForSelector('.topbar');
    expect(await page.isVisible('.topbar a[aria-label="Back to home"]')).toBe(false);
  });
  it('Calendar: no big calendar; a date picked in the mini calendar fills the Today card, no pop-up', async () => {
    await go('/planner/calendar', '.pl-rail .mini-grid');
    expect(await p.isVisible('.pl-main')).toBe(false);
    expect(await overflow()).toEqual([]);
    const today = '.pl-today';
    // today: the task due in an hour is a card of its own, like the next meeting
    await p.waitForSelector(`${today} .today-list li.task:has-text("Send Anne final feedback")`);
    expect(await p.textContent(`${today} h3`)).toBe('Today');
    const card = async (sel: string) => p.locator(sel).first().evaluate(x => { const c = getComputedStyle(x); return { radius: parseFloat(c.borderRadius), border: c.borderTopWidth, bg: c.backgroundImage }; });
    for (const c of [await card(`${today} .today-list li.task`)]) { expect(c.radius).toBeGreaterThanOrEqual(12); expect(c.border).toBe('1px'); expect(c.bg).toContain('gradient'); }
    // a picked date: no sheet, the same card now shows that day
    await p.click(`.mini-day[data-day="${dk(4)}"]`);
    await p.waitForSelector(`${today}[data-day="${dk(4)}"] .today-list li:has-text("Samples approved")`);
    expect(await p.$('.day-sheet, .ds-scrim, [role=dialog]')).toBeNull();
    expect(await p.textContent(`${today} h3`)).toBe(new Date(dk(4) + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long' }));
    expect(await p.textContent(`${today} header .tiny`)).toBe(new Date(dk(4) + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }));
    expect(await p.textContent(`${today} .today-list li:has-text("Samples approved") .t-kind`)).toContain('Milestone');
    expect((await p.locator(`${today} .today-list li:has-text("Samples approved") .t-time`).boundingBox())!.height).toBeLessThan(20);   // "All day" on one line
    const c = await card(`${today} .today-list li`); expect(c.radius).toBeGreaterThanOrEqual(12); expect(c.border).toBe('1px');
    expect(await p.isVisible(`${today} .today-list li.task:has-text("Send Anne final feedback")`)).toBe(false);   // only that day's tasks
    expect(await overflow()).toEqual([]);
    await p.screenshot({ path: `${shots}/phone-day.png`, fullPage: true });
    // a day with a task due
    if (!(await p.$(`.mini-day[data-day="${dk(12)}"]`))) await p.click('.pl-rail [aria-label="Next month"]');
    await p.click(`.mini-day[data-day="${dk(12)}"]`);
    await p.waitForSelector(`${today}[data-day="${dk(12)}"] .today-list li.task:has-text("Buy clothes for the shoot")`);
    expect(await p.textContent(`${today} .today-list li.task .t-kind`)).toMatch(/^Task · due \d\d:\d\d$/);
    // a task added here is due on the picked day
    await p.fill(`${today} .capture input`, 'Steam the samples');
    expect(await p.textContent(`${today} .capture .hint`)).toBe(new Date(dk(12) + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(new Date(dk(12)).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }));
    await p.press(`${today} .capture input`, 'Enter');
    await p.waitForSelector(`${today} .today-list li.task:has-text("Steam the samples")`);
    const added = (await env.DB.prepare("SELECT data FROM records WHERE collection='tasks' AND json_extract(data,'$.title')='Steam the samples'").first()) as any;
    expect(JSON.parse(added.data).due.slice(0, 10)).toBe(dk(12));
    // one list in time order: a task with no time first, then posts and tasks by the clock
    const at = (h: number, m = 0) => { const d = new Date(dk(20) + 'T00:00:00'); d.setHours(h, m); return d.toISOString(); };
    const mk = (col: string, body: any) => call(env, `/records/${col}`, { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    await mk('posts', { title: 'Evening reel', status: 'planned', date: at(18), platform: ['instagram'] });
    await mk('tasks', { title: 'Morning call notes', status: 'not started', due: at(9) });
    await mk('posts', { title: 'Early teaser', status: 'planned', date: at(7, 30), platform: ['instagram'] });
    await mk('tasks', { title: 'Any time task', status: 'not started', due: dk(20) });
    await p.reload(); await p.waitForSelector('.pl-rail .mini-grid');
    if (!(await p.$(`.mini-day[data-day="${dk(20)}"]`))) await p.click('.pl-rail [aria-label="Next month"]');
    await p.click(`.mini-day[data-day="${dk(20)}"]`);
    await p.waitForSelector(`${today}[data-day="${dk(20)}"] .today-list li:has-text("Evening reel")`);
    await p.waitForSelector(`${today} .today-list li:has-text("Any time task")`);
    expect(await p.$$eval(`${today} .today-list li .t-title`, l => l.map(x => x.textContent))).toEqual(['Any time task', 'Early teaser', 'Morning call notes', 'Evening reel']);
    expect(await p.textContent(`${today} .today-list li:has-text("Early teaser") .t-kind`)).toBe('Post');
    await p.screenshot({ path: `${shots}/phone-day-order.png`, fullPage: true });
    // and back to today
    await p.click(`${today} .pl-back-today`);
    await p.waitForSelector(`${today}[data-day="${dk(0)}"] .today-list li.task:has-text("Send Anne final feedback")`);
    expect(await p.$(`${today} .pl-back-today`)).toBeNull();
  });
  it('Tasks: the day strip steps forward a week at a time, and a day shows just its tasks', async () => {
    await go('/planner/tasks', '.week-strip');
    // the Tasks page's quick add belongs to no day: it says so, unless a date is typed
    await p.fill('.tk-capture .capture input', 'Order more boxes');
    expect(await p.textContent('.tk-capture .capture .hint')).toBe('no date');
    await p.fill('.tk-capture .capture input', 'Order more boxes today');
    expect(await p.textContent('.tk-capture .capture .hint')).toBe('today');
    await p.fill('.tk-capture .capture input', '');
    expect(await p.textContent('.ws-range')).toBe('Next 7 days');
    await p.click('.ws-head [aria-label="Next week"]');
    await p.waitForSelector(`.ws-day[data-day="${dk(7)}"]`);
    expect(await p.$(`.ws-day[data-day="${dk(0)}"]`)).toBeNull();
    await p.click(`.ws-day[data-day="${dk(12)}"]`);
    await p.waitForSelector('.ws-showing');
    expect(await p.$$eval('.tk-groups .tk .tk-title, .tk-groups .tk', l => l.length)).toBeGreaterThan(0);
    expect(await p.textContent('.tk-groups')).toContain('Buy clothes for the shoot');
    expect(await p.textContent('.tk-groups')).not.toContain('Send Anne final feedback');
    await p.screenshot({ path: `${shots}/phone-tasks.png` });
    await p.click('.ws-showing button');
    expect(await p.textContent('.tk-groups')).toContain('Send Anne final feedback');
    await p.click('.ws-head button:has-text("Back to today")');
    expect(await p.textContent('.ws-range')).toBe('Next 7 days');
    expect(await overflow()).toEqual([]);
  });
  it('a project: every card fits the screen', async () => {
    await go(`/planner/projects/${pid}`, '.pj-hero');
    expect(await overflow()).toEqual([]);
    const hero = (await p.locator('.pj-hero').boundingBox())!;
    for (const b of await p.locator('.pj-body .pl-panel').all()) expect(Math.abs((await b.boundingBox())!.width - hero.width)).toBeLessThan(2);
    await p.screenshot({ path: `${shots}/phone-project.png`, fullPage: true });
  });
  it('Sales: everything fits the screen; the live orders heading sits on one line above its note', async () => {
    await go('/commerce/sales', '.rev-hero');
    await p.screenshot({ path: `${shots}/phone-sales.png`, fullPage: true });
    expect(await overflow()).toEqual([]);
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    // with nothing to compare, the figures sit at the card's right edge, in line with each other
    const stats = await p.$$eval('.rev-stat', r => r.map(x => { const v = x.querySelector('.pm-value')!.getBoundingClientRect(), b = x.getBoundingClientRect(); return { gap: Math.round(b.right - v.right), right: Math.round(v.right) }; }));
    expect(stats).toHaveLength(3); for (const t of stats) { expect(t.gap).toBeLessThan(8); expect(t.right).toBe(stats[0].right); }
    // headings on one line each, with the note, range and button within the card
    for (const sel of ['.com-live', '.ch-card', '.com-recent']) {
      const h = (await p.locator(`${sel} .card-head h2`).boundingBox())!, card = (await p.locator(sel).boundingBox())!;
      expect(h.height, sel).toBeLessThan(30);
      for (const el of await p.locator(`${sel} .card-head > *`).all()) { const r = await el.boundingBox(); if (r) expect(r.x + r.width, sel).toBeLessThanOrEqual(card.x + card.width); }
    }
    const note = (await p.locator('.com-live .live-note').boundingBox())!;
    expect(note.height).toBeLessThan(22);                                               // the "checked every 30 seconds" note on one line
  });
  it('a product’s development: the timeline and the review form fit the screen', async () => {
    const prod = await (await call(env, '/records/products', { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Phone balm', status: 'development', dev_stage: 'reviewing samples',
      dev_log: [{ id: 'r1', kind: 'sample received', date: dk(-5), text: 'V1 arrived', version: 'V1', maker: null },
        { id: 'v1', kind: 'sample review', date: dk(-2), sample: 'r1', version: 'V1', verdict: 'needs another round', changes: 'Less wax', criteria: { texture: { rating: 3, note: 'A little draggy on the lips, needs more slip' } } }] }) })).json() as any;
    await go(`/products/products/${prod.id}/development`, '.dl-timeline');
    expect(await p.getAttribute('.dl-entry >> nth=0', 'data-kind')).toBe('sample review');             // newest first
    // the card's details read across it, not a word a line; the verdict sits underneath
    const sub = (await p.locator('.dl-entry >> nth=0 >> .dl-sub').boundingBox())!, verdict = (await p.locator('.dl-entry >> nth=0 >> .dl-verdict').boundingBox())!;
    expect(sub.height).toBeLessThan(40);
    expect(verdict.y).toBeGreaterThan(sub.y + sub.height - 1);
    expect(await overflow()).toEqual([]);
    await p.click('.dl-add button:has-text("Sample review")');
    await p.waitForSelector('.dl-form');
    await p.screenshot({ path: `${shots}/phone-product-dev.png`, fullPage: true });
    expect(await overflow()).toEqual([]);
    expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    // every verdict is on screen, and the fields take the form's width
    for (const b of await p.locator('.dl-verdicts button').all()) { const r = (await b.boundingBox())!; expect(r.x + r.width).toBeLessThanOrEqual(390); }
    const form = (await p.locator('.dl-form').boundingBox())!, sample = (await p.locator('.dl-form select').first().boundingBox())!;
    expect(sample.x + sample.width).toBeLessThanOrEqual(form.x + form.width);
    expect(sample.width).toBeGreaterThan(form.width * 0.8);
  });
  it('Expenses: the brand name is spelt Aṣani', async () => {
    await go('/finance/expenses', 'h1');
    const t = await p.textContent('body');
    expect(t).toContain('Everything Aṣani spends'); expect(t).not.toContain('Aśani');
    expect(await overflow()).toEqual([]);
  });
});
