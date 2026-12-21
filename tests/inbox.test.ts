import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  applyOverrides, autoTags, bodyOf, cleanRules, mailboxOf, mailboxQuery, overridesFor, parseAddrs, safeEmailHtml, tagQuery, allTags,
  type KnownContact, type Mailbox,
} from '../shared/inbox';
import type { Env } from '../functions/_lib/core';
import { call, makeUser, startEnv } from './helpers';
import { mockGmail, type GmailState } from './gmail-mock';

const boxes: Mailbox[] = [{ address: 'me@asani.test', label: 'Main', primary: true }, { address: 'hello@asani.test', label: 'Hello', primary: false }];
const known: KnownContact[] = [
  { email: 'ana@lumilabs.test', name: 'Lumi Labs', tag: 'Manufacturer', collection: 'manufacturers', id: 'm1' },
  { email: 'boxes@gmail.com', name: 'Box Co', tag: 'Packaging', collection: 'manufacturers', id: 'm2' },
  { email: 'jo@press.test', name: 'Jo Press', tag: 'PR', collection: 'creators', id: 'c1' },
];

describe('inbox rules', () => {
  it('reads address headers with names, quotes and commas', () => {
    expect(parseAddrs('"Lima, Ana" <Ana@LumiLabs.test>, bob@x.test')).toEqual([{ name: 'Lima, Ana', email: 'ana@lumilabs.test' }, { name: null, email: 'bob@x.test' }]);
    expect(parseAddrs('')).toEqual([]);
  });

  it('tells the alias apart from the main address by who the email was sent to', () => {
    expect(mailboxOf([{ name: null, email: 'hello@asani.test' }], boxes)).toBe('hello@asani.test');
    expect(mailboxOf([{ name: null, email: 'me@asani.test' }], boxes)).toBe('me@asani.test');
    expect(mailboxQuery('hello@asani.test', boxes)).toBe('{to:hello@asani.test cc:hello@asani.test deliveredto:hello@asani.test}');
    expect(mailboxQuery('me@asani.test', boxes)).toBe('-to:hello@asani.test -cc:hello@asani.test');
    expect(mailboxQuery(null, boxes)).toBe('');
  });

  it('tags threads from the records: the supplier, their colleagues on the same company domain, but not everyone on Gmail', () => {
    const t = (from: string, to = 'me@asani.test', subject = 'Hi') => autoTags({ from: [{ name: null, email: from }], to: [{ name: null, email: to }], subject, mailbox: mailboxOf([{ name: null, email: to }], boxes), self: ['me@asani.test', 'hello@asani.test'] }, known, [], boxes);
    expect(t('ana@lumilabs.test')).toEqual(['Manufacturer']);
    expect(t('sam@lumilabs.test')).toEqual(['Manufacturer']);           // a colleague at the same company
    expect(t('boxes@gmail.com')).toEqual(['Packaging']);
    expect(t('someone@gmail.com')).toEqual([]);                         // sharing gmail.com means nothing
    expect(t('jo@press.test')).toEqual(['PR']);
    // mail to the alias that nothing else explains is from a customer
    expect(t('shopper@gmail.com', 'hello@asani.test')).toEqual(['Customer']);
    expect(t('ana@lumilabs.test', 'hello@asani.test')).toEqual(['Manufacturer']);
  });

  it('your own rules tag by address, domain (and its subdomains) or words in the subject', () => {
    const rules = cleanRules([{ tag: 'Designer', domains: '@studio.test, not a domain', addresses: ['Kit@Freelance.test'], keywords: 'artwork' }, { tag: 'designer', domains: 'dup.test' }, { tag: '' }]);
    expect(rules).toEqual([{ tag: 'Designer', colour: undefined, addresses: ['kit@freelance.test'], domains: ['studio.test'], keywords: ['artwork'] }]);
    const t = (from: string, subject = 'Hello') => autoTags({ from: [{ name: null, email: from }], to: [{ name: null, email: 'me@asani.test' }], subject, mailbox: 'me@asani.test', self: ['me@asani.test'] }, known, rules, boxes);
    expect(t('lee@studio.test')).toEqual(['Designer']);
    expect(t('lee@mail.studio.test')).toEqual(['Designer']);
    expect(t('kit@freelance.test')).toEqual(['Designer']);
    expect(t('x@y.test', 'New ARTWORK v2')).toEqual(['Designer']);
    expect(t('x@y.test')).toEqual([]);
  });

  it('your changes sit on top of the automatic tags', () => {
    expect(applyOverrides(['Manufacturer'], ['Urgent'], [])).toEqual(['Manufacturer', 'Urgent']);
    expect(applyOverrides(['Manufacturer', 'Customer'], [], ['customer'])).toEqual(['Manufacturer']);
    expect(overridesFor(['Manufacturer', 'Customer'], ['Manufacturer', 'Invoice'])).toEqual({ added: ['Invoice'], removed: ['Customer'] });
  });

  it('a tag becomes a Gmail search, so filtering looks through all your mail', () => {
    const rules = cleanRules([{ tag: 'Designer', domains: ['studio.test'], keywords: ['artwork'] }]);
    expect(tagQuery('Manufacturer', known, rules, boxes)).toBe('{from:lumilabs.test to:lumilabs.test}');
    expect(tagQuery('Packaging', known, rules, boxes)).toBe('{from:boxes@gmail.com to:boxes@gmail.com}');
    expect(tagQuery('Designer', known, rules, boxes)).toBe('{from:studio.test to:studio.test subject:"artwork"}');
    expect(tagQuery('Customer', known, rules, boxes)).toBe('{to:hello@asani.test}');
    expect(tagQuery('Nothing', known, rules, boxes)).toBeNull();
    expect(allTags(known, rules, ['Urgent'], true).map(t => [t.tag, t.source])).toEqual([['Manufacturer', 'records'], ['Packaging', 'records'], ['PR', 'records'], ['Designer', 'rule'], ['Customer', 'mailbox'], ['Urgent', 'manual']]);
  });

  it('reads the HTML or plain text of a message and lists its attachments', () => {
    const enc = (s: string) => Buffer.from(s).toString('base64url');
    const b = bodyOf({ mimeType: 'multipart/mixed', parts: [{ mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: enc('Héllo') } }, { mimeType: 'text/html', body: { data: enc('<p>Héllo</p>') } }] },
      { mimeType: 'application/pdf', filename: 'quote.pdf', body: { attachmentId: 'a1', size: 2048 } }] });
    expect(b).toEqual({ html: '<p>Héllo</p>', text: 'Héllo', attachments: [{ id: 'a1', name: 'quote.pdf', mime: 'application/pdf', size: 2048 }] });
  });

  it('an email’s HTML can’t run scripts, and pictures from other sites wait until you ask', () => {
    const h = safeEmailHtml('<p onclick="x()">Hi</p><script>alert(1)</script><img src="https://track.test/p.gif"><form action="/x"><input></form>');
    expect(h).not.toMatch(/<script|onclick|<form|<\/form|<input|alert/);
    expect(h).toContain('<p>Hi</p>');
    expect(h).toContain('img-src data: cid:"');
    expect(safeEmailHtml('<p>x</p>', true)).toContain('img-src data: cid: https: http:');
    expect(h).toContain('<base target="_blank">');
  });
});

describe('the Inbox API with Gmail connected', () => {
  let env: Env, dispose: () => Promise<void>, admin: { id: string; cookie: string }, other: { id: string; cookie: string };
  let g: ReturnType<typeof mockGmail>;
  const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
  const state: GmailState = { sendAs: [], threads: [] };
  const json = (path: string, method = 'GET', body?: any, cookie = admin.cookie) => call(env, path, { method, cookie, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    .then(async r => ({ status: r.status, body: await r.json().catch(() => null) as any }));
  beforeAll(async () => {
    ({ env, dispose } = await startEnv());
    admin = await makeUser(env, 'super_admin'); other = await makeUser(env, 'viewer');
    await json('/admin/integrations/google/keys', 'PUT', { values: { GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'g-secret-1111' } });
    await env.DB.prepare("INSERT INTO oauth_tokens (user_id, provider, refresh_token, access_token, expires_at, scope) VALUES (?, 'google', 'r1', 'ya29.ok', ?, ?)")
      .bind(admin.id, Math.floor(Date.now() / 1000) + 3600, 'openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.modify').run();
    await json('/records/manufacturers', 'POST', { name: 'Lumi Labs', kind: 'manufacturer', email: 'ana@lumilabs.test' });
    await json('/records/creators', 'POST', { name: 'Jo Press', platform: 'press', contact: 'Jo – jo@press.test, 07700 900000' });
    Object.assign(state, {
      sendAs: [{ sendAsEmail: 'me@asani.test', isPrimary: true }, { sendAsEmail: 'hello@asani.test' }],
      threads: [
        { id: 't1', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'm1', from: '"Ana Lima" <ana@lumilabs.test>', to: 'me@asani.test', subject: 'Sample V2 shipped', date: ago(2), text: 'Tracking inside.',
          attachments: [{ id: 'att1', name: 'COA.pdf', mime: 'application/pdf', data: '%PDF-1.4 test' }] }] },
        { id: 't2', labels: ['INBOX'], messages: [{ id: 'm2', from: 'Shopper <shopper@gmail.com>', to: 'hello@asani.test', deliveredTo: 'me@asani.test', subject: 'Where is my order?', date: ago(5), html: '<p>Hi! <img src="https://pixel.test/a.gif"></p>' }] },
        { id: 't3', labels: ['INBOX', 'STARRED'], messages: [
          { id: 'm3', from: 'Lee <lee@studio.test>', to: 'me@asani.test', subject: 'Artwork round 2', date: ago(30), text: 'See attached.' },
          { id: 'm4', from: 'me@asani.test', to: 'lee@studio.test', subject: 'Re: Artwork round 2', date: ago(26), text: 'Lovely, thanks.' }] },
        { id: 't4', labels: ['SENT'], messages: [{ id: 'm5', from: 'me@asani.test', to: 'jo@press.test', subject: 'Press kit', date: ago(50), text: 'Here it is.' }] },
      ],
    });
    g = mockGmail(state);
  });
  afterAll(async () => { g?.restore(); await dispose?.(); });

  it('shows the mailboxes from Gmail’s send-as addresses and the tags from the records', async () => {
    const s = (await json('/inbox/status')).body;
    expect(s).toMatchObject({ available: true, connected: true });
    expect(s.mailboxes).toEqual([{ address: 'me@asani.test', label: 'Main', primary: true }, { address: 'hello@asani.test', label: 'Hello', primary: false }]);
    expect(s.tags.map((t: any) => t.tag).sort()).toEqual(['Customer', 'Manufacturer', 'PR']);
    // someone who hasn't connected Gmail is asked to
    expect((await json('/inbox/status', 'GET', undefined, other.cookie)).body).toMatchObject({ available: true, connected: false });
    expect((await json('/inbox/threads', 'GET', undefined, other.cookie)).status).toBe(409);
  });

  it('lists the inbox newest first, tagged, with the mailbox each email came to', async () => {
    const { body } = await json('/inbox/threads');
    expect(body.threads.map((t: any) => t.id)).toEqual(['t1', 't2', 't3']);
    const [t1, t2, t3] = body.threads;
    expect(t1).toMatchObject({ subject: 'Sample V2 shipped', unread: true, starred: false, tags: ['Manufacturer'], mailbox: 'me@asani.test', attachments: true });
    expect(t2).toMatchObject({ tags: ['Customer'], mailbox: 'hello@asani.test' });
    expect(t3).toMatchObject({ starred: true, count: 2, tags: [] });
  });

  it('separates the hello@ alias from the main mailbox, and shows favourites and sent mail', async () => {
    const ids = async (q: string) => (await json('/inbox/threads?' + q)).body.threads.map((t: any) => t.id);
    expect(await ids('mailbox=hello@asani.test')).toEqual(['t2']);
    expect(await ids('mailbox=me@asani.test')).toEqual(['t1', 't3']);
    expect(await ids('view=starred')).toEqual(['t3']);
    expect(await ids('view=sent')).toEqual(['t4']);
    expect(await ids('q=artwork')).toEqual(['t3']);
    expect(await ids('contact=ana@lumilabs.test')).toEqual(['t1']);
  });

  it('filters by a tag across your mail, and your own rules tag new senders', async () => {
    const ids = async (tag: string, view = 'all') => (await json(`/inbox/threads?view=${view}&tag=${encodeURIComponent(tag)}`)).body.threads.map((t: any) => t.id);
    expect(await ids('Manufacturer')).toEqual(['t1']);
    expect(await ids('PR')).toEqual(['t4']);
    expect(await ids('Customer')).toEqual(['t2']);
    expect(await ids('Designer')).toEqual([]);
    const saved = (await json('/inbox/prefs', 'PUT', { rules: [{ tag: 'Designer', domains: 'studio.test' }] })).body;
    expect(saved.rules).toEqual([{ tag: 'Designer', addresses: [], domains: ['studio.test'], keywords: [] }]);
    expect(await ids('Designer')).toEqual(['t3']);
    expect((await json('/inbox/status')).body.tags.map((t: any) => t.tag)).toContain('Designer');
  });

  it('a tag added or removed by hand stays with the thread, and a hand-made tag can be filtered', async () => {
    let r = await json('/inbox/threads/t1/tags', 'PUT', { auto: ['Manufacturer'], tags: ['Manufacturer', 'Urgent'] });
    expect(r.body.tags).toEqual(['Manufacturer', 'Urgent']);
    r = await json('/inbox/threads/t2/tags', 'PUT', { auto: ['Customer'], tags: [] });
    const list = (await json('/inbox/threads')).body.threads;
    expect(list.find((t: any) => t.id === 't1').tags).toEqual(['Manufacturer', 'Urgent']);
    expect(list.find((t: any) => t.id === 't2').tags).toEqual([]);
    expect((await json('/inbox/threads?tag=Urgent')).body.threads.map((t: any) => t.id)).toEqual(['t1']);
    // the removed tag no longer finds it
    expect((await json('/inbox/threads?tag=Customer')).body.threads.map((t: any) => t.id)).toEqual([]);
    expect((await json('/inbox/status')).body.tags.map((t: any) => t.tag)).toContain('Urgent');
  });

  it('opens a thread with its messages, linked records and attachments, and marks it read in Gmail', async () => {
    const t = (await json('/inbox/threads/t1')).body;
    expect(t.messages).toHaveLength(1);
    expect(t.messages[0]).toMatchObject({ from: { name: 'Ana Lima', email: 'ana@lumilabs.test' }, text: 'Tracking inside.', attachments: [{ id: 'att1', name: 'COA.pdf' }] });
    expect(t.records).toEqual([expect.objectContaining({ name: 'Lumi Labs', tag: 'Manufacturer', collection: 'manufacturers' })]);
    expect(state.threads[0].labels).not.toContain('UNREAD');
    const a = await call(env, '/inbox/messages/m1/attachments/att1?name=COA.pdf', { cookie: admin.cookie });
    expect(a.status).toBe(200);
    expect(a.headers.get('content-disposition')).toBe('attachment; filename="COA.pdf"');
    expect(await a.text()).toBe('%PDF-1.4 test');
    expect((await json('/inbox/threads/nope')).status).toBe(404);
  });

  it('stars and unstars in Gmail itself, and never sends, trashes or deletes', async () => {
    expect((await json('/inbox/threads/t2/star', 'POST', { starred: true })).body).toEqual({ ok: true, starred: true });
    expect(state.threads[1].labels).toContain('STARRED');
    expect((await json('/inbox/threads?view=starred')).body.threads.map((t: any) => t.id)).toEqual(['t2', 't3']);
    await json('/inbox/threads/t2/star', 'POST', { starred: false });
    expect(state.threads[1].labels).not.toContain('STARRED');
    const writes = g.calls.filter(c => c.method !== 'GET');
    expect(writes.every(c => /\/threads\/[^/]+\/modify$/.test(c.path))).toBe(true);
    expect(writes.flatMap(c => [...(c.body.addLabelIds || []), ...(c.body.removeLabelIds || [])]).every((l: string) => l === 'STARRED' || l === 'UNREAD')).toBe(true);
    expect(g.calls.some(c => /messages\/send|trash|delete|drafts/.test(c.path))).toBe(false);
  });

  it('lists your contacts: people you email with and the records’ contacts, tagged', async () => {
    const list = (await json('/inbox/contacts')).body;
    const by = (e: string) => list.find((c: any) => c.email === e);
    expect(by('ana@lumilabs.test')).toMatchObject({ name: 'Ana Lima', tags: ['Manufacturer'], record: { collection: 'manufacturers' } });
    expect(by('lee@studio.test')).toMatchObject({ name: 'Lee', tags: ['Designer'], record: null });
    expect(by('shopper@gmail.com')).toMatchObject({ tags: ['Customer'], mailbox: 'hello@asani.test' });
    expect(by('jo@press.test')).toMatchObject({ tags: ['PR'], record: { collection: 'creators' } });
    expect(list.some((c: any) => c.email === 'me@asani.test' || c.email === 'hello@asani.test')).toBe(false);
  });

  it('you can rename a mailbox or add an alias by hand', async () => {
    await json('/inbox/prefs', 'PUT', { mailboxes: [{ address: 'me@asani.test', label: 'Mariam', primary: true }, { address: 'hello@asani.test', label: 'Customers' }, { address: 'bad' }] });
    expect((await json('/inbox/status')).body.mailboxes.map((m: any) => m.label)).toEqual(['Mariam', 'Customers']);
  });

  it('connecting Gmail asks Google for the Gmail permission on top of the calendar', async () => {
    const r = await call(env, '/auth/google?consent=1&gmail=1', {});
    const url = new URL(r.headers.get('location')!);
    expect(url.searchParams.get('scope')).toContain('https://www.googleapis.com/auth/gmail.modify');
    expect(url.searchParams.get('scope')).toContain('calendar.events');
    expect(url.searchParams.get('include_granted_scopes')).toBe('true');
    const plain = new URL((await call(env, '/auth/google', {})).headers.get('location')!);
    expect(plain.searchParams.get('scope')).not.toContain('gmail');
  });
});
