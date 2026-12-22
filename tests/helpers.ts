// Test harness: runs the real API (functions/api) against a local, in-memory D1 database
// and R2 bucket from Cloudflare's own simulator, with the real migrations applied.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { onRequest } from '../functions/api/[[route]]';
import { sha256, newId, type Env } from '../functions/_lib/core';

export async function startEnv() {
  const proxy = await getPlatformProxy<Env>({ configPath: 'wrangler.toml', persist: false });
  const env = proxy.env;
  const dir = 'migrations';
  for (const f of readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    const sql = readFileSync(join(dir, f), 'utf8').split('\n').filter(l => !l.trim().startsWith('--')).join('\n');
    const stmts = sql.split(/;\s*\n/).map(s => s.trim()).filter(Boolean);
    await env.DB.batch(stmts.map(s => env.DB.prepare(s.endsWith('END') ? s + ';' : s)));
  }
  return { env, dispose: () => proxy.dispose() };
}

export async function makeUser(env: Env, role: string) {
  const id = newId('user'), token = 'tok_' + id;
  await env.DB.prepare("INSERT INTO users (id, email, name, role, status) VALUES (?,?,?,?, 'active')").bind(id, `${id}@example.com`, role, role).run();
  await env.DB.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?,?,?)')
    .bind(await sha256(token), id, new Date(Date.now() + 86400000).toISOString()).run();
  return { id, cookie: `asani_session=${token}` };
}

// work a request hands to waitUntil (it carries on after the answer, as on Cloudflare); settle() waits for it
const background: Promise<any>[] = [];
export async function settle() { while (background.length) await Promise.all(background.splice(0)); }

export async function call(env: Env, path: string, init: RequestInit & { cookie?: string; csrf?: boolean } = {}) {
  const headers = new Headers(init.headers);
  if (init.cookie) headers.set('cookie', init.cookie);
  if (init.csrf !== false) headers.set('x-asani', '1');
  const request = new Request('https://hq.test/api' + path, { ...init, headers, redirect: 'manual' });
  return onRequest({ request, env, waitUntil(p: Promise<any>) { background.push(p.catch(() => null)); }, passThroughOnException() {}, next: async () => new Response(null), params: {}, data: {}, functionPath: '' } as any);
}

export const PNG = (extra = 16) => {
  const b = new Uint8Array(8 + extra);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  for (let i = 8; i < b.length; i++) b[i] = i % 251;
  return b;
};
export const JPEG = () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

export function upload(bytes: Uint8Array, name = 'logo.png', type = 'image/png') {
  const form = new FormData();
  form.append('file', new File([bytes], name, { type }));
  return form;
}
