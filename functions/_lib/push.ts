// Alerts on your phone or computer, even when Aṣani HQ is closed (Web Push).
// Each device that turns alerts on gives us an address at its push service (Apple, Google, Mozilla) and two keys.
// An alert is encrypted for that device alone (RFC 8291, aes128gcm) and signed with our own key pair (VAPID,
// RFC 8292), made once and kept encrypted like the integration keys. The push services never see what it says.
import type { Env } from './core';
import { b64url, getSetting, setSetting } from './core';
import { openSealed, seal } from './credentials';

export type PushMessage = { title: string; body: string; link: string; tag?: string };
type Sub = { endpoint: string; p256dh: string; auth: string };

const enc = new TextEncoder();
export const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const concat = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of parts) { out.set(p, i); i += p.length; } return out; };

const ready = new WeakSet<object>();
export async function ensurePushTables(env: Env) {
  if (ready.has(env.DB)) return;
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      ua TEXT, created_at TEXT NOT NULL, last_ok_at TEXT)`),
    // what has already been sent, so an email alerts once however many times Gmail says something changed
    env.DB.prepare('CREATE TABLE IF NOT EXISTS push_sent (user_id TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (user_id, key))'),
  ]);
  ready.add(env.DB);
}

// ── our signing key (VAPID) ──────────────────────────────────────────────
let cachedKeys: Promise<{ publicKey: string; privateKey: CryptoKey }> | null = null;
export function vapidKeys(env: Env) {
  if (!cachedKeys) cachedKeys = (async () => {
    let stored = await getSetting<{ iv: string; data: string } | null>(env, 'vapid', null);
    let jwk: JsonWebKey & { pub?: string };
    if (stored) jwk = await openSealed(env, stored);
    else {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
      jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
      jwk.pub = b64url(await crypto.subtle.exportKey('raw', pair.publicKey));
      await setSetting(env, 'vapid', await seal(env, jwk));
      // two requests at once could both make a key: the first one saved wins
      stored = await getSetting(env, 'vapid', null);
      if (stored) jwk = await openSealed(env, stored);
    }
    const { pub, ...priv } = jwk;
    return { publicKey: pub!, privateKey: await crypto.subtle.importKey('jwk', priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']) };
  })().catch(e => { cachedKeys = null; throw e; });
  return cachedKeys;
}
// the signed token that says the alert comes from us; "sub" is the site's own address (no personal email)
export async function vapidAuth(env: Env, endpoint: string, site: string) {
  const { publicKey, privateKey } = await vapidKeys(env);
  const head = b64url(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: site })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, enc.encode(head + '.' + body));
  return `vapid t=${head}.${body}.${b64url(sig)}, k=${publicKey}`;
}

// ── encrypting an alert for one device (RFC 8291) ──────────────────────
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const key = await crypto.subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, key, bytes * 8));
}
export async function encryptPayload(sub: { p256dh: string; auth: string }, text: string, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const uaPublic = fromB64url(sub.p256dh), authSecret = fromB64url(sub.auth);
  const mine = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
  const theirs = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, mine.privateKey, 256));
  const ikm = await hkdf(authSecret, shared, concat(enc.encode('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(text), new Uint8Array([2]))));
  const head = new Uint8Array(21); head.set(salt); new DataView(head.buffer).setUint32(16, 4096); head[20] = asPublic.length;
  return concat(head, asPublic, sealed);
}

// ── devices ──────────────────────────────────────────────────────────────
const PUSH_HOSTS = /^https:\/\/([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//;
const bytesLen = (v: unknown) => { try { return typeof v === 'string' && /^[A-Za-z0-9_-]+={0,2}$/.test(v) ? fromB64url(v).length : -1; } catch { return -1; } };
export const validSubscription = (s: any): s is Sub => !!s && typeof s.endpoint === 'string' && PUSH_HOSTS.test(s.endpoint) && s.endpoint.length < 1000
  && bytesLen(s.p256dh) === 65 && bytesLen(s.auth) === 16;
export async function subscribe(env: Env, userId: string, s: Sub, ua: string) {
  await ensurePushTables(env);
  await env.DB.prepare(`INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth, ua, created_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua`)
    .bind(s.endpoint, userId, s.p256dh, s.auth, ua.slice(0, 200), new Date().toISOString()).run();
}
export async function unsubscribe(env: Env, userId: string, endpoint: string) {
  await ensurePushTables(env);
  await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').bind(endpoint, userId).run();
}
export async function devices(env: Env, userId: string) {
  await ensurePushTables(env);
  return (await env.DB.prepare('SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?').bind(userId).all<Sub>()).results;
}

// send one alert to every device of this person; devices the push service says are gone are forgotten
export async function sendPush(env: Env, userId: string, msg: PushMessage, site: string) {
  const subs = await devices(env, userId);
  let sent = 0;
  await Promise.all(subs.map(async s => {
    try {
      const r = await fetch(s.endpoint, { method: 'POST', body: await encryptPayload(s, JSON.stringify(msg)), headers: {
        Authorization: await vapidAuth(env, s.endpoint, site), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high',
        ...(msg.tag ? { Topic: msg.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32) } : {}) } });
      if (r.status === 404 || r.status === 410) await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(s.endpoint).run();
      else if (r.ok) { sent++; await env.DB.prepare('UPDATE push_subscriptions SET last_ok_at = ? WHERE endpoint = ?').bind(new Date().toISOString(), s.endpoint).run(); }
      else console.error('push refused', r.status, await r.text().catch(() => ''));
    } catch (e) { console.error('push failed', e); }
  }));
  return sent;
}
// only once per key (an email message, a notification)
export async function sendOnce(env: Env, userId: string, key: string, msg: PushMessage, site: string) {
  await ensurePushTables(env);
  const r = await env.DB.prepare('INSERT OR IGNORE INTO push_sent (user_id, key, at) VALUES (?, ?, ?)').bind(userId, key, new Date().toISOString()).run();
  if (!r.meta.changes) return 0;
  return sendPush(env, userId, { ...msg, tag: msg.tag || key }, site);
}
