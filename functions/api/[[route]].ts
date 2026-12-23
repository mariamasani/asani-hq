import { Hono, type Context } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import {
  type Env, type User, type Access, audit, can, diff, hashPassword, verifyPassword, newId, randomToken, sha256, now,
  userAccess, allowed, permissionMatrix, publicUser, getSetting, setSetting, notify, markSync,
} from '../_lib/core';
import {
  salesSummary, channelSales, latestOrders, orderLocations, inventory, klaviyoSummary, calendarEvents, createCalendarEvent, shopifyOrderSearch, testIntegration,
  shopifyConfigured, klaviyoConfigured, googleConfigured, type Range,
} from '../_lib/integrations';
import { afterCreate, afterUpdate } from '../_lib/automations';
import { PROVIDERS, CREDENTIAL_KEYS, cleanValue, isProvider, mask, readCredentials, validDomain, withCredentials, writeCredentials } from '../_lib/credentials';
import { LOGO_SLOTS, isLogoSlot, sniffImage, validateLogo, type BrandSettings } from '../_lib/brand';
import { THEME_COLOURS, THEME_SETTING, DEFAULT_THEME, cleanTheme, isHex } from '../../shared/theme';
import * as ig from '../_lib/instagram';
import * as gmail_ from '../_lib/gmail';
import * as push from '../_lib/push';
import { VIEWS, allTags, applyOverrides, overridesFor, type View } from '../../shared/inbox';
import * as camp from '../_lib/campaigns';
import { channelKind } from '../../shared/campaigns';
import { emailSmsReport } from '../_lib/klaviyo';
import { campaignSales } from '../_lib/integrations';
import * as meta from '../_lib/meta';
import { campaignTag } from '../../shared/attribution';
import { LISTS, POST_FORMATS, campaignStage, cleanFolder, duplicateData, libraryCategory, libraryItem, placePostStatus } from '../../shared/collections';
import { cleanChecklist, cleanMilestones, nextDue } from '../../shared/planner';
import { DEV_PIPELINE, cleanLog, complianceStatus, normaliseCompliance, normaliseProduct, normaliseSupplier, productStatus, supplierKind } from '../../shared/products';
import * as prod from '../_lib/products';
import { deleteCalendarEvent, getCalendarEvent, updateCalendarEvent } from '../_lib/gcal';
import { checkFolder, createFolder, libraryFolders, removeFolder, renameFolder } from '../_lib/library';
import { buildFeed, getFeedSettings, getPillars, pillarCounts, saveFeedSettings, savePillars } from '../_lib/feed';
import type { Pillar } from '../_lib/feed';
import { COLLECTION_MAP, COLLECTIONS, ROLES, ACTIONS, DEFAULT_PERMISSIONS, roleLevel, SECTIONS, type SectionKey, type Action } from '../../shared/collections';

type Vars = { user: User; access: Access };
const app = new Hono<{ Bindings: Env; Variables: Vars }>().basePath('/api');

const COOKIE = 'asani_session';
const SESSION_DAYS = 30;
const ip = (c: any) => c.req.header('cf-connecting-ip') || null;
const origin = (c: any) => new URL(c.req.url).origin;

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: err.message || 'Something went wrong' }, 500);
});

// CSRF: every write must come from our own front end
app.use('*', async (c, next) => {
  // (Google's Pub/Sub posting a Gmail change is the one outside caller: it's checked by its own token below)
  if (!['GET', 'HEAD', 'OPTIONS'].includes(c.req.method) && c.req.header('x-asani') !== '1' && c.req.path !== '/api/gmail/push') {
    return c.json({ error: 'Bad request' }, 400);
  }
  await next();
});

// integration keys saved in Settings > Integrations join the Cloudflare secrets
app.use('*', async (c, next) => {
  if (!c.req.path.startsWith('/api/brand/')) c.env = await withCredentials(c.env);
  await next();
});

async function startSession(c: any, user: User) {
  const token = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000);
  await c.env.DB.prepare('INSERT INTO sessions (id, user_id, expires_at, ip, ua) VALUES (?,?,?,?,?)')
    .bind(await sha256(token), user.id, expires.toISOString(), ip(c), (c.req.header('user-agent') || '').slice(0, 200)).run();
  await c.env.DB.prepare("UPDATE users SET last_login_at = ?, status = CASE WHEN status = 'invited' THEN 'active' ELSE status END WHERE id = ?")
    .bind(now(), user.id).run();
  setCookie(c, COOKIE, token, { httpOnly: true, secure: new URL(c.req.url).protocol === 'https:', sameSite: 'Lax', path: '/', expires });
}

// ═════════════════════════ public auth routes ═════════════════════════
app.get('/auth/status', async c => {
  const n = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
  return c.json({ needsSetup: !n?.n, google: googleConfigured(c.env), setupEmailSet: !!c.env.SETUP_EMAIL });
});

app.post('/auth/setup', async c => {
  const n = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM users').first<{ n: number }>();
  if (n?.n) return c.json({ error: 'Already set up' }, 400);
  const { email, name, password } = await c.req.json<any>();
  if (!c.env.SETUP_EMAIL || String(email).toLowerCase() !== c.env.SETUP_EMAIL.toLowerCase())
    return c.json({ error: 'That email does not match SETUP_EMAIL in your Cloudflare settings.' }, 403);
  if (!password || String(password).length < 10) return c.json({ error: 'Use at least 10 characters.' }, 400);
  const id = newId('usr');
  await c.env.DB.prepare("INSERT INTO users (id, email, name, role, status, password_hash) VALUES (?,?,?,?, 'active', ?)")
    .bind(id, email, name || '', 'super_admin', await hashPassword(password)).run();
  await audit(c.env, id, 'create', 'user', id, `Set up Aṣani HQ as super admin`, null, ip(c));
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<User>();
  await startSession(c, user!);
  return c.json({ ok: true });
});

app.post('/auth/login', async c => {
  const { email, password } = await c.req.json<any>();
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(String(email || '').trim()).first<User>();
  const ok = user && user.status !== 'disabled' && (await verifyPassword(String(password || ''), user.password_hash));
  if (!ok) {
    await audit(c.env, user?.id || null, 'login_failed', 'auth', null, `Failed sign-in for ${String(email).slice(0, 80)}`, null, ip(c));
    return c.json({ error: 'Email or password is not right.' }, 401);
  }
  await startSession(c, user!);
  await audit(c.env, user!.id, 'login', 'auth', user!.id, 'Signed in with password', null, ip(c));
  return c.json({ ok: true });
});

app.post('/auth/logout', async c => {
  const t = getCookie(c, COOKIE);
  if (t) await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256(t)).run();
  deleteCookie(c, COOKIE, { path: '/' });
  return c.json({ ok: true });
});

app.get('/auth/invite/:token', async c => {
  const row = await c.env.DB.prepare('SELECT u.email, u.name FROM invites i JOIN users u ON u.id = i.user_id WHERE i.id = ? AND i.expires_at > ?')
    .bind(await sha256(c.req.param('token')), now()).first();
  if (!row) return c.json({ error: 'This invite has expired or was already used.' }, 404);
  return c.json(row);
});

app.post('/auth/invite/:token', async c => {
  const hash = await sha256(c.req.param('token'));
  const inv = await c.env.DB.prepare('SELECT * FROM invites WHERE id = ? AND expires_at > ?').bind(hash, now()).first<any>();
  if (!inv) return c.json({ error: 'This invite has expired or was already used.' }, 404);
  const { name, password } = await c.req.json<any>();
  if (!password || String(password).length < 10) return c.json({ error: 'Use at least 10 characters.' }, 400);
  await c.env.DB.prepare("UPDATE users SET password_hash = ?, name = COALESCE(NULLIF(?, ''), name), status = 'active', updated_at = ? WHERE id = ?")
    .bind(await hashPassword(password), name || '', now(), inv.user_id).run();
  await c.env.DB.prepare('DELETE FROM invites WHERE user_id = ?').bind(inv.user_id).run();
  const user = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(inv.user_id).first<User>();
  await audit(c.env, user!.id, 'update', 'user', user!.id, 'Accepted invite and set a password', null, ip(c));
  await startSession(c, user!);
  return c.json({ ok: true });
});

// Google sign-in (also connects Google Calendar)
const GOOGLE_SCOPES = 'openid email profile https://www.googleapis.com/auth/calendar.events';
app.get('/auth/google', async c => {
  if (!googleConfigured(c.env)) return c.text('Google sign-in is not set up yet.', 400);
  const state = randomToken(18);
  // ?gmail=1 adds Gmail for the Inbox (Google keeps the calendar permission too)
  const gmail = !!c.req.query('gmail');
  await c.env.DB.prepare('INSERT INTO oauth_states (id, purpose) VALUES (?, ?)').bind(state, gmail ? 'gmail' : c.req.query('consent') ? 'consent' : 'login').run();
  const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID!, redirect_uri: origin(c) + '/api/auth/google/callback', response_type: 'code',
    scope: GOOGLE_SCOPES + (gmail ? ' ' + gmail_.GMAIL_SCOPE : ''), access_type: 'offline', include_granted_scopes: 'true', state,
    prompt: c.req.query('consent') ? 'consent' : 'select_account',
  });
  return c.redirect(url);
});

app.get('/auth/google/callback', async c => {
  const state = c.req.query('state') || '';
  const st = await c.env.DB.prepare("SELECT * FROM oauth_states WHERE id = ? AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-15 minutes')").bind(state).first();
  await c.env.DB.prepare('DELETE FROM oauth_states WHERE id = ?').bind(state).run();
  if (!st || !c.req.query('code')) return c.redirect('/login?error=google');
  const tok: any = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code: c.req.query('code')!, client_id: c.env.GOOGLE_CLIENT_ID!, client_secret: c.env.GOOGLE_CLIENT_SECRET!, redirect_uri: origin(c) + '/api/auth/google/callback', grant_type: 'authorization_code' }),
  }).then(r => r.json());
  if (!tok.access_token) return c.redirect('/login?error=google');
  const info: any = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tok.access_token}` } }).then(r => r.json());
  if (!info.email || !info.email_verified) return c.redirect('/login?error=google');
  let user = await c.env.DB.prepare('SELECT * FROM users WHERE email = ? OR google_sub = ?').bind(info.email, info.sub).first<User>();
  if (!user || user.status === 'disabled') {
    await audit(c.env, null, 'login_failed', 'auth', null, `Google sign-in refused for ${info.email} (not invited)`, null, ip(c));
    return c.redirect('/login?error=not_invited');
  }
  await c.env.DB.prepare("UPDATE users SET google_sub = ?, name = CASE WHEN name = '' THEN ? ELSE name END WHERE id = ?").bind(info.sub, info.name || '', user.id).run();
  await c.env.DB.prepare(`INSERT INTO oauth_tokens (user_id, provider, refresh_token, access_token, expires_at, scope) VALUES (?, 'google', ?, ?, ?, ?)
    ON CONFLICT(user_id, provider) DO UPDATE SET access_token = excluded.access_token, expires_at = excluded.expires_at, scope = excluded.scope,
    refresh_token = COALESCE(excluded.refresh_token, oauth_tokens.refresh_token)`)
    .bind(user.id, tok.refresh_token || null, tok.access_token, Math.floor(Date.now() / 1000) + (tok.expires_in || 3600), tok.scope || '').run();
  await startSession(c, user);
  await audit(c.env, user.id, 'login', 'auth', user.id, 'Signed in with Google', null, ip(c));
  if ((st as any).purpose === 'gmail') {
    const ok = String(tok.scope || '').includes('gmail');
    if (ok) await audit(c.env, user.id, 'config', 'integration', 'gmail', `Connected Gmail (${info.email})`, null, ip(c));
    return c.redirect(ok ? '/inbox' : '/inbox?gmail=denied');
  }
  return c.redirect('/');
});

// The colours: public, so the sign-in page is in the brand colours too.
app.get('/brand/theme', async c => {
  c.header('cache-control', 'no-cache');
  return c.json(cleanTheme(await getSetting(c.env, THEME_SETTING, DEFAULT_THEME)));
});
// Brand logo: public, because the sign-in page shows it before anyone is signed in.
// Serves the super admin's upload if there is one, otherwise the logo that ships with the code.
app.get('/brand/logo/:slot', async c => {
  const slot = c.req.param('slot');
  if (!isLogoSlot(slot)) return c.json({ error: 'Not found' }, 404);
  const rec = (await getSetting<BrandSettings>(c.env, 'brand', {}))[slot];
  const obj = rec ? await c.env.FILES.get(rec.file) : null;
  if (!rec || !obj) return new Response(null, { status: 302, headers: { Location: LOGO_SLOTS[slot].default, 'Cache-Control': 'no-cache' } });
  const etag = obj.httpEtag;
  const headers = { 'Content-Type': rec.mime, 'Cache-Control': 'no-cache', ETag: etag, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" };
  if (c.req.header('if-none-match') === etag) { obj.body.cancel(); return new Response(null, { status: 304, headers }); }
  return new Response(obj.body, { headers });
});

// ═════════════════════════ instant new-mail alerts ═════════════════════════
// Gmail → Google Cloud Pub/Sub → here, the moment mail arrives. The address carries a random token only this app
// and your Pub/Sub subscription know. Always answers quickly (Pub/Sub retries anything slow or failed).
const sameText = (a: string, b: string) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
app.post('/gmail/push', async c => {
  if (!sameText(c.req.query('token') || '', await gmail_.pushToken(c.env))) return c.json({ error: 'Not allowed' }, 403);
  const b = await c.req.json<any>().catch(() => null);
  let data: any = null;
  try { data = JSON.parse(atob(String(b?.message?.data || ''))); } catch { /* not a Gmail message: nothing to do */ }
  const email = String(data?.emailAddress || '').toLowerCase();
  if (!email) return c.body(null, 204);
  const site = origin(c);
  const work = Promise.all((await gmail_.watchersFor(c.env, email)).map(u => alertNewMail(c.env, u, site))).catch(e => console.error('gmail push', e));
  try { c.executionCtx.waitUntil(work); } catch { await work; }
  return c.body(null, 204);
});
// like Gmail's own: the sender and subject in the bold title line, the first lines of the email underneath
const mailAlert = (m: { id: string; from: string; subject: string; preview?: string }) => ({
  title: `💌 ${m.from} · ${m.subject.slice(0, 120)}`, body: m.preview || 'New email', link: '/inbox?t=' + encodeURIComponent(m.id) });
// new emails (from the last half hour, not yet alerted) go to the person's devices as 💌 alerts
async function alertNewMail(env: Env, userId: string, site: string) {
  const u = await env.DB.prepare("SELECT settings FROM users WHERE id = ? AND status != 'disabled'").bind(userId).first<{ settings: string | null }>();
  if (!u || JSON.parse(u.settings || '{}').notify?.mail === false) return;
  gmail_.watch(env, userId).catch(() => null);   // keeps Gmail's watch renewed
  if (!(await push.devices(env, userId)).length) return;
  const since = Date.now() - 30 * 60000;
  const fresh = (await gmail_.newMail(env, userId, true)).filter(m => Date.parse(m.at) >= since).slice(0, 5);
  for (const m of fresh) await push.sendOnce(env, userId, 'm' + m.id + ':' + m.msg,
    mailAlert(m), site);
}

// ═════════════════════════ everything below needs a session ═════════════════════════
app.use('*', async (c, next) => {
  const t = getCookie(c, COOKIE);
  if (!t) return c.json({ error: 'Not signed in' }, 401);
  const row = await c.env.DB.prepare("SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ? AND u.status != 'disabled'")
    .bind(await sha256(t), now()).first<User>();
  if (!row) { deleteCookie(c, COOKIE, { path: '/' }); return c.json({ error: 'Not signed in' }, 401); }
  c.set('user', row);
  c.set('access', await userAccess(c.env, row));
  await next();
});

const may = (c: any, section: SectionKey, action: Action = 'view', owner?: string | null) => allowed(c.get('access'), section, action, owner, c.get('user').id);
const forbid = (c: any, msg = 'You don’t have access to that.') => c.json({ error: msg }, 403);
const visibleCollections = (c: any) => COLLECTIONS.filter(d => may(c, d.section));

app.get('/me', async c => {
  const u = c.get('user');
  const teams = await c.env.DB.prepare('SELECT t.id, t.name, t.colour FROM teams t JOIN team_members m ON m.team_id = t.id WHERE m.user_id = ?').bind(u.id).all();
  const google = await c.env.DB.prepare("SELECT refresh_token IS NOT NULL AS connected, scope FROM oauth_tokens WHERE user_id = ? AND provider = 'google'").bind(u.id).first<any>();
  return c.json({
    user: publicUser(u), teams: teams.results, access: c.get('access'),
    categories: await getSetting(c.env, 'categories', []),
    pillars: await getPillars(c.env),
    lists: await camp.getLists(c.env),
    calendarConnected: !!google?.connected, calendarCanWrite: !!google?.scope?.includes('calendar.events'), googleAvailable: googleConfigured(c.env),
    perms: { manageUsers: can.manageUsers(u), superAdmin: can.superAdmin(u) },
  });
});

app.patch('/me', async c => {
  const u = c.get('user');
  const body = await c.req.json<any>();
  const settings = { ...JSON.parse(u.settings || '{}'), ...(body.settings || {}) };
  const next = { name: body.name ?? u.name, title: body.title ?? u.title };
  await c.env.DB.prepare('UPDATE users SET name = ?, title = ?, settings = ?, updated_at = ? WHERE id = ?')
    .bind(String(next.name).slice(0, 80), String(next.title).slice(0, 80), JSON.stringify(settings), now(), u.id).run();
  const changes = diff({ name: u.name, title: u.title }, next);
  if (Object.keys(changes).length) await audit(c.env, u.id, 'update', 'user', u.id, 'Updated their profile', changes, ip(c));
  return c.json({ ok: true });
});

app.post('/me/password', async c => {
  const u = c.get('user');
  const { current, next } = await c.req.json<any>();
  if (u.password_hash && !(await verifyPassword(current || '', u.password_hash))) return c.json({ error: 'Current password is not right.' }, 400);
  if (!next || String(next).length < 10) return c.json({ error: 'Use at least 10 characters.' }, 400);
  await c.env.DB.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(await hashPassword(next), now(), u.id).run();
  await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').bind(u.id, await sha256(getCookie(c, COOKIE)!)).run();
  await audit(c.env, u.id, 'update', 'user', u.id, 'Changed their password (other devices signed out)', null, ip(c));
  return c.json({ ok: true });
});

app.post('/me/avatar', async c => {
  const u = c.get('user');
  const form = await c.req.formData();
  const f = form.get('file') as unknown as File;
  if (!f || !f.type.startsWith('image/') || f.size > 3_000_000) return c.json({ error: 'Choose an image under 3MB.' }, 400);
  const id = await storeFile(c, f);
  await c.env.DB.prepare('UPDATE users SET avatar_file = ? WHERE id = ?').bind(id, u.id).run();
  return c.json({ ok: true, avatar: `/api/files/${id}` });
});

app.get('/me/sessions', async c => {
  const { results } = await c.env.DB.prepare('SELECT created_at, ip, ua, expires_at FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC').bind(c.get('user').id, now()).all();
  return c.json(results);
});
app.post('/me/sessions/revoke', async c => {
  const u = c.get('user');
  await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').bind(u.id, await sha256(getCookie(c, COOKIE)!)).run();
  await audit(c.env, u.id, 'update', 'user', u.id, 'Signed out of all other devices', null, ip(c));
  return c.json({ ok: true });
});
app.post('/me/google/disconnect', async c => {
  await c.env.DB.prepare("DELETE FROM oauth_tokens WHERE user_id = ? AND provider = 'google'").bind(c.get('user').id).run();
  return c.json({ ok: true });
});

// ── directory (everyone can see who is on the team, for assigning) ──
app.get('/directory', async c => {
  const users = await c.env.DB.prepare("SELECT id, name, email, title, avatar_file, role FROM users WHERE status != 'disabled' ORDER BY name").all<any>();
  const teams = await c.env.DB.prepare('SELECT id, name, colour FROM teams ORDER BY name').all();
  return c.json({
    users: users.results.map(u => ({ id: u.id, name: u.name || u.email, email: u.email, title: u.title, role: u.role, avatar: u.avatar_file ? `/api/files/${u.avatar_file}` : null })),
    teams: teams.results,
  });
});


app.get('/admin/users', async c => {
  if (!can.manageUsers(c.get('user'))) return forbid(c);
  const users = await c.env.DB.prepare('SELECT * FROM users ORDER BY created_at').all<User>();
  const mem = await c.env.DB.prepare('SELECT team_id, user_id FROM team_members').all<any>();
  return c.json(users.results.map(u => ({ ...publicUser(u), teams: mem.results.filter(m => m.user_id === u.id).map(m => m.team_id) })));
});

function mayManage(actor: User, targetRole: string, newRole?: string) {
  const a = roleLevel(actor.role);
  if (a < roleLevel('admin')) return false;
  if (actor.role === 'super_admin') return true;
  return roleLevel(targetRole) < a && (!newRole || roleLevel(newRole) < a);
}

async function makeInvite(c: any, userId: string) {
  const token = randomToken();
  await c.env.DB.prepare('DELETE FROM invites WHERE user_id = ?').bind(userId).run();
  await c.env.DB.prepare('INSERT INTO invites (id, user_id, expires_at) VALUES (?,?,?)').bind(await sha256(token), userId, new Date(Date.now() + 7 * 86400000).toISOString()).run();
  return `${origin(c)}/invite/${token}`;
}

app.post('/admin/users', async c => {
  const actor = c.get('user');
  const { email, name, role = 'viewer', teams = [], title = '' } = await c.req.json<any>();
  if (!ROLES.includes(role) || !mayManage(actor, 'viewer', role)) return forbid(c, 'You cannot give someone that level of access.');
  if (!/^\S+@\S+\.\S+$/.test(email || '')) return c.json({ error: 'Add a valid email.' }, 400);
  const exists = await c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first();
  if (exists) return c.json({ error: 'Someone with that email is already here.' }, 400);
  const id = newId('usr');
  await c.env.DB.prepare('INSERT INTO users (id, email, name, title, role, status, invited_by) VALUES (?,?,?,?,?,\'invited\',?)')
    .bind(id, email.trim(), name || '', title, role, actor.id).run();
  for (const t of teams) await c.env.DB.prepare('INSERT OR IGNORE INTO team_members (team_id, user_id) VALUES (?,?)').bind(t, id).run();
  const link = await makeInvite(c, id);
  await audit(c.env, actor.id, 'invite', 'user', id, `Invited ${email} as ${role}`, { role, teams }, ip(c));
  return c.json({ ok: true, id, inviteLink: link });
});

app.post('/admin/users/:id/invite', async c => {
  const actor = c.get('user');
  const target = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(c.req.param('id')).first<User>();
  if (!target || !mayManage(actor, target.role)) return forbid(c);
  const link = await makeInvite(c, target.id);
  await audit(c.env, actor.id, 'invite', 'user', target.id, `Made a new invite / password reset link for ${target.email}`, null, ip(c));
  return c.json({ inviteLink: link });
});

app.patch('/admin/users/:id', async c => {
  const actor = c.get('user');
  const target = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(c.req.param('id')).first<User>();
  if (!target) return c.json({ error: 'Not found' }, 404);
  const body = await c.req.json<any>();
  if (target.id === actor.id && (body.role || body.status)) return c.json({ error: 'Ask another admin to change your own access.' }, 400);
  if (!mayManage(actor, target.role, body.role)) return forbid(c, 'You cannot change this person’s access.');
  if (body.role && !ROLES.includes(body.role)) return c.json({ error: 'Unknown role' }, 400);
  if (target.role === 'super_admin' && body.role && body.role !== 'super_admin') {
    const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'super_admin' AND status != 'disabled'").first<{ n: number }>();
    if ((n?.n || 0) <= 1) return c.json({ error: 'There must always be at least one super admin.' }, 400);
  }
  const before: any = { role: target.role, status: target.status, name: target.name, title: target.title };
  const after: any = { ...before, ...Object.fromEntries(['role', 'status', 'name', 'title'].filter(k => body[k] !== undefined).map(k => [k, body[k]])) };
  await c.env.DB.prepare('UPDATE users SET role = ?, status = ?, name = ?, title = ?, updated_at = ? WHERE id = ?')
    .bind(after.role, after.status, after.name, after.title, now(), target.id).run();
  const changes: any = diff(before, after);
  if (Array.isArray(body.teams)) {
    const old = (await c.env.DB.prepare('SELECT team_id FROM team_members WHERE user_id = ?').bind(target.id).all<any>()).results.map(r => r.team_id).sort();
    await c.env.DB.prepare('DELETE FROM team_members WHERE user_id = ?').bind(target.id).run();
    for (const t of body.teams) await c.env.DB.prepare('INSERT OR IGNORE INTO team_members (team_id, user_id) VALUES (?,?)').bind(t, target.id).run();
    if (JSON.stringify(old) !== JSON.stringify([...body.teams].sort())) changes.teams = { from: old, to: body.teams };
  }
  if (after.status === 'disabled') await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id).run();
  if (Object.keys(changes).length) {
    const action = changes.role ? 'role_change' : changes.status ? (after.status === 'disabled' ? 'suspend' : 'reactivate') : 'update';
    await audit(c.env, actor.id, action, 'user', target.id, `Updated ${target.email}`, changes, ip(c));
  }
  return c.json({ ok: true });
});

app.delete('/admin/users/:id', async c => {
  const actor = c.get('user');
  const target = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(c.req.param('id')).first<User>();
  if (!target) return c.json({ error: 'Not found' }, 404);
  if (target.id === actor.id) return c.json({ error: 'You cannot remove yourself.' }, 400);
  if (!mayManage(actor, target.role)) return forbid(c);
  // Removing keeps their name on past work and in the audit log but blocks access for good.
  await c.env.DB.prepare("UPDATE users SET status = 'disabled', password_hash = NULL, google_sub = NULL, email = email || '#removed-' || ?, updated_at = ? WHERE id = ?")
    .bind(Date.now(), now(), target.id).run();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(target.id),
    c.env.DB.prepare('DELETE FROM team_members WHERE user_id = ?').bind(target.id),
    c.env.DB.prepare('DELETE FROM oauth_tokens WHERE user_id = ?').bind(target.id),
    c.env.DB.prepare('DELETE FROM invites WHERE user_id = ?').bind(target.id),
  ]);
  await audit(c.env, actor.id, 'remove', 'user', target.id, `Removed ${target.email}`, { role: target.role }, ip(c));
  return c.json({ ok: true });
});

app.get('/admin/teams', async c => {
  const teams = await c.env.DB.prepare('SELECT * FROM teams ORDER BY name').all<any>();
  const mem = await c.env.DB.prepare('SELECT team_id, user_id FROM team_members').all<any>();
  return c.json(teams.results.map(t => ({ ...t, sections: JSON.parse(t.sections), members: mem.results.filter(m => m.team_id === t.id).map(m => m.user_id) })));
});

app.post('/admin/teams', async c => {
  const actor = c.get('user');
  if (!can.manageUsers(actor)) return forbid(c);
  const { name, colour = 'almond', description = '', sections = ['today', 'tasks'] } = await c.req.json<any>();
  if (!name) return c.json({ error: 'Give the team a name.' }, 400);
  const id = newId('team');
  const valid = sections.filter((s: string) => SECTIONS.some(x => x.key === s));
  await c.env.DB.prepare('INSERT INTO teams (id, name, colour, description, sections) VALUES (?,?,?,?,?)').bind(id, name, colour, description, JSON.stringify(valid)).run();
  await audit(c.env, actor.id, 'create', 'team', id, `Created team ${name}`, { sections: valid }, ip(c));
  return c.json({ ok: true, id });
});

app.patch('/admin/teams/:id', async c => {
  const actor = c.get('user');
  if (!can.manageUsers(actor)) return forbid(c);
  const t = await c.env.DB.prepare('SELECT * FROM teams WHERE id = ?').bind(c.req.param('id')).first<any>();
  if (!t) return c.json({ error: 'Not found' }, 404);
  const body = await c.req.json<any>();
  const before = { name: t.name, colour: t.colour, description: t.description, sections: JSON.parse(t.sections) };
  const after = { ...before, ...Object.fromEntries(Object.entries(body).filter(([k]) => k in before)) } as any;
  after.sections = (after.sections || []).filter((s: string) => SECTIONS.some(x => x.key === s));
  await c.env.DB.prepare('UPDATE teams SET name = ?, colour = ?, description = ?, sections = ? WHERE id = ?')
    .bind(after.name, after.colour, after.description, JSON.stringify(after.sections), t.id).run();
  if (Array.isArray(body.members)) {
    await c.env.DB.prepare('DELETE FROM team_members WHERE team_id = ?').bind(t.id).run();
    for (const u of body.members) await c.env.DB.prepare('INSERT OR IGNORE INTO team_members (team_id, user_id) VALUES (?,?)').bind(t.id, u).run();
  }
  await audit(c.env, actor.id, 'update', 'team', t.id, `Updated team ${after.name}`, { ...diff(before, after), ...(body.members ? { members: { from: null, to: body.members } } : {}) }, ip(c));
  return c.json({ ok: true });
});

app.delete('/admin/teams/:id', async c => {
  const actor = c.get('user');
  if (!can.manageUsers(actor)) return forbid(c);
  const t = await c.env.DB.prepare('SELECT * FROM teams WHERE id = ?').bind(c.req.param('id')).first<any>();
  if (!t) return c.json({ error: 'Not found' }, 404);
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM team_members WHERE team_id = ?').bind(t.id), c.env.DB.prepare('DELETE FROM teams WHERE id = ?').bind(t.id)]);
  await audit(c.env, actor.id, 'delete', 'team', t.id, `Deleted team ${t.name}`, null, ip(c));
  return c.json({ ok: true });
});


app.get('/admin/activity', async c => {
  if (!can.manageUsers(c.get('user'))) return forbid(c);
  const { actor, entity, action, q, before, from, to } = c.req.query();
  const where: string[] = [], args: any[] = [];
  if (actor) { where.push('a.actor_id = ?'); args.push(actor); }
  if (entity) { where.push('a.entity_type = ?'); args.push(entity); }
  if (action) { where.push('a.action = ?'); args.push(action); }
  if (q) { where.push('a.summary LIKE ?'); args.push(`%${q}%`); }
  if (from) { where.push('a.created_at >= ?'); args.push(from); }
  if (to) { where.push('a.created_at < ?'); args.push(to); }
  if (before) { where.push('a.id < ?'); args.push(Number(before)); }
  const limit = c.req.query('all') === '1' ? 5000 : 100;
  const { results } = await c.env.DB.prepare(`SELECT a.*, u.name AS actor_name, u.email AS actor_email FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT ${limit}`).bind(...args).all<any>();
  return c.json(results.map(r => ({ ...r, changes: r.changes ? JSON.parse(r.changes) : null })));
});

// ── workspace settings, permissions, integrations ──
app.get('/admin/settings', async c => {
  if (!can.manageUsers(c.get('user'))) return forbid(c);
  return c.json({ restock: await getSetting(c.env, 'restock', { lowStockUnits: 50, leadTimeDays: 60 }), categories: await getSetting(c.env, 'categories', []) });
});
app.put('/admin/settings/:key', async c => {
  const actor = c.get('user'); const key = c.req.param('key');
  if (!['restock', 'categories'].includes(key) || !can.manageUsers(actor)) return forbid(c);
  const before = await getSetting(c.env, key, null); const value = await c.req.json<any>();
  await setSetting(c.env, key, value);
  await audit(c.env, actor.id, 'config', 'setting', key, `Changed ${key} settings`, { from: before, to: value }, ip(c));
  return c.json({ ok: true });
});

// ── calendar categories, edited from the Planner by anyone who can edit it: rename, recolour, add, and remove
// one that nothing uses. The ones the app files things under (posts, campaigns, emails, Google meetings…) stay. ──
const CORE_CATEGORIES = ['content', 'email', 'campaign', 'launch', 'product', 'meeting', 'admin', 'reminder'];
const CATEGORY_COLLECTIONS = COLLECTIONS.filter(d => d.fields.some(f => f.type === 'category')).map(d => d.key);
const categoryUse = async (env: Env, id: string) => (await env.DB.prepare(
  `SELECT COUNT(*) n FROM records WHERE archived = 0 AND collection IN (${CATEGORY_COLLECTIONS.map(() => '?').join(',')}) AND json_extract(data, '$.category') = ?`)
  .bind(...CATEGORY_COLLECTIONS, id).first<{ n: number }>())?.n || 0;
app.put('/planner/categories', async c => {
  if (!may(c, 'planner', 'edit')) return forbid(c);
  const body = await c.req.json<any>().catch(() => null);
  const list = Array.isArray(body?.categories) ? body.categories : null;
  if (!list || !list.length || list.length > 30) return c.json({ error: 'Send between 1 and 30 categories.' }, 400);
  const before: { id: string; label: string; colour: string }[] = await getSetting(c.env, 'categories', []);
  const out: { id: string; label: string; colour: string }[] = [], seen = new Set<string>(), labels = new Set<string>();
  for (const x of list) {
    const label = String(x?.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 40), colour = String(x?.colour ?? '');
    if (!label) return c.json({ error: 'Every category needs a name.' }, 400);
    if (!/^#[0-9a-f]{6}$/i.test(colour)) return c.json({ error: `“${label}” needs a colour.` }, 400);
    if (labels.has(label.toLowerCase())) return c.json({ error: `There are two categories called “${label}”.` }, 400);
    labels.add(label.toLowerCase());
    // a known id keeps its records; anything else is a new category, given an id here
    let id = typeof x?.id === 'string' && before.some(b => b.id === x.id) ? x.id : '';
    if (!id) { const base = 'c-' + (label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24) || 'category'); id = base; for (let n = 2; seen.has(id) || before.some(b => b.id === id); n++) id = `${base}-${n}`; }
    if (seen.has(id)) return c.json({ error: 'A category is listed twice.' }, 400);
    seen.add(id); out.push({ id, label, colour: colour.toUpperCase() });
  }
  for (const b of before.filter(b => !seen.has(b.id))) {
    if (CORE_CATEGORIES.includes(b.id)) return c.json({ error: `“${b.label}” is used by the app itself, so it can be renamed or recoloured but not removed.` }, 400);
    const n = await categoryUse(c.env, b.id);
    if (n) return c.json({ error: `“${b.label}” is used by ${n} ${n === 1 ? 'task or project' : 'tasks and projects'}. Move them to another category first.` }, 409);
  }
  await setSetting(c.env, 'categories', out);
  await audit(c.env, c.get('user').id, 'config', 'setting', 'categories', 'Changed the calendar categories', { from: before, to: out }, ip(c));
  return c.json({ categories: out });
});
app.get('/planner/categories/usage', async c => {
  if (!may(c, 'planner', 'view')) return forbid(c);
  const cats: { id: string }[] = await getSetting(c.env, 'categories', []);
  return c.json({ core: CORE_CATEGORIES, usage: Object.fromEntries(await Promise.all(cats.map(async x => [x.id, await categoryUse(c.env, x.id)]))) });
});

// ── brand logo (Super Admin only) ──
const brandView = (b: BrandSettings) => Object.fromEntries(Object.entries(LOGO_SLOTS).map(([k, v]) => {
  const r = b[k as keyof BrandSettings];
  return [k, { label: v.label, custom: !!r, name: r?.name ?? null, size: r?.size ?? null, updated_at: r?.updated_at ?? null, url: `/api/brand/logo/${k}` }];
}));
// ── colours (Super Admin only) ──
app.put('/admin/brand/theme', async c => {
  const actor = c.get('user');
  if (!can.superAdmin(actor)) return forbid(c, 'Only a Super Admin can change the colours.');
  const body = await c.req.json<any>().catch(() => ({}));
  const bad = THEME_COLOURS.filter(t => body?.[t.key] != null && !isHex(body[t.key]));
  if (bad.length) return c.json({ error: `${bad.map(t => t.label).join(', ')} must be a colour like #C6A266.` }, 400);
  const before = cleanTheme(await getSetting(c.env, THEME_SETTING, DEFAULT_THEME));
  const next = cleanTheme(body);
  await setSetting(c.env, THEME_SETTING, next);
  const changes = Object.fromEntries(THEME_COLOURS.filter(t => before[t.key] !== next[t.key]).map(t => [t.label, { from: before[t.key], to: next[t.key] }]));
  if (Object.keys(changes).length) await audit(c.env, actor.id, 'config', 'setting', 'theme', `Changed the colours: ${Object.keys(changes).join(', ').toLowerCase()}`, changes, ip(c));
  return c.json(next);
});
app.get('/admin/brand', async c => {
  if (!can.superAdmin(c.get('user'))) return forbid(c, 'Only a Super Admin can change the logo.');
  return c.json(brandView(await getSetting<BrandSettings>(c.env, 'brand', {})));
});
app.put('/admin/brand/logo/:slot', async c => {
  const actor = c.get('user'); const slot = c.req.param('slot');
  if (!can.superAdmin(actor)) return forbid(c, 'Only a Super Admin can change the logo.');
  if (!isLogoSlot(slot)) return c.json({ error: 'Not found' }, 404);
  let f: File | null = null;
  try { const v = (await c.req.formData()).get('file'); f = v && typeof v !== 'string' ? v as unknown as File : null; } catch { /* not a form */ }
  if (!f) return c.json({ error: 'Choose an image to upload.' }, 400);
  if (f.size > 2_000_000) return c.json({ error: 'The logo must be under 2 MB.' }, 400);
  const bytes = new Uint8Array(await f.arrayBuffer());
  const check = validateLogo(bytes);
  if ('error' in check) return c.json({ error: check.error }, 400);
  const brand = await getSetting<BrandSettings>(c.env, 'brand', {});
  const before = brand[slot];
  const key = `brand/${slot}/${newId('logo')}`;
  await c.env.FILES.put(key, bytes, { httpMetadata: { contentType: check.mime } });
  const name = f.name.replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'logo';
  brand[slot] = { file: key, name, mime: check.mime, size: bytes.length, updated_at: now(), updated_by: actor.id };
  await setSetting(c.env, 'brand', brand);
  if (before) await c.env.FILES.delete(before.file);
  await audit(c.env, actor.id, 'config', 'setting', 'brand', `Changed the ${LOGO_SLOTS[slot].label.toLowerCase()}`, { from: before?.name ?? 'built-in logo', to: name }, ip(c));
  return c.json(brandView(brand));
});
app.delete('/admin/brand/logo/:slot', async c => {
  const actor = c.get('user'); const slot = c.req.param('slot');
  if (!can.superAdmin(actor)) return forbid(c, 'Only a Super Admin can change the logo.');
  if (!isLogoSlot(slot)) return c.json({ error: 'Not found' }, 404);
  const brand = await getSetting<BrandSettings>(c.env, 'brand', {});
  const before = brand[slot];
  if (before) {
    delete brand[slot];
    await setSetting(c.env, 'brand', brand);
    await c.env.FILES.delete(before.file);
    await audit(c.env, actor.id, 'config', 'setting', 'brand', `Restored the original ${LOGO_SLOTS[slot].label.toLowerCase()}`, { from: before.name, to: 'built-in logo' }, ip(c));
  }
  return c.json(brandView(brand));
});

app.get('/admin/permissions', async c => {
  if (!can.manageUsers(c.get('user'))) return forbid(c);
  return c.json({ matrix: await permissionMatrix(c.env), defaults: DEFAULT_PERMISSIONS });
});
app.put('/admin/permissions', async c => {
  const actor = c.get('user');
  if (!can.superAdmin(actor)) return forbid(c, 'Only a Super Admin can change permissions.');
  const body = await c.req.json<any>();
  const clean: any = {};
  for (const r of ROLES) {
    if (r === 'super_admin') continue;
    clean[r] = {};
    for (const s of SECTIONS) clean[r][s.key] = ACTIONS.filter(a => (body?.[r]?.[s.key] || []).includes(a));
  }
  const before = await permissionMatrix(c.env);
  await setSetting(c.env, 'permissions', clean);
  await audit(c.env, actor.id, 'permission_change', 'permissions', null, 'Changed role permissions', diff(before as any, clean), ip(c));
  return c.json({ ok: true });
});

app.get('/admin/integrations', async c => {
  if (!can.manageUsers(c.get('user'))) return forbid(c);
  const { results } = await c.env.DB.prepare('SELECT * FROM integration_status').all<any>();
  const st = Object.fromEntries(results.map(r => [r.provider, r]));
  const me = await c.env.DB.prepare("SELECT refresh_token IS NOT NULL AS ok FROM oauth_tokens WHERE user_id = ? AND provider = 'google'").bind(c.get('user').id).first<any>();
  const igAcc = await ig.getAccount(c.env);
  return c.json([
    { key: 'shopify', name: 'Shopify', role: 'Sales, orders, products and stock', configured: shopifyConfigured(c.env), detail: c.env.SHOPIFY_STORE_DOMAIN || null, ...st.shopify },
    { key: 'klaviyo', name: 'Klaviyo', role: 'Email + SMS performance', configured: klaviyoConfigured(c.env), ...st.klaviyo },
    { key: 'google', name: 'Google Calendar', role: 'Meetings in the Planner, adding events', configured: googleConfigured(c.env), detail: me?.ok ? 'Your calendar is connected' : 'Each person connects their own calendar in Settings', ...st.google },
    { key: 'gmail', name: 'Gmail', role: 'Your Inbox: emails read live, tagged and starred, and new emails, replies and forwards sent through Gmail (never deleted from here)', configured: googleConfigured(c.env), connected: (await gmail_.gmailState(c.env, c.get('user').id)).connected,
      detail: googleConfigured(c.env) ? 'Uses the Google keys above. Each person connects their own Gmail from the Inbox' : 'Add the Google keys first', ...st.gmail },
    { key: 'instagram', name: 'Instagram', role: 'Followers, reach, insights and real post media in Content Studio (read-only, never posts)', configured: ig.igConfigured(c.env),
      connected: !!igAcc, detail: igAcc ? '@' + igAcc.username + ' is connected' + (ig.hasInsights(igAcc) ? '' : ' · insights permission (instagram_manage_insights) not granted by Meta') : ig.igConfigured(c.env) ? 'Keys saved: connect your account' : null, ...st.instagram },
    { key: 'meta', name: 'Meta Ads', role: 'Spend, impressions, clicks, purchases and revenue for ad campaigns you link to a campaign (read-only)', configured: meta.metaConfigured(c.env), detail: c.env.META_AD_ACCOUNT_ID ? meta.adAccount(c.env.META_AD_ACCOUNT_ID) : null, ...st.meta },
    { key: 'drive', name: 'Google Drive', role: 'Drive photos, videos and carousel folders in the feed preview', configured: !!c.env.GOOGLE_API_KEY, detail: 'Drive links preview everywhere else without a key', ...st.drive },
  ]);
});
// keys entered in Settings (Super Admin). Secrets are never sent back, only whether they're set.
app.get('/admin/integrations/keys', async c => {
  if (!can.superAdmin(c.get('user'))) return forbid(c, 'Only a Super Admin can change integration keys.');
  const saved = await readCredentials(c.env);
  return c.json({
    googleRedirect: origin(c) + '/api/auth/google/callback',
    // where Google Cloud Pub/Sub posts Gmail's changes (for instant new-mail alerts); its token is the only key to it
    gmailPushUrl: origin(c) + '/api/gmail/push?token=' + await gmail_.pushToken(c.env),
    instagramRedirect: origin(c) + '/api/instagram/callback',
    providers: Object.fromEntries(Object.entries(PROVIDERS).map(([p, def]) => [p, def.fields.map(f => {
      const v = saved[f.key] || (c.env as any)[f.key] || '';
      return { key: f.key, label: f.label, placeholder: f.placeholder, secret: f.secret, required: f.required,
        set: !!v, source: saved[f.key] ? 'settings' : v ? 'cloudflare' : null, value: f.secret ? mask(v) : v };
    })])),
  });
});
app.put('/admin/integrations/:p/keys', async c => {
  const actor = c.get('user'); const p = c.req.param('p');
  if (!can.superAdmin(actor)) return forbid(c, 'Only a Super Admin can change integration keys.');
  if (!isProvider(p)) return c.json({ error: 'Not found' }, 404);
  const body = await c.req.json<any>().catch(() => ({}));
  const saved = await readCredentials(c.env);
  const changed: string[] = [];
  for (const f of PROVIDERS[p].fields) {
    if (!(f.key in (body.values || {}))) continue;
    const v = cleanValue(f.key, body.values[f.key]);
    if (f.secret && !v && !body.clear?.includes?.(f.key)) continue; // blank secret = keep what's saved
    if ((saved[f.key] || '') !== v) changed.push(f.label);
    if (v) saved[f.key] = v; else delete saved[f.key];
  }
  const merged: any = { ...c.env, ...saved };
  if (p === 'google' && merged.GMAIL_PUSH_TOPIC && !gmail_.validTopic(merged.GMAIL_PUSH_TOPIC))
    return c.json({ error: 'The Gmail alerts topic should look like projects/your-project-id/topics/gmail-asani' }, 400);
  if (p === 'shopify') {
    if (merged.SHOPIFY_STORE_DOMAIN && !validDomain(merged.SHOPIFY_STORE_DOMAIN)) return c.json({ error: 'The store address should look like yourstore.myshopify.com' }, 400);
    if (!merged.SHOPIFY_STORE_DOMAIN || !(merged.SHOPIFY_ADMIN_TOKEN || (merged.SHOPIFY_CLIENT_ID && merged.SHOPIFY_CLIENT_SECRET)))
      return c.json({ error: 'Shopify needs the store address, plus either the client ID and secret or an Admin API token.' }, 400);
  } else {
    const missing = PROVIDERS[p].fields.filter(f => f.required && !merged[f.key]).map(f => f.label);
    if (missing.length) return c.json({ error: `Fill in: ${missing.join(', ')}.` }, 400);
  }
  if (!changed.length) return c.json({ ok: true, changed: [] });
  await writeCredentials(c.env, saved);
  await c.env.DB.prepare('DELETE FROM integration_status WHERE provider = ?').bind(p).run();
  await c.env.DB.prepare('DELETE FROM cache WHERE key LIKE ?').bind(p + '%').run();
  await audit(c.env, actor.id, 'config', 'integration', p, `Updated ${PROVIDERS[p].name} keys`, { fields: changed }, ip(c));
  return c.json({ ok: true, changed });
});
app.delete('/admin/integrations/:p/keys', async c => {
  const actor = c.get('user'); const p = c.req.param('p');
  if (!can.superAdmin(actor)) return forbid(c, 'Only a Super Admin can change integration keys.');
  if (!isProvider(p)) return c.json({ error: 'Not found' }, 404);
  const saved = await readCredentials(c.env);
  const had = PROVIDERS[p].fields.filter(f => saved[f.key]);
  if (!had.length) return c.json({ ok: true });
  for (const f of had) delete saved[f.key];
  await writeCredentials(c.env, saved);
  await c.env.DB.prepare('DELETE FROM integration_status WHERE provider = ?').bind(p).run();
  await c.env.DB.prepare('DELETE FROM cache WHERE key LIKE ?').bind(p + '%').run();
  await audit(c.env, actor.id, 'config', 'integration', p, `Disconnected ${PROVIDERS[p].name}`, { fields: had.map(f => f.label) }, ip(c));
  return c.json({ ok: true });
});

app.post('/admin/integrations/:p/test', async c => {
  if (!can.manageUsers(c.get('user'))) return forbid(c);
  try { return c.json({ ok: true, message: await testIntegration(c.env, c.req.param('p'), c.get('user').id) }); }
  catch (e: any) { return c.json({ ok: false, message: e.message }); }
});

// ═════════════════════════ Instagram account: read-only analytics (no publishing, ever) ═════════════════════════
let igSyncing: Promise<any> | null = null;
function igSync(env: Env, opts?: any) {
  if (!igSyncing) igSyncing = ig.sync(env, opts).finally(() => { igSyncing = null; });
  return igSyncing;
}
// Pages has no scheduler, so a sync starts in the background when someone looks and the last one is over 6 hours old
function igAutoSync(c: any, s: { connected: boolean; last_sync: string | null; last_error_at?: string | null }) {
  if (!ig.needsSync(s)) return false;
  try { c.executionCtx.waitUntil(igSync(c.env).catch(() => {})); return true; } catch { return false; }
}
const igRedirect = (c: any) => origin(c) + '/api/instagram/callback';
app.get('/instagram/status', async c => {
  if (!may(c, 'marketing')) return forbid(c);
  await ig.ensureTables(c.env);
  const s = await ig.status(c.env);
  return c.json({ ...s, syncing: igAutoSync(c, s) || !!igSyncing, can_connect: can.superAdmin(c.get('user')) });
});
app.get('/instagram/connect', async c => {
  if (!can.superAdmin(c.get('user'))) return c.redirect('/settings?tab=integrations&instagram=forbidden');
  if (!ig.igConfigured(c.env)) return c.redirect('/settings?tab=integrations&instagram=keys');
  const state = randomToken(18);
  await c.env.DB.prepare('INSERT INTO oauth_states (id, purpose) VALUES (?, ?)').bind(state, 'instagram').run();
  return c.redirect(ig.authorizeUrl(c.env, igRedirect(c), state));
});
app.get('/instagram/callback', async c => {
  const back = (r: string) => c.redirect('/settings?tab=integrations&instagram=' + r);
  const state = c.req.query('state') || '';
  const st = await c.env.DB.prepare("SELECT * FROM oauth_states WHERE id = ? AND purpose = 'instagram' AND created_at > strftime('%Y-%m-%dT%H:%M:%fZ','now','-15 minutes')").bind(state).first();
  await c.env.DB.prepare('DELETE FROM oauth_states WHERE id = ?').bind(state).run();
  if (!can.superAdmin(c.get('user'))) return back('forbidden');
  if (!st) return back('expired');
  if (!c.req.query('code')) return back('cancelled');
  try {
    const me = await ig.connect(c.env, c.req.query('code')!, igRedirect(c), c.get('user').id);
    await audit(c.env, c.get('user').id, 'config', 'integration', 'instagram', `Connected Instagram @${me.username}`, null, ip(c));
    try { c.executionCtx.waitUntil(igSync(c.env).catch(() => {})); } catch { /* first sync starts on the next visit */ }
    return back('connected');
  } catch (e: any) {
    await markSync(c.env, 'instagram', e.message);
    return back('failed');
  }
});
app.post('/instagram/sync', async c => {
  if (!may(c, 'marketing', 'edit')) return forbid(c);
  const r = await igSync(c.env);
  return c.json({ ...r, status: await ig.status(c.env) }, r.ok ? 200 : 400);
});
app.post('/instagram/disconnect', async c => {
  if (!can.superAdmin(c.get('user'))) return forbid(c, 'Only a Super Admin can disconnect Instagram.');
  const a = await ig.disconnect(c.env);
  if (a) await audit(c.env, c.get('user').id, 'config', 'integration', 'instagram', `Disconnected Instagram @${a.username} (history kept)`, null, ip(c));
  return c.json({ ok: true });
});
app.get('/instagram/media', async c => {
  if (!may(c, 'marketing')) return forbid(c);
  return c.json(await ig.mediaList(c.env));
});
app.get('/instagram/overview', async c => {
  if (!may(c, 'marketing')) return forbid(c);
  const o = await ig.overview(c.env);
  return c.json({ ...o, syncing: igAutoSync(c, o) || !!igSyncing });
});
app.get('/instagram/report', async c => {
  if (!may(c, 'marketing')) return forbid(c);
  const d = (s?: string) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(+new Date(s!)) ? s! : null;
  const to = d(c.req.query('to')) || ig.dayKey(Date.now() - 86400000);
  const from = d(c.req.query('from')) || ig.dayKey(new Date(to).getTime() - 29 * 86400000);
  if (from > to) return c.json({ error: 'The start date is after the end date.' }, 400);
  if ((new Date(to).getTime() - new Date(from).getTime()) / 86400000 > 400) return c.json({ error: 'Pick a period of up to a year.' }, 400);
  const { results } = await c.env.DB.prepare("SELECT id, data FROM records WHERE collection = 'posts' AND archived = 0").all<any>();
  return c.json(await ig.report(c.env, from, to, results.map(r => ({ id: r.id, ...JSON.parse(r.data || '{}') }))));
});

// ═════════════════════════ Instagram feed preview (feed/app.html + feed/settings.html) ═════════════════════════
app.get('/feed', async c => {
  if (!may(c, 'marketing')) return forbid(c);
  return c.json(await buildFeed(c.env, may(c, 'marketing', 'edit') || may(c, 'marketing', 'create')));
});
// the feed's plan grid: new dates for posts
app.post('/feed/save', async c => {
  const body = await c.req.json<any>().catch(() => ({}));
  const ups = Array.isArray(body?.updates) ? body.updates.slice(0, 60) : [];
  let updated = 0;
  for (const u of ups) {
    if (typeof u?.id !== 'string') continue;
    const patch: any = {};
    if (u.date === null || u.date === '') patch.date = null;
    else if (typeof u.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(u.date)) patch.date = u.date;
    if (!Object.keys(patch).length) continue;
    const r = await updateRecord(c, 'posts', u.id, patch);
    if (r.status !== 200) return c.json({ error: (r.body as any).error, updated }, r.status as any);
    updated++;
  }
  return c.json({ ok: true, updated });
});
const pillarView = async (env: Env) => {
  const [pillars, counts] = await Promise.all([getPillars(env), pillarCounts(env)]);
  return pillars.map(p => ({ optionId: p.id, name: p.name, colour: p.colour, details: p.details || {}, posts: counts[p.name.toLowerCase()] || 0 }));
};
const pillarAudit = async (c: any, before: Pillar[], after: Pillar[], what: string) => {
  if (JSON.stringify(before) === JSON.stringify(after)) return;
  await audit(c.env, c.get('user').id, 'config', 'setting', 'pillars', what, { from: before.map(p => p.name), to: after.map(p => p.name) }, ip(c));
};
// one pillar's page: its name, colour and write-up (description, goal, guidelines, examples, hashtags, notes)
app.get('/pillars', async c => {
  if (!may(c, 'marketing', 'view')) return forbid(c);
  return c.json({ pillars: await pillarView(c.env) });
});
app.post('/pillars/:id?', async c => {
  if (!may(c, 'marketing', 'edit')) return forbid(c, 'You need edit access to Brand & Marketing to change content pillars.');
  const id = c.req.param('id');
  const body = await c.req.json<any>().catch(() => ({}));
  const before = await getPillars(c.env);
  const at = id ? before.findIndex(p => p.id === id) : -1;
  if (id && at < 0) return c.json({ error: 'That pillar no longer exists. It may have been removed.' }, 404);
  const mine = at >= 0 ? before[at] : null;
  const name = typeof body.name === 'string' ? body.name : mine?.name || '';
  if (!String(name).trim()) return c.json({ error: 'Give the pillar a name.' }, 400);
  const one = { optionId: mine?.id || null, name, colour: typeof body.colour === 'string' ? body.colour : mine?.colour || '#97c2cc',
    details: body.details !== undefined ? body.details : mine?.details };
  const list = before.map(p => ({ optionId: p.id, name: p.name, colour: p.colour }));
  if (at >= 0) list[at] = one; else list.push(one);
  let result;
  try { result = await savePillars(c.env, c.get('user').id, list); } catch (e: any) { return c.json({ error: e.message }, 400); }
  const saved = at >= 0 ? result.pillars[at] : result.pillars[result.pillars.length - 1];
  await pillarAudit(c, before, result.pillars, mine ? `Updated the ${saved.name} pillar` + (result.moved ? ` (${result.moved} posts and ideas moved across)` : '') : `Added the ${saved.name} pillar`);
  return c.json({ ok: true, pillar: { optionId: saved.id, name: saved.name, colour: saved.colour, details: saved.details || {} } });
});
app.get('/feed/settings', async c => {
  if (!may(c, 'marketing', 'edit')) return forbid(c, 'You need edit access to Brand & Marketing to change feed settings.');
  const s = await getFeedSettings(c.env);
  return c.json({ profile: s.profile, highlights: s.highlights, pillars: await pillarView(c.env) });
});
app.post('/feed/settings', async c => {
  const actor = c.get('user');
  if (!may(c, 'marketing', 'edit')) return forbid(c, 'You need edit access to Brand & Marketing to change feed settings.');
  const body = await c.req.json<any>().catch(() => ({}));
  const before = await getPillars(c.env);
  let result: any = null;
  try { if (Array.isArray(body?.pillars)) result = await savePillars(c.env, actor.id, body.pillars); }
  catch (e: any) { return c.json({ error: e.message }, 400); }
  if (body?.profile || body?.highlights) {
    await saveFeedSettings(c.env, body);
    await audit(c.env, actor.id, 'config', 'setting', 'feed', 'Changed the feed profile and highlights', null, ip(c));
  }
  if (result && JSON.stringify(before) !== JSON.stringify(result.pillars))
    await audit(c.env, actor.id, 'config', 'setting', 'pillars', 'Changed content pillars' + (result.moved ? ` (${result.moved} posts and ideas moved across)` : ''),
      { from: before.map(p => p.name), to: result.pillars.map((p: any) => p.name) }, ip(c));
  return c.json({ ok: true });
});
app.post('/feed/photo', async c => {
  const actor = c.get('user');
  if (!may(c, 'marketing', 'edit')) return forbid(c);
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (bytes.length > 4.5 * 1024 * 1024) return c.json({ error: 'That image is too big. Try one under 4MB.' }, 400);
  const type = sniffImage(bytes);
  if (!type) return c.json({ error: 'That file isn’t an image.' }, 400);
  const name = 'profile.' + (type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg');
  const id = await storeFile(c, new File([bytes], name, { type }));
  const s = await getFeedSettings(c.env);
  s.profile.photo = `/api/files/${id}/${name}`;
  await setSetting(c.env, 'feed', s);
  await audit(c.env, actor.id, 'upload', 'file', id, 'Changed the feed profile photo', null, ip(c));
  return c.json({ ok: true, url: s.profile.photo });
});

// ═════════════════════════ records (every database) ═════════════════════════
function cleanData(collection: string, input: Record<string, any>) {
  const def = COLLECTION_MAP[collection];
  const out: Record<string, any> = {};
  for (const f of def.fields) {
    if (f.system && f.key !== 'inputs') continue;
    if (!(f.key in input)) continue;
    let v = input[f.key];
    if (v === '' || v === undefined) v = null;
    if (v !== null && (f.type === 'number' || f.type === 'money')) { v = Number(v); if (isNaN(v)) v = null; }
    if (v !== null && (f.type === 'url' || f.type === 'image' || f.type === 'media') && !/^https:\/\//i.test(String(v)) && !String(v).startsWith('/api/files/')) v = 'https://' + String(v).replace(/^\w+:\/\//, '');
    if (v !== null && (f.type === 'multiselect' || f.type === 'relations') && !Array.isArray(v)) v = [v];
    if (f.type === 'checkbox') v = !!v;
    if (v !== null && f.type === 'list') v = String(v).replace(/\s+/g, ' ').trim().slice(0, 60) || null;
    if (v !== null && collection === 'campaigns' && f.key === 'status') v = campaignStage(String(v));
    if (v !== null && collection === 'products' && f.key === 'status') v = productStatus(String(v));
    if (v !== null && collection === 'products' && f.key === 'dev_stage' && !DEV_PIPELINE.includes(String(v))) v = null;
    if (v !== null && collection === 'compliance' && f.key === 'status') v = complianceStatus(String(v));
    if (v !== null && collection === 'compliance' && f.key === 'folder') v = String(v).replace(/\s+/g, ' ').trim().slice(0, 60) || null;
    if (v !== null && collection === 'manufacturers' && f.key === 'kind') v = supplierKind(String(v));
    if (f.type === 'log') v = cleanLog(v);
    if (f.type === 'names') { const seen = new Set<string>(); v = Array.isArray(v) ? v.map(x => String(x).replace(/\s+/g, ' ').trim().slice(0, 60)).filter(x => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())).slice(0, 50) : null; }
    if (f.type === 'names' && !v?.length) v = null;
    if (f.type === 'idlist') v = Array.isArray(v) ? [...new Set(v.map(x => String(x).replace(/\D/g, '')).filter(Boolean))].slice(0, 50) : null;
    if (f.type === 'idlist' && !v?.length) v = null;
    if (v !== null && collection === 'campaigns' && f.key === 'utm_campaign') v = campaignTag(String(v)) || null;
    if (v !== null && collection === 'library' && f.key === 'type') v = libraryCategory(String(v));
    if (v !== null && collection === 'library' && f.key === 'folder') v = cleanFolder(v);
    if (f.type === 'checklist') v = cleanChecklist(v);
    if (f.type === 'milestones') v = cleanMilestones(v);
    if (v !== null && f.key === 'recurrence' && !(f.options || []).includes(String(v))) v = null;
    if (typeof v === 'string') v = v.slice(0, 20000);
    out[f.key] = v;
  }
  // a file saved under one of the old categories (logos, typography, colour palette) goes into a folder of that name
  if (collection === 'library' && typeof input.type === 'string' && !out.folder) { const li = libraryItem<{ type: string; folder?: string | null }>({ type: input.type }); if (li.folder) out.folder = li.folder; }
  return out;
}
// a post marked Published gets its publication date, unless one was given: the scheduled time if that has passed, otherwise now
// posts: Unscheduled or Planned by whether they have a date (see placePostStatus)
export function placePost(collection: string, data: any) {
  if (collection !== 'posts') return data;
  const status = placePostStatus(data);
  return status && status !== data.status ? { ...data, status } : data;
}
export function stampPublished(collection: string, before: any, after: any) {
  if (collection !== 'posts' || after.status !== 'published' || after.published_at || before?.status === 'published' && before?.published_at) return after;
  const planned = after.date ? new Date(after.date) : null;
  return { ...after, published_at: planned && !isNaN(+planned) && planned.getTime() <= Date.now() ? planned.toISOString() : new Date().toISOString() };
}
const normaliseRow = (col: string, d: any) => col === 'campaigns' ? camp.normaliseCampaign(d) : col === 'library' ? libraryItem(d)
  : col === 'products' ? normaliseProduct(d) : col === 'compliance' ? normaliseCompliance(d) : col === 'manufacturers' ? normaliseSupplier(d) : d;
const rowOut = (r: any) => ({ id: r.id, collection: r.collection, ...normaliseRow(r.collection, JSON.parse(r.data)), _created_by: r.created_by, _updated_by: r.updated_by, _created_at: r.created_at, _updated_at: r.updated_at });
const titleOf = (col: string, d: any) => d[COLLECTION_MAP[col].titleField] || COLLECTION_MAP[col].singular;

app.get('/records/:collection', async c => {
  const def = COLLECTION_MAP[c.req.param('collection')];
  if (!def) return c.json({ error: 'Unknown list' }, 404);
  if (!may(c, def.section)) return forbid(c);
  const archived = c.req.query('archived') === '1' ? 1 : 0;
  const { results } = await c.env.DB.prepare('SELECT * FROM records WHERE collection = ? AND archived = ? ORDER BY updated_at DESC LIMIT 5000').bind(def.key, archived).all();
  return c.json(results.map(rowOut));
});

app.get('/records/:collection/:id', async c => {
  const def = COLLECTION_MAP[c.req.param('collection')];
  if (!def || !may(c, def.section)) return forbid(c);
  const row = await c.env.DB.prepare('SELECT * FROM records WHERE id = ? AND collection = ?').bind(c.req.param('id'), def.key).first();
  return row ? c.json(rowOut(row)) : c.json({ error: 'Not found' }, 404);
});

// everything that points at this record (tasks for a campaign, posts in a campaign, docs for a product…)
app.get('/records/:collection/:id/links', async c => {
  const key = c.req.param('collection'), id = c.req.param('id');
  const def = COLLECTION_MAP[key];
  if (!def || !may(c, def.section)) return forbid(c);
  const out: any[] = [];
  for (const other of visibleCollections(c)) {
    const refs = other.fields.filter(f => (f.type === 'relation' || f.type === 'relations') && f.relation === key);
    for (const f of refs) {
      const sql = f.type === 'relation'
        ? `SELECT * FROM records WHERE collection = ? AND archived = 0 AND json_extract(data, '$.${f.key}') = ?`
        : `SELECT r.* FROM records r, json_each(r.data, '$.${f.key}') j WHERE r.collection = ? AND r.archived = 0 AND j.value = ?`;
      const { results } = await c.env.DB.prepare(sql).bind(other.key, id).all<any>();
      for (const r of results) {
        const d = JSON.parse(r.data);
        out.push({ collection: other.key, label: other.label, id: r.id, title: titleOf(other.key, d), status: other.statusField ? d[other.statusField] : null, date: other.dateField ? d[other.dateField] : null });
      }
    }
  }
  return c.json(out);
});

app.get('/records/:collection/:id/history', async c => {
  const def = COLLECTION_MAP[c.req.param('collection')];
  if (!def || !may(c, def.section)) return forbid(c);
  const { results } = await c.env.DB.prepare(`SELECT a.*, u.name AS actor_name, u.email AS actor_email FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
    WHERE a.entity_type = ? AND a.entity_id = ? ORDER BY a.id DESC LIMIT 50`).bind(def.key, c.req.param('id')).all<any>();
  return c.json(results.map(r => ({ ...r, changes: r.changes ? JSON.parse(r.changes) : null })));
});

async function notifyAssignee(c: any, def: any, id: string, before: any, after: any) {
  const u = c.get('user');
  for (const k of ['assignee', 'owner']) {
    if (after[k] && after[k] !== before?.[k] && after[k] !== u.id && def.fields.some((f: any) => f.key === k))
    {
      const title = `${u.name || u.email} assigned you “${titleOf(def.key, after)}”`;
      await notify(c.env, after[k], 'assigned', title, def.key, id);
      // and on their phone, if they've turned alerts on there
      const sent = push.sendOnce(c.env, after[k], `a${def.key}:${id}:${Date.now()}`, { title: '🙋‍♀️ Assigned to you', body: title, link: def.key === 'tasks' ? '/planner/tasks' : '/' }, origin(c)).catch(() => 0);
      try { c.executionCtx.waitUntil(sent); } catch { await sent; }
    }
  }
}

// a file field that limits its types (expense receipts: PDF, JPG, PNG) refuses any other upload
async function checkFiles(env: Env, collection: string, data: Record<string, any>) {
  for (const f of COLLECTION_MAP[collection].fields.filter(f => f.type === 'file' && f.accept && data[f.key])) {
    const row = await env.DB.prepare('SELECT mime FROM files WHERE id = ?').bind(String(data[f.key])).first<{ mime: string }>();
    if (!row) return 'That file wasn’t found. Upload it again.';
    if (!f.accept!.split(',').includes(row.mime)) return `${f.label} must be a PDF, JPG or PNG.`;
  }
  return null;
}
app.post('/records/:collection', async c => {
  const u = c.get('user');
  const def = COLLECTION_MAP[c.req.param('collection')];
  if (!def) return c.json({ error: 'Unknown list' }, 404);
  if (!may(c, def.section, 'create')) return forbid(c);
  const data = placePost(def.key, stampPublished(def.key, null, cleanData(def.key, await c.req.json<any>())));
  for (const f of def.fields.filter(f => f.required)) if (data[f.key] == null) return c.json({ error: `Add ${f.label.toLowerCase()}.` }, 400);
  const badFile = await checkFiles(c.env, def.key, data); if (badFile) return c.json({ error: badFile }, 400);
  const id = newId(def.key.slice(0, 4));
  await c.env.DB.prepare('INSERT INTO records (id, collection, data, created_by, updated_by) VALUES (?,?,?,?,?)').bind(id, def.key, JSON.stringify(data), u.id, u.id).run();
  await audit(c.env, u.id, 'create', def.key, id, `Added ${def.singular} “${titleOf(def.key, data)}”`, data, ip(c));
  await notifyAssignee(c, def, id, null, data);
  const automation = await afterCreate(c.env, u.id, def.key, id, data);
  const row = await c.env.DB.prepare('SELECT * FROM records WHERE id = ?').bind(id).first();
  return c.json({ ...rowOut(row), _automation: automation });
});

// a repeating task, ticked off, adds its next one (once: the finished task remembers it, so un-ticking and ticking again adds no second copy)
async function repeatTask(env: Env, actor: string, collection: string, id: string, before: any, after: any) {
  if (collection !== 'tasks' || !after.recurrence || after.status !== 'completed' || before.status === 'completed' || after.next_id) return null;
  const due = after.due || new Date().toISOString().slice(0, 10);
  const next: any = { ...after, status: 'not started', due: nextDue(due, after.recurrence) };
  if (after.start && after.due) next.start = nextDue(after.start, after.recurrence);
  if (Array.isArray(after.subtasks)) next.subtasks = after.subtasks.map((x: any) => ({ ...x, done: false }));
  delete next.next_id; delete next.auto_from; delete next.offset_days;
  const nid = newId('task');
  await env.DB.prepare('INSERT INTO records (id, collection, data, created_by, updated_by) VALUES (?,?,?,?,?)').bind(nid, 'tasks', JSON.stringify(next), actor, actor).run();
  await env.DB.prepare('UPDATE records SET data = ? WHERE id = ?').bind(JSON.stringify({ ...after, next_id: nid }), id).run();
  after.next_id = nid;
  await audit(env, actor, 'automation', 'tasks', nid, `Added the next “${titleOf('tasks', next)}” (repeats ${after.recurrence})`);
  const d = new Date(next.due.length <= 10 ? next.due + 'T12:00:00' : next.due);
  return `Done. The next one is due ${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/London' })}`;
}

// one record change, with the same permission check, history and automations wherever it comes from
async function updateRecord(c: any, collection: string, id: string, input: Record<string, any>) {
  const u = c.get('user');
  const def = COLLECTION_MAP[collection];
  if (!def) return { status: 404, body: { error: 'Unknown list' } };
  const row = await c.env.DB.prepare('SELECT * FROM records WHERE id = ? AND collection = ? AND archived = 0').bind(id, def.key).first();
  if (!row) return { status: 404, body: { error: 'Not found' } };
  if (!may(c, def.section, 'edit', row.created_by)) return { status: 403, body: { error: 'You can only edit things you added.' } };
  const before = JSON.parse(row.data);
  const after = placePost(def.key, stampPublished(def.key, before, { ...before, ...cleanData(def.key, input) }));
  const badFile = await checkFiles(c.env, def.key, after); if (badFile) return { status: 400, body: { error: badFile } };
  for (const k of Object.keys(after)) if (after[k] === null) delete after[k];
  const changes = diff(before, after);
  if (!Object.keys(changes).length) return { status: 200, body: rowOut(row) };
  await c.env.DB.prepare('UPDATE records SET data = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(after), u.id, now(), row.id).run();
  const names = Object.keys(changes).map(k => def.fields.find(f => f.key === k)?.label.toLowerCase() || k).join(', ');
  await audit(c.env, u.id, 'update', def.key, row.id, `Changed ${names} on “${titleOf(def.key, after)}”`, changes, ip(c));
  await notifyAssignee(c, def, row.id, before, after);
  const automation = await afterUpdate(c.env, u.id, def.key, row.id, before, after) || await camp.syncTouchTask(c.env, u.id, def.key, row.id, before, after)
    || await repeatTask(c.env, u.id, def.key, row.id, before, after);
  return { status: 200, body: { ...rowOut({ ...row, data: JSON.stringify(after), updated_by: u.id, updated_at: now() }), _automation: automation } };
}
// Brand Library folders, inside a category. Files keep their folder on themselves; removing a folder moves its files to the top.
app.get('/library/folders', async c => {
  if (!may(c, 'marketing', 'view')) return forbid(c);
  return c.json({ folders: await libraryFolders(c.env) });
});
app.post('/library/folders', async c => {
  if (!may(c, 'marketing', 'create')) return forbid(c, 'You need access to add to the Brand Library.');
  const f = checkFolder(await c.req.json<any>().catch(() => ({})));
  if (typeof f === 'string') return c.json({ error: f }, 400);
  const err = await createFolder(c.env, f);
  if (err) return c.json({ error: err }, 400);
  await audit(c.env, c.get('user').id, 'create', 'library_folder', null, `Added the folder “${f.name}” to ${f.category}`, null, ip(c));
  return c.json({ folders: await libraryFolders(c.env) });
});
app.patch('/library/folders', async c => {
  if (!may(c, 'marketing', 'edit')) return forbid(c, 'You need edit access to Brand & Marketing to rename folders.');
  const body = await c.req.json<any>().catch(() => ({}));
  const f = checkFolder(body);
  if (typeof f === 'string') return c.json({ error: f }, 400);
  const err = await renameFolder(c.env, f, body.to, c.get('user').id);
  if (err) return c.json({ error: err }, 400);
  await audit(c.env, c.get('user').id, 'update', 'library_folder', null, `Renamed the folder “${f.name}” to “${cleanFolder(body.to)}”`, null, ip(c));
  return c.json({ folders: await libraryFolders(c.env) });
});
app.delete('/library/folders', async c => {
  if (!may(c, 'marketing', 'delete')) return forbid(c, 'Ask someone with delete access.');
  const f = checkFolder(await c.req.json<any>().catch(() => ({})));
  if (typeof f === 'string') return c.json({ error: f }, 400);
  const moved = await removeFolder(c.env, f, c.get('user').id);
  await audit(c.env, c.get('user').id, 'delete', 'library_folder', null, `Removed the folder “${f.name}” from ${f.category}; ${moved} file(s) moved to the top`, null, ip(c));
  return c.json({ folders: await libraryFolders(c.env), moved });
});

app.patch('/records/:collection/:id', async c => {
  const r = await updateRecord(c, c.req.param('collection'), c.req.param('id'), await c.req.json<any>());
  return c.json(r.body, r.status as any);
});

app.delete('/records/:collection/:id', async c => {
  const u = c.get('user');
  const def = COLLECTION_MAP[c.req.param('collection')];
  if (!def) return c.json({ error: 'Unknown list' }, 404);
  const row = await c.env.DB.prepare('SELECT * FROM records WHERE id = ? AND collection = ?').bind(c.req.param('id'), def.key).first<any>();
  if (!row) return c.json({ error: 'Not found' }, 404);
  if (!may(c, def.section, 'delete', row.created_by)) return forbid(c, 'Ask someone with delete access.');
  await c.env.DB.prepare('UPDATE records SET archived = 1, updated_by = ?, updated_at = ? WHERE id = ?').bind(u.id, now(), row.id).run();
  await audit(c.env, u.id, 'delete', def.key, row.id, `Deleted ${def.singular} “${titleOf(def.key, JSON.parse(row.data))}” (restorable)`, null, ip(c));
  return c.json({ ok: true });
});

app.post('/records/:collection/:id/restore', async c => {
  const u = c.get('user');
  const def = COLLECTION_MAP[c.req.param('collection')];
  if (!def || !may(c, def.section, 'delete')) return forbid(c);
  await c.env.DB.prepare('UPDATE records SET archived = 0, updated_by = ?, updated_at = ? WHERE id = ? AND collection = ?').bind(u.id, now(), c.req.param('id'), def.key).run();
  await audit(c.env, u.id, 'restore', def.key, c.req.param('id'), `Restored a ${def.singular}`, null, ip(c));
  return c.json({ ok: true });
});

// a copy of a post or idea as its own record; the original isn't touched
app.post('/records/:collection/:id/duplicate', async c => {
  const u = c.get('user');
  const def = COLLECTION_MAP[c.req.param('collection')];
  if (!def || !['posts', 'ideas'].includes(def.key)) return c.json({ error: 'This can’t be duplicated.' }, 400);
  if (!may(c, def.section, 'create')) return forbid(c);
  const row = await c.env.DB.prepare('SELECT * FROM records WHERE id = ? AND collection = ? AND archived = 0').bind(c.req.param('id'), def.key).first<any>();
  if (!row) return c.json({ error: 'Not found' }, 404);
  const data = placePost(def.key, duplicateData(def.key, JSON.parse(row.data)));
  const id = newId(def.key.slice(0, 4));
  await c.env.DB.prepare('INSERT INTO records (id, collection, data, created_by, updated_by) VALUES (?,?,?,?,?)').bind(id, def.key, JSON.stringify(data), u.id, u.id).run();
  await audit(c.env, u.id, 'create', def.key, id, `Duplicated ${def.singular} “${titleOf(def.key, JSON.parse(row.data))}”`, data, ip(c));
  const out = await c.env.DB.prepare('SELECT * FROM records WHERE id = ?').bind(id).first();
  return c.json(rowOut(out));
});

// turn an idea into a planned post, without retyping it
// an idea becomes a planned post with everything carried across, so nothing is typed twice
export function ideaToPost(ideaId: string, idea: any, date?: string | null) {
  const brief = [idea.description, idea.notes, idea.reference ? `Reference: ${idea.reference}` : ''].filter(Boolean).join('\n\n');
  const post: Record<string, any> = { title: idea.title, status: date ? 'planned' : 'unscheduled', platform: idea.platform?.length ? idea.platform : ['instagram'],
    format: idea.format || null, pillar: idea.pillar || null, image: idea.image || null, caption: idea.hook || null, brief: brief || null, idea: ideaId, date: date || null };
  for (const k of Object.keys(post)) if (post[k] == null) delete post[k];
  return post;
}
app.post('/records/ideas/:id/convert', async c => {
  const u = c.get('user');
  if (!may(c, 'marketing', 'create')) return forbid(c);
  const row = await c.env.DB.prepare("SELECT * FROM records WHERE id = ? AND collection = 'ideas'").bind(c.req.param('id')).first<any>();
  if (!row) return c.json({ error: 'Not found' }, 404);
  const idea = JSON.parse(row.data);
  const { date, format } = await c.req.json<any>().catch(() => ({}));
  const post = ideaToPost(row.id, { ...idea, ...(POST_FORMATS.includes(format) ? { format } : {}) }, date);
  const id = newId('post');
  await c.env.DB.prepare('INSERT INTO records (id, collection, data, created_by, updated_by) VALUES (?,?,?,?,?)').bind(id, 'posts', JSON.stringify(post), u.id, u.id).run();
  await c.env.DB.prepare('UPDATE records SET data = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify({ ...idea, status: 'scheduled' }), now(), row.id).run();
  await audit(c.env, u.id, 'create', 'posts', id, `Turned idea “${idea.title}” into a post`, post, ip(c));
  return c.json({ ok: true, id });
});

// ═════════════════════════ products ═════════════════════════
app.get('/products/suppliers', async c => (may(c, 'products') ? c.json(await prod.suppliers(c.env)) : forbid(c)));
app.get('/products/:id/workspace', async c => {
  if (!may(c, 'products')) return forbid(c);
  const w = await prod.workspace(c.env, c.req.param('id'), may(c, 'planner'));
  return w ? c.json(w) : c.json({ error: 'Not found' }, 404);
});

// ═════════════════════════ campaigns ═════════════════════════
// The campaign is the organiser: touchpoints point at posts, sends, creators, tasks and expenses that live in their own sections.
app.put('/marketing/lists/:key', async c => {
  const u = c.get('user'); const key = c.req.param('key');
  if (!camp.isListKey(key)) return c.json({ error: 'Unknown list' }, 404);
  const section = key === 'product_categories' ? 'products' : 'marketing';
  if (!may(c, section, 'edit')) return forbid(c, `Ask someone who can edit ${section === 'products' ? 'Products' : 'Brand & Marketing'}.`);
  const before = await camp.getList(c.env, key);
  const body = await c.req.json<any>().catch(() => ({}));
  let r;
  try { r = await camp.saveList(c.env, u.id, key, body?.items); } catch (e: any) { return c.json({ error: e.message }, 400); }
  await audit(c.env, u.id, 'config', 'setting', key, `Changed ${LISTS[key].label.toLowerCase()}` + (r.moved ? ` (${r.moved} records renamed to match)` : ''),
    { from: before.map(i => i.name), to: r.items.map(i => i.name) }, ip(c));
  return c.json(r);
});

app.get('/campaigns/summary', async c => {
  if (!may(c, 'marketing')) return forbid(c);
  return c.json(await camp.summary(c.env, may(c, 'planner')));
});

app.get('/campaigns/:id/workspace', async c => {
  if (!may(c, 'marketing')) return forbid(c);
  const w = await camp.workspace(c.env, c.req.param('id'), s => may(c, s as SectionKey));
  return w ? c.json(w) : c.json({ error: 'Not found' }, 404);
});

async function touchpointFor(c: any) {
  const row = await c.env.DB.prepare("SELECT * FROM records WHERE id = ? AND collection = 'touchpoints' AND archived = 0").bind(c.req.param('id')).first();
  return row ? { row, data: JSON.parse(row.data) } : null;
}
async function insertRecord(c: any, collection: string, data: any, summary: string) {
  const u = c.get('user'); const id = newId(collection.slice(0, 4));
  await c.env.DB.prepare('INSERT INTO records (id, collection, data, created_by, updated_by) VALUES (?,?,?,?,?)').bind(id, collection, JSON.stringify(data), u.id, u.id).run();
  await audit(c.env, u.id, 'create', collection, id, summary, data, ip(c));
  await notifyAssignee(c, COLLECTION_MAP[collection], id, null, data);
  return id;
}

// one Planner task for a touchpoint; it keeps the campaign, and asking twice returns the same task
app.post('/touchpoints/:id/task', async c => {
  if (!may(c, 'planner', 'create')) return forbid(c, 'Ask someone who can add Planner tasks.');
  const t = await touchpointFor(c);
  if (!t) return c.json({ error: 'Not found' }, 404);
  if (!may(c, 'marketing', 'edit', t.row.created_by)) return forbid(c);
  if (t.data.task) {
    const have = await c.env.DB.prepare("SELECT id FROM records WHERE id = ? AND collection = 'tasks' AND archived = 0").bind(t.data.task).first();
    if (have) return c.json({ id: t.data.task, existing: true });
  }
  const body = await c.req.json<any>().catch(() => ({}));
  const task: Record<string, any> = {
    title: String(body.title || t.data.title).slice(0, 300), status: t.data.status === 'completed' ? 'completed' : !t.data.status || t.data.status === 'planned' ? 'not started' : 'in progress',
    priority: t.data.milestone ? 'high' : 'normal', category: 'campaign', due: body.due || t.data.due || null, assignee: t.data.owner || c.get('user').id,
    campaign: t.data.campaign, description: t.data.description || null,
  };
  for (const k of Object.keys(task)) if (task[k] == null) delete task[k];
  const id = await insertRecord(c, 'tasks', task, `Added task “${task.title}” from a campaign touchpoint`);
  await c.env.DB.prepare('UPDATE records SET data = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify({ ...t.data, task: id }), now(), t.row.id).run();
  return c.json({ id, existing: false });
});

// start the post or send a touchpoint is about, in its own section, linked both ways (never a copy)
app.post('/touchpoints/:id/make', async c => {
  if (!may(c, 'marketing', 'create')) return forbid(c);
  const t = await touchpointFor(c);
  if (!t) return c.json({ error: 'Not found' }, 404);
  if (!may(c, 'marketing', 'edit', t.row.created_by)) return forbid(c);
  const { kind } = await c.req.json<any>().catch(() => ({}));
  const key = kind === 'post' ? 'post' : kind === 'send' ? 'send' : null;
  if (!key) return c.json({ error: 'Choose a post or a send.' }, 400);
  if (t.data[key]) {
    const have = await c.env.DB.prepare('SELECT id FROM records WHERE id = ? AND archived = 0').bind(t.data[key]).first();
    if (have) return c.json({ id: t.data[key], collection: key === 'post' ? 'posts' : 'crm', existing: true });
  }
  const sms = /sms/i.test(t.data.channel || '');
  const rec: Record<string, any> = key === 'post'
    ? { title: t.data.title, status: t.data.due ? 'planned' : 'unscheduled', platform: ['instagram'], date: t.data.due || null, campaign: t.data.campaign, assignee: t.data.owner || null, brief: t.data.description || null }
    : { name: t.data.title, channel: sms ? 'sms' : 'email', send_at: t.data.due || null, status: 'planning', campaign: t.data.campaign, owner: t.data.owner || null, notes: t.data.description || null };
  const col = key === 'post' ? 'posts' : 'crm';
  for (const k of Object.keys(rec)) if (rec[k] == null || !COLLECTION_MAP[col].fields.some(f => f.key === k)) delete rec[k];
  const id = await insertRecord(c, col, rec, `Added ${COLLECTION_MAP[col].singular} “${t.data.title}” from a campaign touchpoint`);
  await c.env.DB.prepare('UPDATE records SET data = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify({ ...t.data, [key]: id }), now(), t.row.id).run();
  return c.json({ id, collection: col, existing: false });
});

// An activity's costs. They live on its touchpoint: a manual activity is one; a post, send, contact or task gets one linked
// to it the first time a cost is added (the record itself is never copied). "Record in Finance" turns the actual cost into
// a Finance expense for the campaign and links it, so the expense is the one figure for that money.
app.put('/campaigns/:id/activity-cost', async c => {
  if (!may(c, 'marketing', 'edit')) return forbid(c);
  const cid = c.req.param('id'); const u = c.get('user');
  const found = await c.env.DB.prepare("SELECT id FROM records WHERE id = ? AND collection = 'campaigns' AND archived = 0").bind(cid).first();
  if (!found) return c.json({ error: 'Not found' }, 404);
  const b = await c.req.json<any>().catch(() => ({}));
  const field = ({ posts: 'post', crm: 'send', creators: 'creator', tasks: 'task' } as Record<string, string>)[b.collection];
  if (b.collection !== 'touchpoints' && !field) return c.json({ error: 'That activity can’t carry a cost.' }, 400);
  const money = (v: any) => v === '' || v == null ? null : isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v) * 100) / 100 : NaN;
  const est = money(b.estimated), act = money(b.actual);
  if (Number.isNaN(est) || Number.isNaN(act)) return c.json({ error: 'Costs should be amounts of £0 or more.' }, 400);
  const rec = await c.env.DB.prepare('SELECT id, data FROM records WHERE id = ? AND collection = ? AND archived = 0').bind(b.id, b.collection).first<{ id: string; data: string }>();
  if (!rec) return c.json({ error: 'Not found' }, 404);
  const r = JSON.parse(rec.data);
  let tid: string, t: any;
  if (b.collection === 'touchpoints') { tid = rec.id; t = r; }
  else {
    const have = await c.env.DB.prepare(`SELECT id, data FROM records WHERE collection = 'touchpoints' AND archived = 0 AND json_extract(data, '$.${field}') = ? AND json_extract(data, '$.campaign') = ?`).bind(rec.id, cid).first<{ id: string; data: string }>();
    if (have) { tid = have.id; t = JSON.parse(have.data); }
    else {
      const lists = await camp.getList(c.env, 'campaign_channels');
      const kind = field === 'post' ? 'post' : field === 'send' ? 'send' : field === 'creator' ? 'creator' : null;
      const channel = kind ? lists.find(x => channelKind(x.name) === kind)?.name || null : null;
      t = { title: r.title || r.name || 'Activity', campaign: cid, status: 'planned', [field]: rec.id, ...(channel ? { channel } : {}) };
      tid = newId('touc');
      await c.env.DB.prepare('INSERT INTO records (id, collection, data, created_by, updated_by) VALUES (?,?,?,?,?)').bind(tid, 'touchpoints', JSON.stringify(t), u.id, u.id).run();
    }
  }
  const next = { ...t, est_cost: est, actual_cost: act };
  if (next.est_cost == null) delete next.est_cost;
  if (next.actual_cost == null) delete next.actual_cost;
  let expenseId: string | null = null;
  if (b.expense === 'new') {
    if (!may(c, 'finance', 'create')) return forbid(c, 'Ask someone who can add Finance expenses.');
    if (!act) return c.json({ error: 'Add the actual cost first.' }, 400);
    const kind = b.collection === 'creators' ? 'influencer + pr' : /paid|ads?\b|advert/i.test(t.channel || '') ? 'advertising' : 'marketing';
    const e = { name: next.title || r.title || r.name, amount: act, date: new Date().toISOString().slice(0, 10), category: kind, campaign: cid };
    expenseId = newId('expe');
    await c.env.DB.prepare('INSERT INTO records (id, collection, data, created_by, updated_by) VALUES (?,?,?,?,?)').bind(expenseId, 'expenses', JSON.stringify(e), u.id, u.id).run();
    await audit(c.env, u.id, 'create', 'expenses', expenseId, `Recorded “${e.name}” (£${act.toFixed(2)}) in Finance for a campaign activity`, e, ip(c));
    next.expense = expenseId;
  } else if (b.expense === 'none') delete next.expense;
  else if (typeof b.expense === 'string' && b.expense !== 'keep') {
    const e = await c.env.DB.prepare("SELECT id FROM records WHERE id = ? AND collection = 'expenses' AND archived = 0").bind(b.expense).first();
    if (!e) return c.json({ error: 'That expense wasn’t found.' }, 400);
    next.expense = b.expense;
  }
  await c.env.DB.prepare('UPDATE records SET data = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(next), u.id, now(), tid).run();
  await audit(c.env, u.id, 'update', 'touchpoints', tid, `Updated the costs of “${next.title}”`, { est_cost: est, actual_cost: act, expense: next.expense || null }, ip(c));
  return c.json({ ok: true, touchpoint: tid, expense: expenseId || next.expense || null });
});

// the ad campaigns in the connected Meta ad account, to link to an Aṣani campaign
app.get('/marketing/meta/campaigns', async c => {
  if (!may(c, 'marketing')) return forbid(c);
  if (!meta.metaConfigured(c.env)) return c.json({ connected: false, items: [] });
  try { return c.json({ connected: true, ...(await meta.adCampaigns(c.env, c.req.query('refresh') === '1')) }); }
  catch (e: any) { return c.json({ connected: true, error: e.message, items: [] }); }
});

// figures from Shopify, Meta Ads, Klaviyo and Instagram for the campaign, each labelled for what it is
app.get('/campaigns/:id/results', async c => {
  if (!may(c, 'marketing')) return forbid(c);
  const id = c.req.param('id');
  const row = await c.env.DB.prepare("SELECT * FROM records WHERE id = ? AND collection = 'campaigns'").bind(id).first<any>();
  if (!row) return c.json({ error: 'Not found' }, 404);
  const d = JSON.parse(row.data);
  const recs = async (col: string) => (await c.env.DB.prepare("SELECT id, data FROM records WHERE collection = ? AND archived = 0 AND json_extract(data, '$.campaign') = ?").bind(col, id).all<any>()).results.map((r: any) => ({ id: r.id, ...JSON.parse(r.data) }));
  const [posts, sends] = await Promise.all([recs('posts'), recs('crm')]);
  const safe = async <T,>(f: () => Promise<T>) => { try { return await f(); } catch (e: any) { return { connected: true, error: e.message } as any; } };
  const shopify = !may(c, 'commerce') ? { hidden: true } : !d.start ? { connected: shopifyConfigured(c.env), needsDates: true }
    : await safe(() => campaignSales(c.env, d.start, d.end || new Date().toISOString().slice(0, 10), campaignTag(d.utm_campaign || d.name)));
  // Meta Ads: only the ad campaigns linked to this one
  const linked: string[] = Array.isArray(d.meta_campaigns) ? d.meta_campaigns : [];
  const metaAds = !meta.metaConfigured(c.env) ? { connected: false, linked: linked.length }
    : await safe(async () => ({ connected: true, linked: linked.length, ...(await meta.adResults(c.env, linked, d.start, d.end)) }));
  const klaviyo = await safe(async () => {
    const withId = sends.filter(s => s.klaviyo_id);
    if (!klaviyoConfigured(c.env)) return { connected: false, sends: sends.length, linked: withId.length };
    if (!withId.length) return { connected: true, sends: sends.length, linked: 0, rows: [] };
    const k: any = await klaviyoSummary(c.env);
    const rows = withId.map(s => { const m = (k.campaigns || []).find((x: any) => x.id === s.klaviyo_id);
      return { id: s.id, name: s.name, channel: s.channel, klaviyo_id: s.klaviyo_id, found: !!m, recipients: m?.recipients ?? null, open_rate: m?.open_rate ?? null,
        click_rate: m?.click_rate ?? null, conversions: m?.conversions ?? null, conversion_value: m?.conversion_value ?? null }; });
    const found = rows.filter(r => r.found);
    const sum = (k: string) => found.length ? found.reduce((a, r: any) => a + (r[k] || 0), 0) : null;
    const recipients = sum('recipients') || 0;
    const weighted = (k: string, only?: string) => { const f = found.filter(r => !only || r.channel === only); const n = f.reduce((a, r) => a + (r.recipients || 0), 0);
      return n ? f.reduce((a, r: any) => a + (r[k] || 0) * (r.recipients || 0), 0) / n : null; };
    const totals = found.length ? { recipients, open_rate: weighted('open_rate', 'email'), click_rate: weighted('click_rate'), conversions: sum('conversions'), revenue: sum('conversion_value'),
      opens: Math.round(found.filter(r => r.channel !== 'sms').reduce((a, r) => a + (r.open_rate || 0) * (r.recipients || 0), 0)),
      clicks: Math.round(found.reduce((a, r) => a + (r.click_rate || 0) * (r.recipients || 0), 0)) } : null;
    return { connected: true, sends: sends.length, linked: withId.length, rows, totals, reportError: k.reportError || null };
  });
  const instagram = await safe(async () => {
    const st = await ig.status(c.env);
    const media = await ig.mediaForPosts(c.env, posts.map(p => p.id));
    const sum = (k: string) => { const v = media.map((m: any) => m[k]).filter((x: any) => typeof x === 'number'); return v.length ? v.reduce((a: number, b: number) => a + b, 0) : null; };
    return { connected: !!st.connected, planned: posts.length, matched: media.length,
      posts: media.map((m: any) => ({ id: m.id, post_id: m.post_id, title: posts.find(p => p.id === m.post_id)?.title || null, permalink: m.permalink, image: m.image, timestamp: m.timestamp, format: m.format, reach: m.reach, views: m.views, interactions: m.interactions })),
      totals: { reach: sum('reach'), views: sum('views'), interactions: sum('interactions') } };
  });
  // spend, and the influencer & PR contacts, from the same activity list the campaign page shows
  const w: any = await camp.workspace(c.env, id, s => may(c, s as SectionKey));
  const creators = (w?.creators || []).filter((x: any) => x.campaign === id);
  const posted = creators.filter((x: any) => x.status === 'posted');
  const influencer = { contacts: creators.length, posted: posted.length, gifted: creators.filter((x: any) => ['gifted', 'posted', 'no post', 'paid collab'].includes(x.status)).length,
    audience: posted.length && posted.some((x: any) => x.audience) ? posted.reduce((a: number, x: any) => a + (Number(x.audience) || 0), 0) : null,
    links: posted.filter((x: any) => x.content_link).map((x: any) => ({ id: x.id, name: x.name, link: x.content_link })).slice(0, 6) };
  const thumbs = Object.fromEntries(posts.map(p => [p.id, p.image || p.asset || null]));
  return c.json({ period: { from: d.start || null, to: d.end || null }, tag: campaignTag(d.utm_campaign || d.name), shopify, meta: metaAds, klaviyo, instagram, spend: w?.budget || null, influencer, thumbs });
});

// ═════════════════════════ planner feed ═════════════════════════
const CAL_COLS = ['tasks', 'posts', 'campaigns', 'crm', 'launches', 'projects', 'compliance', 'products'];
app.get('/calendar', async c => {
  const u = c.get('user');
  const from = c.req.query('from') || new Date().toISOString();
  const to = c.req.query('to') || new Date(Date.now() + 31 * 86400000).toISOString();
  const cols = CAL_COLS.map(k => COLLECTION_MAP[k]).filter(d => may(c, d.section));
  const items: any[] = [];
  if (cols.length) {
    const { results } = await c.env.DB.prepare(`SELECT * FROM records WHERE archived = 0 AND collection IN (${cols.map(() => '?').join(',')})`).bind(...cols.map(d => d.key)).all<any>();
    for (const r of results) {
      const def = COLLECTION_MAP[r.collection], d = JSON.parse(r.data), when = d[def.dateField!];
      if (!when || String(when).slice(0, 10) < from.slice(0, 10) || when > to) continue;
      if (r.collection === 'compliance' && d.status === 'not applicable') continue;
      items.push({
        id: r.id, collection: r.collection, source: 'hq', title: r.collection === 'compliance' ? `${d.type} review` : titleOf(r.collection, d),
        start: when, allDay: String(when).length <= 10, status: def.statusField ? d[def.statusField] : null,
        category: d.reminder ? 'reminder' : d.category || def.calendarCategory || 'admin', assignee: d.assignee || d.owner || null, priority: d.priority || null,
        done: ['completed', 'published', 'sent', 'launched'].includes(d.status),
        ...(r.collection === 'tasks' ? { project: d.project || null, recurrence: d.recurrence || null, subtasks: Array.isArray(d.subtasks) ? [d.subtasks.filter((x: any) => x.done).length, d.subtasks.length] : null } : {}),
        ...(r.collection === 'projects' ? { kind: 'deadline' } : {}),
      });
    }
    // project milestones sit on the calendar too, on their own day
    if (cols.some(d => d.key === 'projects')) for (const r of results.filter(r => r.collection === 'projects')) {
      const d = JSON.parse(r.data);
      for (const m of Array.isArray(d.milestones) ? d.milestones : []) {
        if (!m.date || m.date < from.slice(0, 10) || m.date > to.slice(0, 10)) continue;
        items.push({ id: `${r.id}~${m.id}`, record: r.id, milestone: m.id, collection: 'projects', source: 'hq', kind: 'milestone', title: m.title, sub: d.name,
          start: m.date, allDay: true, status: m.done ? 'reached' : null, category: d.category || 'admin', assignee: d.owner || null, done: !!m.done });
      }
    }
  }
  const g = await calendarEvents(c.env, u.id, from, to);
  // a category that has since been removed reads as Meetings again
  const known = new Set(((await getSetting(c.env, 'categories', [])) as { id: string }[]).map(x => x.id));
  for (const e of g.events) items.push({ ...e, collection: 'google', source: 'google', category: e.category && known.has(e.category) ? e.category : 'meeting' });
  items.sort((a, b) => String(a.start).localeCompare(String(b.start)));
  return c.json({ items, google: { connected: g.connected, available: g.available, error: (g as any).error || null } });
});

// Google Calendar events: created, read, changed and deleted in the person's own calendar (see _lib/gcal.ts)
// an event's category: one of the calendar categories, or none (Meetings, the default)
const eventCategory = async (env: Env, v: any): Promise<{ ok: true; value: string | null } | { ok: false }> => {
  if (v == null || v === '' || v === 'meeting') return { ok: true, value: null };
  const cats: { id: string }[] = await getSetting(env, 'categories', []);
  return typeof v === 'string' && cats.some(x => x.id === v) ? { ok: true, value: v } : { ok: false };
};
const gcalError = (c: any, e: any) => c.json({ error: e.message }, (e.status === 404 || e.status === 410 ? 404 : e.status === 403 ? 403 : 400) as any);
app.post('/calendar/events', async c => {
  const u = c.get('user');
  if (!may(c, 'planner', 'create')) return forbid(c);
  const body = await c.req.json<any>().catch(() => ({}));
  if (!body.title || !body.start) return c.json({ error: 'Add a title and a start time.' }, 400);
  if (body.category !== undefined) { const k = await eventCategory(c.env, body.category); if (!k.ok) return c.json({ error: 'Choose one of the calendar categories.' }, 400); body.category = k.value || undefined; }
  try {
    const ev = await createCalendarEvent(c.env, u.id, body);
    await audit(c.env, u.id, 'create', 'calendar_event', ev.id, `Added Google Calendar event “${String(body.title).slice(0, 80)}”`, null, ip(c));
    return c.json(ev);
  } catch (e: any) { return gcalError(c, e); }
});
app.get('/calendar/events/:id', async c => {
  if (!may(c, 'planner')) return forbid(c);
  try { return c.json(await getCalendarEvent(c.env, c.get('user').id, c.req.param('id'))); } catch (e: any) { return gcalError(c, e); }
});
app.patch('/calendar/events/:id', async c => {
  const u = c.get('user');
  if (!may(c, 'planner', 'create')) return forbid(c);
  const body = await c.req.json<any>().catch(() => ({}));
  const keys = ['title', 'start', 'end', 'allDay', 'location', 'description', 'guests', 'addMeet', 'reminders', 'attachments', 'notes', 'response', 'category'];
  const input: any = Object.fromEntries(Object.entries(body).filter(([k]) => keys.includes(k)));
  if (!Object.keys(input).length) return c.json({ error: 'Nothing to change.' }, 400);
  if (input.category !== undefined) { const k = await eventCategory(c.env, input.category); if (!k.ok) return c.json({ error: 'Choose one of the calendar categories.' }, 400); input.category = k.value; }
  if (input.start !== undefined && input.allDay === undefined) return c.json({ error: 'Say whether it is all day.' }, 400);
  try {
    const ev = await updateCalendarEvent(c.env, u.id, c.req.param('id'), input);
    const what = input.response ? `Replied “${input.response}” to` : input.start && Object.keys(input).length <= 3 ? 'Moved' : Object.keys(input).join() === 'category' ? 'Changed the category of' : 'Changed';
    await audit(c.env, u.id, 'update', 'calendar_event', ev.id, `${what} Google Calendar event “${ev.title.slice(0, 80)}”`, null, ip(c));
    return c.json(ev);
  } catch (e: any) { return gcalError(c, e); }
});
app.delete('/calendar/events/:id', async c => {
  const u = c.get('user');
  if (!may(c, 'planner', 'create')) return forbid(c);
  try {
    const ev = await getCalendarEvent(c.env, u.id, c.req.param('id'));
    await deleteCalendarEvent(c.env, u.id, ev.id);
    await audit(c.env, u.id, 'delete', 'calendar_event', ev.id, `Deleted Google Calendar event “${ev.title.slice(0, 80)}”`, null, ip(c));
    return c.json({ ok: true });
  } catch (e: any) { return gcalError(c, e); }
});

// ═════════════════════════ Inbox: your own Gmail, read live (see _lib/gmail.ts) ═════════════════════════
const inboxError = (c: any, e: any) => e instanceof gmail_.GmailError ? c.json({ error: e.message }, e.status) : c.json({ error: 'Gmail didn’t answer. Try again in a moment.' }, 502);
app.use('/inbox/*', async (c, next) => { if (!may(c, 'inbox')) return forbid(c); await next(); });
app.get('/inbox/status', async c => {
  const u = c.get('user');
  const [st, p, known, used] = await Promise.all([gmail_.gmailState(c.env, u.id), gmail_.prefs(c.env, u.id), gmail_.knownContacts(c.env), gmail_.usedTags(c.env, u.id)]);
  let boxes: any[] = [];
  let senders: any[] = [];
  if (st.connected) try { [boxes, senders] = await Promise.all([gmail_.mailboxes(c.env, u.id), gmail_.sendAddresses(c.env, u.id)]); } catch { /* shown as not loaded */ }
  // keeps Gmail telling us about new mail (instant alerts), renewing its weekly watch when it's due
  if (st.connected && c.env.GMAIL_PUSH_TOPIC) { const w = gmail_.watch(c.env, u.id).catch(() => null); try { c.executionCtx.waitUntil(w); } catch { /* finishes on its own */ } }
  return c.json({ ...st, mailboxes: boxes, rules: p.rules, customMailboxes: !!p.mailboxes, canSend: may(c, 'inbox', 'create'), canDelete: may(c, 'inbox', 'delete'),
    senders: senders.map(x => ({ address: x.address, name: x.name, primary: x.primary, signature: !!x.signature })),
    tags: gmail_.orderTags(allTags(known, p.rules, used, p.colours), p.tagOrder), tagOrder: p.tagOrder, known: known.length });
});
app.get('/inbox/threads', async c => {
  const q = (k: string) => c.req.query(k) || null;
  const view = (VIEWS as readonly string[]).includes(q('view') || '') ? q('view') as View : 'inbox';
  const defer = (p: Promise<unknown>) => { const done = p.catch(() => null); try { c.executionCtx.waitUntil(done); } catch { /* no worker context: it finishes on its own */ } };
  try { return c.json(await gmail_.listThreads(c.env, c.get('user').id, { view, mailbox: q('mailbox'), tag: q('tag'), q: q('q'), contact: q('contact'), page: q('page') }, defer)); }
  catch (e) { return inboxError(c, e); }
});
// the regular check for new mail: Gmail's change counter, so the page reloads only when something changed
// Home's Priority inbox: unread mail from your favourites, starred or marked Important by Gmail
app.get('/inbox/priority', async c => {
  const u = c.get('user');
  const st = await gmail_.gmailState(c.env, u.id);
  if (!st.connected) return c.json({ connected: false, available: st.available, items: [] });
  try { return c.json({ connected: true, ...await gmail_.priorityMail(c.env, u.id) }); } catch (e) { return inboxError(c, e); }
});
app.get('/inbox/changes', async c => {
  try { return c.json(await gmail_.changes(c.env, c.get('user').id)); } catch (e) { return inboxError(c, e); }
});
app.get('/inbox/threads/:id', async c => {
  try { return c.json(await gmail_.getThread(c.env, c.get('user').id, c.req.param('id'))); } catch (e) { return inboxError(c, e); }
});
app.post('/inbox/threads/:id/read', async c => {
  try { return c.json(await gmail_.markRead(c.env, c.get('user').id, c.req.param('id'))); } catch (e) { return inboxError(c, e); }
});
// delete = Gmail's Bin (Gmail empties it after 30 days); restore brings it back
for (const restore of [false, true]) app.post(`/inbox/threads/:id/${restore ? 'restore' : 'trash'}`, async c => {
  if (!may(c, 'inbox', 'delete')) return forbid(c, 'Your role can’t delete emails.');
  const u = c.get('user');
  const id = c.req.param('id');
  const { subject } = await c.req.json<any>().catch(() => ({}));
  try {
    const r = await gmail_.trash(c.env, u.id, id, restore);
    await audit(c.env, u.id, restore ? 'update' : 'delete', 'email', id, `${restore ? 'Restored an email from Deleted' : 'Moved an email to Deleted'}${subject ? `: “${String(subject).slice(0, 80)}”` : ''}`, null, ip(c));
    return c.json(r);
  } catch (e) { return inboxError(c, e); }
});
app.post('/inbox/threads/:id/star', async c => {
  const { starred } = await c.req.json<any>().catch(() => ({}));
  try { return c.json(await gmail_.star(c.env, c.get('user').id, c.req.param('id'), !!starred)); } catch (e) { return inboxError(c, e); }
});
// set a thread's tags: what differs from the automatic tags is kept as your change
app.put('/inbox/threads/:id/tags', async c => {
  const b = await c.req.json<any>().catch(() => ({}));
  const auto = Array.isArray(b.auto) ? b.auto.map(String) : [];
  const want = Array.isArray(b.tags) ? b.tags.map(String) : [];
  const { added, removed } = overridesFor(auto, want);
  await gmail_.setTags(c.env, c.get('user').id, c.req.param('id'), added, removed);
  return c.json({ ok: true, tags: applyOverrides(auto, added, removed) });
});
const sniffAttachment = (b: Uint8Array) => {
  const img = sniffImage(b);
  if (img) return img;
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return 'image/gif';
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d) return 'application/pdf';
  const at = (i: number, ...x: number[]) => b.length >= i + x.length && x.every((v, k) => b[i + k] === v);
  // an "ftyp" box: HEIC/HEIF (iPhone photos), or MP4 / MOV / M4A video and sound
  if (at(4, 0x66, 0x74, 0x79, 0x70) && b.length >= 12) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (/^(heic|heix|mif1|msf1|heim|heis)$/.test(brand)) return 'image/heic';
    if (brand === 'qt  ') return 'video/quicktime';
    if (/^M4A |^M4B /.test(brand)) return 'audio/mp4';
    return 'video/mp4';
  }
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return 'video/webm';
  if (at(0, 0x49, 0x44, 0x33) || (b.length > 1 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x41, 0x56, 0x45)) return 'audio/wav';
  if (at(0, 0x4f, 0x67, 0x67, 0x53)) return 'audio/ogg';
  return null;
};
app.get('/inbox/messages/:msg/attachments/:att', async c => {
  try {
    const bytes = await gmail_.attachment(c.env, c.get('user').id, c.req.param('msg'), c.req.param('att'));
    const name = (c.req.query('name') || 'attachment').replace(/["\r\n]/g, '');
    // what the file really is, from its first bytes (never from the sender's label): pictures and PDFs can be shown
    // in the app's viewer; anything else is only ever a download. Its real type lets a phone offer the right apps.
    const kind = sniffAttachment(new Uint8Array(bytes));
    const view = c.req.query('view') === '1' && !!kind;
    const headers: Record<string, string> = { 'Content-Type': kind || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
      'Content-Disposition': `${view ? 'inline' : 'attachment'}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}` };
    // a picture can't run anything; a PDF opens in the browser's own reader
    if (view && kind !== 'application/pdf') headers['Content-Security-Policy'] = "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox";
    // video and sound are asked for in pieces (iPhone plays nothing otherwise)
    headers['Accept-Ranges'] = 'bytes';
    const range = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') || '');
    if (view && range && (range[1] || range[2])) {
      const size = bytes.length;
      let start = range[1] ? +range[1] : Math.max(0, size - +range[2]);
      let end = range[1] && range[2] ? Math.min(+range[2], size - 1) : size - 1;
      if (start >= size || start > end) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
      return new Response(bytes.slice(start, end + 1), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } });
    }
    return new Response(bytes, { headers });
  } catch (e) { return inboxError(c, e); }
});
// send a new email, a reply (in the same Gmail thread) or a forward, from one of your Gmail addresses
app.post('/inbox/send', async c => {
  if (!may(c, 'inbox', 'create')) return forbid(c, 'Your role can read the Inbox but not send from it.');
  const u = c.get('user');
  const b = await c.req.json<any>().catch(() => ({}));
  try {
    const r = await gmail_.send(c.env, { id: u.id, name: u.name }, b);
    const what = b.replyTo ? 'Replied' : b.forward ? 'Forwarded' : 'Sent an email';
    const people = [...r.to, ...r.cc, ...r.bcc];
    await audit(c.env, u.id, 'create', 'email', r.id, `${what} from ${r.from} to ${people.slice(0, 3).join(', ')}${people.length > 3 ? ` and ${people.length - 3} more` : ''}: “${r.subject.slice(0, 80)}”`, null, ip(c));
    return c.json({ ok: true, id: r.id, threadId: r.threadId });
  } catch (e) { return inboxError(c, e); }
});
// drafts: saved into Gmail's Drafts as you write (a new draft, then the same one updated), opened again to carry on,
// discarded to Deleted. Saving isn't logged (it happens every few seconds); discarding is.
app.put('/inbox/drafts', async c => {
  if (!may(c, 'inbox', 'create')) return forbid(c, 'Your role can read the Inbox but not write from it.');
  const b = await c.req.json<any>().catch(() => ({}));
  try { return c.json(await gmail_.saveDraft(c.env, { id: c.get('user').id, name: c.get('user').name }, b)); } catch (e) { return inboxError(c, e); }
});
app.get('/inbox/drafts/:id', async c => {
  if (!may(c, 'inbox', 'create')) return forbid(c, 'Your role can read the Inbox but not write from it.');
  const u = c.get('user');
  try {
    const d = await gmail_.getDraft(c.env, u.id, c.req.param('id'));
    // attachments on a draft written in Gmail come along as your uploads, so they stay on it when it's saved from here
    const files = [...d.files];
    for (const a of d.gmailFiles.slice(0, 20)) {
      const bytes = await gmail_.draftAttachment(c.env, u.id, d.messageId, a.id);
      const id = await storeFile(c, new File([bytes], a.name, { type: a.mime || 'application/octet-stream' }));
      files.push({ id, name: a.name, size: bytes.length });
    }
    const { gmailFiles: _, ...rest } = d;
    return c.json({ ...rest, files });
  } catch (e) { return inboxError(c, e); }
});
app.get('/inbox/threads/:id/draft', async c => {
  if (!may(c, 'inbox', 'create')) return forbid(c, 'Your role can read the Inbox but not write from it.');
  try { return c.json({ draftId: await gmail_.draftInThread(c.env, c.get('user').id, c.req.param('id')) }); } catch (e) { return inboxError(c, e); }
});
app.delete('/inbox/drafts/:id', async c => {
  if (!may(c, 'inbox', 'create')) return forbid(c, 'Your role can read the Inbox but not write from it.');
  const u = c.get('user');
  try {
    const r = await gmail_.discardDraft(c.env, u.id, c.req.param('id'));
    await audit(c.env, u.id, 'delete', 'email', c.req.param('id'), `Discarded a draft (moved to Deleted): “${(r.subject || '(no subject)').slice(0, 80)}”`, null, ip(c));
    return c.json({ ok: true });
  } catch (e) { return inboxError(c, e); }
});
// ── alerts on this device (Web Push) ──
app.get('/push/key', async c => c.json({ publicKey: (await push.vapidKeys(c.env)).publicKey }));
app.post('/push/subscribe', async c => {
  const b = await c.req.json<any>().catch(() => ({}));
  const s = { endpoint: b.endpoint, p256dh: b.keys?.p256dh, auth: b.keys?.auth };
  if (!push.validSubscription(s)) return c.json({ error: 'This device’s alert address wasn’t recognised.' }, 400);
  await push.subscribe(c.env, c.get('user').id, s, c.req.header('user-agent') || '');
  // with a device to alert, make sure Gmail is telling us about new mail
  if (may(c, 'inbox')) { const w = gmail_.watch(c.env, c.get('user').id).catch(() => null); try { c.executionCtx.waitUntil(w); } catch { await w; } }
  return c.json({ ok: true });
});
app.post('/push/unsubscribe', async c => {
  const b = await c.req.json<any>().catch(() => ({}));
  await push.unsubscribe(c.env, c.get('user').id, String(b.endpoint || ''));
  return c.json({ ok: true });
});
app.post('/push/test', async c => {
  const n = await push.sendPush(c.env, c.get('user').id, { title: '🔔 Alerts are on', body: 'You’ll get a 💌 here when new mail arrives.', link: '/inbox', tag: 'test' }, origin(c));
  return n ? c.json({ ok: true, sent: n }) : c.json({ error: 'No device took the alert. Turn alerts on again on this device.' }, 409);
});
// whether Gmail is telling us about new mail (Settings shows it; Start asks Gmail again)
app.get('/inbox/alerts', async c => {
  const u = c.get('user');
  return c.json({ topic: c.env.GMAIL_PUSH_TOPIC || null, watch: await gmail_.watchState(c.env, u.id), devices: (await push.devices(c.env, u.id)).length });
});
app.post('/inbox/alerts/start', async c => {
  if (!c.env.GMAIL_PUSH_TOPIC) return c.json({ error: 'Add the Gmail alerts topic in Settings › Integrations › Google first.' }, 400);
  try { return c.json({ ok: true, watch: await gmail_.watch(c.env, c.get('user').id, true) }); } catch (e) { return inboxError(c, e); }
});
app.get('/inbox/contacts', async c => c.json(await gmail_.contacts(c.env, c.get('user').id)));
// make someone a favourite (or not): their unread emails sit at the top of the Inbox as top priority
app.put('/inbox/contacts/favourite', async c => {
  const b = await c.req.json<any>().catch(() => ({}));
  const email = String(b.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return c.json({ error: 'That isn’t an email address' }, 400);
  await gmail_.setFavourite(c.env, c.get('user').id, [{ email, name: b.name ? String(b.name).slice(0, 100) : '' }], !!b.on);
  return c.json({ ok: true, email, favourite: !!b.on });
});
app.put('/inbox/prefs', async c => {
  const b = await c.req.json<any>().catch(() => ({}));
  const saved = await gmail_.savePrefs(c.env, c.get('user').id, { rules: b.rules, mailboxes: b.mailboxes, tagOrder: b.tagOrder, colours: b.colours });
  return c.json(saved);
});

// ═════════════════════════ search ═════════════════════════
app.get('/search', async c => {
  const q = (c.req.query('q') || '').trim();
  if (q.length < 2) return c.json([]);
  const cols = visibleCollections(c);
  const out: any[] = [];
  if (cols.length) {
    const { results } = await c.env.DB.prepare(`SELECT * FROM records WHERE archived = 0 AND collection IN (${cols.map(() => '?').join(',')}) AND data LIKE ? ORDER BY updated_at DESC LIMIT 60`)
      .bind(...cols.map(d => d.key), `%${q.replace(/[%_]/g, '')}%`).all<any>();
    const ql = q.toLowerCase();
    for (const r of results) {
      const def = COLLECTION_MAP[r.collection], d = JSON.parse(r.data), title = String(titleOf(r.collection, d));
      out.push({ kind: 'record', collection: r.collection, label: def.singular, id: r.id, title, sub: def.statusField ? d[def.statusField] : null,
        score: title.toLowerCase().startsWith(ql) ? 0 : title.toLowerCase().includes(ql) ? 1 : 2 });
    }
  }
  out.sort((a, b) => a.score - b.score);
  if (may(c, 'commerce') && shopifyConfigured(c.env) && (/^#?\d{3,}$/.test(q) || q.length >= 3)) {
    try { for (const o of await shopifyOrderSearch(c.env, q)) out.push({ kind: 'order', label: 'Shopify order', title: o.name, sub: o.sub, link: o.link }); } catch { /* search still works without Shopify */ }
  }
  return c.json(out.slice(0, 25));
});

// ═════════════════════════ notifications ═════════════════════════
app.get('/notifications', async c => {
  const shown = await collectNotes(c);
  return c.json({ items: shown, unread: shown.filter(i => !i.read).length });
});
async function collectNotes(c: Context<{ Bindings: Env; Variables: Vars }>): Promise<any[]> {
  const u = c.get('user');
  const prefs = { assigned: true, due: true, compliance: true, stock: true, integrations: true, mail: true, ...(JSON.parse(u.settings || '{}').notify || {}) };
  const items: any[] = [];
  const today = new Date().toISOString().slice(0, 10);
  if (prefs.assigned) {
    const { results } = await c.env.DB.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 30').bind(u.id).all<any>();
    for (const n of results) items.push({ key: 'n' + n.id, kind: n.kind, title: n.title, collection: n.collection, record_id: n.record_id, at: n.created_at, read: !!n.read_at, stored: n.id });
  }
  if (prefs.due && may(c, 'planner')) {
    const { results } = await c.env.DB.prepare("SELECT id, data FROM records WHERE collection = 'tasks' AND archived = 0 AND json_extract(data, '$.status') != 'completed' AND json_extract(data, '$.due') < ? AND (json_extract(data, '$.assignee') = ? OR json_extract(data, '$.assignee') IS NULL)")
      .bind(today + 'T23:59:59', u.id).all<any>();
    for (const r of results) { const d = JSON.parse(r.data); const overdue = d.due.slice(0, 10) < today;
      items.push({ key: 't' + r.id + (overdue ? ':o' : ':d'), kind: overdue ? 'overdue' : 'due', title: `${overdue ? 'Overdue' : 'Due today'}: ${d.title}`, collection: 'tasks', record_id: r.id, at: d.due, read: false }); }
  }
  if (prefs.compliance && may(c, 'products')) {
    const soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const { results } = await c.env.DB.prepare("SELECT id, data FROM records WHERE collection = 'compliance' AND archived = 0").all<any>();
    for (const r of results) { const d = JSON.parse(r.data);
      if (d.review && d.review <= soon && complianceStatus(d.status) !== 'not applicable') items.push({ key: 'c' + r.id + ':' + d.review + (d.review < today ? ':o' : ''), kind: 'compliance', title: `${d.name || d.type} ${d.review < today ? 'is past its review date' : 'due for review ' + d.review}`, collection: 'compliance', record_id: r.id, at: d.review, read: false });
      if (complianceStatus(d.status) === 'not started' && d.status) items.push({ key: 'cm' + r.id, kind: 'compliance', title: `${d.name || d.type} isn’t started yet`, collection: 'compliance', record_id: r.id, at: r.updated_at, read: false }); }
  }
  if (prefs.stock && may(c, 'commerce') && shopifyConfigured(c.env)) {
    try { const inv: any = await inventory(c.env); for (const p of inv.products || []) if (p.state !== 'ok') items.push({ key: 's' + p.id + ':' + p.state, kind: 'stock', title: `${p.title}: ${p.state === 'out' ? 'out of stock' : 'time to reorder'}`, link: '/commerce/inventory', at: now(), read: false }); } catch { /* shown on the integrations page */ }
  }
  if (prefs.mail) items.push(...await mailNotes(c));
  if (prefs.integrations && can.manageUsers(u)) {
    const { results } = await c.env.DB.prepare('SELECT * FROM integration_status WHERE last_error IS NOT NULL').all<any>();
    for (const r of results) items.push({ key: 'i' + r.provider + ':' + (r.last_error_at || ''), kind: 'integration', title: `${r.provider} sync problem: ${r.last_error}`, link: '/settings?tab=integrations', at: r.last_error_at, read: false });
  }
  // what this person has read or cleared; a cleared alert stays away until it changes (its key then changes too)
  const state = await noteState(c.env, u.id);
  return items.filter(i => !state.get(i.key)?.cleared_at).map(i => ({ ...i, read: i.read || !!state.get(i.key)?.read_at }));
}
// new emails in your Gmail (only once it's connected to the Inbox); each new message is its own alert
async function mailNotes(c: Context<{ Bindings: Env; Variables: Vars }>, fresh = false) {
  const u = c.get('user');
  if (!may(c, 'inbox')) return [];
  try {
    if (!(await gmail_.gmailState(c.env, u.id)).connected) return [];
    return (await gmail_.newMail(c.env, u.id, fresh)).map(m => ({ key: 'm' + m.id + ':' + m.msg, kind: 'mail', title: `New email from ${m.from}: “${m.subject.slice(0, 80)}”`, alert: mailAlert(m), link: '/inbox?t=' + encodeURIComponent(m.id), at: m.at, read: false }));
  } catch { return []; }
}
// the bell's quick check for new mail, every minute: just the mail alerts, with what you've read or cleared
app.get('/notifications/mail', async c => {
  const u = c.get('user');
  const notify = { mail: true, ...(JSON.parse(u.settings || '{}').notify || {}) };
  if (!notify.mail) return c.json({ items: [] });
  const state = await noteState(c.env, u.id);
  const items = (await mailNotes(c)).filter(i => !state.get(i.key)?.cleared_at).map(i => ({ ...i, read: !!state.get(i.key)?.read_at }));
  return c.json({ items });
});
const NOTE_STATE = 'CREATE TABLE IF NOT EXISTS notification_state (user_id TEXT NOT NULL, key TEXT NOT NULL, read_at TEXT, cleared_at TEXT, PRIMARY KEY (user_id, key))';
async function noteState(env: Env, userId: string) {
  await env.DB.prepare(NOTE_STATE).run();
  const { results } = await env.DB.prepare('SELECT key, read_at, cleared_at FROM notification_state WHERE user_id = ?').bind(userId).all<any>();
  return new Map(results.map(r => [r.key as string, r]));
}
// mark read (one, several, or all when no keys are given)
async function markNotes(c: Context<{ Bindings: Env; Variables: Vars }>, what: 'read' | 'clear') {
  const u = c.get('user');
  const b = await c.req.json().catch(() => ({})) as { keys?: string[] };
  const keys = Array.isArray(b.keys) ? b.keys.filter(k => typeof k === 'string' && k.length < 200).slice(0, 500) : null;
  await c.env.DB.prepare(NOTE_STATE).run();
  const t = now();
  const stored = (keys || []).filter(k => /^n\d+$/.test(k)).map(k => Number(k.slice(1)));
  if (keys) { for (const id of stored) await c.env.DB.prepare('UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ? AND user_id = ?').bind(t, id, u.id).run(); }
  else await c.env.DB.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL').bind(t, u.id).run();
  // with no keys, act on everything the bell shows now
  const all: string[] = keys || (await collectNotes(c)).map(i => i.key);
  const col = what === 'read' ? 'read_at' : 'cleared_at';
  for (const k of all) await c.env.DB.prepare(`INSERT INTO notification_state (user_id, key, ${col}) VALUES (?, ?, ?) ON CONFLICT (user_id, key) DO UPDATE SET ${col} = excluded.${col}${what === 'clear' ? ', read_at = COALESCE(read_at, excluded.cleared_at)' : ''}`).bind(u.id, k, t).run();
  return c.json({ ok: true, count: all.length });
}
app.post('/notifications/read', c => markNotes(c, 'read'));
app.post('/notifications/clear', c => markNotes(c, 'clear'));

// ═════════════════════════ integrations data ═════════════════════════
const RANGES: Range[] = ['today', 'yesterday', 'this_week', 'last_week', 'this_month', 'last_month', 'last_30_days', 'last_90_days', 'last_12_months', 'last_3_years', 'custom'];
const fail = (c: any, e: any) => c.json({ connected: true, error: e.message }, 502);
app.get('/commerce/sales', async c => {
  if (!may(c, 'commerce')) return forbid(c);
  const range = (RANGES.includes(c.req.query('range') as Range) ? c.req.query('range') : 'this_month') as Range;
  try { return c.json(await salesSummary(c.env, range, c.req.query('from'), c.req.query('to'), c.req.query('refresh') === '1')); } catch (e) { return fail(c, e); }
});
// revenue by marketing channel, from the visit Shopify recorded before each order; unattributed sales kept apart
app.get('/commerce/channels', async c => {
  if (!may(c, 'commerce')) return forbid(c);
  const range = (RANGES.includes(c.req.query('range') as Range) ? c.req.query('range') : 'this_month') as Range;
  try { return c.json(await channelSales(c.env, range, c.req.query('from'), c.req.query('to'), c.req.query('refresh') === '1')); } catch (e) { return fail(c, e); }
});
// the newest real Shopify orders, for the Sales page's live activity feed (the page asks every 30 seconds while it's open)
app.get('/commerce/live', async c => {
  if (!may(c, 'commerce')) return forbid(c);
  try { return c.json(await latestOrders(c.env)); } catch (e) { return fail(c, e); }
});
app.get('/commerce/inventory', async c => {
  if (!may(c, 'commerce') && !may(c, 'products')) return forbid(c);
  try { return c.json(await inventory(c.env, c.req.query('refresh') === '1')); } catch (e) { return fail(c, e); }
});
// Email & SMS page: Klaviyo performance for a date range, with the period before it
app.get('/marketing/email-sms', async c => {
  if (!may(c, 'marketing')) return forbid(c);
  const from = c.req.query('from') || '', to = c.req.query('to') || '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to) || from > to) return c.json({ error: 'Choose a valid date range.' }, 400);
  if ((new Date(to).getTime() - new Date(from).getTime()) / 86400000 > 365) return c.json({ error: 'Choose a range of a year or less.' }, 400);
  try { return c.json(await emailSmsReport(c.env, from, to, c.req.query('refresh') === '1')); }
  catch (e: any) { return c.json({ connected: true, error: e.message || 'Klaviyo couldn’t be reached.' }); }
});
app.get('/marketing/klaviyo', async c => {
  if (!may(c, 'marketing')) return forbid(c);
  try { return c.json(await klaviyoSummary(c.env, c.req.query('refresh') === '1')); } catch (e) { return fail(c, e); }
});

// ═════════════════════════ overview ═════════════════════════
// where today's and this week's orders came from, for the Home globe (asked again every minute while Home is open)
app.get('/home/globe', async c => {
  if (!may(c, 'commerce')) return forbid(c);
  try { return c.json(await orderLocations(c.env)); } catch (e) { return fail(c, e); }
});
// the monthly revenue target shown on Home: one figure, the same each month until changed
app.put('/home/target', async c => {
  if (!may(c, 'commerce', 'edit')) return forbid(c, 'Your role can’t set the revenue target.');
  const { amount } = await c.req.json<any>().catch(() => ({}));
  const n = amount === null || amount === '' ? null : Math.round(Number(amount) * 100) / 100;
  if (n !== null && !(Number.isFinite(n) && n > 0 && n < 1e10)) return c.json({ error: 'Enter a target above zero.' }, 400);
  const before = await getSetting<{ amount: number } | null>(c.env, 'revenue_target', null);
  await setSetting(c.env, 'revenue_target', n === null ? null : { amount: n });
  const u = c.get('user');
  await audit(c.env, u.id, 'update', 'setting', 'revenue_target', n === null ? 'Removed the monthly revenue target' : `Set the monthly revenue target to ${n}`, { target: { from: before?.amount ?? null, to: n } }, ip(c));
  return c.json({ target: n === null ? null : { amount: n } });
});
app.get('/overview', async c => {
  const u = c.get('user');
  const safe = async (p: () => Promise<any>) => { try { return await p(); } catch (e: any) { return { connected: true, error: e.message }; } };
  const [today, yesterday, week, month, stock] = may(c, 'commerce')
    ? await Promise.all([safe(() => salesSummary(c.env, 'today')), safe(() => salesSummary(c.env, 'yesterday')), safe(() => salesSummary(c.env, 'this_week')), safe(() => salesSummary(c.env, 'this_month')), safe(() => inventory(c.env))])
    : [null, null, null, null, null];
  const strip = (s: any) => s && (s.connected === false || s.error ? s : { connected: true, current: s.current, prior: s.prior, labels: s.labels, series: s.series, previous: s.previous, currency: s.currency, products: s.products.slice(0, 5) });
  const records = async (col: string) => may(c, COLLECTION_MAP[col].section)
    ? (await c.env.DB.prepare('SELECT * FROM records WHERE collection = ? AND archived = 0').bind(col).all<any>()).results.map(rowOut) : [];
  const [tasks, posts, campaigns, launches, products, projects] = await Promise.all(['tasks', 'posts', 'campaigns', 'launches', 'products', 'projects'].map(records));
  const todayKey = new Date().toISOString().slice(0, 10), in14 = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const mine = tasks.filter((t: any) => t.status !== 'completed' && (!t.assignee || t.assignee === u.id));
  return c.json({
    sales: { today: strip(today), yesterday: strip(yesterday), week: strip(week), month: strip(month) },
    // the monthly revenue target (set on Home), for those who can see sales
    target: may(c, 'commerce') ? await getSetting<{ amount: number } | null>(c.env, 'revenue_target', null) : null,
    canSetTarget: may(c, 'commerce', 'edit'),
    stock: stock && (stock.connected === false || stock.error ? stock : { connected: true, needsAction: stock.needsAction, products: stock.products.slice(0, 8) }),
    tasks: {
      today: mine.filter((t: any) => t.due && t.due.slice(0, 10) === todayKey).sort((a: any, b: any) => a.due.localeCompare(b.due)),
      overdue: mine.filter((t: any) => t.due && t.due.slice(0, 10) < todayKey).sort((a: any, b: any) => a.due.localeCompare(b.due)),
      upcoming: mine.filter((t: any) => t.due && t.due.slice(0, 10) > todayKey && t.due.slice(0, 10) <= in14).sort((a: any, b: any) => a.due.localeCompare(b.due)).slice(0, 10),
      reminders: mine.filter((t: any) => t.reminder).slice(0, 6),
    },
    campaigns: campaigns.filter((x: any) => x.status !== 'completed' && (!x.end || x.end >= todayKey)).sort((a: any, b: any) => String(a.start || '9').localeCompare(String(b.start || '9'))).slice(0, 6),
    posts: posts.filter((p: any) => p.date && p.date.slice(0, 10) >= todayKey && p.status !== 'published').sort((a: any, b: any) => a.date.localeCompare(b.date)).slice(0, 8),
    launches: launches.filter((l: any) => l.status !== 'launched').sort((a: any, b: any) => String(a.target).localeCompare(String(b.target))).slice(0, 5),
    development: products.filter((p: any) => p.status && !['live', 'discontinued'].includes(p.status)).sort((a: any, b: any) => String(b._updated_at).localeCompare(String(a._updated_at))).slice(0, 6),
    // product launch dates set on the products themselves
    productLaunches: products.filter((p: any) => p.launch_date && p.launch_date >= todayKey && !['live', 'discontinued'].includes(p.status))
      .map((p: any) => ({ id: p.id, name: p.name, date: p.launch_date })).sort((a: any, b: any) => a.date.localeCompare(b.date)).slice(0, 6),
    // project deadlines and milestones in the next 30 days
    projectDates: projects.filter((p: any) => p.status !== 'completed' && p.status !== 'archived').flatMap((p: any) => [
      ...(p.deadline ? [{ id: p.id, title: `${p.name} deadline`, date: p.deadline }] : []),
      ...(Array.isArray(p.milestones) ? p.milestones.filter((m: any) => m.date && !m.done).map((m: any) => ({ id: p.id, title: `${m.title} · ${p.name}`, date: m.date })) : []),
    ]).filter((x: any) => x.date >= todayKey && x.date <= new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)).sort((a: any, b: any) => a.date.localeCompare(b.date)).slice(0, 8),
  });
});

// ═════════════════════════ finance ═════════════════════════
// A simple picture, not accounts: Shopify revenue, logged expenses, and profit estimated from the unit costs on products.
function expenseInMonth(e: any, ym: string) {
  if (!e.date || !e.amount) return false;
  const d = String(e.date).slice(0, 7);
  if (e.recurring === 'monthly') return d <= ym;
  if (e.recurring === 'yearly') return d <= ym && d.slice(5) === ym.slice(5);
  return d === ym;
}
const monthEnd = (ym: string) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
const addMonths = (ym: string, n: number) => { const d = new Date(ym + '-15T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
app.get('/finance', async c => {
  if (!may(c, 'finance')) return forbid(c);
  const ym = /^\d{4}-\d{2}$/.test(c.req.query('month') || '') ? c.req.query('month')! : new Date().toISOString().slice(0, 7);
  const rows = async (col: string) => (await c.env.DB.prepare('SELECT * FROM records WHERE collection = ? AND archived = 0').bind(col).all<any>()).results.map(rowOut);
  const [expenses, products] = await Promise.all(['expenses', 'products'].map(rows));
  const sum = (l: any[]) => Math.round(l.reduce((a: number, e: any) => a + Number(e.amount || 0), 0) * 100) / 100;
  const monthExp = expenses.filter((e: any) => expenseInMonth(e, ym));
  const spent = sum(monthExp);
  const byCat: Record<string, number> = {};
  for (const e of monthExp) byCat[e.category || 'other'] = Math.round(((byCat[e.category || 'other'] || 0) + Number(e.amount)) * 100) / 100;
  const months = Array.from({ length: 6 }, (_, i) => addMonths(ym, i - 5));
  const trend: { month: string; revenue: number | null; spent: number }[] = months.map(k => ({ month: k, revenue: null, spent: sum(expenses.filter((e: any) => expenseInMonth(e, k))) }));
  const recent = [...expenses].filter((e: any) => e.date).sort((a: any, b: any) => String(b.date).localeCompare(String(a.date)) || String(b.created_at).localeCompare(String(a.created_at)))
    .slice(0, 6).map((e: any) => ({ id: e.id, name: e.name, amount: Number(e.amount) || 0, date: e.date, category: e.category || null, supplier: e.supplier || null, attachment: e.attachment || null }));

  let revenue: any = { connected: shopifyConfigured(c.env) };
  let profit: any = null;
  if (shopifyConfigured(c.env) && may(c, 'commerce')) {
    try {
      const [s, six]: any[] = await Promise.all([salesSummary(c.env, 'custom', `${ym}-01`, monthEnd(ym)), salesSummary(c.env, 'custom', `${months[0]}-01`, monthEnd(ym))]);
      revenue = { connected: true, revenue: s.current.netSales, orders: s.current.orders, currency: s.currency };
      const byMonth = six.views?.month?.series;
      if (Array.isArray(byMonth) && byMonth.length === months.length) byMonth.forEach((v: number, i: number) => { trend[i].revenue = v; });
      const bySku: Record<string, any> = {}, byName: Record<string, any> = {};
      for (const p of products) { if (p.sku) bySku[p.sku] = p; byName[String(p.name).toLowerCase()] = p; }
      let cogs = 0, unitsKnown = 0, unitsAll = 0;
      const lines = s.products.map((l: any) => {
        const p = (l.sku && bySku[l.sku]) || byName[String(l.title).toLowerCase()];
        const unit = p?.unit_cost != null ? Number(p.unit_cost) : null;
        unitsAll += l.units; if (unit != null) { unitsKnown += l.units; cogs += unit * l.units; }
        return { title: l.title, units: l.units, revenue: l.revenue, unitCost: unit, cogs: unit != null ? unit * l.units : null, gross: unit != null ? l.revenue - unit * l.units : null };
      });
      const r2 = (n: number) => Math.round(n * 100) / 100;
      profit = { lines, costCoverage: unitsAll ? unitsKnown / unitsAll : 1, cogs: r2(cogs), grossProfit: r2(revenue.revenue - cogs), netProfit: r2(revenue.revenue - cogs - spent) };
    } catch (e: any) { revenue = { connected: true, error: e.message }; }
  }
  return c.json({ month: ym, spent, expenseCount: monthExp.length, byCategory: byCat, trend, recent, revenue, profit });
});

// files ─────────────────────────────────────────────────────────

// ═════════════════════════ files (R2) ═════════════════════════
const MAX_UPLOAD = 95_000_000; // Cloudflare caps a request at 100 MB
async function storeFile(c: any, f: File) {
  const id = newId('file');
  const key = `${id}/${f.name.replace(/[^\w.\-]+/g, '_')}`;
  await c.env.FILES.put(key, f, { httpMetadata: { contentType: f.type || 'application/octet-stream' } });
  await c.env.DB.prepare('INSERT INTO files (id, r2_key, name, mime, size, uploaded_by) VALUES (?,?,?,?,?,?)')
    .bind(id, key, f.name, f.type || 'application/octet-stream', f.size, c.get('user').id).run();
  return id;
}

app.post('/files', async c => {
  const u = c.get('user');
  if (!SECTIONS.some(s => may(c, s.key, 'create'))) return forbid(c);
  const form = await c.req.formData();
  const f = form.get('file') as unknown as File;
  if (!f || typeof f === 'string') return c.json({ error: 'No file' }, 400);
  if (f.size > MAX_UPLOAD) return c.json({ error: 'Files must be under 95 MB. For bigger videos, paste a Drive link instead.' }, 400);
  const id = await storeFile(c, f);
  await audit(c.env, u.id, 'upload', 'file', id, `Uploaded ${f.name}`, { size: f.size }, ip(c));
  // the name in the URL lets the app tell a video from an image
  return c.json({ id, name: f.name, mime: f.type || null, url: `/api/files/${id}/${encodeURIComponent(f.name.replace(/[^\w.\-]+/g, '_'))}` });
});

const serveFile = async (c: any) => {
  const f: any = await c.env.DB.prepare('SELECT * FROM files WHERE id = ?').bind(c.req.param('id')).first();
  if (!f) return c.json({ error: 'Not found' }, 404);
  // videos need byte ranges to play and seek (Safari won't play them at all without)
  const range = parseRange(c.req.header('range'), f.size);
  const obj = await c.env.FILES.get(f.r2_key, range ? { range } : undefined);
  if (!obj) return c.json({ error: 'Not found' }, 404);
  const inline = !c.req.query('download') && (/^(image|video|audio)\//.test(f.mime) || f.mime === 'application/pdf');
  const headers: Record<string, string> = {
    'Content-Type': f.mime, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${f.name.replace(/["\r\n]/g, '')}"`,
  };
  // an uploaded SVG or HTML file must never run script on our domain
  if (f.mime !== 'application/pdf') headers['Content-Security-Policy'] = "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; sandbox";
  if (range) {
    headers['Content-Range'] = `bytes ${range.offset}-${range.offset + range.length - 1}/${f.size}`;
    headers['Content-Length'] = String(range.length);
    return new Response(obj.body, { status: 206, headers });
  }
  return new Response(obj.body, { headers });
};
function parseRange(h: string | undefined, size: number) {
  const m = h && /^bytes=(\d*)-(\d*)$/.exec(h.trim());
  if (!m || !size || (!m[1] && !m[2])) return null;
  let start: number, end: number;
  if (!m[1]) { const n = Math.min(Number(m[2]), size); start = size - n; end = size - 1; }
  else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
  if (start > end || start >= size) return null;
  return { offset: start, length: end - start + 1 };
}
app.get('/files/:id', serveFile);

app.get('/files/:id/meta', async c => {
  const f = await c.env.DB.prepare('SELECT id, name, mime, size, created_at FROM files WHERE id = ?').bind(c.req.param('id')).first();
  return f ? c.json(f) : c.json({ error: 'Not found' }, 404);
});
app.get('/files/:id/:name', serveFile);

export const onRequest: PagesFunction<Env> = ctx => app.fetch(ctx.request, ctx.env, ctx as any);
