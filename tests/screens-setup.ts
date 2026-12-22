// The browser tests' shared set-up: the front end built fresh and served with the real API on a local database,
// and a browser signed in as a Super Admin. Each screens*.test.ts file gets its own, so the files run side by side.
// The build itself happens once, before them (tests/global-setup.ts).
import { readFileSync, existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll, expect } from 'vitest';
import type { Env } from '../functions/_lib/core';
import { call, makeUser, startEnv } from './helpers';

const TYPES: Record<string, string> = { '.webmanifest': 'application/manifest+json', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff' };
export let env: Env, dispose: () => Promise<void>, server: Server, browser: Browser, page: Page, base = '', adminCookie = '', adminId = '';
export const ids: Record<string, string> = {};
export const errors: string[] = [];

export function useScreens(dir: string) {
beforeAll(async () => {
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
    const file = join(dir, url.pathname);
    const path = existsSync(file) && extname(file) ? file : url.pathname === '/feed/' ? join(dir, 'feed/index.html')
      : url.pathname === '/feed/settings' ? join(dir, 'feed/settings.html') : join(dir, 'index.html');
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
}

export const visit = async (path: string, ready = 'main .content > *') => {
  errors.length = 0;
  await page.goto(base + path);
  await page.waitForSelector(ready);
  await page.waitForTimeout(150);
  expect(errors, path).toEqual([]);
};

