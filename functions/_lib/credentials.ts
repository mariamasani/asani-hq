// Integration keys entered in Settings > Integrations, so nobody needs the Cloudflare dashboard.
// They're encrypted (AES-GCM) before they go into the database. The encryption key is APP_SECRET
// if that Cloudflare secret exists, otherwise a random key kept in R2 (made on first use), so a
// copy of the database on its own, such as a backup, can't reveal them.
// Keys saved in Settings win; Cloudflare secrets with the same name still work as a fallback.
import type { Env } from './core';
import { b64url, getSetting, setSetting } from './core';

export const PROVIDERS = {
  shopify: {
    name: 'Shopify',
    fields: [
      { key: 'SHOPIFY_STORE_DOMAIN', label: 'Store address', placeholder: 'yourstore.myshopify.com', secret: false, required: true },
      { key: 'SHOPIFY_CLIENT_ID', label: 'Client ID', placeholder: 'From the Shopify Dev Dashboard app', secret: false, required: false },
      { key: 'SHOPIFY_CLIENT_SECRET', label: 'Client secret', placeholder: '', secret: true, required: false },
      { key: 'SHOPIFY_ADMIN_TOKEN', label: 'Admin API token (older apps, shpat_…)', placeholder: 'Only if you have an older custom app', secret: true, required: false },
    ],
  },
  klaviyo: {
    name: 'Klaviyo',
    fields: [{ key: 'KLAVIYO_PRIVATE_KEY', label: 'Private API key', placeholder: 'pk_…', secret: true, required: true }],
  },
  meta: {
    name: 'Meta Ads',
    fields: [
      { key: 'META_AD_ACCOUNT_ID', label: 'Ad account ID', placeholder: 'act_1234567890 (Ads Manager › account menu)', secret: false, required: true },
      { key: 'META_ADS_TOKEN', label: 'Access token (ads_read)', placeholder: 'A system user token from Meta Business Settings', secret: true, required: true },
    ],
  },
  drive: {
    name: 'Google Drive',
    fields: [{ key: 'GOOGLE_API_KEY', label: 'Google API key (Drive API turned on)', placeholder: 'AIza…', secret: true, required: true }],
  },
  google: {
    name: 'Google (sign-in + Calendar)',
    fields: [
      { key: 'GOOGLE_CLIENT_ID', label: 'OAuth client ID', placeholder: '….apps.googleusercontent.com', secret: false, required: true },
      { key: 'GOOGLE_CLIENT_SECRET', label: 'OAuth client secret', placeholder: '', secret: true, required: true },
      { key: 'GMAIL_PUSH_TOPIC', label: 'Gmail alerts topic (optional, for instant new-mail alerts)', placeholder: 'projects/your-project-id/topics/gmail-asani', secret: false, required: false },
    ],
  },
  instagram: {
    name: 'Instagram',
    fields: [
      { key: 'INSTAGRAM_APP_ID', label: 'App ID', placeholder: 'Meta App ID (Unified login) or Instagram app ID (older apps)', secret: false, required: true },
      { key: 'INSTAGRAM_APP_SECRET', label: 'App secret', placeholder: '', secret: true, required: true },
      { key: 'INSTAGRAM_CONFIG_ID', label: 'Configuration ID (Unified login)', placeholder: 'From Facebook Login for Business › Configurations', secret: false, required: false },
    ],
  },
} as const;
export type Provider = keyof typeof PROVIDERS;
export const isProvider = (p: string): p is Provider => Object.prototype.hasOwnProperty.call(PROVIDERS, p);
export const CREDENTIAL_KEYS = Object.values(PROVIDERS).flatMap(p => p.fields.map(f => f.key)) as string[];

type Stored = { iv: string; data: string } | null;
const SETTING = 'credentials';
const KEY_OBJECT = 'system/credentials.key';

function fromB64url(s: string) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

const keyCache = new WeakMap<object, Promise<CryptoKey>>();
async function aesKey(env: Env): Promise<CryptoKey> {
  if (env.APP_SECRET) {
    const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('asani-credentials:' + env.APP_SECRET));
    return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  let p = keyCache.get(env.FILES);
  if (!p) {
    p = (async () => {
      let obj = await env.FILES.get(KEY_OBJECT);
      if (!obj) {
        await env.FILES.put(KEY_OBJECT, b64url(crypto.getRandomValues(new Uint8Array(32))));
        obj = await env.FILES.get(KEY_OBJECT);
      }
      const raw = fromB64url((await obj!.text()).trim());
      return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    })();
    p.catch(() => keyCache.delete(env.FILES));
    keyCache.set(env.FILES, p);
  }
  return p;
}

export async function readCredentials(env: Env): Promise<Record<string, string>> {
  const s = await getSetting<Stored>(env, SETTING, null);
  if (!s) return {};
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(s.iv) }, await aesKey(env), fromB64url(s.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

export async function writeCredentials(env: Env, values: Record<string, string>) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), new TextEncoder().encode(JSON.stringify(values)));
  await setSetting(env, SETTING, { iv: b64url(iv), data: b64url(data) });
}

// any other secret value kept in app_settings (the Instagram token), sealed with the same key
export async function seal(env: Env, value: unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), new TextEncoder().encode(JSON.stringify(value)));
  return { iv: b64url(iv), data: b64url(data) };
}
export async function openSealed<T>(env: Env, s: { iv: string; data: string }): Promise<T> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(s.iv) }, await aesKey(env), fromB64url(s.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

// the environment the app runs with: Cloudflare secrets, overridden by anything saved in Settings
export async function withCredentials(env: Env): Promise<Env> {
  let saved: Record<string, string> = {};
  try { saved = await readCredentials(env); } catch (e) { console.error('Could not read saved integration keys', e); }
  const out: any = { ...env };
  for (const k of CREDENTIAL_KEYS) if (saved[k]) out[k] = saved[k];
  return out;
}

export const mask = (v?: string | null) => !v ? '' : v.length <= 8 ? '••••' : '••••' + v.slice(-4);

export function cleanValue(key: string, v: unknown): string {
  let s = String(v ?? '').trim();
  if (key === 'SHOPIFY_STORE_DOMAIN') s = s.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  return s.slice(0, 500);
}
export function validDomain(s: string) { return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(s); }
