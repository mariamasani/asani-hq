// Connecting Shopify, Klaviyo and Google from Settings, with no Cloudflare dashboard.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../functions/_lib/core';
import { call, makeUser, startEnv } from './helpers';

let env: Env, dispose: () => Promise<void>;
let superAdmin: { id: string; cookie: string }, admin: { cookie: string };
beforeAll(async () => {
  ({ env, dispose } = await startEnv());
  superAdmin = await makeUser(env, 'super_admin');
  admin = await makeUser(env, 'admin');
});
afterAll(async () => { await dispose?.(); });

const json = { 'content-type': 'application/json' };
const save = (p: string, values: Record<string, string>, cookie = superAdmin.cookie) =>
  call(env, `/admin/integrations/${p}/keys`, { method: 'PUT', headers: json, body: JSON.stringify({ values }), cookie });
const keys = async () => (await (await call(env, '/admin/integrations/keys', { cookie: superAdmin.cookie })).json()) as any;
const status = async () => (await (await call(env, '/admin/integrations', { cookie: superAdmin.cookie })).json()) as any[];

describe('connecting an app from Settings', () => {
  it('starts with nothing connected', async () => {
    expect((await status()).find(i => i.key === 'klaviyo').configured).toBe(false);
  });

  it('a super admin saves a Klaviyo key and the app uses it straight away', async () => {
    const r = await save('klaviyo', { KLAVIYO_PRIVATE_KEY: 'pk_live_abcdef123456' });
    expect(r.status).toBe(200);
    expect((await status()).find(i => i.key === 'klaviyo').configured).toBe(true);
  });

  it('never sends a saved secret back to the browser', async () => {
    const k = await keys();
    const f = k.providers.klaviyo[0];
    expect(f).toMatchObject({ set: true, source: 'settings', value: '••••3456' });
    expect(JSON.stringify(k)).not.toContain('pk_live_abcdef123456');
  });

  it('stores keys encrypted, not as plain text in the database', async () => {
    const row = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'credentials'").first<{ value: string }>();
    expect(row!.value).not.toContain('pk_live');
    expect(Object.keys(JSON.parse(row!.value))).toEqual(['iv', 'data']);
    expect(await env.FILES.head('system/credentials.key')).not.toBeNull();
  });

  it('leaving a secret box blank keeps the saved one', async () => {
    await save('klaviyo', { KLAVIYO_PRIVATE_KEY: '' });
    expect((await keys()).providers.klaviyo[0].value).toBe('••••3456');
  });

  it('logs which keys changed, without the keys themselves', async () => {
    const { results } = await env.DB.prepare("SELECT summary, changes FROM audit_log WHERE entity_type = 'integration'").all<any>();
    expect(results.map(r => r.summary)).toContain('Updated Klaviyo keys');
    expect(results.map(r => r.changes).join()).not.toContain('pk_live');
  });

  it('Shopify: tidies the store address and checks it', async () => {
    const bad = await save('shopify', { SHOPIFY_STORE_DOMAIN: 'asani.com', SHOPIFY_CLIENT_ID: 'id', SHOPIFY_CLIENT_SECRET: 'shh' });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as any).error).toMatch(/myshopify\.com/);
    const ok = await save('shopify', { SHOPIFY_STORE_DOMAIN: 'https://Asani.myshopify.com/admin', SHOPIFY_CLIENT_ID: 'client-1', SHOPIFY_CLIENT_SECRET: 'secret-xyz-9876' });
    expect(ok.status).toBe(200);
    const s = (await status()).find(i => i.key === 'shopify');
    expect(s).toMatchObject({ configured: true, detail: 'asani.myshopify.com' });
  });

  it('Shopify: needs a client ID and secret, or a token', async () => {
    await call(env, '/admin/integrations/shopify/keys', { method: 'DELETE', cookie: superAdmin.cookie });
    const r = await save('shopify', { SHOPIFY_STORE_DOMAIN: 'asani.myshopify.com' });
    expect(r.status).toBe(400);
  });

  it('Google: saving the keys turns on Google sign-in, and shows the redirect address to give Google', async () => {
    expect(((await (await call(env, '/auth/status')).json()) as any).google).toBe(false);
    await save('google', { GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'g-secret-1111' });
    expect(((await (await call(env, '/auth/status')).json()) as any).google).toBe(true);
    expect((await keys()).googleRedirect).toBe('https://hq.test/api/auth/google/callback');
  });

  it('disconnecting removes the saved keys', async () => {
    const r = await call(env, '/admin/integrations/klaviyo/keys', { method: 'DELETE', cookie: superAdmin.cookie });
    expect(r.status).toBe(200);
    expect((await status()).find(i => i.key === 'klaviyo').configured).toBe(false);
  });
});

describe('who can change keys', () => {
  it('admins can see the integrations list but not the keys', async () => {
    expect((await call(env, '/admin/integrations', { cookie: admin.cookie })).status).toBe(200);
    expect((await call(env, '/admin/integrations/keys', { cookie: admin.cookie })).status).toBe(403);
    expect((await save('klaviyo', { KLAVIYO_PRIVATE_KEY: 'pk_evil' }, admin.cookie)).status).toBe(403);
    expect((await call(env, '/admin/integrations/klaviyo/keys', { method: 'DELETE', cookie: admin.cookie })).status).toBe(403);
  });
  it('signed-out visitors get nothing', async () => {
    expect((await save('klaviyo', { KLAVIYO_PRIVATE_KEY: 'x' }, '')).status).toBe(401);
  });
  it('unknown apps are refused', async () => {
    expect((await save('myspace', { X: 'y' })).status).toBe(404);
  });
});
