// A stand-in for the Gmail API, for tests only: a mailbox held in memory that answers the calls Aṣani HQ makes
// (send-as addresses, thread search, thread reads, star / mark read, attachments) the way Gmail does,
// including the search operators it relies on: in:, is:, from:, to:, cc:, deliveredto:, subject:, -negation and {OR groups}.
export type MockMsg = { id: string; labels?: string[]; from: string; to: string; cc?: string; deliveredTo?: string; subject: string; date: string; html?: string; text?: string;
  attachments?: { id: string; name: string; mime: string; data: string | Uint8Array }[]; extra?: Record<string, string> };
export type MockThread = { id: string; labels: string[]; messages: MockMsg[] };
export type GmailState = { threads: MockThread[]; sendAs: { sendAsEmail: string; isPrimary?: boolean; displayName?: string; signature?: string; verificationStatus?: string }[];
  sent?: { raw: string; threadId?: string; headers: Record<string, string> }[];
  // like Gmail: more than this many thread reads at once are turned away with 429 ("too many concurrent requests")
  maxConcurrent?: number;
  // thread ids Gmail keeps failing on (5xx), however often it's asked
  broken?: string[];
  watchError?: string; watched?: string;
  // Gmail's Drafts: each draft points at a message (labelled DRAFT) in a thread
  drafts?: { id: string; messageId: string }[] };

// a MIME message as the app builds it: headers (folded lines joined), the text and HTML parts and any attachments
export function parseRaw(raw: string) {
  const [head, ...rest] = raw.split('\r\n\r\n');
  const headers: Record<string, string> = {};
  for (const line of head.replace(/\r\n[ \t]/g, '').split('\r\n')) { const i = line.indexOf(':'); if (i > 0) headers[line.slice(0, i)] = line.slice(i + 1).trim(); }
  const body = rest.join('\r\n\r\n');
  const parts = body.split(/\r\n--[^\r\n]+/).map(p => p.replace(/^--[^\r\n]+\r\n/, ''));
  let text = '', html = ''; const attachments: { name: string; mime: string; data: Uint8Array }[] = [];
  for (const p of parts) {
    const i = p.indexOf('\r\n\r\n'); if (i < 0) continue;
    const ph = p.slice(0, i), data = Buffer.from(p.slice(i + 4).replace(/\s+/g, ''), 'base64');
    const name = ph.match(/filename="([^"]*)"/)?.[1];
    if (name) attachments.push({ name, mime: ph.match(/Content-Type: ([^;\r\n]+)/)?.[1] || 'application/octet-stream', data: new Uint8Array(data) });
    else if (/text\/plain/.test(ph)) text = data.toString('utf8');
    else if (/text\/html/.test(ph)) html = data.toString('utf8');
  }
  return { headers, text, html, attachments };
}
const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function tokens(q: string): string[] {
  const out: string[] = []; let cur = '', depth = 0, quote = false;
  for (const ch of q) {
    if (ch === '"') quote = !quote;
    if (!quote && ch === '{') depth++;
    if (!quote && ch === '}') depth--;
    if (ch === ' ' && !depth && !quote) { if (cur) out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
// As in real Gmail: a plain term matches a conversation when any message in it matches, but a minus applies to the
// whole conversation ("-from:me" leaves out every thread you've replied in). Gmail adds a Delivered-To header with
// your address to every email you receive. newer_than / category are taken as matching.
function matches(t: MockThread, tok: string, me = '', self: string[] = []): boolean {
  const mine = (m: MockMsg) => self.some(a => m.from.toLowerCase().includes(a));
  if (tok === 'from:me') return t.messages.some(m => !!me && m.from.toLowerCase().includes(me));
  if (/^-?(newer_than|category):/.test(tok)) return true;
  if (tok.startsWith('-')) return !matches(t, tok.slice(1), me, self);
  if (tok.startsWith('{') && tok.endsWith('}')) return tokens(tok.slice(1, -1)).some(x => matches(t, x, me, self));
  if (tok.startsWith('deliveredto:') && tok.slice(12).toLowerCase() === me && t.messages.some(m => !mine(m))) return true;
  const [op, ...rest] = tok.split(':'); const val = rest.join(':').replace(/^"|"$/g, '').toLowerCase();
  const has = (l: string) => t.messages.some(m => (m.labels || t.labels).includes(l));
  const any = (f: (m: MockMsg) => string | undefined) => t.messages.some(m => (f(m) || '').toLowerCase().includes(val));
  if (!rest.length) { const w = tok.toLowerCase().replace(/^"|"$/g, ''); return t.messages.some(m => (m.subject + ' ' + (m.text || m.html || '')).toLowerCase().includes(w)); }
  switch (op) {
    // labels belong to each message (a message can be in the Bin on its own); a thread without its own per-message labels shares the thread's
    case 'in': return has(val === 'inbox' ? 'INBOX' : val === 'sent' ? 'SENT' : val === 'drafts' ? 'DRAFT' : val.toUpperCase());
    case 'is': return val === 'starred' ? has('STARRED') : val === 'unread' ? has('UNREAD') : val === 'important' ? has('IMPORTANT') : false;
    case 'from': return any(m => m.from);
    case 'to': return any(m => m.to);
    case 'cc': return any(m => m.cc);
    case 'deliveredto': return any(m => m.deliveredTo);
    case 'subject': return any(m => m.subject);
    default: return false;
  }
}

export function mockGmail(state: GmailState) {
  const real = globalThis.fetch;
  const calls: { method: string; path: string; query: Record<string, string>; body: any }[] = [];
  const json = (data: any, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const msgJson = (t: MockThread, m: MockMsg, full: boolean) => {
    const headers = [['From', m.from], ['To', m.to], ['Subject', m.subject], ['Date', m.date], ...(m.cc ? [['Cc', m.cc]] : []), ...(m.deliveredTo ? [['Delivered-To', m.deliveredTo]] : []), ['Message-ID', `<${m.id}@mail.test>`]]
      .concat(Object.entries(m.extra || {})).map(([name, value]) => ({ name, value }));
    const parts: any[] = [];
    if (m.text) parts.push({ mimeType: 'text/plain', body: full ? { data: b64url(m.text), size: m.text.length } : { size: m.text.length } });
    if (m.html) parts.push({ mimeType: 'text/html', body: full ? { data: b64url(m.html), size: m.html.length } : { size: m.html.length } });
    for (const a of m.attachments || []) parts.push({ mimeType: a.mime, filename: a.name, body: { attachmentId: a.id, size: a.data.length } });
    return { id: m.id, threadId: t.id, labelIds: m.labels || t.labels, internalDate: String(Date.parse(m.date)), snippet: (m.text || m.html || '').replace(/<[^>]+>/g, '').slice(0, 90),
      payload: { mimeType: 'multipart/mixed', headers, parts } };
  };
  globalThis.fetch = (async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input.url ?? input.href);
    if (u.hostname !== 'gmail.googleapis.com') return real(input, init);
    const method = (init?.method || 'GET').toUpperCase();
    const path = u.pathname.replace('/gmail/v1/users/me', '');
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ method, path, query: Object.fromEntries(u.searchParams), body });
    if (path === '/settings/sendAs') return json({ sendAs: state.sendAs });
    // Gmail's watch (instant alerts through Pub/Sub): fails like Google does when the topic's permission is missing
    if (path === '/watch' && method === 'POST') {
      if (state.watchError) return json({ error: { code: 403, message: state.watchError } }, 403);
      state.watched = body?.topicName;
      return json({ historyId: '1', expiration: String(Date.now() + 7 * 86400000) });
    }
    // Gmail's change counter moves whenever the mailbox does
    if (path === '/profile') return json({ emailAddress: state.sendAs[0]?.sendAsEmail, historyId: String(hash(JSON.stringify(state.threads.map(t => [t.id, t.labels, t.messages.map(m => m.id)])))) });
    const read = /^\/threads\/[^/]+$/.test(path) && method === 'GET';
    if (read && state.broken?.includes(decodeURIComponent(path.split('/')[2]))) return json({ error: { code: 503, message: 'Backend Error' } }, 503);
    if (read && state.maxConcurrent) {
      if (inFlight >= state.maxConcurrent) { rejected++; return json({ error: { code: 429, message: 'Too many concurrent requests for user.' } }, 429); }
      inFlight++;
      try { await new Promise(r => setTimeout(r, 15)); return handle(u, method, path, body); } finally { inFlight--; }
    }
    return handle(u, method, path, body);
  }) as any;
  let inFlight = 0, rejected = 0;
  const hash = (x: string) => { let h = 7; for (const ch of x) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
  const handle = (u: URL, method: string, path: string, body: any): Response => {
    if (path === '/threads') {
      const q = u.searchParams.get('q') || '';
      // as in Gmail, the Bin is left out of every search that doesn't ask for it
      // as in Gmail, Spam and the Bin are left out unless includeSpamTrash is asked for
      const found = state.threads.filter(t => (u.searchParams.get('includeSpamTrash') === 'true' || !t.messages.every(m => (m.labels || t.labels).includes('TRASH'))) && tokens(q).every(tok => matches(t, tok, (state.sendAs.find(x => x.isPrimary)?.sendAsEmail || '').toLowerCase(), state.sendAs.map(x => x.sendAsEmail.toLowerCase()))))
        .sort((a, b) => Date.parse(b.messages.at(-1)!.date) - Date.parse(a.messages.at(-1)!.date));
      const size = +(u.searchParams.get('maxResults') || 100), from = +(u.searchParams.get('pageToken') || 0);
      const page = found.slice(from, from + size);
      return json({ threads: page.map(t => ({ id: t.id })), ...(from + size < found.length ? { nextPageToken: String(from + size) } : {}), resultSizeEstimate: found.length });
    }
    let m = path.match(/^\/threads\/([^/]+)(\/modify|\/trash|\/untrash)?$/);
    if (m) {
      const t = state.threads.find(x => x.id === decodeURIComponent(m![1]));
      if (!t) return json({ error: { code: 404, message: 'Requested entity was not found.' } }, 404);
      if (m[2] === '/trash' && method === 'POST') { if (!t.labels.includes('TRASH')) t.labels.push('TRASH'); return json({ id: t.id }); }
      if (m[2] === '/untrash' && method === 'POST') { t.labels = t.labels.filter(l => l !== 'TRASH'); return json({ id: t.id }); }
      if (m[2]) {
        for (const l of body?.addLabelIds || []) if (!t.labels.includes(l)) t.labels.push(l);
        t.labels = t.labels.filter(l => !(body?.removeLabelIds || []).includes(l));
        return json({ id: t.id });
      }
      const full = u.searchParams.get('format') === 'full';
      return json({ id: t.id, messages: t.messages.map(x => msgJson(t, x, full)) });
    }
    if (path === '/messages/send' && method === 'POST') {
      // a sent email: Gmail reads the MIME message, files it in Sent and in the thread it names
      const raw = Buffer.from(body.raw.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      const head = raw.split('\r\n\r\n')[0];
      const headers: Record<string, string> = {};
      for (const line of head.split('\r\n')) { const i = line.indexOf(':'); if (i > 0) headers[line.slice(0, i)] = line.slice(i + 1).trim(); }
      (state.sent ||= []).push({ raw, threadId: body.threadId, headers });
      const id = 'sent' + state.sent.length;
      const msg: MockMsg = { id, from: headers.From, to: headers.To, cc: headers.Cc, subject: headers.Subject, date: new Date().toISOString(), text: '(sent)' };
      const t = body.threadId && state.threads.find(x => x.id === body.threadId);
      if (t) { t.messages.push(msg); if (!t.labels.includes('SENT')) t.labels.push('SENT'); }
      else state.threads.push({ id: 'thr_' + id, labels: ['SENT'], messages: [msg] });
      return json({ id, threadId: t ? t.id : 'thr_' + id, labelIds: ['SENT'] });
    }
    // ── drafts ──
    const drafts = (state.drafts ||= []);
    const msgOf = (id: string) => { for (const t of state.threads) { const mm = t.messages.find(x => x.id === id); if (mm) return { t, m: mm }; } return null; };
    const live = (d: { messageId: string }) => { const f = msgOf(d.messageId); return f && !(f.m.labels || []).includes('TRASH') ? f : null; };
    const fromRaw = (id: string, b64: string): MockMsg => {
      const rawText = Buffer.from(b64.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      const p = parseRaw(rawText);
      const extra: Record<string, string> = {};
      for (const k of ['X-Asani-Draft', 'In-Reply-To', 'Bcc']) if (p.headers[k]) extra[k] = p.headers[k];
      return { id, labels: ['DRAFT'], from: p.headers.From, to: p.headers.To || '', cc: p.headers.Cc, subject: p.headers.Subject || '', date: new Date().toISOString(), text: p.text, html: p.html, extra,
        attachments: p.attachments.map((a, i) => ({ id: `${id}_a${i}`, name: a.name, mime: a.mime, data: a.data })), raw: rawText } as MockMsg;
    };
    let dn = 0; for (const d of drafts) dn = Math.max(dn, +d.id.replace(/\D/g, '') || 0);
    if (path === '/drafts' && method === 'POST') {
      const id = 'r' + (dn + 1), msg = fromRaw('dm' + (dn + 1) + '_' + Date.now(), body.message.raw);
      const t = body.message.threadId && state.threads.find(x => x.id === body.message.threadId);
      if (t) t.messages.push(msg); else state.threads.push({ id: 'thr_' + id, labels: ['DRAFT'], messages: [msg] });
      drafts.push({ id, messageId: msg.id });
      return json({ id, message: { id: msg.id, threadId: t ? t.id : 'thr_' + id, labelIds: ['DRAFT'] } });
    }
    if (path === '/drafts' && method === 'GET')
      return json({ drafts: drafts.filter(live).map(d => { const f = live(d)!; return { id: d.id, message: { id: f.m.id, threadId: f.t.id } }; }), resultSizeEstimate: drafts.length });
    if (path === '/drafts/send' && method === 'POST') {
      const d = drafts.find(x => x.id === body.id), f = d && live(d);
      if (!d || !f) return json({ error: { code: 404, message: 'Requested entity was not found.' } }, 404);
      const raw = (f.m as any).raw as string;
      const p = parseRaw(raw);
      (state.sent ||= []).push({ raw, threadId: f.t.id, headers: p.headers, draft: d.id } as any);
      f.m.labels = ['SENT']; delete f.m.extra; f.m.text = '(sent)';
      if (!f.t.labels.includes('SENT')) f.t.labels.push('SENT');
      f.t.labels = f.t.labels.filter(l => l !== 'DRAFT');
      drafts.splice(drafts.indexOf(d), 1);
      return json({ id: f.m.id, threadId: f.t.id, labelIds: ['SENT'] });
    }
    const dm = path.match(/^\/drafts\/([^/]+)$/);
    if (dm) {
      const d = drafts.find(x => x.id === decodeURIComponent(dm[1])), f = d && live(d);
      if (!d || !f) return json({ error: { code: 404, message: 'Requested entity was not found.' } }, 404);
      if (method === 'PUT') {
        // Gmail gives the updated draft a new message
        const msg = fromRaw('dm' + d.id.slice(1) + '_' + Date.now() + Math.random().toString(36).slice(2, 5), body.message.raw);
        f.t.messages[f.t.messages.indexOf(f.m)] = msg; d.messageId = msg.id;
        return json({ id: d.id, message: { id: msg.id, threadId: f.t.id, labelIds: ['DRAFT'] } });
      }
      return json({ id: d.id, message: msgJson(f.t, f.m, u.searchParams.get('format') === 'full') });
    }
    const tm = path.match(/^\/messages\/([^/]+)\/trash$/);
    if (tm && method === 'POST') {
      const f = msgOf(decodeURIComponent(tm[1]));
      if (!f) return json({ error: { code: 404, message: 'Not found' } }, 404);
      f.m.labels = [...(f.m.labels || f.t.labels).filter(l => l !== 'TRASH'), 'TRASH'];
      return json({ id: f.m.id, labelIds: f.m.labels });
    }
    const one = path.match(/^\/messages\/([^/]+)$/);
    if (one) {
      const t = state.threads.find(x => x.messages.some(mm => mm.id === one[1]));
      const msg = t?.messages.find(mm => mm.id === one[1]);
      return t && msg ? json(msgJson(t, msg, u.searchParams.get('format') === 'full')) : json({ error: { code: 404, message: 'Not found' } }, 404);
    }
    m = path.match(/^\/messages\/([^/]+)\/attachments\/([^/]+)$/);
    if (m) {
      const a = state.threads.flatMap(t => t.messages).find(x => x.id === m![1])?.attachments?.find(x => x.id === decodeURIComponent(m![2]));
      const enc = (d: string | Uint8Array) => typeof d === 'string' ? b64url(d) : Buffer.from(d).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      return a ? json({ size: a.data.length, data: enc(a.data) }) : json({ error: { message: 'Not found' } }, 404);
    }
    return json({ error: { message: 'Unsupported' } }, 400);
  };
  return { calls, rejected: () => rejected, restore: () => { globalThis.fetch = real; } };
}
