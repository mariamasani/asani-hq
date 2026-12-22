import { useEffect, useMemo, useRef, useState } from 'react';
import { COLLECTION_MAP } from '../shared/collections';
import { api, dayKey, useApi, useSession } from './lib';
import { I } from './ui';

export interface CalItem { id: string; collection: string; source: 'hq' | 'google'; title: string; start: string; end?: string; allDay?: boolean;
  category: string; status?: string | null; done?: boolean; link?: string | null; meet?: string | null; colour?: string;
  // the content planner's cards: a thumbnail, the format underneath, a status dot; published posts stay put
  card?: boolean; thumb?: string | null; sub?: string; tone?: string; locked?: boolean;
  // Google events: full details (see functions/_lib/gcal.ts)
  canEdit?: boolean; meetLabel?: string | null; myResponse?: string | null; recurring?: boolean; attendees?: { email: string; name: string | null; response: string; organizer: boolean; self: boolean; optional: boolean }[];
  description?: string | null; location?: string | null; phone?: string | null; organizer?: { email: string | null; name: string | null; self: boolean } | null;
  attachments?: { title: string; url: string; icon: string | null; mime: string | null }[]; reminders?: { useDefault: boolean; overrides: { method: string; minutes: number }[] }; notes?: string | null;
  // Planner items: project milestones and deadlines, task details
  kind?: 'milestone' | 'deadline'; record?: string; milestone?: string; project?: string | null; recurrence?: string | null; subtasks?: [number, number] | null;
  assignee?: string | null; priority?: string | null }
// 'thisweek' and 'twoweeks' are day-cell grids like the month (used by the content calendar)
export type View = 'day' | 'week' | 'month' | 'agenda' | 'thisweek' | 'twoweeks';
const CELL_DAYS: Partial<Record<View, number>> = { thisweek: 7, twoweeks: 14 };

const SLOT = 48;
// where a drag started inside a block, in minutes from its top, so a dropped event keeps its place under the pointer
let grab = 0;
const startDrag = (e: React.DragEvent, i: CalItem) => {
  e.dataTransfer.setData('text/cal', JSON.stringify(i)); e.dataTransfer.effectAllowed = 'move';
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  grab = (e.currentTarget as HTMLElement).classList.contains('block') ? Math.max(0, Math.floor(((e.clientY - r.top) / SLOT) * 4) * 15) : 0;
};
export const canDrag = (i: CalItem) => !i.locked && (i.source === 'hq' || !!i.canEdit);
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
export function movedValue(i: CalItem, day: string, hour?: number, minute = 0) {
  const def = COLLECTION_MAP[i.collection]; if (!def?.dateField) return null;
  const f = def.fields.find(x => x.key === def.dateField)!;
  if (f.type === 'date') return day;
  const prev = i.start && i.start.length > 10 ? new Date(i.start) : null;
  const d = new Date(day + 'T00:00:00');
  d.setHours(hour ?? prev?.getHours() ?? (i.start ? 9 : 18), hour != null ? minute : prev?.getMinutes() ?? 0, 0, 0);
  return d.toISOString();
}
const plusDays = (k: string, n: number) => { const d = new Date(k + 'T12:00:00'); d.setDate(d.getDate() + n); return dayKey(d); };
// a Google event moved to a new day (keeps its time and length) or to a time (keeps its length; an all-day event becomes an hour)
export function movedEvent(i: CalItem, day: string, hour?: number, minute = 0): { start: string; end: string; allDay: boolean } {
  const allDay = !!i.allDay || i.start.length <= 10;
  if (allDay && hour == null) {
    const first = itemDay(i.start), lastDay = i.end ? plusDays(i.end.slice(0, 10), -1) : first;   // Google's all-day end is the day after
    const span = Math.max(0, Math.round((+new Date(lastDay + 'T12:00:00') - +new Date(first + 'T12:00:00')) / 86400000));
    return { start: day, end: plusDays(day, span), allDay: true };
  }
  const s = allDay ? null : new Date(i.start), len = allDay || !i.end ? 3600000 : +new Date(i.end) - +s!;
  const n = new Date(day + 'T00:00:00');
  n.setHours(hour ?? s!.getHours(), hour != null ? minute : s!.getMinutes(), 0, 0);
  return { start: n.toISOString(), end: new Date(+n + len).toISOString(), allDay: false };
}
export async function moveItem(i: CalItem, day: string, hour?: number, minute = 0) {
  if (i.source === 'google') { await api(`/calendar/events/${encodeURIComponent(i.id)}`, { method: 'PATCH', body: movedEvent(i, day, hour, minute) }); return; }
  if (i.kind === 'milestone' && i.record) {
    // a milestone lives on its project: change just its day
    const p = await api<any>(`/records/projects/${i.record}`);
    await api(`/records/projects/${i.record}`, { method: 'PATCH', body: { milestones: (p.milestones || []).map((m: any) => m.id === i.milestone ? { ...m, date: day } : m) } });
    return;
  }
  const value = movedValue(i, day, hour, minute); if (value == null) return;
  await api(`/records/${i.collection}/${i.id}`, { method: 'PATCH', body: { [COLLECTION_MAP[i.collection].dateField!]: value } });
}
const dropMinute = (e: React.DragEvent) => Math.floor(((e.nativeEvent as DragEvent).offsetY / SLOT) * 4) * 15 - grab;

function Ev({ i, onItem }: { i: CalItem; onItem: (i: CalItem) => void }) {
  const colour = useColour();
  const c = i.colour || colour(i.category);
  if (i.card) return <span className={'ev-card' + (i.locked ? ' locked' : '') + (i.thumb ? '' : ' no-thumb')} data-id={`${i.collection}:${i.id}`} title={`${i.title}${i.status ? ' · ' + i.status : ''}`}
    draggable={canDrag(i)} style={{ ['--pc' as any]: c }} onDragStart={e => startDrag(e, i)}
    onClick={e => { e.stopPropagation(); onItem(i); }}>
    {i.thumb && <span className="ev-thumb"><img src={i.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none'; }} /></span>}
    <span className="ev-body"><span className="ev-title">{i.title || 'Untitled'}</span>{i.sub && <span className="ev-sub">{i.sub}</span>}</span>
    {i.status && <span className={'sdot ' + (i.tone || '')} aria-label={i.status} />}
  </span>;
  return <span className={`ev ${i.source}${i.done ? ' done' : ''}${i.kind ? ' ' + i.kind : ''}${i.myResponse === 'declined' ? ' declined' : ''}`} data-id={`${i.collection}:${i.id}`} title={`${i.title} · ${i.kind === 'milestone' ? 'Milestone' : sourceLabel(i.collection)}`} draggable={canDrag(i)}
    style={{ ['--evc' as any]: c, ['--evc-bg' as any]: c + '26' }} onDragStart={e => startDrag(e, i)}
    onClick={e => { e.stopPropagation(); onItem(i); }}>
    {i.source === 'google' && <span className="g-mark">G</span>}{i.kind === 'milestone' && <span className="ms-mark">{I.diamond}</span>}<span>{i.allDay || i.start.length <= 10 ? '' : itemTime(i) + ' '}{i.title}</span>
  </span>;
}

export function Calendar({ view, anchor, items, onItem, onSlot, onMoved, onMove, filter, onMore, onResize, hours = [6, 22], scroll, highlight }: {
  view: View; anchor: Date; items: CalItem[]; onItem: (i: CalItem) => void; onSlot?: (day: string, hour?: number, minute?: number) => void; onMoved?: () => void; filter?: (i: CalItem) => boolean;
  onMove?: (i: CalItem, day: string, hour?: number, minute?: number) => Promise<void>;   // replaces the default save, e.g. to update the page straight away
  onMore?: (day: string) => void;                                         // "+3 more" in a month cell
  onResize?: (i: CalItem, end: string) => Promise<void>;                  // drag the bottom of a Google event to change its length
  hours?: [number, number];                                               // the time grid's first and last hour
  scroll?: boolean;                                                       // the time grid scrolls in its own box, opening at the working day
  highlight?: string | null;                                              // an item to mark, e.g. the one open in the side panel
}) {
  const [H0, H1] = hours;
  const { toast } = useSession();
  const list = useMemo(() => items.filter(filter || (() => true)), [items, filter]);
  const byDay = useMemo(() => { const m: Record<string, CalItem[]> = {}; for (const i of list) (m[itemDay(i.start)] ||= []).push(i); return m; }, [list]);
  const [over, setOver] = useState<string | null>(null);
  const drop = async (e: React.DragEvent, day: string, hour?: number) => {
    e.preventDefault(); setOver(null);
    const raw = e.dataTransfer.getData('text/cal'); if (!raw) return;
    const minute = hour != null ? dropMinute(e) : undefined;
    try { const i = JSON.parse(raw); if (onMove) await onMove(i, day, hour, minute); else { await moveItem(i, day, hour, minute); toast('Moved'); } onMoved?.(); } catch (err: any) { toast(err.message); }
    grab = 0;
  };
  const [dragging, setDragging] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // while anything is being dragged, blocks let drops through to the time slots underneath
  useEffect(() => { const off = () => setDragging(false); window.addEventListener('dragend', off); window.addEventListener('drop', off); return () => { window.removeEventListener('dragend', off); window.removeEventListener('drop', off); }; }, []);
  // open the scrolling time grid at the working day (or just before now, if that's later)
  useEffect(() => {
    if (!scroll || !box.current || (view !== 'day' && view !== 'week')) return;
    // the working day first: from 7:30, or a little before now in the evening
    const shown = box.current.clientHeight / SLOT - 1.5, now = new Date().getHours() + new Date().getMinutes() / 60;
    const h = Math.max(H0, Math.min(Math.max(7.5, now + 1.5 - shown), H1 - shown));
    box.current.scrollTop = (h - H0) * SLOT;
  }, [scroll, view]);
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
  const hourRows = Array.from({ length: H1 - H0 }, (_, n) => H0 + n);
  const cols = `52px repeat(${days.length}, minmax(0, 1fr))`;
  const nowTop = ((new Date().getHours() + new Date().getMinutes() / 60) - H0) * SLOT;
  const grid = <div className={'tg' + (dragging ? ' dragging' : '') + (scroll ? ' sticky' : '')} style={{ gridTemplateColumns: cols }}
    onDragStart={() => setDragging(true)} onDragEnter={() => setDragging(true)} onDragEnd={() => { setDragging(false); setOver(null); }}>
    <div className="h" />{days.map(d => <div key={dayKey(d)} className={'h' + (dayKey(d) === today ? ' today' : '')}>{d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}</div>)}
    <div className="allday tiny muted" style={{ textAlign: 'right' }}>all day</div>
    {days.map(d => { const k = dayKey(d); return <div key={k} className="allday" onDragOver={e => e.preventDefault()} onDrop={e => drop(e, k)}>
      {(byDay[k] || []).filter(i => i.allDay || i.start.length <= 10).map(i => <Ev key={i.collection + i.id} i={i} onItem={onItem} />)}</div>; })}
    <div className="gutter">{hourRows.map(h => <div key={h} style={{ height: SLOT, transform: 'translateY(-7px)' }}>{String(h).padStart(2, '0')}:00</div>)}</div>
    {days.map(d => {
      const k = dayKey(d);
      const timed = (byDay[k] || []).filter(i => !(i.allDay || i.start.length <= 10));
      return <div key={k} className="colm">
        {hourRows.map(h => <div key={h} className={'slot' + (over === k + h ? ' hover' : '')} onDragOver={e => { e.preventDefault(); setOver(k + h); }} onDragLeave={() => setOver(null)}
          onDrop={e => drop(e, k, h)} onDoubleClick={e => onSlot?.(k, h, Math.floor(((e.nativeEvent as MouseEvent).offsetY / SLOT) * 2) * 30)} />)}
        {k === today && nowTop > 0 && nowTop < (H1 - H0) * SLOT && <div className="now-line" style={{ top: nowTop }} />}
        {layout(timed).map(({ i, col, of }) => <Block key={i.collection + i.id} i={i} onItem={onItem} h0={H0} col={col} of={of} onResize={onResize} on={highlight === i.collection + ':' + i.id} />)}
      </div>;
    })}
  </div>;
  return scroll ? <div className="tg-scroll" ref={box}>{grid}</div> : grid;
}

// side by side when times overlap, like a paper diary: each block gets a column within its cluster
function layout(items: CalItem[]) {
  const span = (i: CalItem) => { const s = +new Date(i.start); return [s, i.end ? Math.max(+new Date(i.end), s + 15 * 60000) : s + 30 * 60000]; };
  const sorted = [...items].sort((a, b) => span(a)[0] - span(b)[0] || span(b)[1] - span(a)[1]);
  const out: { i: CalItem; col: number; of: number }[] = [];
  let cluster: { i: CalItem; col: number; of: number }[] = [], ends: number[] = [], clusterEnd = -1;
  const flush = () => { for (const c of cluster) c.of = ends.length; out.push(...cluster); cluster = []; ends = []; };
  for (const i of sorted) {
    const [s, e] = span(i);
    if (s >= clusterEnd) { flush(); clusterEnd = -1; }
    let col = ends.findIndex(x => x <= s); if (col < 0) { col = ends.length; ends.push(e); } else ends[col] = e;
    cluster.push({ i, col, of: 0 }); clusterEnd = Math.max(clusterEnd, e);
  }
  flush();
  return out;
}

function Block({ i, onItem, h0, col = 0, of = 1, onResize, on }: { i: CalItem; onItem: (i: CalItem) => void; h0: number; col?: number; of?: number; onResize?: (i: CalItem, end: string) => Promise<void>; on?: boolean }) {
  const colour = useColour();
  const [extra, setExtra] = useState(0);            // minutes added while the bottom edge is being dragged
  const s = new Date(i.start), e0 = i.end ? new Date(i.end) : new Date(s.getTime() + 30 * 60000);
  const e = new Date(+e0 + extra * 60000);
  // an event that began before the grid's first hour starts at the top
  const startH = s.getHours() + s.getMinutes() / 60, dayStart = dayKey(s);
  const top = Math.max(0, (startH - h0) * SLOT);
  const endH = dayKey(e) !== dayStart ? 24 : e.getHours() + e.getMinutes() / 60;
  const height = Math.max(20, (endH - Math.max(startH, h0)) * SLOT - 2);
  const c = i.colour || colour(i.category);
  const resizable = !!onResize && i.source === 'google' && !!i.canEdit;
  const resize = (ev: React.PointerEvent) => {
    ev.stopPropagation(); ev.preventDefault();
    const y0 = ev.clientY, el = ev.currentTarget as HTMLElement; el.setPointerCapture(ev.pointerId);
    let mins = 0;
    const move = (m: PointerEvent) => { mins = Math.round(((m.clientY - y0) / SLOT) * 4) * 15; mins = Math.max(mins, 15 - (+e0 - +s) / 60000); setExtra(mins); };
    const up = async () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up);
      if (mins) { try { await onResize!(i, new Date(+e0 + mins * 60000).toISOString()); } finally { setExtra(0); } }
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  };
  const time = `${s.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} – ${e.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
  return <div className={`block ${i.source}${i.done ? ' done' : ''}${on ? ' on' : ''}${i.myResponse === 'declined' ? ' declined' : ''}${extra ? ' resizing' : ''}`} data-id={`${i.collection}:${i.id}`}
    style={{ top, height, left: `calc(${(col / of) * 100}% + 3px)`, width: `calc(${100 / of}% - 6px)`, right: 'auto', ['--evc' as any]: c, ['--evc-bg' as any]: c + '2E' }} draggable={canDrag(i)}
    onDragStart={ev => startDrag(ev, i)} onClick={() => onItem(i)} title={`${i.title} · ${time}`}>
    <div className="row nowrap" style={{ gap: 4 }}>{i.meet && <span className="b-video">{I.video}</span>}<b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{i.title}</b></div>
    {height >= 36 && <div className="b-time">{i.source === 'google' ? time : itemTime(i)}</div>}
    {resizable && <span className="block-resize" onPointerDown={resize} onClick={ev => ev.stopPropagation()} aria-hidden="true" />}
  </div>;
}

export function Agenda({ items, onItem, empty = 'Nothing scheduled.', showDay }: { items: CalItem[]; onItem: (i: CalItem) => void; empty?: string; showDay?: boolean }) {
  const colour = useColour();
  if (!items.length) return <p className="muted small" style={{ margin: '6px 0' }}>{empty}</p>;
  return <div>{items.map(i => <div key={i.collection + i.id} className="list-item click" onClick={() => onItem(i)}>
    <div className="li-time">{showDay && <div>{new Date(i.start.length <= 10 ? i.start + 'T12:00:00' : i.start).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' })}</div>}<div className={showDay ? 'muted' : ''}>{itemTime(i)}</div></div>
    <div className="li-bar" style={{ background: i.source === 'google' && i.category === 'meeting' ? 'transparent' : colour(i.category), border: i.source === 'google' && i.category === 'meeting' ? '1px solid #C9CED9' : 0 }} />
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
