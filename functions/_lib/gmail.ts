import { b64url, cached, getSetting, setSetting, type Env } from './core';
import { openSealed, seal } from './credentials';
import { googleAccess, googleConfigured } from './gcal';
import {
  DRAFT_HEADER, packDraft, unpackDraft, ownWords, type DraftSource,
  RECORD_TAGS, withCustomerRule, cleanColours, buildMime, forwardSubject, htmlToText, isEmail, replySubject, richToHtml, richToText, toBase64Url, textToHtml, type OutFile, applyOverrides, autoTags, bodyOf, cleanMailboxes, cleanRules, emailsIn, header, mailboxOf, mailboxQuery, inMailbox, parseAddrs, tagQuery,
  type Addr, type KnownContact, type Mailbox, type TagRule, type View,
} from '../../shared/inbox';

// Gmail, read live: Google keeps the only copy of every email. Aṣani HQ asks for one page of threads at a
// time and opens a thread when you click it. It can star and unstar (your favourites, the same stars as in
// Gmail), marks a thread read when you open it, sends what you write (new emails, replies in the same thread
// and forwards) through Gmail, so they sit in your Sent mail, and moves a thread to Gmail's Bin when you delete
// it (shown as Deleted; restorable until Gmail empties it after 30 days). It never deletes anything for good or archives.
export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

export class GmailError extends Error { status: number; constructor(m: string, s: number) { super(m); this.status = s; } }

// the tables are made once per database (not on every request: that was a round trip each time)
const ready = new WeakSet<object>();
export async function ensureTables(env: Env) {
  if (ready.has(env.DB)) return;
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
  // the tags a person's emails carried, for the Contacts list (added after the table first shipped)
  await env.DB.prepare("ALTER TABLE inbox_contacts ADD COLUMN tags TEXT NOT NULL DEFAULT '[]'").run().catch(() => null);
  // the order you've dragged the tags into in the sidebar
  await env.DB.prepare("ALTER TABLE inbox_prefs ADD COLUMN tag_order TEXT NOT NULL DEFAULT '[]'").run().catch(() => null);
  // your favourite people: their unread emails sit at the top of the Inbox as top priority
  await env.DB.prepare('ALTER TABLE inbox_contacts ADD COLUMN favourite INTEGER NOT NULL DEFAULT 0').run().catch(() => null);
  // whether the people in your starred Gmail conversations have been made favourites yet (done once)
  await env.DB.prepare('ALTER TABLE inbox_prefs ADD COLUMN fav_seeded INTEGER NOT NULL DEFAULT 0').run().catch(() => null);
  // the colour you've picked for each tag
  await env.DB.prepare("ALTER TABLE inbox_prefs ADD COLUMN tag_colours TEXT NOT NULL DEFAULT '{}'").run().catch(() => null);
  // Gmail telling us the moment mail arrives (Pub/Sub): whose mailbox, and until when Gmail keeps telling us
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS gmail_watch (user_id TEXT PRIMARY KEY, email TEXT NOT NULL DEFAULT '', topic TEXT NOT NULL,
    expiration INTEGER NOT NULL DEFAULT 0, error TEXT, updated_at TEXT NOT NULL)`).run();
  ready.add(env.DB);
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

// Gmail turns away bursts ("too many concurrent requests for user", 429) and has the odd hiccup (5xx):
// those are tried again after a short wait instead of failing (or, worse, an email quietly going missing)
export let RETRY_WAIT = 250;
export const setRetryWait = (ms: number) => { RETRY_WAIT = ms; };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function gget(t: string, path: string, init: RequestInit = {}) {
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(API + path, { ...init, headers: { Authorization: `Bearer ${t}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) } });
    const busy = res.status === 429 || res.status >= 500 || (res.status === 403 && /rate ?limit|quota/i.test(await res.clone().text().catch(() => '')));
    if (!busy || attempt >= 3) break;
    const after = Number(res.headers.get('retry-after')) * 1000;
    await sleep(Math.min(after > 0 ? after : RETRY_WAIT * 2 ** attempt + Math.random() * 100, 4000));
  }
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
  return { rules: withCustomerRule(cleanRules(JSON.parse(p?.rules || '[]'))), mailboxes: p?.mailboxes ? cleanMailboxes(JSON.parse(p.mailboxes)) : null,
    tagOrder: cleanOrder(JSON.parse(p?.tag_order || '[]')), colours: cleanColours(JSON.parse(p?.tag_colours || '{}')) };
}
const cleanOrder = (raw: any): string[] => [...new Set((Array.isArray(raw) ? raw : []).map(x => String(x).trim().slice(0, 30)).filter(Boolean))].slice(0, 200);
export async function savePrefs(env: Env, userId: string, next: { rules?: TagRule[]; mailboxes?: Mailbox[]; tagOrder?: string[]; colours?: Record<string, string> }) {
  const cur = await prefs(env, userId);
  const rules = withCustomerRule(next.rules ? cleanRules(next.rules) : cur.rules);
  const mailboxes = next.mailboxes ? cleanMailboxes(next.mailboxes) : cur.mailboxes;
  const tagOrder = next.tagOrder ? cleanOrder(next.tagOrder) : cur.tagOrder;
  const colours = next.colours ? cleanColours(next.colours) : cur.colours;
  await env.DB.prepare(`INSERT INTO inbox_prefs (user_id, rules, mailboxes, tag_order, tag_colours, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET rules = excluded.rules, mailboxes = excluded.mailboxes, tag_order = excluded.tag_order, tag_colours = excluded.tag_colours, updated_at = excluded.updated_at`)
    .bind(userId, JSON.stringify(rules), mailboxes ? JSON.stringify(mailboxes) : null, JSON.stringify(tagOrder), JSON.stringify(colours), new Date().toISOString()).run();
  return { rules, mailboxes, tagOrder, colours };
}

// tags in the order you've put them, any you haven't placed yet after
export function orderTags<T extends { tag: string }>(tags: T[], order: string[]): T[] {
  const at = (t: string) => { const i = order.findIndex(o => o.toLowerCase() === t.toLowerCase()); return i < 0 ? order.length : i; };
  return tags.map((t, i) => ({ t, i })).sort((a, b) => at(a.t.tag) - at(b.t.tag) || a.i - b.i).map(x => x.t);
}

// your addresses: the Gmail account and its "send mail as" aliases (hello@ and the like), unless you've set them
export async function mailboxes(env: Env, userId: string, t?: string): Promise<Mailbox[]> {
  const saved = (await prefs(env, userId)).mailboxes;
  if (saved?.length) return saved;
  const j = await sendAsList(env, userId, t);
  const boxes = cleanMailboxes((j.sendAs || []).map((s: any) => ({
    address: s.sendAsEmail, primary: !!s.isPrimary,
    label: s.isPrimary ? 'Main' : (s.sendAsEmail.split('@')[0].replace(/^./, (c: string) => c.toUpperCase())),
  })));
  if (!boxes.some(b => b.primary) && boxes[0]) boxes[0].primary = true;
  return boxes;
}

// Gmail's "Send mail as" list changes rarely: kept for 10 minutes (refreshed when the Inbox opens and before sending)
export async function sendAsList(env: Env, userId: string, t?: string, fresh = false): Promise<{ sendAs: any[] }> {
  return cached(env, 'gmail:sendas:' + userId, 600, async () => ({ sendAs: (await gget(t || await token(env, userId), '/settings/sendAs')).sendAs || [] }), fresh);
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
  id: string; subject: string; snippet: string; date: string; unread: boolean; starred: boolean; trashed: boolean; count: number;
  from: Addr[]; to: Addr[]; mailbox: string | null; tags: string[]; auto: string[]; attachments: boolean;
  // who the messages were written to (To and Cc, not who Gmail delivered them to)
  addressed: string[];
  // an unread email from one of your favourite people: pinned to the top of the Inbox
  priority?: boolean;
};

// Inbox: every email you've received, wherever Gmail has put it (starred, archived, under a label), not just
// what still carries Gmail's Inbox label. Conversations that are only things you sent stay in Sent.
// It asks for mail addressed or delivered to one of your addresses, never "-from:me": Gmail applies a minus to the
// whole conversation, so "-from:me" dropped every thread you had replied to (most of your favourites).
// The same goes for "-in:trash" and "-in:spam": one deleted message would drop a whole long conversation. Gmail
// already leaves Spam and the Bin out of a search unless asked (includeSpamTrash), so no minus is needed.
// Starred conversations are always part of the Inbox, so Favourites never has anything the Inbox lacks.
const receivedQ = (boxes: Mailbox[]) => `{${boxes.flatMap(b => [`deliveredto:${b.address}`, `to:${b.address}`, `cc:${b.address}`]).join(' ')} is:starred}`;
const VIEW_Q: Record<View, string> = { inbox: '', starred: 'is:starred', sent: 'in:sent', drafts: 'in:drafts', all: '', trash: 'in:trash' };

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
  const from: Addr[] = [], to: Addr[] = [], addressed = new Set<string>();
  for (const m of msgs) {
    for (const a of [...parseAddrs(header(m, 'To')), ...parseAddrs(header(m, 'Cc'))]) addressed.add(a.email);
    for (const a of parseAddrs(header(m, 'From'))) if (!from.some(x => x.email === a.email)) from.push(a);
    for (const a of [...parseAddrs(header(m, 'To')), ...parseAddrs(header(m, 'Cc')), ...parseAddrs(header(m, 'Delivered-To'))]) if (!to.some(x => x.email === a.email)) to.push(a);
  }
  const subject = header(first, 'Subject') || '(no subject)';
  const mailbox = mailboxOf(to, boxes);
  const labels = new Set(msgs.flatMap(m => m.labelIds || []));
  const auto = autoTags({ from, to, subject, mailbox, self, snippet: decodeEntities(first.snippet || '') }, known, rules, boxes);
  return {
    id: th.id, subject, snippet: decodeEntities(last.snippet || ''), date: new Date(+last.internalDate || Date.now()).toISOString(),
    unread: labels.has('UNREAD'), starred: labels.has('STARRED'), trashed: labels.has('TRASH'), count: msgs.length, from, to, mailbox, tags: auto, auto,
    attachments: msgs.some(m => (m.payload?.parts || []).some((p: any) => p.filename)), addressed: [...addressed],
  } as ThreadSummary;
}
const decodeEntities = (s: string) => s.replace(/&#39;/g, '\'').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export type Defer = (p: Promise<unknown>) => void;
export async function listThreads(env: Env, userId: string, o: { view: View; mailbox?: string | null; tag?: string | null; q?: string | null; contact?: string | null; page?: string | null }, defer: Defer = p => { p.catch(() => null); }) {
  const t = await token(env, userId);
  const [boxes, known, { rules }] = await Promise.all([mailboxes(env, userId, t), knownContacts(env), prefs(env, userId)]);
  const view: View = o.view in VIEW_Q ? o.view : 'inbox';
  // the Inbox sends Gmail no search words at all (nothing for Gmail to read differently): mail that's only things you
  // sent is sorted out here, below
  const parts = [VIEW_Q[view], view === 'drafts' ? '' : mailboxQuery(o.mailbox, boxes)];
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
  const meta = 'format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Delivered-To';
  // Main is sorted out here, not by Gmail: up to three pages of your mail are looked through to fill a page of Main
  const box = view === 'drafts' ? undefined : boxes.find(b => b.address === o.mailbox);
  const sorting = !!box?.primary && boxes.some(b => !b.primary);
  const self = boxes.map(b => b.address);
  // "from:me" in Gmail is your main address; mail you sent from an alias is left out here too
  const received = (s: ThreadSummary) => view !== 'inbox' || s.from.some(a => !self.includes(a.email));
  const threads: ThreadSummary[] = [];
  let next: string | null = null, page = o.page || null, failed = 0;
  // top priority: unread emails from your favourite people, looked for on their own so none is ever missed
  const plain = view === 'inbox' && !o.tag && !o.contact && !o.q;
  const favs = plain ? await favourites(env, userId, t, boxes).catch(() => [] as string[]) : [];
  const keep = (s: ThreadSummary) => (!sorting || inMailbox(s, box!.address, boxes)) && received(s);
  const pinned: Promise<ThreadSummary[]> = favs.length && !o.page
    ? gget(t, '/threads?' + new URLSearchParams({ q: [`is:unread {${favs.slice(0, 40).map(e => 'from:' + e).join(' ')}}`, mailboxQuery(o.mailbox, boxes)].filter(Boolean).join(' '), maxResults: '10' }))
      .then(l => pool((l.threads || []).map((x: any) => x.id as string), 5, id => gget(t, `/threads/${id}?${meta}`).catch(() => null)))
      .then(got => got.filter(Boolean).map(th => summarise(th, boxes, known, rules)).filter(keep))
      .catch(() => [])
    : Promise.resolve([]);
  for (let round = 0; round < (sorting || view === 'inbox' ? 3 : 1); round++) {
    const ids: string[] = [];
    if (!o.tag || tagQueryOk(o.tag, known, rules, boxes)) {
      const list = await gget(t, '/threads?' + new URLSearchParams({ q, maxResults: sorting ? '25' : '20', ...(view === 'trash' ? { includeSpamTrash: 'true' } : {}), ...(page ? { pageToken: page } : {}) }));
      ids.push(...(list.threads || []).map((x: any) => x.id));
      next = list.nextPageToken || null;
    }
    if (!o.page && round === 0) for (const m of manual) if (!ids.includes(m)) ids.push(m);
    // a few at a time, which Gmail accepts, rather than all twenty at once
    const got = await pool(ids, 5, id => gget(t, `/threads/${id}?${meta}`).catch(e => (e instanceof GmailError && e.status === 404 ? 'gone' : null)));
    // emails Gmail still wouldn't give are counted, so the page can say so and offer to try again
    failed += got.filter(x => x === null).length;
    for (const th of got) if (th && th !== 'gone') { const s = summarise(th, boxes, known, rules); if (keep(s)) threads.push(s); }
    if (!next || threads.length >= 20) break;
    page = next;
  }
  for (const s of await pinned) if (!threads.some(x => x.id === s.id)) threads.push(s);
  const favSet = new Set(favs);
  for (const s of threads) if (s.unread && s.from.some(a => favSet.has(a.email))) s.priority = true;
  const ov = await overrides(env, userId, threads.map(x => x.id));
  for (const th of threads) { const o2 = ov.get(th.id); if (o2) th.tags = applyOverrides(th.auto, o2.added, o2.removed); }
  // a tag filter shows only threads that still carry the tag after your changes
  const shown = o.tag ? threads.filter(th => th.tags.some(x => x.toLowerCase() === o.tag!.toLowerCase())) : threads;
  shown.sort((a, b) => Number(!!b.priority) - Number(!!a.priority) || b.date.localeCompare(a.date));
  // noting who you email with doesn't hold up the list
  defer(noteContacts(env, userId, threads, boxes));
  return { threads: shown, next, mailboxes: boxes, failed };
}

// ── Priority inbox (Home) ────────────────────────────────────────────────
// Unread emails that matter most, from Gmail itself: from your favourite people first (top priority), then ones
// you've starred, then ones Gmail marks Important. Only mail you received; never anything you sent.
export type PriorityLevel = 'top' | 'starred' | 'important';
export type PriorityMail = { id: string; from: Addr; subject: string; snippet: string; date: string; priority: PriorityLevel; mailbox: string | null };
const RANK: Record<PriorityLevel, number> = { top: 0, starred: 1, important: 2 };
export async function priorityMail(env: Env, userId: string, limit = 6): Promise<{ items: PriorityMail[]; more: boolean }> {
  const t = await token(env, userId);
  const boxes = await mailboxes(env, userId, t);
  const [known, p] = await Promise.all([knownContacts(env), prefs(env, userId)]);
  const favs = await favourites(env, userId, t, boxes).catch(() => [] as string[]);
  const self = boxes.map(b => b.address);
  const q = `is:unread {is:important is:starred ${favs.slice(0, 40).map(e => 'from:' + e).join(' ')}} ${receivedQ(boxes)}`;
  const list = await gget(t, '/threads?' + new URLSearchParams({ q, maxResults: '15' }));
  const meta = 'format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Delivered-To';
  const got = await pool((list.threads || []).map((x: any) => x.id as string), 5, id => gget(t, `/threads/${id}?${meta}`).catch(() => null));
  const favSet = new Set(favs);
  const items: PriorityMail[] = [];
  for (const th of got) {
    if (!th) continue;
    const unread = (th.messages || []).filter((m: any) => (m.labelIds || []).includes('UNREAD'));
    const last = unread[unread.length - 1];
    const from = last && parseAddrs(header(last, 'From'))[0];
    if (!from || self.includes(from.email)) continue;
    const labels = new Set((th.messages || []).flatMap((m: any) => m.labelIds || []));
    const priority: PriorityLevel | null = unread.some((m: any) => parseAddrs(header(m, 'From')).some(a => favSet.has(a.email))) ? 'top'
      : labels.has('STARRED') ? 'starred' : labels.has('IMPORTANT') ? 'important' : null;
    if (!priority) continue;
    const s = summarise(th, boxes, known, p.rules);
    items.push({ id: th.id, from, subject: s.subject, snippet: decodeEntities(last.snippet || ''), date: new Date(+last.internalDate || Date.now()).toISOString(), priority, mailbox: s.mailbox });
  }
  items.sort((a, b) => RANK[a.priority] - RANK[b.priority] || b.date.localeCompare(a.date));
  return { items: items.slice(0, limit), more: items.length > limit || !!list.nextPageToken };
}

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

// New mail for the bell: unread emails from the last three days that came to you (not promotions or social
// updates). Read one in Gmail or here and it goes.
export async function newMail(env: Env, userId: string, fresh = false) {
  const t = await token(env, userId);
  // looked up again only when something in the mailbox has changed (Gmail's change counter is one small request)
  const { historyId } = await gget(t, '/profile');
  const load = async () => {
    const boxes = await mailboxes(env, userId, t);
    const list = await gget(t, '/threads?' + new URLSearchParams({ q: `is:unread newer_than:3d ${receivedQ(boxes).replace(' is:starred}', '}')}`, maxResults: '15' }));
    const meta = 'format=metadata&metadataHeaders=From&metadataHeaders=Subject';
    const got = await pool((list.threads || []).map((x: any) => x.id as string), 5, id => gget(t, `/threads/${id}?${meta}`).catch(() => null));
    const self = boxes.map(b => b.address);
    const items = got.filter(Boolean).map((th: any) => {
      const msgs: any[] = th.messages || [];
      // promotions, social updates and forums don't alert (checked per message: a minus in the search would hide whole threads)
      const quiet = ['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_FORUMS'];
      const last = [...msgs].reverse().find(m => (m.labelIds || []).includes('UNREAD') && !(m.labelIds || []).some((l: string) => quiet.includes(l)) && !parseAddrs(header(m, 'From')).some(a => self.includes(a.email)));
      if (!last) return null;   // only your own messages are unread: nothing new from anyone
      const from = parseAddrs(header(last, 'From'))[0];
      const subject = header(msgs[0] || {}, 'Subject') || '(no subject)';
      // the first couple of lines, as Gmail's own preview (plain text, already without the quoted earlier emails' markup)
      const preview = decodeEntities(String(last.snippet || '')).replace(/\s+/g, ' ').trim().slice(0, 180);
      return { id: th.id as string, from: from ? from.name || from.email : 'Someone', subject, preview, at: new Date(+last.internalDate || Date.now()).toISOString(), msg: String(last.id || '') };
    }).filter(Boolean).slice(0, 10) as { id: string; from: string; subject: string; preview: string; at: string; msg: string }[];
    return { historyId: String(historyId), items };
  };
  const key = 'gmail:newmail:' + userId;
  let r = await cached(env, key, 600, load, fresh);
  if (r.historyId !== String(historyId)) r = await cached(env, key, 600, load, true);
  return r.items;
}

// Gmail's change counter: it moves whenever anything in the mailbox does (new mail, read, starred, deleted).
// The Inbox asks for it every minute or so (one tiny request) and reloads only when it has moved.
export async function changes(env: Env, userId: string) {
  const p = await gget(await token(env, userId), '/profile');
  return { historyId: String(p.historyId || ''), checkedAt: new Date().toISOString() };
}
const tagQueryOk = (tag: string, known: KnownContact[], rules: TagRule[], boxes: Mailbox[]) => !!tagQuery(tag, known, rules, boxes);

// people on the threads you've seen, for the Contacts list
async function noteContacts(env: Env, userId: string, threads: ThreadSummary[], boxes: Mailbox[]) {
  const self = new Set(boxes.map(b => b.address));
  const seen = new Map<string, { name: string | null; mailbox: string | null; last: string; threads: string[]; tags: Set<string> }>();
  for (const th of threads) for (const a of [...th.from, ...th.to]) {
    if (self.has(a.email) || /no-?reply|mailer-daemon|notifications?@/i.test(a.email)) continue;
    const s = seen.get(a.email) || { name: a.name, mailbox: th.mailbox, last: th.date, threads: [], tags: new Set<string>() };
    // a thread's automatic tags describe the person who wrote it (tags you add by hand, like Urgent, are about the email)
    if (th.from.some(f => f.email === a.email)) for (const x of th.auto) s.tags.add(x);
    if (!s.name && a.name) s.name = a.name;
    if (th.date > s.last) s.last = th.date;
    s.threads.push(th.id);
    seen.set(a.email, s);
  }
  if (!seen.size) return;
  const { results } = await env.DB.prepare(`SELECT email, threads, tags FROM inbox_contacts WHERE user_id = ? AND email IN (${[...seen.keys()].map(() => '?').join(',')})`)
    .bind(userId, ...seen.keys()).all<any>();
  const had = new Map(results.map(r => [r.email, { threads: JSON.parse(r.threads) as string[], tags: JSON.parse(r.tags || '[]') as string[] }]));
  await env.DB.batch([...seen].map(([email, s]) => env.DB.prepare(`INSERT INTO inbox_contacts (user_id, email, name, mailbox, last_at, threads, tags) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, email) DO UPDATE SET name = COALESCE(excluded.name, inbox_contacts.name), mailbox = COALESCE(excluded.mailbox, inbox_contacts.mailbox),
    last_at = MAX(COALESCE(inbox_contacts.last_at, ''), excluded.last_at), threads = excluded.threads, tags = excluded.tags`)
    .bind(userId, email, s.name, s.mailbox, s.last, JSON.stringify([...new Set([...(had.get(email)?.threads || []), ...s.threads])].slice(-200)),
      JSON.stringify([...new Set([...(had.get(email)?.tags || []), ...s.tags])].slice(0, 10)))));
}

export async function getThread(env: Env, userId: string, id: string) {
  const t = await token(env, userId);
  // the email and what's needed to tag it, all at once
  const [th, boxes, known, { rules }, ovs] = await Promise.all([gget(t, `/threads/${encodeURIComponent(id)}?format=full`), mailboxes(env, userId, t), knownContacts(env), prefs(env, userId), overrides(env, userId, [id])]);
  const sum = summarise(th, boxes, known, rules);
  const ov = ovs.get(id);
  if (ov) sum.tags = applyOverrides(sum.auto, ov.added, ov.removed);
  const messages = (th.messages || []).map((m: any) => {
    const b = bodyOf(m.payload);
    return {
      id: m.id, from: parseAddrs(header(m, 'From'))[0] || null, to: parseAddrs(header(m, 'To')), cc: parseAddrs(header(m, 'Cc')),
      date: new Date(+m.internalDate || Date.now()).toISOString(), html: b.html, text: b.text, attachments: b.attachments,
      unread: (m.labelIds || []).includes('UNREAD'), draft: (m.labelIds || []).includes('DRAFT'), snippet: decodeEntities(m.snippet || ''),
    };
  });
  const people = [...sum.from, ...sum.to].map(a => known.find(k => k.email === a.email)).filter(Boolean) as KnownContact[];
  return { ...sum, messages, records: people.filter((k, i) => people.findIndex(x => x.id === k.id) === i) };
}

// opening an email reads it, as in Gmail (asked for separately, so loading one ahead of a click doesn't mark it read)
export async function markRead(env: Env, userId: string, id: string) {
  const t = await token(env, userId);
  await gget(t, `/threads/${encodeURIComponent(id)}/modify`, { method: 'POST', body: JSON.stringify({ removeLabelIds: ['UNREAD'] }) });
  return { ok: true };
}

// Deleting moves the thread to Gmail's Bin, where Gmail keeps it for 30 days; restoring brings it back
export async function trash(env: Env, userId: string, id: string, restore = false) {
  const t = await token(env, userId);
  await gget(t, `/threads/${encodeURIComponent(id)}/${restore ? 'untrash' : 'trash'}`, { method: 'POST' });
  return { ok: true, deleted: !restore };
}

// Starring an email makes the people who wrote it your favourites (and stars it in Gmail too); un-starring stops it
export async function star(env: Env, userId: string, id: string, on: boolean) {
  const t = await token(env, userId);
  await gget(t, `/threads/${encodeURIComponent(id)}/modify`, { method: 'POST', body: JSON.stringify(on ? { addLabelIds: ['STARRED'] } : { removeLabelIds: ['STARRED'] }) });
  const [boxes, th] = await Promise.all([mailboxes(env, userId, t), gget(t, `/threads/${encodeURIComponent(id)}?format=metadata&metadataHeaders=From`)]);
  const people = senders([th], boxes);
  await setFavourite(env, userId, people, on);
  return { ok: true, starred: on, favourites: people.map(p => p.email) };
}

// ── favourite people ─────────────────────────────────────────────────────
// who wrote the messages in these conversations, leaving out you
function senders(threads: any[], boxes: Mailbox[]) {
  const self = boxes.map(b => b.address), out: Addr[] = [];
  for (const th of threads) for (const m of th?.messages || []) for (const a of parseAddrs(header(m, 'From')))
    if (!self.includes(a.email) && !out.some(x => x.email === a.email)) out.push(a);
  return out;
}
export async function setFavourite(env: Env, userId: string, people: Addr[], on: boolean) {
  await ensureTables(env);
  if (!people.length) return;
  await env.DB.batch(people.map(p => env.DB.prepare(`INSERT INTO inbox_contacts (user_id, email, name, favourite) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id, email) DO UPDATE SET favourite = excluded.favourite, name = COALESCE(inbox_contacts.name, excluded.name)`)
    .bind(userId, p.email.toLowerCase(), p.name || null, on ? 1 : 0)));
}
// your favourite people's addresses. The first time, everyone in your starred Gmail conversations becomes one.
export async function favourites(env: Env, userId: string, t?: string, boxes?: Mailbox[]): Promise<string[]> {
  await ensureTables(env);
  const p = await env.DB.prepare('SELECT fav_seeded FROM inbox_prefs WHERE user_id = ?').bind(userId).first<any>();
  if (!p?.fav_seeded) {
    t = t || await token(env, userId);
    boxes = boxes || await mailboxes(env, userId, t);
    const list = await gget(t, '/threads?' + new URLSearchParams({ q: 'is:starred', maxResults: '50' }));
    const got = await pool((list.threads || []).map((x: any) => x.id as string), 5, id => gget(t!, `/threads/${id}?format=metadata&metadataHeaders=From`).catch(() => null));
    await setFavourite(env, userId, senders(got.filter(Boolean), boxes), true);
    await env.DB.prepare(`INSERT INTO inbox_prefs (user_id, fav_seeded, updated_at) VALUES (?, 1, ?) ON CONFLICT(user_id) DO UPDATE SET fav_seeded = 1`)
      .bind(userId, new Date().toISOString()).run();
  }
  const { results } = await env.DB.prepare('SELECT email FROM inbox_contacts WHERE user_id = ? AND favourite = 1').bind(userId).all<any>();
  return results.map(r => String(r.email));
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
  const out = new Map<string, { email: string; name: string; tags: string[]; last: string | null; threads: number; mailbox: string | null; record: { collection: string; id: string } | null; favourite: boolean }>();
  for (const r of results) {
    const own = autoTags({ from: [{ email: r.email, name: r.name }], to: [], subject: '', mailbox: r.mailbox, self: boxes.map(b => b.address) }, known, rules, boxes);
    const tags = [...new Set([...own, ...JSON.parse(r.tags || '[]')])];
    const k = known.find(x => x.email === r.email);
    out.set(r.email, { email: r.email, name: r.name || k?.name || r.email, tags, last: r.last_at, threads: JSON.parse(r.threads).length, mailbox: r.mailbox, record: k ? { collection: k.collection, id: k.id } : null, favourite: !!r.favourite });
  }
  for (const k of known) if (!out.has(k.email)) out.set(k.email, { email: k.email, name: k.name, tags: [k.tag], last: null, threads: 0, mailbox: null, record: { collection: k.collection, id: k.id }, favourite: false });
  return [...out.values()];
}

// ── sending ──────────────────────────────────────────────────────────────
// the addresses Gmail lets you send from ("Send mail as"), with their names and whether they have a signature
export async function sendAddresses(env: Env, userId: string, t?: string, fresh = false) {
  const j = await sendAsList(env, userId, t, fresh);
  return (j.sendAs || []).map((s: any) => ({ address: String(s.sendAsEmail).toLowerCase(), name: s.displayName || null, primary: !!s.isPrimary,
    signature: s.signature || null, verified: s.isPrimary || !s.verificationStatus || s.verificationStatus === 'accepted' }))
    .filter((s: any) => s.verified) as { address: string; name: string | null; primary: boolean; signature: string | null }[];
}

export type SendInput = { from?: string; to?: any; cc?: any; bcc?: any; subject?: string; body?: string; replyTo?: string | null; forward?: string | null;
  signature?: boolean; files?: string[] };
const MAX_BYTES = 24 * 1024 * 1024;   // Gmail's limit is 25 MB for the whole email
const list = (v: any) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[,;\n]+/)).map((x: any) => String(x).trim().toLowerCase()).filter(Boolean))];

// the email as Gmail will hold it, for sending or as a draft. A draft can be half-written: nobody to send to yet,
// addresses still being typed (kept in the draft's own copy, left out of its headers), no subject.
async function prepare(env: Env, user: { id: string; name: string }, input: SendInput, t: string, draft: DraftSource | null = null) {
  const all = { to: list(input.to), cc: list(input.cc), bcc: list(input.bcc) };
  const bad = [...all.to, ...all.cc, ...all.bcc].filter(a => !isEmail(a));
  if (bad.length && !draft) throw new GmailError(`Check ${bad.length === 1 ? 'this address' : 'these addresses'}: ${bad.join(', ')}`, 400);
  const to = all.to.filter(isEmail), cc = all.cc.filter(isEmail), bcc = all.bcc.filter(isEmail);
  if (!to.length && !cc.length && !bcc.length && !draft) throw new GmailError('Add who it’s to.', 400);
  if (to.length + cc.length + bcc.length > 100) throw new GmailError('That’s more than 100 people. Use Klaviyo for newsletters.', 400);
  const senders = await sendAddresses(env, user.id, t, true);
  const from = senders.find(s => s.address === String(input.from || '').toLowerCase()) || senders.find(s => s.primary) || senders[0];
  if (!from || (input.from && from.address !== String(input.from).toLowerCase()))
    throw new GmailError('Gmail can only send from the addresses in its “Send mail as” settings.', 400);
  const written = String(input.body || '').slice(0, 100_000);
  let html = `<div>${richToHtml(written)}</div>`, text = richToText(written);
  if (input.signature !== false && from.signature) { html += `<br><div class="gmail_signature">${from.signature}</div>`; text += '\n\n-- \n' + htmlToText(from.signature); }

  // replying or forwarding: read the original from Gmail (never trust the page for its headers)
  let threadId: string | undefined, inReplyTo: string | null = null, references: string | null = null, subject = String(input.subject || '').trim();
  const files: OutFile[] = [];
  const original = input.replyTo || input.forward;
  if (original) {
    const m = await gget(t, `/messages/${encodeURIComponent(original)}?format=full`);
    const b = bodyOf(m.payload);
    const when = new Date(+m.internalDate || Date.now()).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/London' });
    const who = header(m, 'From');
    const origHtml = b.html || textToHtml(b.text || '');
    const origText = b.text || htmlToText(b.html || '');
    const esc = (s: string) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));
    if (input.replyTo) {
      threadId = m.threadId;
      inReplyTo = header(m, 'Message-ID') || null; references = header(m, 'References') || null;
      subject = subject || replySubject(header(m, 'Subject'));
      html += `<br><div class="gmail_quote"><div>On ${esc(when)}, ${esc(who)} wrote:</div><blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${origHtml}</blockquote></div>`;
      text += `\n\nOn ${when}, ${who} wrote:\n` + origText.split('\n').map(l => '> ' + l).join('\n');
    } else {
      subject = subject || forwardSubject(header(m, 'Subject'));
      const head = [['From', who], ['Date', when], ['Subject', header(m, 'Subject')], ['To', header(m, 'To')], ...(header(m, 'Cc') ? [['Cc', header(m, 'Cc')]] : [])];
      html += `<br><div class="gmail_quote">---------- Forwarded message ---------<br>${head.map(([k, v]) => `${k}: ${esc(v)}`).join('<br>')}<br><br>${origHtml}</div>`;
      text += `\n\n---------- Forwarded message ---------\n${head.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\n${origText}`;
      // a forward carries the original attachments
      for (const a of b.attachments) {
        const j = await gget(t, `/messages/${encodeURIComponent(original)}/attachments/${encodeURIComponent(a.id)}`);
        const bin = atob(String(j.data || '').replace(/-/g, '+').replace(/_/g, '/'));
        files.push({ name: a.name, mime: a.mime, bytes: Uint8Array.from(bin, c => c.charCodeAt(0)) });
      }
    }
  }
  if (!subject && !draft) subject = '(no subject)';
  // files you attached: only your own uploads
  for (const id of (input.files || []).slice(0, 20)) {
    const f = await env.DB.prepare('SELECT * FROM files WHERE id = ? AND uploaded_by = ?').bind(String(id), user.id).first<any>();
    const obj = f && await env.FILES.get(f.r2_key);
    if (!f || !obj) throw new GmailError('One of the attachments has gone. Attach it again.', 400);
    files.push({ name: f.name, mime: f.mime || 'application/octet-stream', bytes: new Uint8Array(await obj.arrayBuffer()) });
  }
  if (files.reduce((n, f) => n + f.bytes.length, 0) > MAX_BYTES) throw new GmailError('Attachments add up to more than 24 MB, Gmail’s limit. Share bigger files with a Drive link.', 400);

  const raw = buildMime({ from: from.address, fromName: from.name || user.name || null, to, cc, bcc, subject, html, text, inReplyTo, references, attachments: files,
    ...(draft ? { headers: { [DRAFT_HEADER]: packDraft({ ...draft, from: from.address }) } } : {}) });
  return { message: { raw: toBase64Url(raw), ...(threadId ? { threadId } : {}) }, threadId, to, cc, bcc, subject, from: from.address };
}

export async function send(env: Env, user: { id: string; name: string }, input: SendInput & { draftId?: string | null }) {
  const t = await token(env, user.id);
  const p = await prepare(env, user, input, t);
  let sent: any = null;
  // written as a draft: the draft becomes the sent email, as in Gmail (and leaves Drafts)
  if (input.draftId) {
    const id = encodeURIComponent(String(input.draftId));
    try {
      await gget(t, `/drafts/${id}`, { method: 'PUT', body: JSON.stringify({ id: String(input.draftId), message: p.message }) });
      sent = await gget(t, '/drafts/send', { method: 'POST', body: JSON.stringify({ id: String(input.draftId) }) });
    } catch (e) { if (!(e instanceof GmailError && e.status === 404)) throw e; }   // the draft went elsewhere (sent or deleted in Gmail): send it as new
  }
  sent ||= await gget(t, '/messages/send', { method: 'POST', body: JSON.stringify(p.message) });
  return { id: sent.id as string, threadId: (sent.threadId || p.threadId) as string, to: p.to, cc: p.cc, bcc: p.bcc, subject: p.subject || '(no subject)', from: p.from };
}

// ── drafts, kept in Gmail's Drafts (so they're in Gmail on every device too) ─────────────────────────────
export type DraftInput = SendInput & { draftId?: string | null; mode?: DraftSource['mode']; files?: string[]; fileInfo?: { id: string; name: string; size: number }[] };
export async function saveDraft(env: Env, user: { id: string; name: string }, input: DraftInput) {
  const t = await token(env, user.id);
  const src: DraftSource = { v: 1, mode: (['new', 'reply', 'all', 'forward'] as const).includes(input.mode as any) ? input.mode! : input.forward ? 'forward' : input.replyTo ? 'reply' : 'new',
    from: String(input.from || ''), to: list(input.to), cc: list(input.cc), bcc: list(input.bcc), subject: String(input.subject || '').slice(0, 500), body: String(input.body || '').slice(0, 100_000),
    files: (input.fileInfo || []).filter(f => (input.files || []).includes(f.id)).slice(0, 20).map(f => ({ id: String(f.id), name: String(f.name).slice(0, 200), size: +f.size || 0 })),
    replyTo: input.replyTo || null, forward: input.forward || null };
  const p = await prepare(env, user, input, t, src);
  let d: any = null;
  if (input.draftId) {
    try { d = await gget(t, `/drafts/${encodeURIComponent(String(input.draftId))}`, { method: 'PUT', body: JSON.stringify({ id: String(input.draftId), message: p.message }) }); }
    catch (e) { if (!(e instanceof GmailError && e.status === 404)) throw e; }     // sent or deleted in Gmail meanwhile: a new draft
  }
  const created = !d;
  d ||= await gget(t, '/drafts', { method: 'POST', body: JSON.stringify({ message: p.message }) });
  return { draftId: d.id as string, messageId: d.message?.id as string, threadId: (d.message?.threadId || p.threadId || null) as string | null, created, subject: p.subject };
}

// a draft, ready to carry on writing: from the copy kept inside it, or (written in Gmail) from the email itself
export async function getDraft(env: Env, userId: string, draftId: string) {
  const t = await token(env, userId);
  const d = await gget(t, `/drafts/${encodeURIComponent(draftId)}?format=full`);
  const m = d.message || {};
  const src = unpackDraft(header(m, DRAFT_HEADER));
  if (src) return { draftId: d.id as string, messageId: m.id as string, threadId: (m.threadId || null) as string | null, ...src, gmailFiles: [] as { id: string; name: string; mime: string }[] };
  const b = bodyOf(m.payload);
  // a reply written in Gmail: find the email it answers in the conversation
  let replyTo: string | null = null;
  const irt = header(m, 'In-Reply-To');
  if (irt && m.threadId) {
    const th = await gget(t, `/threads/${encodeURIComponent(m.threadId)}?format=metadata&metadataHeaders=Message-ID`).catch(() => null);
    replyTo = (th?.messages || []).find((x: any) => x.id !== m.id && header(x, 'Message-ID') === irt)?.id || null;
  }
  const addrs = (h: string) => parseAddrs(header(m, h)).map(a => a.email);
  return { draftId: d.id as string, messageId: m.id as string, threadId: (m.threadId || null) as string | null, v: 1 as const, mode: (replyTo ? 'reply' : 'new') as DraftSource['mode'],
    from: parseAddrs(header(m, 'From'))[0]?.email || '', to: addrs('To'), cc: addrs('Cc'), bcc: addrs('Bcc'), subject: header(m, 'Subject'),
    body: ownWords(b.text || htmlToText(b.html || '')), replyTo, forward: null, files: [] as DraftSource['files'], gmailFiles: b.attachments.map(a => ({ id: a.id, name: a.name, mime: a.mime })) };
}
export async function draftAttachment(env: Env, userId: string, messageId: string, attId: string) {
  const t = await token(env, userId);
  const j = await gget(t, `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attId)}`);
  const bin = atob(String(j.data || '').replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, c => c.charCodeAt(0));
}
// the newest draft in a conversation (opening it from Drafts, or a reply you started)
export async function draftInThread(env: Env, userId: string, threadId: string) {
  const t = await token(env, userId);
  for (let page: string | null = null, n = 0; n < 5; n++) {
    const l: any = await gget(t, '/drafts?' + new URLSearchParams({ maxResults: '100', ...(page ? { pageToken: page } : {}) }));
    const hit = (l.drafts || []).filter((x: any) => x.message?.threadId === threadId).at(-1);
    if (hit) return hit.id as string;
    if (!(page = l.nextPageToken || null)) break;
  }
  return null;
}
// discarding a draft moves it to Deleted, where it stays for 30 days, like any email deleted here
export async function discardDraft(env: Env, userId: string, draftId: string) {
  const t = await token(env, userId);
  const d = await gget(t, `/drafts/${encodeURIComponent(draftId)}?format=metadata&metadataHeaders=Subject`);
  await gget(t, `/messages/${encodeURIComponent(d.message.id)}/trash`, { method: 'POST' });
  return { ok: true, subject: header(d.message, 'Subject') };
}

// ── instant alerts: Gmail posts to a Google Cloud Pub/Sub topic when mail arrives, Pub/Sub posts to us ──────
// The address Pub/Sub posts to carries a random token only this app knows, so nobody else can set off alerts.
export async function pushToken(env: Env) {
  const sealed = await getSetting<{ iv: string; data: string } | null>(env, 'gmail_push_token', null);
  if (sealed) return openSealed<string>(env, sealed);
  const made = b64url(crypto.getRandomValues(new Uint8Array(24)));
  await setSetting(env, 'gmail_push_token', await seal(env, made));
  return openSealed<string>(env, (await getSetting<any>(env, 'gmail_push_token', null))!);
}
export const validTopic = (t: string) => /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/topics\/[A-Za-z][\w.~+%-]{2,254}$/.test(t);
export async function watchState(env: Env, userId: string) {
  await ensureTables(env);
  return env.DB.prepare('SELECT email, topic, expiration, error, updated_at FROM gmail_watch WHERE user_id = ?').bind(userId).first<{ email: string; topic: string; expiration: number; error: string | null; updated_at: string }>();
}
// Gmail's watch lasts 7 days: it's renewed whenever it has under two days left (on any alert, or opening the Inbox)
export async function watch(env: Env, userId: string, force = false) {
  const topic = env.GMAIL_PUSH_TOPIC;
  if (!topic) return null;
  const row = await watchState(env, userId);
  if (!force && row && row.topic === topic && !row.error && row.expiration > Date.now() + 2 * 86400000) return row;
  const save = (email: string, expiration: number, error: string | null) => env.DB.prepare(`INSERT INTO gmail_watch (user_id, email, topic, expiration, error, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET email = excluded.email, topic = excluded.topic, expiration = excluded.expiration, error = excluded.error, updated_at = excluded.updated_at`)
    .bind(userId, email, topic, expiration, error, new Date().toISOString()).run();
  try {
    const t = await token(env, userId);
    const [prof, w] = await Promise.all([gget(t, '/profile'), gget(t, '/watch', { method: 'POST', body: JSON.stringify({ topicName: topic, labelIds: ['INBOX'], labelFilterBehavior: 'INCLUDE' }) })]);
    await save(String(prof.emailAddress || '').toLowerCase(), Number(w.expiration) || Date.now() + 7 * 86400000, null);
  } catch (e: any) {
    // Google's most common answer when the topic's permission step was missed
    const msg = /not authorized|permission|forbidden/i.test(e?.message || '') ? 'Gmail isn’t allowed to post to that topic yet: give gmail-api-push@system.gserviceaccount.com the Pub/Sub Publisher role on it.'
      : e?.status === 404 || /not found|invalid topic|no longer in gmail/i.test(e?.message || '') ? 'Google can’t find that topic. Check the topic name, and that it’s in the same Google Cloud project as your sign-in.' : String(e?.message || e).slice(0, 300);
    await save(row?.email || '', 0, msg);
    throw new GmailError(msg, e?.status || 400);
  }
  return watchState(env, userId);
}
export async function watchersFor(env: Env, email: string) {
  await ensureTables(env);
  return (await env.DB.prepare('SELECT user_id FROM gmail_watch WHERE email = ?').bind(email.toLowerCase()).all<any>()).results.map(r => String(r.user_id));
}
