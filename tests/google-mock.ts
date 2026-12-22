// A stand-in for Google Calendar's events API, for tests only: one primary calendar held in memory.
// It answers list, get, insert, patch and delete the way Google does, including Meet links and guest replies.
export type MockEvent = Record<string, any> & { id: string; summary: string; start: any; end: any };

export function mockGoogleCalendar(state: { events: MockEvent[] }) {
  const real = globalThis.fetch;
  const calls: { method: string; path: string; query: Record<string, string>; body: any }[] = [];
  const json = (data: any, status = 200) => new Response(status === 204 ? null : JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const startOf = (e: MockEvent) => e.start.dateTime || e.start.date;
  const merge = (a: any, b: any): any => {
    const out = { ...a };
    for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === 'object' && !Array.isArray(v) && a?.[k] && typeof a[k] === 'object' ? merge(a[k], v) : v;
    for (const k of Object.keys(out)) if (out[k] === null) delete out[k];
    return out;
  };
  globalThis.fetch = (async (input: any, init?: any) => {
    const u = new URL(typeof input === 'string' ? input : input.url ?? input.href);
    if (u.hostname === 'oauth2.googleapis.com') return json({ access_token: 'ya29.fresh', expires_in: 3600 });
    // like Google: the calendar list needs a wider permission than calendar.events, which is all the app asks for
    if (u.hostname === 'www.googleapis.com' && u.pathname.startsWith('/calendar/v3/users/me/calendarList')) return json({ error: { code: 403, message: 'Request had insufficient authentication scopes.' } }, 403);
    if (u.hostname !== 'www.googleapis.com' || !u.pathname.startsWith('/calendar/v3/calendars/primary/events')) return real(input, init);
    const method = (init?.method || 'GET').toUpperCase();
    const id = decodeURIComponent(u.pathname.split('/events')[1]?.replace(/^\//, '') || '');
    const body = init?.body ? JSON.parse(init.body) : null;
    calls.push({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), body });
    const found = state.events.find(e => e.id === id);
    if (method === 'GET' && !id) {
      const min = u.searchParams.get('timeMin')!, max = u.searchParams.get('timeMax')!;
      const items = state.events.filter(e => { const s = startOf(e); const t = s.length <= 10 ? s + 'T00:00:00Z' : s; return t < max && t >= min.slice(0, 10); })
        .sort((a, b) => startOf(a).localeCompare(startOf(b)));
      return json({ items });
    }
    if (id && !found) return json({ error: { code: 404, message: 'Not Found' } }, 404);
    if (method === 'GET') return json(found);
    if (method === 'DELETE') { state.events = state.events.filter(e => e.id !== id); return json(null, 204); }
    const withMeet = (e: any) => {
      if (e.conferenceData?.createRequest) { const code = 'abc-defg-hij'; e.hangoutLink = `https://meet.google.com/${code}`; e.conferenceData = { conferenceSolution: { name: 'Google Meet' }, entryPoints: [{ entryPointType: 'video', uri: e.hangoutLink }] }; }
      return e;
    };
    if (method === 'POST') {
      const e = withMeet({ id: 'ev' + (state.events.length + 1) + Math.random().toString(36).slice(2, 6), status: 'confirmed', htmlLink: 'https://www.google.com/calendar/event?eid=x', organizer: { email: 'me@asani.test', self: true }, creator: { self: true }, ...body });
      state.events.push(e);
      return json(e);
    }
    if (method === 'PATCH') {
      const e = withMeet(merge(found, body));
      state.events = state.events.map(x => x.id === id ? e : x);
      return json(e);
    }
    return json({ error: { message: 'Unsupported' } }, 400);
  }) as any;
  return { calls, restore: () => { globalThis.fetch = real; } };
}
