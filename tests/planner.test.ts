// Planner: Google Calendar managed in Aṣani HQ (two-way, no copies), repeating tasks, subtasks and milestones.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../functions/_lib/core';
import { eventBody, mapGoogleEvent, videoLinkIn } from '../functions/_lib/gcal';
import { cleanChecklist, cleanMilestones, nextDue, progressOf } from '../shared/planner';
import { call, makeUser, startEnv } from './helpers';
import { mockGoogleCalendar, type MockEvent } from './google-mock';

describe('repeating tasks, subtasks and milestones', () => {
  it('the next date keeps the time, steps on, and never lands in the past', () => {
    const today = new Date('2026-12-17T10:00:00Z');
    expect(nextDue('2026-12-17T09:30:00.000Z', 'daily', today)).toBe('2026-12-18T09:30:00.000Z');
    expect(nextDue('2026-12-18', 'weekly', today)).toBe('2026-12-25');
    expect(nextDue('2026-12-18', 'fortnightly', today)).toBe('2027-01-01');
    expect(nextDue('2026-12-18', 'weekdays', today)).toBe('2026-12-21');          // Friday → Monday
    expect(nextDue('2026-01-31', 'monthly', new Date('2026-01-20'))).toBe('2026-02-28');
    expect(nextDue('2026-01-31', 'monthly', new Date('2026-03-02'))).toBe('2026-03-31'); // keeps the 31st, no drift
    expect(nextDue('2024-02-29', 'yearly', new Date('2024-03-01'))).toBe('2025-02-28');
    // ticked off three days late: comes back from today, not three days ago
    expect(nextDue('2026-12-14', 'daily', today)).toBe('2026-12-17');
  });
  it('subtasks and milestones are cleaned: blank lines dropped, ids kept, bad dates removed', () => {
    const c = cleanChecklist([{ id: 'a', text: '  Draft copy ', done: 1 }, { text: '' }, { text: 'Send' }, 'junk'])!;
    expect(c.map(x => [x.text, x.done])).toEqual([['Draft copy', true], ['Send', false]]);
    expect(c[0].id).toBe('a'); expect(c[1].id).toMatch(/\w+/);
    expect(cleanChecklist([])).toBeNull(); expect(cleanChecklist('x')).toBeNull();
    const m = cleanMilestones([{ title: 'Samples', date: '2027-01-10' }, { title: 'Print', date: 'soon' }, { title: ' ' }])!;
    expect(m.map(x => [x.title, x.date])).toEqual([['Samples', '2027-01-10'], ['Print', null]]);
    expect(progressOf([{ done: true }, { done: false }])).toBe(.5);
  });
});

describe('Google events read in full', () => {
  const ev = {
    id: 'g1', summary: 'Packaging call', status: 'confirmed', htmlLink: 'https://calendar.google.com/x',
    start: { dateTime: '2026-12-18T10:00:00Z' }, end: { dateTime: '2026-12-18T10:30:00Z' },
    description: 'Agenda: proofs', location: 'Studio 2, Hackney',
    organizer: { email: 'ana@printer.test', displayName: 'Ana' },
    attendees: [{ email: 'ana@printer.test', organizer: true, responseStatus: 'accepted', displayName: 'Ana' }, { email: 'me@asani.test', self: true, responseStatus: 'needsAction' },
      { email: 'room@resource.calendar.google.com', resource: true, responseStatus: 'accepted' }],
    conferenceData: { conferenceSolution: { name: 'Google Meet' }, entryPoints: [{ entryPointType: 'video', uri: 'https://meet.google.com/aaa-bbbb-ccc' }, { entryPointType: 'phone', uri: 'tel:+44-20-0000-0000' }] },
    attachments: [{ fileUrl: 'https://drive.google.com/file/d/1/view', title: 'Proofs.pdf', mimeType: 'application/pdf' }],
    reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] },
    extendedProperties: { private: { asaniNotes: 'Ask about foil' } }, recurringEventId: 'base',
  };
  it('keeps attendees and replies, the meeting link, attachments, reminders and private notes', () => {
    const m = mapGoogleEvent(ev);
    expect(m).toMatchObject({ title: 'Packaging call', allDay: false, meet: 'https://meet.google.com/aaa-bbbb-ccc', meetLabel: 'Google Meet', phone: '+44-20-0000-0000',
      location: 'Studio 2, Hackney', description: 'Agenda: proofs', myResponse: 'needsAction', canEdit: false, recurring: true, notes: 'Ask about foil',
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] } });
    expect(m.attendees.map(a => [a.email, a.response])).toEqual([['ana@printer.test', 'accepted'], ['me@asani.test', 'needsAction']]); // rooms aren't people
    expect(m.attachments[0]).toMatchObject({ title: 'Proofs.pdf', url: 'https://drive.google.com/file/d/1/view' });
  });
  it('finds Zoom and Teams links in the location or description', () => {
    expect(videoLinkIn('Zoom: https://us02web.zoom.us/j/123456?pwd=abc')).toBe('https://us02web.zoom.us/j/123456?pwd=abc');
    expect(videoLinkIn(null, 'Join https://teams.microsoft.com/l/meetup-join/19%3a/0 now')).toBe('https://teams.microsoft.com/l/meetup-join/19%3a/0');
    expect(videoLinkIn('The office')).toBeNull();
    expect(mapGoogleEvent({ id: 'z', summary: 'x', start: { date: '2026-12-18' }, end: { date: '2026-12-19' }, location: 'https://zoom.us/j/9', organizer: { self: true } }))
      .toMatchObject({ allDay: true, meet: 'https://zoom.us/j/9', meetLabel: 'Zoom', location: null, canEdit: true });
  });
  it('builds only what changed, and checks it', () => {
    expect(eventBody({ start: '2026-12-18T11:00:00Z', end: '2026-12-18T11:30:00Z', allDay: false }).body).toEqual({
      start: { dateTime: '2026-12-18T11:00:00.000Z', timeZone: 'Europe/London', date: null }, end: { dateTime: '2026-12-18T11:30:00.000Z', timeZone: 'Europe/London', date: null } });
    // an all-day event's end day is inclusive here; Google's is the day after
    expect(eventBody({ start: '2026-12-18', end: '2026-12-19', allDay: true }).body.end).toEqual({ date: '2026-12-20', dateTime: null });
    expect(eventBody({ start: '2026-12-18T11:00:00Z', end: '2026-12-18T10:00:00Z', allDay: false }).error).toMatch(/ends before/);
    expect(eventBody({ guests: ['not-an-email'] }).error).toMatch(/isn’t an email/);
    expect(eventBody({ attachments: [{ url: 'https://dropbox.com/x' }] }).error).toMatch(/Google Drive/);
    // a guest who already replied keeps their reply when the list changes
    const kept = eventBody({ guests: ['ana@printer.test', 'new@x.test'] }, ev).body.attendees;
    expect(kept).toEqual(expect.arrayContaining([expect.objectContaining({ email: 'ana@printer.test', responseStatus: 'accepted' }), { email: 'new@x.test' }]));
    expect(eventBody({ response: 'accepted' }, ev).body.attendees.find((a: any) => a.self).responseStatus).toBe('accepted');
  });
});

describe('the Planner API with Google Calendar connected', () => {
  let env: Env, dispose: () => Promise<void>, admin: { id: string; cookie: string }, viewer: { id: string; cookie: string };
  let g: ReturnType<typeof mockGoogleCalendar>;
  const state: { events: MockEvent[] } = { events: [] };
  const day = (n: number) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const json = (path: string, method = 'GET', body?: any, cookie = admin.cookie) => call(env, path, { method, cookie, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    .then(async r => ({ status: r.status, body: await r.json().catch(() => null) as any }));
  beforeAll(async () => {
    ({ env, dispose } = await startEnv());
    admin = await makeUser(env, 'super_admin'); viewer = await makeUser(env, 'viewer');
    await json('/admin/integrations/google/keys', 'PUT', { values: { GOOGLE_CLIENT_ID: 'abc.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'g-secret-1111' } });
    await env.DB.prepare("INSERT INTO oauth_tokens (user_id, provider, refresh_token, access_token, expires_at, scope) VALUES (?, 'google', 'r1', 'ya29.ok', ?, 'openid email https://www.googleapis.com/auth/calendar.events')")
      .bind(admin.id, Math.floor(Date.now() / 1000) + 3600).run();
    state.events = [
      { id: 'mine1', summary: 'Team stand-up', start: { dateTime: `${day(1)}T09:00:00Z` }, end: { dateTime: `${day(1)}T09:30:00Z` }, organizer: { email: 'me@asani.test', self: true }, status: 'confirmed' },
      { id: 'theirs1', summary: 'Supplier call', start: { dateTime: `${day(2)}T14:00:00Z` }, end: { dateTime: `${day(2)}T15:00:00Z` }, organizer: { email: 'ana@printer.test' }, status: 'confirmed',
        attendees: [{ email: 'ana@printer.test', organizer: true, responseStatus: 'accepted' }, { email: 'me@asani.test', self: true, responseStatus: 'needsAction' }], hangoutLink: 'https://meet.google.com/xyz-abcd-efg' },
      { id: 'gone', summary: 'Cancelled', start: { dateTime: `${day(1)}T12:00:00Z` }, end: { dateTime: `${day(1)}T13:00:00Z` }, status: 'cancelled' },
    ];
    g = mockGoogleCalendar(state);
  });
  afterAll(async () => { g?.restore(); await dispose?.(); });
  const feed = async () => (await json(`/calendar?from=${day(-1)}T00:00:00Z&to=${day(30)}T00:00:00Z`)).body;

  it('“Save and test” on Google checks the calendar with the permission the app has (events), not the calendar list', async () => {
    const r = await json('/admin/integrations/google/test', 'POST');
    expect(r.body.error).toBeUndefined();
    expect(r.body.message).toBe('Your Google Calendar is connected.');
    expect(g.calls.some(c => c.path === '/calendar/v3/calendars/primary/events' && c.query.maxResults === '1')).toBe(true);
    const st = (await json('/admin/integrations')).body.find((i: any) => i.key === 'google');
    expect(st.last_error ?? null).toBeNull();
    expect(st.last_sync).toBeTruthy();
  });

  it('Google events sit alongside tasks and project milestones, with their details', async () => {
    const t = await json('/records/tasks', 'POST', { title: 'Order boxes', status: 'not started', due: `${day(3)}T16:00:00.000Z`, subtasks: [{ text: 'Get quote' }, { text: 'Pay', done: true }] });
    const p = await json('/records/projects', 'POST', { name: 'Relaunch', status: 'active', deadline: day(20), milestones: [{ title: 'Photography', date: day(5) }, { title: 'Undated' }] });
    const f = await feed();
    expect(f.google).toMatchObject({ connected: true });
    const titles = f.items.map((i: any) => i.title);
    expect(titles).toEqual(expect.arrayContaining(['Team stand-up', 'Supplier call', 'Order boxes', 'Photography', 'Relaunch']));
    expect(titles).not.toContain('Cancelled');
    expect(f.items.find((i: any) => i.title === 'Supplier call')).toMatchObject({ source: 'google', meet: 'https://meet.google.com/xyz-abcd-efg', canEdit: false, myResponse: 'needsAction' });
    expect(f.items.find((i: any) => i.title === 'Order boxes')).toMatchObject({ collection: 'tasks', subtasks: [1, 2] });
    expect(f.items.find((i: any) => i.title === 'Photography')).toMatchObject({ kind: 'milestone', record: p.body.id, start: day(5), sub: 'Relaunch', allDay: true });
    expect(t.status).toBe(200);
  });

  it('creates an event with guests, a Meet link, reminders and notes, straight into Google', async () => {
    const r = await json('/calendar/events', 'POST', { title: 'Photo shoot', start: `${day(4)}T10:00:00.000Z`, end: `${day(4)}T12:00:00.000Z`, allDay: false,
      guests: ['sam@studio.test'], addMeet: true, description: 'Bring props', reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 30 }] }, notes: 'Budget £400' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ title: 'Photo shoot', meet: 'https://meet.google.com/abc-defg-hij', notes: 'Budget £400', canEdit: true });
    expect(r.body.attendees.map((a: any) => a.email)).toEqual(['sam@studio.test']);
    const post = g.calls.find(c => c.method === 'POST')!;
    expect(post.query).toMatchObject({ conferenceDataVersion: '1', sendUpdates: 'all' });
    expect(post.body.start).toEqual({ dateTime: `${day(4)}T10:00:00.000Z`, timeZone: 'Europe/London' });
    // one event in Google, nothing copied into Aṣani HQ
    expect(state.events.filter(e => e.summary === 'Photo shoot')).toHaveLength(1);
    expect((await env.DB.prepare("SELECT COUNT(*) n FROM records WHERE data LIKE '%Photo shoot%'").first<any>()).n).toBe(0);
  });

  it('moving and editing an event changes it in Google; a later change in Google shows here', async () => {
    const moved = await json('/calendar/events/mine1', 'PATCH', { start: `${day(1)}T11:15:00.000Z`, end: `${day(1)}T11:45:00.000Z`, allDay: false });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ start: `${day(1)}T11:15:00.000Z`, end: `${day(1)}T11:45:00.000Z` });
    expect(g.calls.at(-1)!.body).toEqual({ start: expect.any(Object), end: expect.any(Object) });      // only the times were sent
    const edited = await json('/calendar/events/mine1', 'PATCH', { title: 'Stand-up', location: 'Studio', description: 'Weekly plan' });
    expect(edited.body).toMatchObject({ title: 'Stand-up', location: 'Studio', description: 'Weekly plan', start: `${day(1)}T11:15:00.000Z` });
    // someone renames it in Google itself
    state.events = state.events.map(e => e.id === 'mine1' ? { ...e, summary: 'Stand-up (renamed in Google)' } : e);
    expect((await feed()).items.map((i: any) => i.title)).toContain('Stand-up (renamed in Google)');
    // a move needs to say whether it's all day
    expect((await json('/calendar/events/mine1', 'PATCH', { start: `${day(1)}T11:00:00.000Z` })).status).toBe(400);
  });

  it('a guest can reply, set reminders and keep notes, but not change the organiser’s event', async () => {
    expect((await json('/calendar/events/theirs1', 'PATCH', { title: 'Mine now' })).status).toBe(403);
    expect((await json('/calendar/events/theirs1', 'PATCH', { start: `${day(3)}T09:00:00Z`, allDay: false })).status).toBe(403);
    const rsvp = await json('/calendar/events/theirs1', 'PATCH', { response: 'accepted' });
    expect(rsvp.status).toBe(200);
    expect(rsvp.body.myResponse).toBe('accepted');
    expect(g.calls.at(-1)!.query.sendUpdates).toBe('all');                     // the organiser hears back
    const notes = await json('/calendar/events/theirs1', 'PATCH', { notes: 'Ask for the PDF' });
    expect(notes.body.notes).toBe('Ask for the PDF');
    expect(g.calls.at(-1)!.query.sendUpdates).toBe('none');                    // private notes tell nobody
  });

  it('an event can be filed under a calendar category, kept privately beside your notes; removed categories read as Meetings', async () => {
    // a guest's copy: their notes from the last test stay when the category is set, and the other way round
    const set = await json('/calendar/events/theirs1', 'PATCH', { category: 'content' });
    expect(set.status).toBe(200);
    expect(set.body).toMatchObject({ category: 'content', notes: 'Ask for the PDF' });
    expect(g.calls.at(-1)!.body).toEqual({ extendedProperties: { private: { asaniNotes: 'Ask for the PDF', asaniCategory: 'content' } } });
    expect(g.calls.at(-1)!.query.sendUpdates).toBe('none');                    // nobody is told
    expect((await json('/calendar/events/theirs1', 'PATCH', { notes: 'Bring samples' })).body).toMatchObject({ category: 'content', notes: 'Bring samples' });
    // on the calendar it wears that category; an event without one is a meeting
    const items = (await feed()).items;
    expect(items.find((i: any) => i.id === 'theirs1').category).toBe('content');
    expect(items.find((i: any) => i.id === 'mine1').category).toBe('meeting');
    // only real categories; Meetings (or nothing) clears it
    expect((await json('/calendar/events/theirs1', 'PATCH', { category: 'made-up' })).status).toBe(400);
    expect((await json('/calendar/events/theirs1', 'PATCH', { category: 'meeting' })).body.category).toBe(null);
    expect((await feed()).items.find((i: any) => i.id === 'theirs1').category).toBe('meeting');
    // a new event can be filed straight away
    const made = await json('/calendar/events', 'POST', { title: 'Wholesale lunch', start: `${day(4)}T12:00:00.000Z`, end: `${day(4)}T13:00:00.000Z`, allDay: false, category: 'campaign' });
    expect(made.body.category).toBe('campaign');
    expect((await json('/calendar/events', 'POST', { title: 'x', start: `${day(4)}T12:00:00.000Z`, allDay: false, category: 'nope' })).status).toBe(400);
    // a category that's been removed since reads as Meetings
    const cats = (await json('/me')).body.categories;
    await json('/planner/categories', 'PUT', { categories: [...cats, { label: 'Wholesale', colour: '#9DBB9A' }] });
    await json(`/calendar/events/${made.body.id}`, 'PATCH', { category: 'c-wholesale' });
    expect((await feed()).items.find((i: any) => i.id === made.body.id).category).toBe('c-wholesale');
    expect((await json('/planner/categories', 'PUT', { categories: cats })).status).toBe(200);
    expect((await feed()).items.find((i: any) => i.id === made.body.id).category).toBe('meeting');
    const log = await env.DB.prepare("SELECT summary FROM audit_log WHERE entity_type = 'calendar_event' AND summary LIKE 'Changed the category%' ORDER BY rowid LIMIT 1").first<any>();
    expect(log.summary).toBe('Changed the category of Google Calendar event “Supplier call”');
    await json(`/calendar/events/${made.body.id}`, 'DELETE');
  });

  it('deletes in Google; a missing event says so; people without Planner access are turned away', async () => {
    const created = await json('/calendar/events', 'POST', { title: 'Temp', start: `${day(6)}T10:00:00.000Z`, allDay: false });
    expect((await json(`/calendar/events/${created.body.id}`, 'DELETE')).status).toBe(200);
    expect(state.events.some(e => e.id === created.body.id)).toBe(false);
    expect((await json('/calendar/events/nope', 'GET')).status).toBe(404);
    const log = await env.DB.prepare("SELECT summary FROM audit_log WHERE entity_type = 'calendar_event' ORDER BY rowid").all<any>();
    expect(log.results.map((r: any) => r.summary)).toEqual(expect.arrayContaining(['Added Google Calendar event “Photo shoot”', 'Moved Google Calendar event “Team stand-up”', 'Deleted Google Calendar event “Temp”']));
    expect((await json('/calendar/events/mine1', 'PATCH', { title: 'x' }, viewer.cookie)).status).toBe(403);
  });

  it('a repeating task, ticked off, adds the next one once, with its subtasks unticked', async () => {
    const t = await json('/records/tasks', 'POST', { title: 'Weekly stock check', status: 'not started', due: `${day(0)}T09:00:00.000Z`, recurrence: 'weekly', subtasks: [{ text: 'Count', done: true }] });
    const done = await json(`/records/tasks/${t.body.id}`, 'PATCH', { status: 'completed' });
    expect(done.body._automation).toMatch(/^Done\. The next one is due/);
    const all = (await json('/records/tasks')).body.filter((x: any) => x.title === 'Weekly stock check');
    expect(all).toHaveLength(2);
    const next = all.find((x: any) => x.id !== t.body.id);
    expect(next).toMatchObject({ status: 'not started', recurrence: 'weekly', due: nextDue(`${day(0)}T09:00:00.000Z`, 'weekly') });
    expect(next.subtasks[0]).toMatchObject({ text: 'Count', done: false });
    // un-tick and tick again: still only one next task
    await json(`/records/tasks/${t.body.id}`, 'PATCH', { status: 'in progress' });
    await json(`/records/tasks/${t.body.id}`, 'PATCH', { status: 'completed' });
    expect((await json('/records/tasks')).body.filter((x: any) => x.title === 'Weekly stock check')).toHaveLength(2);
    // an unknown repeat rule isn't saved
    expect((await json('/records/tasks', 'POST', { title: 'Odd', recurrence: 'hourly' })).body.recurrence ?? null).toBeNull();
  });
});

describe('calendar categories, edited from the Planner', () => {
  let env: Env, dispose: () => Promise<void>, admin: { id: string; cookie: string }, editor: { id: string; cookie: string }, viewer: { id: string; cookie: string };
  beforeAll(async () => { ({ env, dispose } = await startEnv()); admin = await makeUser(env, 'super_admin'); editor = await makeUser(env, 'editor'); viewer = await makeUser(env, 'viewer'); });
  afterAll(async () => dispose());
  const req = async (path: string, who: { cookie: string }, method = 'GET', body?: any) => {
    const r = await call(env, path, { method, cookie: who.cookie, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
    return { status: r.status, body: await r.json() as any };
  };
  const cats = async () => (await req('/me', admin)).body.categories as { id: string; label: string; colour: string }[];

  it('rename, recolour and add; a new one gets its own id; everything filed under a category keeps it', async () => {
    const before = await cats();
    const t = await req('/records/tasks', editor, 'POST', { title: 'Shoot', status: 'not started', category: 'content' });
    const next = before.map(c => c.id === 'content' ? { ...c, label: '  Social   posts ', colour: '#aabbcc' } : c);
    const r = await req('/planner/categories', editor, 'PUT', { categories: [...next, { label: 'Wholesale', colour: '#9DBB9A' }, { id: 'made-up', label: 'Press', colour: '#E2C36F' }] });
    expect(r.status).toBe(200);
    const after = await cats();
    expect(after.find(c => c.id === 'content')).toEqual({ id: 'content', label: 'Social posts', colour: '#AABBCC' });
    expect(after.slice(-2).map(c => [c.id, c.label])).toEqual([['c-wholesale', 'Wholesale'], ['c-press', 'Press']]);
    const row = await env.DB.prepare('SELECT json_extract(data, \'$.category\') c FROM records WHERE id = ?').bind(t.body.id).first<any>();
    expect(row.c).toBe('content');
    const log = await env.DB.prepare("SELECT summary FROM audit_log WHERE entity_id = 'categories' ORDER BY rowid DESC LIMIT 1").first<any>();
    expect(log.summary).toBe('Changed the calendar categories');
  });
  it('turns away bad lists, the app’s own categories and ones in use; viewers can’t edit', async () => {
    const list = await cats();
    const put = (categories: any, who = editor) => req('/planner/categories', who, 'PUT', { categories });
    expect((await put([])).status).toBe(400);
    expect((await put([...list, { label: ' ', colour: '#ffffff' }])).body.error).toMatch(/needs a name/);
    expect((await put([...list, { label: 'Odd', colour: 'red' }])).body.error).toMatch(/needs a colour/);
    expect((await put([...list, { label: 'social POSTS', colour: '#ffffff' }])).body.error).toMatch(/two categories called/);
    expect((await put(list.filter(c => c.id !== 'meeting'))).body.error).toMatch(/used by the app itself/);
    // Wholesale is used by a task (and later a project): it can't go until they move
    const t = await req('/records/tasks', editor, 'POST', { title: 'Trade show', status: 'not started', category: 'c-wholesale' });
    const r = await put(list.filter(c => c.id !== 'c-wholesale'));
    expect(r.status).toBe(409); expect(r.body.error).toMatch(/used by 1 task or project/);
    expect((await req('/planner/categories/usage', editor)).body.usage['c-wholesale']).toBe(1);
    // an unused one (Press) goes
    expect((await put(list.filter(c => c.id !== 'c-press'))).status).toBe(200);
    expect((await cats()).some(c => c.id === 'c-press')).toBe(false);
    // once the task is archived it no longer holds the category
    await req(`/records/tasks/${t.body.id}`, editor, 'DELETE');
    expect((await req('/planner/categories/usage', editor)).body.usage['c-wholesale']).toBe(0);
    expect((await put(list.filter(c => c.id !== 'c-press'), viewer)).status).toBe(403);
    expect((await cats()).length).toBe(list.length - 1);
  });
});
