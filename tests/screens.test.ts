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
const errors: string[] = [];

beforeAll(async () => {
  execSync('npx vite build --logLevel error', { stdio: 'inherit' });
  ({ env, dispose } = await startEnv());
  const admin = await makeUser(env, 'super_admin');
  await env.DB.prepare("UPDATE users SET name = 'Mariam' WHERE id = ?").bind(admin.id).run();
  const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString();
  for (const [title, d, status] of [['Launch teaser', 2, 'planned'], ['Founder story', -3, 'published']] as const)
    await call(env, '/records/posts', { method: 'POST', cookie: admin.cookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, date: day(d), status, platform: ['instagram'] }) });

  server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      const body = ['GET', 'HEAD'].includes(req.method!) ? undefined : await new Promise<Buffer>(r => { const c: Buffer[] = []; req.on('data', x => c.push(x)); req.on('end', () => r(Buffer.concat(c))); });
      const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const r = await call(env, url.pathname.slice(4) + url.search, { method: req.method, headers, body, csrf: false });
      res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); return;
    }
    const file = join('dist', url.pathname);
    const path = existsSync(file) && extname(file) ? file : join('dist', 'index.html');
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
    const pages = SUBPAGES[s.key] || [{ key: '', label: s.label }];
    for (const p of pages) it(`${s.label}${p.key ? ' > ' + p.label : ''}`, async () => {
      await visit(p.key ? `${s.path}?tab=${p.key}` : s.path, 'h1');
      if (s.key !== 'overview') expect(await page.textContent('h1')).toBe(s.label);
    });
  }
  for (const p of settingsPages({ manageUsers: true, superAdmin: true }))
    it(`Settings > ${p.label}`, async () => { await visit(`/settings?tab=${p.key}`, 'h1'); });
});

describe('layout', () => {
  it('the sidebar opens the current section’s pages and marks the one you’re on', async () => {
    await visit('/marketing?tab=ideas', '.subnav');
    expect(await page.$$eval('.subnav a', a => a.map(x => x.textContent))).toEqual(SUBPAGES.marketing.map(p => p.label));
    expect(await page.textContent('.subnav a.on')).toBe('Ideas');
    await page.click('.subnav a:has-text("Campaigns")');
    await page.waitForURL(/tab=campaigns/);
    await page.waitForSelector('.subnav a.on:has-text("Campaigns")', { timeout: 3000 });
    expect(await page.$('.tabs')).toBeNull();
  });
  it('other sections’ pages stay folded away', async () => {
    await visit('/commerce', '.subnav');
    expect(await page.$$eval('.subnav', s => s.length)).toBe(1);
    expect(await page.textContent('.subnav')).toContain('Inventory');
  });
  it('the Overview greeting has room to breathe', async () => {
    await visit('/', 'h1.title-xl');
    const box = async (s: string) => (await page.locator(s).first().boundingBox())!;
    const date = await box('.page-head.hero .eyebrow'), h1 = await box('.page-head.hero h1'), p = await box('.page-head.hero p');
    expect(h1.y - (date.y + date.height)).toBeGreaterThanOrEqual(16);
    expect(p.y - (h1.y + h1.height)).toBeGreaterThanOrEqual(12);
  });
  it('the content calendar and Instagram feed sit side by side', async () => {
    await visit('/marketing', '.content-split .feed');
    const cal = (await page.locator('.content-split > .card').first().boundingBox())!, feed = (await page.locator('.content-split .feed').boundingBox())!;
    expect(feed.x).toBeGreaterThan(cal.x + cal.width - 1);
    expect(Math.abs(feed.y - cal.y)).toBeLessThan(5);
    expect(await page.locator('.ig .cell').count()).toBe(2);
  });
  it('a new post shows proper names and lets you upload or link the creative', async () => {
    await visit('/marketing', '.content-split');
    await page.click('button:has-text("New post")');
    await page.waitForSelector('.drawer');
    expect(errors).toEqual([]);
    const chips = await page.$$eval('.drawer .chip', c => c.map(x => x.textContent));
    expect(chips).toEqual(expect.arrayContaining(['Instagram', 'TikTok', 'YouTube', 'Pinterest']));
    expect(await page.locator('.drawer input[type=file][accept="image/*,video/*"]').count()).toBe(2);
  });
  it('a Super Admin can open the key form for each app in Settings', async () => {
    await visit('/settings?tab=integrations', '.list-item');
    await page.click('button:has-text("Connect") >> nth=0');
    await page.waitForSelector('.key-form input');
    expect(errors).toEqual([]);
  });
});
