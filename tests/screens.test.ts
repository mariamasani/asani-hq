// Opens every screen in a real browser, signed in as a Super Admin, and fails on any page error.
// The front end is built fresh and served with the real API on a local database.
import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { mockShopify } from './shopify-mock';
import { mockGoogleCalendar, type MockEvent } from './google-mock';
import { mockGmail, type GmailState } from './gmail-mock';
import { createServer, type Server } from 'node:http';
import { extname, join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SECTIONS } from '../shared/collections';
import { SUBPAGES, settingsPages } from '../src/nav';
import type { Env } from '../functions/_lib/core';
import { PNG, call, makeUser, startEnv } from './helpers';

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff' };
let env: Env, dispose: () => Promise<void>, server: Server, browser: Browser, page: Page, base = '', adminCookie = '', adminId = '';
const ids: Record<string, string> = {};
const errors: string[] = [];

beforeAll(async () => {
  execSync('npx vite build --logLevel error && node scripts/build-feed.mjs', { stdio: 'pipe' });
  ({ env, dispose } = await startEnv());
  const admin = await makeUser(env, 'super_admin');
  adminCookie = admin.cookie; adminId = admin.id;
  await env.DB.prepare("UPDATE users SET name = 'Mariam' WHERE id = ?").bind(admin.id).run();
  const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString();
  for (const [title, d, status, pillar] of [['Launch teaser', 1, 'planned', 'Product'], ['Founder story', -1, 'published', 'Community'], ['Gift guide idea', null, 'idea', 'Product']] as const) {
    const r = await call(env, '/records/posts', { method: 'POST', cookie: admin.cookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, date: d == null ? null : day(d), status, pillar, platform: ['instagram'] }) });
    ids[title] = ((await r.json()) as any).id;
  }

  server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      const body = ['GET', 'HEAD'].includes(req.method!) ? undefined : await new Promise<Buffer>(r => { const c: Buffer[] = []; req.on('data', x => c.push(x)); req.on('end', () => r(Buffer.concat(c))); });
      const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const r = await call(env, url.pathname.slice(4) + url.search, { method: req.method, headers, body, csrf: false });
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    // like Cloudflare Pages: /feed/ → feed/index.html, /feed/settings → feed/settings.html, anything else → the app
    const file = join('dist', url.pathname);
    const path = existsSync(file) && extname(file) ? file : url.pathname === '/feed/' ? 'dist/feed/index.html'
      : url.pathname === '/feed/settings' ? 'dist/feed/settings.html' : join('dist', 'index.html');
    res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' }); res.end(readFileSync(path));
  });
  await new Promise<void>(r => server.listen(0, r));
  base = `http://localhost:${(server.address() as any).port}`;

  browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(u => !u.href.startsWith(base), r => r.abort()); // stay offline: no Adobe fonts, no Google
  await ctx.addCookies([{ name: 'asani_session', value: admin.cookie.split('=')[1], url: base }]);
  page = await ctx.newPage();
  page.on('pageerror', e => errors.push(`${page.url()}: ${e.message}`));
}, 120_000);
afterAll(async () => { await browser?.close(); server?.close(); await dispose?.(); });

const visit = async (path: string, ready = 'main .content > *') => {
  errors.length = 0;
  await page.goto(base + path);
  await page.waitForSelector(ready);
  await page.waitForTimeout(150);
  expect(errors, path).toEqual([]);
};

describe('every screen opens without errors', () => {
  for (const s of SECTIONS) {
    if (SUBPAGES[s.key]) it(`${s.label} has no landing page: its address opens its first page`, async () => {
      const first = SUBPAGES[s.key][0];
      await visit(s.path, `#menu-${s.key} a.on`);
      expect(new URL(page.url()).pathname).toBe(`${s.path}/${first.key}`);
      expect(await page.textContent('h1')).toBe(first.label);
      expect(await page.$('.section-overview')).toBeNull();
    });
    const pages = SUBPAGES[s.key] || [{ key: '', label: s.label }];
    for (const p of pages) it(`${s.label}${p.key ? ' > ' + p.label : ''}`, async () => {
      await visit(p.key ? `${s.path}/${p.key}` : s.path, 'h1');
      expect(await page.textContent('h1')).toBe(p.key ? p.label : (await page.textContent('h1')));
    });
  }
  for (const p of settingsPages({ manageUsers: true, superAdmin: true }))
    it(`Settings > ${p.label}`, async () => { await visit(`/settings?tab=${p.key}`, 'h1'); });
  it('the feed preview and its settings page', async () => {
    await visit('/feed/', '#grid .t');
    await visit('/feed/settings', 'header h1');
  });
});

describe('layout', () => {
  it('a bare section address opens its first page, with it picked in the sidebar', async () => {
    await visit('/marketing', '.subnav a.on');
    expect(new URL(page.url()).pathname).toBe('/marketing/content');
    expect(await page.$$eval('.subnav a', a => a.map(x => x.textContent))).toEqual(SUBPAGES.marketing.map(p => p.label));
    expect(await page.textContent('.subnav a.on')).toBe('Content Studio');
    await page.click('.subnav a:has-text("Campaigns")');
    await page.waitForURL(/\/marketing\/campaigns$/);
    await page.waitForSelector('.subnav a.on:has-text("Campaigns")', { timeout: 3000 });
    expect(await page.textContent('h1')).toBe('Campaigns');
  });
  it('old ?tab= links still land on the right page', async () => {
    await visit('/commerce?tab=inventory', 'h1');
    expect(new URL(page.url()).pathname).toBe('/commerce/inventory');
    expect(await page.textContent('h1')).toBe('Inventory');
  });
  it('Commerce has Sales, Product Performance and Inventory; an old Orders link opens Sales', async () => {
    await visit('/commerce/orders', '.subnav a.on');
    expect(new URL(page.url()).pathname).toBe('/commerce/sales');
    expect(await page.$$eval('#menu-commerce a', a => a.map(x => x.textContent))).toEqual(['Sales', 'Product Performance', 'Inventory']);
  });
  it('other sections’ pages stay folded away', async () => {
    await visit('/commerce', '.subnav');
    expect(await page.$$eval('.subnav', s => s.length)).toBe(1);
    expect(await page.textContent('.subnav')).toContain('Inventory');
  });
  it('clicking a section opens and closes its menu without leaving the page; one at a time', async () => {
    await visit('/commerce/products', '.subnav a.on');
    const cat = (l: string) => page.locator(`.nav a.nav-cat:has-text("${l}")`);
    expect(await cat('Commerce').getAttribute('aria-expanded')).toBe('true');
    await cat('Planner').click();
    await page.waitForSelector('#menu-planner');
    expect(new URL(page.url()).pathname).toBe('/commerce/products');
    expect(await page.$$eval('.subnav', s => s.length)).toBe(1);
    expect(await page.$$eval('#menu-planner a', a => a.map(x => x.textContent))).toEqual(['Calendar', 'Tasks', 'Projects']);
    expect(await cat('Commerce').getAttribute('aria-expanded')).toBe('false');
    await cat('Planner').click();
    await page.waitForSelector('.subnav', { state: 'detached' });
    expect(new URL(page.url()).pathname).toBe('/commerce/products');
    await cat('Planner').click();
    await page.click('#menu-planner a:has-text("Tasks")');
    await page.waitForURL(/\/planner\/tasks$/);
    await page.waitForSelector('#menu-planner a.on:has-text("Tasks")');
    expect(await cat('Planner').getAttribute('class')).toContain('active');
    expect(await page.textContent('h1')).toBe('Tasks');
    await page.click('#menu-planner a:has-text("Projects")');
    await page.waitForURL(/\/planner\/projects$/);
    expect(await cat('Planner').getAttribute('aria-expanded')).toBe('true');
    await page.goto(new URL('/finance/expenses', page.url()).href); await page.waitForSelector('#menu-finance a.on');
    expect(await page.$$eval('.subnav', s => s.length)).toBe(1);
    await page.locator('.nav > a[href="/"]').click();
    await page.waitForURL(u => new URL(u).pathname === '/');
    await page.waitForSelector('.subnav', { state: 'detached' });
  });
  it('Settings has its pages as tabs, not in the sidebar', async () => {
    await visit('/settings?tab=teams', '.tabs');
    expect(await page.$('.subnav')).toBeNull();
    expect(await page.textContent('.tabs button.on')).toBe('Teams');
    await page.click('.tabs button:has-text("Activity log")');
    await page.waitForURL(/tab=activity/);
  });
  it('the sidebar folds away to make the page wider, and stays that way', async () => {
    await visit('/marketing/content?tab=calendar', '.studio-split');
    const before = (await page.locator('main .content, .main .content').first().boundingBox())!.width;
    // the full logo shows, no "Headquarters" under it; folded, the favicon takes its place
    expect(await page.isVisible('.side .brand .brand-logo')).toBe(true);
    expect(await page.isVisible('.side .brand .brand-icon')).toBe(false);
    expect(await page.textContent('.side .brand')).not.toContain('Headquarters');
    expect(await page.getAttribute('.side .brand .brand-icon', 'src')).toMatch(/^\/api\/brand\/logo\/favicon/);
    await page.click('button[aria-label="Collapse sidebar"]');
    await page.waitForTimeout(300);
    expect(await page.isVisible('.side .brand .brand-logo')).toBe(false);
    expect(await page.isVisible('.side .brand .brand-icon')).toBe(true);
    const after = (await page.locator('.main .content').first().boundingBox())!.width;
    expect(after).toBeGreaterThan(before + 120);
    expect(await page.isVisible('.nav a .lbl')).toBe(false);
    await page.click('.nav a.nav-cat[title="Planner"]');
    await page.waitForURL(/\/planner\/calendar$/);
    await page.reload(); await page.waitForSelector('.shell.collapsed');
    await page.click('button[aria-label="Expand sidebar"]');
    await page.waitForSelector('.shell:not(.collapsed)');
  });
  it('Home: named Home in the sidebar, with a live clock; no coloured dots after page names', async () => {
    await visit('/', '.home-clock');
    expect(await page.textContent('.nav > a[href="/"]')).toContain('Home');
    const t1 = await page.textContent('.home-clock');
    expect(t1).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    await expect.poll(() => page.textContent('.home-clock'), { timeout: 3000 }).not.toBe(t1);   // it ticks
    // no decorative dots by the greeting: the date line holds only the date and the clock
    expect(await page.$$eval('.home-hero .eyebrow > *', e => e.map(x => x.className))).toEqual(['home-clock num']);
    expect(await page.$$eval('.home-hero *', e => e.filter(x => { const c = getComputedStyle(x); return x.textContent === '' && c.borderRadius === '50%' && parseFloat(c.width) <= 10; }).length)).toBe(0);
    await visit('/finance/overview', '.page-head h1');
    expect(await page.$eval('.page-head h1', e => getComputedStyle(e, '::after').content)).toMatch(/^(none|normal)$/);
    expect(errors).toEqual([]);
  });
  it('the Overview greeting has room to breathe', async () => {
    await visit('/', 'h1.title-xl');
    const box = async (s: string) => (await page.locator(s).first().boundingBox())!;
    const date = await box('.page-head.hero .eyebrow'), h1 = await box('.page-head.hero h1'), p = await box('.page-head.hero .home-summary');
    expect(h1.y - (date.y + date.height)).toBeGreaterThanOrEqual(16);
    expect(p.y - (h1.y + h1.height)).toBeGreaterThanOrEqual(12);
  });
  it('glass tiles on a pure white page, with charcoal-navy text and the modern sans', async () => {
    await visit('/finance/overview', '.card .card-head');
    const card = await page.$eval('.card:has(.card-head)', e => { const c = getComputedStyle(e); return { radius: c.borderRadius, blur: c.backdropFilter || (c as any).webkitBackdropFilter, bg: c.backgroundColor }; });
    expect(card.radius).toBe('16px');
    expect(card.blur).toMatch(/blur\(18px\)/);
    expect(card.bg).toBe('rgba(255, 255, 255, 0.72)');
    expect(await page.$eval('html', e => getComputedStyle(e).backgroundColor)).toBe('rgb(255, 255, 255)');
    expect(await page.$eval('body', e => getComputedStyle(e).color)).toBe('rgb(35, 38, 58)');
    // the page and its titles stay white; the sidebar carries the one soft pink gradient
    expect(await page.evaluate(() => getComputedStyle(document.body, '::before').backgroundImage)).toBe('none');
    expect(await page.$eval('.page-head', e => getComputedStyle(e, '::before').backgroundImage)).toBe('none');
    expect(await page.$eval('.side', e => getComputedStyle(e).backgroundImage)).toMatch(/gradient/);
    expect(await page.$eval('.tabs button.on, .seg button.on', e => getComputedStyle(e).backgroundImage).catch(() => 'none')).toBe('none');
    expect(await page.$eval('h1', e => getComputedStyle(e).fontFamily)).toMatch(/^"?montserrat/i);
  });
  it('a Super Admin can try colours, see examples and a preview, save them, and go back', async () => {
    await visit('/settings?tab=brand', '.theme-row');
    expect(await page.locator('.theme-row').count()).toBe(7);
    expect(await page.locator('.theme-example').count()).toBe(7);
    expect(await page.locator('.theme-preview .tp').count()).toBe(1);
    const sage = page.locator('[data-theme-key="sage"] input.hex');
    await sage.fill('#AA3366');
    // the editor and its preview change straight away; the rest of the app waits for Save
    expect(await page.$eval('.theme-scope', e => getComputedStyle(e).getPropertyValue('--sage').trim())).toBe('#AA3366');
    expect(await page.$eval('html', e => getComputedStyle(e).getPropertyValue('--sage').trim())).toBe('#C9DCCB');
    await page.click('button:has-text("Save colours")');
    await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--sage').trim() === '#AA3366');
    await page.goto(base + '/');
    await page.waitForSelector('h1');
    expect(await page.$eval('html', e => getComputedStyle(e).getPropertyValue('--sage').trim())).toBe('#AA3366');
    await visit('/settings?tab=brand', '.theme-row');
    await page.click('button:has-text("Back to brand colours")');
    await page.click('button:has-text("Save colours")');
    await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--sage').trim() === '#C9DCCB');
    expect(errors).toEqual([]);
  });
  it('a Super Admin can open the key form for each app in Settings', async () => {
    await visit('/settings?tab=integrations', '.list-item');
    await page.click('button:has-text("Connect") >> nth=0');
    await page.waitForSelector('.key-form input');
    expect(errors).toEqual([]);
  });
});

describe('Content Studio', () => {
  // a real mouse drag can't scroll mid-drag, so send the drag events directly
  const drag = async (from: string, to: string) => {
    const dt = await page.evaluateHandle(() => new DataTransfer());
    await page.dispatchEvent(from, 'dragstart', { dataTransfer: dt });
    await page.dispatchEvent(to, 'dragover', { dataTransfer: dt });
    await page.dispatchEvent(to, 'drop', { dataTransfer: dt });
  };
  const data = async (id: string) => JSON.parse((await env.DB.prepare('SELECT data FROM records WHERE id = ?').bind(id).first<{ data: string }>())!.data);
  const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // the original feed preview widget, embedded beside the calendar
  const feed = () => page.frameLocator('.feed-frame iframe');
  const tiles = () => feed().locator('#grid .t');
  const calendar = async () => {
    await visit('/marketing/content?tab=calendar', '.feed-frame iframe');
    await feed().locator('#grid .t').first().waitFor();
    if (await page.isVisible('.seg button.on:has-text("List")')) await page.click('.icon-seg button:has-text("Calendar")');
    await page.click('.planner-filters .seg button:has-text("Month")');
  };

  it('opens on the Overview, with five tabs and no Grid tab', async () => {
    await visit('/marketing/content', '.primary-grid');
    expect(await page.textContent('h1')).toBe('Content Studio');
    expect(await page.$$eval('.tabs button', b => b.map(x => x.textContent))).toEqual(['Overview', 'Calendar', 'Ideas', 'Pillars', 'Reporting']);
    expect(await page.textContent('.tabs button.on')).toBe('Overview');
    expect(await page.textContent('.connect-card')).toContain('Connect Instagram');
    expect(await page.textContent('.upcoming')).toContain('Launch teaser');
    expect(await page.$$eval('.nav a', a => a.map(x => x.textContent))).not.toContain('Ideas');
  });
  it('old links to the grid and the ideas page land on the right tab', async () => {
    await visit('/marketing/grid', '.feed-frame');
    expect(page.url()).toContain('/marketing/content?tab=calendar');
    await visit('/marketing?tab=ideas', '.ideas-bar');
    expect(page.url()).toContain('/marketing/content?tab=ideas');
  });
  it('the planner and the original Instagram feed preview sit side by side, showing the same posts', async () => {
    await calendar();
    const plan = (await page.locator('.planner').boundingBox())!, box = (await page.locator('.feed-frame').boundingBox())!;
    expect(box.x).toBeGreaterThan(plan.x + plan.width - 1);
    expect(Math.abs(box.y - plan.y)).toBeLessThan(5);
    expect(box.width).toBeGreaterThanOrEqual(399);   // a little larger than before
    expect(box.width).toBeLessThan(plan.width);
    await expect.poll(() => tiles().count()).toBe(2);
    expect(await feed().locator(`#grid .t[data-id="${ids['Launch teaser']}"]`).count()).toBe(1);
    expect(await feed().locator(`#grid .t[data-id="${ids['Founder story']}"]`).count()).toBe(1);
    // the widget's own controls are all there: Refresh, Plan grid, Post and the three-dot menu with Settings
    for (const id of ['#bRefresh', '#bPlan', '#bReadyOut', '#bMenu']) expect(await feed().locator(id).count(), id).toBe(1);
    await feed().locator('#bMenu').click();
    expect(await feed().locator('#menu').textContent()).toContain('Settings');
    expect(await feed().locator('#menu').textContent()).toContain('Show highlights');
    // calendar cards: pillar colour, status dot, and published posts can't be dragged
    const card = page.locator(`.ev-card[data-id="posts:${ids['Launch teaser']}"]`);
    expect(await card.evaluate(e => getComputedStyle(e).getPropertyValue('--pc').trim())).toBe('#e8a5b5');
    expect(await card.locator('.sdot.pink').count()).toBe(1);
    expect(await page.getAttribute(`.ev-card[data-id="posts:${ids['Founder story']}"]`, 'draggable')).toBe('false');
    expect(await page.textContent('.unscheduled')).toContain('Gift guide idea');   // an undated post waits in Unscheduled Posts
    expect(await feed().locator(`#grid .t[data-id="${ids['Gift guide idea']}"]`).count()).toBe(0);   // and isn't in the feed
  });
  it('the calendar runs Monday to Sunday, by week, two weeks or month', async () => {
    await calendar();
    expect(await page.$$eval('.cal .dow', d => d.map(x => x.textContent))).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
    await page.click('.planner-filters .seg button:has-text("Week")');
    expect(await page.locator('.cal .day').count()).toBe(7);
    await page.click('.planner-filters .seg button:has-text("2 weeks")');
    expect(await page.locator('.cal .day').count()).toBe(14);
    await page.click('.planner-filters .seg button:has-text("Month")');
    expect(await page.locator('.cal .day').count()).toBeGreaterThanOrEqual(35);
  });
  it('Unscheduled Posts sits under the calendar: count, description, cards with format, pillar and description', async () => {
    await call(env, `/records/posts/${ids['Gift guide idea']}`, { method: 'PATCH', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format: 'carousel', brief: 'Ten gifts under £30.\nMore notes.' }) });
    await calendar();
    const sec = page.locator('.planner .unscheduled');
    expect(await sec.locator('.un-title').textContent()).toBe('Unscheduled Posts');
    expect(await sec.locator('.un-desc').textContent()).toBe('Content ready to be planned. Drag a post onto the calendar to assign a date.');
    const n = Number(await sec.locator('.un-count').textContent());
    expect(n).toBe(await sec.locator('.un-card').count());
    const card = sec.locator(`.un-card[data-id="${ids['Gift guide idea']}"]`);
    expect(await card.textContent()).toContain('Carousel');
    expect(await card.textContent()).toContain('Product');
    expect(await card.textContent()).toContain('Ten gifts under £30.');
    // the calendar sits above it, the feed stays on the right
    const cal = await page.locator('.planner .cal').boundingBox(), un = await sec.boundingBox(), side = await page.locator('.feed-frame').boundingBox();
    expect(un!.y).toBeGreaterThan(cal!.y + cal!.height - 1);
    expect(side!.x).toBeGreaterThan(un!.x + un!.width - 1);
    // filter by pillar, then collapse and expand
    await sec.locator('select[aria-label="Filter unscheduled posts by pillar"]').selectOption('Product');
    expect(await sec.locator('.un-card').count()).toBeGreaterThan(0);
    await sec.locator('select[aria-label="Filter unscheduled posts by pillar"]').selectOption('');
    await sec.locator('.un-toggle').click();
    expect(await sec.locator('.un-card').count()).toBe(0);
    await sec.locator('.un-toggle').click();
    await card.click();
    await page.waitForSelector('.drawer h2:has-text("Gift guide idea")');
    await page.click('.drawer [aria-label=Close]');
  });
  it('dragging an unscheduled post onto a day plans it, and the feed shows it at once', async () => {
    await calendar();
    const key = keyOf(new Date(Date.now() + 3 * 86400000));
    if (!(await page.$(`.cal .day[data-day="${key}"]`))) await page.click('button[aria-label="Next"]');
    const before = Number(await page.textContent('.unscheduled .un-count'));
    await drag(`.unscheduled .un-card[data-id="${ids['Gift guide idea']}"]`, `.cal .day[data-day="${key}"]`);
    await page.waitForSelector(`.cal .day[data-day="${key}"] .ev-card:has-text("Gift guide idea")`);
    await page.waitForSelector(`.unscheduled .un-card[data-id="${ids['Gift guide idea']}"]`, { state: 'detached' });
    expect(Number(await page.textContent('.unscheduled .un-count'))).toBe(before - 1);
    await expect.poll(() => tiles().count()).toBe(3);
    await expect.poll(async () => (await data(ids['Gift guide idea'])).status).toBe('planned');
    expect((await data(ids['Gift guide idea'])).date.slice(0, 10)).toBe(new Date(key + 'T18:00:00').toISOString().slice(0, 10));
  });
  it('dragging a post back to Unscheduled Posts takes its date off and keeps everything else', async () => {
    await calendar();
    if (!(await page.$(`.ev-card[data-id="posts:${ids['Gift guide idea']}"]`))) await page.click('button[aria-label="Next"]');
    const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM records WHERE collection = 'posts'").first<any>()).n;
    const n0 = await count();
    await drag(`.ev-card[data-id="posts:${ids['Gift guide idea']}"]`, '.unscheduled');
    await page.waitForSelector(`.unscheduled .un-card[data-id="${ids['Gift guide idea']}"]`);
    expect(await page.locator(`.ev-card[data-id="posts:${ids['Gift guide idea']}"]`).count()).toBe(0);
    await expect.poll(async () => (await data(ids['Gift guide idea'])).date ?? null).toBeNull();
    expect(await data(ids['Gift guide idea'])).toMatchObject({ status: 'unscheduled', title: 'Gift guide idea', pillar: 'Product', format: 'carousel', brief: 'Ten gifts under £30.\nMore notes.' });
    await expect.poll(() => tiles().count()).toBe(2);
    expect(await count()).toBe(n0);   // no copies
    // published posts can't be dragged off their day
    expect(await page.getAttribute(`.ev-card[data-id="posts:${ids['Founder story']}"]`, 'draggable')).toBe('false');
  });
  it('clicking a post in the feed opens the Instagram-style viewer; its menu duplicates and opens the post', async () => {
    const mk = async (title: string, d: number, extra: any = {}) => { const r = await call(env, '/records/posts', { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, status: 'planned', date: new Date(Date.now() + d * 86400000).toISOString(), platform: ['instagram'], format: 'carousel', ...extra }) }); return ((await r.json()) as any).id; };
    ids['Swap A'] = await mk('Swap A', 4, { caption: 'Three steps to glow #asani', pillar: 'Product' }); ids['Swap B'] = await mk('Swap B', 6);
    await calendar();
    await feed().locator(`#grid .t[data-id="${ids['Swap A']}"]`).click();
    const ov = feed().locator('#ov.open');
    await ov.waitFor();
    await ov.locator('.post').waitFor();                               // the Instagram mock-up first
    expect(await ov.locator('#vbtn').textContent()).toBe('View content');
    expect(await ov.textContent()).toContain('Three steps to glow');    // caption, with its hashtag
    // the whole post fits in the preview without scrolling
    const fits = await page.frameLocator('.feed-frame iframe').locator('body').evaluate(() => { const p = document.querySelector('#ov .post') as HTMLElement; return p.getBoundingClientRect().height <= window.innerHeight; });
    expect(fits).toBe(true);
    // and it is shown larger than the side panel: the viewer takes the whole window
    const vp = page.viewportSize()!;
    await expect.poll(async () => (await page.locator('.feed-frame iframe').boundingBox())!.width).toBeGreaterThanOrEqual(vp.width - 1);
    const postW = await feed().locator('#ov .post').evaluate(p => p.getBoundingClientRect().width);
    expect(postW).toBeGreaterThan(420);
    await page.screenshot({ path: '/tmp/claude-0/s/796917351034/scratchpad/feed-viewer.png' });
    await ov.locator('#vbtn').click();                                 // and the content view on request
    await ov.locator('.rawbox').waitFor();
    await ov.locator('#vbtn').click();
    await ov.locator('.post').waitFor();
    // three-dot menu: duplicate makes a separate post, the original isn't touched
    const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM records WHERE collection = 'posts' AND archived = 0").first<any>()).n;
    const n0 = await count();
    const original = await data(ids['Swap A']);
    await ov.locator('#pmore').click();
    await ov.locator('#pdup').click();
    await expect.poll(count).toBe(n0 + 1);
    const copy = await env.DB.prepare("SELECT id, data FROM records WHERE collection = 'posts' AND data LIKE ?").bind('%Swap A (copy)%').first<any>();
    expect(JSON.parse(copy.data)).toMatchObject({ caption: 'Three steps to glow #asani', pillar: 'Product', format: 'carousel', status: 'unscheduled' });
    expect(copy.id).not.toBe(ids['Swap A']);
    expect(await data(ids['Swap A'])).toEqual(original);
    // the page hears about it at once: the copy shows in Unscheduled Posts without a reload
    await page.waitForSelector(`.unscheduled .un-card[data-id="${copy.id}"]`);
    // "Open post" opens the post editor here
    await feed().locator(`#grid .t[data-id="${ids['Swap A']}"]`).click();
    await feed().locator('#ov.open #pmore').click();
    await feed().locator('#ov.open #popen').click();
    await page.waitForSelector('.drawer h2:has-text("Swap A")');
    await page.click('.drawer [aria-label=Close]');
    expect(errors).toEqual([]);
  });
  it('the feed refreshes when a post changes on the page', async () => {
    await calendar();
    const n = await tiles().count();
    // take a date off by dragging the post down to Unscheduled Posts: the feed drops it without a reload
    await drag(`.ev-card[data-id="posts:${ids['Swap B']}"]`, '.unscheduled');
    await expect.poll(() => tiles().count()).toBe(n - 1);
  });
  it('the list view has the same posts, sorts, filters, duplicates, marks published and deletes', async () => {
    await visit('/marketing/content?tab=calendar', '.planner');
    await page.click('.icon-seg button:has-text("List")');
    await page.click('.planner-filters .seg button:has-text("All dates")');
    await page.waitForSelector('.post-table');
    const titles = () => page.$$eval('.post-table tbody tr td:nth-child(2) b', b => b.map(x => x.textContent));
    expect(await titles()).toEqual(expect.arrayContaining(['Launch teaser', 'Founder story', 'Gift guide idea', 'Swap A']));
    await page.click('.th-sort:has-text("Post")');
    const asc = await titles();
    expect(asc).toEqual([...asc].sort((a, b) => a!.localeCompare(b!)));
    await page.selectOption('select[aria-label="Status filter"]', 'published');
    expect(await titles()).toEqual(['Founder story']);
    expect(await page.textContent('.post-table tbody')).toContain('Published');
    await page.selectOption('select[aria-label="Status filter"]', '');
    // duplicate
    await page.click(`tr[data-id="${ids['Launch teaser']}"] button[aria-label="Duplicate"]`);
    await expect.poll(titles).toContain('Launch teaser (copy)');   // a separate post, waiting in Unscheduled Posts
    // mark published: the date is recorded
    await page.click(`tr[data-id="${ids['Swap B']}"] button[aria-label="Mark as published"]`);
    await expect.poll(async () => (await data(ids['Swap B'])).published_at).toBeTruthy();
    expect((await data(ids['Swap B'])).status).toBe('published');
    // delete: archived, not erased
    page.once('dialog', d => d.accept());
    await page.click(`tr[data-id="${ids['Swap A']}"] button[aria-label="Delete"]`);
    await expect.poll(async () => (await env.DB.prepare('SELECT archived FROM records WHERE id = ?').bind(ids['Swap A']).first<any>()).archived).toBe(1);
    await expect.poll(titles).not.toContain('Swap A');
    // the calendar view is remembered as List
    await page.reload(); await page.waitForSelector('.post-table');
    await page.click('.icon-seg button:has-text("Calendar")');
    expect(errors).toEqual([]);
  });
  it('the feed panel folds away and stays folded', async () => {
    await calendar();
    await page.click('button[aria-label="Hide the feed preview"]');
    await page.waitForSelector('.feed-panel.closed');
    const wide = (await page.locator('.planner').boundingBox())!.width;
    await page.reload(); await page.waitForSelector('.feed-panel.closed');
    await page.click('button[aria-label="Show the Instagram feed preview"]');
    await page.waitForSelector('.feed-frame iframe');
    expect((await page.locator('.planner').boundingBox())!.width).toBeLessThan(wide - 200);
  });
  it('on a small screen the feed is a panel you open', async () => {
    const ctx = await browser.newContext({ viewport: { width: 820, height: 1000 } });
    await ctx.route(u => !u.href.startsWith(base), r => r.abort());
    await ctx.addCookies([{ name: 'asani_session', value: adminCookie.split('=')[1], url: base }]);
    const small = await ctx.newPage();
    await small.goto(base + '/marketing/content?tab=calendar');
    await small.waitForSelector('.feed-panel.closed');
    expect(await small.locator('.feed-frame iframe').count()).toBe(0);
    await small.click('button[aria-label="Show the Instagram feed preview"]');
    await small.waitForSelector('.feed-frame iframe');
    const side = (await small.locator('.feed-frame').boundingBox())!, plan = (await small.locator('.planner').boundingBox())!;
    expect(side.y + side.height).toBeLessThanOrEqual(plan.y + 1);
    await ctx.close();
  });
  it('a new post shows proper names, the publication date field and lets you upload or link the creative', async () => {
    await visit('/marketing/content?tab=calendar', '.planner');
    await page.click('button:has-text("New post")');
    await page.waitForSelector('.drawer');
    expect(errors).toEqual([]);
    const chips = await page.$$eval('.drawer .chip', c => c.map(x => x.textContent));
    expect(chips).toEqual(expect.arrayContaining(['Instagram', 'TikTok', 'YouTube', 'Pinterest']));
    expect(await page.locator('.drawer input[type=file][accept="image/*,video/*"]').count()).toBe(2);
    expect(await page.textContent('.drawer')).toContain('Published on');
    expect(await page.$$eval('.drawer select option', o => o.map(x => x.textContent))).toEqual(expect.arrayContaining(['Product', 'Behind the scenes']));
    await page.keyboard.press('Escape');
  });
  it('ideas: cards and a list, and “Make a post” adds an unscheduled post without typing it again', async () => {
    const r = await call(env, '/records/ideas', { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Mirror routine', hook: 'Three steps to glass skin', description: 'Morning light, bathroom mirror.', pillar: 'Education', format: 'reel', reference: 'https://example.com/r' }) });
    const idea = ((await r.json()) as any).id;
    await visit('/marketing/content?tab=ideas', '.idea-tile');
    const tile = page.locator(`.idea-tile[data-id="${idea}"]`);
    expect(await tile.textContent()).toContain('Three steps to glass skin');
    expect(await tile.textContent()).toContain('Reel');
    await page.click('.icon-seg button:has-text("List")');
    await page.waitForSelector(`tr[data-id="${idea}"]`);
    await page.click('.icon-seg button:has-text("Cards")');
    await tile.locator('button:has-text("Make a post")').click();
    expect(await page.locator('.modal input[type=date]').count()).toBe(0);   // it never schedules by itself
    await page.selectOption('.modal select[aria-label="Format"]', 'carousel');
    await page.click('.modal button:has-text("Create post")');
    await page.waitForSelector('.drawer');
    const post = await env.DB.prepare("SELECT id, data FROM records WHERE collection = 'posts' AND data LIKE ?").bind('%Mirror routine%').first<any>();
    expect(JSON.parse(post.data)).toMatchObject({ title: 'Mirror routine', caption: 'Three steps to glass skin', format: 'carousel', pillar: 'Education', status: 'unscheduled', idea });
    expect(JSON.parse(post.data).date).toBeUndefined();
    // give it a date in the editor and it moves to the calendar as Planned
    await page.fill('.drawer label.field:has-text("Scheduled date") input', `${keyOf(new Date(Date.now() + 8 * 86400000))}T18:00`);
    await page.click('.drawer footer .btn:has-text("Save changes")');
    await expect.poll(async () => JSON.parse((await env.DB.prepare('SELECT data FROM records WHERE id = ?').bind(post.id).first<any>()).data).status).toBe('planned');
    await page.keyboard.press('Escape');
    // made into a post, the idea leaves the Ideas tab; its record is kept and the post still points at it
    await page.waitForSelector(`.idea-tile[data-id="${idea}"]`, { state: 'detached' });
    expect((await env.DB.prepare('SELECT archived FROM records WHERE id = ?').bind(idea).first<any>()).archived).toBe(0);
    // and it's in the calendar and the feed
    await calendar();
    await expect.poll(() => feed().locator(`#grid .t[data-id="${post.id}"]`).count()).toBe(1);
  });
  it('ideas and unscheduled posts have a three-dot menu that duplicates them', async () => {
    await call(env, '/records/ideas', { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Ingredient spotlight', pillar: 'Education' }) });
    await visit('/marketing/content?tab=ideas', '.idea-tile');
    const n = await page.locator('.idea-tile').count();
    await page.locator('.idea-tile .more-btn').first().click();
    await page.click('.more-pop button:has-text("Duplicate")');
    await expect.poll(() => page.locator('.idea-tile').count()).toBe(n + 1);
    expect(await page.textContent('.idea-grid')).toContain('(copy)');
    // an unscheduled post
    await visit('/marketing/content?tab=calendar', '.unscheduled .un-card');
    const card = page.locator('.unscheduled .un-card').first();
    const title = (await card.locator('.un-name').textContent())!;
    const before = Number(await page.textContent('.unscheduled .un-count'));
    await card.hover();
    await card.locator('.more-btn').click();
    expect(await page.$$eval('.more-pop button', b => b.map(x => x.textContent))).toEqual(['Edit', 'Duplicate', 'Delete']);
    await page.click('.more-pop button:has-text("Duplicate")');
    await expect.poll(async () => Number(await page.textContent('.unscheduled .un-count'))).toBe(before + 1);
    expect(await page.textContent('.unscheduled')).toContain(`${title} (copy)`);
    expect(errors).toEqual([]);
  }, 60_000);
  it('pillars have their own tab: a quiet list, and each pillar opens its own page that saves', async () => {
    await visit('/marketing/content?tab=ideas', '.ideas-bar');
    await page.click('button:has-text("Content pillars")');            // the Ideas tab points to the Pillars tab
    await page.waitForSelector('.pillar-list .pillar-row');
    expect(page.url()).toContain('tab=pillars');
    const row = page.locator('.pillar-row').filter({ hasText: 'Community' });
    expect((await row.locator('.num').allTextContents())[0]).toBe('1');   // posts using it
    // understated: white rows, no coloured card washes
    expect(await row.evaluate(e => getComputedStyle(e).backgroundImage)).toBe('none');
    await row.click();
    await page.waitForSelector('.pillar-page');
    expect(page.url()).toMatch(/pillar=pil_community/);
    expect(await page.inputValue('input[aria-label="Pillar name"]')).toBe('Community');
    expect(await page.locator('.pillar-page input[type=color]').count()).toBe(1);
    expect(await page.textContent('.pillar-page')).toContain('Founder story');   // the posts that use it
    // a little square picture in line with the post's title, once it has a creative
    await env.DB.prepare("UPDATE records SET data = json_set(data, '$.asset', '/apple-touch-icon.png') WHERE collection = 'posts' AND json_extract(data, '$.title') = 'Founder story'").run();
    await page.reload(); await page.waitForSelector('.pillar-page');
    const thumb = page.locator('.pp-item:has-text("Founder story") img.pp-thumb');
    await thumb.waitFor();
    const tb = (await thumb.boundingBox())!, tt = (await page.locator('.pp-item:has-text("Founder story") .pp-item-t').boundingBox())!;
    expect(Math.round(tb.width)).toBe(Math.round(tb.height));
    expect(tb.x).toBeLessThan(tt.x);                                      // beside the title, not above it
    // the post editor shows the creative as a small 4:5 preview
    await page.click('.pp-item:has-text("Founder story")');
    const prev = page.locator('.drawer .media-field .media-preview').first();
    await prev.waitFor();
    const pb = (await prev.boundingBox())!;
    expect(pb.width).toBeLessThanOrEqual(170);
    expect(pb.height / pb.width).toBeCloseTo(1.25, 1);
    await page.keyboard.press('Escape');
    await page.waitForSelector('.drawer', { state: 'detached' });
    await page.locator('label:has-text("Description") textarea').fill('Our people and their routines.');
    await page.locator('label:has-text("Guidelines") textarea').fill('Real customers, natural light.\nNo stock photos.');
    await page.locator('input[aria-label="Pillar name"]').fill('Our community');
    await page.click('button:has-text("Save pillar")');
    await expect.poll(async () => (await data(ids['Founder story'])).pillar).toBe('Our community');
    // it persists: reload and it's all still there, and the list shows the description
    await page.reload(); await page.waitForSelector('.pillar-page');
    expect(await page.inputValue('label:has-text("Description") textarea')).toBe('Our people and their routines.');
    expect(await page.inputValue('label:has-text("Guidelines") textarea')).toBe('Real customers, natural light.\nNo stock photos.');
    await page.click('button:has-text("All pillars")');
    await page.waitForSelector('.pillar-list');
    expect(await page.textContent('.pillar-row:has-text("Our community")')).toContain('Our people and their routines.');
    // a new pillar starts on its own page
    await page.click('button:has-text("Add a pillar")');
    await page.waitForSelector('.pillar-page');
    await page.locator('input[aria-label="Pillar name"]').fill('Rituals');
    await page.locator('label:has-text("Goal") textarea').fill('Show the routine');
    await page.click('button:has-text("Add pillar")');
    await page.waitForURL(/pillar=pil_/);
    await page.click('button:has-text("All pillars")');
    await page.waitForSelector('.pillar-row:has-text("Rituals")');
    // and pillars aren't part of the feed preview
    await visit('/marketing/content?tab=calendar', '.feed-frame iframe');
    await page.frameLocator('.feed-frame iframe').locator('#bMenu').click();
    expect(await page.frameLocator('.feed-frame iframe').locator('#menu').textContent()).not.toContain('Content map');
    expect(errors).toEqual([]);
  });
  it('reporting asks for Instagram rather than showing made-up numbers', async () => {
    await visit('/marketing/content?tab=reporting', '.connect-card');
    expect(await page.$('.primary-grid')).toBeNull();
  });
  it('with Instagram connected: real numbers, unavailable ones labelled, and a branded PDF report', async () => {
    // a synced account, as the sync leaves it (no calls to Instagram from the browser test)
    const { ensureTables } = await import('../functions/_lib/instagram');
    await ensureTables(env);
    const day = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('instagram_account', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify({
      user_id: '1', username: 'asanibeauty', name: 'Aṣani', picture: null, account_type: 'BUSINESS', followers: 1240, follows: 200, media_count: 2,
      connected_at: new Date(Date.now() - 40 * 86400000).toISOString(), connected_by: 'x', token_expires_at: new Date(Date.now() + 50 * 86400000).toISOString(), unsupported: ['website_clicks'], unsupported_checked_at: new Date().toISOString() })).run();
    await env.DB.prepare("INSERT INTO integration_status (provider, last_sync) VALUES ('instagram', ?) ON CONFLICT(provider) DO UPDATE SET last_sync = excluded.last_sync, last_error = NULL").bind(new Date().toISOString()).run();
    for (let n = 0; n <= 35; n++) await env.DB.prepare('INSERT OR REPLACE INTO ig_daily (day, followers, metrics, updated_at) VALUES (?,?,?,?)')
      .bind(day(n), 1240 - n * 2, JSON.stringify({ reach: 300 + n, views: 800, likes: 40, comments: 5, shares: 3, saves: 7, accounts_engaged: 30, profile_views: 20, _done: 1 }), new Date().toISOString()).run();
    const media = [
      // id, planner post, caption, type, product type, days ago, likes, comments, insights
      ['m9', ids['Founder story'], 'Founder story', 'VIDEO', 'REELS', 1, 80, 8, { reach: 900, total_interactions: 120, likes: 80, comments: 8, shares: 14, saved: 9 }],
      ['m10', null, 'Glow routine carousel\nmore', 'CAROUSEL_ALBUM', 'FEED', 3, 60, 4, { reach: 700, likes: 60, comments: 4, shares: 0, saved: 21 }],
      ['m11', null, 'Body oil close-up', 'IMAGE', 'FEED', 5, 30, 2, { reach: 400, likes: 30, comments: 2, shares: 2, saved: 3 }],
      ['m12', null, 'Old static, no insights', 'IMAGE', 'FEED', 6, 12, 1, {}],
    ] as const;
    for (const [id, post, caption, type, product, ago, likes, comments, ins] of media)
      await env.DB.prepare('INSERT OR REPLACE INTO ig_media (id, post_id, caption, media_type, product_type, media_url, permalink, timestamp, like_count, comments_count, insights, insights_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, post, caption, type, product, null, `https://www.instagram.com/p/${id}/`, new Date(Date.now() - ago * 86400000).toISOString(), likes, comments, JSON.stringify(ins), new Date().toISOString(), new Date().toISOString()).run();

    // Overview: the daily command centre
    await visit('/marketing/content', '.studio-ov .primary-grid');
    await page.waitForSelector('.conn-chip:has-text("@asanibeauty")');
    expect(await page.$$eval('.studio-ov .pm-label', l => l.map(x => x.textContent))).toEqual(['Followers', 'Shares', 'Saves', 'Posts published']);
    await page.waitForSelector('.studio-ov [data-metric="shares"] .pm-value:has-text("9")');
    expect(await page.textContent('.studio-ov [data-metric="followers"]')).toContain('1,240');
    expect(await page.textContent('.studio-ov [data-metric="shares"] .pm-value')).toBe('90');   // 3 a day for 30 days
    // posts published comes from the planner's records, not from Instagram
    const { results: planner } = await env.DB.prepare("SELECT data FROM records WHERE collection = 'posts' AND archived = 0").all<{ data: string }>();
    const since = new Date(new Date().setHours(0, 0, 0, 0) - 30 * 86400000);
    const pub = planner.map(r => JSON.parse(r.data)).filter(p => p.status === 'published' && p.published_at && new Date(p.published_at) >= since).length;
    expect(await page.textContent('.studio-ov [data-metric="published"] .pm-value')).toBe(String(pub));
    expect(await page.locator('.act-chart .act-col').count()).toBe(7);
    expect(await page.textContent('.act-col.today')).toContain('Today');
    expect(await page.textContent('.coming-list')).toContain('Launch teaser');
    // top three: shares first, and only posts with figures
    await page.waitForSelector('.top-list li');
    expect(await page.$$eval('.top-list .top-cap', l => l.map(x => x.textContent))).toEqual(['Founder story', 'Body oil close-up', 'Glow routine carousel']);
    expect(await page.textContent('.insights')).toBeTruthy();
    // opening an upcoming post opens its editor
    await page.click('.coming-list button:has-text("Launch teaser")');
    await page.waitForSelector('.drawer h2:has-text("Launch teaser")');
    await page.click('.drawer [aria-label=Close]');

    // Reporting: shares, saves, comments, likes lead
    await visit('/marketing/content?tab=reporting', '.reporting .primary-grid');
    expect(await page.$$eval('.reporting .pm-label', l => l.map(x => x.textContent))).toEqual(['Shares', 'Saves', 'Comments', 'Likes']);
    expect(await page.textContent('.reporting [data-metric="shares"] .pm-value')).toBe('90');
    expect(await page.textContent('.gstats')).toContain('Accounts reached');
    expect(await page.textContent('.gstats')).toContain('Not available');                 // website clicks: unavailable, not 0
    expect(await page.locator('svg[aria-label^="Followers by day"]').count()).toBe(1);
    expect(await page.locator('svg[aria-label^="Accounts reached by day"]').count()).toBe(1);
    expect(await page.locator('svg[aria-label^="Views by day"]').count()).toBe(1);
    // posts sortable by each key metric; a post without the figure shows a dash, never 0
    const posts = '.best-card[data-list="Posts"]';
    expect(await page.$$eval(`${posts} .bp-title`, l => l.map(x => x.textContent))).toEqual(['Body oil close-up', 'Glow routine carousel', 'Old static, no insights']);
    await page.click(`${posts} .metric-tabs button:has-text("Saves")`);
    expect(await page.textContent(`${posts} .bp-row.top`)).toContain('Glow routine carousel');
    expect(await page.textContent(`${posts} .bp-row:has-text("Old static") .bp-m.on`)).toContain('—');
    expect(await page.textContent('.best-card[data-list="Reels"]')).toContain('Founder story');
    // the cards fill the whole row, however many there are
    for (const grid of await page.locator('.reporting .best-grid').all()) {
      const g = (await grid.boundingBox())!;
      const cards = await grid.locator(':scope > *').evaluateAll(els => els.map(e => e.getBoundingClientRect()).map(r => ({ l: r.left, r: r.right, t: r.top })));
      const top = Math.min(...cards.map(c => c.t)), row = cards.filter(c => Math.abs(c.t - top) < 2);
      expect(Math.max(...row.map(c => c.r)) - Math.min(...row.map(c => c.l))).toBeGreaterThan(g.width - 2);
    }
    // formats compared; the pillar only from the matched post
    expect(await page.textContent('[data-compare="By format"]')).toContain('Reel');
    expect(await page.textContent('[data-compare="By content pillar"]')).toMatch(/community/i);
    expect(await page.textContent('[data-compare="By content pillar"]')).toContain('aren’t matched');
    await page.click('.report-bar .seg button:has-text("7 days")');
    await page.waitForSelector('.reporting:not(.is-loading) .primary-grid');
    await page.waitForFunction(() => document.querySelector('.reporting [data-metric="shares"] .pm-value')?.textContent === '21');
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('button:has-text("Generate report")')]);
    expect(download.suggestedFilename()).toMatch(/^asani-instagram-report-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.pdf$/);
    const bytes = readFileSync((await download.path())!);
    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(3000);
    expect(errors).toEqual([]);
    // the full feed preview widget still opens on its own
    await visit('/feed/', '#grid .t');
  });
});

describe('Campaigns', () => {
  const shots = '/tmp/claude-0/s/796917351034/scratchpad';
  const drag = async (from: string, to: string) => {
    const dt = await page.evaluateHandle(() => new DataTransfer());
    await page.dispatchEvent(from, 'dragstart', { dataTransfer: dt });
    await page.dispatchEvent(to, 'dragover', { dataTransfer: dt });
    await page.dispatchEvent(to, 'drop', { dataTransfer: dt });
  };
  const data = async (id: string) => JSON.parse((await env.DB.prepare('SELECT data FROM records WHERE id = ?').bind(id).first<{ data: string }>())!.data);
  const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
  let camp = '';
  beforeAll(async () => {
    // a campaign saved before the redesign, with the old "live" stage
    await env.DB.prepare("INSERT INTO records (id, collection, data, created_by, updated_by) SELECT 'camp_spring', 'campaigns', ?, id, id FROM users LIMIT 1")
      .bind(JSON.stringify({ name: 'Spring glow', status: 'live', start: day(-3), end: day(10), type: 'Seasonal', budget: 500, objective: 'Grow the body oil range' })).run();
    camp = 'camp_spring';
  });

  it('lists campaigns with counts, a sortable table and a board', async () => {
    await visit('/marketing/campaigns', '.camp-table');
    expect(await page.textContent('h1')).toBe('Campaigns');
    expect(await page.textContent('.camp-head p')).toBe('Plan, organise and track everything happening across Aṣani.');
    expect(await page.textContent('.camp-counts')).toContain('1 Active');
    expect(await page.$$eval('.camp-table th', t => t.map(x => x.textContent))).toEqual(['Campaign', 'Type', 'Status', 'Start', 'End', 'Progress', 'Outstanding']);
    expect(await page.textContent('.camp-table tbody tr')).toContain('Spring glow');
    expect(await page.textContent('.camp-table tbody tr')).toContain('Active');
    await page.click('.camp-table th button:has-text("Campaign")');
    await page.click('.icon-seg button:has-text("Board")');
    expect(await page.$$eval('.cb-col h4', h => h.map(x => x.textContent!.replace(/\d+$/, '')))).toEqual(['Planning', 'Upcoming', 'Active', 'Completed']);
    await drag('.cb-col[data-stage="active"] .cb-card', '.cb-col[data-stage="completed"]');
    await expect.poll(async () => (await data(camp)).status).toBe('completed');
    await page.waitForSelector('.cb-col[data-stage="completed"] .cb-card');
    await drag('.cb-col[data-stage="completed"] .cb-card', '.cb-col[data-stage="active"]');
    await expect.poll(async () => (await data(camp)).status).toBe('active');
    await page.click('.icon-seg button:has-text("Table")');
    expect(errors).toEqual([]);
  });

  it('creates a campaign from just a name and opens its workspace', async () => {
    await visit('/marketing/campaigns', '.camp-table');
    await page.click('.camp-head button:has-text("New campaign")');
    await page.fill('.camp-form label.field:has-text("Campaign name") input', 'Holiday gift sets');
    await page.click('.camp-form button[type=submit]');
    await page.waitForSelector('.cw-head h1');
    expect(await page.textContent('.cw-head h1')).toBe('Holiday gift sets');
    expect(page.url()).toMatch(/\/marketing\/campaigns\/camp_/);
    expect(await page.$$eval('.tabs button', b => b.map(x => x.textContent))).toEqual(['Overview', 'Activity', 'Results']);
    // the New menu and old links open the same form
    await visit('/marketing/campaigns?new=1', '.camp-form');
    expect(errors).toEqual([]);
  });

  it('shows everything linked to the campaign in one dated list, scheduled posts included, and opens the real records', async () => {
    const owner = await env.DB.prepare('SELECT id FROM users LIMIT 1').first<{ id: string }>();
    const put = (id: string, collection: string, d: any) => env.DB.prepare('INSERT INTO records (id, collection, data, created_by, updated_by) VALUES (?, ?, ?, ?, ?)')
      .bind(id, collection, JSON.stringify(d), owner!.id, owner!.id).run();
    // a scheduled Content Studio post, an email send and an influencer, all made elsewhere and naming the campaign
    await put('post_spring1', 'posts', { title: 'Body oil reveal', status: 'scheduled', date: `${day(2)}T09:00:00.000Z`, image: '/apple-touch-icon.png', campaign: camp, platform: ['instagram'] });
    await put('crm_spring1', 'crm', { name: 'Spring glow launch email', channel: 'email', status: 'scheduled', send_at: `${day(4)}T08:00:00.000Z`, campaign: camp });
    await put('cr_spring1', 'creators', { name: 'Tara Tones', status: 'gifted', campaign: camp });
    // the old Touchpoints and Timeline addresses land on Activity
    await visit(`/marketing/campaigns/${camp}/touchpoints`, '.act-card');
    expect(page.url()).toMatch(/\/activity$/);
    expect(await page.textContent('.tabs button.on')).toMatch(/^Activity/);
    const post = '.act-row[data-key="posts:post_spring1"]';
    expect(await page.textContent(post)).toContain('Body oil reveal');
    expect(await page.textContent(post)).toContain('Scheduled');
    expect(await page.getAttribute(`${post} img.act-thumb`, 'src')).toBe('/apple-touch-icon.png');
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.screenshot({ path: `${shots}/campaign-activity.png`, fullPage: true });
    expect(await page.textContent('.act-row[data-key="crm:crm_spring1"]')).toContain('Spring glow launch email');
    expect(await page.textContent('.act-card')).toContain('Tara Tones');
    expect(await page.textContent('.act-card')).toContain('Campaign starts');
    expect(await page.locator('.act-today').count()).toBe(1);
    // in date order: the post (in 2 days) before the email (in 4)
    const keys = await page.$$eval('.act-row', r => r.map(x => x.getAttribute('data-key')));
    expect(keys.indexOf('posts:post_spring1')).toBeLessThan(keys.indexOf('crm:crm_spring1'));
    // channel filters
    await page.click('.act-filters .chip[data-group="email"]');
    expect(await page.locator('.act-row').count()).toBe(1);
    await page.click('.act-filters .chip:has-text("All")');
    // opening an item opens its own record, not a copy
    await page.click(`${post} .act-open`);
    await page.waitForSelector('.drawer h2:has-text("Body oil reveal")');
    await page.click('.drawer [aria-label=Close]');
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM records WHERE collection = 'posts' AND json_extract(data, '$.title') = 'Body oil reveal'").first<{ n: number }>())!.n).toBe(1);
    // costs on the post, with the actual recorded in Finance
    await page.click(`${post} [aria-label^="Costs for"]`);
    await page.fill('.cost-modal label.field:has-text("Estimated") input', '120');
    await page.fill('.cost-modal label.field:has-text("Actual cost") input', '95');
    await page.check('.cost-modal label.check:has-text("Record the actual cost in Finance") input');
    await page.click('.cost-modal button:has-text("Save")');
    await page.waitForSelector(`${post} .act-cost:has-text("£95")`);
    const exp = await env.DB.prepare("SELECT data FROM records WHERE collection = 'expenses' AND json_extract(data, '$.campaign') = ? AND json_extract(data, '$.amount') = 95").bind(camp).first<{ data: string }>();
    expect(exp).toBeTruthy();
    expect(await page.textContent(`${post} .act-cost`)).toContain('Finance');
    expect(errors).toEqual([]);
  });

  it('the description box shows a picture from a linked post, and the cover can be changed in the details', async () => {
    const up = async (name: string) => { const f = new FormData(); f.append('file', new File([PNG()], name, { type: 'image/png' })); return ((await (await call(env, '/files', { method: 'POST', body: f, cookie: adminCookie })).json()) as any).url as string; };
    const a = await up('glow-a.png'), b = await up('glow-b.png');
    for (const [t, img] of [['Glow reel', a], ['Glow carousel', b]]) await call(env, '/records/posts', { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: t, campaign: camp, status: 'draft', platform: ['instagram'], image: img }) });
    await visit(`/marketing/campaigns/${camp}`, '.ov-about .ov-cover');
    const first = await page.getAttribute('.ov-about .ov-cover', 'src');
    expect(first).toBeTruthy();   // a picture from one of its posts
    await page.click('.cw-head button:has-text("Edit details")');
    await page.waitForSelector('.cover-pick .cover-opt');
    expect(await page.locator('.cover-pick .cover-opt').count()).toBeGreaterThanOrEqual(2);
    const other = first === a ? b : a;
    await page.click(`.cover-opt:has(img[src="${other}"])`);
    await page.click('.camp-form button:has-text("Save changes")');
    await expect.poll(async () => ((await (await call(env, `/records/campaigns/${camp}`, { cookie: adminCookie })).json()) as any).cover).toBe(other);
    await page.waitForSelector(`.ov-about .ov-cover[src="${other}"]`);
    expect(errors).toEqual([]);
  });

  it('adds a manual activity that can become a Planner task and a post, linked rather than copied', async () => {
    await visit(`/marketing/campaigns/${camp}/activity`, '.act-card');
    await page.click('.act-bar button:has-text("Add")');
    await page.click('.pop-menu button:has-text("Activity")');
    await page.fill('.drawer label.field:has-text("Title") input', 'Launch reel');
    await page.selectOption('.drawer label.field:has-text("Channel") select', 'Social media');
    await page.fill('.drawer label.field:has-text("Due / scheduled") input', `${day(1)}T10:00`);
    await page.click('.drawer footer .btn:has-text("Add activity")');
    const row = '.act-row:has-text("Launch reel")';
    await page.waitForSelector(row);
    const tp = await env.DB.prepare("SELECT id FROM records WHERE collection = 'touchpoints' AND json_extract(data, '$.title') = 'Launch reel'").first<{ id: string }>();
    await page.click(`${row} [aria-label^="More for"]`);
    await page.click('.pop-menu button:has-text("Planner task")');
    await expect.poll(async () => (await data(tp!.id)).task).toBeTruthy();
    const t = await data(tp!.id);
    expect((await data(t.task)).campaign).toBe(camp);
    // ticking it off completes the task too
    await page.click(`${row} .tp-check`);
    await expect.poll(async () => (await data(t.task)).status).toBe('completed');
    await page.waitForSelector(`${row}.done`);
    // duplicate, then delete the copy
    await page.click(`${row} [aria-label^="More for"]`);
    await page.click('.pop-menu button:has-text("Duplicate")');
    await page.waitForSelector('.act-row:has-text("Launch reel (copy)")');
    page.once('dialog', d => d.accept());
    await page.click('.act-row:has-text("Launch reel (copy)") [aria-label^="More for"]');
    await page.click('.pop-menu button:has-text("Delete")');
    await page.waitForSelector('.act-row:has-text("Launch reel (copy)")', { state: 'detached' });
    // starting a post links it, and the list then shows the post itself (once)
    await page.click(`${row} [aria-label^="More for"]`);
    await page.click('.pop-menu button:has-text("Start post")');
    await page.waitForSelector('.drawer h2:has-text("Launch reel")');
    await page.click('.drawer [aria-label=Close]');
    await expect.poll(async () => (await data(tp!.id)).post).toBeTruthy();
    await page.waitForSelector(`.act-row[data-key="posts:${(await data(tp!.id)).post}"]`);
    expect(await page.locator('.act-row:has-text("Launch reel")').count()).toBe(1);
    // channels can be edited
    await page.click('.act-bar button:has-text("Add")');
    await page.click('.pop-menu button:has-text("Edit channels")');
    await page.waitForSelector('.pillar-editor h2:has-text("Channels")');
    await page.click('.pillar-editor button:has-text("Cancel")');
    expect(errors).toEqual([]);
  });

  it('keeps the overview to a snapshot: description, progress, budget, coming up and recent activity', async () => {
    await env.DB.prepare("UPDATE records SET data = json_set(data, '$.description', 'Our spring body oil push') WHERE id = ?").bind(camp).run();
    await visit(`/marketing/campaigns/${camp}`, '.prog-big');
    expect(await page.textContent('.tabs button.on')).toBe('Overview');
    expect(await page.textContent('.ov-about')).toContain('Our spring body oil push');
    const budget = await page.textContent('.ov-budget');
    expect(budget).toContain('Estimated');
    expect(budget).toContain('Remaining');
    expect(budget).toContain('£500');
    expect(budget).toContain('£95');      // the cost recorded on the post
    expect(await page.textContent('.ov-progress')).toMatch(/Activities/);
    expect(await page.textContent('.ov-upcoming')).toContain('Body oil reveal');
    expect(await page.locator('.linked-grid').count()).toBe(0);
    await page.screenshot({ path: `${shots}/campaign-overview.png`, fullPage: true });
    await page.click('.ov-upcoming .up-row:has-text("Body oil reveal")');
    await page.waitForSelector('.drawer h2:has-text("Body oil reveal")');
    await page.click('.drawer [aria-label=Close]');
    expect(errors).toEqual([]);
  });

  it('shows results as a dashboard, keeps attributed revenue apart from the store, and saves what you enter', async () => {
    await visit(`/marketing/campaigns/${camp}/results`, '.res-kpis');
    await page.waitForSelector('.res-rev:has-text("Shopify isn’t connected")');
    expect(await page.textContent('.res-kpi[data-metric=store]')).toContain('Shopify isn’t connected');
    expect(await page.textContent('.res-ch[data-channel=paid]')).toContain('Connect Meta Ads');
    expect(await page.textContent('.res-rev')).not.toContain('discount');
    expect(await page.textContent('.res-kpi[data-metric=spend]')).toContain('£95');
    expect(await page.textContent('.res-kpi[data-metric=revenue]')).toContain('–');
    expect(await page.textContent('.res-channels')).toContain('Email & SMS');
    expect(await page.textContent('.res-channels')).toContain('Influencer & PR');
    // Meta Ads, Social, Email & SMS and Influencer & PR sit in two rows of two
    const boxes = await page.$$eval('.res-channels > .res-ch', e => e.map(x => { const b = x.getBoundingClientRect(); return [Math.round(b.x), Math.round(b.y)]; }));
    expect(boxes).toHaveLength(4);
    expect(new Set(boxes.map(b => b[1])).size).toBe(2); expect(new Set(boxes.map(b => b[0])).size).toBe(2);
    await page.click('.res-intro button:has-text("Enter figures")');
    await page.fill('.res-inputs label.field:has-text("Attributed revenue") input', '2000');
    await page.fill('.res-inputs label.field:has-text("Total expenditure") input', '500');
    await page.fill('.res-inputs label.field:has-text("Reach") input', '12000');
    await page.fill('label.field:has-text("What worked") textarea', 'Reels with the founder');
    await page.click('.figures-modal button:has-text("Save")');
    await expect.poll(async () => (await data(camp)).r_revenue).toBe(2000);
    expect((await data(camp)).r_worked).toBe('Reels with the founder');
    await page.waitForSelector('.res-kpi[data-metric=roas]:has-text("4×")');
    expect(await page.textContent('.res-kpi[data-metric=roi]')).toContain('+300%');
    expect(await page.textContent('.res-kpi[data-metric=revenue]')).toContain('Entered');
    expect(await page.textContent('.mini-fig[data-metric=reach]')).toContain('12,000');
    expect(await page.textContent('.res-notes-view')).toContain('Reels with the founder');
    await page.screenshot({ path: `${shots}/campaign-results.png`, fullPage: true });
    expect(errors).toEqual([]);
  });

  it('a campaign task in the Planner links back to its campaign', async () => {
    const t = (await data(camp)) && await env.DB.prepare("SELECT id FROM records WHERE collection = 'tasks' AND json_extract(data, '$.campaign') = ?").bind(camp).first<{ id: string }>();
    await visit('/planner/tasks', 'h1');
    await page.evaluate(() => 0);
    const r = await call(env, `/records/tasks/${t!.id}`, { cookie: adminCookie });
    expect(((await r.json()) as any).title).toBe('Launch reel');
    await page.waitForSelector('.tk-filters');
    await page.selectOption('.tk-filters select[aria-label="Status"]', 'completed');   // it was ticked off above; the list shows open tasks first
    await page.click('.tk .tk-title:text-is("Launch reel")');
    await page.click('.drawer .open-campaign');
    await page.waitForSelector('.cw-head h1:has-text("Spring glow")');
    await page.evaluate(() => localStorage.removeItem('asani.tasks.status'));   // the filter is remembered; put it back
    expect(errors).toEqual([]);
  });
});

describe('Top bar', () => {
  it('notifications: grouped by day, one click marks one read, Read all and Clear all', async () => {
    await env.DB.prepare('DELETE FROM notifications WHERE user_id = ?').bind(adminId).run();
    await env.DB.prepare("DELETE FROM notification_state WHERE user_id = ?").bind(adminId).run().catch(() => {});
    for (const [t, at] of [['Older brief for you', new Date(Date.now() - 3 * 86400000).toISOString()], ['Shoot plan for you', new Date().toISOString()], ['Caption for you', new Date().toISOString()]])
      await env.DB.prepare("INSERT INTO notifications (user_id, kind, title, created_at) VALUES (?, 'assigned', ?, ?)").bind(adminId, t, at).run();
    await visit('/', '.icon-btn[aria-label=Notifications]');
    await page.click('.icon-btn[aria-label=Notifications]');
    await page.waitForSelector('.pop.notes .note');
    const days = await page.$$eval('.notes-day', d => d.map(x => x.textContent));
    expect(days[0]).toBe('Today');
    expect(days.length).toBeGreaterThanOrEqual(2);
    expect(await page.locator('.note.unread').count()).toBeGreaterThanOrEqual(3);
    await page.locator('.pop.notes').screenshot({ path: '/tmp/claude-0/s/796917351034/scratchpad/notifications.png' });
    const before = await page.locator('.note.unread').count();
    await page.click('.note:has-text("Shoot plan for you")');
    await page.click('.icon-btn[aria-label=Notifications]');
    await page.waitForSelector('.note.read:has-text("Shoot plan for you")');
    expect(await page.locator('.note.unread').count()).toBe(before - 1);
    expect(await page.locator('.note.unread:has-text("Caption for you")').count()).toBe(1);
    await page.click('.notes-act:has-text("Read all")');
    await expect.poll(() => page.locator('.note.unread').count()).toBe(0);
    await expect.poll(async () => (await env.DB.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND read_at IS NULL').bind(adminId).first<any>()).n).toBe(0);
    await page.click('.notes-act:has-text("Clear all")');
    await page.waitForSelector('.pop.notes p:has-text("All quiet")');
    await page.reload(); await page.waitForSelector('.icon-btn[aria-label=Notifications]');
    await page.click('.icon-btn[aria-label=Notifications]');
    await page.waitForSelector('.pop.notes p:has-text("All quiet")');
    expect(errors).toEqual([]);
  });

  it('the name menu has no People + permissions, and Home has a house icon', async () => {
    await visit('/', '.icon-btn[aria-label="Profile and settings"]');
    await page.click('.icon-btn[aria-label="Profile and settings"]');
    await page.waitForSelector('.pop.menu a:has-text("Settings")');
    expect(await page.locator('.pop.menu:has-text("People + permissions")').count()).toBe(0);
    expect(await page.locator('.pop.menu button:has-text("Sign out")').count()).toBe(1);
    await page.keyboard.press('Escape');
    const home = await page.locator('.side a:has-text("Home") svg path').first().getAttribute('d');
    expect(home).toBe('M4 10.5 12 4l8 6.5');
  });
});

describe('Instagram setup guidance', () => {
  it('explains Unified login and asks for its Configuration ID', async () => {
    await visit('/settings?tab=integrations', '.list-item');
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('.list-item', { has: page.locator('b', { hasText: /^Instagram$/ }) }).locator('button', { hasText: /^(Connect|Edit keys)$/ }).click();
    await page.waitForSelector('.key-form input');
    const form = await page.textContent('.key-form');
    expect(form).toContain('API setup with Unified login');
    expect(form).toContain('Configuration ID');
    expect(form).toContain('instagram_basic and instagram_manage_insights');
    expect(await page.isVisible('.key-form label.field:has-text("Configuration ID") input')).toBe(true);
    // once keys are saved but the sign-in hasn't worked, the likely cause is shown next to Connect Instagram
    await call(env, '/instagram/disconnect', { method: 'POST', cookie: adminCookie }); // an earlier test may have connected one
    const saved = await call(env, '/admin/integrations/instagram/keys', { method: 'PUT', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: { INSTAGRAM_APP_ID: '123456', INSTAGRAM_APP_SECRET: 'app-secret-value' } }) });
    expect(saved.status).toBe(200);
    await visit('/settings?tab=integrations', '.list-item');
    expect(await page.textContent('.ig-tip')).toContain('Invalid platform app');
    expect(await page.isVisible('a:has-text("Connect Instagram")')).toBe(true);
    await call(env, '/admin/integrations/instagram/keys', { method: 'DELETE', cookie: adminCookie });
  });
});


describe('Email & SMS, Influencer & PR, Brand Library', () => {
  it('Email & SMS asks for Klaviyo rather than showing numbers, and keeps the send plan', async () => {
    await visit('/marketing/email', '.email-sms');
    expect(await page.textContent('.email-sms')).toContain('Klaviyo isn’t connected');
    expect(await page.locator('.report-bar .seg button').allTextContents()).toEqual(['7 days', '30 days', '90 days', 'This month', 'Last month', 'Custom']);
    // the send plan opens on a calendar like Content Studio's; the board and table are still there
    const when = new Date(); when.setHours(10, 0, 0, 0);
    const send = await (await call(env, '/records/crm', { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Gift guide email', channel: 'email', status: 'design', send_at: when.toISOString(), creative: 'https://www.figma.com/design/abc/Gift-guide' }) })).json() as any;
    await page.click('.seg button:has-text("Send plan")');
    await page.waitForSelector('.send-plan .cal');
    expect(await page.textContent('.send-plan .icon-seg button.on')).toContain('Calendar');
    const card = page.locator(`.send-plan .ev-card[data-id="crm:${send.id}"]`);
    expect(await card.textContent()).toContain('Email · Design');
    await card.click();
    await page.waitForSelector('.drawer h2:has-text("Gift guide email")');
    expect(await page.inputValue('.drawer .media-field input.input[placeholder^="Paste the Figma link"]')).toContain('figma.com');
    await page.click('.drawer [aria-label=Close]');
    await page.click('.send-plan .icon-seg button:has-text("Board")');
    await page.waitForSelector('.board');
    await page.click('.send-plan .icon-seg button:has-text("Calendar")');
    await page.waitForSelector('.send-plan .cal');
    expect(errors).toEqual([]);
  });
  it('Email & SMS with Klaviyo connected but nothing sent yet: clean zeros, no errors', async () => {
    const real = globalThis.fetch;
    const j = (b: any, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
    globalThis.fetch = (async (input: any, init?: any) => {
      const u = new URL(typeof input === 'string' ? input : input.url ?? input.href);
      if (u.hostname !== 'a.klaviyo.com') return real(input, init);
      if (u.pathname === '/api/metrics/') return j({ data: [{ id: 'M1', attributes: { name: 'Placed Order' } }] });
      if (u.pathname.endsWith('-reports/')) {
        const a = JSON.parse(init.body).data.attributes;
        if (!a.group_by?.includes(u.pathname.includes('flow') ? 'flow_message_id' : 'campaign_message_id')) return j({ errors: [{ detail: 'Grouping by campaign_message_id is required' }] }, 400);
        return j({ data: { attributes: { results: [], date_times: [] } } });
      }
      return j({ data: [] });
    }) as any;
    try {
      await call(env, '/admin/integrations/klaviyo/keys', { method: 'PUT', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: { KLAVIYO_PRIVATE_KEY: 'pk_test_123456' } }) });
      await visit('/marketing/email', '.email-sms');
      await page.click('.seg button:has-text("Performance")').catch(() => {});
      await page.waitForSelector('.pmetric');
      const text = await page.textContent('.email-sms');
      expect(text).not.toMatch(/Grouping by|is required|Klaviyo:/);
      expect(await page.$('.email-sms .error')).toBeNull();
      expect(text).toContain('Nothing sent from Klaviyo in these dates yet');
      expect(await page.textContent('.pmetric[data-metric="revenue"] .pm-value')).toMatch(/£0/);
      expect(await page.textContent('.pmetric[data-metric="sent"] .pm-value')).toBe('0');
      expect(await page.textContent('.pmetric[data-metric="open_rate"]')).toContain('Nothing delivered in this range yet');
      expect(text).toContain('No campaigns were sent in this range.');
      expect(text).toContain('No flow activity in this range.');
      expect(errors).toEqual([]);
    } finally {
      globalThis.fetch = real;
      await call(env, '/admin/integrations/klaviyo/keys', { method: 'DELETE', cookie: adminCookie });
    }
  });
  it('Influencer & PR opens as a table, sortable and filterable, with the board one click away', async () => {
    const mk = (b: any) => call(env, '/records/creators', { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    await mk({ name: 'Ada Glow', handle: '@adaglow', platform: 'instagram', status: 'gifted', audience: 15400, engagement: 3.2, agreed: true, delivered_on: '2026-12-10', gifting: 'Body butter' });
    await mk({ name: 'Bea Press', handle: 'Vogue Beauty', platform: 'press', status: 'contacted', audience: 900000 });
    await mk({ name: 'Cleo Clips', handle: '@cleo', platform: 'tiktok', status: 'shortlist', audience: 2300 });
    await visit('/marketing/creators', '.crm-table');
    expect(await page.$$eval('.crm-table th', t => t.map(x => x.textContent))).toEqual(['Contact', 'Platform', 'Audience', 'Engagement', 'Status', 'Outreach', 'Product sent', 'Delivery', 'Content']);
    const mine = ['Ada Glow', 'Bea Press', 'Cleo Clips'];   // other tests (Campaigns) add contacts of their own
    const names = async () => (await page.$$eval('.crm-table tbody tr b', b => b.map(x => x.textContent))).filter(n => mine.includes(n!));
    expect(await names()).toEqual(['Ada Glow', 'Bea Press', 'Cleo Clips']);
    await page.click('.crm-table th button:has-text("Audience")');
    expect(await names()).toEqual(['Bea Press', 'Ada Glow', 'Cleo Clips']);
    expect(await page.textContent('tr:has-text("Ada Glow")')).toContain('15K');
    expect(await page.locator('tr:has-text("Ada Glow") .steps i.on').count()).toBe(4);   // contacted, agreed, sent, delivered
    expect(await page.textContent('tr:has-text("Ada Glow") .crm-tag')).toBe('Gifted');
    await page.selectOption('select[aria-label="Platform filter"]', 'press');
    expect(await names()).toEqual(['Bea Press']);
    await page.selectOption('select[aria-label="Platform filter"]', '');
    expect(await page.$('.crm-pipeline')).toBeNull();   // no status counts along the top
    await page.selectOption('select[aria-label="Status filter"]', 'shortlist');
    expect(await names()).toEqual(['Cleo Clips']);
    await page.selectOption('select[aria-label="Status filter"]', '');
    await page.click('.icon-seg button:has-text("Board")');
    await page.waitForSelector('.board .tile');
    await page.click('.icon-seg button:has-text("Table")');
    await page.click('tr:has-text("Ada Glow")');
    await page.waitForSelector('.drawer h2:has-text("Ada Glow")');
    expect(await page.textContent('.drawer')).toContain('Product gifted');
    expect(await page.textContent('.drawer')).not.toContain('Gifting (what');
    await page.click('.drawer [aria-label=Close]');
    expect(errors).toEqual([]);
  });
  it('the Brand Library is a simple searchable folder of files and links', async () => {
    const mk = (b: any) => call(env, '/records/library', { method: 'POST', cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    await mk({ title: 'Brand guidelines 2026', type: 'brand guidelines', link: '/api/files/f1/guidelines.pdf', notes: 'The full rulebook' });
    await mk({ title: 'Logo pack', type: 'logo files', link: 'https://drive.google.com/drive/folders/abc' });
    await mk({ title: 'Loose brand file', type: 'branding', link: 'https://example.com/brand' });
    await visit('/marketing/library', '.lib-list');
    expect(await page.textContent('h1')).toBe('Brand Library');
    expect(await page.$$eval('.lib-cat', b => b.map(x => x.childNodes[0].textContent))).toEqual(['All ', 'Brand Strategy', 'Branding', 'Brand Messaging', 'Photography', 'Packaging', 'Creative Assets', 'Other']);
    const row = page.locator('.lib-row:has-text("Brand guidelines 2026")');
    expect(await row.textContent()).toContain('PDF');
    expect(await row.locator('a[download]').count()).toBe(1);
    expect(await page.locator('.lib-row:has-text("Logo pack")').textContent()).toContain('Drive folder');
    expect(await page.locator('.lib-row:has-text("Logo pack") a[download]').count()).toBe(0);   // a link opens, it isn't downloaded
    await page.fill('input[aria-label="Search the library"]', 'rulebook');
    expect(await page.locator('.lib-row').count()).toBe(1);
    await page.fill('input[aria-label="Search the library"]', '');
    expect(await page.textContent('.lib-row:has-text("Logo pack") .lib-catname')).toBe('Branding › Logos');
    // inside a category: its folders, then the files at the top level
    await page.click('.lib-cat:has-text("Branding")');
    await page.waitForSelector('.lib-folder[data-folder="Logos"]');
    expect(await page.$$eval('.lib-row .lib-name', b => b.map(x => x.textContent)).then(n => n.sort())).toEqual(['Brand guidelines 2026', 'Loose brand file']);
    await page.click('.lib-folder[data-folder="Logos"]');
    await page.waitForSelector('.lib-crumbs b:has-text("Logos")');
    expect(await page.$$eval('.lib-row .lib-name', b => b.map(x => x.textContent))).toEqual(['Logo pack']);
    await page.click('.lib-crumbs .linkish');
    // a new folder, and a file moved into it
    await page.click('button:has-text("New folder")');
    await page.fill('.folder-dialog input[aria-label="Folder name"]', 'Guidelines');
    await page.click('.folder-dialog button[type=submit]');
    await page.waitForSelector('.lib-folder[data-folder="Guidelines"]');
    await page.locator('.lib-row:has-text("Brand guidelines 2026") .more-btn').click();
    await page.click('.more-pop button:has-text("Move to folder")');
    await page.selectOption('.folder-dialog select', 'Guidelines');
    await page.click('.folder-dialog button[type=submit]');
    await page.waitForSelector('.lib-row:has-text("Brand guidelines 2026")', { state: 'detached' });
    await page.waitForSelector('.lib-folder[data-folder="Guidelines"]:has-text("1 file")');
    await page.click('.lib-cat:has-text("Branding")');
    await page.click('.icon-seg button:has-text("Cards")');
    await page.waitForSelector('.lib-card');
    await page.locator('.lib-card .more-btn').first().click();
    expect(await page.$$eval('.more-pop button', b => b.map(x => x.textContent))).toEqual(['Edit details', 'Move to folder', 'Remove']);
    await page.keyboard.press('Escape');
    await page.click('.icon-seg button:has-text("List")');
    expect(errors).toEqual([]);
  });
});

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
    await page.waitForTimeout(1000);
    await page.locator('.rev-hero').screenshot({ path: `${shots}/commerce-sales-newsale.png` });
    await page.waitForSelector('.rev-stat[data-metric="orders"] .count-up[data-value="5"]');
    expect(await page.$('.com-kpi.bump')).not.toBeNull();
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
  it('Home: a masthead without a quote, the globe beside business performance, a Today section and Business at a glance', async () => {
    for (const o of state.orders) if (!o.ship) o.ship = { lat: 51.5, lng: -0.1, country: 'GB' };
    state.orders.push({ id: 'gid://shopify/Order/2010', name: '#2010', createdAt: new Date(Date.now() - 60000).toISOString(), total: 52, customer: 'Noa', lines: [{ title: 'Glow body oil', qty: 1, price: 52, productId: P(2) }], ship: { country: 'US' } });
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'shopify:%'").run();
    await visit('/', '.hero-globe .hg-value');
    expect(await page.$$eval('.home [data-widget]', w => w.map(x => x.getAttribute('data-widget')))).toEqual(['orders', 'performance', 'today', 'calendar', 'tasks', 'upcoming', 'deadlines', 'stock']);
    const hero = await page.locator('.hero-globe').boundingBox(), band = await page.locator('.home-band').boundingBox(), perf = await page.locator('.home-perf').boundingBox();
    expect(Math.abs(hero!.width - hero!.height)).toBeLessThan(2);                     // square
    expect(Math.abs(perf!.height - hero!.height)).toBeLessThan(2);                    // performance sits beside it, the same height
    expect(hero!.width / band!.width).toBeGreaterThan(0.25); expect(hero!.width / band!.width).toBeLessThan(0.4);
    expect(await page.$('.home-quote')).toBeNull();                                   // no quote at the top
    // Business at a glance has colour: each column its own soft tint
    const tints = await page.$$eval('.hgl-col', c => c.map(x => getComputedStyle(x).backgroundColor));
    expect(new Set(tints).size).toBe(3); for (const t of tints) expect(t).not.toBe('rgb(255, 255, 255)');
    const figs = await page.textContent('.hero-globe .hg-figs');
    for (const l of ['Revenue today', 'Orders today']) expect(figs).toContain(l);
    expect(figs).not.toContain('This month');                                          // no duplicate of the performance card
    for (const m of ['yesterday', 'week', 'month']) expect(await page.textContent(`.hp-fig[data-metric=${m}] .hp-value`)).toMatch(/£[\d,.]+/);
    // Today: a mini calendar beside the schedule and tasks, on one row
    const cal = await page.locator('.ht-cal').boundingBox(), tk = await page.locator('.ht-tasks').boundingBox();
    expect(Math.abs(cal!.y - tk!.y)).toBeLessThan(2);
    expect(await page.locator('.ht-cal button').count()).toBeGreaterThan(27);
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
    expect(await page.textContent('#home-today')).toBe('Today');
    expect(await page.textContent('[data-widget=tasks] h3')).toBe('Today’s tasks');
    expect(await page.textContent('#home-glance')).toBe('Business at a glance');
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
    expect(await page.textContent('.pl-today .next-meet')).toContain('Packaging call with Ana');
    expect(await page.getAttribute('.pl-today .next-meet a.join', 'href')).toBe('https://meet.google.com/abc-defg-hij');
    expect(await page.$$eval('.pl-today .today-tasks li .pl-ell', l => l.map(x => x.textContent))).toEqual(['Send supplier invoice', 'Approve label copy']);
    // the task with no date waits in "To schedule"
    expect(await page.$$eval('.pl-drag-list li', l => l.map(x => x.textContent?.trim()))).toEqual(['Choose ribbon colour']);
    await page.screenshot({ path: `${shots}/planner-week.png` });
    expect(errors).toEqual([]);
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
    // move "Weekly planning" (tomorrow 10:00) to 15:30 the same day
    const block = page.locator('.tg .block[data-id="google:mine1"]');
    const col = page.locator('.tg .colm').nth(await page.$$eval('.tg .h', (hs, d) => hs.findIndex(h => h.textContent!.endsWith(' ' + d)) - 1, String(new Date(Date.now() + 86400000).getDate())));
    const slot = col.locator('.slot').nth(15);
    // the grid opens scrolled to the current hour; late in the day the 10:00 meeting would sit under the sticky header
    await block.evaluate(b => b.scrollIntoView({ block: 'center' }));
    await block.dragTo(slot, { sourcePosition: { x: 20, y: 5 }, targetPosition: { x: 20, y: 30 } });
    await expect.poll(() => new Date(state.events.find(e => e.id === 'mine1')!.start.dateTime).getHours()).toBe(15);
    expect(new Date(state.events.find(e => e.id === 'mine1')!.start.dateTime).getMinutes()).toBe(30);
    expect(+new Date(state.events.find(e => e.id === 'mine1')!.end.dateTime) - +new Date(state.events.find(e => e.id === 'mine1')!.start.dateTime)).toBe(3600000);  // still an hour
    // the unscheduled task, dropped on today at 11:00
    const today = page.locator('.tg .colm').nth(await page.$$eval('.tg .h', (hs, d) => hs.findIndex(h => h.textContent!.endsWith(' ' + d)) - 1, String(new Date().getDate())));
    await page.locator('.pl-drag-list li').first().dragTo(today.locator('.slot').nth(11), { targetPosition: { x: 20, y: 2 } });
    await page.waitForSelector(`.tg .block[data-id="tasks:${rec.unscheduled.id}"]`);
    const t = ((await (await call(env, `/records/tasks/${rec.unscheduled.id}`, { cookie: adminCookie })).json()) as any);
    expect(new Date(t.due).getHours()).toBe(11);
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
    expect(((await (await call(env, `/records/tasks/${rec.today.id}`, { cookie: adminCookie })).json()) as any).status).toBe('awaiting approval');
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
    // one timeline, in date order, with versions, the manufacturer and the links between entries
    expect(await page.$$eval('.dl-entry', l => l.map(x => x.getAttribute('data-kind')))).toEqual(['conversation', 'sample requested', 'sample received', 'sample review']);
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
    // newest first on request, and a filter by kind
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
  it('Calendar: no big calendar; a date picked in the mini calendar opens that day', async () => {
    await go('/planner/calendar', '.pl-rail .mini-grid');
    expect(await p.isVisible('.pl-main')).toBe(false);
    expect(await overflow()).toEqual([]);
    await p.click(`.mini-day[data-day="${dk(4)}"]`);
    await p.waitForSelector('.day-sheet');
    await p.waitForSelector('.day-sheet .ds-chip:has-text("Samples approved")');
    expect(await p.textContent('.day-sheet .ds-title b')).toBe(new Date(dk(4) + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }));
    await p.screenshot({ path: `${shots}/phone-day.png` });
    await p.click('.day-sheet [aria-label="Previous day"]');
    await p.waitForFunction(t => document.querySelector('.day-sheet .ds-title b')?.textContent === t, new Date(dk(3) + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }));
    await p.click('.day-sheet .ds-close');
    expect(await p.$('.day-sheet')).toBeNull();
    // today: the task due in an hour is listed in time order
    await p.click(`.mini-day[data-day="${dk(0)}"]`);
    await p.waitForSelector('.day-sheet .ds-list li:has-text("Send Anne final feedback")');
    await p.click('.day-sheet .ds-close');
  });
  it('Tasks: the day strip steps forward a week at a time, and a day shows just its tasks', async () => {
    await go('/planner/tasks', '.week-strip');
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
  it('Expenses: the brand name is spelt Aṣani', async () => {
    await go('/finance/expenses', 'h1');
    const t = await p.textContent('body');
    expect(t).toContain('Everything Aṣani spends'); expect(t).not.toContain('Aśani');
    expect(await overflow()).toEqual([]);
  });
});

describe('Inbox', () => {
  const shots = '/tmp/claude-0/s/796917351034/scratchpad';
  const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
  const state: GmailState = { sendAs: [{ sendAsEmail: 'me@asani.test', isPrimary: true, displayName: 'Mariam' }, { sendAsEmail: 'hello@asani.test', displayName: 'Aṣani', signature: '<div>Aṣani</div>' }], threads: [] };
  // the email's parts, with the base64 ones read back as text
  const decode = (raw: string) => raw.split('\r\n--').map(part => {
    const i = part.indexOf('\r\n\r\n');
    if (i < 0 || !/Content-Transfer-Encoding: base64/i.test(part.slice(0, i))) return part;
    return part.slice(0, i) + '\n' + Buffer.from(part.slice(i + 4).replace(/\r\n/g, ''), 'base64').toString('utf8');
  }).join('\n');
  let g: ReturnType<typeof mockGmail>;
  const json = (path: string, method = 'GET', body?: any) => call(env, path, { method, cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  beforeAll(async () => {
    await json('/admin/integrations/google/keys', 'PUT', { values: { GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'g-secret-1111' } });
    await env.DB.prepare("INSERT OR REPLACE INTO oauth_tokens (user_id, provider, refresh_token, access_token, expires_at, scope) VALUES (?, 'google', 'r1', 'ya29.ok', ?, ?)")
      .bind(adminId, Math.floor(Date.now() / 1000) + 7200, 'openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.modify').run();
    await json('/records/manufacturers', 'POST', { name: 'Petal Formulations', kind: 'manufacturer', email: 'ana@petalform.test' });
    await json('/records/creators', 'POST', { name: 'Jo at Glow Mag', platform: 'press', contact: 'jo@glowmag.test' });
    state.threads = [
      { id: 'th1', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'ms1', from: '"Ana Lima" <ana@petalform.test>', to: 'me@asani.test', subject: 'Cloud Balm V3 samples shipped', date: ago(1),
        html: '<p>Hi Mariam,</p><p>The <b>V3 samples</b> left this morning. The COA is attached.</p><p>Best,<br>Ana</p><script>document.title="x"</script>',
        attachments: [{ id: 'a1', name: 'COA-V3.pdf', mime: 'application/pdf', data: '%PDF-1.4 coa' }] }] },
      { id: 'th2', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'ms2', from: 'Priya Shah <priya.shah@gmail.com>', to: 'hello@asani.test', deliveredTo: 'me@asani.test', subject: 'Question about my order #1043', date: ago(3),
        text: 'Hello! My parcel says delivered but it isn’t here. Could you help?\n\nThanks, Priya' }] },
      { id: 'th3', labels: ['INBOX', 'STARRED'], messages: [
        { id: 'ms3', from: 'Lee Park <lee@northstudio.test>', to: 'me@asani.test', subject: 'Label artwork, round 2', date: ago(28), text: 'New proofs attached, with the foil layer separated.' },
        { id: 'ms4', from: 'Mariam <me@asani.test>', to: 'lee@northstudio.test', subject: 'Re: Label artwork, round 2', date: ago(26), text: 'These are lovely. One note on the back label.' }] },
      { id: 'th4', labels: ['INBOX'], messages: [{ id: 'ms5', from: 'Jo <jo@glowmag.test>', to: 'me@asani.test', subject: 'Feature in the spring issue?', date: ago(50), text: 'We’d love to include the Body Glaze.' }] },
      { id: 'th5', labels: ['INBOX'], messages: [{ id: 'ms6', from: 'Tom <tom@yahoo.com>', to: 'hello@asani.test', subject: 'Wholesale enquiry', date: ago(72), text: 'Do you sell wholesale?' }] },
    ];
    g = mockGmail(state);
  });
  afterAll(async () => {
    g?.restore();
    await json('/admin/integrations/google/keys', 'DELETE');
    await env.DB.prepare('DELETE FROM oauth_tokens WHERE user_id = ?').bind(adminId).run();
  });

  it('sits in the main menu, with the mailboxes kept apart and threads tagged from the records', async () => {
    // it opens on your main mailbox, not All
    await visit('/inbox', '.ib-row');
    expect(await page.textContent('.ib-rail .ib-item.on >> nth=0')).toContain('Main');
    expect(await page.$$eval('.ib-row', r => r.map(x => x.getAttribute('data-thread')))).toEqual(['th1', 'th3', 'th4']);
    await page.click('.ib-item:has-text("All")');
    await page.waitForFunction(() => location.search.includes('mailbox=all') && document.querySelectorAll('.ib-row').length === 5);
    expect(await page.textContent('h1')).toBe('Inbox');
    expect((await page.$$eval('.nav > a .lbl', a => a.map(x => x.textContent))).slice(0, 3)).toEqual(['Home', 'Inbox', 'Brand & Marketing']);
    expect(await page.$$eval('.ib-rail .ib-group:first-child .ib-item:not(.ib-rail-more) > span:not(.ib-box-dot)', s => s.map(x => x.childNodes[0].textContent))).toEqual(['All', 'Main', 'Hello']);
    expect(await page.$$eval('.ib-row', r => r.map(x => x.getAttribute('data-thread')))).toEqual(['th1', 'th2', 'th3', 'th4', 'th5']);
    const tags = (id: string) => page.$$eval(`.ib-row[data-thread="${id}"] .ib-tag`, t => t.map(x => x.textContent));
    expect(await tags('th1')).toEqual(['Manufacturer']);
    expect(await tags('th2')).toEqual(['Customer']);   // "order" is one of the Customer words
    expect(await tags('th4')).toEqual(['PR']);
    expect(await tags('th5')).toEqual([]);            // arriving at hello@ alone doesn't make it a customer
    expect(await page.textContent('.ib-row[data-thread="th2"] .ib-to')).toBe('Hello');
    expect(await page.getAttribute('.ib-row[data-thread="th1"]', 'class')).toContain('unread');
    expect(await page.getAttribute('.ib-row[data-thread="th3"] .ib-star', 'aria-pressed')).toBe('true');
    // the hello@ alias on its own
    await page.click('.ib-item:has-text("Hello")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 2);
    expect(await page.$$eval('.ib-row', r => r.map(x => x.getAttribute('data-thread')))).toEqual(['th2', 'th5']);
    await page.click('.ib-item:has-text("Main")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 3);
    await page.click('.ib-item:has-text("All")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 5);
  });

  it('filters by tag; starring makes the sender a favourite, whose new emails sit at the top in pink', async () => {
    await visit('/inbox?mailbox=all', '.ib-row');
    await page.click('.ib-tag-item:has-text("Manufacturer")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 1);
    expect(await page.textContent('.ib-list-head h2')).toBe('Manufacturer');
    await page.click('.ib-list-head button:has-text("Clear")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 5);
    // no Favourites list any more
    expect(await page.$$eval('.ib-rail .ib-item', b => b.map(x => x.textContent!.trim()))).not.toContain('Favourites');
    await page.click('.ib-row[data-thread="th4"] .ib-star');
    await page.waitForFunction(() => document.querySelector('.ib-row[data-thread="th4"] .ib-star')?.getAttribute('aria-pressed') === 'true');
    await expect.poll(() => state.threads[3].labels.includes('STARRED')).toBe(true);
    // Jo writes again: their email jumps to the top, pink, as top priority
    state.threads[3].labels.push('UNREAD');
    try {
      await page.click('[aria-label="Refresh"]');
      await page.waitForFunction(() => document.querySelector('.ib-row')?.getAttribute('data-thread') === 'th4');
      expect(await page.getAttribute('.ib-row[data-thread="th4"]', 'class')).toContain('priority');
      expect(await page.textContent('.ib-row[data-thread="th4"] .ib-priority')).toBe('Top priority');
      expect(await page.$$eval('.ib-row.priority', r => r.length)).toBe(1);
      expect(await page.$eval('.ib-row.priority', r => getComputedStyle(r).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
      await page.screenshot({ path: `${shots}/inbox-top-priority.png` });
    } finally { state.threads[3].labels = state.threads[3].labels.filter(l => l !== 'UNREAD'); }
    // Contacts shows who's a favourite, and can change it
    await page.click('.ib-item:has-text("Contacts")');
    await page.waitForSelector('tr[data-contact="jo@glowmag.test"]');
    expect(await page.getAttribute('tr[data-contact="jo@glowmag.test"] .ib-star', 'aria-pressed')).toBe('true');
    await page.click('tr[data-contact="tom@yahoo.com"] .ib-star');
    await page.waitForFunction(() => document.querySelector('tr[data-contact="tom@yahoo.com"] .ib-star')?.getAttribute('aria-pressed') === 'true');
    await page.screenshot({ path: `${shots}/inbox-contacts-favourites.png` });
    await page.click('tr[data-contact="tom@yahoo.com"] .ib-star');
    await page.waitForFunction(() => document.querySelector('tr[data-contact="tom@yahoo.com"] .ib-star')?.getAttribute('aria-pressed') === 'false');
  });

  it('opens an email safely, with its attachment and the supplier it’s from, and marks it read', async () => {
    await visit('/inbox?mailbox=all', '.ib-row');
    await page.click('.ib-row[data-thread="th1"] .ib-row-main');
    await page.waitForSelector('.ib-read-head h2');
    expect(await page.textContent('.ib-read-head h2')).toBe('Cloud Balm V3 samples shipped');
    const frame = page.frameLocator('.ib-frame');
    await expect.poll(() => frame.locator('body').textContent()).toContain('The V3 samples left this morning.');
    expect(await frame.locator('script').count()).toBe(0);
    expect(await page.textContent('.ib-file')).toContain('COA-V3.pdf');
    expect(await page.getAttribute('.ib-file', 'href')).toBe('/api/inbox/messages/ms1/attachments/a1?name=COA-V3.pdf');
    expect(await page.textContent('.ib-records')).toBe('Petal Formulations · Manufacturer');
    expect(await page.getAttribute('.ib-read-acts a', 'href')).toBe('https://mail.google.com/mail/u/0/#all/th1');
    await page.waitForFunction(() => !document.querySelector('.ib-row[data-thread="th1"]')?.classList.contains('unread'));
    expect(state.threads[0].labels).not.toContain('UNREAD');
    await page.screenshot({ path: `${shots}/inbox.png` });
  });

  it('quick to move around: an email loads as you point at it (without being marked read), and the other mailboxes load ahead', async () => {
    await env.DB.prepare('SELECT 1').run();
    state.threads[4].labels.push('UNREAD');
    await visit('/inbox?mailbox=all', '.ib-row');
    // the Hello and Main lists are fetched quietly once the first list is in
    await expect.poll(() => g.calls.filter(c => c.path === '/threads' && /deliveredto:hello@asani\.test/.test(c.query.q || '')).length).toBeGreaterThan(0);
    const before = g.calls.length;
    await page.hover('.ib-row[data-thread="th5"] .ib-row-main');
    await expect.poll(() => g.calls.slice(before).some(c => c.path === '/threads/th5' && c.query.format === 'full')).toBe(true);
    expect(state.threads[4].labels).toContain('UNREAD');
    await page.waitForTimeout(150);
    const fetched = g.calls.length;
    // clicking shows it straight away from what was loaded, then marks it read
    await page.click('.ib-row[data-thread="th5"] .ib-row-main');
    await page.waitForSelector('.ib-read-head .ib-tools');
    await expect.poll(() => state.threads[4].labels.includes('UNREAD')).toBe(false);
    expect(g.calls.slice(fetched).filter(c => c.path === '/threads/th5' && c.query.format === 'full').length).toBe(0);
    // going back to a list you've seen shows it at once
    await page.click('.ib-item:has-text("Hello")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 2);
    await page.click('.ib-item:has-text("All")');
    // from what was loaded: no "Loading emails" in between
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 5, undefined, { timeout: 500 });
    expect(await page.textContent('.ib-list')).not.toContain('Loading emails');
  });

  it('a conversation reads as in Gmail: earlier emails folded at the top, a long middle behind a count, the newest open; quoted emails behind “View entire message”', async () => {
    await visit('/inbox?mailbox=all&t=th3', '.ib-msg');
    const heads = () => page.$$eval('.ib-msg', m => m.map(x => ({ who: x.querySelector('.ib-msg-who b')!.textContent, open: x.classList.contains('open') })));
    expect(await heads()).toEqual([{ who: 'Lee Park', open: false }, { who: 'Mariam', open: true }]);
    expect(await page.$('.ib-msgs-more')).toBeNull();     // only two: nothing to fold
    await page.click('.ib-msg:nth-child(1) .ib-msg-head');
    await page.waitForFunction(() => document.querySelectorAll('.ib-msg.open').length === 2);
    // a long one
    const quoted = (n: number) => `<div dir="ltr">Reply number ${n}</div><br><div class="gmail_quote gmail_quote_container"><div class="gmail_attr">On Fri, Eimear wrote:</div><blockquote class="gmail_quote">Everything said before, at length</blockquote></div>`;
    state.threads.push({ id: 'long', labels: ['INBOX'], messages: Array.from({ length: 8 }, (_, i) => ({ id: 'lg' + i, from: i % 2 ? 'me@asani.test' : 'Eimear Coffey <eimear@coffey.test>', to: i % 2 ? 'eimear@coffey.test' : 'me@asani.test',
      subject: 'Asani', date: new Date(Date.now() - (10 - i) * 3600000).toISOString(), html: quoted(i) })) });
    try {
      await visit('/inbox?mailbox=all&t=long', '.ib-msg.open');
      expect(await page.$$eval('.ib-msg', m => m.length)).toBe(3);
      expect(await page.textContent('.ib-msgs-more')).toBe('5');
      expect(await page.$$eval('.ib-msgs > *', m => m.map(x => x.className))).toEqual(['ib-msg', 'ib-msgs-more', 'ib-msg', 'ib-msg open']);
      const body = () => page.frameLocator('.ib-msg.open .ib-frame').locator('body').textContent();
      await expect.poll(body).toContain('Reply number 7');
      expect(await body()).not.toContain('Everything said before');
      await page.screenshot({ path: `${shots}/inbox-thread-folded.png` });
      await page.click('.ib-msg.open .ib-whole:has-text("View entire message")');
      await expect.poll(body).toContain('Everything said before');
      await page.click('.ib-msgs-more');
      await page.waitForFunction(() => document.querySelectorAll('.ib-msg').length === 8);
    } finally { state.threads = state.threads.filter(t => t.id !== 'long'); }
  });

  it('a tag added by hand can become a rule for everyone at that company', async () => {
    await visit('/inbox?mailbox=all&t=th3', '.ib-read-head h2');
    expect(await page.$$eval('.ib-read-tags .ib-tag', t => t.length)).toBe(0);
    // "+ Tag" opens a drop-down of your tags, each in its colour
    await page.click('.ib-tag-btn');
    await page.waitForSelector('.ib-tag-menu li');
    expect(await page.$$eval('.ib-tag-menu li .ib-tag', t => t.map(x => x.textContent))).toEqual(expect.arrayContaining(['Manufacturer', 'PR', 'Customer']));
    const bg = await page.$eval('.ib-tag-menu li .ib-tag', e => getComputedStyle(e).backgroundColor);
    expect(bg).not.toBe('rgba(0, 0, 0, 0)');
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${shots}/inbox-tag-menu.png` });
    // pick one from the list by clicking it, then take it off again
    await page.click('.ib-tag-menu li:has-text("PR")');
    await page.waitForSelector('.ib-read-tags .ib-tag:has-text("PR")');
    await page.click('.ib-learn .link-btn');
    await page.click('.ib-read-tags .ib-tag:has-text("PR") button');
    await page.waitForFunction(() => !document.querySelector('.ib-read-tags .ib-tag'));
    // typing narrows the list; a new name can be made
    await page.click('.ib-tag-btn');
    await page.fill('.ib-tag-menu input', 'Desig');
    expect(await page.textContent('.ib-tag-menu li')).toBe('Make “Desig”');
    await page.fill('.ib-tag-menu input', 'Designer');
    await page.press('.ib-tag-menu input', 'Enter');
    await page.waitForSelector('.ib-read-tags .ib-tag:has-text("Designer")');
    expect(await page.textContent('.ib-learn')).toContain('Tag every email from @northstudio.test as Designer?');
    await page.click('.ib-learn button:has-text("Always")');
    await page.waitForSelector('.ib-learn', { state: 'detached' });
    const s = await (await json('/inbox/status')).json() as any;
    expect(s.rules.find((r: any) => r.tag === 'Designer')).toEqual({ tag: 'Designer', addresses: [], domains: ['northstudio.test'], keywords: [] });
    await page.waitForSelector('.ib-tag-item:has-text("Designer")');
    await page.click('.ib-read-tags .ib-tag:has-text("Designer") button');
    await page.waitForFunction(() => !document.querySelector('.ib-read-tags .ib-tag'));
  });

  it('the sidebar’s tags: coloured pills on emails, fold the list away, drag them into your own order', async () => {
    await visit('/inbox?mailbox=all', '.ib-tag-item');
    // pills on each email are tinted with the tag's colour
    const pill = await page.$eval('.ib-row[data-thread="th1"] .ib-tag', e => ({ bg: getComputedStyle(e).backgroundColor, tag: e.getAttribute('style') }));
    expect(pill.tag).toContain('--tag');
    expect(pill.bg).not.toBe('rgba(0, 0, 0, 0)');
    // soft pastels, with Customer in Aṣani's petal pink, and no two of the usual tags alike
    expect(await page.getAttribute('.ib-row[data-thread="th2"] .ib-tag', 'style')).toContain('#F3C6D0');
    const colours = await page.$$eval('.ib-tag-list .ib-tag-item i', d => d.map(x => (x as HTMLElement).style.background));
    expect(new Set(colours).size).toBe(colours.length);
    const names = () => page.$$eval('.ib-tag-list .ib-tag-item', t => t.map(x => x.getAttribute('data-tag')));
    const first = await names();
    expect(first.length).toBeGreaterThan(2);
    // drag the last one to the top
    await page.dragAndDrop(`.ib-tag-item[data-tag="${first.at(-1)}"]`, `.ib-tag-item[data-tag="${first[0]}"]`);
    const moved = [first.at(-1)!, ...first.slice(0, -1)];
    await page.waitForFunction(w => JSON.stringify([...document.querySelectorAll('.ib-tag-list .ib-tag-item')].map(x => x.getAttribute('data-tag'))) === w, JSON.stringify(moved));
    await expect.poll(async () => ((await (await json('/inbox/status')).json()) as any).tags.map((t: any) => t.tag)).toEqual(moved);
    // or from the keyboard
    await page.focus(`.ib-tag-item[data-tag="${moved[0]}"]`);
    await page.keyboard.press('Alt+ArrowDown');
    const keyed = [moved[1], moved[0], ...moved.slice(2)];
    await page.waitForFunction(w => JSON.stringify([...document.querySelectorAll('.ib-tag-list .ib-tag-item')].map(x => x.getAttribute('data-tag'))) === w, JSON.stringify(keyed));
    // kept after a reload
    await visit('/inbox?mailbox=all', '.ib-tag-item');
    expect(await names()).toEqual(keyed);
    // fold the tags away, and they stay folded
    await page.click('.ib-lab-toggle');
    await page.waitForSelector('.ib-tag-list', { state: 'hidden' });
    expect(await page.getAttribute('.ib-lab-toggle', 'aria-expanded')).toBe('false');
    await visit('/inbox?mailbox=all', '.ib-row');
    expect(await page.isVisible('.ib-tag-list')).toBe(false);
    await page.click('.ib-lab-toggle');
    await page.waitForSelector('.ib-tag-list', { state: 'visible' });
    await json('/inbox/prefs', 'PUT', { tagOrder: [] });
  });

  it('Contacts: people you email with and the records’ contacts, each opening their emails', async () => {
    await visit('/inbox?mailbox=all', '.ib-row');
    await page.click('.ib-item:has-text("Contacts")');
    await page.waitForSelector('.ib-ctable tbody tr');
    const row = (e: string) => page.locator(`.ib-ctable tr[data-contact="${e}"]`);
    expect(await row('ana@petalform.test').textContent()).toContain('Manufacturer');
    expect(await row('priya.shah@gmail.com').textContent()).toContain('Customer');
    expect(await row('jo@glowmag.test').textContent()).toContain('PR');
    expect(await page.$('.ib-ctable tr[data-contact="me@asani.test"]')).toBeNull();
    await page.fill('.ib-filter', 'priya');
    expect(await page.$$eval('.ib-ctable tbody tr', r => r.length)).toBe(1);
    await page.screenshot({ path: `${shots}/inbox-contacts.png` });
    await row('priya.shah@gmail.com').locator('.ib-cname').click();
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 1);
    expect(await page.textContent('.ib-list-head h2')).toBe('With priya.shah@gmail.com');
  });

  it('Tags & mailboxes: rename a mailbox and make a tag', async () => {
    await visit('/inbox?mailbox=all', '.ib-row');
    await page.click('[aria-label="Tags & mailboxes"]');
    await page.waitForSelector('.drawer .ib-set-box');
    // every tag is folded to its name until opened; pick it a colour there
    expect(await page.$$('.drawer .ib-rule-body')).toHaveLength(0);
    await page.click('.drawer .ib-rule-head:has-text("Manufacturer")');
    await page.click('.drawer [aria-label="Colour for Manufacturer"] [aria-label="#BFDDF5"]');
    expect(await page.getAttribute('.drawer [aria-label="Colour for Manufacturer"] [aria-label="#BFDDF5"]', 'aria-checked')).toBe('true');
    await page.fill('.drawer input[aria-label="Name for hello@asani.test"]', 'Customers');
    await page.click('.drawer button:has-text("New tag")');
    await page.fill('.drawer .ib-rule:last-of-type .ib-rule-name', 'Invoices');
    await page.fill('.drawer .ib-rule:last-of-type label:has-text("Words") input', 'invoice, receipt');
    await page.click('.drawer [aria-label="Colour for Invoices"] [aria-label="#FFF0A8"]');
    await page.screenshot({ path: `${shots}/inbox-tag-settings.png` });
    await page.click('.drawer footer button:has-text("Save")');
    await page.waitForSelector('.drawer', { state: 'detached' });
    await page.waitForSelector('.ib-item:has-text("Customers")');
    await page.waitForSelector('.ib-tag-item:has-text("Invoices")');
    const s = await (await json('/inbox/status')).json() as any;
    expect(s.rules.find((r: any) => r.tag === 'Invoices').keywords).toEqual(['invoice', 'receipt']);
    expect(s.tags.find((t: any) => t.tag === 'Manufacturer').colour).toBe('#BFDDF5');
    expect(s.tags.find((t: any) => t.tag === 'Invoices').colour).toBe('#FFF0A8');
    expect(await page.getAttribute('.ib-tag-item:has-text("Manufacturer") i', 'style')).toMatch(/191, 221, 245|BFDDF5/i);
  });

  it('reply from the email itself: from the address it came to, in the same thread, formatted', async () => {
    await visit('/inbox?mailbox=all&t=th2', '.ib-read-head h2');
    // the actions sit at the top of the email, under its subject
    expect(await page.$$eval('.ib-read-head .ib-tools .ib-tool', b => b.map(x => x.textContent))).toEqual(['Reply', 'Forward', 'Delete']);
    expect(await page.$$eval('.ib-tools .ib-tool svg', s => s.length)).toBe(3);
    await page.click('.ib-tools .ib-tool:has-text("Reply")');
    await page.waitForSelector('.ib-compose');
    expect(await page.inputValue('.ib-compose select[aria-label="From"]')).toBe('hello@asani.test');
    expect(await page.$$eval('.ib-compose .ib-chip', c => c.map(x => x.textContent))).toEqual(['Priya Shah']);
    expect(await page.inputValue('.ib-compose input[aria-label="Subject"]')).toBe('Re: Question about my order #1043');
    await page.fill('.ib-compose textarea', 'So sorry, Priya. A new parcel goes out today.');
    await page.$eval('.ib-compose textarea', (t: any) => t.setSelectionRange(t.value.indexOf('new parcel'), t.value.indexOf('new parcel') + 10));
    await page.click('.ib-compose .rich-tool[aria-label="Bold"]');
    await page.screenshot({ path: `${shots}/inbox-reply.png` });
    // the reply opens above the messages, not below them
    expect(await page.evaluate(() => !!(document.querySelector('.ib-compose')!.compareDocumentPosition(document.querySelector('.ib-msgs')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    await page.click('.ib-compose .ib-cbar button:has-text("Send")');
    await page.waitForSelector('.ib-compose', { state: 'detached' });
    const m = state.sent!.at(-1)!;
    expect(m.threadId).toBe('th2');
    expect(m.headers['In-Reply-To']).toBe('<ms2@mail.test>');
    expect(m.headers.To).toBe('priya.shah@gmail.com');
    expect(decode(m.raw)).toContain('So sorry, Priya. A <b>new parcel</b> goes out today.');
    expect(decode(m.raw)).toContain('<div class="gmail_signature"><div>Aṣani</div></div>');
    await page.waitForFunction(() => document.querySelectorAll('.ib-msg').length === 2);
  });

  it('a reply you start is kept if you close the email, until it’s sent or discarded', async () => {
    await visit('/inbox?mailbox=all&t=th4', '.ib-read-head h2');
    await page.click('.ib-tools .ib-tool:has-text("Reply")');
    await page.fill('.ib-compose textarea', 'Yes please, we’d love that.');
    await visit('/inbox?mailbox=all&t=th1', '.ib-read-head h2');
    await visit('/inbox?mailbox=all&t=th4', '.ib-compose');
    expect(await page.inputValue('.ib-compose textarea')).toBe('Yes please, we’d love that.');
    await page.click('.ib-compose button:has-text("Discard")');
    await page.waitForSelector('.ib-compose', { state: 'detached' });
    await visit('/inbox?mailbox=all&t=th4', '.ib-tools');
    expect(await page.$('.ib-compose')).toBeNull();
  });

  it('write a new email: pick people from your contacts, attach a file, send from your main address', async () => {
    await visit('/inbox?mailbox=all', '.ib-row');
    await page.click('.ib-write');
    await page.waitForSelector('.drawer .ib-compose');
    expect(await page.inputValue('.drawer select[aria-label="From"]')).toBe('me@asani.test');
    await page.fill('.drawer input[aria-label="To"]', 'petal');
    await page.waitForSelector('.ib-suggest li');
    expect(await page.textContent('.ib-suggest li')).toContain('ana@petalform.test');
    await page.press('.drawer input[aria-label="To"]', 'Enter');
    await page.fill('.drawer input[aria-label="To"]', 'lee@northstudio.test,');
    expect(await page.$$eval('.drawer .ib-chip', c => c.length)).toBe(2);
    await page.fill('.drawer input[aria-label="Subject"]', 'Launch timings');
    await page.fill('.drawer textarea', 'Hi both,\n- Samples by 10 Jan\n- Artwork by 14 Jan');
    await page.setInputFiles('.drawer input[type=file]', { name: 'timeline.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 plan') });
    await page.waitForSelector('.drawer .ib-cfile:has-text("timeline.pdf")');
    await page.screenshot({ path: `${shots}/inbox-compose.png` });
    await page.click('.drawer .ib-cbar button:has-text("Send")');
    await page.waitForSelector('.drawer', { state: 'detached' });
    const m = state.sent!.at(-1)!;
    expect(m.headers.From).toBe('"Mariam" <me@asani.test>');
    expect(m.headers.To).toBe('ana@petalform.test, lee@northstudio.test');
    expect(m.headers.Subject).toBe('Launch timings');
    expect(m.raw).toContain('filename="timeline.pdf"');
    expect(decode(m.raw)).toContain('<li>Samples by 10 Jan</li>');
    // the new thread opens
    await page.waitForSelector('.ib-read-head h2:has-text("Launch timings")');
  });

  it('email someone straight from Contacts', async () => {
    await visit('/inbox?mailbox=all&panel=contacts', '.ib-ctable tbody tr');
    await page.click('.ib-ctable tr[data-contact="jo@glowmag.test"] button:has-text("Email")');
    await page.waitForSelector('.drawer .ib-compose');
    expect(await page.$$eval('.drawer .ib-chip', c => c.map(x => x.getAttribute('title')))).toEqual(['jo@glowmag.test']);
    await page.click('.drawer button:has-text("Discard")');
    await page.waitForSelector('.drawer', { state: 'detached' });
  });

  it('delete from the list with the bin that shows on hover, then restore it from Deleted', async () => {
    await visit('/inbox?mailbox=all', '.ib-row[data-thread="th5"]');
    const bin = '.ib-row[data-thread="th5"] .ib-trash';
    expect(await page.$eval(bin, e => getComputedStyle(e).opacity)).toBe('0');
    await page.hover('.ib-row[data-thread="th5"]');
    await page.waitForFunction(s => getComputedStyle(document.querySelector(s)!).opacity === '1', bin);
    await page.screenshot({ path: `${shots}/inbox-hover-delete.png` });
    expect(await page.getAttribute(bin, 'aria-label')).toBe('Delete');
    await page.click(bin);
    await page.waitForSelector('.ib-row[data-thread="th5"]', { state: 'detached' });
    await expect.poll(() => state.threads[4].labels.includes('TRASH')).toBe(true);
    // the Deleted folder
    await page.click('.ib-item:has-text("Deleted")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 1 && !!document.querySelector('.ib-row[data-thread="th5"]'));
    expect(await page.textContent('.ib-list-head h2')).toBe('Deleted');
    expect(await page.textContent('.ib-bin-note')).toContain('30 days');
    // open it: Restore instead of Delete, and no replying from the bin
    await page.click('.ib-row[data-thread="th5"] .ib-row-main');
    await page.waitForSelector('.ib-tools .ib-tool:has-text("Restore")');
    expect(await page.$$eval('.ib-tools .ib-tool', b => b.map(x => x.textContent))).toEqual(['Restore']);
    await page.screenshot({ path: `${shots}/inbox-deleted.png` });
    await page.click('.ib-tools .ib-tool:has-text("Restore")');
    await page.waitForSelector('.ib-row[data-thread="th5"]', { state: 'detached' });
    await expect.poll(() => state.threads[4].labels.includes('TRASH')).toBe(false);
    await page.click('.ib-item:has-text("Inbox")');
    await page.waitForSelector('.ib-row[data-thread="th5"]');
    // delete from the open email too, then put it back
    await page.click('.ib-row[data-thread="th5"] .ib-row-main');
    await page.click('.ib-tools .ib-tool:has-text("Delete")');
    await page.waitForSelector('.ib-row[data-thread="th5"]', { state: 'detached' });
    expect(await page.$('.ib-read-head')).toBeNull();
    await expect.poll(() => state.threads[4].labels.includes('TRASH')).toBe(true);
    await json('/inbox/threads/th5/restore', 'POST', {});
  });

  it('keeps itself up to date: new mail appears on its own, and the open email picks up a new reply', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await page.context().storageState() });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    // checked every second here rather than every minute
    await ctx.addInitScript(() => { (globalThis as any).__inboxSyncMs = 1000; });
    const p = await ctx.newPage();
    try {
      await p.goto(base + '/inbox?mailbox=all&t=th4'); await p.waitForSelector('.ib-row'); await p.waitForSelector('.ib-msg');
      await p.waitForSelector('.ib-synced');
      expect(await p.textContent('.ib-synced')).toMatch(/^Updated \d\d:\d\d$/);
      const n = await p.$$eval('.ib-msg', m => m.length);
      state.threads.push({ id: 'th9', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'ms9', from: 'Nadia <nadia@shop.test>', to: 'hello@asani.test', subject: 'Refund for order #1101', date: new Date(Date.now() + 60000).toISOString(), text: 'Hi, could I get a refund?' }] });
      state.threads[3].messages.push({ id: 'ms10', from: 'Jo <jo@glowmag.test>', to: 'me@asani.test', subject: 'Re: Feature in the spring issue?', date: new Date().toISOString(), text: 'Great, I’ll pencil you in.' });
      await p.waitForSelector('.ib-row[data-thread="th9"]', { timeout: 8000 });
      expect(await p.$$eval('.ib-row', r => r[0].getAttribute('data-thread'))).toBe('th9');
      expect(await p.textContent('.ib-row[data-thread="th9"] .ib-tags')).toBe('Customer');
      await p.waitForFunction(k => document.querySelectorAll('.ib-msg').length === k + 1, n, { timeout: 8000 });
      // nothing new: no reloading
      const lists = g.calls.filter(c => c.path === '/threads').length;
      await p.waitForTimeout(2500);
      expect(g.calls.filter(c => c.path === '/threads').length).toBe(lists);
    } finally {
      await ctx.close();
      state.threads = state.threads.filter(t => t.id !== 'th9');
      state.threads[3].messages = state.threads[3].messages.filter(m => m.id !== 'ms10');
    }
  });

  it('every email you’ve received is in the Inbox, including a favourite Gmail moved out of its inbox', async () => {
    state.threads.push({ id: 'th7', labels: ['STARRED'], messages: [{ id: 'ms7', from: 'Ana Lima <ana@petalform.test>', to: 'me@asani.test', subject: 'Signed formula sheet', date: new Date(Date.now() - 2 * 3600000).toISOString(), text: 'Signed and attached.' }] });
    try {
      await visit('/inbox?mailbox=all', '.ib-row');
      await page.waitForSelector('.ib-row[data-thread="th7"]');
      expect(await page.getAttribute('.ib-row[data-thread="th7"] .ib-star', 'aria-pressed')).toBe('true');
      await page.click('.ib-item:has-text("Main")');
      await page.waitForSelector('.ib-row[data-thread="th7"]');
    } finally { state.threads = state.threads.filter(t => t.id !== 'th7'); }
  });

  it('new mail: the bell shows it on any page, with a note on screen and a desktop alert once allowed', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await page.context().storageState() });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    // checked every second here, and the desktop alerts are recorded
    await ctx.addInitScript(() => {
      (globalThis as any).__mailCheckMs = 1000;
      const shown: any[] = (window as any).__alerts = [];
      class N { static permission = 'default'; static async requestPermission() { N.permission = 'granted'; return 'granted'; } onclick: any; constructor(t: string, o: any) { shown.push({ t, ...o }); } close() {} }
      (window as any).Notification = N;
    });
    const p = await ctx.newPage();
    try {
      await p.goto(base + '/planner'); await p.waitForSelector('[aria-label="Notifications"]');
      await p.click('[aria-label="Notifications"]');
      await p.click('.notes-allow');
      await p.waitForSelector('.notes-allow', { state: 'detached' });
      // the menu stays open: the new email appears in it as it arrives
      state.threads.push({ id: 'th8', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'ms8', from: 'Grace Obi <grace@shop.test>', to: 'hello@asani.test', subject: 'Is the balm vegan?', date: new Date().toISOString(), text: 'Thanks!' }] });
      await p.waitForSelector('.toast:has-text("Is the balm vegan?")', { timeout: 8000 });
      expect(await p.textContent('.toast')).toBe('💌 New email from Grace Obi: “Is the balm vegan?”');
      await expect.poll(() => p.evaluate(() => (window as any).__alerts.map((a: any) => a.body))).toEqual(['Grace Obi: “Is the balm vegan?”']);
      expect(await p.evaluate(() => (window as any).__alerts[0].t)).toBe('💌 New email · Aṣani HQ');
      await p.waitForSelector('.dot-count');
      await p.waitForSelector('.note:has-text("Is the balm vegan?")');
      expect(await p.textContent('.note:has-text("Is the balm vegan?") .note-emoji')).toBe('💌');
      await p.screenshot({ path: `${shots}/inbox-new-mail-bell.png` });
      // a click anywhere else closes it, and does what was clicked
      await p.click('h1');
      await p.waitForSelector('.pop.notes', { state: 'detached' });
      await p.click('[aria-label="Notifications"]');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.pop.notes', { state: 'detached' });
      await p.click('[aria-label="Notifications"]');
      await p.click('.note:has-text("Is the balm vegan?")');
      await p.waitForURL(/\/inbox\?t=th8/);
      await p.waitForSelector('.ib-read-head h2:has-text("Is the balm vegan?")');
      // only once: no second alert for the same email
      await p.waitForTimeout(1500);
      expect(await p.evaluate(() => (window as any).__alerts.length)).toBe(1);
    } finally {
      await ctx.close();
      state.threads = state.threads.filter(t => t.id !== 'th8');
    }
  }, 40000);

  it('on a phone: the list, then the email on its own screen', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await page.context().storageState(),
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    const p = await ctx.newPage();
    try {
      await p.goto(base + '/inbox?mailbox=all'); await p.waitForSelector('.ib-row');
      // tapping anywhere outside a menu closes it: the bell, then the profile menu
      await p.tap('[aria-label="Notifications"]');
      await p.waitForSelector('.pop.notes');
      await p.touchscreen.tap(12, 830);      // below the panel, on the page
      await p.waitForSelector('.pop.notes', { state: 'detached' });
      await p.goto(base + '/inbox?mailbox=all'); await p.waitForSelector('.ib-row');
      await p.tap('[aria-label="Profile and settings"]');
      await p.waitForSelector('.pop.menu');
      await p.tap('h1');
      await p.waitForSelector('.pop.menu', { state: 'detached' });
      // an iPhone doesn't zoom in when you tap Reply (or any text box); a computer's page is left alone
      expect(await p.getAttribute('meta[name="viewport"]', 'content')).toContain('maximum-scale=1');
      await visit('/inbox?mailbox=all', '.ib-row');
      expect(await page.getAttribute('meta[name="viewport"]', 'content')).not.toContain('maximum-scale');
      expect(await p.isVisible('.ib-read')).toBe(false);
      // the tab bar: just the mailboxes, then an arrow for everything else
      const shown = () => p.$$eval('.ib-rail .ib-item', b => b.filter(x => (x as HTMLElement).offsetParent).map(x => (x as HTMLElement).innerText.trim()));
      expect(await shown()).toEqual(['All', 'Main', 'Customers', '']);
      await p.click('.ib-rail-more');
      expect(await shown()).toEqual(expect.arrayContaining(['Inbox', 'Sent', 'All mail', 'Deleted', 'Contacts']));
      await p.screenshot({ path: `${shots}/inbox-phone-filters.png` });
      await p.click('.ib-item:has-text("Sent")');
      await p.click('.ib-rail-more');
      expect(await shown()).toEqual(['All', 'Main', 'Customers', 'Sent']);
      await p.click('.ib-rail-more'); await p.click('.ib-item:has-text("Inbox")'); await p.click('.ib-rail-more');
      await p.waitForSelector('.ib-row[data-thread="th2"]');
      await p.click('.ib-row[data-thread="th2"] .ib-row-main');
      await p.waitForSelector('.ib-read-head h2');
      expect(await p.isVisible('.ib-list')).toBe(false);
      await p.waitForTimeout(300);
      await p.screenshot({ path: `${shots}/inbox-phone.png` });
      // the reply box keeps the usual text size (not blown up to 16px)
      await p.click('.ib-tools .ib-tool:has-text("Reply")');
      await p.waitForSelector('.ib-compose');
      const sizes = await p.$$eval('.ib-compose input, .ib-compose textarea, .ib-compose [contenteditable]', e => e.map(x => parseFloat(getComputedStyle(x).fontSize)));
      expect(sizes.length).toBeGreaterThan(0);
      expect(Math.max(...sizes)).toBeLessThan(16);
      await p.click('.ib-compose button:has-text("Discard")');
      await p.click('.ib-back');
      await p.waitForSelector('.ib-list');
      const wide = await p.evaluate(() => [...document.querySelectorAll('main *')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > 391 && !e.closest('.ib-rail'); }).length);
      expect(wide).toBe(0);
    } finally { await ctx.close(); }
  }, 40000);

  it('before Gmail is connected, it asks you to connect it', async () => {
    await env.DB.prepare("UPDATE oauth_tokens SET scope = 'openid email https://www.googleapis.com/auth/calendar.events' WHERE user_id = ?").bind(adminId).run();
    await visit('/inbox', '.ib-connect');
    expect(await page.getAttribute('.ib-connect a', 'href')).toBe('/api/auth/google?consent=1&gmail=1');
    expect(await page.textContent('.ib-connect')).toContain('restore it for 30 days');
  });
});
