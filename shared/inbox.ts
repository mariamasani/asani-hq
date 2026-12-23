// The Inbox: each person's own Gmail, read live from Google (Google stays the only copy of an email).
// Aṣani HQ adds three things on top, kept in its own small tables: tags (worked out automatically
// from the records you already keep, plus your own rules), tags you add or remove by hand, and the
// list of people you email with.

export type Addr = { name: string | null; email: string };
export type Mailbox = { address: string; label: string; primary: boolean };
// a tag rule: emails from (or to) these addresses or domains, or with these words in the subject
export type TagRule = { tag: string; colour?: string; addresses: string[]; domains: string[]; keywords: string[] };
// someone the records already know: a supplier, an influencer or a press contact
export type KnownContact = { email: string; name: string; tag: string; collection: string; id: string };

// soft, girly pastels; the first is Aṣani's own petal pink
export const BRAND_PINK = '#F3C6D0';
export const TAG_COLOURS = [BRAND_PINK, '#E9A8C4', '#D7BDF0', '#FBC9B4', '#F6B3D2', '#C8B6F2', '#FADADD', '#EFB7C8', '#F9D5E5', '#E6C3F0'];
// the tags you'll see most each have their own colour, so none of them share one
const PRESET_COLOURS: Record<string, string> = {
  customer: BRAND_PINK, manufacturer: '#D7BDF0', supplier: '#FBC9B4', packaging: '#F6B3D2', pr: '#E9A8C4',
  influencer: '#C8B6F2', agency: '#F9D5E5', designer: '#EFB7C8',
};
// tags that come from records, with the record kind they come from
export const RECORD_TAGS: Record<string, string> = {
  manufacturer: 'Manufacturer', 'packaging supplier': 'Packaging', 'raw material supplier': 'Supplier', other: 'Supplier',
};
export const CUSTOMER_TAG = 'Customer';
// an email is from a customer only when it uses words like these (in the subject or the opening lines), and it isn't
// from a supplier or creator you already know. Edit the list under Tags & mailboxes; clear it to stop tagging customers.
export const CUSTOMER_WORDS = ['order', 'delivery', 'delivered', 'parcel', 'tracking', 'shipping', 'refund', 'return', 'exchange', 'damaged',
  'wrong item', 'missing item', 'cancel my', 'discount code', 'my purchase', 'checkout', 'out of stock', 'restock', 'back in stock'];
export const VIEWS = ['inbox', 'starred', 'sent', 'drafts', 'all', 'trash'] as const;
export type View = typeof VIEWS[number];
export const VIEW_LABEL: Record<View, string> = { inbox: 'Inbox', starred: 'Favourites', sent: 'Sent', drafts: 'Drafts', all: 'All mail', trash: 'Deleted' };

// public mail services: sharing one of these isn't a reason to tag someone as a supplier's colleague
const FREEMAIL = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'yahoo.com', 'yahoo.co.uk',
  'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'btinternet.com', 'sky.com', 'gmx.com']);

const EMAIL_RE = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
export const emailsIn = (text: string | null | undefined) => [...new Set((String(text || '').match(EMAIL_RE) || []).map(e => e.toLowerCase()))];
export const domainOf = (email: string) => email.slice(email.lastIndexOf('@') + 1).toLowerCase();

// "Ana Lima" <ana@lumi.com>, bob@x.com → [{name, email}]
export function parseAddrs(header: string | null | undefined): Addr[] {
  const out: Addr[] = [];
  if (!header) return out;
  // split on commas that aren't inside quotes
  const parts: string[] = []; let cur = '', q = false;
  for (const ch of header) { if (ch === '"') q = !q; if (ch === ',' && !q) { parts.push(cur); cur = ''; } else cur += ch; }
  parts.push(cur);
  for (const p of parts) {
    const m = p.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
    const email = (m ? m[2] : p).trim().toLowerCase();
    if (!email.includes('@')) continue;
    out.push({ name: m && m[1].trim() ? m[1].trim() : null, email });
  }
  return out;
}

// ── tag rules, cleaned ───────────────────────────────────────────────────
const list = (v: any, fn: (s: string) => string | null) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\n,]+/))
  .map(s => fn(String(s).trim())).filter((s): s is string => !!s))].slice(0, 200);

export function cleanRules(raw: any): TagRule[] {
  const out: TagRule[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    const tag = String(r?.tag || '').trim().replace(/\s+/g, ' ').slice(0, 30);
    if (!tag || out.some(x => x.tag.toLowerCase() === tag.toLowerCase())) continue;
    out.push({
      tag, colour: /^#[0-9a-f]{6}$/i.test(r.colour || '') ? r.colour : undefined,
      addresses: list(r.addresses, s => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s) ? s.toLowerCase() : null),
      domains: list(r.domains, s => { const d = s.replace(/^@/, '').toLowerCase(); return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d) ? d : null; }),
      keywords: list(r.keywords, s => s ? s.slice(0, 60) : null),
    });
  }
  return out.slice(0, 50);
}
// your rules, with the Customer rule's starting words if you haven't set it yet
export function withCustomerRule(rules: TagRule[]): TagRule[] {
  if (rules.some(r => r.tag.toLowerCase() === CUSTOMER_TAG.toLowerCase())) return rules;
  return [...rules, { tag: CUSTOMER_TAG, addresses: [], domains: [], keywords: [...CUSTOMER_WORDS] }];
}
export function cleanMailboxes(raw: any): Mailbox[] {
  const out: Mailbox[] = [];
  for (const m of Array.isArray(raw) ? raw : []) {
    const address = String(m?.address || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address) || out.some(x => x.address === address)) continue;
    out.push({ address, label: String(m.label || '').trim().slice(0, 30) || address.split('@')[0], primary: !!m.primary });
  }
  return out.slice(0, 10);
}

// ── which mailbox an email belongs to ────────────────────────────────────
// Gmail delivers an alias's mail into the main account, so the alias is told apart by who it was sent to.
export function mailboxOf(to: Addr[], mailboxes: Mailbox[]): string | null {
  const aliases = mailboxes.filter(m => !m.primary);
  for (const a of aliases) if (to.some(t => t.email === a.address)) return a.address;
  return mailboxes.find(m => m.primary)?.address || null;
}

// the Gmail search for one mailbox: an alias is what was sent to it; the main one is everything else
export function mailboxQuery(address: string | null | undefined, mailboxes: Mailbox[]): string {
  const box = mailboxes.find(m => m.address === address);
  if (!box) return '';
  if (!box.primary) return `{to:${box.address} cc:${box.address} deliveredto:${box.address}}`;
  // the main mailbox isn't a Gmail search: a "minus hello@" search drops whole conversations that also came to
  // you, and Gmail matches it loosely. Main is worked out from each thread instead (see inMailbox).
  return '';
}

// Is this thread in that mailbox? An alias's mailbox: anything addressed to the alias. The main mailbox:
// everything else in your mail — anything addressed to you directly, and anything not addressed to an alias
// (newsletters, Bcc, lists). Only mail written purely to an alias stays out of Main; mail to both is in both.
export function inMailbox(t: { addressed?: string[]; to: Addr[] }, address: string | null | undefined, mailboxes: Mailbox[]): boolean {
  const box = mailboxes.find(m => m.address === address);
  if (!box) return true;
  const sent = t.addressed || t.to.map(a => a.email);
  if (!box.primary) return t.to.some(a => a.email === box.address);
  const aliases = mailboxes.filter(m => !m.primary).map(m => m.address);
  return sent.includes(box.address) || !sent.some(e => aliases.includes(e));
}

// ── automatic tags ───────────────────────────────────────────────────────
export type TagInput = { from: Addr[]; to: Addr[]; subject: string; mailbox: string | null; self: string[]; snippet?: string };

export function autoTags(t: TagInput, known: KnownContact[], rules: TagRule[], mailboxes: Mailbox[]): string[] {
  const tags = new Set<string>();
  const self = new Set(t.self.map(s => s.toLowerCase()));
  // the other people on the thread (not you or your own addresses)
  const people = [...t.from, ...t.to].map(a => a.email).filter(e => !self.has(e));
  const byEmail = new Map(known.map(k => [k.email, k]));
  // a supplier's colleagues share its company domain
  const byDomain = new Map<string, KnownContact>();
  for (const k of known) { const d = domainOf(k.email); if (!FREEMAIL.has(d) && !byDomain.has(d)) byDomain.set(d, k); }
  for (const e of people) {
    const k = byEmail.get(e) || byDomain.get(domainOf(e));
    if (k) tags.add(k.tag);
  }
  const fromRecords = tags.size > 0;
  // words match whole words in the subject or the opening lines, so "order" doesn't match "border"
  const text = (t.subject + ' ' + (t.snippet || '')).toLowerCase();
  const hasWord = (k: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\p{L}\\p{N}])`, 'u').test(text);
  for (const r of rules) {
    const customer = r.tag.toLowerCase() === CUSTOMER_TAG.toLowerCase();
    // someone in your records isn't a customer, whatever they write about
    if (customer && fromRecords && !r.addresses.length && !r.domains.length) continue;
    if (people.some(e => r.addresses.includes(e) || r.domains.some(d => domainOf(e) === d || domainOf(e).endsWith('.' + d)))
      || r.keywords.some(hasWord)) tags.add(r.tag);
  }
  return [...tags];
}

// your own additions and removals on top of the automatic tags
export function applyOverrides(auto: string[], added: string[] = [], removed: string[] = []) {
  const gone = new Set(removed.map(r => r.toLowerCase()));
  const out = auto.filter(t => !gone.has(t.toLowerCase()));
  for (const a of added) if (!out.some(t => t.toLowerCase() === a.toLowerCase())) out.push(a);
  return out;
}
// what to store when someone sets a thread's tags by hand: the difference from the automatic ones
export function overridesFor(auto: string[], wanted: string[]) {
  const lc = (a: string[]) => new Set(a.map(x => x.toLowerCase()));
  const a = lc(auto), w = lc(wanted);
  return { added: wanted.filter(t => !a.has(t.toLowerCase())), removed: auto.filter(t => !w.has(t.toLowerCase())) };
}

// the Gmail search that finds a tag's emails (so filtering by tag searches all your mail, not one page)
export function tagQuery(tag: string, known: KnownContact[], rules: TagRule[], mailboxes: Mailbox[]): string | null {
  const parts: string[] = [];
  const emails = known.filter(k => k.tag.toLowerCase() === tag.toLowerCase()).map(k => k.email);
  const domains = [...new Set(emails.map(domainOf).filter(d => !FREEMAIL.has(d)))];
  const r = rules.find(x => x.tag.toLowerCase() === tag.toLowerCase());
  const who = [...new Set([...emails.filter(e => !domains.includes(domainOf(e))), ...(r?.addresses || [])])];
  const doms = [...new Set([...domains, ...(r?.domains || [])])];
  for (const e of who) parts.push(`from:${e}`, `to:${e}`);
  for (const d of doms) parts.push(`from:${d}`, `to:${d}`);
  // words are looked for anywhere in the email; the list then keeps only what the tagging agrees with
  for (const k of r?.keywords || []) parts.push(`"${k.replace(/"/g, '')}"`);
  return parts.length ? `{${parts.join(' ')}}` : null;
}

// every tag there is: from the records, your rules, the customer tag, and any you've typed on a thread
// colours to pick from in Tags & mailboxes: the pastel pinks and lilacs, plus soft blue, green and yellow
export const TAG_SWATCHES = ['#F3C6D0', '#E9A8C4', '#F6B3D2', '#EFB7C8', '#FADADD', '#D7BDF0', '#C8B6F2', '#E6C3F0', '#FBC9B4',
  '#BFDDF5', '#A9CBEF', '#C9DCCB', '#B5DFC4', '#FFF0A8', '#F6E08E'];
export const cleanColours = (raw: any): Record<string, string> => Object.fromEntries(Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {})
  .filter(([k, v]) => k.trim() && /^#[0-9a-f]{6}$/i.test(String(v))).slice(0, 200).map(([k, v]) => [k.trim().toLowerCase().slice(0, 30), String(v).toUpperCase()]));
export function allTags(known: KnownContact[], rules: TagRule[], used: string[] = [], colours: Record<string, string> = {}) {
  const out: { tag: string; colour: string; source: 'records' | 'rule' | 'manual' }[] = [];
  const add = (tag: string, source: typeof out[number]['source'], colour?: string) => {
    if (out.some(t => t.tag.toLowerCase() === tag.toLowerCase())) return;
    out.push({ tag, source, colour: colours[tag.toLowerCase()] || colour || PRESET_COLOURS[tag.toLowerCase()] || TAG_COLOURS[hashOf(tag) % TAG_COLOURS.length] });
  };
  for (const k of known) add(k.tag, 'records');
  for (const r of rules) add(r.tag, 'rule', r.colour);
  for (const u of used) add(u, 'manual');
  return out;
}
const hashOf = (s: string) => { let h = 0; for (const c of s.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

// ── reading Gmail messages ───────────────────────────────────────────────
export const b64urlDecode = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, ''));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
};
export const header = (m: any, name: string): string => (m?.payload?.headers || []).find((h: any) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

export type Attachment = { id: string; name: string; mime: string; size: number };
// the readable body of a message (HTML if it has it, else plain text) and its attachments
export function bodyOf(payload: any): { html: string | null; text: string | null; attachments: Attachment[] } {
  let html: string | null = null, text: string | null = null;
  const attachments: Attachment[] = [];
  const walk = (p: any) => {
    if (!p) return;
    if (p.filename && p.body?.attachmentId) attachments.push({ id: p.body.attachmentId, name: p.filename, mime: p.mimeType || 'application/octet-stream', size: p.body.size || 0 });
    else if (p.mimeType === 'text/html' && p.body?.data && html == null) html = b64urlDecode(p.body.data);
    else if (p.mimeType === 'text/plain' && p.body?.data && text == null) text = b64urlDecode(p.body.data);
    for (const c of p.parts || []) walk(c);
  };
  walk(payload);
  return { html, text, attachments };
}

// an email's HTML made safe to show in a sandboxed frame: no scripts, no forms, links open in a new tab,
// and pictures from other sites only when you ask (they can tell the sender you've opened it)
export function safeEmailHtml(html: string, showImages = false) {
  const csp = `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: cid:${showImages ? ' https: http:' : ''}`;
  const body = html.replace(/<(script|iframe|object|embed)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<\/?(script|iframe|object|embed|form|input|button|textarea|select|meta|link|base)\b[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}"><base target="_blank">`
    + `<style>html,body{overflow:hidden}table{max-width:100%!important}td,th{word-break:break-word}pre{white-space:pre-wrap}body{margin:0;font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#2b2430;word-wrap:break-word}img{max-width:100%;height:auto}blockquote{margin:0 0 0 8px;padding-left:10px;border-left:2px solid #e6dde2;color:#6b6270}</style></head><body>${body}</body></html>`;
}
// An email's own words, without the earlier emails quoted underneath (Gmail, Outlook, Apple Mail and Yahoo each mark
// them differently). The quoted part is shown only after "View entire message", as Gmail does.
const QUOTE_HTML = /<(?:div|blockquote)\b[^>]*(?:class\s*=\s*["'][^"']*\b(?:gmail_quote|yahoo_quoted|moz-cite-prefix)\b|type\s*=\s*["']?cite|id\s*=\s*["']?(?:appendonsend|divRplyFwdMsg))|<hr\b[^>]*id\s*=\s*["']?stopSpelling/i;
const QUOTE_TEXT = /^(?:On\s.{4,300}?wrote:\s*$|>|-{2,}\s*Original Message\s*-{2,}|_{10,}\s*$|From:\s.+\n(?:Sent|Date):\s)/im;
export function splitQuoted(m: { html?: string | null; text?: string | null }): { main: string; quoted: boolean } {
  const visible = (h: string) => h.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, '').replace(/&nbsp;|\s/g, '').length > 0;
  if (m.html) {
    const at = m.html.search(QUOTE_HTML);
    if (at > 0 && visible(m.html.slice(0, at))) return { main: m.html.slice(0, at), quoted: true };
    return { main: m.html, quoted: false };
  }
  const t = m.text || '';
  // "On Fri, 19 Dec … wrote:" can be broken over two lines
  const two = /^On\s[^\n]{4,200}\n[^\n]{0,120}wrote:/im.exec(t), one = QUOTE_TEXT.exec(t);
  const at = Math.min(two ? two.index : Infinity, one ? one.index : Infinity);
  if (at > 0 && at < Infinity && t.slice(0, at).trim()) return { main: textToHtml(t.slice(0, at).replace(/\s+$/, '')), quoted: true };
  return { main: textToHtml(t), quoted: false };
}
export const textToHtml = (t: string) => '<div style="white-space:pre-wrap">' + t.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!)) + '</div>';
export const hasRemoteImages = (html: string) => /<img[^>]+src\s*=\s*["']?https?:/i.test(html) || /url\(\s*["']?https?:/i.test(html);

// ── writing ──────────────────────────────────────────────────────────────
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const inlineHtml = (s: string) => esc(s)
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/(^|[^\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])/g, '$1<i>$2</i>')
  .replace(/(^|[^\w_])_(?!\s)(.+?)(?<!\s)_(?![\w_])/g, '$1<i>$2</i>')
  .replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)]/g, u => `<a href="${u}">${u}</a>`);
// what you write (the same light formatting as notes: **bold**, *italic*, lists) as email HTML
export function richToHtml(text: string) {
  const out: string[] = []; let para: string[] = [], list: { tag: 'ul' | 'ol'; items: string[] } | null = null;
  const fp = () => { if (para.length) out.push(`<p style="margin:0 0 12px">${para.map(inlineHtml).join('<br>')}</p>`); para = []; };
  const fl = () => { if (list) out.push(`<${list.tag} style="margin:0 0 12px;padding-left:22px">${list.items.map(i => `<li>${inlineHtml(i)}</li>`).join('')}</${list.tag}>`); list = null; };
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const b = /^\s*[-•*]\s+(.*)$/.exec(line), o = !b && /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (b || o) { fp(); const tag = b ? 'ul' : 'ol'; if (list && list.tag !== tag) fl(); list = list || { tag, items: [] }; list.items.push((b || o as RegExpExecArray)[1]); }
    else if (!line.trim()) { fp(); fl(); }
    else { fl(); para.push(line); }
  }
  fp(); fl();
  return out.join('');
}
// the same text without the marks, for the plain-text part
export const richToText = (text: string) => text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/(^|[^\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])/g, '$1$2').replace(/^\s*[•*]\s+/gm, '- ');
export const htmlToText = (html: string) => html.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|li|tr|h\d|blockquote)>/gi, '\n')
  .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
export const isEmail = (s: string) => /^[^@\s<>,;"]+@[^@\s<>,;"]+\.[^@\s<>,;"]+$/.test(s);

// "Re: " and "Fwd: " once, not stacked
export const replySubject = (s: string) => /^\s*re:/i.test(s) ? s : 'Re: ' + s;
export const forwardSubject = (s: string) => /^\s*(fwd?|fw):/i.test(s) ? s : 'Fwd: ' + s;

// who a reply goes to: whoever wrote the last email that wasn't you (or, if you wrote last, who you wrote to)
export function replyRecipients(messages: { from: Addr | null; to: Addr[]; cc: Addr[] }[], self: string[], all: boolean) {
  const mine = (a: Addr) => self.includes(a.email);
  const last = [...messages].reverse().find(m => m.from && !mine(m.from)) || messages[messages.length - 1];
  if (!last) return { to: [] as Addr[], cc: [] as Addr[] };
  const fromMe = !!last.from && mine(last.from);
  const to = fromMe ? last.to.filter(a => !mine(a)) : last.from ? [last.from] : [];
  if (!all) return { to, cc: [] as Addr[] };
  const seen = new Set(to.map(a => a.email));
  const cc = [...(fromMe ? [] : last.to), ...last.cc].filter(a => !mine(a) && !seen.has(a.email) && (seen.add(a.email), true));
  return { to, cc };
}

// ── an email in the format Gmail sends (RFC 5322 / MIME) ────────────────────
export type OutFile = { name: string; mime: string; bytes: Uint8Array };
export type Outgoing = { from: string; fromName?: string | null; to: string[]; cc?: string[]; bcc?: string[]; subject: string; html: string; text: string;
  inReplyTo?: string | null; references?: string | null; attachments?: OutFile[]; boundary?: string; headers?: Record<string, string> };

const b64 = (bytes: Uint8Array) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const b64Lines = (bytes: Uint8Array) => b64(bytes).replace(/.{76}/g, '$&\r\n');
const utf8 = (s: string) => new TextEncoder().encode(s);
// a header word in UTF-8 when it isn't plain ASCII
export const encodeWord = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(utf8(s))}?=`;
const addr = (email: string, name?: string | null) => name ? `${/^[\x20-\x7e]*$/.test(name) ? `"${name.replace(/["\\]/g, '')}"` : encodeWord(name)} <${email}>` : email;
const safeHeader = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

export function buildMime(m: Outgoing): string {
  const id = m.boundary || Math.random().toString(36).slice(2) + Date.now().toString(36);
  const alt = `alt_${id}`, mix = `mix_${id}`;
  const files = m.attachments || [];
  const headers = [
    `From: ${addr(m.from, m.fromName && safeHeader(m.fromName))}`,
    `To: ${m.to.join(', ')}`,
    ...(m.cc?.length ? [`Cc: ${m.cc.join(', ')}`] : []),
    ...(m.bcc?.length ? [`Bcc: ${m.bcc.join(', ')}`] : []),
    `Subject: ${encodeWord(safeHeader(m.subject))}`,
    ...(m.inReplyTo ? [`In-Reply-To: ${safeHeader(m.inReplyTo)}`, `References: ${safeHeader([m.references, m.inReplyTo].filter(Boolean).join(' '))}`] : []),
    // extra headers (a draft's own copy of what was written), long values folded over lines as MIME allows
    ...Object.entries(m.headers || {}).map(([k, v]) => `${k.replace(/[^\w-]/g, '')}: ${safeHeader(v).replace(/(.{900})/g, '$1\r\n ').trimEnd()}`),
    'MIME-Version: 1.0',
  ];
  const body = [`--${alt}`, 'Content-Type: text/plain; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', b64Lines(utf8(m.text)),
    `--${alt}`, 'Content-Type: text/html; charset="UTF-8"', 'Content-Transfer-Encoding: base64', '', b64Lines(utf8(m.html)), `--${alt}--`];
  if (!files.length) return [...headers, `Content-Type: multipart/alternative; boundary="${alt}"`, '', ...body, ''].join('\r\n');
  const parts = files.flatMap(f => {
    const name = encodeWord(safeHeader(f.name).replace(/"/g, ''));
    return [`--${mix}`, `Content-Type: ${safeHeader(f.mime) || 'application/octet-stream'}; name="${name}"`, `Content-Disposition: attachment; filename="${name}"`, 'Content-Transfer-Encoding: base64', '', b64Lines(f.bytes)];
  });
  return [...headers, `Content-Type: multipart/mixed; boundary="${mix}"`, '', `--${mix}`, `Content-Type: multipart/alternative; boundary="${alt}"`, '', ...body, ...parts, `--${mix}--`, ''].join('\r\n');
}
export const toBase64Url = (s: string) => b64(utf8(s)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// ── drafts: what you wrote, kept inside the Gmail draft so it opens again exactly as you left it ─────────
export const DRAFT_HEADER = 'X-Asani-Draft';
export type DraftSource = { v: 1; mode: 'new' | 'reply' | 'all' | 'forward'; from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; body: string;
  files: { id: string; name: string; size: number }[]; replyTo: string | null; forward: string | null };
const b64u = (s: string) => b64(utf8(s)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const packDraft = (d: DraftSource) => b64u(JSON.stringify(d));
export function unpackDraft(v: string | null | undefined): DraftSource | null {
  if (!v) return null;
  try {
    const bin = atob(v.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/'));
    const d = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
    const arr = (x: any) => Array.isArray(x) ? x.map(String).slice(0, 100) : [];
    if (!d || d.v !== 1) return null;
    return { v: 1, mode: ['new', 'reply', 'all', 'forward'].includes(d.mode) ? d.mode : 'new', from: String(d.from || ''), to: arr(d.to), cc: arr(d.cc), bcc: arr(d.bcc),
      subject: String(d.subject || ''), body: String(d.body || ''), replyTo: d.replyTo ? String(d.replyTo) : null, forward: d.forward ? String(d.forward) : null,
      files: (Array.isArray(d.files) ? d.files : []).filter((f: any) => f && f.id).map((f: any) => ({ id: String(f.id), name: String(f.name || 'file'), size: +f.size || 0 })).slice(0, 20) };
  } catch { return null; }
}
// a draft written in Gmail itself: your words are the part above the quoted email
export const ownWords = (text: string) => text.split(/\r?\n(?:On .{4,200} wrote:|-{5,} Forwarded message -{5,})\r?\n/)[0].replace(/\r?\n-- \r?\n[\s\S]*$/, '').trimEnd();
