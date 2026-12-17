// Instagram (business or creator account) through Meta's official Instagram API. Two sign-ins are supported:
//   "unified"    Meta apps created from late 2026 only offer "API setup with Unified login": Facebook Login for
//                Business with a configuration ID (the configuration holds the permissions). Calls go to graph.facebook.com.
//   "instagram"  older apps with "API setup with Instagram login": Instagram's own sign-in, calls to graph.instagram.com.
// Saving a configuration ID in Settings switches to unified login.
// Read-only by design: the only permissions asked for are the basic profile and insights. Aṣani HQ never
// publishes, schedules or posts anything to Instagram, so there is no code here that could.
//
// What a sync stores (all in D1, nothing is ever deleted when you disconnect):
//   ig_daily   one row per day: the follower total seen that day, plus that day's account insights
//   ig_media   one row per Instagram post: its media, counts and post insights, and the planner post it matches
// Numbers Instagram doesn't give for an account are remembered as unavailable and shown as such, never guessed.
import { getSetting, markSync, now, setSetting, type Env } from './core';
import { openSealed, seal } from './credentials';

export const IG_SCOPES = 'instagram_business_basic,instagram_business_manage_insights';
const GRAPH = 'https://graph.instagram.com';
const FB_GRAPH = 'https://graph.facebook.com';
export type LoginMode = 'instagram' | 'unified';
export const loginMode = (env: Env): LoginMode => (env.INSTAGRAM_CONFIG_ID ? 'unified' : 'instagram');
// the read-only permissions to tick in the unified login configuration
export const UNIFIED_PERMISSIONS = ['instagram_basic', 'instagram_manage_insights'];
const version = (env: Env) => env.IG_API_VERSION || 'v24.0';
export const SYNC_EVERY_MS = 6 * 3600 * 1000;
const DAY = 86400000;

// account metrics asked for one day at a time (metric_type=total_value)
export const DAY_METRICS = ['reach', 'views', 'accounts_engaged', 'total_interactions', 'likes', 'comments', 'shares', 'saves', 'profile_views', 'website_clicks'] as const;
export const MEDIA_METRICS = ['reach', 'views', 'likes', 'comments', 'shares', 'saved', 'total_interactions'] as const;
export const METRIC_LABELS: Record<string, string> = {
  followers: 'Followers', new_followers: 'New followers', reach: 'Accounts reached', views: 'Views', accounts_engaged: 'Accounts engaged',
  total_interactions: 'Interactions', likes: 'Likes', comments: 'Comments', shares: 'Shares', saves: 'Saves', saved: 'Saves',
  profile_views: 'Profile visits', website_clicks: 'Website clicks',
};

export interface IgAccount {
  user_id: string; username: string; name: string; picture: string | null; account_type: string | null;
  followers: number | null; follows: number | null; media_count: number | null;
  connected_at: string; connected_by: string; token_expires_at: string | null;   // null: the token doesn't expire
  login?: LoginMode;
  session?: string;                 // changes on every sign-in, so a sync started before it can't overwrite it
  scopes?: string[] | null;         // unified login: the permissions Meta actually granted (null: couldn't tell)
  unsupported: string[];            // account metrics Instagram refused for this account
  unsupported_checked_at?: string;
}

export const igConfigured = (env: Env) => !!(env.INSTAGRAM_APP_ID && env.INSTAGRAM_APP_SECRET);
export const getAccount = (env: Env) => getSetting<IgAccount | null>(env, 'instagram_account', null);
const saveAccount = (env: Env, a: IgAccount | null) => setSetting(env, 'instagram_account', a);
async function getToken(env: Env): Promise<string | null> {
  const s = await getSetting<any>(env, 'instagram_token', null);
  if (!s) return null;
  try { return (await openSealed<{ token: string }>(env, s)).token; } catch { return null; }
}
const saveToken = async (env: Env, token: string | null) => setSetting(env, 'instagram_token', token ? await seal(env, { token }) : null);

export async function ensureTables(env: Env) {
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS ig_daily (day TEXT PRIMARY KEY, followers INTEGER, follows INTEGER, media_count INTEGER, metrics TEXT NOT NULL DEFAULT '{}', updated_at TEXT NOT NULL)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS ig_media (id TEXT PRIMARY KEY, post_id TEXT, caption TEXT, media_type TEXT, product_type TEXT, media_url TEXT, thumbnail_url TEXT,
      permalink TEXT, timestamp TEXT, like_count INTEGER, comments_count INTEGER, insights TEXT NOT NULL DEFAULT '{}', insights_at TEXT, updated_at TEXT NOT NULL)`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS ig_media_time ON ig_media (timestamp)'),
  ]);
}

// ═════════════════════════ talking to Instagram ═════════════════════════
export class IgError extends Error { constructor(msg: string, public status = 0, public code = 0) { super(msg); } }
type Budget = { left: number; host?: string };

async function graph(env: Env, b: Budget, path: string, params: Record<string, string>, token: string) {
  if (b.left <= 0) throw new IgError('budget');
  b.left--;
  const url = `${b.host || GRAPH}/${version(env)}/${path}?` + new URLSearchParams({ ...params, access_token: token });
  const r = await fetch(url);
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new IgError(j.error?.message || `Instagram said ${r.status}`, r.status, j.error?.code || 0);
  return j;
}

export function authorizeUrl(env: Env, redirect: string, state: string) {
  if (loginMode(env) === 'unified') return `https://www.facebook.com/${version(env)}/dialog/oauth?` + new URLSearchParams({
    client_id: env.INSTAGRAM_APP_ID!, redirect_uri: redirect, response_type: 'code', config_id: env.INSTAGRAM_CONFIG_ID!, override_default_response_type: 'true', state,
  });
  return 'https://www.instagram.com/oauth/authorize?' + new URLSearchParams({
    client_id: env.INSTAGRAM_APP_ID!, redirect_uri: redirect, response_type: 'code', scope: IG_SCOPES, state,
  });
}

// code -> short-lived token -> long-lived token (60 days), then the account's profile
export async function connect(env: Env, code: string, redirect: string, actor: string) {
  if (loginMode(env) === 'unified') return connectUnified(env, code, redirect, actor);
  const r = await fetch('https://api.instagram.com/oauth/access_token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.INSTAGRAM_APP_ID!, client_secret: env.INSTAGRAM_APP_SECRET!, grant_type: 'authorization_code', redirect_uri: redirect, code: code.replace(/#_$/, '') }),
  });
  const j: any = await r.json().catch(() => ({}));
  const short = j.access_token || j.data?.[0]?.access_token;
  if (!short) throw new IgError(j.error_message || j.error?.message || 'Instagram did not accept the sign-in.');
  const l = await fetch(`${GRAPH}/access_token?` + new URLSearchParams({ grant_type: 'ig_exchange_token', client_secret: env.INSTAGRAM_APP_SECRET!, access_token: short }));
  const lj: any = await l.json().catch(() => ({}));
  if (!lj.access_token) throw new IgError(lj.error?.message || 'Instagram did not give a long-lived token.');
  const b = { left: 5 };
  const me = await profile(env, b, lj.access_token);
  return remember(env, me, lj.access_token, new Date(Date.now() + (lj.expires_in || 60 * 86400) * 1000).toISOString(), actor, 'instagram');
}

async function remember(env: Env, me: Awaited<ReturnType<typeof profile>>, token: string, expires: string | null, actor: string, login: LoginMode, scopes?: string[] | null) {
  const before = await getAccount(env);
  const same = before?.user_id === me.user_id;
  await saveToken(env, token);
  // a new sign-in may carry new permissions, so which metrics work is checked again on the next sync
  await saveAccount(env, {
    ...me, connected_at: same ? before!.connected_at : now(), connected_by: actor, token_expires_at: expires, login, scopes: scopes ?? null, session: crypto.randomUUID(),
    unsupported: [], unsupported_checked_at: undefined,
  });
  return me;
}

// Unified login: code -> access token on graph.facebook.com, then the Instagram account the person shared
async function connectUnified(env: Env, code: string, redirect: string, actor: string) {
  const ver = version(env);
  const r = await fetch(`${FB_GRAPH}/${ver}/oauth/access_token?` + new URLSearchParams({ client_id: env.INSTAGRAM_APP_ID!, client_secret: env.INSTAGRAM_APP_SECRET!, redirect_uri: redirect, code: code.replace(/#_$/, '') }));
  const j: any = await r.json().catch(() => ({}));
  if (!j.access_token) throw new IgError(j.error?.message || 'Meta did not accept the sign-in.');
  let token: string = j.access_token, expiresIn: number | null = j.expires_in ? Number(j.expires_in) : null;
  // a short-lived user token is swapped for a 60-day one; system-user tokens set to "Never" come back without expires_in
  if (expiresIn && expiresIn < 7 * 86400) {
    const l = await fetch(`${FB_GRAPH}/${ver}/oauth/access_token?` + new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: env.INSTAGRAM_APP_ID!, client_secret: env.INSTAGRAM_APP_SECRET!, fb_exchange_token: token }));
    const lj: any = await l.json().catch(() => ({}));
    if (lj.access_token) { token = lj.access_token; expiresIn = lj.expires_in ? Number(lj.expires_in) : 60 * 86400; }
  }
  const b: Budget = { left: 8, host: FB_GRAPH };
  const { id: uid, tried } = await findAccount(env, b, token);
  if (!uid) throw new IgError(`Meta signed you in but didn't share an Instagram account with Aṣani HQ. In the configuration, make sure the Instagram account is chosen as a business asset, then connect again and select it. (Checked ${tried.join('; ')}.)`);
  const me = await profile(env, b, token, uid);
  return remember(env, me, token, expiresIn ? new Date(Date.now() + expiresIn * 1000).toISOString() : null, actor, 'unified', await grantedScopes(env, b, token));
}

// the permissions a unified login token carries, read with the app's own token; null when Meta won't say
async function grantedScopes(env: Env, b: Budget, token: string): Promise<string[] | null> {
  try {
    const d = await graph(env, { ...b, left: 1, host: FB_GRAPH }, 'debug_token', { input_token: token }, `${env.INSTAGRAM_APP_ID}|${env.INSTAGRAM_APP_SECRET}`);
    b.left--;
    return Array.isArray(d.data?.scopes) ? d.data.scopes.map(String) : null;
  } catch { return null; }
}
export const INSIGHTS_SCOPE = 'instagram_manage_insights';
// false only when Meta has said which permissions it granted and insights isn't one of them
export const hasInsights = (a: IgAccount | null) => !a || a.login !== 'unified' || !a.scopes || a.scopes.includes(INSIGHTS_SCOPE);

// The Instagram account granted to this token. Unified login tokens list it under /me/assigned_instagram_accounts;
// older Facebook-login tokens reach it through the permissions' targets or a Facebook Page.
// What each place returned is kept, so a failed sign-in can say why.
async function findAccount(env: Env, b: Budget, token: string): Promise<{ id: string | null; tried: string[] }> {
  const tried: string[] = [];
  const attempt = async (label: string, f: () => Promise<string | null>) => {
    try { const id = await f(); tried.push(`${label}: ${id ? 'found' : 'none'}`); return id; }
    catch (e: any) { if (e.message === 'budget') throw e; tried.push(`${label}: ${String(e.message).slice(0, 120)}`); return null; }
  };
  const id = await attempt('assigned Instagram accounts', async () => {
    const r = await graph(env, b, 'me/assigned_instagram_accounts', { fields: 'id,username' }, token);
    return r.data?.[0]?.id ? String(r.data[0].id) : null;
  }) || await attempt('token permissions', async () => {
    const d = await graph(env, b, 'debug_token', { input_token: token }, `${env.INSTAGRAM_APP_ID}|${env.INSTAGRAM_APP_SECRET}`);
    tried.push(`permissions granted: ${(d.data?.scopes || []).join(', ') || 'none'}`);
    for (const g of d.data?.granular_scopes || []) if (/^instagram_/.test(g.scope) && g.target_ids?.length) return String(g.target_ids[0]);
    return null;
  }) || await attempt('Facebook Pages', async () => {
    const p = await graph(env, b, 'me/accounts', { fields: 'instagram_business_account' }, token);
    const hit = (p.data || []).find((x: any) => x.instagram_business_account?.id);
    return hit ? String(hit.instagram_business_account.id) : null;
  });
  return { id, tried };
}

async function profile(env: Env, b: Budget, token: string, uid?: string) {
  const me = uid
    ? await graph(env, b, uid, { fields: 'id,username,name,profile_picture_url,followers_count,follows_count,media_count' }, token)
    : await graph(env, b, 'me', { fields: 'user_id,username,name,profile_picture_url,followers_count,follows_count,media_count,account_type' }, token);
  return {
    user_id: String(me.user_id || me.id), username: me.username || '', name: me.name || '', picture: me.profile_picture_url || null,
    account_type: me.account_type || null, followers: num(me.followers_count), follows: num(me.follows_count), media_count: num(me.media_count),
  };
}

export async function disconnect(env: Env) {
  await saveToken(env, null);
  const a = await getAccount(env);
  if (a) await saveAccount(env, null);
  await env.DB.prepare("DELETE FROM integration_status WHERE provider = 'instagram'").run();
  return a;
}

const num = (v: any) => (typeof v === 'number' && isFinite(v) ? v : v != null && v !== '' && isFinite(+v) ? +v : null);
export const dayKey = (t: number | string | Date) => new Date(t).toISOString().slice(0, 10);

// a metric's value in an insights reply, whichever shape Instagram used
function readMetric(m: any): number | null {
  if (m?.total_value?.value != null) return num(m.total_value.value);
  if (Array.isArray(m?.values) && m.values.length) return m.values.reduce((s: number, v: any) => s + (num(v.value) || 0), 0);
  return null;
}

// ═════════════════════════ sync ═════════════════════════
export interface SyncResult { ok: boolean; days: number; media: number; message: string; partial?: boolean }

export async function sync(env: Env, opts: { budget?: number; backfillDays?: number } = {}): Promise<SyncResult> {
  await ensureTables(env);
  const account = await getAccount(env);
  let token = await getToken(env);
  if (!account || !token) return { ok: false, days: 0, media: 0, message: 'Instagram is not connected.' };
  const unified = account.login === 'unified';
  const b: Budget = { left: opts.budget ?? 40, host: unified ? FB_GRAPH : GRAPH };
  try {
    // keep Instagram login's 60-day token alive (unified login tokens can't be refreshed this way)
    if (!unified && account.token_expires_at && new Date(account.token_expires_at).getTime() - Date.now() < 20 * DAY) {
      b.left--;
      const r = await fetch(`${GRAPH}/refresh_access_token?` + new URLSearchParams({ grant_type: 'ig_refresh_token', access_token: token }));
      const j: any = await r.json().catch(() => ({}));
      if (j.access_token) { token = j.access_token as string; await saveToken(env, token); account.token_expires_at = new Date(Date.now() + (j.expires_in || 60 * 86400) * 1000).toISOString(); }
    }
    const me = await profile(env, b, token, unified ? account.user_id : undefined);
    Object.assign(account, me);
    if (unified) {
      const scopes = await grantedScopes(env, b, token);
      if (scopes) { if (!account.scopes?.includes(INSIGHTS_SCOPE) && scopes.includes(INSIGHTS_SCOPE)) account.unsupported_checked_at = undefined; account.scopes = scopes; }
    }
    const insights = hasInsights(account);
    const today = dayKey(Date.now());
    await upsertDay(env, today, { followers: me.followers, follows: me.follows, media_count: me.media_count }, {});

    // daily new followers for the last 30 days (Instagram leaves this out for accounts under 100 followers)
    const since = Math.floor((Date.now() - 29 * DAY) / 1000), until = Math.floor(Date.now() / 1000);
    if (insights && !account.unsupported.includes('new_followers')) {
      try {
        const j = await graph(env, b, `${account.user_id}/insights`, { metric: 'follower_count', period: 'day', since: String(since), until: String(until) }, token);
        for (const v of j.data?.[0]?.values || []) if (v.end_time) await upsertDay(env, dayKey(new Date(v.end_time).getTime() - DAY), {}, { new_followers: num(v.value) });
      } catch (e: any) { if (e.message === 'budget') throw e; if (isUnsupported(e)) account.unsupported.push('new_followers'); }
    }

    // which account metrics this account supports: checked once, then weekly
    if (insights && (!account.unsupported_checked_at || Date.now() - new Date(account.unsupported_checked_at).getTime() > 7 * DAY)) {
      const day = Math.floor((Date.now() - DAY) / 1000);
      const bad: string[] = account.unsupported.filter(m => m === 'new_followers');
      try { await dayInsights(env, b, account.user_id, token, [...DAY_METRICS], day); }
      catch (e: any) {
        if (e.message === 'budget') throw e;
        for (const m of DAY_METRICS) {
          try { await dayInsights(env, b, account.user_id, token, [m], day); }
          catch (e2: any) { if (e2.message === 'budget') throw e2; bad.push(m); }
        }
      }
      account.unsupported = [...new Set(bad)];
      account.unsupported_checked_at = now();
    }
    const metrics = insights ? DAY_METRICS.filter(m => !account.unsupported.includes(m)) : [];

    // fill in the last N whole days that aren't stored yet, newest first; the rest wait for the next sync
    const { results: have } = await env.DB.prepare("SELECT day FROM ig_daily WHERE metrics LIKE '%\"reach\"%' OR metrics LIKE '%\"_done\"%'").all<{ day: string }>();
    const done = new Set(have.map(r => r.day));
    let days = 0;
    if (metrics.length) for (let n = 1; n <= (opts.backfillDays ?? 30); n++) {
      const start = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() - n);
      const key = dayKey(start);
      if (done.has(key) && n > 2) continue;          // the last two days are refreshed, Instagram fills them in late
      if (b.left < 12) break;                          // leave room for posts
      const vals = await dayInsights(env, b, account.user_id, token, metrics, start / 1000);
      await upsertDay(env, key, {}, { ...vals, _done: 1 });
      days++;
    }

    // posts: the latest 50, with insights for the recent ones and any never fetched
    const list = await graph(env, b, `${account.user_id}/media`, { fields: 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count', limit: '50' }, token);
    const media: any[] = list.data || [];
    const stamp = now();
    for (const m of media) {
      await env.DB.prepare(`INSERT INTO ig_media (id, caption, media_type, product_type, media_url, thumbnail_url, permalink, timestamp, like_count, comments_count, updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET caption = excluded.caption, media_type = excluded.media_type, product_type = excluded.product_type,
        media_url = excluded.media_url, thumbnail_url = excluded.thumbnail_url, permalink = excluded.permalink, timestamp = excluded.timestamp,
        like_count = excluded.like_count, comments_count = excluded.comments_count, updated_at = excluded.updated_at`)
        .bind(String(m.id), m.caption || null, m.media_type || null, m.media_product_type || null, m.media_url || null, m.thumbnail_url || null,
          m.permalink || null, m.timestamp ? new Date(m.timestamp).toISOString() : null, num(m.like_count), num(m.comments_count), stamp).run();
    }
    const { results: stale } = await env.DB.prepare(`SELECT id, media_type, product_type FROM ig_media WHERE insights_at IS NULL OR (timestamp > ? AND insights_at < ?) ORDER BY timestamp DESC LIMIT 25`)
      .bind(new Date(Date.now() - 30 * DAY).toISOString(), new Date(Date.now() - 6 * 3600 * 1000 + 60000).toISOString()).all<any>();
    let fetched = 0;
    for (const m of insights ? stale : []) {
      if (b.left < 1) break;
      const ins = await mediaInsights(env, b, m.id, token);
      await env.DB.prepare('UPDATE ig_media SET insights = ?, insights_at = ? WHERE id = ?').bind(JSON.stringify(ins), now(), m.id).run();
      fetched++;
    }
    await matchPosts(env);

    // audience, at most once a day
    const demo = await getSetting<any>(env, 'instagram_audience', null);
    if (insights && (!demo || Date.now() - new Date(demo.at).getTime() > DAY) && b.left >= 3) await setSetting(env, 'instagram_audience', await audience(env, b, account.user_id, token));

    if (!(await stillConnected(env, account))) return { ok: false, days: 0, media: 0, message: 'Instagram was disconnected or signed in again during the sync.' };
    await saveAccount(env, account);
    await markSync(env, 'instagram');
    const partial = b.left <= 0;
    return { ok: true, days, media: media.length, partial, message: `Synced ${media.length} posts${days ? ` and ${days} day${days === 1 ? '' : 's'} of insights` : ''}.${partial ? ' More history comes with the next sync.' : ''}${insights ? '' : ' Insights (reach, views, saves) need Meta’s instagram_manage_insights permission.'}` };
  } catch (e: any) {
    if (!(await stillConnected(env, account))) return { ok: false, days: 0, media: 0, message: 'Instagram was disconnected or signed in again during the sync.' };
    await saveAccount(env, account);
    if (e.message === 'budget') { await markSync(env, 'instagram'); return { ok: true, days: 0, media: 0, partial: true, message: 'Synced part of it; the rest comes with the next sync.' }; }
    const msg = e.code === 190 ? 'Instagram signed Aṣani HQ out. Connect it again in Settings › Integrations.' : e.message;
    await markSync(env, 'instagram', msg);
    return { ok: false, days: 0, media: 0, message: msg };
  }
}

const isUnsupported = (e: any) => e instanceof IgError && (e.code === 100 || /metric|support|not available|permission/i.test(e.message));

async function dayInsights(env: Env, b: Budget, uid: string, token: string, metrics: string[], since: number) {
  const j = await graph(env, b, `${uid}/insights`, { metric: metrics.join(','), period: 'day', metric_type: 'total_value', since: String(Math.floor(since)), until: String(Math.floor(since) + 86400) }, token);
  const out: Record<string, number | null> = {};
  for (const m of j.data || []) out[m.name] = readMetric(m);
  return out;
}

async function mediaInsights(env: Env, b: Budget, id: string, token: string) {
  // Stories and some older posts reject some metrics: ask for all, then fall back to the basics
  for (const set of [MEDIA_METRICS, ['reach', 'likes', 'comments', 'saved', 'shares'], ['reach']]) {
    try {
      const j = await graph(env, b, `${id}/insights`, { metric: set.join(',') }, token);
      const out: Record<string, number | null> = {};
      for (const m of j.data || []) out[m.name] = readMetric(m);
      return out;
    } catch (e: any) { if (e.message === 'budget') throw e; if (b.left < 1) break; }
  }
  return {};
}

async function audience(env: Env, b: Budget, uid: string, token: string) {
  const out: any = { at: now(), age: null, gender: null, country: null, city: null, available: false };
  for (const breakdown of ['age', 'gender', 'country']) {
    try {
      const j = await graph(env, b, `${uid}/insights`, { metric: 'follower_demographics', period: 'lifetime', metric_type: 'total_value', timeframe: 'this_month', breakdown }, token);
      const rows = j.data?.[0]?.total_value?.breakdowns?.[0]?.results || [];
      out[breakdown] = rows.map((r: any) => ({ label: String(r.dimension_values?.[0] ?? ''), value: num(r.value) || 0 })).sort((a: any, z: any) => z.value - a.value);
      out.available = true;
    } catch (e: any) { if (e.message === 'budget') break; }
  }
  return out;
}

// a sync that finishes after a disconnect (or a switch to another account) must not bring the old account back
async function stillConnected(env: Env, account: IgAccount) {
  const cur = await getAccount(env);
  return !!cur && cur.user_id === account.user_id && cur.session === account.session;
}

async function upsertDay(env: Env, day: string, cols: { followers?: number | null; follows?: number | null; media_count?: number | null }, metrics: Record<string, any>) {
  const row = await env.DB.prepare('SELECT * FROM ig_daily WHERE day = ?').bind(day).first<any>();
  const merged = { ...(row ? JSON.parse(row.metrics || '{}') : {}), ...Object.fromEntries(Object.entries(metrics).filter(([, v]) => v != null)) };
  await env.DB.prepare(`INSERT INTO ig_daily (day, followers, follows, media_count, metrics, updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(day) DO UPDATE SET followers = COALESCE(excluded.followers, ig_daily.followers), follows = COALESCE(excluded.follows, ig_daily.follows),
    media_count = COALESCE(excluded.media_count, ig_daily.media_count), metrics = excluded.metrics, updated_at = excluded.updated_at`)
    .bind(day, cols.followers ?? null, cols.follows ?? null, cols.media_count ?? null, JSON.stringify(merged), now()).run();
}

// Instagram posts are matched to planner posts (never the other way round: planner records aren't changed).
// First by the Instagram link saved on a post, then by a single Instagram post on the same day.
export async function matchPosts(env: Env) {
  const { results: media } = await env.DB.prepare('SELECT id, permalink, timestamp, post_id FROM ig_media').all<any>();
  const { results: posts } = await env.DB.prepare("SELECT id, data FROM records WHERE collection = 'posts' AND archived = 0").all<any>();
  const ps = posts.map(p => ({ id: p.id, ...JSON.parse(p.data || '{}') }));
  const norm = (u?: string) => String(u || '').replace(/[?#].*$/, '').replace(/\/+$/, '').replace(/^https?:\/\/(www\.)?/, '').toLowerCase();
  const taken = new Set<string>();
  const links = new Map<string, string>();
  for (const m of media) {
    const p = ps.find(p => p.permalink && norm(p.permalink) === norm(m.permalink));
    if (p) { links.set(m.id, p.id); taken.add(p.id); }
  }
  const onIg = (p: any) => !p.platform?.length || p.platform.includes('instagram');
  for (const m of media) {
    if (links.has(m.id) || !m.timestamp) continue;
    const day = dayKey(m.timestamp);
    const sameDayMedia = media.filter(x => x.timestamp && dayKey(x.timestamp) === day && !links.has(x.id));
    const cands = ps.filter(p => !taken.has(p.id) && onIg(p) && String(p.published_at || p.date || '').slice(0, 10) === day && (p.status === 'published' || p.status === 'scheduled'));
    if (cands.length === 1 && sameDayMedia.length === 1) { links.set(m.id, cands[0].id); taken.add(cands[0].id); }
  }
  for (const m of media) {
    const pid = links.get(m.id) || null;
    if (pid !== m.post_id) await env.DB.prepare('UPDATE ig_media SET post_id = ? WHERE id = ?').bind(pid, m.id).run();
  }
}

// ═════════════════════════ reading it back ═════════════════════════
export async function status(env: Env) {
  const a = await getAccount(env);
  const st = await env.DB.prepare("SELECT last_sync, last_error, last_error_at FROM integration_status WHERE provider = 'instagram'").first<any>();
  return {
    configured: igConfigured(env), connected: !!a,
    account: a ? { username: a.username, name: a.name, picture: a.picture, account_type: a.account_type, followers: a.followers, follows: a.follows, media_count: a.media_count, connected_at: a.connected_at } : null,
    last_sync: st?.last_sync || null, last_error: st?.last_error || null, last_error_at: st?.last_error_at || null,
    // without the insights permission every insight is unavailable, and says so, rather than showing as empty
    unsupported: a && !hasInsights(a) ? [...DAY_METRICS, 'new_followers'] : a?.unsupported || [],
    login: a?.login || null, scopes: a?.scopes ?? null, insights: a ? hasInsights(a) : null,
  };
}
export const needsSync = (s: { connected: boolean; last_sync: string | null; last_error_at?: string | null }) =>
  s.connected && (!s.last_sync || Date.now() - new Date(s.last_sync).getTime() > SYNC_EVERY_MS) && (!s.last_error_at || Date.now() - new Date(s.last_error_at).getTime() > 3600000);

export async function mediaList(env: Env) {
  await ensureTables(env);
  const { results } = await env.DB.prepare('SELECT * FROM ig_media ORDER BY timestamp DESC LIMIT 200').all<any>();
  return results.map(mediaOut);
}
const mediaOut = (m: any) => ({
  id: m.id, post_id: m.post_id, caption: m.caption, media_type: m.media_type, product_type: m.product_type,
  image: m.media_type === 'VIDEO' ? m.thumbnail_url || null : m.media_url || m.thumbnail_url || null,
  permalink: m.permalink, timestamp: m.timestamp, likes: m.like_count, comments: m.comments_count, insights: JSON.parse(m.insights || '{}'),
});
export const formatOf = (m: { media_type?: string; product_type?: string }) =>
  m.product_type === 'REELS' ? 'reel' : m.product_type === 'STORY' ? 'story' : m.media_type === 'CAROUSEL_ALBUM' ? 'carousel' : m.media_type === 'VIDEO' ? 'video' : 'static';

type Totals = Record<string, number | null>;
// the metrics the Reporting page charts day by day
export const DAILY_SERIES = ['reach', 'views', 'likes', 'comments', 'shares', 'saves', 'profile_views', 'website_clicks', 'new_followers', 'total_interactions'] as const;
// the four content metrics that matter most, in the order they're shown
export const PRIMARY = ['shares', 'saves', 'comments', 'likes'] as const;
// a post's own figures: from its insights, or Instagram's public counts for likes and comments; null when unknown
export function postMetrics(p: any) {
  const v = (x: any) => (typeof x === 'number' ? x : null);
  return { shares: v(p.insights?.shares), saves: v(p.insights?.saved), comments: v(p.insights?.comments) ?? v(p.comments), likes: v(p.insights?.likes) ?? v(p.likes) };
}
const ADDITIVE = ['views', 'total_interactions', 'likes', 'comments', 'shares', 'saves', 'profile_views', 'website_clicks', 'new_followers'];
const DAILY_SUMMED = ['reach', 'accounts_engaged']; // unique per day, so a period's figure is added up day by day

async function periodTotals(env: Env, from: string, to: string, unsupported: string[]) {
  const { results } = await env.DB.prepare('SELECT * FROM ig_daily WHERE day >= ? AND day <= ? ORDER BY day').bind(from, to).all<any>();
  const t: Totals = {};
  const covered = results.filter(r => JSON.parse(r.metrics || '{}')._done).length;
  for (const k of [...ADDITIVE, ...DAILY_SUMMED]) {
    if (unsupported.includes(k)) { t[k] = null; continue; }
    const vals = results.map(r => JSON.parse(r.metrics || '{}')[k]).filter(v => typeof v === 'number');
    t[k] = vals.length ? vals.reduce((a, b) => a + b, 0) : null;
  }
  // one row per stored day; a metric is null when that day has no figure (or the account doesn't support it), never 0 by default
  const daily = results.map(r => {
    const m = JSON.parse(r.metrics || '{}');
    const row: Record<string, any> = { day: r.day, followers: r.followers, synced: !!m._done };
    for (const k of DAILY_SERIES) row[k] = unsupported.includes(k) || typeof m[k] !== 'number' ? null : m[k];
    return row;
  });
  const withF = results.filter(r => r.followers != null);
  const followers = {
    start: withF.length ? withF[0].followers : null, end: withF.length ? withF[withF.length - 1].followers : null,
    change: withF.length >= 2 ? withF[withF.length - 1].followers - withF[0].followers : null,
    first_day: withF[0]?.day || null, last_day: withF[withF.length - 1]?.day || null,
  };
  return { totals: t, followers, days: results.length, covered, daily };
}

async function postsIn(env: Env, from: string, to: string) {
  const { results } = await env.DB.prepare('SELECT * FROM ig_media WHERE timestamp >= ? AND timestamp < ? ORDER BY timestamp DESC')
    .bind(from + 'T00:00:00.000Z', dayKey(new Date(to).getTime() + DAY) + 'T00:00:00.000Z').all<any>();
  return results.map(mediaOut);
}
const interactions = (p: any) => p.insights.total_interactions ?? ((p.insights.likes ?? p.likes ?? 0) + (p.insights.comments ?? p.comments ?? 0) + (p.insights.shares ?? 0) + (p.insights.saved ?? 0));
// per post: interactions ÷ accounts reached, averaged over the posts that have a reach
function engagementRate(posts: any[]) {
  const rated = posts.filter(p => p.insights.reach > 0);
  return rated.length ? rated.reduce((s, p) => s + interactions(p) / p.insights.reach, 0) / rated.length : null;
}

export async function overview(env: Env) {
  await ensureTables(env);
  const st = await status(env);
  const to = dayKey(Date.now() - DAY), from = dayKey(Date.now() - 30 * DAY);
  const unsupported = st.unsupported;
  const cur = await periodTotals(env, from, to, unsupported);
  const prev = await periodTotals(env, dayKey(Date.now() - 60 * DAY), dayKey(Date.now() - 31 * DAY), unsupported);
  const posts = await postsIn(env, from, to);
  const { results: hist } = await env.DB.prepare('SELECT day, followers, metrics FROM ig_daily WHERE day >= ? ORDER BY day').bind(dayKey(Date.now() - 90 * DAY)).all<any>();
  const monthStart = new Date(); monthStart.setUTCDate(1);
  const thisMonth = (await postsIn(env, dayKey(monthStart), dayKey(Date.now()))).filter(p => p.product_type !== 'STORY').length;
  // follower change over the last 30 days, today's total included
  const counted = hist.filter(h => h.followers != null && h.day >= from);
  const fchange = counted.length >= 2 ? counted[counted.length - 1].followers - counted[0].followers : null;
  return {
    ...st,
    period: { from, to, days_covered: cur.covered },
    followers: st.account?.followers ?? null,
    followers_change: fchange, followers_since: counted[0]?.day || null,
    new_followers: cur.totals.new_followers,
    totals: cur.totals, previous: prev.covered ? prev.totals : null,
    engagement_rate: engagementRate(posts), posts_rated: posts.filter(p => p.insights.reach > 0).length,
    posts_this_month: st.connected ? thisMonth : null,
    history: hist.map(h => ({ day: h.day, followers: h.followers, new_followers: JSON.parse(h.metrics || '{}').new_followers ?? null })),
  };
}

export async function report(env: Env, from: string, to: string, planner: any[]) {
  await ensureTables(env);
  const st = await status(env);
  const len = Math.round((new Date(to).getTime() - new Date(from).getTime()) / DAY) + 1;
  const pto = dayKey(new Date(from).getTime() - DAY), pfrom = dayKey(new Date(from).getTime() - len * DAY);
  const cur = await periodTotals(env, from, to, st.unsupported);
  const prev = await periodTotals(env, pfrom, pto, st.unsupported);
  const posts = await postsIn(env, from, to);
  const prevPosts = await postsIn(env, pfrom, pto);
  const byId = new Map(planner.map(p => [p.id, p]));
  const rows = posts.map(p => {
    const plan = p.post_id ? byId.get(p.post_id) : null;
    return { ...p, format: plan?.format || formatOf(p), pillar: plan?.pillar || null, title: plan?.title || null, interactions: interactions(p), rate: p.insights.reach > 0 ? interactions(p) / p.insights.reach : null,
      metrics: postMetrics(p), matched: !!plan };
  });
  const group = (key: 'format' | 'pillar') => {
    const m = new Map<string, any[]>();
    for (const r of rows) { const k = r[key] || (key === 'pillar' ? 'No pillar' : 'other'); m.set(k, [...(m.get(k) || []), r]); }
    return [...m.entries()].map(([name, rs]) => ({
      name, posts: rs.length,
      reach: sumOrNull(rs.map(r => r.insights.reach)), interactions: rs.reduce((s, r) => s + r.interactions, 0),
      avg_interactions: rs.length ? rs.reduce((s, r) => s + r.interactions, 0) / rs.length : null,
      rate: engagementRate(rs),
      // per metric: the total over posts that have the figure, and the average per such post (null when no post has it)
      metrics: Object.fromEntries(PRIMARY.map(k => {
        const vs = rs.map(r => r.metrics[k]).filter((x: any) => typeof x === 'number') as number[];
        return [k, { total: vs.length ? vs.reduce((a, b) => a + b, 0) : null, avg: vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null, posts: vs.length }];
      })),
    })).sort((a, z) => (z.avg_interactions || 0) - (a.avg_interactions || 0));
  };
  const sortBest = (a: any, z: any) => z.interactions - a.interactions;
  return {
    ...st, from, to, previous_from: pfrom, previous_to: pto,
    days: len, days_covered: cur.covered, previous_days_covered: prev.covered,
    totals: cur.totals, previous: prev.totals, daily: cur.daily,
    followers: cur.followers, previous_followers: prev.followers,
    engagement_rate: engagementRate(posts), previous_engagement_rate: engagementRate(prevPosts),
    posts: rows.length, previous_posts: prevPosts.length,
    best_posts: rows.filter(r => r.product_type !== 'REELS' && r.product_type !== 'STORY').sort(sortBest).slice(0, 5),
    best_reels: rows.filter(r => r.product_type === 'REELS').sort(sortBest).slice(0, 5),
    formats: group('format'),
    // pillars only for posts reliably matched to a planner post that has one; the rest are counted, never guessed
    pillars: rows.some(r => r.pillar) ? group('pillar').filter(g => g.name !== 'No pillar') : [],
    unmatched_posts: rows.filter(r => !r.pillar).length,
    // every post in the period with its four key figures, so the page can sort by any of them
    post_list: rows.filter(r => r.product_type !== 'STORY').map(r => ({ id: r.id, title: r.title, caption: r.caption, image: r.image, permalink: r.permalink, timestamp: r.timestamp,
      format: r.format, pillar: r.pillar, reel: r.product_type === 'REELS', metrics: r.metrics, reach: r.insights.reach ?? null, views: r.insights.views ?? null, interactions: r.interactions })),
    // a change is only shown when the previous period has at least as many synced days as this one
    comparable: cur.covered > 0 && prev.covered >= cur.covered,
    previous_daily: prev.daily,
    audience: await getSetting<any>(env, 'instagram_audience', null),
  };
}
const sumOrNull = (vs: any[]) => { const n = vs.filter(v => typeof v === 'number'); return n.length ? n.reduce((a, b) => a + b, 0) : null; };

// the Instagram posts that came from these planned posts, with their insights
export async function mediaForPosts(env: Env, postIds: string[]) {
  if (!postIds.length) return [];
  await ensureTables(env);
  const { results } = await env.DB.prepare(`SELECT * FROM ig_media WHERE post_id IN (${postIds.map(() => '?').join(',')}) ORDER BY timestamp`).bind(...postIds).all<any>();
  return results.map(mediaOut).map(m => ({ ...m, format: formatOf(m), interactions: interactions(m), reach: m.insights.reach ?? null, views: m.insights.views ?? null }));
}
