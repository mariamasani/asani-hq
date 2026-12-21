import type { Env } from './core';
import { googleAccess, googleConfigured } from './gcal';
import {
  RECORD_TAGS, applyOverrides, autoTags, bodyOf, cleanMailboxes, cleanRules, emailsIn, header, mailboxOf, mailboxQuery, parseAddrs, tagQuery,
  type Addr, type KnownContact, type Mailbox, type TagRule, type View,
} from '../../shared/inbox';

// Gmail, read live: Google keeps the only copy of every email. Aṣani HQ asks for one page of threads at a
// time and opens a thread when you click it. It can star and unstar (your favourites, the same stars as in
// Gmail) and marks a thread read when you open it. It never sends, deletes or archives anything.
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

export class GmailError extends Error { status: number; constructor(m: string, s: number) { super(m); this.status = s; } }

export async function ensureTables(env: Env) {
  await env.DB.batch([
    // your own changes to a thread's automatic tags
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS inbox_threads (user_id TEXT NOT NULL, thread_id TEXT NOT NULL, added TEXT NOT NULL DEFAULT '[]', removed TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL, PRIMARY KEY (user_id, thread_id))`),
    // people you've emailed with, noted as their threads are listed
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS inbox_contacts (user_id TEXT NOT NULL, email TEXT NOT NULL, name TEXT, mailbox TEXT, last_at TEXT, threads TEXT NOT NULL DEFAULT '[]',
      PRIMARY KEY (user_id, email))`),
    // your tag rules and mailboxes
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS inbox_prefs (user_id TEXT PRIMARY KEY, rules TEXT NOT NULL DEFAULT '[]', mailboxes TEXT, updated_at TEXT NOT NULL)`),
  ]);
}

export async function gmailState(env: Env, userId: string) {
  if (!googleConfigured(env)) return { available: false, connected: false };
  const row = await env.DB.prepare("SELECT refresh_token IS NOT NULL AS ok, scope FROM oauth_tokens WHERE user_id = ? AND provider = 'google'").bind(userId).first<any>();
  return { available: true, connected: !!row?.ok && String(row.scope || '').includes('gmail') };
}

async function token(env: Env, userId: string) {
  const s = await gmailState(env, userId);
  if (!s.connected) throw new GmailError('Connect Gmail first.', 409);
  const t = await googleAccess(env, userId);
  if (!t) throw new GmailError('Your Google connection has expired. Connect Gmail again.', 409);
  return t;
}

async function gget(t: string, path: string, init: RequestInit = {}) {
  const res = await fetch(API + path, { ...init, headers: { Authorization: `Bearer ${t}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
  if (!res.ok) {
    const j: any = await res.json().catch(() => ({}));
    throw new GmailError(res.status === 404 ? 'That email is no longer in Gmail.' : j.error?.message || 'Gmail didn’t answer.', res.status === 404 ? 404 : 502);
  }
  return res.json() as Promise<any>;
}

// ── preferences ──────────────────────────────────────────────────────────
export async function prefs(env: Env, userId: string) {
  await ensureTables(env);
  const p = await env.DB.prepare('SELECT * FROM inbox_prefs WHERE user_id = ?').bind(userId).first<any>();
  return { rules: cleanRules(JSON.parse(p?.rules || '[]')), mailboxes: p?.mailboxes ? cleanMailboxes(JSON.parse(p.mailboxes)) : null };
}
export async function savePrefs(env: Env, userId: string, next: { rules?: TagRule[]; mailboxes?: Mailbox[] }) {
  const cur = await prefs(env, userId);
  const rules = next.rules ? cleanRules(next.rules) : cur.rules;
  const mailboxes = next.mailboxes ? cleanMailboxes(next.mailboxes) : cur.mailboxes;
  await env.DB.prepare(`INSERT INTO inbox_prefs (user_id, rules, mailboxes, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET rules = excluded.rules, mailboxes = excluded.mailboxes, updated_at = excluded.updated_at`)
    .bind(userId, JSON.stringify(rules), mailboxes ? JSON.stringify(mailboxes) : null, new Date().toISOString()).run();
  return { rules, mailboxes };
}

// your addresses: the Gmail account and its "send mail as" aliases (hello@ and the like), unless you've set them
export async function mailboxes(env: Env, userId: string, t?: string): Promise<Mailbox[]> {
  const saved = (await prefs(env, userId)).mailboxes;
  if (saved?.length) return saved;
  const j = await gget(t || await token(env, userId), '/settings/sendAs');
  const boxes = cleanMailboxes((j.sendAs || []).map((s: any) => ({
    address: s.sendAsEmail, primary: !!s.isPrimary,
    label: s.isPrimary ? 'Main' : (s.sendAsEmail.split('@')[0].replace(/^./, (c: string) => c.toUpperCase())),
  })));
  if (!boxes.some(b => b.primary) && boxes[0]) boxes[0].primary = true;
  return boxes;
}

// ── who the records already know ─────────────────────────────────────────
export async function knownContacts(env: Env): Promise<KnownContact[]> {
  const { results } = await env.DB.prepare("SELECT id, collection, data FROM records WHERE collection IN ('manufacturers', 'creators') AND archived = 0").all<any>();
  const out: KnownContact[] = [];
  for (const r of results) {
    const d = JSON.parse(r.data || '{}');
    const tag = r.collection === 'manufacturers' ? RECORD_TAGS[d.kind] || 'Supplier' : d.platform === 'press' ? 'PR' : 'Influencer';
    for (const email of emailsIn(r.collection === 'manufacturers' ? `${d.email || ''} ${d.contact || ''}` : `${d.contact || ''} ${d.email || ''}`))
      if (!out.some(k => k.email === email)) out.push({ email, name: d.name || email, tag, collection: r.collection, id: r.id });
  }
  return out;
}

// ── threads ──────────────────────────────────────────────────────────────
export type ThreadSummary = {
  id: string; subject: string; snippet: string; date: string; unread: boolean; starred: boolean; count: number;
  from: Addr[]; to: Addr[]; mailbox: string | null; tags: string[]; auto: string[]; attachments: boolean;
};

const VIEW_Q: Record<View, string> = { inbox: 'in:inbox', starred: 'is:starred', sent: 'in:sent', all: '-in:spam -in:trash' };

async function overrides(env: Env, userId: string, ids: string[]) {
  if (!ids.length) return new Map<string, { added: string[]; removed: string[] }>();
  const { results } = await env.DB.prepare(`SELECT thread_id, added, removed FROM inbox_threads WHERE user_id = ? AND thread_id IN (${ids.map(() => '?').join(',')})`)
    .bind(userId, ...ids).all<any>();
  return new Map(results.map(r => [r.thread_id, { added: JSON.parse(r.added), removed: JSON.parse(r.removed) }]));
}

function summarise(th: any, boxes: Mailbox[], known: KnownContact[], rules: TagRule[]) {
  const msgs: any[] = th.messages || [];
  const first = msgs[0] || {}, last = msgs[msgs.length - 1] || {};
  const self = boxes.map(b => b.address);
  const from: Addr[] = [], to: Addr[] = [];
  for (const m of msgs) {
    for (const a of parseAddrs(header(m, 'From'))) if (!from.some(x => x.email === a.email)) from.push(a);
    for (const a of [...parseAddrs(header(m, 'To')), ...parseAddrs(header(m, 'Cc')), ...parseAddrs(header(m, 'Delivered-To'))]) if (!to.some(x => x.email === a.email)) to.push(a);
  }
  const subject = header(first, 'Subject') || '(no subject)';
  const mailbox = mailboxOf(to, boxes);
  const labels = new Set(msgs.flatMap(m => m.labelIds || []));
  const auto = autoTags({ from, to, subject, mailbox, self }, known, rules, boxes);
  return {
    id: th.id, subject, snippet: decodeEntities(last.snippet || ''), date: new Date(+last.internalDate || Date.now()).toISOString(),
    unread: labels.has('UNREAD'), starred: labels.has('STARRED'), count: msgs.length, from, to, mailbox, tags: auto, auto,
    attachments: msgs.some(m => (m.payload?.parts || []).some((p: any) => p.filename)),
  } as ThreadSummary;
}
const decodeEntities = (s: string) => s.replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export async function listThreads(env: Env, userId: string, o: { view: View; mailbox?: string | null; tag?: string | null; q?: string | null; contact?: string | null; page?: string | null }) {
  const t = await token(env, userId);
  const [boxes, known, { rules }] = await Promise.all([mailboxes(env, userId, t), knownContacts(env), prefs(env, userId)]);
  const parts = [VIEW_Q[o.view] || VIEW_Q.inbox, mailboxQuery(o.mailbox, boxes)];
  let manual: string[] = [];
  if (o.tag) {
    const tq = tagQuery(o.tag, known, rules, boxes);
    // threads you've tagged by hand are found by id
    const { results } = await env.DB.prepare('SELECT thread_id, added FROM inbox_threads WHERE user_id = ?').bind(userId).all<any>();
    manual = results.filter(r => JSON.parse(r.added).some((a: string) => a.toLowerCase() === o.tag!.toLowerCase())).map(r => r.thread_id);
    if (!tq && !manual.length) return { threads: [], next: null, mailboxes: boxes };
    if (tq) parts.push(tq);
  }
  if (o.contact) parts.push(`{from:${o.contact} to:${o.contact} cc:${o.contact}}`);
  if (o.q) parts.push(String(o.q).slice(0, 200));
  const q = parts.filter(Boolean).join(' ');
  const ids: string[] = [];
  let next: string | null = null;
  if (!o.tag || tagQueryOk(o.tag, known, rules, boxes)) {
    const list = await gget(t, '/threads?' + new URLSearchParams({ q, maxResults: '20', ...(o.page ? { pageToken: o.page } : {}) }));
    ids.push(...(list.threads || []).map((x: any) => x.id));
    next = list.nextPageToken || null;
  }
  if (!o.page) for (const m of manual) if (!ids.includes(m)) ids.push(m);
  const meta = 'format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Delivered-To';
  const threads = (await Promise.all(ids.map(id => gget(t, `/threads/${id}?${meta}`).catch(() => null)))).filter(Boolean)
    .map(th => summarise(th, boxes, known, rules));
  const ov = await overrides(env, userId, threads.map(x => x.id));
  for (const th of threads) { const o2 = ov.get(th.id); if (o2) th.tags = applyOverrides(th.auto, o2.added, o2.removed); }
  // a tag filter shows only threads that still carry the tag after your changes
  const shown = o.tag ? threads.filter(th => th.tags.some(x => x.toLowerCase() === o.tag!.toLowerCase())) : threads;
  shown.sort((a, b) => b.date.localeCompare(a.date));
  await noteContacts(env, userId, threads, boxes);
  return { threads: shown, next, mailboxes: boxes };
}
const tagQueryOk = (tag: string, known: KnownContact[], rules: TagRule[], boxes: Mailbox[]) => !!tagQuery(tag, known, rules, boxes);

// people on the threads you've seen, for the Contacts list
async function noteContacts(env: Env, userId: string, threads: ThreadSummary[], boxes: Mailbox[]) {
  const self = new Set(boxes.map(b => b.address));
  const seen = new Map<string, { name: string | null; mailbox: string | null; last: string; threads: string[] }>();
  for (const th of threads) for (const a of [...th.from, ...th.to]) {
    if (self.has(a.email) || /no-?reply|mailer-daemon|notifications?@/i.test(a.email)) continue;
    const s = seen.get(a.email) || { name: a.name, mailbox: th.mailbox, last: th.date, threads: [] };
    if (!s.name && a.name) s.name = a.name;
    if (th.date > s.last) s.last = th.date;
    s.threads.push(th.id);
    seen.set(a.email, s);
  }
  if (!seen.size) return;
  const { results } = await env.DB.prepare(`SELECT email, threads FROM inbox_contacts WHERE user_id = ? AND email IN (${[...seen.keys()].map(() => '?').join(',')})`)
    .bind(userId, ...seen.keys()).all<any>();
  const had = new Map(results.map(r => [r.email, JSON.parse(r.threads) as string[]]));
  await env.DB.batch([...seen].map(([email, s]) => env.DB.prepare(`INSERT INTO inbox_contacts (user_id, email, name, mailbox, last_at, threads) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, email) DO UPDATE SET name = COALESCE(excluded.name, inbox_contacts.name), mailbox = COALESCE(excluded.mailbox, inbox_contacts.mailbox),
    last_at = MAX(COALESCE(inbox_contacts.last_at, ''), excluded.last_at), threads = excluded.threads`)
    .bind(userId, email, s.name, s.mailbox, s.last, JSON.stringify([...new Set([...(had.get(email) || []), ...s.threads])].slice(-200)))));
}

export async function getThread(env: Env, userId: string, id: string) {
  const t = await token(env, userId);
  const [boxes, known, { rules }] = await Promise.all([mailboxes(env, userId, t), knownContacts(env), prefs(env, userId)]);
  const th = await gget(t, `/threads/${encodeURIComponent(id)}?format=full`);
  const sum = summarise(th, boxes, known, rules);
  const ov = (await overrides(env, userId, [id])).get(id);
  if (ov) sum.tags = applyOverrides(sum.auto, ov.added, ov.removed);
  const messages = (th.messages || []).map((m: any) => {
    const b = bodyOf(m.payload);
    return {
      id: m.id, from: parseAddrs(header(m, 'From'))[0] || null, to: parseAddrs(header(m, 'To')), cc: parseAddrs(header(m, 'Cc')),
      date: new Date(+m.internalDate || Date.now()).toISOString(), html: b.html, text: b.text, attachments: b.attachments,
      unread: (m.labelIds || []).includes('UNREAD'), snippet: decodeEntities(m.snippet || ''),
    };
  });
  // opening it here reads it, as in Gmail
  if (sum.unread) await gget(t, `/threads/${encodeURIComponent(id)}/modify`, { method: 'POST', body: JSON.stringify({ removeLabelIds: ['UNREAD'] }) }).catch(() => null);
  const people = [...sum.from, ...sum.to].map(a => known.find(k => k.email === a.email)).filter(Boolean) as KnownContact[];
  return { ...sum, unread: false, messages, records: people.filter((k, i) => people.findIndex(x => x.id === k.id) === i) };
}

export async function star(env: Env, userId: string, id: string, on: boolean) {
  const t = await token(env, userId);
  await gget(t, `/threads/${encodeURIComponent(id)}/modify`, { method: 'POST', body: JSON.stringify(on ? { addLabelIds: ['STARRED'] } : { removeLabelIds: ['STARRED'] }) });
  return { ok: true, starred: on };
}

export async function setTags(env: Env, userId: string, id: string, added: string[], removed: string[]) {
  await ensureTables(env);
  const clean = (a: any) => [...new Set((Array.isArray(a) ? a : []).map((x: any) => String(x).trim().replace(/\s+/g, ' ').slice(0, 30)).filter(Boolean))].slice(0, 20);
  await env.DB.prepare(`INSERT INTO inbox_threads (user_id, thread_id, added, removed, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, thread_id) DO UPDATE SET added = excluded.added, removed = excluded.removed, updated_at = excluded.updated_at`)
    .bind(userId, id, JSON.stringify(clean(added)), JSON.stringify(clean(removed)), new Date().toISOString()).run();
}

export async function usedTags(env: Env, userId: string) {
  await ensureTables(env);
  const { results } = await env.DB.prepare('SELECT added FROM inbox_threads WHERE user_id = ?').bind(userId).all<any>();
  return [...new Set(results.flatMap(r => JSON.parse(r.added) as string[]))];
}

export async function attachment(env: Env, userId: string, msg: string, att: string) {
  const t = await token(env, userId);
  const j = await gget(t, `/messages/${encodeURIComponent(msg)}/attachments/${encodeURIComponent(att)}`);
  const bin = atob(String(j.data || '').replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}

// everyone you email with: the records' contacts first, then people seen in your inbox
export async function contacts(env: Env, userId: string) {
  await ensureTables(env);
  const [known, { rules }, boxes] = await Promise.all([knownContacts(env), prefs(env, userId), mailboxes(env, userId).catch(() => [] as Mailbox[])]);
  const { results } = await env.DB.prepare('SELECT * FROM inbox_contacts WHERE user_id = ? ORDER BY last_at DESC LIMIT 1000').bind(userId).all<any>();
  const out = new Map<string, { email: string; name: string; tags: string[]; last: string | null; threads: number; mailbox: string | null; record: { collection: string; id: string } | null }>();
  for (const r of results) {
    const tags = autoTags({ from: [{ email: r.email, name: r.name }], to: [], subject: '', mailbox: r.mailbox, self: boxes.map(b => b.address) }, known, rules, boxes);
    const k = known.find(x => x.email === r.email);
    out.set(r.email, { email: r.email, name: r.name || k?.name || r.email, tags, last: r.last_at, threads: JSON.parse(r.threads).length, mailbox: r.mailbox, record: k ? { collection: k.collection, id: k.id } : null });
  }
  for (const k of known) if (!out.has(k.email)) out.set(k.email, { email: k.email, name: k.name, tags: [k.tag], last: null, threads: 0, mailbox: null, record: { collection: k.collection, id: k.id } });
  return [...out.values()];
}
