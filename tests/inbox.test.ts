import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildMime, encodeWord, forwardSubject, replyRecipients, replySubject, richToHtml, richToText,
  applyOverrides, autoTags, bodyOf, splitQuoted, cleanRules, withCustomerRule, CUSTOMER_WORDS, mailboxOf, mailboxQuery, inMailbox, overridesFor, parseAddrs, safeEmailHtml, tagQuery, allTags,
  type KnownContact, type Mailbox,
} from '../shared/inbox';
import { setSetting, type Env } from '../functions/_lib/core';
import { call, makeUser, startEnv } from './helpers';
import { mockGmail, type GmailState } from './gmail-mock';

const boxes: Mailbox[] = [{ address: 'me@asani.test', label: 'Main', primary: true }, { address: 'hello@asani.test', label: 'Hello', primary: false }];
const known: KnownContact[] = [
  { email: 'ana@lumilabs.test', name: 'Lumi Labs', tag: 'Manufacturer', collection: 'manufacturers', id: 'm1' },
  { email: 'boxes@gmail.com', name: 'Box Co', tag: 'Packaging', collection: 'manufacturers', id: 'm2' },
  { email: 'jo@press.test', name: 'Jo Press', tag: 'PR', collection: 'creators', id: 'c1' },
];

describe('inbox rules', () => {
  it('an email’s own words are kept apart from the earlier emails quoted underneath', () => {
    expect(splitQuoted({ html: '<div>Love it!</div><div class="gmail_quote gmail_quote_container"><div class="gmail_attr">On Fri, Eimear wrote:</div><blockquote>old</blockquote></div>' }))
      .toEqual({ main: '<div>Love it!</div>', quoted: true });
    expect(splitQuoted({ html: '<p>Thanks</p><div id="appendonsend"></div><hr><b>From:</b> Ana' }).main).toBe('<p>Thanks</p>');
    expect(splitQuoted({ html: '<p>Yes</p><blockquote type="cite">earlier</blockquote>' }).quoted).toBe(true);
    // nothing of its own before the quote (a forward): shown whole
    expect(splitQuoted({ html: '<div class="gmail_quote">all of it</div>' })).toEqual({ main: '<div class="gmail_quote">all of it</div>', quoted: false });
    expect(splitQuoted({ html: '<p>Just a note</p>' }).quoted).toBe(false);
    const t = splitQuoted({ text: 'Sounds good.\n\nOn Fri, 19 Dec 2026 at 10:00, Eimear Coffey\n<eimear@coffey.test> wrote:\n> Shall we?' });
    expect(t.quoted).toBe(true); expect(t.main).toContain('Sounds good.'); expect(t.main).not.toContain('Shall we');
    expect(splitQuoted({ text: 'Fine\n-----Original Message-----\nFrom: x' }).main).not.toContain('Original');
    expect(splitQuoted({ text: 'No quote here' }).quoted).toBe(false);
  });

  it('reads address headers with names, quotes and commas', () => {
    expect(parseAddrs('"Lima, Ana" <Ana@LumiLabs.test>, bob@x.test')).toEqual([{ name: 'Lima, Ana', email: 'ana@lumilabs.test' }, { name: null, email: 'bob@x.test' }]);
    expect(parseAddrs('')).toEqual([]);
  });

  it('tells the alias apart from the main address by who the email was sent to', () => {
    expect(mailboxOf([{ name: null, email: 'hello@asani.test' }], boxes)).toBe('hello@asani.test');
    expect(mailboxOf([{ name: null, email: 'me@asani.test' }], boxes)).toBe('me@asani.test');
    expect(mailboxQuery('hello@asani.test', boxes)).toBe('{to:hello@asani.test cc:hello@asani.test deliveredto:hello@asani.test}');
    // Main isn't a "minus hello@" Gmail search (that dropped conversations that also came to you): it's sorted per thread
    expect(mailboxQuery('me@asani.test', boxes)).toBe('');
    const th = (to: string[], cc: string[] = []) => ({ addressed: [...to, ...cc], to: [...to, ...cc].map(email => ({ name: null, email })) });
    expect(inMailbox(th(['me@asani.test']), 'me@asani.test', boxes)).toBe(true);
    expect(inMailbox(th(['hello@asani.test']), 'me@asani.test', boxes)).toBe(false);                       // purely for hello@
    expect(inMailbox(th(['hello@asani.test'], ['me@asani.test']), 'me@asani.test', boxes)).toBe(true);     // to both: in both
    expect(inMailbox(th(['hello@asani.test'], ['me@asani.test']), 'hello@asani.test', boxes)).toBe(true);
    expect(inMailbox(th(['list@news.test']), 'me@asani.test', boxes)).toBe(true);                         // newsletters, Bcc
    expect(inMailbox(th(['me@asani.test']), 'hello@asani.test', boxes)).toBe(false);
    expect(mailboxQuery(null, boxes)).toBe('');
  });

  it('tags threads from the records: the supplier, their colleagues on the same company domain, but not everyone on Gmail', () => {
    const t = (from: string, to = 'me@asani.test', subject = 'Hi') => autoTags({ from: [{ name: null, email: from }], to: [{ name: null, email: to }], subject, mailbox: mailboxOf([{ name: null, email: to }], boxes), self: ['me@asani.test', 'hello@asani.test'] }, known, [], boxes);
    expect(t('ana@lumilabs.test')).toEqual(['Manufacturer']);
    expect(t('sam@lumilabs.test')).toEqual(['Manufacturer']);           // a colleague at the same company
    expect(t('boxes@gmail.com')).toEqual(['Packaging']);
    expect(t('someone@gmail.com')).toEqual([]);                         // sharing gmail.com means nothing
    expect(t('jo@press.test')).toEqual(['PR']);
    // mail to the alias isn't a customer just for arriving there
    expect(t('shopper@gmail.com', 'hello@asani.test')).toEqual([]);
    expect(t('ana@lumilabs.test', 'hello@asani.test')).toEqual(['Manufacturer']);
  });

  it('Customer is tagged only when the email uses one of its words, as whole words, and never for people in the records', () => {
    const rules = withCustomerRule([]);
    expect(rules).toEqual([{ tag: 'Customer', addresses: [], domains: [], keywords: CUSTOMER_WORDS }]);
    expect(withCustomerRule(cleanRules([{ tag: 'customer', keywords: '' }]))).toEqual([{ tag: 'customer', colour: undefined, addresses: [], domains: [], keywords: [] }]);
    const t = (from: string, subject: string, snippet = '', rs = rules) => autoTags({ from: [{ name: null, email: from }], to: [{ name: null, email: 'hello@asani.test' }], subject, snippet, mailbox: 'hello@asani.test', self: ['me@asani.test', 'hello@asani.test'] }, known, rs, boxes);
    expect(t('shopper@gmail.com', 'Where is my order?')).toEqual(['Customer']);
    expect(t('shopper@gmail.com', 'Quick question', 'Hi, my parcel arrived DAMAGED and I’d like a refund')).toEqual(['Customer']);
    expect(t('shopper@gmail.com', 'Can I cancel my subscription?')).toEqual(['Customer']);   // a phrase
    expect(t('shopper@gmail.com', 'Wholesale enquiry', 'We run a boutique in Leeds')).toEqual([]);
    expect(t('shopper@gmail.com', 'Love the border on your box')).toEqual([]);             // "border" isn't "order"
    expect(t('shopper@gmail.com', 'Hello')).toEqual([]);
    // a supplier writing about an order is still a supplier
    expect(t('ana@lumilabs.test', 'Your order is ready to ship')).toEqual(['Manufacturer']);
    // with its words cleared, nobody is tagged Customer
    expect(t('shopper@gmail.com', 'Where is my order?', '', cleanRules([{ tag: 'Customer', keywords: [] }]))).toEqual([]);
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
    expect(tagQuery('Designer', known, rules, boxes)).toBe('{from:studio.test to:studio.test "artwork"}');
    expect(tagQuery('Customer', known, withCustomerRule([]), boxes)).toBe('{' + CUSTOMER_WORDS.map(w => `"${w}"`).join(' ') + '}');
    expect(tagQuery('Customer', known, rules, boxes)).toBeNull();
    expect(tagQuery('Nothing', known, rules, boxes)).toBeNull();
    expect(allTags(known, withCustomerRule(rules), ['Urgent']).map(t => [t.tag, t.source])).toEqual([['Manufacturer', 'records'], ['Packaging', 'records'], ['PR', 'records'], ['Designer', 'rule'], ['Customer', 'rule'], ['Urgent', 'manual']]);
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

describe('writing emails', () => {
  it('what you write becomes email HTML with bold, italics, lists and links, and plain text without the marks', () => {
    const t = 'Hi Ana,\n\nThe **V3** looks *great*. Next:\n- Three shades\n- Samples by Feb\n\nSee https://asani.test/specs.\n<script>';
    expect(richToHtml(t)).toBe('<p style="margin:0 0 12px">Hi Ana,</p><p style="margin:0 0 12px">The <b>V3</b> looks <i>great</i>. Next:</p>'
      + '<ul style="margin:0 0 12px;padding-left:22px"><li>Three shades</li><li>Samples by Feb</li></ul>'
      + '<p style="margin:0 0 12px">See <a href="https://asani.test/specs">https://asani.test/specs</a>.<br>&lt;script&gt;</p>');
    expect(richToText('The **V3** looks *great*\n• one')).toBe('The V3 looks great\n- one');
  });

  it('Re: and Fwd: are added once, never stacked', () => {
    expect(replySubject('Samples')).toBe('Re: Samples');
    expect(replySubject('RE: Samples')).toBe('RE: Samples');
    expect(forwardSubject('Re: Samples')).toBe('Fwd: Re: Samples');
    expect(forwardSubject('Fwd: Samples')).toBe('Fwd: Samples');
  });

  it('a reply goes to whoever wrote last; reply all adds everyone else, never you', () => {
    const a = (email: string) => ({ name: null, email });
    const msgs = [
      { from: a('ana@lumi.test'), to: [a('me@asani.test'), a('sam@lumi.test')], cc: [a('ops@lumi.test')] },
      { from: a('me@asani.test'), to: [a('ana@lumi.test')], cc: [] },
    ];
    const self = ['me@asani.test', 'hello@asani.test'];
    expect(replyRecipients(msgs, self, false)).toEqual({ to: [a('ana@lumi.test')], cc: [] });
    expect(replyRecipients(msgs, self, true)).toEqual({ to: [a('ana@lumi.test')], cc: [a('sam@lumi.test'), a('ops@lumi.test')] });
    // if you wrote last on your own thread, the reply goes to who you wrote to
    expect(replyRecipients([{ from: a('me@asani.test'), to: [a('jo@press.test')], cc: [] }], self, false).to).toEqual([a('jo@press.test')]);
  });

  it('builds a proper email: UTF-8 subject and name, HTML and text parts, thread headers and attachments', () => {
    const raw = buildMime({ from: 'hello@asani.test', fromName: 'Aṣani', to: ['ana@lumi.test'], cc: ['sam@lumi.test'], bcc: ['me@asani.test'], subject: 'Café samples\r\nBcc: evil@x.test',
      html: '<p>Hi</p>', text: 'Hi', inReplyTo: '<m1@mail.test>', references: '<m0@mail.test>', boundary: 'B',
      attachments: [{ name: 'COA.pdf', mime: 'application/pdf', bytes: new TextEncoder().encode('%PDF') }] });
    const [head, ...rest] = raw.split('\r\n\r\n');
    expect(head.split('\r\n')).toEqual([
      `From: ${encodeWord('Aṣani')} <hello@asani.test>`, 'To: ana@lumi.test', 'Cc: sam@lumi.test', 'Bcc: me@asani.test',
      `Subject: ${encodeWord('Café samples Bcc: evil@x.test')}`, 'In-Reply-To: <m1@mail.test>', 'References: <m0@mail.test> <m1@mail.test>',
      'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary="mix_B"']);
    const body = rest.join('\r\n\r\n');
    expect(body).toContain('Content-Type: text/plain; charset="UTF-8"');
    expect(body).toContain(Buffer.from('<p>Hi</p>').toString('base64'));
    expect(body).toContain('Content-Disposition: attachment; filename="COA.pdf"');
    expect(body).toContain(Buffer.from('%PDF').toString('base64'));
    expect(encodeWord('Plain')).toBe('Plain');
    expect(Buffer.from(encodeWord('Aṣani').slice(10, -2), 'base64').toString()).toBe('Aṣani');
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

  it('no email goes missing when Gmail turns away a burst of requests: they are tried again, a few at a time', async () => {
    const keep = state.threads;
    state.threads = [...keep, ...Array.from({ length: 17 }, (_, i) => ({ id: 'bulk' + i, labels: ['INBOX'], messages: [{ id: 'bm' + i, from: `p${i}@shop.test`, to: 'me@asani.test', subject: 'Hello ' + i, date: ago(100 + i), text: 'Hi' }] }))];
    state.maxConcurrent = 3;
    try {
      const before = g.rejected();
      const { body } = await json('/inbox/threads');
      expect(g.rejected()).toBeGreaterThan(before);      // Gmail did say "too many at once"...
      expect(body.threads).toHaveLength(20);              // ...and still every email on the page arrived
      expect(body.failed).toBe(0);
      // one Gmail won't give at all is counted, not quietly dropped
      state.maxConcurrent = undefined; state.broken = ['bulk3'];
      const again = (await json('/inbox/threads')).body;
      expect(again.failed).toBe(1);
      expect(again.threads.map((t: any) => t.id)).not.toContain('bulk3');
      expect(again.threads).toHaveLength(19);
    } finally { state.threads = keep; state.maxConcurrent = undefined; state.broken = undefined; }
  });

  it('the regular sync asks Gmail whether anything changed: the counter moves with new mail and changes', async () => {
    const a = (await json('/inbox/changes')).body;
    expect(a.historyId).toMatch(/^\d+$/);
    expect((await json('/inbox/changes')).body.historyId).toBe(a.historyId);
    state.threads.push({ id: 'new1', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'nm1', from: 'x@new.test', to: 'me@asani.test', subject: 'Just arrived', date: ago(0), text: 'Hi' }] });
    const b = (await json('/inbox/changes')).body;
    expect(b.historyId).not.toBe(a.historyId);
    expect((await json('/inbox/threads')).body.threads[0].id).toBe('new1');
    state.threads.pop();
    expect((await json('/inbox/changes', 'GET', undefined, other.cookie)).status).toBe(409);
  });

  it('Main shows everything that came to you, including conversations that also involved hello@, however busy hello@ is', async () => {
    const keep = state.threads;
    state.threads = [...keep,
      // a customer who wrote to hello@ and copied you in
      { id: 'both', labels: ['INBOX'], messages: [{ id: 'bo1', from: 'Kemi <kemi@shop.test>', to: 'hello@asani.test', cc: 'me@asani.test', subject: 'Stockist question', date: ago(1), text: 'Hi both' }] },
      // a conversation that started at hello@ and carried on with you directly
      { id: 'moved', labels: ['INBOX'], messages: [
        { id: 'mv1', from: 'Dee <dee@studio.test>', to: 'hello@asani.test', subject: 'Collab', date: ago(9), text: 'Hello' },
        { id: 'mv2', from: 'Dee <dee@studio.test>', to: 'me@asani.test', subject: 'Re: Collab', date: ago(8), text: 'Writing to you directly' }] },
      // 40 newer emails only for hello@, pushing an email to you off Gmail's first page
      ...Array.from({ length: 40 }, (_, i) => ({ id: 'h' + i, labels: ['INBOX'], messages: [{ id: 'hm' + i, from: `c${i}@shop.test`, to: 'hello@asani.test', subject: 'Hi ' + i, date: ago(0.5 + i / 100), text: 'Hi' }] })),
      { id: 'mine', labels: ['INBOX'], messages: [{ id: 'mn1', from: 'Ana <ana@lumilabs.test>', to: 'me@asani.test', subject: 'Invoice 88', date: ago(1.5), text: 'Attached' }] },
    ];
    try {
      const main = (await json('/inbox/threads?mailbox=me@asani.test')).body.threads.map((t: any) => t.id);
      expect(main).toEqual(expect.arrayContaining(['both', 'moved', 'mine', 't1', 't3']));
      expect(main.some((id: string) => /^h\d+$/.test(id) || id === 't2')).toBe(false);
      // Gmail is never asked for "minus hello@"
      expect(g.calls.filter(c => c.path === '/threads').every(c => !/-to:|-cc:/.test(c.query.q || ''))).toBe(true);
      // and the conversations that involved hello@ are in Hello too
      const inHello = async (q: string) => (await json('/inbox/threads?mailbox=hello@asani.test&q=' + q)).body.threads.map((t: any) => t.id);
      expect(await inHello('Stockist')).toEqual(['both']);
      expect(await inHello('Collab')).toEqual(['moved']);
      expect(await inHello('Invoice')).toEqual([]);
    } finally { state.threads = keep; }
  });

  it('the Inbox shows every email you’ve received: starred ones Gmail has moved out of its inbox, archived and labelled ones too', async () => {
    const keep = state.threads;
    state.threads = [...keep,
      { id: 'starOut', labels: ['STARRED'], messages: [{ id: 'so1', from: 'Ana <ana@lumilabs.test>', to: 'me@asani.test', subject: 'Final formula sign-off', date: ago(4), text: 'Signed' }] },
      { id: 'archived', labels: ['Label_7'], messages: [{ id: 'ar1', from: 'Bank <alerts@bank.test>', to: 'me@asani.test', subject: 'Statement ready', date: ago(6), text: 'Hi' }] },
      // a long starred conversation you've replied in, with your reply last (as in "contact 42")
      { id: 'longStar', labels: ['STARRED', 'SENT'], messages: Array.from({ length: 12 }, (_, i) => i % 2
        ? { id: 'ls' + i, from: 'Mariam <me@asani.test>', to: 'anne@factory.test', subject: 'Re: Body Cream', date: ago(30 - i), text: 'Thanks Anne' }
        : { id: 'ls' + i, from: 'Anne <anne@factory.test>', to: 'me@asani.test', subject: i ? 'Re: Body Cream' : 'Body Cream', date: ago(30 - i), text: 'Hi Mariam' }) },
      // a long starred conversation with one message you once deleted: Gmail applies "-in:trash" to the whole
      // conversation, so it must never be asked for
      { id: 'binnedOne', labels: [], messages: Array.from({ length: 8 }, (_, i) => ({ id: 'bo' + i, labels: i === 3 ? ['TRASH'] : ['INBOX', 'STARRED'],
        from: i % 2 ? 'Mariam <me@asani.test>' : 'Eimear <eimear@agency.test>', to: i % 2 ? 'eimear@agency.test' : 'me@asani.test', subject: 'Asani', date: ago(40 - i), text: 'Call on Wednesday' })) },
      // a conversation you started and they answered
      { id: 'answered', labels: ['SENT'], messages: [
        { id: 'an1', from: 'me@asani.test', to: 'jo@press.test', subject: 'Samples', date: ago(10), text: 'Shall I send some?' },
        { id: 'an2', from: 'Jo <jo@press.test>', to: 'me@asani.test', subject: 'Re: Samples', date: ago(7), text: 'Yes please' }] },
    ];
    try {
      const ids = async (q = '') => (await json('/inbox/threads' + q)).body.threads.map((t: any) => t.id);
      const inbox = await ids();
      expect(inbox).toEqual(expect.arrayContaining(['starOut', 'archived', 'answered', 'longStar', 'binnedOne', 't1', 't2', 't3']));
      expect(await ids('?view=all')).toContain('binnedOne');
      // no minus at all in the Inbox and All mail searches: Gmail would drop whole conversations
      expect(g.calls.filter(c => c.path === '/threads' && !/in:trash|in:sent|is:unread/.test(c.query.q || '')).every(c => !/(^|[\s{])-/.test(c.query.q || ''))).toBe(true);
      // everything in Favourites is in the Inbox too
      const favs = await ids('?view=starred');
      const all = await ids();
      expect(favs.filter((f: string) => !all.includes(f))).toEqual([]);
      expect(inbox).not.toContain('t4');                                    // only things you sent: that's Sent
      expect(await ids('?mailbox=me@asani.test')).toEqual(expect.arrayContaining(['starOut', 'archived', 'answered', 'longStar']));
      expect(await ids('?view=starred')).toEqual(expect.arrayContaining(['starOut', 't3']));
      expect(await ids('?view=sent')).toEqual(expect.arrayContaining(['t4', 'answered']));
    } finally { state.threads = keep; }
  });

  it('your favourite people’s unread emails sit at the top of the Inbox as top priority, however far down they’d be', async () => {
    const keep = state.threads;
    // seventy newer emails, so the favourite's one is well past the first pages
    const filler = Array.from({ length: 70 }, (_, i) => ({ id: 'f' + i, labels: ['INBOX'], messages: [{ id: 'fm' + i, from: `News ${i} <n${i}@news.test>`, to: 'me@asani.test', subject: 'News ' + i, date: ago(0.5 + i * 0.01), text: 'x' }] }));
    state.threads = [...keep, ...filler,
      { id: 'favOld', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'fo1', from: 'Lee <lee@studio.test>', to: 'me@asani.test', subject: 'Proofs', date: ago(20), text: 'New proofs' }] }];
    const list = async (qs = '') => (await json('/inbox/threads' + qs)).body.threads as any[];
    try {
      // Lee became a favourite because their conversation was starred in Gmail
      expect((await json('/inbox/contacts')).body.find((c: any) => c.email === 'lee@studio.test').favourite).toBe(true);
      g.calls.length = 0;
      let r = await list();
      expect(r[0]).toMatchObject({ id: 'favOld', priority: true });
      expect(r.filter(t => t.priority).map(t => t.id)).toEqual(['favOld']);
      expect(r.slice(1, 4).map(t => t.id)).toEqual(['f0', 'f1', 'f2']);     // the rest newest first
      // the Inbox itself sends Gmail no search words at all
      expect(g.calls.some(c => c.path === '/threads' && !c.query.q)).toBe(true);
      // in the main mailbox too, but not in the alias's
      expect((await list('?mailbox=me@asani.test'))[0].id).toBe('favOld');
      expect((await list('?mailbox=hello@asani.test')).some(t => t.id === 'favOld')).toBe(false);
      // once read it takes its place by date again
      state.threads.at(-1)!.labels = ['INBOX'];
      expect((await list()).some(t => t.priority)).toBe(false);
      // making someone a favourite from Contacts
      expect((await json('/inbox/contacts/favourite', 'PUT', { email: 'N3@news.test', name: 'News 3', on: true })).body).toEqual({ ok: true, email: 'n3@news.test', favourite: true });
      state.threads.find(t => t.id === 'f3')!.labels = ['INBOX', 'UNREAD'];
      r = await list();
      expect(r[0]).toMatchObject({ id: 'f3', priority: true });
      await json('/inbox/contacts/favourite', 'PUT', { email: 'n3@news.test', on: false });
      expect((await list()).some(t => t.priority)).toBe(false);
      expect((await json('/inbox/contacts/favourite', 'PUT', { email: 'nope', on: true })).status).toBe(400);
    } finally { state.threads = keep; }
  });

  it('Priority inbox on Home: unread mail from favourites, then starred, then Gmail’s Important, never read or ordinary mail', async () => {
    // favourites are first made from your starred conversations once; done here before the new mail arrives (Lee is one)
    expect((await json('/inbox/contacts')).body.find((c: any) => c.email === 'lee@studio.test').favourite).toBe(true);
    const keep = state.threads;
    state.threads = [...keep,
      { id: 'pImp', labels: ['INBOX', 'UNREAD', 'IMPORTANT'], messages: [{ id: 'pi1', from: 'Bank <alerts@bank.test>', to: 'me@asani.test', subject: 'Payment received', date: ago(1), text: 'You were paid.' }] },
      { id: 'pStar', labels: ['INBOX', 'UNREAD', 'STARRED'], messages: [{ id: 'ps1', from: 'Rae <rae@shop.test>', to: 'hello@asani.test', deliveredTo: 'me@asani.test', subject: 'Wholesale order', date: ago(3), text: 'Twelve units please.' }] },
      { id: 'pTop', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'pt1', from: 'Lee <lee@studio.test>', to: 'me@asani.test', subject: 'Final proofs', date: ago(6), text: 'Ready to print.' }] },
      { id: 'pRead', labels: ['INBOX', 'IMPORTANT'], messages: [{ id: 'pr1', from: 'Bank <alerts@bank.test>', to: 'me@asani.test', subject: 'Statement', date: ago(0.5), text: 'Read already.' }] },
      { id: 'pMine', labels: ['SENT', 'UNREAD', 'IMPORTANT'], messages: [{ id: 'pm1', from: 'me@asani.test', to: 'ana@lumilabs.test', subject: 'Note to self', date: ago(0.2), text: 'Mine.' }] }];
    try {
      const r = await json('/inbox/priority');
      expect(r.status).toBe(200);
      expect(r.body.connected).toBe(true);
      // t1 (unread, but from nobody special) is left out; so are read mail and mail you sent
      expect(r.body.items.map((i: any) => [i.id, i.priority, i.from.name, i.subject])).toEqual([
        ['pTop', 'top', 'Lee', 'Final proofs'], ['pStar', 'starred', 'Rae', 'Wholesale order'], ['pImp', 'important', 'Bank', 'Payment received']]);
      expect(r.body.items[1].mailbox).toBe('hello@asani.test');
      // within a level, newest first
      state.threads.push({ id: 'pStar2', labels: ['INBOX', 'UNREAD', 'STARRED'], messages: [{ id: 'ps2', from: 'Kit <kit@box.test>', to: 'me@asani.test', subject: 'Packaging quote', date: ago(2), text: 'Quote attached.' }] });
      expect((await json('/inbox/priority')).body.items.map((i: any) => i.id + ':' + i.priority)).toEqual(['pTop:top', 'pStar2:starred', 'pStar:starred', 'pImp:important']);
      // only reading: nothing is marked read by looking
      expect(g.calls.some(c => c.method === 'POST')).toBe(false);
      // someone without Gmail connected is told so
      expect((await json('/inbox/priority', 'GET', undefined, other.cookie)).body).toMatchObject({ connected: false, items: [] });
    } finally { state.threads = keep; }
  });

  it('new mail becomes a notification in the bell, and goes once it’s read', async () => {
    const before = state.threads.map(t => ({ ...t, labels: [...t.labels] }));
    state.threads.push({ id: 'fresh', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'fr1', from: 'Nadia Khan <nadia@shop.test>', to: 'hello@asani.test', subject: 'Restock date?', date: ago(0.1), text: 'When?' }] });
    try {
      let mail = (await json('/notifications/mail')).body.items;
      const n = mail.find((i: any) => i.key === 'mfresh:fr1');
      expect(n).toMatchObject({ kind: 'mail', title: 'New email from Nadia Khan: “Restock date?”', link: '/inbox?t=fresh', read: false });
      expect(mail.some((i: any) => i.link === '/inbox?t=t3')).toBe(false);   // already read
      expect((await json('/notifications')).body.items.some((i: any) => i.key === 'mfresh:fr1')).toBe(true);
      // a second email in the same conversation is a new alert
      state.threads.at(-1)!.messages.push({ id: 'fr2', from: 'Nadia Khan <nadia@shop.test>', to: 'hello@asani.test', subject: 'Re: Restock date?', date: ago(0.05), text: 'Also…' });
      mail = (await json('/notifications/mail')).body.items;
      expect(mail.map((i: any) => i.key)).toContain('mfresh:fr2');
      // read it and it goes
      await json('/inbox/threads/fresh/read', 'POST', {});
      mail = (await json('/notifications/mail')).body.items;
      expect(mail.some((i: any) => i.key.startsWith('mfresh'))).toBe(false);
      // someone without Gmail connected gets none, and it can be turned off
      expect((await json('/notifications/mail', 'GET', undefined, other.cookie)).body.items).toEqual([]);
    } finally { state.threads = before; }
  });

  it('the tags in the sidebar keep the order you put them in', async () => {
    const order = (await json('/inbox/status')).body.tags.map((t: any) => t.tag);
    const want = [...order].reverse();
    const saved = (await json('/inbox/prefs', 'PUT', { tagOrder: want })).body;
    expect(saved.tagOrder).toEqual(want);
    const s = (await json('/inbox/status')).body;
    expect(s.tags.map((t: any) => t.tag)).toEqual(want);
    // saving rules keeps the order
    await json('/inbox/prefs', 'PUT', { rules: s.rules });
    expect((await json('/inbox/status')).body.tags.map((t: any) => t.tag)).toEqual(want);
    await json('/inbox/prefs', 'PUT', { tagOrder: [] });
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
    // the Customer words are kept alongside your own tags
    expect(saved.rules).toEqual([{ tag: 'Designer', addresses: [], domains: ['studio.test'], keywords: [] }, { tag: 'Customer', addresses: [], domains: [], keywords: CUSTOMER_WORDS }]);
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

  it('opens a thread with its messages, linked records and attachments; reading it marks it read in Gmail', async () => {
    const t = (await json('/inbox/threads/t1')).body;
    // loading an email (as the pointer rests on it) doesn't read it; opening it does
    expect(t.unread).toBe(true);
    expect(state.threads[0].labels).toContain('UNREAD');
    expect((await json('/inbox/threads/t1/read', 'POST', {})).body).toEqual({ ok: true });
    expect(t.messages).toHaveLength(1);
    expect(t.messages[0]).toMatchObject({ from: { name: 'Ana Lima', email: 'ana@lumilabs.test' }, text: 'Tracking inside.', attachments: [{ id: 'att1', name: 'COA.pdf' }] });
    expect(t.records).toEqual([expect.objectContaining({ name: 'Lumi Labs', tag: 'Manufacturer', collection: 'manufacturers' })]);
    expect(state.threads[0].labels).not.toContain('UNREAD');
    const a = await call(env, '/inbox/messages/m1/attachments/att1?name=COA.pdf', { cookie: admin.cookie });
    expect(a.status).toBe(200);
    // a download, labelled with what the file really is (so a phone offers the right apps)
    expect(a.headers.get('content-disposition')).toBe(`attachment; filename="COA.pdf"; filename*=UTF-8''COA.pdf`);
    expect(a.headers.get('content-type')).toBe('application/pdf');
    expect(await a.text()).toBe('%PDF-1.4 test');
    // opened in the app's viewer: shown in place
    const v = await call(env, '/inbox/messages/m1/attachments/att1?name=COA.pdf&view=1', { cookie: admin.cookie });
    expect(v.headers.get('content-disposition')).toMatch(/^inline;/);
    expect(v.headers.get('content-type')).toBe('application/pdf');
    expect(v.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await json('/inbox/threads/nope')).status).toBe(404);
  });

  it('attachments: pictures are shown in the app only when their bytes say they are pictures, never by the sender’s label', async () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
    state.threads.push({ id: 'tatt', labels: ['INBOX'], messages: [{ id: 'matt', from: 'Ana <ana@lumilabs.test>', to: 'me@asani.test', subject: 'Photos', date: ago(1), text: 'See attached.',
      attachments: [{ id: 'pic', name: 'lifestyle.jpg', mime: 'image/jpeg', data: jpeg },
        { id: 'fake', name: 'invoice.jpg', mime: 'image/jpeg', data: '<html><script>alert(1)</script></html>' },
        { id: 'zip', name: 'Artwork.zip', mime: 'application/zip', data: 'PK\u0003\u0004' }] }] });
    try {
      const get = (att: string, q = '') => call(env, `/inbox/messages/matt/attachments/${att}?name=x${q}`, { cookie: admin.cookie });
      const pic = await get('pic', '&view=1');
      expect(pic.headers.get('content-type')).toBe('image/jpeg');
      expect(pic.headers.get('content-disposition')).toMatch(/^inline;/);
      expect(pic.headers.get('content-security-policy')).toContain('sandbox');
      expect(new Uint8Array(await pic.arrayBuffer())).toEqual(jpeg);
      // labelled a JPG but isn't one: never shown, only downloaded, as plain bytes
      const fake = await get('fake', '&view=1');
      expect(fake.headers.get('content-type')).toBe('application/octet-stream');
      expect(fake.headers.get('content-disposition')).toMatch(/^attachment;/);
      expect((await get('zip', '&view=1')).headers.get('content-disposition')).toMatch(/^attachment;/);
      expect((await get('pic')).headers.get('content-disposition')).toMatch(/^attachment;/);
      // video plays in the app, sent in pieces as iPhone asks for it
      const mp4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
      state.threads.find(t => t.id === 'tatt')!.messages[0].attachments!.push({ id: 'vid', name: 'Unboxing.mp4', mime: 'video/mp4', data: mp4 });
      const whole = await get('vid', '&view=1');
      expect(whole.headers.get('content-type')).toBe('video/mp4');
      expect(whole.headers.get('accept-ranges')).toBe('bytes');
      const part = await call(env, '/inbox/messages/matt/attachments/vid?name=x&view=1', { cookie: admin.cookie, headers: { range: 'bytes=0-1' } });
      expect(part.status).toBe(206);
      expect(part.headers.get('content-range')).toBe(`bytes 0-1/${mp4.length}`);
      expect(new Uint8Array(await part.arrayBuffer())).toEqual(mp4.slice(0, 2));
      const tail = await call(env, '/inbox/messages/matt/attachments/vid?name=x&view=1', { cookie: admin.cookie, headers: { range: 'bytes=20-' } });
      expect(new Uint8Array(await tail.arrayBuffer())).toEqual(mp4.slice(20));
      expect((await call(env, '/inbox/messages/matt/attachments/vid?name=x&view=1', { cookie: admin.cookie, headers: { range: 'bytes=999-' } })).status).toBe(416);
    } finally { state.threads = state.threads.filter(t => t.id !== 'tatt'); }
  });

  it('stars and unstars in Gmail itself, and makes the sender a favourite', async () => {
    expect((await json('/inbox/threads/t2/star', 'POST', { starred: true })).body).toEqual({ ok: true, starred: true, favourites: ['shopper@gmail.com'] });
    expect((await json('/inbox/contacts')).body.find((c: any) => c.email === 'shopper@gmail.com').favourite).toBe(true);
    expect(state.threads[1].labels).toContain('STARRED');
    expect((await json('/inbox/threads?view=starred')).body.threads.map((t: any) => t.id)).toEqual(['t2', 't3']);
    await json('/inbox/threads/t2/star', 'POST', { starred: false });
    expect(state.threads[1].labels).not.toContain('STARRED');
    expect((await json('/inbox/contacts')).body.find((c: any) => c.email === 'shopper@gmail.com').favourite).toBe(false);
    const writes = g.calls.filter(c => c.method !== 'GET');
    expect(writes.every(c => /\/threads\/[^/]+\/modify$/.test(c.path))).toBe(true);
    expect(writes.flatMap(c => [...(c.body.addLabelIds || []), ...(c.body.removeLabelIds || [])]).every((l: string) => l === 'STARRED' || l === 'UNREAD')).toBe(true);
    expect(g.calls.some(c => /trash|delete|drafts/.test(c.path))).toBe(false);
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

  it('deleting moves an email to Deleted (Gmail’s Bin), out of every other list, and restoring brings it back', async () => {
    const ids = async (q: string) => (await json('/inbox/threads?' + q)).body.threads.map((t: any) => t.id);
    expect((await json('/inbox/threads/t3/trash', 'POST', { subject: 'Artwork round 2' })).body).toEqual({ ok: true, deleted: true });
    expect(g.calls.at(-1)).toMatchObject({ method: 'POST', path: '/threads/t3/trash' });
    expect(await ids('view=inbox')).not.toContain('t3');
    expect(await ids('view=starred')).not.toContain('t3');
    expect(await ids('view=all')).not.toContain('t3');
    const bin = (await json('/inbox/threads?view=trash')).body.threads;
    expect(bin.map((t: any) => [t.id, t.trashed])).toEqual([['t3', true]]);
    expect((await json('/inbox/threads/t3')).body.trashed).toBe(true);
    const log = await env.DB.prepare("SELECT summary FROM audit_log WHERE entity_type = 'email' ORDER BY rowid DESC LIMIT 1").first<any>();
    expect(log.summary).toBe('Moved an email to Deleted: “Artwork round 2”');
    expect((await json('/inbox/threads/t3/restore', 'POST', { subject: 'Artwork round 2' })).body).toEqual({ ok: true, deleted: false });
    expect(await ids('view=inbox')).toContain('t3');
    expect(await ids('view=trash')).toEqual([]);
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
  describe('sending', () => {
    const sent = () => state.sent![state.sent!.length - 1];
    // the email's parts, with the base64 ones read back as text
    const decode = (raw: string) => raw.split('\r\n--').map(part => {
      const i = part.indexOf('\r\n\r\n');
      if (i < 0 || !/Content-Transfer-Encoding: base64/i.test(part.slice(0, i))) return part;
      return part.slice(0, i) + '\n' + Buffer.from(part.slice(i + 4).replace(/\r\n/g, ''), 'base64').toString('utf8');
    }).join('\n');
    beforeAll(() => {
      state.sendAs[0] = { ...state.sendAs[0], displayName: 'Mariam Asani' };
      state.sendAs[1] = { ...state.sendAs[1], displayName: 'Aṣani', signature: '<div>Aṣani · hello@asani.test</div>' };
      state.sendAs.push({ sendAsEmail: 'pending@asani.test', verificationStatus: 'pending' });
    });

    it('sends a new email from the hello@ alias, formatted, with its Gmail signature', async () => {
      const r = await json('/inbox/send', 'POST', { from: 'hello@asani.test', to: 'Ana@LumiLabs.test, ', cc: [], subject: 'Restock', body: 'Hi Ana,\n\nCould we order **2,000** units?\n- Cloud Balm\n- Body Glaze' });
      expect(r.status).toBe(200);
      expect(r.body.threadId).toBeTruthy();
      const m = sent();
      expect(m.headers.From).toBe(`${encodeWord('Aṣani')} <hello@asani.test>`);
      expect(m.headers.To).toBe('ana@lumilabs.test');
      expect(m.headers.Subject).toBe('Restock');
      expect(m.threadId).toBeUndefined();
      const text = decode(m.raw);
      expect(text).toContain('Could we order <b>2,000</b> units?');
      expect(text).toContain('<li>Cloud Balm</li>');
      expect(text).toContain('Could we order 2,000 units?');
      expect(text).toContain('<div class="gmail_signature"><div>Aṣani · hello@asani.test</div></div>');
      // it lands in Sent
      expect((await json('/inbox/threads?view=sent')).body.threads.map((t: any) => t.id)).toContain(r.body.threadId);
      // the activity log says who it went to, never what it said
      const log = await env.DB.prepare("SELECT summary FROM audit_log WHERE entity_type = 'email' ORDER BY rowid DESC LIMIT 1").first<any>();
      expect(log.summary).toBe('Sent an email from hello@asani.test to ana@lumilabs.test: “Restock”');
    });

    it('a reply stays in the Gmail thread, quotes the email and keeps its subject', async () => {
      const r = await json('/inbox/send', 'POST', { from: 'hello@asani.test', to: ['shopper@gmail.com'], body: 'So sorry! A new one is on its way.', replyTo: 'm2', signature: false });
      expect(r.body.threadId).toBe('t2');
      const m = sent();
      expect(m.threadId).toBe('t2');
      expect(m.headers['In-Reply-To']).toBe('<m2@mail.test>');
      expect(m.headers.References).toBe('<m2@mail.test>');
      expect(m.headers.Subject).toBe('Re: Where is my order?');
      const text = decode(m.raw);
      expect(text).toContain('wrote:</div><blockquote class="gmail_quote"');
      expect(text).toContain('> Hi!');
      expect(text).not.toContain('gmail_signature');
      expect(state.threads[1].messages).toHaveLength(2);
    });

    it('a forward carries the original email and its attachments, plus your own files', async () => {
      const up = await call(env, '/files', { method: 'POST', cookie: admin.cookie, body: (() => { const f = new FormData(); f.append('file', new File(['spec sheet'], 'spec.txt', { type: 'text/plain' })); return f; })() });
      const file = await up.json() as any;
      const r = await json('/inbox/send', 'POST', { from: 'me@asani.test', to: 'qa@lab.test', body: 'FYI', forward: 'm1', files: [file.id] });
      expect(r.status).toBe(200);
      const m = sent();
      expect(m.headers.Subject).toBe('Fwd: Sample V2 shipped');
      expect(m.headers.From).toBe('"Mariam Asani" <me@asani.test>');
      expect(m.raw).toContain('filename="COA.pdf"');
      expect(m.raw).toContain('filename="spec.txt"');
      expect(m.raw).toContain(Buffer.from('%PDF-1.4 test').toString('base64'));
      expect(decode(m.raw)).toContain('---------- Forwarded message ---------');
      // a file someone else uploaded can't be attached
      const theirs = await call(env, '/files', { method: 'POST', cookie: other.cookie, body: (() => { const f = new FormData(); f.append('file', new File(['x'], 'x.txt', { type: 'text/plain' })); return f; })() });
      const tf = await theirs.json() as any;
      expect((await json('/inbox/send', 'POST', { to: 'qa@lab.test', body: 'x', files: [tf.id] })).status).toBe(400);
    });

    it('checks addresses and only sends from your verified Gmail addresses', async () => {
      const before = state.sent!.length;
      expect((await json('/inbox/send', 'POST', { to: 'not-an-address', body: 'x' })).body.error).toBe('Check this address: not-an-address');
      expect((await json('/inbox/send', 'POST', { to: '', body: 'x' })).body.error).toBe('Add who it’s to.');
      expect((await json('/inbox/send', 'POST', { from: 'someone@else.test', to: 'a@b.test', body: 'x' })).status).toBe(400);
      expect((await json('/inbox/send', 'POST', { from: 'pending@asani.test', to: 'a@b.test', body: 'x' })).status).toBe(400);
      expect((await json('/inbox/send', 'POST', { to: 'a@b.test', body: 'x' }, other.cookie)).status).toBe(409);
      expect(state.sent!.length).toBe(before);
      const s = (await json('/inbox/status')).body;
      expect(s.canSend).toBe(true);
      expect(s.senders.map((x: any) => [x.address, x.signature])).toEqual([['me@asani.test', false], ['hello@asani.test', true]]);
    });

    it('never deletes for good or archives: it only stars, marks read, sends and moves to the Bin', async () => {
      const writes = g.calls.filter(c => c.method !== 'GET');
      expect(writes.every(c => /\/threads\/[^/]+\/(modify|trash|untrash)$/.test(c.path) || c.path === '/messages/send')).toBe(true);
      expect(g.calls.some(c => /delete|batchModify/.test(c.path) || c.method === 'DELETE')).toBe(false);
    });

    describe('drafts, kept in Gmail’s Drafts', () => {
      const draftsNow = () => (state.drafts || []).filter(d => state.threads.some(t => t.messages.some(m => m.id === d.messageId && !(m.labels || []).includes('TRASH'))));
      const msgOf = (id: string) => state.threads.flatMap(t => t.messages).find(m => m.id === id)!;
      let first = '';

      it('saves a half-written email as a Gmail draft, then updates the same draft; nothing is sent', async () => {
        const before = state.sent!.length;
        const save = (extra: any) => json('/inbox/drafts', 'PUT', { mode: 'new', from: 'hello@asani.test', to: ['ana@lumilabs.test', 'ana@lumi'], cc: [], bcc: [], subject: 'Restock plan', body: 'Hi Ana,\n\n**2,000** units', ...extra });
        const r = await save({});
        expect(r.status).toBe(200);
        expect(r.body).toMatchObject({ created: true, draftId: expect.any(String), threadId: expect.any(String) });
        first = r.body.draftId;
        const m = msgOf(r.body.messageId);
        expect(m.labels).toEqual(['DRAFT']);
        expect(m.to).toBe('ana@lumilabs.test');                       // the half-typed address stays out of Gmail's To...
        expect(m.html).toContain('<b>2,000</b> units');
        expect(m.html).toContain('gmail_signature');                   // looks in Gmail as it will when sent
        // ...and is kept in the draft's own copy, so it opens again exactly as it was
        const back = (await json(`/inbox/drafts/${first}`)).body;
        expect(back).toMatchObject({ draftId: first, mode: 'new', from: 'hello@asani.test', to: ['ana@lumilabs.test', 'ana@lumi'], subject: 'Restock plan', body: 'Hi Ana,\n\n**2,000** units', files: [], replyTo: null });
        // saving again updates that draft, not a second one
        const again = await save({ draftId: first, body: 'Hi Ana,\n\n**3,000** units please' });
        expect(again.body).toMatchObject({ draftId: first, created: false });
        expect(draftsNow().length).toBe(1);
        expect((await json(`/inbox/drafts/${first}`)).body.body).toBe('Hi Ana,\n\n**3,000** units please');
        expect(state.sent!.length).toBe(before);
        // it's in Drafts (whichever mailbox is picked), not the Inbox; saving isn't logged
        expect((await json('/inbox/threads?view=drafts')).body.threads.map((t: any) => t.subject)).toEqual(['Restock plan']);
        expect((await json('/inbox/threads?view=drafts&mailbox=me@asani.test')).body.threads).toHaveLength(1);
        expect((await json('/inbox/threads')).body.threads.map((t: any) => t.subject)).not.toContain('Restock plan');
        expect((await env.DB.prepare("SELECT COUNT(*) n FROM audit_log WHERE summary LIKE '%draft%'").first<any>()).n).toBe(0);
        // a draft with nobody to send to yet is fine too
        const blank = await json('/inbox/drafts', 'PUT', { mode: 'new', to: [], subject: '', body: 'Idea for the newsletter' });
        expect(blank.status).toBe(200);
        await json(`/inbox/drafts/${blank.body.draftId}`, 'DELETE');
      });

      it('sending a draft sends that draft (it leaves Drafts and lands in Sent)', async () => {
        const r = await json('/inbox/send', 'POST', { draftId: first, from: 'hello@asani.test', to: ['ana@lumilabs.test'], subject: 'Restock plan', body: 'Final words' });
        expect(r.status).toBe(200);
        const m = sent() as any;
        expect(m.draft).toBe(first);
        expect(decode(m.raw)).toContain('Final words');
        expect(m.raw).not.toContain('X-Asani-Draft');                // the draft's own copy isn't in the email that goes out
        expect(draftsNow().length).toBe(0);
        expect((await json(`/inbox/drafts/${first}`)).status).toBe(404);
        expect((await json('/inbox/threads?view=sent')).body.threads.map((t: any) => t.id)).toContain(r.body.threadId);
      });

      it('a reply draft sits in its conversation, marked as a draft, and is found from there', async () => {
        const r = await json('/inbox/drafts', 'PUT', { mode: 'reply', from: 'hello@asani.test', to: ['shopper@gmail.com'], body: 'Let me check with the courier', replyTo: 'm2' });
        expect(r.body.threadId).toBe('t2');
        expect((await json('/inbox/threads/t2/draft')).body.draftId).toBe(r.body.draftId);
        expect((await json('/inbox/threads/t1/draft')).body.draftId).toBeNull();
        const th = (await json('/inbox/threads/t2')).body;
        expect(th.messages.at(-1)).toMatchObject({ draft: true });
        expect(th.messages.slice(0, -1).every((m: any) => !m.draft)).toBe(true);
        expect((await json(`/inbox/drafts/${r.body.draftId}`)).body).toMatchObject({ mode: 'reply', replyTo: 'm2', body: 'Let me check with the courier' });
        const head = msgOf(r.body.messageId).extra!;
        expect(head['In-Reply-To']).toBe('<m2@mail.test>');
        // sent in the end: a reply in the same conversation
        const s2 = await json('/inbox/send', 'POST', { draftId: r.body.draftId, from: 'hello@asani.test', to: ['shopper@gmail.com'], body: 'On its way', replyTo: 'm2' });
        expect(s2.body.threadId).toBe('t2');
      });

      it('discarding a draft moves it to Deleted for 30 days (never deleted for good), and is logged', async () => {
        const r = await json('/inbox/drafts', 'PUT', { mode: 'new', from: 'me@asani.test', to: ['lee@studio.test'], subject: 'Spare idea', body: 'Maybe later' });
        const d = await json(`/inbox/drafts/${r.body.draftId}`, 'DELETE');
        expect(d.status).toBe(200);
        expect(msgOf(r.body.messageId).labels).toContain('TRASH');
        expect((await json('/inbox/threads?view=drafts')).body.threads.map((t: any) => t.subject)).not.toContain('Spare idea');
        expect((await json('/inbox/threads?view=trash')).body.threads.map((t: any) => t.subject)).toContain('Spare idea');
        const log = await env.DB.prepare("SELECT summary FROM audit_log WHERE entity_type = 'email' ORDER BY rowid DESC LIMIT 1").first<any>();
        expect(log.summary).toBe('Discarded a draft (moved to Deleted): “Spare idea”');
        expect(g.calls.some(c => c.method === 'DELETE')).toBe(false);
      });

      it('a draft written in Gmail opens here: your words, who it’s to, the email it answers, and its attachments', async () => {
        const t3 = state.threads.find(t => t.id === 't3')!;
        t3.messages.push({ id: 'gd1', labels: ['DRAFT'], from: 'me@asani.test', to: 'Lee <lee@studio.test>', subject: 'Re: Artwork round 2', date: ago(1),
          text: 'Round 3 looks perfect.\n\nOn Mon, Lee <lee@studio.test> wrote:\n> See attached.', extra: { 'In-Reply-To': '<m3@mail.test>' },
          attachments: [{ id: 'gda1', name: 'notes.txt', mime: 'text/plain', data: 'tweak the kerning' }] });
        (state.drafts ||= []).push({ id: 'gmail1', messageId: 'gd1' });
        const r = (await json('/inbox/drafts/gmail1')).body;
        expect(r).toMatchObject({ mode: 'reply', replyTo: 'm3', to: ['lee@studio.test'], subject: 'Re: Artwork round 2', body: 'Round 3 looks perfect.', threadId: 't3' });
        // its attachment comes along as your upload, so it stays on the draft when it's saved from here
        expect(r.files).toEqual([{ id: expect.any(String), name: 'notes.txt', size: 17 }]);
        const f = await env.DB.prepare('SELECT name, uploaded_by FROM files WHERE id = ?').bind(r.files[0].id).first<any>();
        expect(f).toEqual({ name: 'notes.txt', uploaded_by: admin.id });
        const saved = await json('/inbox/drafts', 'PUT', { ...r, files: r.files.map((x: any) => x.id), fileInfo: r.files });
        expect(saved.body.created).toBe(false);
        expect(msgOf(saved.body.messageId).attachments!.map(a => a.name)).toEqual(['notes.txt']);
      });

      it('only people who can write from the Inbox can keep drafts', async () => {
        await env.DB.prepare("INSERT OR REPLACE INTO oauth_tokens (user_id, provider, refresh_token, access_token, expires_at, scope) VALUES (?, 'google', 'r1', 'ya29.ok', ?, ?)")
          .bind(other.id, Math.floor(Date.now() / 1000) + 3600, 'openid email https://www.googleapis.com/auth/gmail.modify').run();
        // a role allowed to read the Inbox but not write from it
        await setSetting(env, 'permissions', { viewer: { inbox: ['view'] } });
        try {
          expect((await json('/inbox/drafts', 'PUT', { to: ['a@b.test'], body: 'x' }, other.cookie)).status).toBe(403);
          expect((await json('/inbox/drafts/gmail1', 'GET', undefined, other.cookie)).status).toBe(403);
          expect((await json('/inbox/drafts/gmail1', 'DELETE', undefined, other.cookie)).status).toBe(403);
        } finally { await env.DB.prepare("DELETE FROM oauth_tokens WHERE user_id = ?").bind(other.id).run(); await setSetting(env, 'permissions', null); }
      });
    });
  });
});
