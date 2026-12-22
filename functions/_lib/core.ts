import { roleLevel, SECTIONS, DEFAULT_PERMISSIONS, type SectionKey, type Action, type PermissionMatrix } from '../../shared/collections';

export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  SETUP_EMAIL?: string;
  APP_SECRET?: string;               // optional: encrypts keys saved in Settings > Integrations
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GMAIL_PUSH_TOPIC?: string;         // Google Cloud Pub/Sub topic Gmail posts to when mail arrives (instant alerts)
  SHOPIFY_STORE_DOMAIN?: string;     // yourstore.myshopify.com
  SHOPIFY_ADMIN_TOKEN?: string;      // legacy custom app token (shpat_...)
  SHOPIFY_CLIENT_ID?: string;        // Dev Dashboard app
  SHOPIFY_CLIENT_SECRET?: string;
  SHOPIFY_API_VERSION?: string;
  KLAVIYO_PRIVATE_KEY?: string;
  META_ADS_TOKEN?: string;           // Meta Ads: read-only reporting (Settings > Integrations)
  META_AD_ACCOUNT_ID?: string;
  KLAVIYO_REVISION?: string;
  GOOGLE_API_KEY?: string;           // Drive media in the feed preview (Settings > Integrations)
  INSTAGRAM_APP_ID?: string;         // Instagram API with Instagram Login (read-only: profile + insights)
  INSTAGRAM_APP_SECRET?: string;
  INSTAGRAM_CONFIG_ID?: string;      // Unified login (Facebook Login for Business) configuration, for Meta apps made from late 2026
  IG_API_VERSION?: string;
}

export interface User {
  id: string; email: string; name: string; title: string; avatar_file: string | null;
  role: string; status: string; settings: string; google_sub: string | null; password_hash: string | null;
  created_at: string; last_login_at: string | null;
}

export const now = () => new Date().toISOString();

export function newId(prefix: string) {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return prefix + '_' + [...b].map(x => x.toString(36).padStart(2, '0')).join('').slice(0, 18);
}

export function randomToken(bytes = 32) {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return b64url(b);
}

export function b64url(buf: ArrayBuffer | Uint8Array) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s: string) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

export async function sha256(s: string) {
  return b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}

// PBKDF2: Workers cap iterations at 100k.
const ITER = 100000;
export async function hashPassword(pw: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, key, 256);
  return `pbkdf2$${ITER}$${b64url(salt)}$${b64url(bits)}`;
}
export async function verifyPassword(pw: string, stored: string | null) {
  if (!stored) return false;
  const [alg, iterS, saltS, hashS] = stored.split('$');
  if (alg !== 'pbkdf2') return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64url(saltS), iterations: Number(iterS) }, key, 256);
  const a = fromB64url(hashS), b = new Uint8Array(bits);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// ── permissions ───────────────────────────────────────────────────
// What someone can do = their role's actions per section (Admin > Roles & permissions),
// limited to the sections their teams open up (below Admin). Overview + Planner are always open.
export type Access = Record<SectionKey, Action[]>;

export async function permissionMatrix(env: Env): Promise<PermissionMatrix> {
  const stored = await getSetting<PermissionMatrix | null>(env, 'permissions', null);
  const m: PermissionMatrix = JSON.parse(JSON.stringify(DEFAULT_PERMISSIONS));
  if (stored) for (const r of Object.keys(stored)) if (r !== 'super_admin' && m[r]) m[r] = { ...m[r], ...stored[r] };
  return m;
}

export async function userAccess(env: Env, user: User): Promise<Access> {
  const matrix = await permissionMatrix(env);
  const rolePerms = matrix[user.role] || matrix.viewer;
  let allowed: Set<string> | null = null;
  if (roleLevel(user.role) < roleLevel('admin')) {
    const { results } = await env.DB.prepare(
      'SELECT t.sections FROM teams t JOIN team_members m ON m.team_id = t.id WHERE m.user_id = ?'
    ).bind(user.id).all<{ sections: string }>();
    allowed = new Set(['overview', 'planner', 'inbox']);
    for (const r of results) for (const s of JSON.parse(r.sections || '[]')) allowed.add(s);
  }
  const out = {} as Access;
  for (const s of SECTIONS) out[s.key] = !allowed || allowed.has(s.key) ? [...(rolePerms[s.key] || [])] : [];
  if (user.role === 'super_admin') for (const s of SECTIONS) out[s.key] = ['view', 'create', 'edit', 'delete'];
  return out;
}

// edit/delete are allowed on your own records if you can create in that section
export function allowed(access: Access, section: SectionKey, action: Action, ownerId?: string | null, userId?: string) {
  const a = access[section] || [];
  if (a.includes(action)) return true;
  if ((action === 'edit' || action === 'delete') && ownerId && ownerId === userId && a.includes('create')) return true;
  return false;
}

export const can = {
  manageUsers: (u: User) => roleLevel(u.role) >= roleLevel('admin'),
  superAdmin: (u: User) => u.role === 'super_admin',
};

// the signed-in person for a request, from the session cookie (null if none)
export async function sessionUser(env: Env, request: Request): Promise<User | null> {
  const m = (request.headers.get('cookie') || '').match(/(?:^|;\s*)asani_session=([^;]+)/);
  if (!m) return null;
  return env.DB.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ? AND u.status != 'disabled'")
    .bind(await sha256(decodeURIComponent(m[1])), now()).first<User>();
}

// ── audit ─────────────────────────────────────────────────────────
export async function audit(env: Env, actor: string | null, action: string, entityType: string, entityId: string | null,
  summary: string, changes?: unknown, ip?: string | null) {
  await env.DB.prepare('INSERT INTO audit_log (actor_id, action, entity_type, entity_id, summary, changes, ip) VALUES (?,?,?,?,?,?,?)')
    .bind(actor, action, entityType, entityId, summary, changes === undefined ? null : JSON.stringify(changes), ip ?? null).run();
}

export function diff(before: Record<string, any>, after: Record<string, any>) {
  const out: Record<string, { from: any; to: any }> = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[k], b = after[k];
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) out[k] = { from: a ?? null, to: b ?? null };
  }
  return out;
}

// ── tiny cache in D1 ─────────────────────────────────────────────
// ttlSec may depend on the value, e.g. keep a partly failed answer only briefly so it's retried soon
export async function cached<T>(env: Env, key: string, ttlSec: number | ((v: T) => number), fn: () => Promise<T>, force = false): Promise<T & { _cachedAt?: string }> {
  const t = Math.floor(Date.now() / 1000);
  if (!force) {
    const row = await env.DB.prepare('SELECT value, expires_at FROM cache WHERE key = ?').bind(key).first<{ value: string; expires_at: number }>();
    if (row && row.expires_at > t) return JSON.parse(row.value);
  }
  const value: any = await fn();
  value._cachedAt = now();
  await env.DB.prepare('INSERT INTO cache (key, value, expires_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at')
    .bind(key, JSON.stringify(value), t + (typeof ttlSec === 'function' ? ttlSec(value) : ttlSec)).run();
  return value;
}

export async function getSetting<T>(env: Env, key: string, fallback: T): Promise<T> {
  const r = await env.DB.prepare('SELECT value FROM app_settings WHERE key = ?').bind(key).first<{ value: string }>();
  return r ? JSON.parse(r.value) : fallback;
}
export async function setSetting(env: Env, key: string, value: unknown) {
  await env.DB.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .bind(key, JSON.stringify(value)).run();
}

export function publicUser(u: User) {
  return {
    id: u.id, email: u.email, name: u.name, title: u.title, role: u.role, status: u.status,
    avatar: u.avatar_file ? `/api/files/${u.avatar_file}` : null,
    settings: JSON.parse(u.settings || '{}'), created_at: u.created_at, last_login_at: u.last_login_at,
    has_password: !!u.password_hash, has_google: !!u.google_sub,
  };
}

export async function markSync(env: Env, provider: string, error?: string | null) {
  if (error) await env.DB.prepare(`INSERT INTO integration_status (provider, last_error, last_error_at) VALUES (?,?,?)
    ON CONFLICT(provider) DO UPDATE SET last_error = excluded.last_error, last_error_at = excluded.last_error_at`).bind(provider, error.slice(0, 500), now()).run();
  else await env.DB.prepare(`INSERT INTO integration_status (provider, last_sync, last_error) VALUES (?,?,NULL)
    ON CONFLICT(provider) DO UPDATE SET last_sync = excluded.last_sync, last_error = NULL`).bind(provider, now()).run();
}

export async function notify(env: Env, userId: string, kind: string, title: string, collection?: string, recordId?: string) {
  await env.DB.prepare('INSERT INTO notifications (user_id, kind, title, collection, record_id) VALUES (?,?,?,?,?)')
    .bind(userId, kind, title.slice(0, 200), collection || null, recordId || null).run();
}
