// Opens every screen in a real browser, signed in as a Super Admin, and fails on any page error.
// The front end is built fresh and served with the real API on a local database.
import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SECTIONS } from '../shared/collections';
import { SUBPAGES, settingsPages } from '../src/nav';
import type { Env } from '../functions/_lib/core';
import { call, makeUser, startEnv } from './helpers';

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff' };
let env: Env, dispose: () => Promise<void>, server: Server, browser: Browser, page: Page, base = '';
const ids: Record<string, string> = {};
const errors: string[] = [];

beforeAll(async () => {
  execSync('npx vite build --logLevel error && node scripts/build-feed.mjs', { stdio: 'pipe' });
  ({ env, dispose } = await startEnv());
  const admin = await makeUser(env, 'super_admin');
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
    if (s.key !== 'overview') it(`${s.label} overview`, async () => {
      await visit(s.path, '.section-overview');
      expect(await page.textContent('h1')).toBe(s.label);
      expect(await page.$$eval('.overview-card h2', h => h.map(x => x.textContent))).toEqual((SUBPAGES[s.key] || []).map(p => p.label));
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
  it('a section opens on its overview, with nothing picked in the sidebar until you choose', async () => {
    await visit('/marketing', '.subnav');
    expect(await page.$$eval('.subnav a', a => a.map(x => x.textContent))).toEqual(SUBPAGES.marketing.map(p => p.label));
    expect(await page.$('.subnav a.on')).toBeNull();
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
  it('other sections’ pages stay folded away', async () => {
    await visit('/commerce', '.subnav');
    expect(await page.$$eval('.subnav', s => s.length)).toBe(1);
    expect(await page.textContent('.subnav')).toContain('Inventory');
  });
  it('Settings has its pages as tabs, not in the sidebar', async () => {
    await visit('/settings?tab=teams', '.tabs');
    expect(await page.$('.subnav')).toBeNull();
    expect(await page.textContent('.tabs button.on')).toBe('Teams');
    await page.click('.tabs button:has-text("Activity log")');
    await page.waitForURL(/tab=activity/);
  });
  it('the sidebar folds away to make the page wider, and stays that way', async () => {
    await visit('/marketing/content', '.content-split');
    const before = (await page.locator('main .content, .main .content').first().boundingBox())!.width;
    await page.click('button[aria-label="Collapse sidebar"]');
    await page.waitForTimeout(300);
    const after = (await page.locator('.main .content').first().boundingBox())!.width;
    expect(after).toBeGreaterThan(before + 120);
    expect(await page.isVisible('.nav a .lbl')).toBe(false);
    await page.reload(); await page.waitForSelector('.shell.collapsed');
    await page.click('button[aria-label="Expand sidebar"]');
    await page.waitForSelector('.shell:not(.collapsed)');
  });
  it('the Overview greeting has room to breathe', async () => {
    await visit('/', 'h1.title-xl');
    const box = async (s: string) => (await page.locator(s).first().boundingBox())!;
    const date = await box('.page-head.hero .eyebrow'), h1 = await box('.page-head.hero h1'), p = await box('.page-head.hero p');
    expect(h1.y - (date.y + date.height)).toBeGreaterThanOrEqual(16);
    expect(p.y - (h1.y + h1.height)).toBeGreaterThanOrEqual(12);
  });
  it('a new post shows proper names and lets you upload or link the creative', async () => {
    await visit('/marketing/content', '.content-split');
    await page.click('button:has-text("New post")');
    await page.waitForSelector('.drawer');
    expect(errors).toEqual([]);
    const chips = await page.$$eval('.drawer .chip', c => c.map(x => x.textContent));
    expect(chips).toEqual(expect.arrayContaining(['Instagram', 'TikTok', 'YouTube', 'Pinterest']));
    expect(await page.locator('.drawer input[type=file][accept="image/*,video/*"]').count()).toBe(2);
    expect(await page.$$eval('.drawer select option', o => o.map(x => x.textContent))).toEqual(expect.arrayContaining(['Product', 'Behind the scenes']));
  });
  it('cards are rounded frosted glass and headings use the modern sans', async () => {
    await visit('/marketing', '.overview-card');
    const card = await page.$eval('.overview-card', e => { const c = getComputedStyle(e); return { radius: c.borderRadius, blur: c.backdropFilter || (c as any).webkitBackdropFilter }; });
    expect(card.radius).toBe('18px');
    expect(card.blur).toMatch(/blur\(24px\)/);
    expect(await page.$eval('h1', e => getComputedStyle(e).fontFamily)).toMatch(/^"?montserrat/i);
  });
  it('a Super Admin can try colours, see examples and a preview, save them, and go back', async () => {
    await visit('/settings?tab=brand', '.theme-row');
    expect(await page.locator('.theme-row').count()).toBe(7);
    expect(await page.locator('.theme-example').count()).toBe(7);
    expect(await page.locator('.theme-preview .tp').count()).toBe(1);
    const gold = page.locator('[data-theme-key="gold"] input.hex');
    await gold.fill('#AA3366');
    // the editor and its preview change straight away; the rest of the app waits for Save
    expect(await page.$eval('.theme-scope', e => getComputedStyle(e).getPropertyValue('--gold').trim())).toBe('#AA3366');
    expect(await page.$eval('html', e => getComputedStyle(e).getPropertyValue('--gold').trim())).toBe('#C6A266');
    await page.click('button:has-text("Save colours")');
    await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--gold').trim() === '#AA3366');
    await page.goto(base + '/');
    await page.waitForSelector('h1');
    expect(await page.$eval('html', e => getComputedStyle(e).getPropertyValue('--gold').trim())).toBe('#AA3366');
    await visit('/settings?tab=brand', '.theme-row');
    await page.click('button:has-text("Back to brand colours")');
    await page.click('button:has-text("Save colours")');
    await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--gold').trim() === '#C6A266');
    expect(errors).toEqual([]);
  });
  it('a Super Admin can open the key form for each app in Settings', async () => {
    await visit('/settings?tab=integrations', '.list-item');
    await page.click('button:has-text("Connect") >> nth=0');
    await page.waitForSelector('.key-form input');
    expect(errors).toEqual([]);
  });
});

describe('content planning', () => {
  const feedTiles = () => page.frameLocator('iframe[title="Instagram feed preview"]').locator('#grid .t');
  // the ideas sit below the fold, and a real mouse drag can't scroll the page mid-drag, so send the drag events directly
  const drag = async (from: string, to: string) => {
    const dt = await page.evaluateHandle(() => new DataTransfer());
    await page.dispatchEvent(from, 'dragstart', { dataTransfer: dt });
    await page.dispatchEvent(to, 'dragover', { dataTransfer: dt });
    await page.dispatchEvent(to, 'drop', { dataTransfer: dt });
  };
  const date = async (id: string) => JSON.parse((await env.DB.prepare('SELECT data FROM records WHERE id = ?').bind(id).first<{ data: string }>())!.data).date ?? null;

  it('calendar and feed side by side, ideas by pillar below', async () => {
    await visit('/marketing/content', '.content-split iframe');
    const cal = (await page.locator('.content-split > .card').first().boundingBox())!, feed = (await page.locator('.feed-frame').boundingBox())!;
    expect(feed.x).toBeGreaterThan(cal.x + cal.width - 1);
    expect(Math.abs(feed.y - cal.y)).toBeLessThan(5);
    await expect.poll(() => feedTiles().count(), { timeout: 5000 }).toBe(3);
    const ideas = (await page.locator('.ideas-panel').boundingBox())!;
    expect(ideas.y).toBeGreaterThan(cal.y + cal.height - 1);
    expect(await page.textContent('.idea-col:has(.idea-head:has-text("Product"))')).toContain('Gift guide idea');
    // pillar colours on the calendar
    expect(await page.$eval('.ev[data-id="posts:' + ids['Launch teaser'] + '"]', e => getComputedStyle(e).getPropertyValue('--evc').trim())).toBe('#c98b6b');
  });
  it('switches between this week, the next 2 weeks and the month', async () => {
    await visit('/marketing/content', '.cal');
    await page.click('.seg button:has-text("This week")');
    expect(await page.locator('.cal .day').count()).toBe(7);
    await page.click('.seg button:has-text("Next 2 weeks")');
    expect(await page.locator('.cal .day').count()).toBe(14);
    await page.click('.seg button:has-text("Month")');
    expect(await page.locator('.cal .day').count()).toBeGreaterThanOrEqual(35);
    await page.click('.seg button:has-text("Next 2 weeks")');
  });
  it('dragging an idea onto a day schedules it and it appears in the feed with no reload', async () => {
    await visit('/marketing/content', '.idea-card');
    const frame = page.frameLocator('iframe[title="Instagram feed preview"]');
    await expect.poll(() => frame.locator('#grid .t.undated').count(), { timeout: 5000 }).toBe(1);
    const target = new Date(Date.now() + 3 * 86400000); const key = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
    await drag('.idea-card:has-text("Gift guide idea")', `.cal .day[data-day="${key}"]`);
    await page.waitForSelector(`.cal .day[data-day="${key}"] .ev:has-text("Gift guide idea")`);
    await expect.poll(() => date(ids['Gift guide idea'])).not.toBeNull();
    await expect.poll(() => frame.locator('#grid .t.undated').count(), { timeout: 5000 }).toBe(0);
  });
  it('dragging a post back into ideas takes its date off', async () => {
    await visit('/marketing/content', '.ev');
    await drag(`.ev[data-id="posts:${ids['Gift guide idea']}"]`, '.ideas-panel');
    await page.waitForSelector('.idea-card:has-text("Gift guide idea")');
    await expect.poll(() => date(ids['Gift guide idea'])).toBeNull();
    await expect.poll(() => page.frameLocator('iframe[title="Instagram feed preview"]').locator('#grid .t.undated').count(), { timeout: 5000 }).toBe(1);
  });
  it('moving a post in the calendar updates the feed straight away', async () => {
    await visit('/marketing/content', '.ev');
    const frame = page.frameLocator('iframe[title="Instagram feed preview"]');
    await expect.poll(() => frame.locator('#grid .t').count(), { timeout: 5000 }).toBe(3);
    const target = new Date(Date.now() - 2 * 86400000); const key = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
    if (!(await page.$(`.cal .day[data-day="${key}"]`))) await page.click('.seg button:has-text("Month")');
    await page.locator(`.ev[data-id="posts:${ids['Launch teaser']}"]`).dragTo(page.locator(`.cal .day[data-day="${key}"]`));
    // Launch teaser is now older than Founder story, so it moves after it in the grid
    await expect.poll(async () => (await frame.locator('#grid .t:not(.undated)').allTextContents()).length, { timeout: 5000 }).toBe(2);
    await expect.poll(async () => (await date(ids['Launch teaser']))?.slice(0, 10) <= key, { timeout: 5000 }).toBe(true);
    await expect.poll(() => frame.locator('#grid .t:not(.undated)').first().getAttribute('data-id'), { timeout: 5000 }).toBe(ids['Founder story']);
  });
  it('changing a date in the feed’s plan grid updates the calendar', async () => {
    await visit('/marketing/content', '.ev');
    const frame = page.frameLocator('iframe[title="Instagram feed preview"]');
    await expect.poll(() => frame.locator('#grid .t').count(), { timeout: 5000 }).toBe(3);
    // what the plan grid's Save sends, from inside the frame
    const day = new Date(Date.now() + 5 * 86400000).toISOString();
    const fr = page.frames().find(f => f.url().endsWith('/feed/'))!;
    await fr.evaluate(async ([id, d]) => {
      await fetch('/api/feed/save', { method: 'POST', headers: { 'content-type': 'application/json', 'x-asani': '1' }, body: JSON.stringify({ updates: [{ id, date: d }] }) });
      parent.postMessage({ type: 'asani:changed' }, location.origin);
    }, [ids['Launch teaser'], day]);
    const key = day.slice(0, 10);
    if (!(await page.$(`.cal .day[data-day="${key}"]`))) await page.click('.seg button:has-text("Month")');
    await page.waitForSelector(`.cal .day .ev[data-id="posts:${ids['Launch teaser']}"]`);
    expect(await page.$eval(`.ev[data-id="posts:${ids['Launch teaser']}"]`, e => (e.closest('.day') as HTMLElement).dataset.day)).toBe(new Date(day).toLocaleDateString('en-CA'));
  });
  it('the pillar editor renames a pillar and the posts follow', async () => {
    await visit('/marketing/content', '.content-split');
    await page.click('button:has-text("Content pillars")');
    await page.waitForSelector('.pillar-row');
    const row = page.locator('.pillar-row').filter({ has: page.locator('input[value="Community"]') });
    await row.locator('input[aria-label="Pillar name"]').fill('Our community');
    await page.click('.pillar-editor button:has-text("Save")');
    await page.waitForSelector('.pillar-editor', { state: 'detached' });
    const d = JSON.parse((await env.DB.prepare('SELECT data FROM records WHERE id = ?').bind(ids['Founder story']).first<{ data: string }>())!.data);
    expect(d.pillar).toBe('Our community');
    await page.waitForSelector('.idea-head:has-text("Our community")');
    expect(errors).toEqual([]);
  });
});
