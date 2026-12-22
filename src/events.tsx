// Google Calendar events, opened and edited inside Aṣani HQ. Every change goes straight to Google
// (see functions/_lib/gcal.ts), so the person never has to leave for Google Calendar.
import { useEffect, useMemo, useState } from 'react';
import { api, dayKey, initials, useSession } from './lib';
import type { CalItem } from './calendar';
import { Drawer, I } from './ui';
import { REMINDER_CHOICES, REPEATS, RESPONSE, linkParts, plainText, reminderText, responseSummary, untilText, whenText } from './planner';

export type GEvent = CalItem & { source: 'google' };

function Linked({ text }: { text: string }) {
  return <>{linkParts(text).map((p, n) => p.href ? <a key={n} href={p.href} target="_blank" rel="noreferrer">{p.text}</a> : <span key={n}>{p.text}</span>)}</>;
}

// ── the event's details, in a side panel ──
export function EventPanel({ item, onClose, onEdit, onChanged }: { item: CalItem; onClose: () => void; onEdit: (e: CalItem) => void; onChanged: () => void }) {
  const { toast, can, me } = useSession();
  const [ev, setEv] = useState<CalItem>(item);
  const [notes, setNotes] = useState(item.notes || '');
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // the latest from Google, in case it changed there since the calendar loaded
  useEffect(() => {
    let alive = true;
    api<CalItem>(`/calendar/events/${encodeURIComponent(item.id)}`).then(e => { if (alive) { setEv({ ...item, ...e, category: catOf(e) }); setNotes(e.notes || ''); } })
      .catch(e => { if (alive && /not found/i.test(e.message)) setErr('This event is no longer in your Google Calendar.'); });
    return () => { alive = false; };
  }, [item.id]);
  const patch = async (body: any, what: string, msg: string) => {
    setBusy(what); setErr(null);
    try { const e = await api<CalItem>(`/calendar/events/${encodeURIComponent(ev.id)}`, { method: 'PATCH', body }); setEv({ ...ev, ...e, category: catOf(e) }); toast(msg); onChanged(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(null); }
  };
  const remove = async () => {
    if (!confirm(ev.attendees?.length ? 'Delete this event? Guests will be told it’s cancelled.' : 'Delete this event from your Google Calendar?')) return;
    setBusy('delete');
    try { await api(`/calendar/events/${encodeURIComponent(ev.id)}`, { method: 'DELETE' }); toast('Event deleted'); onChanged(); onClose(); }
    catch (e: any) { setErr(e.message); setBusy(null); }
  };
  const write = can('planner', 'create');
  const desc = plainText(ev.description);
  const people = ev.attendees || [];
  const soon = untilText(ev.start, ev.end);
  const cat = me.categories.find(x => x.id === ev.category && x.id !== 'meeting');
  const c = cat?.colour || '#86B8C4';   // meetings wear Aṣani blue; a categorised event its category's colour
  return <Drawer title={<span className="evp-title">{ev.title}</span>} onClose={onClose}
    footer={<>
      {ev.canEdit && write && <button className="btn" onClick={() => onEdit(ev)}>{I.edit} Edit</button>}
      {ev.canEdit && write && <button className="btn ghost danger-text" disabled={busy === 'delete'} onClick={remove}>{I.trash} Delete</button>}
      <span className="spacer" />
      {ev.link && <a className="btn link small" href={ev.link} target="_blank" rel="noreferrer">Google Calendar {I.ext}</a>}
    </>}>
    <div className="evp" style={{ ['--evc' as any]: c }}>
      {err && <div className="error" style={{ marginBottom: 12 }}>{err}</div>}
      <div className="evp-when">
        <span className="evp-ic">{I.clock}</span>
        <div><div className="strong">{whenText(ev)}</div>
          <div className="tiny muted">{ev.recurring ? 'Repeats · ' : ''}{soon ? soon + ' · ' : ''}Google Calendar{ev.organizer && !ev.organizer.self ? ` · from ${ev.organizer.name || ev.organizer.email}` : ''}</div></div>
      </div>
      {ev.meet && <div className="evp-join">
        <a className="btn join" href={ev.meet} target="_blank" rel="noreferrer">{I.video} Join {ev.meetLabel || 'meeting'}</a>
        <span className="tiny muted evp-url">{ev.meet.replace(/^https:\/\//, '').slice(0, 48)}{ev.phone ? ` · or dial ${ev.phone}` : ''}</span>
      </div>}
      {ev.myResponse && !ev.organizer?.self && write && <div className="evp-row rsvp">
        <span className="evp-ic">{I.check}</span>
        <div className="row" style={{ gap: 8 }}><span className="small">Going?</span>
          {(['accepted', 'tentative', 'declined'] as const).map(r => <button key={r} className={'chip' + (ev.myResponse === r ? ' on' : '')} disabled={!!busy}
            aria-pressed={ev.myResponse === r} onClick={() => patch({ response: r }, 'rsvp', `Replied: ${RESPONSE[r].label.toLowerCase()}`)}>{RESPONSE[r].short}</button>)}</div>
      </div>}
      {ev.location && <div className="evp-row"><span className="evp-ic">{I.pin}</span>
        <div className="small"><Linked text={ev.location} /> <a className="tiny" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(ev.location)}`} target="_blank" rel="noreferrer">Map {I.ext}</a></div></div>}
      {!!people.length && <div className="evp-row top"><span className="evp-ic">{I.users}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="small strong">{people.length} guest{people.length === 1 ? '' : 's'} <span className="muted" style={{ fontWeight: 400 }}>· {responseSummary(people)}</span></div>
          <ul className="guests">{people.map(a => <li key={a.email} className={'g-' + a.response}>
            <span className="g-av">{initials(a.name || a.email)}<span className={'g-dot ' + (RESPONSE[a.response]?.tone || '')} aria-hidden="true" /></span>
            <span className="g-name"><span>{a.name || a.email}{a.self ? ' (you)' : ''}</span>{a.name && <span className="tiny muted">{a.email}</span>}</span>
            <span className="tiny muted">{a.organizer ? 'Organiser' : RESPONSE[a.response]?.label}{a.optional ? ' · optional' : ''}</span>
          </li>)}</ul>
        </div></div>}
      {desc && <div className="evp-row top"><span className="evp-ic">{I.list}</span><div className="evp-desc small"><Linked text={desc} /></div></div>}
      {!!ev.attachments?.length && <div className="evp-row top"><span className="evp-ic">{I.clip}</span>
        <div className="stack" style={{ gap: 4 }}>{ev.attachments.map(a => <a key={a.url} className="small attach" href={a.url} target="_blank" rel="noreferrer">
          {a.icon ? <img src={a.icon} alt="" width={14} height={14} /> : I.note} {a.title}</a>)}</div></div>}
      <div className="evp-row evp-cat"><span className="evp-ic"><span className="swatch" style={{ background: c }} /></span>
        {write ? <label className="row nowrap small" style={{ gap: 8 }}><span>Category</span>
          <CategorySelect value={ev.category} disabled={busy === 'category'} onChange={v => patch({ category: v }, 'category', 'Category changed')} /></label>
          : <span className="small">{cat?.label || 'Meetings'}</span>}</div>
      <div className="evp-row"><span className="evp-ic">{I.alarm}</span>
        <div className="small">{!ev.reminders || ev.reminders.useDefault ? 'Your default reminders' : !ev.reminders.overrides.length ? 'No reminders' : ev.reminders.overrides.map(r => reminderText(r.minutes, r.method)).join(' · ')}</div></div>
      {write && <div className="evp-notes">
        <div className="row" style={{ marginBottom: 6 }}><span className="evp-ic">{I.note}</span><span className="small strong">Notes</span><span className="tiny muted">Only you see these</span></div>
        <textarea className="input" value={notes} placeholder="Agenda, prep, follow-ups…" onChange={e => setNotes(e.target.value)} aria-label="Notes" />
        {notes !== (ev.notes || '') && <div className="row" style={{ marginTop: 8 }}><button className="btn sm" disabled={busy === 'notes'} onClick={() => patch({ notes }, 'notes', 'Notes saved')}>Save notes</button>
          <button className="btn ghost sm" onClick={() => setNotes(ev.notes || '')}>Cancel</button></div>}
      </div>}
      {!ev.canEdit && <p className="tiny muted" style={{ marginTop: 16 }}>Only the organiser can change this event. You can reply, keep notes and set reminders.</p>}
    </div>
  </Drawer>;
}

// the category an event is filed under: its own, or Meetings
const catOf = (e: { category?: string | null }) => e.category || 'meeting';
function CategorySelect({ value, onChange, disabled }: { value?: string | null; onChange: (v: string | null) => void; disabled?: boolean }) {
  const { me } = useSession();
  const meeting = me.categories.find(x => x.id === 'meeting');
  return <select className="select input sm" aria-label="Category" value={value && value !== 'meeting' && me.categories.some(x => x.id === value) ? value : 'meeting'} disabled={disabled}
    onChange={e => onChange(e.target.value === 'meeting' ? null : e.target.value)}>
    <option value="meeting">{meeting?.label || 'Meetings'}</option>
    {me.categories.filter(x => x.id !== 'meeting').map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
  </select>;
}

// ── create or edit an event ──
const pad = (n: number) => String(n).padStart(2, '0');
const hm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const iso = (day: string, time: string) => new Date(`${day}T${time}:00`).toISOString();
type Form = { title: string; allDay: boolean; day: string; time: string; endDay: string; endTime: string; location: string; description: string; guests: string[];
  addMeet: boolean; useDefault: boolean; reminders: { method: string; minutes: number }[]; attachments: { title: string; url: string }[]; notes: string; repeat: string; category: string };

function formFrom(e: CalItem | null, at?: { day: string; hour?: number; minute?: number }): Form {
  if (e) {
    const allDay = !!e.allDay || e.start.length <= 10;
    const s = allDay ? null : new Date(e.start), en = allDay ? null : new Date(e.end || e.start);
    const lastDay = allDay && e.end ? (() => { const d = new Date(e.end!.slice(0, 10) + 'T12:00:00'); d.setDate(d.getDate() - 1); return dayKey(d); })() : e.start.slice(0, 10);
    return { title: e.title, allDay, day: allDay ? e.start.slice(0, 10) : dayKey(s!), time: s ? hm(s) : '10:00', endDay: allDay ? lastDay : dayKey(en!), endTime: en ? hm(en) : '11:00',
      location: e.location || '', description: plainText(e.description), guests: (e.attendees || []).filter(a => !a.organizer && !a.self).map(a => a.email),
      addMeet: false, useDefault: e.reminders?.useDefault !== false, reminders: e.reminders?.overrides || [], attachments: (e.attachments || []).map(a => ({ title: a.title, url: a.url })), notes: e.notes || '', repeat: '', category: catOf(e) };
  }
  const day = at?.day || dayKey(new Date());
  const start = new Date(`${day}T00:00:00`); start.setHours(at?.hour ?? 10, at?.minute ?? 0);
  const end = new Date(+start + 3600000);
  return { title: '', allDay: false, day, time: hm(start), endDay: dayKey(end), endTime: hm(end), location: '', description: '', guests: [], addMeet: false,
    useDefault: true, reminders: [], attachments: [], notes: '', repeat: '', category: 'meeting' };
}

export function EventEditor({ event, at, onClose, onSaved }: { event?: CalItem | null; at?: { day: string; hour?: number; minute?: number }; onClose: () => void; onSaved: (e: CalItem) => void }) {
  const { toast, dir, me } = useSession();
  const orig = useMemo(() => formFrom(event || null, at), [event?.id]);
  const [f, setF] = useState<Form>(orig);
  const [guest, setGuest] = useState('');
  const [link, setLink] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (p: Partial<Form>) => setF(s => ({ ...s, ...p }));
  // moving the start keeps the length, like Google Calendar
  const setStart = (day: string, time: string) => {
    const len = f.allDay ? 0 : +new Date(`${f.endDay}T${f.endTime}:00`) - +new Date(`${f.day}T${f.time}:00`);
    const dayLen = Math.round((+new Date(f.endDay + 'T12:00:00') - +new Date(f.day + 'T12:00:00')) / 86400000);
    if (f.allDay) { const e = new Date(day + 'T12:00:00'); e.setDate(e.getDate() + Math.max(0, dayLen)); set({ day, endDay: dayKey(e) }); return; }
    const e = new Date(+new Date(`${day}T${time}:00`) + Math.max(len, 15 * 60000));
    set({ day, time, endDay: dayKey(e), endTime: hm(e) });
  };
  const addGuest = (raw = guest) => {
    const list = raw.split(/[\s,;]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
    if (!list.length) return;
    const bad = list.find(x => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x));
    if (bad) { setErr(`“${bad}” isn’t an email address.`); return; }
    set({ guests: [...new Set([...f.guests, ...list])] }); setGuest(''); setErr(null);
  };
  const addLink = () => {
    const u = link.trim(); if (!u) return;
    if (!/^https:\/\/(drive|docs)\.google\.com\//.test(u)) { setErr('Attachments must be Google Drive files: paste a Drive or Docs link.'); return; }
    set({ attachments: [...f.attachments, { title: 'Drive file', url: u }] }); setLink(''); setErr(null);
  };
  const save = async () => {
    if (guest.trim()) addGuest();
    setBusy(true); setErr(null);
    const times = f.allDay ? { start: f.day, end: f.endDay, allDay: true } : { start: iso(f.day, f.time), end: iso(f.endDay, f.endTime), allDay: false };
    const reminders = f.useDefault ? { useDefault: true } : { useDefault: false, overrides: f.reminders };
    const full: any = { title: f.title, ...times, location: f.location, description: f.description, guests: f.guests, reminders, attachments: f.attachments, notes: f.notes, addMeet: f.addMeet, ...(f.category !== 'meeting' ? { category: f.category } : {}) };
    try {
      let body = full;
      if (event) {
        // only what changed goes to Google, so guests aren't told about nothing
        body = {};
        const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
        if (f.title !== orig.title) body.title = f.title;
        if (['allDay', 'day', 'time', 'endDay', 'endTime'].some(k => (f as any)[k] !== (orig as any)[k])) Object.assign(body, times);
        if (f.location !== orig.location) body.location = f.location;
        if (f.description !== orig.description) body.description = f.description;
        if (!same(f.guests, orig.guests)) body.guests = f.guests;
        if (f.useDefault !== orig.useDefault || !same(f.reminders, orig.reminders)) body.reminders = reminders;
        if (!same(f.attachments, orig.attachments)) body.attachments = f.attachments;
        if (f.notes !== orig.notes) body.notes = f.notes;
        if (f.category !== orig.category) body.category = f.category === 'meeting' ? null : f.category;
        if (f.addMeet) body.addMeet = true;
        if (!Object.keys(body).length) { onClose(); return; }
      } else if (f.repeat) body.repeat = f.repeat;
      const e = event ? await api<CalItem>(`/calendar/events/${encodeURIComponent(event.id)}`, { method: 'PATCH', body })
        : await api<CalItem>('/calendar/events', { body });
      toast(event ? 'Event updated' : f.guests.length ? 'Event added · invitations sent' : 'Added to your Google Calendar');
      onSaved({ ...e, collection: 'google', source: 'google', category: catOf(e) } as CalItem); onClose();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const team = dir.users.filter(u => u.email && u.id !== me.user.id && !f.guests.includes(u.email.toLowerCase()));
  return <Drawer title={event ? 'Edit event' : 'New event'} onClose={onClose}
    footer={<><button className="btn" disabled={!f.title.trim() || busy} onClick={save}>{busy ? 'Saving…' : event ? 'Save' : 'Add event'}</button>
      <button className="btn ghost" onClick={onClose}>Cancel</button><span className="spacer" /><span className="tiny muted"><span className="g-mark" style={{ display: 'inline-grid', verticalAlign: -2, marginRight: 4 }}>G</span>Saves to Google Calendar</span></>}>
    <div className="evx">
      {err && <div className="error" style={{ marginBottom: 12 }}>{err}</div>}
      {event?.recurring && <div className="notice" style={{ marginBottom: 12 }}>This is one occurrence of a repeating event: changes apply to this one only.</div>}
      <input className="input evx-title" autoFocus placeholder="Add a title" value={f.title} onChange={e => set({ title: e.target.value })} aria-label="Title" />
      <div className="evx-grid">
        <span className="evp-ic">{I.clock}</span>
        <div className="stack" style={{ gap: 8 }}>
          <div className="row" style={{ gap: 6 }}>
            <input className="input sm" type="date" value={f.day} aria-label="Start date" onChange={e => e.target.value && setStart(e.target.value, f.time)} />
            {!f.allDay && <input className="input sm" type="time" step={900} value={f.time} aria-label="Start time" onChange={e => e.target.value && setStart(f.day, e.target.value)} />}
            <span className="muted">to</span>
            {!f.allDay && <input className="input sm" type="time" step={900} value={f.endTime} aria-label="End time" onChange={e => set({ endTime: e.target.value })} />}
            <input className="input sm" type="date" value={f.endDay} aria-label="End date" onChange={e => set({ endDay: e.target.value })} />
          </div>
          <div className="row" style={{ gap: 14 }}>
            <label className="check"><input type="checkbox" checked={f.allDay} onChange={e => set({ allDay: e.target.checked, ...(e.target.checked ? {} : { endDay: f.day }) })} />All day</label>
            {!event && <select className="select input sm" value={f.repeat} aria-label="Repeats" onChange={e => set({ repeat: e.target.value })}>{REPEATS.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</select>}
          </div>
        </div>
        <span className="evp-ic">{I.video}</span>
        <div>{event?.meet ? <span className="small">{event.meetLabel || 'Video call'} · <a href={event.meet} target="_blank" rel="noreferrer">{event.meet.replace(/^https:\/\//, '').slice(0, 40)}</a></span>
          : <label className="check"><input type="checkbox" checked={f.addMeet} onChange={e => set({ addMeet: e.target.checked })} />Add a Google Meet video call</label>}</div>
        <span className="evp-ic"><span className="swatch" style={{ background: me.categories.find(x => x.id === f.category && x.id !== 'meeting')?.colour || '#86B8C4' }} /></span>
        <div><CategorySelect value={f.category} onChange={v => set({ category: v || 'meeting' })} /></div>
        <span className="evp-ic">{I.pin}</span>
        <input className="input" placeholder="Add a location" value={f.location} onChange={e => set({ location: e.target.value })} aria-label="Location" />
        <span className="evp-ic">{I.users}</span>
        <div>
          <div className="guest-input">
            {f.guests.map(g => <span key={g} className="chip on">{g}<button type="button" aria-label={`Remove ${g}`} onClick={() => set({ guests: f.guests.filter(x => x !== g) })}>{I.x}</button></span>)}
            <input list="guest-list" value={guest} placeholder={f.guests.length ? 'Add another' : 'Add guests by email'} aria-label="Add guests"
              onChange={e => { const v = e.target.value; if (/[,;\s]$/.test(v)) addGuest(v); else setGuest(v); }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addGuest(); } }} onBlur={() => guest && addGuest()} />
            <datalist id="guest-list">{team.map(u => <option key={u.id} value={u.email}>{u.name}</option>)}</datalist>
          </div>
          {!!f.guests.length && <div className="tiny muted" style={{ marginTop: 4 }}>Google emails them an invitation{event ? ' if the time or details change' : ''}.</div>}
        </div>
        <span className="evp-ic">{I.list}</span>
        <textarea className="input" placeholder="Add a description" value={f.description} onChange={e => set({ description: e.target.value })} aria-label="Description" />
        <span className="evp-ic">{I.alarm}</span>
        <div className="stack" style={{ gap: 6 }}>
          <label className="check"><input type="checkbox" checked={f.useDefault} onChange={e => set({ useDefault: e.target.checked })} />Use my default reminders</label>
          {!f.useDefault && <>{f.reminders.map((r, n) => <div key={n} className="row" style={{ gap: 6 }}>
            <select className="select input sm" value={r.method} aria-label="Reminder type" onChange={e => set({ reminders: f.reminders.map((x, m) => m === n ? { ...x, method: e.target.value } : x) })}><option value="popup">Notification</option><option value="email">Email</option></select>
            <select className="select input sm" value={r.minutes} aria-label="When" onChange={e => set({ reminders: f.reminders.map((x, m) => m === n ? { ...x, minutes: +e.target.value } : x) })}>
              {[...new Set([...REMINDER_CHOICES, r.minutes])].sort((a, b) => a - b).map(m => <option key={m} value={m}>{reminderText(m).replace(/^Notification /, '')}</option>)}</select>
            <button type="button" className="icon-btn sm" aria-label="Remove reminder" onClick={() => set({ reminders: f.reminders.filter((_, m) => m !== n) })}>{I.x}</button></div>)}
            {f.reminders.length < 5 && <button type="button" className="btn link small" style={{ alignSelf: 'flex-start' }} onClick={() => set({ reminders: [...f.reminders, { method: 'popup', minutes: 10 }] })}>{I.plus} Add a reminder</button>}</>}
        </div>
        <span className="evp-ic">{I.clip}</span>
        <div className="stack" style={{ gap: 6 }}>
          {f.attachments.map(a => <div key={a.url} className="row nowrap small" style={{ gap: 6 }}><a href={a.url} target="_blank" rel="noreferrer" className="attach">{a.title}</a>
            <button type="button" className="icon-btn sm" aria-label={`Remove ${a.title}`} onClick={() => set({ attachments: f.attachments.filter(x => x.url !== a.url) })}>{I.x}</button></div>)}
          <div className="row nowrap" style={{ gap: 6 }}><input className="input sm" style={{ flex: 1 }} placeholder="Attach a Google Drive link" value={link} onChange={e => setLink(e.target.value)} aria-label="Attach a Google Drive link"
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addLink(); } }} /><button type="button" className="btn ghost sm" disabled={!link.trim()} onClick={addLink}>Attach</button></div>
        </div>
        <span className="evp-ic">{I.note}</span>
        <textarea className="input" placeholder="Private notes (only you see these)" value={f.notes} onChange={e => set({ notes: e.target.value })} aria-label="Private notes" />
      </div>
    </div>
  </Drawer>;
}
