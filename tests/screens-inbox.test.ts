import { readFileSync } from 'node:fs';
// The Inbox in a real browser (Gmail played by tests/gmail-mock.ts). Its own file so it runs alongside screens.test.ts.
import { mockGmail, type GmailState } from './gmail-mock';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { call } from './helpers';
import { docx, pptx, xlsx } from './office-fixtures';
import { adminCookie, adminId, base, browser, env, errors, ids, page, useScreens, visit } from './screens-setup';

useScreens('dist');

describe('Inbox', () => {
  const shots = '/tmp/claude-0/s/796917351034/scratchpad';
  const ago = (h: number) => new Date(Date.now() - h * 3600000).toISOString();
  const state: GmailState = { sendAs: [{ sendAsEmail: 'me@asani.test', isPrimary: true, displayName: 'Mariam' }, { sendAsEmail: 'hello@asani.test', displayName: 'Aṣani', signature: '<div>Aṣani</div>' }], threads: [] };
  // the email's parts, with the base64 ones read back as text
  const decode = (raw: string) => raw.split('\r\n--').map(part => {
    const i = part.indexOf('\r\n\r\n');
    if (i < 0 || !/Content-Transfer-Encoding: base64/i.test(part.slice(0, i))) return part;
    return part.slice(0, i) + '\n' + Buffer.from(part.slice(i + 4).replace(/\r\n/g, ''), 'base64').toString('utf8');
  }).join('\n');
  let g: ReturnType<typeof mockGmail>;
  const json = (path: string, method = 'GET', body?: any) => call(env, path, { method, cookie: adminCookie, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  beforeAll(async () => {
    await json('/admin/integrations/google/keys', 'PUT', { values: { GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'g-secret-1111' } });
    await env.DB.prepare("INSERT OR REPLACE INTO oauth_tokens (user_id, provider, refresh_token, access_token, expires_at, scope) VALUES (?, 'google', 'r1', 'ya29.ok', ?, ?)")
      .bind(adminId, Math.floor(Date.now() / 1000) + 7200, 'openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.modify').run();
    await json('/records/manufacturers', 'POST', { name: 'Petal Formulations', kind: 'manufacturer', email: 'ana@petalform.test' });
    await json('/records/creators', 'POST', { name: 'Jo at Glow Mag', platform: 'press', contact: 'jo@glowmag.test' });
    state.threads = [
      { id: 'th1', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'ms1', from: '"Ana Lima" <ana@petalform.test>', to: 'me@asani.test', subject: 'Cloud Balm V3 samples shipped', date: ago(1),
        html: '<p>Hi Mariam,</p><p>The <b>V3 samples</b> left this morning. The COA is attached.</p><p>Best,<br>Ana</p><script>document.title="x"</script>',
        attachments: [{ id: 'a1', name: 'COA-V3.pdf', mime: 'application/pdf', data: '%PDF-1.4 coa' }] }] },
      { id: 'th2', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'ms2', from: 'Priya Shah <priya.shah@gmail.com>', to: 'hello@asani.test', deliveredTo: 'me@asani.test', subject: 'Question about my order #1043', date: ago(3),
        text: 'Hello! My parcel says delivered but it isn’t here. Could you help?\n\nThanks, Priya' }] },
      { id: 'th3', labels: ['INBOX', 'STARRED'], messages: [
        { id: 'ms3', from: 'Lee Park <lee@northstudio.test>', to: 'me@asani.test', subject: 'Label artwork, round 2', date: ago(28), text: 'New proofs attached, with the foil layer separated.' },
        { id: 'ms4', from: 'Mariam <me@asani.test>', to: 'lee@northstudio.test', subject: 'Re: Label artwork, round 2', date: ago(26), text: 'These are lovely. One note on the back label.' }] },
      { id: 'th4', labels: ['INBOX'], messages: [{ id: 'ms5', from: 'Jo <jo@glowmag.test>', to: 'me@asani.test', subject: 'Feature in the spring issue?', date: ago(50), text: 'We’d love to include the Body Glaze.' }] },
      { id: 'th5', labels: ['INBOX'], messages: [{ id: 'ms6', from: 'Tom <tom@yahoo.com>', to: 'hello@asani.test', subject: 'Wholesale enquiry', date: ago(72), text: 'Do you sell wholesale?' }] },
    ];
    g = mockGmail(state);
  });
  afterAll(async () => {
    g?.restore();
    await json('/admin/integrations/google/keys', 'DELETE');
    await env.DB.prepare('DELETE FROM oauth_tokens WHERE user_id = ?').bind(adminId).run();
  });

  it('sits in the main menu, with the mailboxes kept apart and threads tagged from the records', async () => {
    // it opens on your main mailbox, not All
    await visit('/inbox', '.ib-row');
    expect(await page.textContent('.ib-rail .ib-item.on >> nth=0')).toContain('Main');
    expect(await page.$$eval('.ib-row', r => r.map(x => x.getAttribute('data-thread')))).toEqual(['th1', 'th3', 'th4']);
    await page.click('.ib-item:has-text("All")');
    await page.waitForFunction(() => location.search.includes('mailbox=all') && document.querySelectorAll('.ib-row').length === 5);
    expect(await page.textContent('h1')).toBe('Inbox');
    expect((await page.$$eval('.nav > a .lbl', a => a.map(x => x.textContent))).slice(0, 3)).toEqual(['Home', 'Inbox', 'Brand & Marketing']);
    expect(await page.$$eval('.ib-rail .ib-group:first-child .ib-item:not(.ib-rail-more) > span:not(.ib-box-dot)', s => s.map(x => x.childNodes[0].textContent))).toEqual(['All', 'Main', 'Hello']);
    expect(await page.$$eval('.ib-row', r => r.map(x => x.getAttribute('data-thread')))).toEqual(['th1', 'th2', 'th3', 'th4', 'th5']);
    const tags = (id: string) => page.$$eval(`.ib-row[data-thread="${id}"] .ib-tag`, t => t.map(x => x.textContent));
    expect(await tags('th1')).toEqual(['Manufacturer']);
    expect(await tags('th2')).toEqual(['Customer']);   // "order" is one of the Customer words
    expect(await tags('th4')).toEqual(['PR']);
    expect(await tags('th5')).toEqual([]);            // arriving at hello@ alone doesn't make it a customer
    expect(await page.textContent('.ib-row[data-thread="th2"] .ib-to')).toBe('Hello');
    expect(await page.getAttribute('.ib-row[data-thread="th1"]', 'class')).toContain('unread');
    expect(await page.getAttribute('.ib-row[data-thread="th3"] .ib-star', 'aria-pressed')).toBe('true');
    // the hello@ alias on its own
    await page.click('.ib-item:has-text("Hello")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 2);
    expect(await page.$$eval('.ib-row', r => r.map(x => x.getAttribute('data-thread')))).toEqual(['th2', 'th5']);
    await page.click('.ib-item:has-text("Main")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 3);
    await page.click('.ib-item:has-text("All")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 5);
  });

  it('filters by tag; starring makes the sender a favourite, whose new emails sit at the top in pink', async () => {
    await visit('/inbox?mailbox=all', '.ib-row');
    await page.click('.ib-tag-item:has-text("Manufacturer")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 1);
    expect(await page.textContent('.ib-list-head h2')).toBe('Manufacturer');
    await page.click('.ib-list-head button:has-text("Clear")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 5);
    // no Favourites list any more
    expect(await page.$$eval('.ib-rail .ib-item', b => b.map(x => x.textContent!.trim()))).not.toContain('Favourites');
    await page.click('.ib-row[data-thread="th4"] .ib-star');
    await page.waitForFunction(() => document.querySelector('.ib-row[data-thread="th4"] .ib-star')?.getAttribute('aria-pressed') === 'true');
    await expect.poll(() => state.threads[3].labels.includes('STARRED')).toBe(true);
    // Jo writes again: their email jumps to the top, pink, as top priority
    state.threads[3].labels.push('UNREAD');
    try {
      await page.click('[aria-label="Refresh"]');
      await page.waitForFunction(() => document.querySelector('.ib-row')?.getAttribute('data-thread') === 'th4');
      expect(await page.getAttribute('.ib-row[data-thread="th4"]', 'class')).toContain('priority');
      expect(await page.textContent('.ib-row[data-thread="th4"] .ib-priority')).toBe('Top priority');
      expect(await page.$$eval('.ib-row.priority', r => r.length)).toBe(1);
      expect(await page.$eval('.ib-row.priority', r => getComputedStyle(r).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
      await page.screenshot({ path: `${shots}/inbox-top-priority.png` });
    } finally { state.threads[3].labels = state.threads[3].labels.filter(l => l !== 'UNREAD'); }
    // Contacts shows who's a favourite, and can change it
    await page.click('.ib-item:has-text("Contacts")');
    await page.waitForSelector('tr[data-contact="jo@glowmag.test"]');
    expect(await page.getAttribute('tr[data-contact="jo@glowmag.test"] .ib-star', 'aria-pressed')).toBe('true');
    await page.click('tr[data-contact="tom@yahoo.com"] .ib-star');
    await page.waitForFunction(() => document.querySelector('tr[data-contact="tom@yahoo.com"] .ib-star')?.getAttribute('aria-pressed') === 'true');
    await page.screenshot({ path: `${shots}/inbox-contacts-favourites.png` });
    await page.click('tr[data-contact="tom@yahoo.com"] .ib-star');
    await page.waitForFunction(() => document.querySelector('tr[data-contact="tom@yahoo.com"] .ib-star')?.getAttribute('aria-pressed') === 'false');
  });

  it('opens an email safely, with its attachment and the supplier it’s from, and marks it read', async () => {
    await visit('/inbox?mailbox=all', '.ib-row');
    await page.click('.ib-row[data-thread="th1"] .ib-row-main');
    await page.waitForSelector('.ib-read-head h2');
    expect(await page.textContent('.ib-read-head h2')).toBe('Cloud Balm V3 samples shipped');
    const frame = page.frameLocator('.ib-frame');
    await expect.poll(() => frame.locator('body').textContent()).toContain('The V3 samples left this morning.');
    expect(await frame.locator('script').count()).toBe(0);
    expect(await page.textContent('.ib-file')).toContain('COA-V3.pdf');
    expect(await page.getAttribute('.ib-file', 'href')).toBe('/api/inbox/messages/ms1/attachments/a1?name=COA-V3.pdf');
    expect(await page.textContent('.ib-records')).toBe('Petal Formulations · Manufacturer');
    expect(await page.getAttribute('.ib-read-acts a', 'href')).toBe('https://mail.google.com/mail/u/0/#all/th1');
    await page.waitForFunction(() => !document.querySelector('.ib-row[data-thread="th1"]')?.classList.contains('unread'));
    expect(state.threads[0].labels).not.toContain('UNREAD');
    await page.screenshot({ path: `${shots}/inbox.png` });
  });

  it('quick to move around: an email loads as you point at it (without being marked read), and the other mailboxes load ahead', async () => {
    await env.DB.prepare('SELECT 1').run();
    state.threads[4].labels.push('UNREAD');
    await visit('/inbox?mailbox=all', '.ib-row');
    // the Hello and Main lists are fetched quietly once the first list is in
    await expect.poll(() => g.calls.filter(c => c.path === '/threads' && /deliveredto:hello@asani\.test/.test(c.query.q || '')).length).toBeGreaterThan(0);
    const before = g.calls.length;
    await page.hover('.ib-row[data-thread="th5"] .ib-row-main');
    await expect.poll(() => g.calls.slice(before).some(c => c.path === '/threads/th5' && c.query.format === 'full')).toBe(true);
    expect(state.threads[4].labels).toContain('UNREAD');
    await page.waitForTimeout(150);
    const fetched = g.calls.length;
    // clicking shows it straight away from what was loaded, then marks it read
    await page.click('.ib-row[data-thread="th5"] .ib-row-main');
    await page.waitForSelector('.ib-read-head .ib-tools');
    await expect.poll(() => state.threads[4].labels.includes('UNREAD')).toBe(false);
    expect(g.calls.slice(fetched).filter(c => c.path === '/threads/th5' && c.query.format === 'full').length).toBe(0);
    // going back to a list you've seen shows it at once
    await page.click('.ib-item:has-text("Hello")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 2);
    await page.click('.ib-item:has-text("All")');
    // from what was loaded: no "Loading emails" in between
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 5, undefined, { timeout: 500 });
    expect(await page.textContent('.ib-list')).not.toContain('Loading emails');
  });

  it('a conversation reads as in Gmail: earlier emails folded at the top, a long middle behind a count, the newest open; quoted emails behind “View entire message”', async () => {
    await visit('/inbox?mailbox=all&t=th3', '.ib-msg');
    const heads = () => page.$$eval('.ib-msg', m => m.map(x => ({ who: x.querySelector('.ib-msg-who b')!.textContent, open: x.classList.contains('open') })));
    expect(await heads()).toEqual([{ who: 'Lee Park', open: false }, { who: 'Mariam', open: true }]);
    expect(await page.$('.ib-msgs-more')).toBeNull();     // only two: nothing to fold
    await page.click('.ib-msg:nth-child(1) .ib-msg-head');
    await page.waitForFunction(() => document.querySelectorAll('.ib-msg.open').length === 2);
    // a long one
    const quoted = (n: number) => `<div dir="ltr">Reply number ${n}</div><br><div class="gmail_quote gmail_quote_container"><div class="gmail_attr">On Fri, Eimear wrote:</div><blockquote class="gmail_quote">Everything said before, at length</blockquote></div>`;
    state.threads.push({ id: 'long', labels: ['INBOX'], messages: Array.from({ length: 8 }, (_, i) => ({ id: 'lg' + i, from: i % 2 ? 'me@asani.test' : 'Eimear Coffey <eimear@coffey.test>', to: i % 2 ? 'eimear@coffey.test' : 'me@asani.test',
      subject: 'Asani', date: new Date(Date.now() - (10 - i) * 3600000).toISOString(), html: quoted(i) })) });
    try {
      await visit('/inbox?mailbox=all&t=long', '.ib-msg.open');
      expect(await page.$$eval('.ib-msg', m => m.length)).toBe(3);
      expect(await page.textContent('.ib-msgs-more')).toBe('5');
      expect(await page.$$eval('.ib-msgs > *', m => m.map(x => x.className))).toEqual(['ib-msg', 'ib-msgs-more', 'ib-msg', 'ib-msg open']);
      const body = () => page.frameLocator('.ib-msg.open .ib-frame').locator('body').textContent();
      await expect.poll(body).toContain('Reply number 7');
      expect(await body()).not.toContain('Everything said before');
      await page.screenshot({ path: `${shots}/inbox-thread-folded.png` });
      await page.click('.ib-msg.open .ib-whole:has-text("View entire message")');
      await expect.poll(body).toContain('Everything said before');
      await page.click('.ib-msgs-more');
      await page.waitForFunction(() => document.querySelectorAll('.ib-msg').length === 8);
    } finally { state.threads = state.threads.filter(t => t.id !== 'long'); }
  });

  it('a tag added by hand can become a rule for everyone at that company', async () => {
    await visit('/inbox?mailbox=all&t=th3', '.ib-read-head h2');
    expect(await page.$$eval('.ib-read-tags .ib-tag', t => t.length)).toBe(0);
    // "+ Tag" opens a drop-down of your tags, each in its colour
    await page.click('.ib-tag-btn');
    await page.waitForSelector('.ib-tag-menu li');
    expect(await page.$$eval('.ib-tag-menu li .ib-tag', t => t.map(x => x.textContent))).toEqual(expect.arrayContaining(['Manufacturer', 'PR', 'Customer']));
    const bg = await page.$eval('.ib-tag-menu li .ib-tag', e => getComputedStyle(e).backgroundColor);
    expect(bg).not.toBe('rgba(0, 0, 0, 0)');
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${shots}/inbox-tag-menu.png` });
    // pick one from the list by clicking it, then take it off again
    await page.click('.ib-tag-menu li:has-text("PR")');
    await page.waitForSelector('.ib-read-tags .ib-tag:has-text("PR")');
    await page.click('.ib-learn .link-btn');
    await page.click('.ib-read-tags .ib-tag:has-text("PR") button');
    await page.waitForFunction(() => !document.querySelector('.ib-read-tags .ib-tag'));
    // typing narrows the list; a new name can be made
    await page.click('.ib-tag-btn');
    await page.fill('.ib-tag-menu input', 'Desig');
    expect(await page.textContent('.ib-tag-menu li')).toBe('Make “Desig”');
    await page.fill('.ib-tag-menu input', 'Designer');
    await page.press('.ib-tag-menu input', 'Enter');
    await page.waitForSelector('.ib-read-tags .ib-tag:has-text("Designer")');
    expect(await page.textContent('.ib-learn')).toContain('Tag every email from @northstudio.test as Designer?');
    await page.click('.ib-learn button:has-text("Always")');
    await page.waitForSelector('.ib-learn', { state: 'detached' });
    const s = await (await json('/inbox/status')).json() as any;
    expect(s.rules.find((r: any) => r.tag === 'Designer')).toEqual({ tag: 'Designer', addresses: [], domains: ['northstudio.test'], keywords: [] });
    await page.waitForSelector('.ib-tag-item:has-text("Designer")');
    await page.click('.ib-read-tags .ib-tag:has-text("Designer") button');
    await page.waitForFunction(() => !document.querySelector('.ib-read-tags .ib-tag'));
  });

  it('the sidebar’s tags: coloured pills on emails, fold the list away, drag them into your own order', async () => {
    await visit('/inbox?mailbox=all', '.ib-tag-item');
    await page.waitForSelector('.ib-row[data-thread="th1"] .ib-tag');
    // pills on each email are tinted with the tag's colour
    const pill = await page.$eval('.ib-row[data-thread="th1"] .ib-tag', e => ({ bg: getComputedStyle(e).backgroundColor, tag: e.getAttribute('style') }));
    expect(pill.tag).toContain('--tag');
    expect(pill.bg).not.toBe('rgba(0, 0, 0, 0)');
    // soft pastels, with Customer in Aṣani's petal pink, and no two of the usual tags alike
    expect(await page.getAttribute('.ib-row[data-thread="th2"] .ib-tag', 'style')).toContain('#F3C6D0');
    const colours = await page.$$eval('.ib-tag-list .ib-tag-item i', d => d.map(x => (x as HTMLElement).style.background));
    expect(new Set(colours).size).toBe(colours.length);
    const names = () => page.$$eval('.ib-tag-list .ib-tag-item', t => t.map(x => x.getAttribute('data-tag')));
    const first = await names();
    expect(first.length).toBeGreaterThan(2);
    // drag the last one to the top
    await page.dragAndDrop(`.ib-tag-item[data-tag="${first.at(-1)}"]`, `.ib-tag-item[data-tag="${first[0]}"]`);
    const moved = [first.at(-1)!, ...first.slice(0, -1)];
    await page.waitForFunction(w => JSON.stringify([...document.querySelectorAll('.ib-tag-list .ib-tag-item')].map(x => x.getAttribute('data-tag'))) === w, JSON.stringify(moved));
    await expect.poll(async () => ((await (await json('/inbox/status')).json()) as any).tags.map((t: any) => t.tag)).toEqual(moved);
    // or from the keyboard
    await page.focus(`.ib-tag-item[data-tag="${moved[0]}"]`);
    await page.keyboard.press('Alt+ArrowDown');
    const keyed = [moved[1], moved[0], ...moved.slice(2)];
    await page.waitForFunction(w => JSON.stringify([...document.querySelectorAll('.ib-tag-list .ib-tag-item')].map(x => x.getAttribute('data-tag'))) === w, JSON.stringify(keyed));
    // kept after a reload
    await visit('/inbox?mailbox=all', '.ib-tag-item');
    expect(await names()).toEqual(keyed);
    // fold the tags away, and they stay folded
    await page.click('.ib-lab-toggle');
    await page.waitForSelector('.ib-tag-list', { state: 'hidden' });
    expect(await page.getAttribute('.ib-lab-toggle', 'aria-expanded')).toBe('false');
    await visit('/inbox?mailbox=all', '.ib-row');
    expect(await page.isVisible('.ib-tag-list')).toBe(false);
    await page.click('.ib-lab-toggle');
    await page.waitForSelector('.ib-tag-list', { state: 'visible' });
    await json('/inbox/prefs', 'PUT', { tagOrder: [] });
  });

  it('Contacts: people you email with and the records’ contacts, each opening their emails', async () => {
    await visit('/inbox?mailbox=all', '.ib-row');
    await page.click('.ib-item:has-text("Contacts")');
    await page.waitForSelector('.ib-ctable tbody tr');
    const row = (e: string) => page.locator(`.ib-ctable tr[data-contact="${e}"]`);
    expect(await row('ana@petalform.test').textContent()).toContain('Manufacturer');
    expect(await row('priya.shah@gmail.com').textContent()).toContain('Customer');
    expect(await row('jo@glowmag.test').textContent()).toContain('PR');
    expect(await page.$('.ib-ctable tr[data-contact="me@asani.test"]')).toBeNull();
    await page.fill('.ib-filter', 'priya');
    expect(await page.$$eval('.ib-ctable tbody tr', r => r.length)).toBe(1);
    await page.screenshot({ path: `${shots}/inbox-contacts.png` });
    await row('priya.shah@gmail.com').locator('.ib-cname').click();
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 1);
    expect(await page.textContent('.ib-list-head h2')).toBe('With priya.shah@gmail.com');
  });

  it('Tags & mailboxes: rename a mailbox and make a tag', async () => {
    await visit('/inbox?mailbox=all', '.ib-row');
    await page.click('[aria-label="Tags & mailboxes"]');
    await page.waitForSelector('.drawer .ib-set-box');
    // every tag is folded to its name until opened; pick it a colour there
    expect(await page.$$('.drawer .ib-rule-body')).toHaveLength(0);
    await page.click('.drawer .ib-rule-head:has-text("Manufacturer")');
    await page.click('.drawer [aria-label="Colour for Manufacturer"] [aria-label="#BFDDF5"]');
    expect(await page.getAttribute('.drawer [aria-label="Colour for Manufacturer"] [aria-label="#BFDDF5"]', 'aria-checked')).toBe('true');
    await page.fill('.drawer input[aria-label="Name for hello@asani.test"]', 'Customers');
    await page.click('.drawer button:has-text("New tag")');
    await page.fill('.drawer .ib-rule:last-of-type .ib-rule-name', 'Invoices');
    await page.fill('.drawer .ib-rule:last-of-type label:has-text("Words") input', 'invoice, receipt');
    await page.click('.drawer [aria-label="Colour for Invoices"] [aria-label="#FFF0A8"]');
    await page.screenshot({ path: `${shots}/inbox-tag-settings.png` });
    await page.click('.drawer footer button:has-text("Save")');
    await page.waitForSelector('.drawer', { state: 'detached' });
    await page.waitForSelector('.ib-item:has-text("Customers")');
    await page.waitForSelector('.ib-tag-item:has-text("Invoices")');
    const s = await (await json('/inbox/status')).json() as any;
    expect(s.rules.find((r: any) => r.tag === 'Invoices').keywords).toEqual(['invoice', 'receipt']);
    expect(s.tags.find((t: any) => t.tag === 'Manufacturer').colour).toBe('#BFDDF5');
    expect(s.tags.find((t: any) => t.tag === 'Invoices').colour).toBe('#FFF0A8');
    expect(await page.getAttribute('.ib-tag-item:has-text("Manufacturer") i', 'style')).toMatch(/191, 221, 245|BFDDF5/i);
  });

  it('reply from the email itself: from the address it came to, in the same thread, formatted', async () => {
    await visit('/inbox?mailbox=all&t=th2', '.ib-read-head h2');
    // the actions sit at the top of the email, under its subject
    expect(await page.$$eval('.ib-read-head .ib-tools .ib-tool', b => b.map(x => x.textContent))).toEqual(['Reply', 'Forward', 'Delete']);
    expect(await page.$$eval('.ib-tools .ib-tool svg', s => s.length)).toBe(3);
    await page.click('.ib-tools .ib-tool:has-text("Reply")');
    await page.waitForSelector('.ib-compose');
    expect(await page.inputValue('.ib-compose select[aria-label="From"]')).toBe('hello@asani.test');
    expect(await page.$$eval('.ib-compose .ib-chip', c => c.map(x => x.textContent))).toEqual(['Priya Shah']);
    expect(await page.inputValue('.ib-compose input[aria-label="Subject"]')).toBe('Re: Question about my order #1043');
    await page.fill('.ib-compose textarea', 'So sorry, Priya. A new parcel goes out today.');
    await page.$eval('.ib-compose textarea', (t: any) => t.setSelectionRange(t.value.indexOf('new parcel'), t.value.indexOf('new parcel') + 10));
    await page.click('.ib-compose .rich-tool[aria-label="Bold"]');
    await page.screenshot({ path: `${shots}/inbox-reply.png` });
    // the reply opens above the messages, not below them
    expect(await page.evaluate(() => !!(document.querySelector('.ib-compose')!.compareDocumentPosition(document.querySelector('.ib-msgs')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
    await page.click('.ib-compose .ib-cbar button:has-text("Send")');
    await page.waitForSelector('.ib-compose', { state: 'detached' });
    const m = state.sent!.at(-1)!;
    expect(m.threadId).toBe('th2');
    expect(m.headers['In-Reply-To']).toBe('<ms2@mail.test>');
    expect(m.headers.To).toBe('priya.shah@gmail.com');
    expect(decode(m.raw)).toContain('So sorry, Priya. A <b>new parcel</b> goes out today.');
    expect(decode(m.raw)).toContain('<div class="gmail_signature"><div>Aṣani</div></div>');
    await page.waitForFunction(() => document.querySelectorAll('.ib-msg').length === 2);
  });

  it('a reply you start is kept if you close the email, until it’s sent or discarded', async () => {
    await visit('/inbox?mailbox=all&t=th4', '.ib-read-head h2');
    await page.click('.ib-tools .ib-tool:has-text("Reply")');
    await page.fill('.ib-compose textarea', 'Yes please, we’d love that.');
    await visit('/inbox?mailbox=all&t=th1', '.ib-read-head h2');
    await visit('/inbox?mailbox=all&t=th4', '.ib-compose');
    expect(await page.inputValue('.ib-compose textarea')).toBe('Yes please, we’d love that.');
    await page.click('.ib-compose button:has-text("Discard")');
    await page.waitForSelector('.ib-compose', { state: 'detached' });
    await visit('/inbox?mailbox=all&t=th4', '.ib-tools');
    expect(await page.$('.ib-compose')).toBeNull();
  });

  it('write a new email: pick people from your contacts, attach a file, send from your main address', async () => {
    await visit('/inbox?mailbox=all', '.ib-row');
    await page.click('.ib-write');
    await page.waitForSelector('.drawer .ib-compose');
    expect(await page.inputValue('.drawer select[aria-label="From"]')).toBe('me@asani.test');
    await page.fill('.drawer input[aria-label="To"]', 'petal');
    await page.waitForSelector('.ib-suggest li');
    expect(await page.textContent('.ib-suggest li')).toContain('ana@petalform.test');
    await page.press('.drawer input[aria-label="To"]', 'Enter');
    await page.fill('.drawer input[aria-label="To"]', 'lee@northstudio.test,');
    expect(await page.$$eval('.drawer .ib-chip', c => c.length)).toBe(2);
    await page.fill('.drawer input[aria-label="Subject"]', 'Launch timings');
    await page.fill('.drawer textarea', 'Hi both,\n- Samples by 10 Jan\n- Artwork by 14 Jan');
    await page.setInputFiles('.drawer input[type=file]', { name: 'timeline.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 plan') });
    await page.waitForSelector('.drawer .ib-cfile:has-text("timeline.pdf")');
    // or drag files in from the computer: the box shows where to drop, and each file attaches
    const dt = await page.evaluateHandle(() => { const d = new DataTransfer(); d.items.add(new File(['moodboard'], 'moodboard.png', { type: 'image/png' })); d.items.add(new File(['brief'], 'brief.txt', { type: 'text/plain' })); return d; });
    const box = page.locator('.drawer .ib-compose');
    await box.dispatchEvent('dragenter', { dataTransfer: dt });
    await box.dispatchEvent('dragover', { dataTransfer: dt });
    await page.waitForSelector('.drawer .ib-compose.dragging .ib-drop:has-text("Drop to attach")');
    await page.screenshot({ path: `${shots}/inbox-compose-drop.png` });
    await page.locator('.drawer .ib-subject, .drawer input[aria-label="Subject"]').first().dispatchEvent('drop', { dataTransfer: dt });   // dropped anywhere on the email
    await page.waitForSelector('.drawer .ib-cfile:has-text("moodboard.png")');
    await page.waitForSelector('.drawer .ib-cfile:has-text("brief.txt")');
    expect(await page.$('.drawer .ib-drop')).toBeNull();
    expect(await page.$$eval('.drawer .ib-cfile > span', l => l.map(x => x.textContent))).toEqual(['timeline.pdf', 'moodboard.png', 'brief.txt']);
    // a drop that misses the box doesn't open the file over the app
    expect(await page.evaluate(() => { const d = new DataTransfer(); d.items.add(new File(['x'], 'x.png', { type: 'image/png' }));
      const e = new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e.defaultPrevented; })).toBe(true);
    // dragging plain text (not files) is left alone
    const txt = await page.evaluateHandle(() => { const d = new DataTransfer(); d.setData('text/plain', 'hello'); return d; });
    await box.dispatchEvent('dragenter', { dataTransfer: txt });
    expect(await page.$('.drawer .ib-drop')).toBeNull();
    await page.screenshot({ path: `${shots}/inbox-compose.png` });
    await page.click('.drawer .ib-cbar button:has-text("Send")');
    await page.waitForSelector('.drawer', { state: 'detached' });
    const m = state.sent!.at(-1)!;
    expect(m.headers.From).toBe('"Mariam" <me@asani.test>');
    expect(m.headers.To).toBe('ana@petalform.test, lee@northstudio.test');
    expect(m.headers.Subject).toBe('Launch timings');
    expect(m.raw).toContain('filename="timeline.pdf"');
    expect(m.raw).toContain('filename="moodboard.png"'); expect(m.raw).toContain('filename="brief.txt"');
    expect(decode(m.raw)).toContain('<li>Samples by 10 Jan</li>');
    // the new thread opens
    await page.waitForSelector('.ib-read-head h2:has-text("Launch timings")');
  });

  it('email someone straight from Contacts', async () => {
    await visit('/inbox?mailbox=all&panel=contacts', '.ib-ctable tbody tr');
    await page.click('.ib-ctable tr[data-contact="jo@glowmag.test"] button:has-text("Email")');
    await page.waitForSelector('.drawer .ib-compose');
    expect(await page.$$eval('.drawer .ib-chip', c => c.map(x => x.getAttribute('title')))).toEqual(['jo@glowmag.test']);
    await page.click('.drawer button:has-text("Discard")');
    await page.waitForSelector('.drawer', { state: 'detached' });
  });

  const liveDrafts = () => (state.drafts || []).filter(d => state.threads.some(t => t.messages.some(m => m.id === d.messageId && !(m.labels || []).includes('TRASH'))));
  const draftMsg = (id: string) => { const d = state.drafts!.find(x => x.id === id)!; return state.threads.flatMap(t => t.messages).find(m => m.id === d.messageId)!; };

  it('drafts: what you write is saved to Gmail’s Drafts as you go, opens again from Drafts, and sends as that draft', async () => {
    const before = liveDrafts().length, sentBefore = state.sent?.length || 0;
    await visit('/inbox?mailbox=all', '.ib-row');
    await page.click('.ib-write');
    await page.waitForSelector('.drawer .ib-compose');
    await page.fill('.drawer input[aria-label="To"]', 'lee@northstudio.test,');
    await page.fill('.drawer input[aria-label="Subject"]', 'Shoot day plan');
    await page.fill('.drawer textarea', 'Call time 9am');
    await page.waitForSelector('.drawer .ib-csave:has-text("Draft saved")');
    expect(liveDrafts().length).toBe(before + 1);
    const id = liveDrafts().at(-1)!.id;
    expect(draftMsg(id)).toMatchObject({ subject: 'Shoot day plan', to: 'lee@northstudio.test' });
    expect(draftMsg(id).text).toContain('Call time 9am');
    expect(state.sent?.length || 0).toBe(sentBefore);                                  // saved, not sent
    // closed and opened again from Drafts, as it was
    await page.click('.drawer [aria-label="Close"]');
    await page.waitForSelector('.drawer', { state: 'detached' });
    await page.click('.ib-item:not(.ib-rail-more):has-text("Drafts")');
    const row = '.ib-row:has-text("Shoot day plan")';
    await page.waitForSelector(row);
    expect(await page.textContent(`${row} .ib-draft-tag`)).toBe('Draft');
    expect(await page.textContent(`${row} .ib-from`)).toContain('lee');                       // who it's to
    await page.screenshot({ path: `${shots}/inbox-drafts.png` });
    await page.click(`${row} .ib-row-main`);
    await page.waitForSelector('.drawer .ib-compose');
    expect(await page.textContent('.drawer header h2')).toBe('Draft');
    expect(await page.inputValue('.drawer input[aria-label="Subject"]')).toBe('Shoot day plan');
    expect(await page.inputValue('.drawer textarea')).toBe('Call time 9am');
    expect(await page.$$eval('.drawer .ib-chip', c => c.map(x => x.getAttribute('title')))).toEqual(['lee@northstudio.test']);
    expect(await page.textContent('.drawer .ib-csave')).toBe('Draft saved');
    // changed: the same draft is updated
    await page.fill('.drawer textarea', 'Call time 9am, wrap at 5pm');
    await expect.poll(() => draftMsg(id).text || '', { timeout: 10000 }).toContain('wrap at 5pm');
    expect(liveDrafts().length).toBe(before + 1);
    await page.screenshot({ path: `${shots}/inbox-draft-open.png` });
    // sent: it goes as that draft, and leaves Drafts
    await page.click('.drawer .ib-cbar button:has-text("Send")');
    await page.waitForSelector('.drawer', { state: 'detached' });
    expect((state.sent!.at(-1) as any).draft).toBe(id);
    expect(state.sent!.at(-1)!.headers.Subject).toBe('Shoot day plan');
    expect(liveDrafts().length).toBe(before);
    await page.click('.ib-item:not(.ib-rail-more):has-text("Drafts")');
    await page.waitForSelector('.ib-empty, .ib-threads');
    expect(await page.$(row)).toBeNull();
  });

  it('a reply draft (here started in Gmail) shows in its conversation: Continue carries on, Discard moves it to Deleted', async () => {
    const th = state.threads.find(t => t.id === 'th4')!;
    th.messages.push({ id: 'gdr1', labels: ['DRAFT'], from: 'Mariam <me@asani.test>', to: 'Jo <jo@glowmag.test>', subject: 'Re: Feature in the spring issue?', date: ago(0.2),
      text: 'Thank you Jo, we would love that.\n\nOn Tue, Jo <jo@glowmag.test> wrote:\n> We’d love to include the Body Glaze.', extra: { 'In-Reply-To': '<ms5@mail.test>' } });
    (state.drafts ||= []).push({ id: 'gmailr1', messageId: 'gdr1' });
    await visit('/inbox?mailbox=all&t=th4', '.ib-read-head h2');
    await page.waitForSelector('.ib-draft-card:has-text("Thank you Jo")');
    expect(await page.locator('.ib-msg').count()).toBe(1);                              // the draft isn't shown as a sent email
    // it's in Drafts too, and opening it there opens the conversation with the reply ready
    await page.click('.ib-item:not(.ib-rail-more):has-text("Drafts")');
    await page.waitForSelector('.ib-row:has-text("Feature in the spring issue")');
    await page.click('.ib-row:has-text("Feature in the spring issue") .ib-row-main');
    await page.waitForSelector('.ib-replies .ib-compose textarea');
    expect(await page.inputValue('.ib-replies textarea')).toBe('Thank you Jo, we would love that.');
    expect(await page.$$eval('.ib-replies .ib-chip', c => c.map(x => x.getAttribute('title')))).toEqual(['jo@glowmag.test']);
    expect(await page.$('.ib-draft-card')).toBeNull();
    await page.screenshot({ path: `${shots}/inbox-draft-reply.png` });
    // discarded: to Deleted (kept 30 days), gone from Drafts
    await page.click('.ib-replies button:has-text("Discard")');
    await page.waitForSelector('.toast:has-text("Draft discarded")');
    expect(draftMsg('gmailr1').labels).toContain('TRASH');
    expect(liveDrafts().some(d => d.id === 'gmailr1')).toBe(false);
    expect(th.messages.filter(m => m.id !== 'gdr1').every(m => !(m.labels || []).includes('TRASH'))).toBe(true);   // the conversation itself is untouched
    th.messages = th.messages.filter(m => m.id !== 'gdr1');                           // tidy up: later tests count what's in Deleted
  });

  it('delete from the list with the bin that shows on hover, then restore it from Deleted', async () => {
    await visit('/inbox?mailbox=all', '.ib-row[data-thread="th5"]');
    const bin = '.ib-row[data-thread="th5"] .ib-trash';
    expect(await page.$eval(bin, e => getComputedStyle(e).opacity)).toBe('0');
    await page.hover('.ib-row[data-thread="th5"]');
    await page.waitForFunction(s => getComputedStyle(document.querySelector(s)!).opacity === '1', bin);
    await page.screenshot({ path: `${shots}/inbox-hover-delete.png` });
    expect(await page.getAttribute(bin, 'aria-label')).toBe('Delete');
    await page.click(bin);
    await page.waitForSelector('.ib-row[data-thread="th5"]', { state: 'detached' });
    await expect.poll(() => state.threads[4].labels.includes('TRASH')).toBe(true);
    // the Deleted folder
    await page.click('.ib-item:has-text("Deleted")');
    await page.waitForFunction(() => document.querySelectorAll('.ib-row').length === 1 && !!document.querySelector('.ib-row[data-thread="th5"]'));
    expect(await page.textContent('.ib-list-head h2')).toBe('Deleted');
    expect(await page.textContent('.ib-bin-note')).toContain('30 days');
    // open it: Restore instead of Delete, and no replying from the bin
    await page.click('.ib-row[data-thread="th5"] .ib-row-main');
    await page.waitForSelector('.ib-tools .ib-tool:has-text("Restore")');
    expect(await page.$$eval('.ib-tools .ib-tool', b => b.map(x => x.textContent))).toEqual(['Restore']);
    await page.screenshot({ path: `${shots}/inbox-deleted.png` });
    await page.click('.ib-tools .ib-tool:has-text("Restore")');
    await page.waitForSelector('.ib-row[data-thread="th5"]', { state: 'detached' });
    await expect.poll(() => state.threads[4].labels.includes('TRASH')).toBe(false);
    await page.click('.ib-item:has-text("Inbox")');
    await page.waitForSelector('.ib-row[data-thread="th5"]');
    // delete from the open email too, then put it back
    await page.click('.ib-row[data-thread="th5"] .ib-row-main');
    await page.click('.ib-tools .ib-tool:has-text("Delete")');
    await page.waitForSelector('.ib-row[data-thread="th5"]', { state: 'detached' });
    expect(await page.$('.ib-read-head')).toBeNull();
    await expect.poll(() => state.threads[4].labels.includes('TRASH')).toBe(true);
    await json('/inbox/threads/th5/restore', 'POST', {});
  });

  it('keeps itself up to date: new mail appears on its own, and the open email picks up a new reply', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await page.context().storageState() });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    // checked every second here rather than every minute
    await ctx.addInitScript(() => { (globalThis as any).__inboxSyncMs = 1000; });
    const p = await ctx.newPage();
    try {
      await p.goto(base + '/inbox?mailbox=all&t=th4'); await p.waitForSelector('.ib-row'); await p.waitForSelector('.ib-msg');
      await p.waitForSelector('.ib-synced');
      expect(await p.textContent('.ib-synced')).toMatch(/^Updated \d\d:\d\d$/);
      const n = await p.$$eval('.ib-msg', m => m.length);
      state.threads.push({ id: 'th9', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'ms9', from: 'Nadia <nadia@shop.test>', to: 'hello@asani.test', subject: 'Refund for order #1101', date: new Date(Date.now() + 60000).toISOString(), text: 'Hi, could I get a refund?' }] });
      state.threads[3].messages.push({ id: 'ms10', from: 'Jo <jo@glowmag.test>', to: 'me@asani.test', subject: 'Re: Feature in the spring issue?', date: new Date().toISOString(), text: 'Great, I’ll pencil you in.' });
      await p.waitForSelector('.ib-row[data-thread="th9"]', { timeout: 8000 });
      expect(await p.$$eval('.ib-row', r => r[0].getAttribute('data-thread'))).toBe('th9');
      expect(await p.textContent('.ib-row[data-thread="th9"] .ib-tags')).toBe('Customer');
      await p.waitForFunction(k => document.querySelectorAll('.ib-msg').length === k + 1, n, { timeout: 8000 });
      // nothing new: no reloading
      const lists = g.calls.filter(c => c.path === '/threads').length;
      await p.waitForTimeout(2500);
      expect(g.calls.filter(c => c.path === '/threads').length).toBe(lists);
    } finally {
      await ctx.close();
      state.threads = state.threads.filter(t => t.id !== 'th9');
      state.threads[3].messages = state.threads[3].messages.filter(m => m.id !== 'ms10');
    }
  });

  it('every email you’ve received is in the Inbox, including a favourite Gmail moved out of its inbox', async () => {
    state.threads.push({ id: 'th7', labels: ['STARRED'], messages: [{ id: 'ms7', from: 'Ana Lima <ana@petalform.test>', to: 'me@asani.test', subject: 'Signed formula sheet', date: new Date(Date.now() - 2 * 3600000).toISOString(), text: 'Signed and attached.' }] });
    try {
      await visit('/inbox?mailbox=all', '.ib-row');
      await page.waitForSelector('.ib-row[data-thread="th7"]');
      expect(await page.getAttribute('.ib-row[data-thread="th7"] .ib-star', 'aria-pressed')).toBe('true');
      await page.click('.ib-item:has-text("Main")');
      await page.waitForSelector('.ib-row[data-thread="th7"]');
    } finally { state.threads = state.threads.filter(t => t.id !== 'th7'); }
  });

  it('alerts while the app is closed: the service worker shows what arrives', async () => {
    // the newer headless Chromium: the older one always reports notifications as blocked
    const full = await chromium.launch({ channel: 'chromium' });
    const ctx = await full.newContext({ viewport: { width: 1440, height: 900 }, storageState: await page.context().storageState() });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    await ctx.grantPermissions(['notifications'], { origin: base });
    const p = await ctx.newPage();
    try {
      // it installs as an app (iPhone: Add to Home Screen), with its own service worker
      await p.goto(base + '/settings?tab=profile'); await p.waitForSelector('.device-alerts [data-push]:not([data-push=""])');
      expect(await p.getAttribute('link[rel=manifest]', 'href')).toBe('/manifest.webmanifest');
      const manifest = await (await p.request.get(base + '/manifest.webmanifest')).json();
      expect(manifest).toMatchObject({ name: 'Aṣani HQ', display: 'standalone', start_url: '/' });
      expect(await p.getAttribute('meta[name=apple-mobile-web-app-capable]', 'content')).toBe('yes');
      await p.waitForFunction(() => navigator.serviceWorker.ready.then(r => !!r.active));
      expect(await p.textContent('.device-alerts h3')).toBe('🔔 Alerts on this device');
      expect(await p.getAttribute('.device-alerts [data-push]', 'data-push')).toBe('off');
      expect(await p.textContent('.device-alerts .btn')).toBe('Turn on alerts');
      expect(await p.textContent('.device-alerts [data-gmail-alerts]')).toContain('Settings › Integrations › Google');
      await p.locator('.device-alerts').scrollIntoViewIfNeeded();
      await p.locator('.device-alerts').locator('xpath=ancestor::div[contains(@class,"card")][1]').screenshot({ path: `${shots}/alerts-settings.png` });
      // a Super Admin finds the Google Cloud steps, the topic box and the address to give Pub/Sub on the Google integration
      await p.goto(base + '/settings?tab=integrations'); await p.waitForSelector('.list-item');
      await p.locator('.list-item', { has: p.locator('b', { hasText: /^Google Calendar$/ }) }).locator('button', { hasText: /^(Connect|Edit keys)$/ }).click();
      await p.waitForSelector('.key-form[data-provider=google]');
      const form = await p.textContent('.key-form');
      expect(form).toContain('gmail-api-push@system.gserviceaccount.com');
      expect(form).toContain('Gmail alerts topic');
      expect(await p.inputValue('input[aria-label="Gmail alerts address"]')).toMatch(/\/api\/gmail\/push\?token=[\w-]{20,}$/);
      expect(await p.getAttribute('input[aria-label="Gmail alerts address"]', 'type')).toBe('password');
      await p.locator('.key-form').screenshot({ path: `${shots}/alerts-google-setup.png` });
      // an alert as Apple or Google delivers it to the service worker
      const cdp = await ctx.newCDPSession(p);
      const reg = new Promise<string>(r => cdp.on('ServiceWorker.workerRegistrationUpdated', (e: any) => { const x = e.registrations.find((g: any) => !g.isDeleted && g.scopeURL === base + '/'); if (x) r(x.registrationId); }));
      await cdp.send('ServiceWorker.enable');
      await cdp.send('ServiceWorker.deliverPushMessage', { origin: base, registrationId: await reg,
        data: JSON.stringify({ title: '💌 New email', body: 'Grace Obi: “Is the balm vegan?”', link: '/inbox?t=th2', tag: 'mpush' }) });
      const shown = () => p.evaluate(() => navigator.serviceWorker.ready.then(r => r.getNotifications()).then(n => n.map(x => ({ title: x.title, body: x.body, link: x.data?.link }))));
      await expect.poll(shown).toEqual([{ title: '💌 New email', body: 'Grace Obi: “Is the balm vegan?”', link: '/inbox?t=th2' }]);
    } finally { await ctx.close(); await full.close(); }
  }, 40000);

  it('new mail: the bell shows it on any page, with a note on screen and a desktop alert once allowed', async () => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, storageState: await page.context().storageState() });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    // checked every second here, and the desktop alerts are recorded
    await ctx.addInitScript(() => {
      (globalThis as any).__mailCheckMs = 1000;
      const shown: any[] = (window as any).__alerts = [];
      class N { static permission = 'default'; static async requestPermission() { N.permission = 'granted'; return 'granted'; } onclick: any; constructor(t: string, o: any) { shown.push({ t, ...o }); } close() {} }
      (window as any).Notification = N;
    });
    const p = await ctx.newPage();
    try {
      await p.goto(base + '/planner'); await p.waitForSelector('[aria-label="Notifications"]');
      await p.click('[aria-label="Notifications"]');
      await p.click('.notes-allow');
      await p.waitForSelector('.notes-allow', { state: 'detached' });
      // the menu stays open: the new email appears in it as it arrives
      state.threads.push({ id: 'th8', labels: ['INBOX', 'UNREAD'], messages: [{ id: 'ms8', from: 'Grace Obi <grace@shop.test>', to: 'hello@asani.test', subject: 'Is the balm vegan?', date: new Date().toISOString(), text: 'Thanks!' }] });
      await p.waitForSelector('.toast:has-text("Is the balm vegan?")', { timeout: 8000 });
      expect(await p.textContent('.toast')).toBe('💌 New email from Grace Obi: “Is the balm vegan?”');
      await expect.poll(() => p.evaluate(() => (window as any).__alerts.map((a: any) => a.body))).toEqual(['Thanks!']);
      expect(await p.evaluate(() => (window as any).__alerts[0].t)).toBe('💌 Grace Obi · Is the balm vegan?');
      await p.waitForSelector('.dot-count');
      await p.waitForSelector('.note:has-text("Is the balm vegan?")');
      expect(await p.textContent('.note:has-text("Is the balm vegan?") .note-emoji')).toBe('💌');
      await p.screenshot({ path: `${shots}/inbox-new-mail-bell.png` });
      // a click anywhere else closes it, and does what was clicked
      await p.click('h1');
      await p.waitForSelector('.pop.notes', { state: 'detached' });
      await p.click('[aria-label="Notifications"]');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.pop.notes', { state: 'detached' });
      await p.click('[aria-label="Notifications"]');
      await p.click('.note:has-text("Is the balm vegan?")');
      await p.waitForURL(/\/inbox\?t=th8/);
      await p.waitForSelector('.ib-read-head h2:has-text("Is the balm vegan?")');
      // only once: no second alert for the same email
      await p.waitForTimeout(1500);
      expect(await p.evaluate(() => (window as any).__alerts.length)).toBe(1);
    } finally {
      await ctx.close();
      state.threads = state.threads.filter(t => t.id !== 'th8');
    }
  }, 40000);

  it('Home on a phone: the Priority inbox shows unread important mail, with sender, subject and priority, and opens it', async () => {
    state.threads.push({ id: 'th12', labels: ['INBOX', 'UNREAD', 'IMPORTANT'], messages: [{ id: 'ms12', from: 'Anne Hub <anne@hub.test>', to: 'me@asani.test', subject: 'Body oil formulation v2', date: new Date(Date.now() - 1800000).toISOString(), text: 'Revised formula attached.' }] });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await page.context().storageState() });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    const p = await ctx.newPage();
    try {
      await p.goto(base + '/'); await p.waitForSelector('[data-widget=inbox] .hw-mail');
      const row = p.locator('[data-widget=inbox] button[data-thread=th12]');
      expect(await row.locator('.hw-mail-top b').textContent()).toBe('Anne Hub');
      expect(await row.locator('.hw-mail-subj').textContent()).toBe('Body oil formulation v2');
      expect(await row.locator('.hw-prio').textContent()).toBe('Important');
      // only unread mail that matters: the plain unread enquiry (th2) isn't here
      expect(await p.locator('[data-widget=inbox] button[data-thread=th2]').count()).toBe(0);
      await p.screenshot({ path: `${shots}/home-phone-inbox.png` });
      await row.tap();
      await p.waitForURL(u => new URL(u).pathname === '/inbox' && new URL(u).searchParams.get('t') === 'th12');
      await p.waitForSelector('.ib-read-head h2:has-text("Body oil formulation v2")');
      await expect.poll(() => state.threads.find(t => t.id === 'th12')!.labels.includes('UNREAD')).toBe(false);
    } finally { await ctx.close(); state.threads = state.threads.filter(t => t.id !== 'th12'); }
  }, 40000);

  it('on a phone: an email never scrolls on its own, each email has its own reply arrow, and iPhone autofill stays out', async () => {
    const wide = '<p>Hi Mariam, the formula is attached.</p><table width="900" style="width:900px"><tr><td>Jojoba oil</td><td>40%</td><td>Simmondsia Chinensis Seed Oil</td></tr></table>'
      + Array.from({ length: 30 }, (_, i) => `<p>Line ${i + 1} of the notes.</p>`).join('') + '<p>Last line.</p>';
    state.threads.push({ id: 'th11', labels: ['INBOX'], messages: [
      { id: 'ms11a', from: 'Anne Hub <anne@hub.test>', to: 'me@asani.test', cc: 'Ben Lab <ben@hub.test>', subject: 'Body oil samples', date: new Date(Date.now() - 7200000).toISOString(), html: wide },
      { id: 'ms11b', from: 'Mariam <me@asani.test>', to: 'anne@hub.test', subject: 'Re: Body oil samples', date: new Date(Date.now() - 3600000).toISOString(), text: 'Thank you!' }] });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await page.context().storageState() });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    const p = await ctx.newPage();
    try {
      await p.goto(base + '/inbox?mailbox=all&t=th11'); await p.waitForSelector('.ib-msg');
      // open the first email: it's shrunk to the screen's width, and the frame is as tall as the email (no scroll of its own)
      await p.tap('.ib-msg:first-child .ib-msg-head');
      const first = p.frameLocator('.ib-msg:first-child .ib-frame');
      await first.locator('text=Last line.').waitFor();
      await expect.poll(() => p.$eval('.ib-msg:first-child .ib-frame', (f: any) => {
        const d = f.contentDocument, b = d.body, r = b.getBoundingClientRect();
        return { wide: Math.round(r.right) <= f.clientWidth + 1, tall: Math.round(r.bottom) <= f.clientHeight + 1, scrolls: d.documentElement.scrollHeight > f.clientHeight + 1 || getComputedStyle(d.body).overflow !== 'hidden' };
      })).toEqual({ wide: true, tall: true, scrolls: false });
      expect(await p.getAttribute('.ib-msg:first-child .ib-frame', 'scrolling')).toBe('no');
      // a table that's too wide is fitted to the screen, so the words stay their normal size
      expect(await p.$eval('.ib-msg:first-child .ib-frame', (f: any) => f.contentDocument.body.style.zoom)).toBe('');
      // a newsletter made at a fixed width (that can't fit) is shrunk as a whole instead
      state.threads.find(t => t.id === 'th11')!.messages[1].html = '<div style="width:640px;min-width:640px">Spring newsletter</div><img width="640" height="300" style="width:640px;min-width:640px" alt="">';
      await p.goto(base + '/inbox?mailbox=all&t=th11'); await p.waitForSelector('.ib-msg:last-child .ib-frame');
      await expect.poll(() => p.$eval('.ib-msg:last-child .ib-frame', (f: any) => { const b = f.contentDocument.body; return Number(b.style.zoom) > 0.5 && Number(b.style.zoom) < 0.6 && Math.round(b.getBoundingClientRect().right) <= f.clientWidth + 1; })).toBe(true);
      await p.tap('.ib-msg:first-child .ib-msg-head'); await first.locator('text=Last line.').waitFor();
      await p.screenshot({ path: `${shots}/inbox-phone-email.png` });
      // its own reply arrow: Reply, Reply all, Forward; tapping elsewhere closes it
      await p.tap('.ib-msg:first-child .ib-msg-reply button');
      expect(await p.$$eval('.ib-msg:first-child .ib-msg-menu [role=menuitem]', b => b.map(x => x.textContent))).toEqual(['Reply', 'Reply all', 'Forward']);
      await p.screenshot({ path: `${shots}/inbox-phone-reply-menu.png` });
      const h2 = (await p.locator('.ib-read-head h2').boundingBox())!;
      await p.touchscreen.tap(h2.x + 10, h2.y + 10);
      await p.waitForSelector('.ib-msg-menu', { state: 'detached' });
      // tapping on the email itself closes it too (the email is in a frame of its own)
      await p.tap('.ib-msg:first-child .ib-msg-reply button');
      const box = (await p.locator('.ib-msg:first-child .ib-frame').boundingBox())!;
      expect(await p.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [box.x + 20, box.y + 15])).toMatch(/ib-frame|ib-msg-shade/);
      await p.touchscreen.tap(box.x + 20, box.y + 15);
      await p.waitForSelector('.ib-msg-menu', { state: 'detached' });
      // the bell's list closes on a tap on the email too
      await p.tap('button[aria-label="Notifications"]');
      await p.waitForSelector('.pop');
      // a spot on the email that the bell's list doesn't cover (it's longer when there's more to say)
      const pop = (await p.locator('.pop').boundingBox())!;
      const spot = { x: box.x + 20, y: Math.min(box.y + box.height - 10, 830, Math.max(box.y + 15, pop.y + pop.height + 20)) };
      expect(spot.y).toBeGreaterThan(pop.y + pop.height);
      expect(await p.evaluate(([x, y]) => document.elementFromPoint(x, y)?.className, [spot.x, spot.y])).toMatch(/ib-frame/);
      await p.touchscreen.tap(spot.x, spot.y);
      await p.waitForSelector('.pop', { state: 'detached' });
      // and so does tapping the arrow again
      await p.tap('.ib-msg:first-child .ib-msg-reply button'); await p.waitForSelector('.ib-msg-menu');
      await p.tap('.ib-msg:first-child .ib-msg-reply button');
      await p.waitForSelector('.ib-msg-menu', { state: 'detached' });
      await p.tap('.ib-msg:first-child .ib-msg-reply button');
      await p.tap('.ib-msg-menu [role=menuitem]:has-text("Reply all")');
      // the reply opens under that email, to the people on it
      await p.waitForSelector('.ib-msg:first-child .ib-compose');
      expect(await p.$$eval('.ib-compose .ib-chip', c => c.map(x => x.textContent))).toEqual(['Anne Hub', 'Ben Lab']);
      // nothing in it for iPhone to fill in from your own contact card
      expect(await p.$eval('.ib-compose', f => f.tagName + ' ' + f.getAttribute('autocomplete'))).toBe('FORM off');
      expect(await p.$$eval('.ib-compose input:not([type=file]), .ib-compose textarea', els => els.map(e => e.getAttribute('autocomplete')))).toEqual(['off', 'off', 'off', 'off', 'off']);
      await p.fill('.ib-compose textarea', 'Lovely, thank you both.');
      await p.tap('.ib-compose .ib-cbar button:has-text("Send")');
      await p.waitForSelector('.ib-compose', { state: 'detached' });
      const m = state.sent!.at(-1)!;
      expect(m.headers['In-Reply-To']).toBe('<ms11a@mail.test>');
      expect(m.headers.To).toBe('anne@hub.test');
      expect(m.headers.Cc).toBe('ben@hub.test');
    } finally { await ctx.close(); state.threads = state.threads.filter(t => t.id !== 'th11'); }
  }, 40000);

  it('on a phone: Word, Excel, PowerPoint, CSV and text attachments are previewed on the device', async () => {
    state.threads.push({ id: 'th10', labels: ['INBOX'], messages: [{ id: 'ms10', from: 'Ana Lima <ana@petalform.test>', to: 'me@asani.test', subject: 'Launch pack', date: new Date(Date.now() - 3600000).toISOString(), text: 'Everything for the launch.',
      attachments: [
        { id: 'doc1', name: 'Brief.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: await docx() },
        { id: 'xls1', name: 'Costs.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: await xlsx() },
        { id: 'ppt1', name: 'Launch.pptx', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', data: await pptx() },
        { id: 'csv1', name: 'Stockists.csv', mime: 'text/csv', data: 'Shop,City\n"Petal & Co, Ltd",Leeds\nBloom,York\n' },
        { id: 'txt1', name: 'Notes.txt', mime: 'text/plain', data: 'Remember the ribbon.' },
        { id: 'lo1', name: 'Formula.xlsx', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', data: new Uint8Array(readFileSync(new URL('./fixtures/formula-libreoffice.xlsx', import.meta.url))) },
        { id: 'old1', name: 'Old.doc', mime: 'application/msword', data: '\u00d0\u00cf\u0011\u00e0 old word' },
      ] }] });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await page.context().storageState(),
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    const p = await ctx.newPage();
    const pageErrors: string[] = []; p.on('pageerror', e => pageErrors.push(e.message));
    const open = async (name: string) => { await p.tap(`.ib-file:has-text("${name}")`); await p.waitForSelector('.att-viewer'); };
    const close = async () => { await p.tap('.att-close'); await p.waitForSelector('.att-viewer', { state: 'detached' }); };
    try {
      await p.goto(base + '/inbox?mailbox=all&t=th10'); await p.waitForSelector('.ib-file');
      // Word: the document itself, in a locked-down frame, its link made harmless
      await open('Brief.docx');
      const frame = p.frameLocator('.pv-frame');
      await frame.locator('text=Cloud Balm brief').waitFor();
      expect(await frame.locator('body').innerText()).toContain('Launch in spring, with the new lifestyle photography.');
      expect(await p.getAttribute('.pv-frame', 'sandbox')).toBe('allow-same-origin');
      expect(await frame.locator('a[href]').count()).toBe(0);
      await p.screenshot({ path: `${shots}/inbox-preview-word.png` });
      await close();
      // Excel: each sheet as a table, dates and percentages as Excel shows them
      await open('Costs.xlsx');
      await p.waitForSelector('.pv-grid');
      const cells = await p.$$eval('.pv-grid tbody tr', r => r.map(x => Array.from(x.querySelectorAll('td')).map(td => td.textContent)));
      // a blank row (missing from the file) stays blank; a formula shows its result, or itself when saved without one
      expect(cells).toEqual([['Item', 'Cost', 'Due', 'Margin'], ['Amber jars', '1250.5', '1 Jan 2026', '42%'], ['', '', '', ''], ['', '2501', '=B2+1', '']]);
      expect(await p.$$eval('.pv-grid tbody th', t => t.map(x => x.textContent))).toEqual(['1', '2', '3', '4']);
      expect(await p.$$eval('.pv-tabs button', b => b.map(x => x.textContent))).toEqual(['Costs', 'Notes']);
      await p.screenshot({ path: `${shots}/inbox-preview-excel.png` });
      await p.tap('.pv-tabs button:has-text("Notes")');
      await p.waitForSelector('.pv-grid td:has-text("Ship by Friday")');
      await close();
      // a spreadsheet saved by LibreOffice, with a blank row, a percentage and formulas
      await open('Formula.xlsx');
      await p.waitForSelector('.pv-grid td:has-text("Jojoba oil")');
      expect(await p.$$eval('.pv-grid tbody tr', r => r.map(x => Array.from(x.querySelectorAll('td')).map(td => td.textContent)))).toEqual([
        ['Ingredient', 'INCI', '%', 'Grams'], ['', '', '', ''], ['Jojoba oil', 'Simmondsia Chinensis Seed Oil', '40.0%', '200'], ['Vitamin E', 'Tocopherol', '0.01', '5']]);
      await close();
      // PowerPoint: the slide, with its words and picture where they sit
      await open('Launch.pptx');
      await p.waitForSelector('.pv-slide');
      expect(await p.textContent('.pv-slide')).toContain('Spring launch');
      expect(await p.textContent('.pv-slide')).toContain('• Cloud Balm in three scents');
      await p.waitForFunction(() => { const i = document.querySelector<HTMLImageElement>('.pv-slide img'); return !!i && i.complete && i.naturalWidth === 2; });
      const slide = (await p.locator('.pv-slide').boundingBox())!;
      expect(slide.width).toBeLessThanOrEqual(390); expect(Math.round(slide.width / slide.height * 100)).toBe(178);   // 16:9, fitted to the phone
      expect(await p.textContent('.pv-slides figcaption')).toBe('1 / 1');
      await p.screenshot({ path: `${shots}/inbox-preview-powerpoint.png` });
      await close();
      // CSV as a table (quotes and commas inside cells kept), text as it is
      await open('Stockists.csv');
      await p.waitForSelector('.pv-grid');
      expect(await p.$$eval('.pv-grid tbody tr', r => r.map(x => Array.from(x.querySelectorAll('td')).map(td => td.textContent)))).toEqual([['Shop', 'City'], ['Petal & Co, Ltd', 'Leeds'], ['Bloom', 'York']]);
      await close();
      await open('Notes.txt');
      expect(await p.textContent('.pv-text')).toBe('Remember the ribbon.');
      await close();
      // an older .doc can't be read here: it says so, and offers the file
      await open('Old.doc');
      await p.waitForSelector('.pv-fail:has-text("older Office file")');
      await close();
      expect(pageErrors).toEqual([]);
    } finally { await ctx.close(); state.threads = state.threads.filter(t => t.id !== 'th10'); }
  }, 40000);

  it('on a phone: an attachment opens inside the app, shows the picture, and closes again', async () => {
    // a real 2×2 pink PNG, the way it would come from Gmail
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4/+/f/xN79jCAGQwMDAAy3wUJkeRCswAAAABJRU5ErkJggg==', 'base64');
    state.threads.push({ id: 'th9', labels: ['INBOX'], messages: [{ id: 'ms9', from: 'Lee Park <lee@northstudio.test>', to: 'me@asani.test', subject: 'Lifestyle shots', date: new Date(Date.now() - 3600000).toISOString(), text: 'Two of the new ones.',
      attachments: [{ id: 'img1', name: '02-body-care-fragrance-lifestyle-en.jpg', mime: 'image/jpeg', data: new Uint8Array(png) }, { id: 'zip1', name: 'Artwork.zip', mime: 'application/zip', data: 'PK\u0003\u0004' }] }] });
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await page.context().storageState(),
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    const p = await ctx.newPage();
    try {
      await p.goto(base + '/inbox?mailbox=all&t=th9'); await p.waitForSelector('.ib-file');
      const where = p.url();
      await p.tap('.ib-file:has-text("lifestyle")');
      await p.waitForSelector('.att-viewer');
      // shown in the app (no trip to a file screen with no way back), the picture loaded
      expect(p.url()).toBe(where);
      await p.waitForFunction(() => { const i = document.querySelector<HTMLImageElement>('.att-stage img'); return !!i && i.complete && i.naturalWidth === 2; });
      expect(await p.textContent('.att-name')).toBe('02-body-care-fragrance-lifestyle-en.jpg');
      expect(await p.locator('.att-bar').getByText(/Save or share|Download/).isVisible()).toBe(true);
      const close = (await p.locator('.att-close').boundingBox())!;
      expect(close.width).toBeGreaterThanOrEqual(40);           // big enough to tap
      await p.screenshot({ path: `${shots}/inbox-attachment-phone.png` });
      await p.tap('.att-close');
      await p.waitForSelector('.att-viewer', { state: 'detached' });
      await p.waitForSelector('.ib-read-head h2:has-text("Lifestyle shots")');
      // a file with no preview says so, and still offers it
      await p.tap('.ib-file:has-text("Artwork.zip")');
      await p.waitForSelector('.att-none:has-text("No preview for this kind of file")');
      await p.keyboard.press('Escape');
      await p.waitForSelector('.att-viewer', { state: 'detached' });
    } finally { await ctx.close(); state.threads = state.threads.filter(t => t.id !== 'th9'); }
  }, 30000);

  it('the notifications list stays on screen: on a phone, a small phone and desktop', async () => {
    for (const [width, height, mobile] of [[390, 844, true], [320, 640, true], [1440, 900, false]] as const) {
      const ctx = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile, storageState: await page.context().storageState() });
      await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
      const p = await ctx.newPage();
      try {
        await p.goto(base + '/inbox?mailbox=all'); await p.waitForSelector('.ib-row');
        await p.click('[aria-label="Notifications"]');
        await p.waitForSelector('.pop.notes'); await p.waitForTimeout(250);   // past the opening animation
        const box = (await p.locator('.pop.notes').boundingBox())!, bell = (await p.locator('[aria-label="Notifications"]').boundingBox())!;
        expect(box.x, `left edge at ${width}px`).toBeGreaterThanOrEqual(10 - 0.5);
        expect(box.x + box.width, `right edge at ${width}px`).toBeLessThanOrEqual(width - 10 + 0.5);
        expect(box.y + box.height).toBeLessThanOrEqual(height);
        expect(await p.isVisible('.notes-head h3:has-text("Notifications")')).toBe(true);
        expect(await p.$eval('.pop.notes', e => getComputedStyle(e).backgroundColor)).toBe('rgb(255, 255, 255)');   // solid: nothing shows through
        if (!mobile) { expect(Math.abs(box.x + box.width - (bell.x + bell.width))).toBeLessThan(1); expect(Math.abs(box.width - 380)).toBeLessThan(1); }   // desktop: under the bell, as before
        else expect(Math.abs(box.width - Math.min(380, width - 20))).toBeLessThan(1);
        if (width === 390) await p.screenshot({ path: `${shots}/notifications-phone.png` });
      } finally { await ctx.close(); }
    }
  });

  it('on a phone: the list, then the email on its own screen', async () => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, storageState: await page.context().storageState(),
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
    await ctx.route((u: URL) => !u.href.startsWith(base), (r: any) => r.abort());
    const p = await ctx.newPage();
    try {
      await p.goto(base + '/inbox?mailbox=all'); await p.waitForSelector('.ib-row');
      // tapping anywhere outside a menu closes it: the bell, then the profile menu
      await p.tap('[aria-label="Notifications"]');
      await p.waitForSelector('.pop.notes');
      await p.touchscreen.tap(12, 830);      // below the panel, on the page
      await p.waitForSelector('.pop.notes', { state: 'detached' });
      await p.goto(base + '/inbox?mailbox=all'); await p.waitForSelector('.ib-row');
      await p.tap('[aria-label="Profile and settings"]');
      await p.waitForSelector('.pop.menu');
      await p.tap('h1');
      await p.waitForSelector('.pop.menu', { state: 'detached' });
      // an iPhone doesn't zoom in when you tap Reply (or any text box); a computer's page is left alone
      expect(await p.getAttribute('meta[name="viewport"]', 'content')).toContain('maximum-scale=1');
      await visit('/inbox?mailbox=all', '.ib-row');
      expect(await page.getAttribute('meta[name="viewport"]', 'content')).not.toContain('maximum-scale');
      expect(await p.isVisible('.ib-read')).toBe(false);
      // the tab bar: just the mailboxes, then an arrow for everything else
      const shown = () => p.$$eval('.ib-rail .ib-item', b => b.filter(x => (x as HTMLElement).offsetParent).map(x => (x as HTMLElement).innerText.trim()));
      expect(await shown()).toEqual(['All', 'Main', 'Customers', '']);
      await p.click('.ib-rail-more');
      expect(await shown()).toEqual(expect.arrayContaining(['Inbox', 'Sent', 'All mail', 'Deleted', 'Contacts']));
      await p.screenshot({ path: `${shots}/inbox-phone-filters.png` });
      await p.click('.ib-item:has-text("Sent")');
      await p.click('.ib-rail-more');
      expect(await shown()).toEqual(['All', 'Main', 'Customers', 'Sent']);
      await p.click('.ib-rail-more'); await p.click('.ib-item:has-text("Inbox")'); await p.click('.ib-rail-more');
      await p.waitForSelector('.ib-row[data-thread="th2"]');
      await p.click('.ib-row[data-thread="th2"] .ib-row-main');
      await p.waitForSelector('.ib-read-head h2');
      expect(await p.isVisible('.ib-list')).toBe(false);
      await p.waitForTimeout(300);
      await p.screenshot({ path: `${shots}/inbox-phone.png` });
      // the reply box keeps the usual text size (not blown up to 16px)
      await p.click('.ib-tools .ib-tool:has-text("Reply")');
      await p.waitForSelector('.ib-compose');
      const sizes = await p.$$eval('.ib-compose input, .ib-compose textarea, .ib-compose [contenteditable]', e => e.map(x => parseFloat(getComputedStyle(x).fontSize)));
      expect(sizes.length).toBeGreaterThan(0);
      expect(Math.max(...sizes)).toBeLessThan(16);
      await p.click('.ib-compose button:has-text("Discard")');
      await p.click('.ib-back');
      await p.waitForSelector('.ib-list');
      const wide = await p.evaluate(() => [...document.querySelectorAll('main *')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > 391 && !e.closest('.ib-rail'); }).length);
      expect(wide).toBe(0);
    } finally { await ctx.close(); }
  }, 40000);

  it('before Gmail is connected, it asks you to connect it', async () => {
    await env.DB.prepare("UPDATE oauth_tokens SET scope = 'openid email https://www.googleapis.com/auth/calendar.events' WHERE user_id = ?").bind(adminId).run();
    await visit('/inbox', '.ib-connect');
    expect(await page.getAttribute('.ib-connect a', 'href')).toBe('/api/auth/google?consent=1&gmail=1');
    expect(await page.textContent('.ib-connect')).toContain('restore it for 30 days');
  });
});
