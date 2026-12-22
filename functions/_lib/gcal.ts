import { markSync, type Env } from './core';

// Google Calendar, read and written live: Google is the only copy of an event. Aṣani HQ reads the
// person's primary calendar each time the Planner asks, and every edit, move, reply or delete is sent
// straight to Google, so nothing is duplicated and changes made in Google show up on the next look.
// Needs the calendar.events scope (asked for at sign-in), which covers reading and writing events.

const TZ = 'Europe/London';
const API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

export const googleConfigured = (env: Env) => !!env.GOOGLE_CLIENT_ID && !!env.GOOGLE_CLIENT_SECRET;

export async function googleAccess(env: Env, userId: string): Promise<string | null> {
  const row = await env.DB.prepare("SELECT * FROM oauth_tokens WHERE user_id = ? AND provider = 'google'").bind(userId).first<any>();
  if (!row) return null;
  if (row.access_token && row.expires_at > Date.now() / 1000 + 60) return row.access_token;
  if (!row.refresh_token) return null;
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, refresh_token: row.refresh_token, grant_type: 'refresh_token' }),
  });
  const j: any = await res.json();
  if (!res.ok) {
    await markSync(env, 'google', j.error_description || j.error || 'token refresh failed');
    if (j.error === 'invalid_grant') await env.DB.prepare("DELETE FROM oauth_tokens WHERE user_id = ? AND provider = 'google'").bind(userId).run();
    return null;
  }
  await env.DB.prepare("UPDATE oauth_tokens SET access_token = ?, expires_at = ? WHERE user_id = ? AND provider = 'google'")
    .bind(j.access_token, Math.floor(Date.now() / 1000) + j.expires_in, userId).run();
  return j.access_token;
}

// ── reading ──────────────────────────────────────────────────────────────
export type Attendee = { email: string; name: string | null; response: 'accepted' | 'declined' | 'tentative' | 'needsAction'; organizer: boolean; self: boolean; optional: boolean };
export type GEvent = {
  id: string; title: string; start: string; end: string; allDay: boolean; link: string | null;
  meet: string | null; meetLabel: string | null; phone: string | null; location: string | null; description: string | null;
  attendees: Attendee[]; organizer: { email: string | null; name: string | null; self: boolean } | null;
  myResponse: Attendee['response'] | null; canEdit: boolean; recurring: boolean;
  attachments: { title: string; url: string; icon: string | null; mime: string | null }[];
  reminders: { useDefault: boolean; overrides: { method: 'popup' | 'email'; minutes: number }[] };
  notes: string | null; status: string;
  category: string | null;   // your own calendar category for it (kept privately on your copy, like notes); none means Meetings
};

// a video call link: Google Meet first, then Zoom, Teams, Webex or Whereby links in the location or description
const VIDEO = /https:\/\/(?:[\w-]+\.)?(?:zoom\.us\/(?:j|my|w)\/|meet\.google\.com\/|teams\.microsoft\.com\/l\/meetup-join\/|teams\.live\.com\/meet\/|[\w-]+\.webex\.com\/|whereby\.com\/)[^\s"'<>)]+/i;
export const videoLinkIn = (...texts: (string | null | undefined)[]) => { for (const t of texts) { const m = t && t.match(VIDEO); if (m) return m[0]; } return null; };
const videoName = (url: string) => /zoom\.us/.test(url) ? 'Zoom' : /meet\.google/.test(url) ? 'Google Meet' : /teams\./.test(url) ? 'Microsoft Teams' : /webex/.test(url) ? 'Webex' : /whereby/.test(url) ? 'Whereby' : 'Video call';

export function mapGoogleEvent(e: any): GEvent {
  const points: any[] = e.conferenceData?.entryPoints || [];
  const video = e.hangoutLink || points.find(p => p.entryPointType === 'video')?.uri || videoLinkIn(e.location, e.description);
  const attendees: Attendee[] = (e.attendees || []).filter((a: any) => !a.resource).map((a: any) => ({
    email: a.email, name: a.displayName || null, response: a.responseStatus || 'needsAction', organizer: !!a.organizer, self: !!a.self, optional: !!a.optional,
  }));
  const organizerSelf = !!e.organizer?.self || (!e.organizer && !!e.creator?.self);
  return {
    id: e.id, title: e.summary || '(no title)', start: e.start?.dateTime || e.start?.date, end: e.end?.dateTime || e.end?.date,
    allDay: !e.start?.dateTime, link: e.htmlLink || null,
    meet: video || null, meetLabel: video ? (e.conferenceData?.conferenceSolution?.name || videoName(video)) : null,
    phone: points.find(p => p.entryPointType === 'phone')?.uri?.replace(/^tel:/, '') || null,
    // a location that is only the video link isn't a place
    location: e.location && !(video && e.location.trim() === video) ? e.location : null,
    description: e.description || null,
    attendees, organizer: e.organizer ? { email: e.organizer.email || null, name: e.organizer.displayName || null, self: !!e.organizer.self } : null,
    myResponse: attendees.find(a => a.self)?.response || null,
    // the organiser can change an event; guests only when the organiser lets them
    canEdit: organizerSelf || !!e.guestsCanModify,
    recurring: !!e.recurringEventId,
    attachments: (e.attachments || []).map((a: any) => ({ title: a.title || 'Attachment', url: a.fileUrl, icon: a.iconLink || null, mime: a.mimeType || null })),
    reminders: { useDefault: e.reminders?.useDefault !== false, overrides: (e.reminders?.overrides || []).map((r: any) => ({ method: r.method === 'email' ? 'email' : 'popup', minutes: +r.minutes || 0 })) },
    notes: e.extendedProperties?.private?.asaniNotes || null,
    category: e.extendedProperties?.private?.asaniCategory || null,
    status: e.status || 'confirmed',
  };
}

export async function calendarEvents(env: Env, userId: string, from: string, to: string) {
  if (!googleConfigured(env)) return { connected: false, available: false, events: [] as GEvent[] };
  const token = await googleAccess(env, userId);
  if (!token) return { connected: false, available: true, events: [] as GEvent[] };
  const url = API + '?' + new URLSearchParams({
    timeMin: new Date(from).toISOString(), timeMax: new Date(to).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const j: any = await res.json();
  if (!res.ok) { await markSync(env, 'google', j.error?.message || 'Calendar error'); return { connected: true, available: true, error: j.error?.message || 'Calendar error', events: [] as GEvent[] }; }
  await markSync(env, 'google');
  return { connected: true, available: true, events: (j.items || []).filter((e: any) => e.status !== 'cancelled').map(mapGoogleEvent) as GEvent[] };
}

// ── writing ──────────────────────────────────────────────────────────────
export type EventInput = {
  title?: string; start?: string; end?: string | null; allDay?: boolean; location?: string | null; description?: string | null;
  guests?: string[]; addMeet?: boolean; reminders?: { useDefault: boolean; overrides?: { method: string; minutes: number }[] } | null;
  attachments?: { title?: string; url: string }[]; notes?: string | null; response?: 'accepted' | 'declined' | 'tentative';
  category?: string | null;   // checked against the calendar categories by the route
  repeat?: string | null;   // new events only: daily, weekdays, weekly, monthly or yearly
};
const RRULE: Record<string, string> = { daily: 'RRULE:FREQ=DAILY', weekdays: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', weekly: 'RRULE:FREQ=WEEKLY', monthly: 'RRULE:FREQ=MONTHLY', yearly: 'RRULE:FREQ=YEARLY' };
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const day = (s: string) => s.slice(0, 10);
const addDay = (d: string, n: number) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// what the person typed, checked, as a Google event body: only the parts given are sent, so a move changes only the times
export function eventBody(input: EventInput, existing?: any): { body: any; error?: string } {
  const b: any = {};
  if (input.title !== undefined) { const t = String(input.title || '').trim(); if (!t) return { body: b, error: 'Add a title.' }; b.summary = t.slice(0, 300); }
  if (input.start !== undefined) {
    if (!input.start || isNaN(Date.parse(input.start))) return { body: b, error: 'Choose when it starts.' };
    if (input.allDay) {
      const s = day(input.start), e = input.end ? day(input.end) : s;   // input.end is the last day, inclusive
      if (e < s) return { body: b, error: 'The event ends before it starts.' };
      b.start = { date: s, dateTime: null }; b.end = { date: addDay(e, 1), dateTime: null };
    } else {
      const s = new Date(input.start), e = input.end ? new Date(input.end) : new Date(s.getTime() + 3600000);
      if (isNaN(+e) || e <= s) return { body: b, error: 'The event ends before it starts.' };
      b.start = { dateTime: s.toISOString(), timeZone: TZ, date: null }; b.end = { dateTime: e.toISOString(), timeZone: TZ, date: null };
    }
  }
  if (input.location !== undefined) b.location = String(input.location || '').slice(0, 500);
  if (input.description !== undefined) b.description = String(input.description || '').slice(0, 8000);
  if (input.guests !== undefined) {
    const list = [...new Set((input.guests || []).map(g => String(g).trim().toLowerCase()).filter(Boolean))];
    const bad = list.find(g => !EMAIL.test(g));
    if (bad) return { body: b, error: `“${bad}” isn’t an email address.` };
    if (list.length > 100) return { body: b, error: 'Up to 100 guests.' };
    // guests already invited keep their replies; the organiser and rooms stay on
    const before: any[] = existing?.attendees || [];
    b.attendees = [...before.filter(a => a.organizer || a.self || a.resource), ...list.filter(g => !before.some(a => (a.organizer || a.self || a.resource) && a.email?.toLowerCase() === g))
      .map(g => before.find(a => a.email?.toLowerCase() === g) || { email: g })];
  }
  if (input.addMeet) b.conferenceData = { createRequest: { requestId: 'asani-' + Math.random().toString(36).slice(2, 12), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
  if (input.reminders !== undefined && input.reminders) {
    const o = (input.reminders.overrides || []).slice(0, 5).map(r => ({ method: r.method === 'email' ? 'email' : 'popup', minutes: Math.max(0, Math.min(40320, Math.round(+r.minutes || 0))) }));
    b.reminders = input.reminders.useDefault ? { useDefault: true } : { useDefault: false, overrides: o };
  }
  if (input.attachments !== undefined) {
    const list = (input.attachments || []).slice(0, 25);
    // Google only takes Google Drive files as event attachments
    const bad = list.find(a => !/^https:\/\/(drive|docs)\.google\.com\//.test(String(a.url || '')));
    if (bad) return { body: b, error: 'Attachments must be Google Drive files: paste a Drive or Docs link.' };
    b.attachments = list.map(a => ({ fileUrl: a.url, title: String(a.title || 'Attachment').slice(0, 200) }));
  }
  if (input.repeat) { if (!RRULE[input.repeat]) return { body: b, error: 'Choose how it repeats.' }; b.recurrence = [RRULE[input.repeat]]; }
  // notes and category live side by side in the event's private properties: keep whichever isn't changing
  if (input.notes !== undefined || input.category !== undefined) b.extendedProperties = { private: {
    ...(existing?.extendedProperties?.private || {}),
    ...(input.notes !== undefined ? { asaniNotes: String(input.notes || '').slice(0, 8000) } : {}),
    ...(input.category !== undefined ? { asaniCategory: input.category || '' } : {}) } };
  if (input.response) {
    const me = (existing?.attendees || []).find((a: any) => a.self);
    if (!me) return { body: b, error: 'You’re not a guest on this event.' };
    b.attendees = existing.attendees.map((a: any) => a.self ? { ...a, responseStatus: input.response } : a);
  }
  return { body: b };
}

const friendly = (j: any, fallback: string) => {
  const msg = j?.error?.message || fallback;
  if (/insufficient/i.test(msg) || j?.error?.code === 403 && /permission/i.test(msg)) return 'Google needs permission to change your calendar. Reconnect Google Calendar in Settings > Profile.';
  return msg;
};
async function gfetch(env: Env, userId: string, path: string, init: RequestInit = {}) {
  const token = await googleAccess(env, userId);
  if (!token) throw new Error('Connect Google Calendar in Settings first.');
  const res = await fetch(API + path, { ...init, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const j: any = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) { const err: any = new Error(friendly(j, `Google Calendar said ${res.status}`)); err.status = res.status; throw err; }
  return j;
}
const enc = encodeURIComponent;
const sendUpdates = (input: EventInput) => (input.guests !== undefined || input.start !== undefined || input.title !== undefined || input.location !== undefined || input.response || input.addMeet) ? 'all' : 'none';

export async function getCalendarEvent(env: Env, userId: string, id: string) {
  return mapGoogleEvent(await gfetch(env, userId, '/' + enc(id)));
}

export async function createCalendarEvent(env: Env, userId: string, input: EventInput) {
  if (!input.title || !input.start) throw new Error('Add a title and a start time.');
  const { body, error } = eventBody(input);
  if (error) throw new Error(error);
  if (body.attendees && !body.attendees.length) delete body.attendees;
  for (const k of ['start', 'end']) if (body[k]) body[k] = Object.fromEntries(Object.entries(body[k]).filter(([, v]) => v != null));
  const q = new URLSearchParams({ conferenceDataVersion: '1', supportsAttachments: 'true', sendUpdates: body.attendees?.length ? 'all' : 'none' });
  const j = await gfetch(env, userId, '?' + q, { method: 'POST', body: JSON.stringify(body) });
  return mapGoogleEvent(j);
}

export async function updateCalendarEvent(env: Env, userId: string, id: string, input: EventInput) {
  const existing = await gfetch(env, userId, '/' + enc(id));
  const mine = !!existing.organizer?.self || !!existing.guestsCanModify;
  // a guest can always reply and keep private notes; changing the event itself is the organiser's
  const onlyPersonal = Object.keys(input).every(k => k === 'response' || k === 'notes' || k === 'reminders' || k === 'category');
  if (!mine && !onlyPersonal) throw Object.assign(new Error('Only the organiser can change this event. You can reply, set reminders and keep notes.'), { status: 403 });
  const { body, error } = eventBody(input, existing);
  if (error) throw Object.assign(new Error(error), { status: 400 });
  const q = new URLSearchParams({ conferenceDataVersion: '1', supportsAttachments: 'true', sendUpdates: sendUpdates(input) });
  return mapGoogleEvent(await gfetch(env, userId, '/' + enc(id) + '?' + q, { method: 'PATCH', body: JSON.stringify(body) }));
}

export async function deleteCalendarEvent(env: Env, userId: string, id: string) {
  await gfetch(env, userId, '/' + enc(id) + '?sendUpdates=all', { method: 'DELETE' });
}
