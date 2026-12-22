// Alerts while Aṣani HQ is closed: Gmail → Google Cloud Pub/Sub → /api/gmail/push → Web Push to each device.
// The device side is played here: a real P-256 key pair, and the alert is decrypted the way a phone does (RFC 8291).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../functions/_lib/core';
import { encryptPayload, fromB64url, vapidAuth } from '../functions/_lib/push';
import { call, makeUser, settle, startEnv } from './helpers';
import { mockGmail, type GmailState } from './gmail-mock';

const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const cat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };
const te = new TextEncoder();
async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, n: number) {
  const k = await crypto.subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, k, n * 8));
}
// a phone or browser: its keys, and how it opens an alert
async function makeDevice(host = 'https://fcm.googleapis.com/fcm/send/') {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']) as CryptoKeyPair;
  const pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  const endpoint = host + crypto.randomUUID();
  return {
    endpoint, sub: { endpoint, keys: { p256dh: b64u(pub), auth: b64u(auth) } },
    async open(body: Uint8Array) {
      const salt = body.slice(0, 16), rs = new DataView(body.buffer, body.byteOffset).getUint32(16), idlen = body[20];
      const asPub = body.slice(21, 21 + idlen), data = body.slice(21 + idlen);
      expect(rs).toBe(4096); expect(idlen).toBe(65);
      const theirs = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, pair.privateKey, 256));
      const ikm = await hkdf(auth, shared, cat(te.encode('WebPush: info\0'), pub, asPub), 32);
      const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
      const nonce = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
      const key = await crypto.subtle.importKey('raw', cek as BufferSource, 'AES-GCM', false, ['decrypt']);
      const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce as BufferSource }, key, data));
      expect(plain[plain.length - 1]).toBe(2);   // the last-record marker
      return JSON.parse(new TextDecoder().decode(plain.slice(0, -1)));
    },
  };
}

describe('instant alerts (Web Push)', () => {
  let env: Env, dispose: () => Promise<void>;
  let admin: { id: string; cookie: string }, other: { id: string; cookie: string };
  const state: GmailState = { threads: [], sendAs: [] };
  let g: ReturnType<typeof mockGmail>;
  // what the push services (Apple, Google) were sent
  const pushed: { url: string; headers: Headers; body: Uint8Array }[] = [];
  const gone = new Set<string>();
  let realFetch: typeof fetch;
  const json = async (path: string, method = 'GET', body?: any, who = admin) => {
    const r = await call(env, path, { method, cookie: who.cookie, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
    return { status: r.status, body: await r.json().catch(() => null) as any };
  };
  const ago = (min: number) => new Date(Date.now() - min * 60000).toUTCString();
  const pubsub = (email: string) => ({ message: { data: btoa(JSON.stringify({ emailAddress: email, historyId: 42 })), messageId: '1' }, subscription: 'projects/p/subscriptions/s' });
  const gmailPush = async (token: string, body: any) => { const r = await call(env, '/gmail/push?token=' + encodeURIComponent(token), { method: 'POST', csrf: false, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }); await settle(); return r; };
  let pushUrl = '';

  beforeAll(async () => {
    ({ env, dispose } = await startEnv());
    admin = await makeUser(env, 'super_admin'); other = await makeUser(env, 'editor');
    await json('/admin/integrations/google/keys', 'PUT', { values: { GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'g-secret-1111' } });
    await env.DB.prepare("INSERT INTO oauth_tokens (user_id, provider, refresh_token, access_token, expires_at, scope) VALUES (?, 'google', 'r1', 'ya29.ok', ?, ?)")
      .bind(admin.id, Math.floor(Date.now() / 1000) + 3600, 'openid email https://www.googleapis.com/auth/gmail.modify').run();
    Object.assign(state, {
      sendAs: [{ sendAsEmail: 'me@asani.test', isPrimary: true }, { sendAsEmail: 'hello@asani.test' }],
      threads: [{ id: 'p1', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'pm1', from: '"Grace Obi" <grace@shop.test>', to: 'me@asani.test', subject: 'Is the balm vegan?', date: ago(1), text: 'Hi! I&#39;m looking for a gift &amp; wondered whether the Cloud Balm is vegan.' }] }],
    });
    g = mockGmail(state);
    realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : input.url;
      if (/^https:\/\/(fcm\.googleapis\.com|web\.push\.apple\.com)\//.test(url)) {
        pushed.push({ url, headers: new Headers(init?.headers), body: new Uint8Array(init.body) });
        return new Response(null, { status: gone.has(url) ? 410 : 201 });
      }
      return realFetch(input, init);
    }) as any;
  });
  afterAll(async () => { globalThis.fetch = realFetch; g?.restore(); await dispose?.(); });

  it('encrypts each alert so only that device can read it (RFC 8291)', async () => {
    const d = await makeDevice();
    const body = await encryptPayload(d.sub.keys, JSON.stringify({ title: '💌 New email', body: 'Aṣani' }));
    expect(await d.open(body)).toEqual({ title: '💌 New email', body: 'Aṣani' });
    // a fresh key and salt every time: the same alert never looks the same twice
    expect(b64u(await encryptPayload(d.sub.keys, 'x'))).not.toBe(b64u(await encryptPayload(d.sub.keys, 'x')));
  });

  it('signs alerts with one key of its own (VAPID), kept encrypted, with no personal email in it', async () => {
    const k1 = (await json('/push/key')).body.publicKey, k2 = (await json('/push/key', 'GET', undefined, other)).body.publicKey;
    expect(k1).toBe(k2); expect(fromB64url(k1).length).toBe(65);
    const stored = await env.DB.prepare("SELECT value FROM app_settings WHERE key = 'vapid'").first<{ value: string }>();
    expect(stored!.value).not.toContain('"d"');            // the private key isn't readable in the database
    const auth = await vapidAuth(env, 'https://fcm.googleapis.com/fcm/send/abc', 'https://hq.test');
    const [, jwt, key] = auth.match(/^vapid t=([^,]+), k=(.+)$/)!;
    expect(key).toBe(k1);
    const [h, p, s] = jwt.split('.');
    const claims = JSON.parse(new TextDecoder().decode(fromB64url(p)));
    expect(claims.aud).toBe('https://fcm.googleapis.com'); expect(claims.sub).toBe('https://hq.test');
    expect(claims.exp * 1000).toBeGreaterThan(Date.now());
    const verify = await crypto.subtle.importKey('raw', fromB64url(k1), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    expect(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verify, fromB64url(s), te.encode(h + '.' + p))).toBe(true);
  });

  it('signs a device up only with a real push service address and proper keys', async () => {
    const d = await makeDevice();
    expect((await json('/push/subscribe', 'POST', { ...d.sub, endpoint: 'https://evil.test/collect' })).status).toBe(400);
    expect((await json('/push/subscribe', 'POST', { ...d.sub, keys: { p256dh: 'short', auth: d.sub.keys.auth } })).status).toBe(400);
    expect((await call(env, '/push/subscribe', { method: 'POST', body: JSON.stringify(d.sub) })).status).toBe(401);
    expect((await json('/push/subscribe', 'POST', d.sub)).body.ok).toBe(true);
    expect((await json('/push/subscribe', 'POST', d.sub)).body.ok).toBe(true);   // again: still one device
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').bind(admin.id).first<{ n: number }>();
    expect(n!.n).toBe(1);
    pushed.length = 0;
    const t = await json('/push/test', 'POST');
    expect(t.body.sent).toBe(1);
    expect(pushed[0].url).toBe(d.endpoint);
    expect(pushed[0].headers.get('content-encoding')).toBe('aes128gcm');
    expect(pushed[0].headers.get('authorization')).toMatch(/^vapid t=/);
    expect((await d.open(pushed[0].body)).title).toBe('🔔 Alerts are on');
    await json('/push/unsubscribe', 'POST', { endpoint: d.endpoint });
    expect((await json('/push/test', 'POST')).status).toBe(409);
  });

  it('takes the Gmail alerts topic in Settings › Integrations › Google, and gives the Pub/Sub address only to a Super Admin', async () => {
    const bad = await json('/admin/integrations/google/keys', 'PUT', { values: { GMAIL_PUSH_TOPIC: 'gmail-asani' } });
    expect(bad.status).toBe(400); expect(bad.body.error).toMatch(/projects\/your-project-id\/topics/);
    expect((await json('/admin/integrations/google/keys', 'PUT', { values: { GMAIL_PUSH_TOPIC: 'projects/asani-hq-123/topics/gmail-asani' } })).status).toBe(200);
    const keys = (await json('/admin/integrations/keys')).body;
    pushUrl = keys.gmailPushUrl;
    expect(pushUrl).toMatch(/^https:\/\/hq\.test\/api\/gmail\/push\?token=[\w-]{20,}$/);
    expect(keys.gmailPushUrl).toBe((await json('/admin/integrations/keys')).body.gmailPushUrl);   // the same address every time
    expect((await json('/admin/integrations/keys', 'GET', undefined, other)).status).toBe(403);
  });

  it('asks Gmail to report new mail, and explains Google’s usual setup mistake plainly', async () => {
    state.watchError = 'User not authorized to perform this action.';
    const r = await json('/inbox/alerts/start', 'POST');
    expect(r.status).toBe(502); expect(r.body.error).toMatch(/gmail-api-push@system\.gserviceaccount\.com/);
    expect((await json('/inbox/alerts')).body.watch.error).toMatch(/Pub\/Sub Publisher/);
    delete state.watchError;
    const ok = await json('/inbox/alerts/start', 'POST');
    expect(ok.body.ok).toBe(true);
    expect(state.watched).toBe('projects/asani-hq-123/topics/gmail-asani');
    const a = (await json('/inbox/alerts')).body;
    expect(a.watch).toMatchObject({ email: 'me@asani.test', error: null });
    expect(a.watch.expiration).toBeGreaterThan(Date.now() + 6 * 86400000);
  });

  it('a new email reaches the phone as a 💌 alert the moment Gmail reports it, once only', async () => {
    const phone = await makeDevice('https://web.push.apple.com/');
    await json('/push/subscribe', 'POST', phone.sub);
    const token = new URL(pushUrl).searchParams.get('token')!;
    // anyone else posting there is turned away (and it needs no app header: Google calls it)
    expect((await gmailPush('wrong-token', pubsub('me@asani.test'))).status).toBe(403);
    expect((await gmailPush('', pubsub('me@asani.test'))).status).toBe(403);
    pushed.length = 0;
    expect((await gmailPush(token, pubsub('ME@asani.test'))).status).toBe(204);
    expect(pushed.length).toBe(1);
    expect(pushed[0].url).toBe(phone.endpoint);
    // like Gmail's: who and what in the bold title line, then the first lines of the email (with &#39; and &amp; read as text)
    expect(await phone.open(pushed[0].body)).toMatchObject({ title: '💌 Grace Obi · Is the balm vegan?',
      body: 'Hi! I\'m looking for a gift & wondered whether the Cloud Balm is vegan.', link: '/inbox?t=p1' });
    // Gmail reports the same change again (it does): no second alert
    await gmailPush(token, pubsub('me@asani.test'));
    expect(pushed.length).toBe(1);
    // another email arrives in the same conversation: a new alert
    state.threads[0].messages.push({ id: 'pm2', from: '"Grace Obi" <grace@shop.test>', to: 'me@asani.test', subject: 'Re: Is the balm vegan?', date: ago(0), text: 'And nut-free?' });
    await gmailPush(token, pubsub('me@asani.test'));
    expect(pushed.length).toBe(2);
    // a mailbox nobody here watches, or a message that isn't from Gmail: nothing, but still a quick answer
    expect((await gmailPush(token, pubsub('someone@else.test'))).status).toBe(204);
    expect((await gmailPush(token, { message: { data: 'not json' } })).status).toBe(204);
    expect(pushed.length).toBe(2);
  });

  it('respects “New email arrives” being off, and forgets devices the push service says are gone', async () => {
    const token = new URL(pushUrl).searchParams.get('token')!;
    state.threads.push({ id: 'p2', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'pm3', from: 'Ana <ana@lumi.test>', to: 'me@asani.test', subject: 'Samples', date: ago(0), text: 'Shipped' }] });
    await env.DB.prepare('UPDATE users SET settings = ? WHERE id = ?').bind(JSON.stringify({ notify: { mail: false } }), admin.id).run();
    pushed.length = 0;
    await gmailPush(token, pubsub('me@asani.test'));
    expect(pushed.length).toBe(0);
    await env.DB.prepare('UPDATE users SET settings = ? WHERE id = ?').bind('{}', admin.id).run();
    const devices = (await env.DB.prepare('SELECT endpoint FROM push_subscriptions WHERE user_id = ?').bind(admin.id).all<{ endpoint: string }>()).results;
    for (const d of devices) gone.add(d.endpoint);
    await gmailPush(token, pubsub('me@asani.test'));
    expect(pushed.length).toBeGreaterThan(0);
    const left = await env.DB.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').bind(admin.id).first<{ n: number }>();
    expect(left!.n).toBe(0);
  });

  it('someone assigned a task gets a 🙋‍♀️ alert on their phone', async () => {
    const phone = await makeDevice();
    await json('/push/subscribe', 'POST', phone.sub, other);
    pushed.length = 0;
    const r = await json('/records/tasks', 'POST', { title: 'Approve the label proofs', status: 'not started', assignee: other.id });
    await settle();
    expect(r.status).toBeLessThan(300);
    const mine = pushed.filter(p => p.url === phone.endpoint);
    expect(mine.length).toBe(1);
    const alert = await phone.open(mine[0].body);
    expect(alert.title).toBe('🙋‍♀️ Assigned to you');
    expect(alert.body).toContain('assigned you “Approve the label proofs”');
  });
});
