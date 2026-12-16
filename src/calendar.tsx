import { useEffect, useMemo, useState } from 'react';
import { COLLECTION_MAP } from '../shared/collections';
import { api, dayKey, useApi, useSession } from './lib';
import { I } from './ui';

export interface CalItem { id: string; collection: string; source: 'hq' | 'google'; title: string; start: string; end?: string; allDay?: boolean;
  category: string; status?: string | null; done?: boolean; link?: string | null; meet?: string | null; colour?: string;
  // the content planner's cards: a thumbnail, the format underneath, a status dot; published posts stay put
  card?: boolean; thumb?: string | null; sub?: string; tone?: string; locked?: boolean }
// 'thisweek' and 'twoweeks' are day-cell grids like the month (used by the content calendar)
export type View = 'day' | 'week' | 'month' | 'agenda' | 'thisweek' | 'twoweeks';
const CELL_DAYS: Partial<Record<View, number>> = { thisweek: 7, twoweeks: 14 };

const H0 = 6, H1 = 22, SLOT = 48;
export const itemDay = (s: string) => s.length <= 10 ? s : dayKey(new Date(s));
export const itemTime = (i: CalItem) => i.allDay || i.start.length <= 10 ? 'All day' : new Date(i.start).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
export const sourceLabel = (c: string) => c === 'google' ? 'Google Calendar' : COLLECTION_MAP[c]?.singular || c;
const startOfWeek = (d: Date) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

export function rangeFor(view: View, anchor: Date) {
  if (view === 'day') return { from: new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate()), to: addDays(new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate()), 1) };
  if (view === 'week' || CELL_DAYS[view]) { const s = startOfWeek(anchor); return { from: s, to: addDays(s, CELL_DAYS[view] || 7) }; }
  if (view === 'agenda') { const s = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate()); return { from: s, to: addDays(s, 30) }; }
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1); const s = startOfWeek(first); return { from: s, to: addDays(s, 42) };
}

export function useCalendar(view: View, anchor: Date) {
  const { from, to } = rangeFor(view, anchor);
  return useApi<{ items: CalItem[]; google: { connected: boolean; available: boolean; error: string | null } }>(`/calendar?from=${from.toISOString()}&to=${to.toISOString()}`, [from.getTime(), to.getTime()]);
}

export function useColour() {
  const { me } = useSession();
  return (cat: string) => me.categories.find(c => c.id === cat)?.colour || '#BDB5AA';
}

// the new date value for an item moved to a new day (keeps its time) or a new day + time
export function movedValue(i: CalItem, day: string, hour?: number) {
  const def = COLLECTION_MAP[i.collection]; if (!def?.dateField) return null;
  const f = def.fields.find(x => x.key === def.dateField)!;
  if (f.type === 'date') return day;
  const prev = i.start && i.start.length > 10 ? new Date(i.start) : null;
  const d = new Date(day + 'T00:00:00');
  d.setHours(hour ?? prev?.getHours() ?? (i.start ? 9 : 18), hour != null ? 0 : prev?.getMinutes() ?? 0, 0, 0);
  return d.toISOString();
}
export async function moveItem(i: CalItem, day: string, hour?: number) {
  const value = movedValue(i, day, hour); if (value == null) return;
  await api(`/records/${i.collection}/${i.id}`, { method: 'PATCH', body: { [COLLECTION_MAP[i.collection].dateField!]: value } });
}

function Ev({ i, onItem }: { i: CalItem; onItem: (i: CalItem) => void }) {
  const colour = useColour();
  const c = i.colour || colour(i.category);
  if (i.card) return <span className={'ev-card' + (i.locked ? ' locked' : '') + (i.thumb ? '' : ' no-thumb')} data-id={`${i.collection}:${i.id}`} title={`${i.title}${i.status ? ' · ' + i.status : ''}`}
    draggable={!i.locked && i.source === 'hq'} style={{ ['--pc' as any]: c }} onDragStart={e => e.dataTransfer.setData('text/cal', JSON.stringify(i))}
    onClick={e => { e.stopPropagation(); onItem(i); }}>
    {i.thumb && <span className="ev-thumb"><img src={i.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} /></span>}
    <span className="ev-body"><span className="ev-title">{i.title || 'Untitled'}</span>{i.sub && <span className="ev-sub">{i.sub}</span>}</span>
    {i.status && <span className={'sdot ' + (i.tone || '')} aria-label={i.status} />}
  </span>;
  return <span className={`ev ${i.source}${i.done ? ' done' : ''}`} data-id={`${i.collection}:${i.id}`} title={`${i.title} · ${sourceLabel(i.collection)}`} draggable={i.source === 'hq'}
    style={{ ['--evc' as any]: c, ['--evc-bg' as any]: c + '26' }} onDragStart={e => e.dataTransfer.setData('text/cal', JSON.stringify(i))}
    onClick={e => { e.stopPropagation(); onItem(i); }}>
    {i.source === 'google' && <span className="g-mark">G</span>}<span>{i.allDay || i.start.length <= 10 ? '' : itemTime(i) + ' '}{i.title}</span>
  </span>;
}

export function Calendar({ view, anchor, items, onItem, onSlot, onMoved, onMove, filter, onMore }: {
  view: View; anchor: Date; items: CalItem[]; onItem: (i: CalItem) => void; onSlot?: (day: string, hour?: number) => void; onMoved?: () => void; filter?: (i: CalItem) => boolean;
  onMove?: (i: CalItem, day: string, hour?: number) => Promise<void>;   // replaces the default save, e.g. to update the page straight away
  onMore?: (day: string) => void;                                         // "+3 more" in a month cell
}) {
  const { toast } = useSession();
  const list = useMemo(() => items.filter(filter || (() => true)), [items, filter]);
  const byDay = useMemo(() => { const m: Record<string, CalItem[]> = {}; for (const i of list) (m[itemDay(i.start)] ||= []).push(i); return m; }, [list]);
  const [over, setOver] = useState<string | null>(null);
  const drop = async (e: React.DragEvent, day: string, hour?: number) => {
    e.preventDefault(); setOver(null);
    const raw = e.dataTransfer.getData('text/cal'); if (!raw) return;
    try { const i = JSON.parse(raw); if (onMove) await onMove(i, day, hour); else { await moveItem(i, day, hour); toast('Moved'); } onMoved?.(); } catch (err: any) { toast(err.message); }
  };
  const today = dayKey(new Date());

  if (view === 'month') {
    const { from } = rangeFor('month', anchor);
    const days = Array.from({ length: 42 }, (_, n) => addDays(from, n));
    const rows = days.slice(35).every(d => d.getMonth() !== anchor.getMonth()) ? days.slice(0, 35) : days;
    return <div className="cal">
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d} className="dow">{d}</div>)}
      {rows.map(d => {
        const k = dayKey(d), its = byDay[k] || [];
        return <div key={k} data-day={k} className={'day' + (d.getMonth() !== anchor.getMonth() ? ' other' : '') + (k === today ? ' today' : '') + (over === k ? ' drop' : '')}
          onDragOver={e => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver(null)} onDrop={e => drop(e, k)} onDoubleClick={() => onSlot?.(k)}>
          <div className="n">{d.getDate()}</div>
          {its.slice(0, its[0]?.card ? 3 : 4).map(i => <Ev key={i.collection + i.id} i={i} onItem={onItem} />)}
          {its.length > (its[0]?.card ? 3 : 4) && (onMore ? <button className="more-link tiny" onClick={e => { e.stopPropagation(); onMore(k); }}>+{its.length - (its[0]?.card ? 3 : 4)} more</button>
            : <span className="tiny muted">+{its.length - (its[0]?.card ? 3 : 4)} more</span>)}
        </div>;
      })}
    </div>;
  }

  if (CELL_DAYS[view]) {
    const { from } = rangeFor(view, anchor);
    const days = Array.from({ length: CELL_DAYS[view]! }, (_, n) => addDays(from, n));
    return <div className={'cal cells-' + days.length}>
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => <div key={d} className="dow">{d}</div>)}
      {days.map((d, n) => {
        const k = dayKey(d), its = byDay[k] || [];
        return <div key={k} data-day={k} className={'day' + (k === today ? ' today' : '') + (over === k ? ' drop' : '')}
          onDragOver={e => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver(null)} onDrop={e => drop(e, k)} onDoubleClick={() => onSlot?.(k)}>
          <div className={'n' + (n === 0 || d.getDate() === 1 ? ' wide' : '')}>{n === 0 || d.getDate() === 1 ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : d.getDate()}</div>
          {its.map(i => <Ev key={i.collection + i.id} i={i} onItem={onItem} />)}
        </div>;
      })}
    </div>;
  }

  if (view === 'agenda') {
    const keys = Object.keys(byDay).sort();
    if (!keys.length) return <div className="empty"><div className="display">A clear month</div>Nothing scheduled in the next 30 days.</div>;
    return <div>{keys.map(k => <div key={k} style={{ marginBottom: 18 }}>
      <div className="eyebrow" style={{ marginBottom: 4 }}>{k === today ? 'Today · ' : ''}{new Date(k + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      <Agenda items={byDay[k]} onItem={onItem} />
    </div>)}</div>;
  }

  // day + week time grid
  const { from } = rangeFor(view, anchor);
  const days = Array.from({ length: view === 'week' ? 7 : 1 }, (_, n) => addDays(from, n));
  const hours = Array.from({ length: H1 - H0 }, (_, n) => H0 + n);
  const cols = `52px repeat(${days.length}, minmax(0, 1fr))`;
  const nowTop = ((new Date().getHours() + new Date().getMinutes() / 60) - H0) * SLOT;
  return <div className="tg" style={{ gridTemplateColumns: cols }}>
    <div className="h" />{days.map(d => <div key={dayKey(d)} className={'h' + (dayKey(d) === today ? ' today' : '')}>{d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}</div>)}
    <div className="allday tiny muted" style={{ textAlign: 'right' }}>all day</div>
    {days.map(d => { const k = dayKey(d); return <div key={k} className="allday" onDragOver={e => e.preventDefault()} onDrop={e => drop(e, k)}>
      {(byDay[k] || []).filter(i => i.allDay || i.start.length <= 10).map(i => <Ev key={i.collection + i.id} i={i} onItem={onItem} />)}</div>; })}
    <div className="gutter">{hours.map(h => <div key={h} style={{ height: SLOT, transform: 'translateY(-7px)' }}>{String(h).padStart(2, '0')}:00</div>)}</div>
    {days.map(d => {
      const k = dayKey(d);
      const timed = (byDay[k] || []).filter(i => !(i.allDay || i.start.length <= 10));
      return <div key={k} className="colm">
        {hours.map(h => <div key={h} className={'slot' + (over === k + h ? ' hover' : '')} onDragOver={e => { e.preventDefault(); setOver(k + h); }} onDragLeave={() => setOver(null)}
          onDrop={e => drop(e, k, h)} onDoubleClick={() => onSlot?.(k, h)} />)}
        {k === today && nowTop > 0 && nowTop < (H1 - H0) * SLOT && <div className="now-line" style={{ top: nowTop }} />}
        {timed.map(i => <Block key={i.collection + i.id} i={i} onItem={onItem} />)}
      </div>;
    })}
  </div>;
}

function Block({ i, onItem }: { i: CalItem; onItem: (i: CalItem) => void }) {
  const colour = useColour();
  const s = new Date(i.start), e = i.end ? new Date(i.end) : new Date(s.getTime() + 30 * 60000);
  const top = Math.max(0, (s.getHours() + s.getMinutes() / 60 - H0) * SLOT);
  const height = Math.max(20, ((e.getTime() - s.getTime()) / 3600000) * SLOT - 2);
  const c = i.colour || colour(i.category);
  return <div className={`block ${i.source}`} style={{ top, height, ['--evc' as any]: c, ['--evc-bg' as any]: c + '2E' }} draggable={i.source === 'hq'}
    onDragStart={ev => ev.dataTransfer.setData('text/cal', JSON.stringify(i))} onClick={() => onItem(i)} title={i.title}>
    <div className="row nowrap" style={{ gap: 4 }}>{i.source === 'google' && <span className="g-mark">G</span>}<b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.title}</b></div>
    {height >= 36 && <div className="muted">{itemTime(i)}</div>}
  </div>;
}

export function Agenda({ items, onItem, empty = 'Nothing scheduled.', showDay }: { items: CalItem[]; onItem: (i: CalItem) => void; empty?: string; showDay?: boolean }) {
  const colour = useColour();
  if (!items.length) return <p className="muted small" style={{ margin: '6px 0' }}>{empty}</p>;
  return <div>{items.map(i => <div key={i.collection + i.id} className="list-item click" onClick={() => onItem(i)}>
    <div className="li-time">{showDay && <div>{new Date(i.start.length <= 10 ? i.start + 'T12:00:00' : i.start).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}</div>}<div className={showDay ? 'muted' : ''}>{itemTime(i)}</div></div>
    <div className="li-bar" style={{ background: i.source === 'google' ? 'transparent' : colour(i.category), border: i.source === 'google' ? '1px solid #C9CED9' : 0 }} />
    <div style={{ minWidth: 0, flex: 1 }}><div className="li-title" style={{ textDecoration: i.done ? 'line-through' : undefined }}>{i.title}</div>
      <div className="tiny muted">{sourceLabel(i.collection)}{i.status ? ` · ${i.status}` : ''}</div></div>
  </div>)}</div>;
}

export function Legend({ hidden, toggle }: { hidden?: string[]; toggle?: (id: string) => void }) {
  const { me } = useSession();
  return <div className="chips">{me.categories.map(c => <button key={c.id} className="chip" style={{ opacity: hidden?.includes(c.id) ? .4 : 1 }} onClick={() => toggle?.(c.id)}>
    <span className="swatch" style={{ background: c.colour, marginRight: 6 }} />{c.label}</button>)}
    <span className="chip" style={{ cursor: 'default' }}><span className="g-mark" style={{ display: 'inline-grid', marginRight: 6, verticalAlign: -2 }}>G</span>Google Calendar</span></div>;
}

export function CalNav({ view, anchor, setAnchor }: { view: View; anchor: Date; setAnchor: (d: Date) => void }) {
  const step = (n: number) => { const d = new Date(anchor); if (view === 'month') d.setMonth(d.getMonth() + n, 1); else d.setDate(d.getDate() + n * (view === 'week' ? 7 : view === 'agenda' ? 30 : CELL_DAYS[view] || 1)); setAnchor(d); };
  const { from, to } = rangeFor(view, anchor);
  const label = view === 'month' ? anchor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
    : view === 'day' ? anchor.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
    : `${from.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${addDays(to, -1).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  return <div className="row nowrap">
    <button className="icon-btn" onClick={() => step(-1)} aria-label="Previous">{I.left}</button>
    <button className="btn ghost sm" onClick={() => setAnchor(new Date())}>Today</button>
    <button className="icon-btn" onClick={() => step(1)} aria-label="Next">{I.right}</button>
    <span className="display" style={{ fontSize: 22, marginLeft: 6 }}>{label}</span>
  </div>;
}

// Google event composer: only offered when the person's calendar can take new events
export function EventDrawer({ initial, onClose, onDone }: { initial: { day: string; hour?: number }; onClose: () => void; onDone: () => void }) {
  const { toast } = useSession();
  const pad = (n: number) => String(n).padStart(2, '0');
  const [f, setF] = useState({ title: '', day: initial.day, time: initial.hour != null ? `${pad(initial.hour)}:00` : '10:00', mins: 60, allDay: false as boolean, location: '' });
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setErr(null); }, [f.title]);
  const save = async () => {
    try {
      const start = f.allDay ? f.day : new Date(`${f.day}T${f.time}:00`).toISOString();
      const end = f.allDay ? undefined : new Date(new Date(`${f.day}T${f.time}:00`).getTime() + f.mins * 60000).toISOString();
      await api('/calendar/events', { body: { title: f.title, start, end, allDay: f.allDay, location: f.location } });
      toast('Added to Google Calendar'); onDone(); onClose();
    } catch (e: any) { setErr(e.message); }
  };
  return <div className="modal-scrim" onClick={onClose}><div className="modal" style={{ padding: 22 }} onClick={e => e.stopPropagation()}>
    <div className="row" style={{ marginBottom: 14 }}><span className="g-mark" style={{ width: 18, height: 18, fontSize: 10 }}>G</span><h2>New Google Calendar event</h2></div>
    {err && <div className="error" style={{ marginBottom: 10 }}>{err}</div>}
    <div className="form-grid">
      <label className="field wide">Title<input className="input" autoFocus value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></label>
      <label className="field">Day<input className="input" type="date" value={f.day} onChange={e => setF({ ...f, day: e.target.value })} /></label>
      {!f.allDay && <label className="field">Time<input className="input" type="time" value={f.time} onChange={e => setF({ ...f, time: e.target.value })} /></label>}
      {!f.allDay && <label className="field">Length<select className="select input" value={f.mins} onChange={e => setF({ ...f, mins: +e.target.value })}>{[15, 30, 45, 60, 90, 120, 180].map(m => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} hr`}</option>)}</select></label>}
      <label className="field">Location<input className="input" value={f.location} onChange={e => setF({ ...f, location: e.target.value })} /></label>
      <label className="check wide"><input type="checkbox" checked={f.allDay} onChange={e => setF({ ...f, allDay: e.target.checked })} />All day</label>
    </div>
    <div className="row" style={{ marginTop: 18 }}><button className="btn" disabled={!f.title} onClick={save}>Add event</button><button className="btn ghost" onClick={onClose}>Cancel</button></div>
  </div></div>;
}
