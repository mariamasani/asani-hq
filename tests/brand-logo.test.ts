import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sniffImage, validateLogo, MAX_LOGO_BYTES } from '../functions/_lib/brand';
import type { Env } from '../functions/_lib/core';
import { JPEG, PNG, call, makeUser, startEnv, upload } from './helpers';

let env: Env, dispose: () => Promise<void>;
let superAdmin: { id: string; cookie: string }, admin: { id: string; cookie: string }, editor: { id: string; cookie: string };

beforeAll(async () => {
  ({ env, dispose } = await startEnv());
  superAdmin = await makeUser(env, 'super_admin');
  admin = await makeUser(env, 'admin');
  editor = await makeUser(env, 'editor');
});
afterAll(async () => { await dispose?.(); });
// every test starts with the original logos
beforeEach(async () => {
  for (const slot of ['main', 'light', 'favicon']) await call(env, `/admin/brand/logo/${slot}`, { method: 'DELETE', cookie: superAdmin.cookie });
});

const brandSetting = async () => {
  const r = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'brand'").first<{ value: string }>();
  return r ? JSON.parse(r.value) : {};
};

describe('image checks', () => {
  it('recognises PNG, JPG and WebP from the file bytes', () => {
    expect(sniffImage(PNG())).toBe('image/png');
    expect(sniffImage(JPEG())).toBe('image/jpeg');
    expect(sniffImage(new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8 '))).toBe('image/webp');
  });
  it('refuses SVG, text and other files, whatever they are called', () => {
    expect(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(sniffImage(new TextEncoder().encode('GIF89a......'))).toBeNull();
    expect(sniffImage(new Uint8Array([0x89, 0x50]))).toBeNull();
  });
  it('refuses empty and oversized files', () => {
    expect(validateLogo(new Uint8Array())).toEqual({ ok: false, error: 'That file is empty.' });
    expect(validateLogo(PNG(MAX_LOGO_BYTES))).toMatchObject({ ok: false });
    expect(validateLogo(PNG())).toEqual({ ok: true, mime: 'image/png' });
  });
});

describe('logo shown on the site', () => {
  it('uses the logo that ships with the code until a super admin uploads one', async () => {
    const main = await call(env, '/brand/logo/main');
    expect(main.status).toBe(302);
    expect(main.headers.get('location')).toBe('/brand/logo-gold.png');
    const light = await call(env, '/brand/logo/light');
    expect(light.headers.get('location')).toBe('/brand/logo-white.png');
  });
  it('the favicon: the one that ships with the code until a super admin uploads their own', async () => {
    const r = await call(env, '/brand/logo/favicon', { csrf: false });
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('/favicon.png');
    // only a super admin can change it
    expect((await call(env, '/admin/brand/logo/favicon', { method: 'PUT', body: upload(PNG()), cookie: admin.cookie })).status).toBe(403);
    const put = await call(env, '/admin/brand/logo/favicon', { method: 'PUT', body: upload(PNG(), 'icon.png'), cookie: superAdmin.cookie });
    expect(put.status).toBe(200);
    const now = await call(env, '/brand/logo/favicon', { csrf: false });
    expect(now.status).toBe(200);
    expect(now.headers.get('content-type')).toBe('image/png');
    // the main logo is untouched
    expect((await call(env, '/brand/logo/main')).headers.get('location')).toBe('/brand/logo-gold.png');
    // and the browser tab asks the site for it
    expect(readFileSync('index.html', 'utf8')).toContain('<link rel="icon" href="/api/brand/logo/favicon" />');
  });
  it('is public, because the sign-in page shows it before anyone signs in', async () => {
    const r = await call(env, '/brand/logo/light', { csrf: false });
    expect(r.status).toBe(302);
  });
  it('404s for an unknown logo name', async () => {
    expect((await call(env, '/brand/logo/..%2F..%2Fsecrets')).status).toBe(404);
    expect((await call(env, '/brand/logo/other')).status).toBe(404);
  });
});

describe('super admin changes the logo in Settings', () => {
  it('uploads a new logo and the site serves it straight away', async () => {
    const bytes = PNG(64);
    const put = await call(env, '/admin/brand/logo/main', { method: 'PUT', body: upload(bytes, 'new logo.png'), cookie: superAdmin.cookie });
    expect(put.status).toBe(200);
    const view = await put.json() as any;
    expect(view.main).toMatchObject({ custom: true, name: 'new logo.png', size: bytes.length });
    expect(view.light.custom).toBe(false);

    const got = await call(env, '/brand/logo/main');
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('image/png');
    expect(got.headers.get('cache-control')).toBe('no-cache');
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(bytes);
    // the other logo is untouched
    expect((await call(env, '/brand/logo/light')).status).toBe(302);
  });

  it('answers 304 when the browser already has the current logo', async () => {
    await call(env, '/admin/brand/logo/main', { method: 'PUT', body: upload(PNG()), cookie: superAdmin.cookie });
    const first = await call(env, '/brand/logo/main');
    const etag = first.headers.get('etag')!;
    await first.arrayBuffer();
    expect(etag).toBeTruthy();
    const again = await call(env, '/brand/logo/main', { headers: { 'if-none-match': etag } });
    expect(again.status).toBe(304);
  });

  it('stores the type it detected, not the one the browser claimed', async () => {
    await call(env, '/admin/brand/logo/main', { method: 'PUT', body: upload(JPEG(), 'logo.png', 'image/png'), cookie: superAdmin.cookie });
    expect((await call(env, '/brand/logo/main')).headers.get('content-type')).toBe('image/jpeg');
  });

  it('replacing a logo deletes the old file from storage', async () => {
    await call(env, '/admin/brand/logo/main', { method: 'PUT', body: upload(PNG(10)), cookie: superAdmin.cookie });
    const oldKey = (await brandSetting()).main.file;
    await call(env, '/admin/brand/logo/main', { method: 'PUT', body: upload(PNG(20)), cookie: superAdmin.cookie });
    const newKey = (await brandSetting()).main.file;
    expect(newKey).not.toBe(oldKey);
    expect(await env.FILES.head(oldKey)).toBeNull();
    expect(await env.FILES.head(newKey)).not.toBeNull();
  });

  it('can go back to the original logo', async () => {
    await call(env, '/admin/brand/logo/light', { method: 'PUT', body: upload(PNG()), cookie: superAdmin.cookie });
    const key = (await brandSetting()).light.file;
    const del = await call(env, '/admin/brand/logo/light', { method: 'DELETE', cookie: superAdmin.cookie });
    expect(del.status).toBe(200);
    expect(((await del.json()) as any).light.custom).toBe(false);
    expect((await call(env, '/brand/logo/light')).headers.get('location')).toBe('/brand/logo-white.png');
    expect(await env.FILES.head(key)).toBeNull();
  });

  it('records each change in the activity log', async () => {
    await call(env, '/admin/brand/logo/main', { method: 'PUT', body: upload(PNG(), 'gold.png'), cookie: superAdmin.cookie });
    await call(env, '/admin/brand/logo/main', { method: 'DELETE', cookie: superAdmin.cookie });
    const { results } = await env.DB.prepare("SELECT actor_id, summary FROM audit_log WHERE entity_id = 'brand' ORDER BY id DESC LIMIT 2").all<any>();
    expect(results.map(r => r.summary)).toEqual(['Restored the original main logo', 'Changed the main logo']);
    expect(results.every(r => r.actor_id === superAdmin.id)).toBe(true);
  });

  it('lists both logos for the Brand settings tab', async () => {
    const r = await call(env, '/admin/brand', { cookie: superAdmin.cookie });
    expect(r.status).toBe(200);
    const body = await r.json() as any;
    expect(Object.keys(body)).toEqual(['main', 'light', 'favicon']);
    expect(body.favicon).toMatchObject({ label: 'Favicon', custom: false, url: '/api/brand/logo/favicon' });
    expect(body.main).toMatchObject({ label: 'Main logo', custom: false, url: '/api/brand/logo/main' });
  });
});

describe('bad uploads are refused', () => {
  const expectRefused = async (body: BodyInit, msg: RegExp) => {
    const r = await call(env, '/admin/brand/logo/main', { method: 'PUT', body, cookie: superAdmin.cookie });
    expect(r.status).toBe(400);
    expect(((await r.json()) as any).error).toMatch(msg);
    expect(await brandSetting()).toEqual({});
  };
  it('an SVG, even one named .png', () => expectRefused(upload(new TextEncoder().encode('<svg onload="alert(1)"/>'), 'logo.png'), /PNG, JPG or WebP/));
  it('a file over 2 MB', () => expectRefused(upload(PNG(MAX_LOGO_BYTES)), /under 2 MB/));
  it('an empty file', () => expectRefused(upload(new Uint8Array()), /empty/));
  it('a request with no file', () => expectRefused(new FormData(), /Choose an image/));
  it('an unknown logo name', async () => {
    const r = await call(env, '/admin/brand/logo/other', { method: 'PUT', body: upload(PNG()), cookie: superAdmin.cookie });
    expect(r.status).toBe(404);
  });
  it('a request from outside the app (no CSRF header)', async () => {
    const r = await call(env, '/admin/brand/logo/main', { method: 'PUT', body: upload(PNG()), cookie: superAdmin.cookie, csrf: false });
    expect(r.status).toBe(400);
    expect(await brandSetting()).toEqual({});
  });
});

describe('only super admins can change the logo', () => {
  for (const [who, user] of [['an admin', () => admin], ['an editor', () => editor]] as const) {
    it(`${who} cannot upload, reset or view the brand settings`, async () => {
      const put = await call(env, '/admin/brand/logo/main', { method: 'PUT', body: upload(PNG()), cookie: user().cookie });
      expect(put.status).toBe(403);
      expect((await call(env, '/admin/brand/logo/main', { method: 'DELETE', cookie: user().cookie })).status).toBe(403);
      expect((await call(env, '/admin/brand', { cookie: user().cookie })).status).toBe(403);
      expect(await brandSetting()).toEqual({});
    });
  }
  it('someone signed out cannot upload', async () => {
    const r = await call(env, '/admin/brand/logo/main', { method: 'PUT', body: upload(PNG()) });
    expect(r.status).toBe(401);
  });
  it('an admin cannot sneak the logo in through the general settings endpoint', async () => {
    const r = await call(env, '/admin/settings/brand', { method: 'PUT', body: JSON.stringify({ main: { file: 'x' } }), headers: { 'content-type': 'application/json' }, cookie: admin.cookie });
    expect(r.status).toBe(403);
  });
});

describe('the front end uses the changeable logo', () => {
  const files = (d: string): string[] => readdirSync(d).flatMap(f => statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]);
  it('no screen points at the built-in logo files directly', () => {
    const hits = files('src').filter(f => /\.tsx?$/.test(f) && /\/brand\/logo-(gold|white|ink)\.png/.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
