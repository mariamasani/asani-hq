// Super Admins can change the brand colours in Settings > Brand; everyone sees them.
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../functions/_lib/core';
import { DEFAULT_THEME, THEME_COLOURS, cleanTheme, isHex } from '../shared/theme';
import { call, makeUser, startEnv } from './helpers';

const css = readFileSync('src/styles.css', 'utf8');

describe('the colour list', () => {
  it('starts from the brand palette, matching the stylesheet', () => {
    expect(DEFAULT_THEME).toMatchObject({ powder: '#97C2CC', 'powder-100': '#E9F7FC', blush: '#F3C6D0', 'blush-100': '#F9E6EA', butter: '#FFF0C9', sage: '#C9DCCB', ink: '#23263A' });
    expect(THEME_COLOURS.map(c => c.label)).toEqual(['Powder Blue', 'Baby Blue', 'Petal Pink', 'Blush', 'Buttercream', 'Soft Sage', 'Text and buttons']);
    expect(DEFAULT_THEME).not.toHaveProperty('gold');
    expect(DEFAULT_THEME).not.toHaveProperty('cream');
    for (const c of THEME_COLOURS) expect(css, c.key).toContain(`--${c.key}: ${c.default};`);
  });
  it('every colour says where it is used', () => {
    for (const c of THEME_COLOURS) expect(c.usedFor.length, c.key).toBeGreaterThan(20);
  });
  it('keeps only real hex codes, filling gaps with the brand colours', () => {
    expect(isHex('#a1b2c3')).toBe(true);
    expect(isHex('red')).toBe(false);
    expect(isHex('#abc')).toBe(false);
    expect(cleanTheme({ sage: '#123abc', powder: 'url(x)', gold: '#000000' })).toEqual({ ...DEFAULT_THEME, sage: '#123ABC' });
    expect(cleanTheme(null)).toEqual(DEFAULT_THEME);
  });
  it('lighter and deeper shades are mixed from the editable colours, so they follow along', () => {
    expect(css).toMatch(/:root, \.theme-scope \{[^}]*--ink-3: color-mix\(in srgb, var\(--ink\)/);
    expect(css).toMatch(/:root, \.theme-scope \{[^}]*--butter-100: color-mix\(in srgb, var\(--butter\)/);
    expect(css).toMatch(/:root, \.theme-scope \{[^}]*--sage-100: color-mix\(in srgb, var\(--sage\)/);
  });
});

describe('saving colours', () => {
  let env: Env, dispose: () => Promise<void>, sa: { id: string; cookie: string }, admin: { cookie: string };
  beforeAll(async () => { ({ env, dispose } = await startEnv()); sa = await makeUser(env, 'super_admin'); admin = await makeUser(env, 'admin'); });
  afterAll(async () => { await dispose?.(); });
  const put = (body: any, who = sa) => call(env, '/admin/brand/theme', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cookie: who.cookie });

  it('anyone can read them, even before signing in (the sign-in page uses them)', async () => {
    const r = await call(env, '/brand/theme');
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual(DEFAULT_THEME);
  });
  it('a Super Admin can change them, and it is in the activity log', async () => {
    const r = await put({ ...DEFAULT_THEME, sage: '#B0CDB4', powder: '#88aadd' });
    expect(r.status).toBe(200);
    expect(await (await call(env, '/brand/theme')).json()).toEqual({ ...DEFAULT_THEME, sage: '#B0CDB4', powder: '#88AADD' });
    const log = await env.DB.prepare("SELECT summary, changes FROM audit_log WHERE entity_id = 'theme' ORDER BY id DESC").first<any>();
    expect(log.summary).toBe('Changed the colours: powder blue, soft sage');
    expect(JSON.parse(log.changes)['Soft Sage']).toEqual({ from: '#C9DCCB', to: '#B0CDB4' });
  });
  it('turns away anything that is not a colour', async () => {
    const r = await put({ sage: 'red; background: url(evil)' });
    expect(r.status).toBe(400);
    expect(((await r.json()) as any).error).toMatch(/Soft Sage must be a colour/);
    expect(((await (await call(env, '/brand/theme')).json()) as any).sage).toBe('#B0CDB4');
  });
  it('colours saved before the new palette don’t override it', async () => {
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('theme', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify({ ...DEFAULT_THEME, sage: '#C6A266', ink: '#2B3245' })).run();
    await env.DB.prepare("INSERT INTO app_settings (key, value) VALUES ('theme_v3', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify({ ...DEFAULT_THEME, sage: '#C6A266' })).run();
    expect(((await (await call(env, '/brand/theme')).json()) as any).sage).not.toBe('#C6A266');
  });
  it('going back to the brand colours', async () => {
    expect((await put({})).status).toBe(200);
    expect(await (await call(env, '/brand/theme')).json()).toEqual(DEFAULT_THEME);
  });
  it('only Super Admins can change them', async () => {
    expect((await put({ sage: '#000000' }, admin)).status).toBe(403);
    expect((await call(env, '/admin/brand/theme', { method: 'PUT', body: '{}' })).status).toBe(401);
  });
});

describe('the colour editor', () => {
  const settings = readFileSync('src/pages/Settings.tsx', 'utf8');
  it('lives in Settings > Brand, which only Super Admins can open', () => {
    expect(settings).toContain("{me.perms.superAdmin && tab === 'brand' && <Brand />}");
    expect(settings).toMatch(/function Brand\(\)[\s\S]*<ThemeEditor \/>/);
  });
  it('has a colour picker, a hex box and an example for every colour, plus a preview', () => {
    expect(settings).toMatch(/THEME_COLOURS\.map\(c => <div key=\{c\.key\} className="theme-row"[\s\S]*type="color"[\s\S]*hex code[\s\S]*<ThemeExample k=\{c\.key\} \/>/);
    for (const c of THEME_COLOURS) expect(settings, c.key).toContain(`case '${c.key}':`);
    expect(settings).toContain('<ThemePreview />');
  });
  it('every page loads the saved colours as it opens', () => {
    expect(readFileSync('src/main.tsx', 'utf8')).toMatch(/loadTheme\(\);\ncreateRoot/);
  });
});
