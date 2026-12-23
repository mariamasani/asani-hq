import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { createPortal } from 'react-dom';
import { TASK_STATUS, optionLabel } from '../../shared/collections';
import { RECURRENCE_LABEL, progressOf, type Recurrence } from '../../shared/planner';
import { useSub } from '../nav';
import { api, dayKey, fmtDate, useSession, useStored } from '../lib';
import { useActions } from '../actions';
import { usePhone } from '../home-widgets';
import { Calendar, canDrag, itemDay, itemTime, movedEvent, movedValue, moveItem, rangeFor, sourceLabel, useCalendar, useColour, type CalItem, type View } from '../calendar';
import { QuickCapture } from '../capture';
import { ChecklistInput, MilestonesInput, useRecords, type Rec } from '../records';
import { I, PageHead, Person, Seg, Status, useDismiss } from '../ui';
import { BUCKETS, LAYERS, bucketOf, byDueThenPriority, layerOf, matches, untilText } from '../planner';

export default function Planner() {
  const sub = useSub('planner');
  if (!sub) return null; // the bare section address is sent to its first page
  const tab = sub.key;
  return <div className="pln">
    <PageHead title={sub.label} />
    {tab === 'calendar' && <CalendarHub />}
    {tab === 'tasks' && <Tasks />}
    {tab === 'projects' && <Projects />}
  </div>;
}

// meetings wear Aṣani blue
export const MEETING = '#86B8C4';
const VIEWS = [{ key: 'day', label: 'Day' }, { key: 'week', label: 'Week' }, { key: 'month', label: 'Month' }, { key: 'agenda', label: 'Agenda' }] as const;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable); };
// a task, ready to be dragged onto the calendar
const taskDrag = (t: Rec) => (e: React.DragEvent) => {
  e.dataTransfer.setData('text/cal', JSON.stringify({ id: t.id, collection: 'tasks', source: 'hq', title: t.title, start: t.due || '', category: t.category || 'admin' }));
  e.dataTransfer.effectAllowed = 'move';
};

// ── edit the calendar categories: rename, recolour, add; remove one nothing uses ──
type Cat = { id?: string; label: string; colour: string };
const NEW_COLOURS = ['#E8AABA', '#8EB5DE', '#9DBB9A', '#E2C36F', '#B48CB0', '#97C2CC', '#D9A07E'];
function CategoryEditor({ onClose }: { onClose: () => void }) {
  const { me, refresh, toast } = useSession();
  const [cats, setCats] = useState<Cat[]>(() => me.categories.map(c => ({ ...c })));
  const [info, setInfo] = useState<{ core: string[]; usage: Record<string, number> } | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<any>('/planner/categories/usage').then(setInfo).catch(() => setInfo({ core: [], usage: {} })); }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, [onClose]);
  const set = (n: number, v: Partial<Cat>) => setCats(cs => cs.map((c, i) => i === n ? { ...c, ...v } : c));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api('/planner/categories', { method: 'PUT', body: { categories: cats } }); await refresh(); toast('Categories saved'); onClose(); }
    catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  const why = (c: Cat) => !c.id ? null : info?.core.includes(c.id) ? 'Used by the app, so it stays' : info?.usage[c.id] ? `Used by ${info.usage[c.id]} ${info.usage[c.id] === 1 ? 'task or project' : 'tasks and projects'}` : null;
  return createPortal(<div className="modal-scrim" onClick={onClose}><form className="modal pillar-editor cat-editor" style={{ padding: 22 }} onClick={e => e.stopPropagation()} onSubmit={save} role="dialog" aria-label="Edit categories">
    <h2 style={{ marginBottom: 4 }}>Categories</h2>
    <p className="small muted" style={{ marginTop: 0 }}>Renaming or recolouring one changes everything filed under it, for everyone.</p>
    {err && <div className="error" style={{ marginBottom: 10 }}>{err}</div>}
    <div className="stack" style={{ gap: 8 }}>
      {cats.map((c, n) => { const locked = why(c); return <div key={c.id || 'new' + n} className="row nowrap pillar-row" data-cat={c.id || ''}>
        <input type="color" aria-label={`Colour for ${c.label || 'the new category'}`} value={c.colour} onChange={e => set(n, { colour: e.target.value })} />
        <input className="input" aria-label="Category name" value={c.label} maxLength={40} required onChange={e => set(n, { label: e.target.value })} autoFocus={!c.id} />
        {locked ? <span className="icon-btn cat-lock" title={locked} aria-label={locked}>{I.lock}</span>
          : <button type="button" className="icon-btn" aria-label={`Remove ${c.label || 'the new category'}`} disabled={!info} onClick={() => setCats(cs => cs.filter((_, i) => i !== n))}>{I.x}</button>}
      </div>; })}
      <button type="button" className="btn ghost sm" style={{ alignSelf: 'flex-start' }} disabled={cats.length >= 30}
        onClick={() => setCats(cs => [...cs, { label: '', colour: NEW_COLOURS[cs.length % NEW_COLOURS.length] }])}>{I.plus} Add a category</button>
    </div>
    <div className="row" style={{ marginTop: 18 }}><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="btn ghost" onClick={onClose}>Cancel</button></div>
  </form></div>, document.body);
}

// ═════════════════════════════ Calendar: the hub ═════════════════════════════
function CalendarHub() {
  const { me, can, toast } = useSession();
  const { openItem, newEvent, create, version, openEventId } = useActions();
  const [view, setView] = useStored<View>('asani.planner.view', (me.user.settings?.plannerView as View) || 'week');
  // ?date=YYYY-MM-DD (from Home's mini calendar) opens on that day
  const [anchor, setAnchor] = useState(() => { const q = new URLSearchParams(location.search).get('date'); const d = q && /^\d{4}-\d{2}-\d{2}$/.test(q) ? new Date(q + 'T12:00:00') : null; return d && !isNaN(+d) ? d : new Date(); });
  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [hidden, setHidden] = useStored<string[]>('asani.planner.layers', []);
  const [hiddenCats, setHiddenCats] = useStored<string[]>('asani.planner.categories', []);
  const [onlyMine, setOnlyMine] = useStored<boolean>('asani.planner.mine', false);
  const [editCats, setEditCats] = useState(false);
  const [moves, setMoves] = useState<Record<string, Partial<CalItem>>>({});
  const [chooser, setChooser] = useState<{ day: string; hour?: number; minute?: number; x: number; y: number } | null>(null);
  const [menu, setMenu] = useState(false);
  const menuBox = useRef<HTMLDivElement>(null), chooserBox = useRef<HTMLDivElement>(null);
  useDismiss(menu, () => setMenu(false), menuBox);
  useDismiss(!!chooser, () => setChooser(null), chooserBox);
  const cal = useCalendar(view, anchor);
  const todayCal = useCalendar('day', new Date());
  // on a phone the big calendar is hidden: picking a date shows that day in the Today card
  const phone = usePhone();
  const [picked, setPicked] = useState(() => dayKey(new Date()));
  const pickedIsToday = picked === dayKey(new Date());
  const pickedCal = useCalendar('day', new Date(picked + 'T12:00:00'));
  const todayBox = useRef<HTMLDivElement>(null);
  const tasks = useRecords('tasks');
  const search = useRef<HTMLInputElement>(null);
  const point = useRef({ x: 0, y: 0 });
  const refresh = () => { cal.reload(); todayCal.reload(); pickedCal.reload(); tasks.reload(); };
  useEffect(refresh, [version]);
  // two-way: changes made in Google Calendar show here within a minute, and straight away when you come back to the tab
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === 'visible') { cal.reload(); todayCal.reload(); } }, 60000);
    const back = () => { if (document.visibilityState === 'visible') { cal.reload(); todayCal.reload(); } };
    document.addEventListener('visibilitychange', back);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back); };
  }, [cal.reload, todayCal.reload]);
  const step = (n: number) => { const d = new Date(anchor); if (view === 'month') d.setMonth(d.getMonth() + n, 1); else d.setDate(d.getDate() + n * (view === 'week' ? 7 : view === 'agenda' ? 30 : 1)); setAnchor(d); };
  // keyboard: T today, D W M A views, ←/→ move, / search, N new
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('.drawer')) return;
      const v = ({ d: 'day', w: 'week', m: 'month', a: 'agenda' } as Record<string, View>)[e.key.toLowerCase()];
      if (v) setView(v);
      else if (e.key.toLowerCase() === 't') setAnchor(new Date());
      else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') step(-1);
      else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'k') step(1);
      else if (e.key === '/') { e.preventDefault(); search.current?.focus(); }
      else if (e.key.toLowerCase() === 'n') { e.preventDefault(); setMenu(true); }
      else return;
    };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  });

  const items = useMemo(() => (cal.data?.items || []).map(i => { const m = moves[i.collection + ':' + i.id]; const x = m ? { ...i, ...m } : i; return x.source === 'google' && x.category === 'meeting' ? { ...x, colour: MEETING } : x; }), [cal.data, moves]);
  const visible = (i: CalItem) => !hidden.includes(layerOf(i)) && (i.category === 'meeting' || !hiddenCats.includes(i.category))
    && (!onlyMine || i.source === 'google' || !i.assignee || i.assignee === me.user.id) && matches(i, q);
  const counts = useMemo(() => { const c: Record<string, number> = {}; for (const i of items) c[layerOf(i)] = (c[layerOf(i)] || 0) + 1; return c; }, [items]);
  const shown = items.filter(visible);

  // moving anything saves straight away; the calendar shows the new place at once and puts it back if the save fails
  const onMove = async (i: CalItem, day: string, hour?: number, minute?: number) => {
    const key = i.collection + ':' + i.id;
    if (!canDrag(i)) return;
    const patch: Partial<CalItem> = i.source === 'google' ? movedEvent(i, day, hour, minute)
      : i.kind === 'milestone' ? { start: day } : (() => { const v = movedValue(i, day, hour, minute); return v ? { start: v, allDay: v.length <= 10 } : {}; })();
    setMoves(m => ({ ...m, [key]: patch }));
    try {
      await moveItem(i, day, hour, minute);
      toast(i.source === 'google' ? 'Moved in Google Calendar' : i.start ? 'Moved' : 'Scheduled');
      await Promise.all([cal.reload(), todayCal.reload(), i.collection === 'tasks' ? tasks.reload() : null]);
    } catch (e: any) { toast(e.message); }
    finally { setMoves(m => { const n = { ...m }; delete n[key]; return n; }); }
  };
  const onResize = async (i: CalItem, end: string) => {
    const key = i.collection + ':' + i.id;
    setMoves(m => ({ ...m, [key]: { end } }));
    try { await api(`/calendar/events/${encodeURIComponent(i.id)}`, { method: 'PATCH', body: { start: i.start, end, allDay: false } }); toast('Updated in Google Calendar'); await cal.reload(); }
    catch (e: any) { toast(e.message); }
    finally { setMoves(m => { const n = { ...m }; delete n[key]; return n; }); }
  };
  const newTask = (day?: string, hour?: number, minute = 0) => {
    let due: string | undefined;
    if (day) { const d = new Date(day + 'T00:00:00'); d.setHours(hour ?? 17, hour != null ? minute : 0, 0, 0); due = d.toISOString(); }
    create('tasks', { status: 'not started', assignee: me.user.id, priority: 'normal', ...(due ? { due } : {}) });
  };
  const canEvent = me.calendarCanWrite && can('planner', 'create');
  const canTask = can('planner', 'create');
  const onSlot = (day: string, hour?: number, minute?: number) => {
    if (canEvent && canTask) setChooser({ day, hour, minute, ...point.current });
    else if (canEvent) newEvent(day, hour, minute);
    else if (canTask) newTask(day, hour, minute);
  };
  const unscheduled = (tasks.rows || []).filter(t => !t.due && t.status !== 'completed').sort(byDueThenPriority);
  const { from, to } = rangeFor(view, anchor);
  const label = view === 'month' ? anchor.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
    : view === 'day' ? anchor.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })
    : `${from.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })} – ${addDays(to, -1).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  const g = cal.data?.google;

  return <div className="pl-hub">
    <aside className="pl-rail">
      <MiniMonth anchor={anchor} onPick={d => {
        setAnchor(d);
        if (phone) { setPicked(dayKey(d)); requestAnimationFrame(() => { const b = todayBox.current?.getBoundingClientRect(); if (b && (b.top < 60 || b.top > innerHeight * .6)) todayBox.current!.scrollIntoView({ behavior: 'smooth', block: 'start' }); }); }
        else if (view === 'agenda') setView('day'); }} marks={useMemo(() => new Set(items.map(i => itemDay(i.start))), [items])} />
      <div ref={todayBox} className="pl-today-box">{phone
        ? <TodayPanel cards day={picked} onToday={() => { setPicked(dayKey(new Date())); setAnchor(new Date()); }}
          cal={(pickedIsToday ? todayCal.data?.items : pickedCal.data?.items) || null} tasks={tasks.rows} onTick={refresh} onItem={openItem} />
        : <TodayPanel day={dayKey(new Date())} cal={todayCal.data?.items || null} tasks={tasks.rows} onTick={refresh} onItem={openItem} />}</div>
      <section className="pl-card" aria-label="To schedule">
        <header><h3>To schedule</h3><span className="pl-count">{unscheduled.length}</span></header>
        {!tasks.rows ? <Shimmer rows={2} /> : !unscheduled.length ? <p className="pl-quiet">Every open task has a date.</p> : <>
          <p className="pl-hint">Drag a task onto the calendar to give it a day and time.</p>
          <ul className="pl-drag-list">{unscheduled.slice(0, 8).map(t => <li key={t.id} draggable onDragStart={taskDrag(t)} onClick={() => openItem({ id: t.id, collection: 'tasks', source: 'hq' } as CalItem)}
            data-id={t.id} title="Drag onto the calendar"><span className="drag-dots">{I.drag}</span><span className="tk-dot" style={{ background: catColour(me, t.category) }} /><span className="pl-ell">{t.title}</span>
            {t.priority === 'urgent' || t.priority === 'high' ? <span className={'pri ' + t.priority}>{I.flag}</span> : null}</li>)}</ul>
          {unscheduled.length > 8 && <Link className="pl-more" to="/planner/tasks">+{unscheduled.length - 8} more in Tasks</Link>}
        </>}
      </section>
      <section className="pl-card" aria-label="Show">
        <header><h3>Show</h3>{(hidden.length > 0 || hiddenCats.length > 0) && <button className="btn link tiny" onClick={() => { setHidden([]); setHiddenCats([]); }}>Show all</button>}</header>
        <div className="layer-list">{LAYERS.map(l => { const off = hidden.includes(l.key); return <button key={l.key} className={'layer' + (off ? ' off' : '')} aria-pressed={!off} data-layer={l.key}
          onClick={() => setHidden(off ? hidden.filter(x => x !== l.key) : [...hidden, l.key])}><span className={'layer-box ' + l.key}>{!off && I.check}</span><span className="pl-ell">{l.label}</span><span className="pl-count">{counts[l.key] || 0}</span></button>; })}</div>
        <div className="pl-sublabel pl-cat-head">Categories{can('planner', 'edit') && <button className="btn link tiny" onClick={() => setEditCats(true)} aria-label="Edit categories">Edit</button>}</div>
        <div className="cat-chips">{me.categories.filter(c => c.id !== 'meeting').map(c => { const off = hiddenCats.includes(c.id); return <button key={c.id} className={'cat-chip' + (off ? ' off' : '')} aria-pressed={!off}
          onClick={() => setHiddenCats(off ? hiddenCats.filter(x => x !== c.id) : [...hiddenCats, c.id])}><span className="swatch" style={{ background: c.colour }} />{c.label}</button>; })}</div>
        <label className="check small" style={{ marginTop: 10 }}><input type="checkbox" checked={onlyMine} onChange={e => setOnlyMine(e.target.checked)} />Only mine</label>
      </section>
      {editCats && <CategoryEditor onClose={() => setEditCats(false)} />}
    </aside>

    <section className="pl-main">
      <div className="pl-toolbar">
        <div className="pl-nav">
          <button className="btn ghost sm" onClick={() => setAnchor(new Date())} title="Today (T)">Today</button>
          <button className="icon-btn" onClick={() => step(-1)} aria-label="Previous">{I.left}</button>
          <button className="icon-btn" onClick={() => step(1)} aria-label="Next">{I.right}</button>
          <h2 className="pl-date">{label}</h2>
        </div>
        <span className="spacer" />
        <label className={'pl-search fold' + (q || searching ? ' open' : '')} title="Search (/)" onClick={() => { setSearching(true); search.current?.focus(); }}>{I.search}
          <input ref={search} value={q} onChange={e => setQ(e.target.value)} onFocus={() => setSearching(true)} onBlur={() => setSearching(false)} placeholder="Search the calendar" aria-label="Search the calendar" />
          {q && <button className="icon-btn sm" aria-label="Clear search" onClick={e => { e.stopPropagation(); setQ(''); }}>{I.x}</button>}</label>
        <Seg value={view} onChange={setView} items={VIEWS} />
        {(canEvent || canTask) && <div className="pl-new" ref={menuBox}>
          <button className="btn" onClick={() => setMenu(!menu)} aria-haspopup="menu" aria-expanded={menu}>{I.plus} New</button>
          {menu && <><div className="pop pl-menu" role="menu">
            {canEvent && <button role="menuitem" onClick={() => { setMenu(false); newEvent(dayKey(anchor)); }}>{I.calendar} Event <span className="tiny muted">Google Calendar</span></button>}
            {canTask && <button role="menuitem" onClick={() => { setMenu(false); newTask(); }}>{I.check} Task</button>}
            {canTask && <button role="menuitem" onClick={() => { setMenu(false); create('projects', { status: 'active', owner: me.user.id }); }}>{I.stack} Project</button>}
          </div></>}
        </div>}
      </div>
      {g?.error && <div className="error" style={{ marginBottom: 10 }}>{g.error}</div>}
      {g && !g.connected && <div className="pl-banner">{I.calendar}<div>{g.available
        ? <><b>Bring your meetings in.</b> Connect Google Calendar to see, create and edit events here, alongside tasks and content.</> : <><b>Google Calendar isn’t set up yet.</b> An admin can add it in Settings › Integrations; until then you’ll see Aṣani tasks, content and milestones.</>}</div>
        {g.available && <a className="btn sm" href="/api/auth/google?consent=1">Connect</a>}</div>}
      {me.calendarConnected && !me.calendarCanWrite && <div className="pl-banner">{I.calendar}<div>Your calendar is read-only here. Reconnect to create, edit and move events from Aṣani HQ.</div><a className="btn sm" href="/api/auth/google?consent=1">Reconnect</a></div>}
      {q && <div className="pl-searchnote small">{shown.length ? `${shown.length} match${shown.length === 1 ? '' : 'es'} in this ${view === 'agenda' ? 'list' : view}` : `Nothing matches “${q}” in this ${view === 'agenda' ? 'list' : view}.`}</div>}
      <div className="pl-surface" onDoubleClickCapture={e => { point.current = { x: e.clientX, y: e.clientY }; }}>
        {!cal.data ? <div className="pl-skeleton"><Shimmer rows={6} /></div>
          : view === 'agenda' ? <AgendaView items={shown} from={from} onItem={openItem} q={q} />
          : <Calendar view={view} anchor={anchor} items={shown} onItem={openItem} onSlot={onSlot} onMove={onMove} onResize={onResize} hours={[0, 24]} scroll highlight={openEventId}
            onMore={d => { setAnchor(new Date(d + 'T12:00:00')); setView('day'); }} />}
      </div>
      <p className="pl-foot tiny muted">Drag to move · drag the bottom of a meeting to change its length · double-click an empty time to add · keys: T today, D W M A views, ← → move, / search, N new</p>
    </section>
    {chooser && <><div ref={chooserBox} className="pop pl-chooser" style={{ left: Math.min(chooser.x, window.innerWidth - 230), top: Math.min(chooser.y, window.innerHeight - 120) }} role="menu">
      <div className="tiny muted" style={{ padding: '4px 10px 6px' }}>{new Date(chooser.day + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}{chooser.hour != null ? ` · ${String(chooser.hour).padStart(2, '0')}:${String(chooser.minute || 0).padStart(2, '0')}` : ''}</div>
      <button role="menuitem" onClick={() => { newEvent(chooser.day, chooser.hour, chooser.minute); setChooser(null); }}>{I.calendar} New event</button>
      <button role="menuitem" onClick={() => { newTask(chooser.day, chooser.hour, chooser.minute); setChooser(null); }}>{I.check} New task</button>
    </div></>}
  </div>;
}
const cap = (x: string) => x ? x[0].toUpperCase() + x.slice(1) : x;
const catColour = (me: any, id?: string) => me.categories.find((c: any) => c.id === id)?.colour || 'var(--powder)';

function Shimmer({ rows = 3 }: { rows?: number }) {
  return <div className="pl-shimmer" aria-label="Loading">{Array.from({ length: rows }, (_, n) => <span key={n} style={{ width: `${92 - (n % 3) * 18}%` }} />)}</div>;
}

export function MiniMonth({ anchor, onPick, marks }: { anchor: Date; onPick: (d: Date) => void; marks: Set<string> }) {
  const [month, setMonth] = useState(() => new Date(anchor.getFullYear(), anchor.getMonth(), 1));
  useEffect(() => { setMonth(new Date(anchor.getFullYear(), anchor.getMonth(), 1)); }, [anchor.getFullYear(), anchor.getMonth()]);
  const start = addDays(month, -((month.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, n) => addDays(start, n));
  const today = dayKey(new Date()), sel = dayKey(anchor);
  // a dot under every day of the month shown that has something on, not only the days the main view has loaded
  const monthCal = useCalendar('month', month);
  const has = useMemo(() => new Set([...marks, ...(monthCal.data?.items || []).map(i => itemDay(i.start))]), [marks, monthCal.data]);
  return <section className="pl-card mini" aria-label="Month">
    <header><h3>{month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h3>
      <span className="row nowrap" style={{ gap: 2 }}><button className="icon-btn sm" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}>{I.left}</button>
        <button className="icon-btn sm" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}>{I.right}</button></span></header>
    <div className="mini-grid">
      {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, n) => <span key={n} className="mini-dow">{d}</span>)}
      {days.map(d => { const k = dayKey(d); return <button key={k} data-day={k} className={'mini-day' + (d.getMonth() !== month.getMonth() ? ' other' : '') + (k === today ? ' today' : '') + (k === sel ? ' sel' : '') + (has.has(k) ? ' has' : '')}
        aria-label={d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })} onClick={() => onPick(d)}>{d.getDate()}</button>; })}
    </div>
  </section>;
}

// Today, inside the calendar: the next meeting with its Join button, today's schedule, and what's due
// Today (or, on a phone, the day picked in the mini calendar): the next meeting, the day's schedule and the tasks due.
// On a phone each item is a card of its own, like the next meeting.
function TodayPanel({ cal, tasks, onTick, onItem, day, onToday, cards }: { cal: CalItem[] | null; tasks: Rec[] | null; onTick: () => void; onItem: (i: CalItem) => void;
  day: string; onToday?: () => void; cards?: boolean }) {
  const { me, toast } = useSession();
  const colour = useColour();
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 60000); return () => clearInterval(t); }, []);
  const today = dayKey(new Date()), now = Date.now(), isToday = day === today;
  const d = new Date(day + 'T12:00:00');
  const isAllDay = (i: CalItem) => !!i.allDay || i.start.length <= 10;
  const sched = (cal || []).filter(i => itemDay(i.start) === day && i.collection !== 'tasks' && i.myResponse !== 'declined')
    .sort((a, b) => Number(!isAllDay(a)) - Number(!isAllDay(b)) || a.start.localeCompare(b.start));
  const next = isToday ? sched.filter(i => i.source === 'google' && !isAllDay(i) && +new Date(i.end || i.start) > now).sort((a, b) => a.start.localeCompare(b.start))[0] : undefined;
  const mine = (tasks || []).filter(t => t.status !== 'completed' && t.due && (!t.assignee || t.assignee === me.user.id));
  const overdue = isToday ? mine.filter(t => bucketOf(t) === 'overdue') : [];
  const due = isToday ? mine.filter(t => bucketOf(t) === 'today') : mine.filter(t => itemDay(t.due) === day);
  const done = async (t: Rec) => { try { const r = await api(`/records/tasks/${t.id}`, { method: 'PATCH', body: { status: 'completed' } }); toast(r._automation || 'Done'); onTick(); } catch (e: any) { toast(e.message); } };
  const tint = (i: CalItem) => i.source === 'google' && i.category === 'meeting' ? MEETING : i.colour || colour(i.category);
  const kind = (i: CalItem) => { const k = i.source === 'google' ? 'Meeting' : i.kind === 'milestone' ? 'Milestone' : i.kind === 'deadline' ? 'Deadline' : sourceLabel(i.collection) || ''; return k.charAt(0).toUpperCase() + k.slice(1); };
  const max = cards ? 40 : 6;
  return <section className={'pl-card pl-today' + (cards ? ' cards' : '')} aria-label={isToday ? 'Today' : 'Day'} data-day={day}>
    <header><h3>{isToday ? 'Today' : d.toLocaleDateString('en-GB', { weekday: 'long' })}</h3>
      <span className="tiny muted">{d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</span>
      {!isToday && onToday && <button className="btn link tiny pl-back-today" onClick={onToday}>Back to today</button>}</header>
    {cards ? <DayCards sched={sched} next={next} tasks={tasks ? [...overdue, ...due] : null} loading={!cal} isToday={isToday} now={now}
      tint={tint} kind={kind} isAllDay={isAllDay} onItem={onItem} onDone={done} />
    : <>    {next && <div className="next-meet" onClick={() => onItem(next)} role="button" tabIndex={0} onKeyDown={e => e.key === 'Enter' && onItem(next)}>
      <div className="tiny next-when">{untilText(next.start, next.end) || 'Next'} · {itemTime(next)}</div>
      <div className="strong pl-ell">{next.title}</div>
      {next.meet && <a className="btn join sm" href={next.meet} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>{I.video} Join</a>}
    </div>}
    {!cal ? <Shimmer rows={3} /> : <>
      {sched.length ? <ul className="today-list">{sched.filter(i => i !== next).slice(0, max).map(i => <li key={i.collection + i.id} onClick={() => onItem(i)} data-id={i.collection + ':' + i.id}
        className={(i.done ? 'done ' : '') + (isToday && !isAllDay(i) && +new Date(i.end || i.start) < now ? 'past' : '')} style={{ ['--c' as any]: tint(i) }}>
        <span className="t-time">{itemTime(i)}</span><span className="t-bar" style={{ background: tint(i) }} />
        {cards ? <span className="t-main"><span className="pl-ell t-title">{i.title}</span><span className="pl-ell t-kind">{[kind(i), i.location].filter(Boolean).join(' · ')}</span></span>
          : <span className="pl-ell">{i.title}</span>}
        {i.meet && (cards ? <a className="btn join sm" href={i.meet} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>{I.video} Join</a>
          : <span className="t-video" title="Video call">{I.video}</span>)}</li>)}</ul>
        : !next && <p className="pl-quiet">{isToday ? 'No meetings today.' : 'Nothing planned on this day.'}</p>}
    </>}
    {(overdue.length > 0 || due.length > 0) && <ul className="today-tasks">{[...overdue, ...due].slice(0, max).map(t => <li key={t.id} data-id={'tasks:' + t.id} style={{ ['--c' as any]: catColour(me, t.category) }}>
      <button className="tk-check sm" aria-label={`Complete ${t.title}`} onClick={() => done(t)} />
      {cards ? <span className="t-main" onClick={() => onItem({ id: t.id, collection: 'tasks', source: 'hq' } as CalItem)}><span className="pl-ell t-title">{t.title}</span>
        <span className="pl-ell t-kind">Task{t.due.length > 10 ? ' · due ' + new Date(t.due).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''}</span></span>
        : <span className="pl-ell" onClick={() => onItem({ id: t.id, collection: 'tasks', source: 'hq' } as CalItem)}>{t.title}</span>}
      {bucketOf(t) === 'overdue' && <span className="late tiny">late</span>}</li>)}</ul>}
    {tasks && !overdue.length && !due.length && <p className="pl-quiet">{isToday ? 'Nothing due today.' : 'No tasks due on this day.'}</p>}
    </>}
    <QuickCapture onDone={onTick} placeholder={isToday ? 'Add a task…' : `Add a task for ${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}…`}
      defaults={isToday ? undefined : { due: day }} />
  </section>;
}

// The day on a phone: one list in time order. All-day items, late tasks and tasks with no time first, then
// meetings, posts and tasks with a time, earliest first. The next meeting keeps its highlight and Join button in its place.
function DayCards({ sched, next, tasks, loading, isToday, now, tint, kind, isAllDay, onItem, onDone }: { sched: CalItem[]; next?: CalItem; tasks: Rec[] | null; loading: boolean;
  isToday: boolean; now: number; tint: (i: CalItem) => string; kind: (i: CalItem) => string; isAllDay: (i: CalItem) => boolean; onItem: (i: CalItem) => void; onDone: (t: Rec) => void }) {
  const { me } = useSession();
  if (loading) return <Shimmer rows={3} />;
  const hhmm = (v: string) => new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  type Row = { key: string; at: number; rank: number; el: ReactNode };
  const rows: Row[] = [];
  sched.forEach((i, n) => {
    const allDay = isAllDay(i), isNext = i === next, past = isToday && !allDay && +new Date(i.end || i.start) < now;
    rows.push({ key: i.collection + i.id, rank: allDay ? 0 : 3, at: allDay ? n : +new Date(i.start),
      el: <li key={i.collection + i.id} onClick={() => onItem(i)} data-id={i.collection + ':' + i.id} data-at={allDay ? undefined : i.start} style={{ ['--c' as any]: tint(i) }}
        className={[isNext && 'is-next', i.done && 'done', past && 'past'].filter(Boolean).join(' ')}>
        <span className="t-time">{itemTime(i)}</span><span className="t-bar" style={{ background: tint(i) }} />
        <span className="t-main">{isNext && <span className="next-when tiny">{untilText(i.start, i.end) || 'Next'}</span>}
          <span className="pl-ell t-title">{i.title}</span><span className="pl-ell t-kind">{[kind(i), i.location].filter(Boolean).join(' · ')}</span></span>
        {i.meet && <a className="btn join sm" href={i.meet} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>{I.video} Join</a>}</li> });
  });
  (tasks || []).forEach((t, n) => {
    const late = bucketOf(t) === 'overdue', timed = !late && t.due.length > 10;
    rows.push({ key: 'tasks:' + t.id, rank: late ? 1 : timed ? 3 : 2, at: timed ? +new Date(t.due) : n,
      el: <li key={'t' + t.id} className="task" data-id={'tasks:' + t.id} data-at={timed ? t.due : undefined} style={{ ['--c' as any]: catColour(me, t.category) }}>
        <button className="tk-check sm" aria-label={`Complete ${t.title}`} onClick={() => onDone(t)} />
        <span className="t-main" onClick={() => onItem({ id: t.id, collection: 'tasks', source: 'hq' } as CalItem)}><span className="pl-ell t-title">{t.title}</span>
          <span className="pl-ell t-kind">Task{t.due.length > 10 ? ' · due ' + hhmm(t.due) : ''}</span></span>
        {late && <span className="late tiny">late</span>}</li> });
  });
  rows.sort((a, b) => a.rank - b.rank || a.at - b.at);
  return <>
    {rows.length ? <ul className="today-list">{rows.slice(0, 60).map(r => r.el)}</ul>
      : <p className="pl-quiet">{isToday ? 'Nothing on today.' : 'Nothing planned on this day.'}</p>}
  </>;
}

function AgendaView({ items, from, onItem, q }: { items: CalItem[]; from: Date; onItem: (i: CalItem) => void; q: string }) {
  const colour = useColour();
  const byDay = useMemo(() => { const m: Record<string, CalItem[]> = {}; for (const i of items) (m[itemDay(i.start)] ||= []).push(i); return m; }, [items]);
  const keys = Object.keys(byDay).filter(k => k >= dayKey(from)).sort();
  const today = dayKey(new Date());
  if (!keys.length) return <div className="pl-empty"><span className="pl-empty-ic">{I.calendar}</span><b>{q ? 'Nothing matches your search' : 'A clear month ahead'}</b><span className="small muted">{q ? 'Try another word, or clear the search.' : 'Nothing is scheduled in the next 30 days. Double-click a day in Week or Month to add something.'}</span></div>;
  return <div className="agenda">{keys.map(k => <section key={k} className={'ag-day' + (k === today ? ' today' : '')}>
    <div className="ag-date"><span className="ag-n">{new Date(k + 'T12:00:00').getDate()}</span><span className="tiny">{new Date(k + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', month: 'short' })}</span></div>
    <ul>{byDay[k].sort((a, b) => Number(!(a.allDay || a.start.length <= 10)) - Number(!(b.allDay || b.start.length <= 10)) || a.start.localeCompare(b.start)).map(i => <li key={i.collection + i.id} className={'ag-item' + (i.done ? ' done' : '')} onClick={() => onItem(i)}>
      <span className="ag-time">{i.allDay || i.start.length <= 10 ? 'All day' : `${itemTime(i)}${i.end ? ' – ' + new Date(i.end).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''}`}</span>
      <span className="ag-bar" style={{ background: i.colour || colour(i.category) }} />
      <span className="ag-body"><span className="ag-title">{i.kind === 'milestone' && <span className="ms-mark">{I.diamond}</span>}{i.title}</span>
        <span className="tiny muted">{i.kind === 'milestone' ? `Milestone · ${i.sub}` : cap(sourceLabel(i.collection))}{i.location ? ` · ${i.location}` : ''}{i.attendees?.length ? ` · ${i.attendees.length} guest${i.attendees.length === 1 ? '' : 's'}` : ''}{i.status && i.source === 'hq' && i.kind !== 'milestone' ? ` · ${optionLabel(i.status)}` : ''}</span></span>
      {i.meet && <a className="btn join sm" href={i.meet} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>{I.video} Join</a>}
    </li>)}</ul>
  </section>)}</div>;
}

// ═════════════════════════════ Tasks ═════════════════════════════
const dueLabel = (due: string) => {
  const day = due.length <= 10 ? due : dayKey(new Date(due));
  const today = dayKey(new Date()), tmr = dayKey(addDays(new Date(), 1));
  const time = due.length > 10 ? ' ' + new Date(due).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
  const d = new Date(day + 'T12:00:00');
  if (day === today) return 'Today' + time;
  if (day === tmr) return 'Tomorrow' + time;
  const days = Math.round((+d - +new Date(today + 'T12:00:00')) / 86400000);
  if (days > 0 && days < 7) return d.toLocaleDateString('en-GB', { weekday: 'short' }) + time;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
};

export function TaskRow({ t, projects, onChanged, showProject = true }: { t: Rec; projects: Rec[]; onChanged: () => void; showProject?: boolean }) {
  const { me, toast, can } = useSession();
  const { open } = useActions();
  const [openSub, setOpenSub] = useState(false);
  const [subs, setSubs] = useState(t.subtasks || []);
  useEffect(() => { setSubs(t.subtasks || []); }, [t.subtasks]);
  const done = t.status === 'completed', b = bucketOf(t);
  const editable = can('planner', 'edit', t._created_by);
  const toggle = async () => {
    try { const r = await api(`/records/tasks/${t.id}`, { method: 'PATCH', body: { status: done ? 'not started' : 'completed' } }); toast(r._automation || (done ? 'Reopened' : 'Done')); onChanged(); }
    catch (e: any) { toast(e.message); }
  };
  const saveSubs = async (v: any[]) => { setSubs(v); try { await api(`/records/tasks/${t.id}`, { method: 'PATCH', body: { subtasks: v } }); onChanged(); } catch (e: any) { toast(e.message); } };
  const project = t.project && projects.find(p => p.id === t.project);
  const sub = (t.subtasks || []) as { done: boolean }[];
  return <li className={'tk' + (done ? ' done' : '') + (openSub ? ' open' : '')} data-id={t.id} draggable={editable && !done} onDragStart={taskDrag(t)}>
    <div className="tk-line">
      <button className={'tk-check' + (done ? ' on' : '')} aria-label={done ? `Reopen ${t.title}` : `Complete ${t.title}`} disabled={!editable} onClick={toggle}>{done && I.check}</button>
      <div className="tk-main" onClick={() => open('tasks', t.id)}>
        <span className="tk-title">{t.title}</span>
        <span className="tk-meta">
          {showProject && project && <span className="tk-proj">{project.name}</span>}
          {sub.length > 0 && <button className="tk-subs" onClick={e => { e.stopPropagation(); setOpenSub(!openSub); }} aria-expanded={openSub}>{I.check} {sub.filter(x => x.done).length}/{sub.length}</button>}
          {t.recurrence && <span className="tk-rep" title={RECURRENCE_LABEL[t.recurrence as Recurrence]}>{I.repeat} {RECURRENCE_LABEL[t.recurrence as Recurrence]?.replace('Every ', '')}</span>}
          {t.description && <span className="tk-note" title="Has notes">{I.note}</span>}
        </span>
      </div>
      {t.category && <span className="tk-dot" title={me.categories.find(c => c.id === t.category)?.label} style={{ background: catColour(me, t.category) }} />}
      {(t.priority === 'urgent' || t.priority === 'high') && <span className={'pri ' + t.priority} title={optionLabel(t.priority)}>{I.flag}</span>}
      <span className={'tk-due' + (b === 'overdue' ? ' late' : b === 'today' ? ' now' : '')}>{t.due ? dueLabel(t.due) : ''}</span>
      <span className="tk-who">{t.assignee && t.assignee !== me.user.id ? <Person id={t.assignee} small /> : null}</span>
    </div>
    {openSub && <div className="tk-subpanel"><ChecklistInput compact value={subs} onChange={saveSubs} /></div>}
  </li>;
}

export function TaskList({ rows, projects, onChanged, showProject = true, empty }: { rows: Rec[]; projects: Rec[]; onChanged: () => void; showProject?: boolean; empty?: ReactNode }) {
  const groups = BUCKETS.map(b => ({ ...b, rows: rows.filter(t => bucketOf(t) === b.key).sort(b.key === 'done' ? (x, y) => String(y._updated_at).localeCompare(String(x._updated_at)) : byDueThenPriority) })).filter(g => g.rows.length);
  if (!groups.length) return <>{empty}</>;
  return <div className="tk-groups">{groups.map(g => <section key={g.key} className={'tk-group ' + g.key}>
    <h4>{g.label}<span className="pl-count">{g.rows.length}</span></h4>
    <ul className="tk-list">{g.rows.map(t => <TaskRow key={t.id} t={t} projects={projects} onChanged={onChanged} showProject={showProject} />)}</ul>
  </section>)}</div>;
}

// a week of days to drop tasks onto, right on the Tasks page
// seven days at a time, from today; ‹ › step a week back or forward, and tapping a day shows only that day's tasks
function WeekStrip({ rows, onDrop, picked, onPick }: { rows: Rec[]; onDrop: (t: any, day: string) => void; picked: string | null; onPick: (day: string | null) => void }) {
  const [over, setOver] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const days = Array.from({ length: 7 }, (_, n) => addDays(new Date(), page * 7 + n));
  const fmt = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  return <div className="ws-wrap">
    <div className="ws-head">
      <button className="icon-btn sm" onClick={() => setPage(page - 1)} disabled={page <= 0} aria-label="Previous week">{I.left}</button>
      <span className="ws-range">{page === 0 ? 'Next 7 days' : `${fmt(days[0])} – ${fmt(days[6])}`}</span>
      <button className="icon-btn sm" onClick={() => setPage(page + 1)} aria-label="Next week">{I.right}</button>
      {page > 0 && <button className="btn link tiny" onClick={() => setPage(0)}>Back to today</button>}
    </div>
    <div className="week-strip" aria-label="Schedule by dragging">
    {days.map(d => { const k = dayKey(d); const n = Math.round((+new Date(k + 'T12:00:00') - +new Date(dayKey(new Date()) + 'T12:00:00')) / 86400000);
      const c = rows.filter(t => t.status !== 'completed' && t.due && (t.due.length <= 10 ? t.due : dayKey(new Date(t.due))) === k).length;
      return <div key={k} data-day={k} role="button" tabIndex={0} aria-pressed={picked === k} title={picked === k ? 'Show every day' : 'Show this day’s tasks'}
        className={'ws-day' + (over === k ? ' drop' : '') + (n === 0 ? ' today' : '') + (picked === k ? ' on' : '')}
        onClick={() => onPick(picked === k ? null : k)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(picked === k ? null : k); } }}
        onDragOver={e => { e.preventDefault(); setOver(k); }} onDragLeave={() => setOver(null)}
        onDrop={e => { e.preventDefault(); setOver(null); const raw = e.dataTransfer.getData('text/cal'); if (raw) onDrop(JSON.parse(raw), k); }}>
        <span className="ws-name">{n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : d.toLocaleDateString('en-GB', { weekday: 'short' })}</span>
        <span className="ws-date">{d.getDate()}</span>
        <span className="ws-n">{c ? `${c} due` : '–'}</span>
      </div>; })}
    </div>
  </div>;
}

function Tasks() {
  const { me, can, toast } = useSession();
  const { create, version } = useActions();
  const tasks = useRecords('tasks');
  const projects = useRecords('projects');
  const [layout, setLayout] = useStored<'list' | 'board'>('asani.tasks.layout', 'list');
  const who = 'all' as 'mine' | 'all';   // every task shows; there's no Mine / Everyone switch
  const [status, setStatus] = useStored<string>('asani.tasks.status', 'open');
  const [priority, setPriority] = useState('');
  const [category, setCategory] = useState('');
  const [project, setProject] = useState('');
  const [q, setQ] = useState('');
  const [day, setDay] = useState<string | null>(null);
  useEffect(() => { tasks.reload(); projects.reload(); }, [version]);
  const all = tasks.rows || [];
  const rows = all.filter(t => (who === 'all' || !t.assignee || t.assignee === me.user.id)
    && (status === 'all' || (status === 'open' ? t.status !== 'completed' : t.status === status))
    && (!priority || (t.priority || 'normal') === priority) && (!category || t.category === category) && (!project || (project === '-' ? !t.project : t.project === project))
    && (!q || [t.title, t.description, ...(t.subtasks || []).map((x: any) => x.text)].some(x => x && String(x).toLowerCase().includes(q.toLowerCase())))
    && (!day || (!!t.due && (t.due.length <= 10 ? t.due : dayKey(new Date(t.due))) === day)));
  const filtered = !!(priority || category || project || q || day || status !== 'open');
  const schedule = async (t: any, day: string) => {
    const v = movedValue({ ...t, start: t.start || '' } as CalItem, day);
    try { await api(`/records/tasks/${t.id}`, { method: 'PATCH', body: { due: v } }); toast(`Scheduled for ${fmtDate(day)}`); tasks.reload(); } catch (e: any) { toast(e.message); }
  };
  const setStatusOf = async (id: string, s: string) => {
    tasks.setRows(r => (r || []).map(t => t.id === id ? { ...t, status: s } : t));
    try { const r = await api(`/records/tasks/${id}`, { method: 'PATCH', body: { status: s } }); if (r._automation) toast(r._automation); tasks.reload(); } catch (e: any) { toast(e.message); tasks.reload(); }
  };
  const open = all.filter(t => t.status !== 'completed' && (who === 'all' || !t.assignee || t.assignee === me.user.id));
  return <div className="pl-tasks">
    <div className="pl-summary">
      <Stat label="Open" value={open.length} tone="blue" />
      <Stat label="Due today" value={open.filter(t => bucketOf(t) === 'today').length} tone="pink" />
      <Stat label="Overdue" value={open.filter(t => bucketOf(t) === 'overdue').length} tone="bad" />
      <Stat label="Done this week" value={all.filter(t => t.status === 'completed' && (who === 'all' || !t.assignee || t.assignee === me.user.id) && t._updated_at >= addDays(new Date(), -7).toISOString()).length} tone="sage" />
    </div>
    <div className="pl-panel">
      <div className="tk-toolbar">
        <div className="tk-capture"><QuickCapture onDone={tasks.reload} /></div>
        <div className="tk-filters">
          <label className="pl-search sm">{I.search}<input value={q} onChange={e => setQ(e.target.value)} placeholder="Search tasks" aria-label="Search tasks" /></label>
          <select className="select input sm" value={status} onChange={e => setStatus(e.target.value)} aria-label="Status"><option value="open">Open</option><option value="all">All, with completed</option>{TASK_STATUS.map(s => <option key={s} value={s}>{optionLabel(s)}</option>)}</select>
          <select className="select input sm" value={priority} onChange={e => setPriority(e.target.value)} aria-label="Priority"><option value="">Any priority</option>{['urgent', 'high', 'normal', 'low'].map(p => <option key={p} value={p}>{optionLabel(p)}</option>)}</select>
          <select className="select input sm" value={category} onChange={e => setCategory(e.target.value)} aria-label="Category"><option value="">Any category</option>{me.categories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select>
          <select className="select input sm" value={project} onChange={e => setProject(e.target.value)} aria-label="Project"><option value="">Any project</option><option value="-">No project</option>{(projects.rows || []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          {filtered && <button className="btn link small" onClick={() => { setQ(''); setPriority(''); setCategory(''); setProject(''); setDay(null); setStatus('open'); }}>Clear</button>}
          <span className="spacer" />
          <Seg value={layout} onChange={setLayout} items={[{ key: 'list', label: 'List' }, { key: 'board', label: 'Board' }]} />
          {can('planner', 'create') && <button className="btn ghost sm" onClick={() => create('tasks', { status: 'not started', assignee: me.user.id, priority: 'normal' })}>{I.plus} Task</button>}
        </div>
      </div>
      {layout === 'list' && <WeekStrip rows={all} onDrop={schedule} picked={day} onPick={setDay} />}
      {layout === 'list' && day && <div className="ws-showing small">Showing {new Date(day + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}<button className="btn link small" onClick={() => setDay(null)}>Show every day</button></div>}
      {!tasks.rows ? <Shimmer rows={5} /> : layout === 'list'
        ? <TaskList rows={rows} projects={projects.rows || []} onChanged={tasks.reload}
          empty={<div className="pl-empty"><span className="pl-empty-ic">{I.check}</span><b>{day ? 'Nothing due that day' : filtered ? 'No tasks match' : all.length ? 'All clear' : 'No tasks yet'}</b>
            <span className="small muted">{filtered ? 'Try clearing a filter.' : all.length ? 'Everything open is done. Add the next thing above.' : 'Type one above.'}</span></div>} />
        : <Board rows={rows} projects={projects.rows || []} onStatus={setStatusOf} />}
    </div>
  </div>;
}

function Stat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return <div className={'pl-stat ' + tone}><span className="pl-stat-v num">{value}</span><span className="pl-stat-l">{label}</span></div>;
}

// columns as tall as their cards: an empty column is a slim drop zone, not a big blank box
function Board({ rows, projects, onStatus }: { rows: Rec[]; projects: Rec[]; onStatus: (id: string, s: string) => void }) {
  const { me } = useSession();
  const { open } = useActions();
  const [over, setOver] = useState<string | null>(null);
  return <div className="tk-board">{TASK_STATUS.map(s => { const list = rows.filter(t => (t.status || 'not started') === s).sort(byDueThenPriority);
    return <section key={s} className={'tk-col' + (over === s ? ' drop' : '')} data-status={s} onDragOver={e => { e.preventDefault(); setOver(s); }} onDragLeave={() => setOver(null)}
      onDrop={e => { e.preventDefault(); setOver(null); const raw = e.dataTransfer.getData('text/cal'); if (raw) { const t = JSON.parse(raw); if (t.collection === 'tasks') onStatus(t.id, s); } }}>
      <h4><Status v={s} /><span className="pl-count">{list.length}</span></h4>
      {list.length ? list.map(t => { const b = bucketOf(t); const p = t.project && projects.find(x => x.id === t.project); const sub = t.subtasks || [];
        return <article key={t.id} className="tk-card" draggable onDragStart={taskDrag(t)} onClick={() => open('tasks', t.id)} data-id={t.id}>
          <div className="row nowrap" style={{ gap: 6, alignItems: 'flex-start' }}>{t.category && <span className="tk-dot" style={{ background: catColour(me, t.category), marginTop: 5 }} />}<span className="tk-title">{t.title}</span></div>
          <div className="tk-meta">{p && <span className="tk-proj">{p.name}</span>}{sub.length > 0 && <span>{I.check} {sub.filter((x: any) => x.done).length}/{sub.length}</span>}{t.recurrence && <span>{I.repeat}</span>}
            {(t.priority === 'urgent' || t.priority === 'high') && <span className={'pri ' + t.priority}>{I.flag}</span>}
            <span className="spacer" />{t.due && <span className={'tk-due' + (b === 'overdue' ? ' late' : '')}>{dueLabel(t.due)}</span>}</div>
        </article>; }) : <div className="tk-col-empty">Drop here</div>}
    </section>; })}</div>;
}

// ═════════════════════════════ Projects ═════════════════════════════
function projectStats(p: Rec, tasks: Rec[]) {
  const ts = tasks.filter(t => t.project === p.id), ms = (p.milestones || []) as { title: string; date: string | null; done: boolean }[];
  const items = [...ts.map(t => ({ done: t.status === 'completed' })), ...ms];
  const today = dayKey(new Date());
  return {
    tasks: ts, open: ts.filter(t => t.status !== 'completed'), doneN: ts.filter(t => t.status === 'completed').length, milestones: ms,
    overdue: ts.filter(t => bucketOf(t) === 'overdue').length, pct: progressOf(items), total: items.length,
    next: ms.filter(m => !m.done && m.date).sort((a, b) => a.date!.localeCompare(b.date!))[0] || null,
    daysLeft: p.deadline ? Math.round((+new Date(p.deadline + 'T12:00:00') - +new Date(today + 'T12:00:00')) / 86400000) : null,
  };
}

function Ring({ pct, size = 46 }: { pct: number; size?: number }) {
  const r = size / 2 - 4, c = 2 * Math.PI * r;
  return <svg className="ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${Math.round(pct * 100)}% done`}>
    <circle cx={size / 2} cy={size / 2} r={r} className="ring-track" />
    <circle cx={size / 2} cy={size / 2} r={r} className="ring-fill" strokeDasharray={`${c * pct} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
    <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle">{Math.round(pct * 100)}%</text>
  </svg>;
}

function Projects() {
  const { me, can } = useSession();
  const { create, version } = useActions();
  const projects = useRecords('projects');
  const tasks = useRecords('tasks');
  const [show, setShow] = useStored<'active' | 'all'>('asani.projects.show', 'active');
  const [q, setQ] = useState('');
  useEffect(() => { projects.reload(); tasks.reload(); }, [version]);
  const list = (projects.rows || []).filter(p => (show === 'all' || p.status !== 'completed') && (!q || String(p.name).toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => String(a.deadline || '9').localeCompare(String(b.deadline || '9')));
  return <div className="pl-projects">
    <div className="tk-filters" style={{ marginBottom: 14 }}>
      <label className="pl-search sm">{I.search}<input value={q} onChange={e => setQ(e.target.value)} placeholder="Search projects" aria-label="Search projects" /></label>
      <Seg value={show} onChange={setShow} items={[{ key: 'active', label: 'Active' }, { key: 'all', label: 'All' }]} />
      <span className="spacer" />
      {can('planner', 'create') && <button className="btn" onClick={() => create('projects', { status: 'active', owner: me.user.id })}>{I.plus} New project</button>}
    </div>
    {!projects.rows ? <div className="pj-grid"><div className="pj-card"><Shimmer rows={4} /></div><div className="pj-card"><Shimmer rows={4} /></div></div>
      : !list.length ? <div className="pl-panel"><div className="pl-empty"><span className="pl-empty-ic">{I.stack}</span><b>{q ? 'No projects match' : (projects.rows.length ? 'No active projects' : 'No projects yet')}</b>
        <span className="small muted">{q ? 'Try another name.' : 'A project gathers the tasks, milestones and deadline for one piece of work, like a relaunch or new packaging.'}</span>
        {!q && can('planner', 'create') && <button className="btn sm" style={{ marginTop: 10 }} onClick={() => create('projects', { status: 'active', owner: me.user.id })}>{I.plus} Start a project</button>}</div></div>
      : <div className="pj-grid">{list.map(p => { const s = projectStats(p, tasks.rows || []);
        return <Link key={p.id} to={`/planner/projects/${p.id}`} className="pj-card" data-id={p.id} style={{ ['--pc' as any]: catColour(me, p.category) }}>
          <div className="pj-top"><div style={{ minWidth: 0 }}><h3 className="pl-ell">{p.name}</h3><div className="row" style={{ gap: 6, marginTop: 4 }}><Status v={p.status} />
            {p.deadline && <span className={'tiny ' + (s.daysLeft != null && s.daysLeft < 0 && p.status !== 'completed' ? 'late' : 'muted')}>{s.daysLeft != null && s.daysLeft < 0 && p.status !== 'completed' ? `${-s.daysLeft} days over` : `Due ${fmtDate(p.deadline)}`}</span>}</div></div>
            <Ring pct={s.pct} /></div>
          {p.description && <p className="pj-desc small">{String(p.description).slice(0, 110)}</p>}
          <div className="pj-meta">
            <span>{I.check} {s.doneN}/{s.tasks.length} tasks</span>
            {s.overdue > 0 && <span className="late">{s.overdue} overdue</span>}
            {s.next ? <span className="pj-next">{I.diamond} {s.next.title} · {fmtDate(s.next.date)}</span> : s.milestones.length ? <span>{I.diamond} {s.milestones.filter(m => m.done).length}/{s.milestones.length} milestones</span> : null}
            <span className="spacer" />{p.owner && <Person id={p.owner} small />}
          </div>
        </Link>; })}</div>}
  </div>;
}

export function ProjectOverview() {
  const { id } = useParams();
  const nav = useNavigate();
  const { me, can, toast } = useSession();
  const { open, create, version } = useActions();
  const projects = useRecords('projects');
  const tasks = useRecords('tasks');
  useEffect(() => { projects.reload(); tasks.reload(); }, [version]);
  const p = projects.rows?.find(x => x.id === id);
  if (projects.rows && !p) return <div className="pln"><PageHead title="Project" /><div className="pl-panel"><div className="pl-empty"><span className="pl-empty-ic">{I.stack}</span><b>This project isn’t here</b>
    <span className="small muted">It may have been deleted. An admin can restore it.</span><Link className="btn sm" style={{ marginTop: 10 }} to="/planner/projects">All projects</Link></div></div></div>;
  if (!p) return <div className="pln"><div className="pl-panel"><Shimmer rows={6} /></div></div>;
  const s = projectStats(p, tasks.rows || []);
  const editable = can('planner', 'edit', p._created_by);
  const saveMilestones = async (ms: any[]) => {
    projects.setRows(r => (r || []).map(x => x.id === p.id ? { ...x, milestones: ms } : x));
    try { await api(`/records/projects/${p.id}`, { method: 'PATCH', body: { milestones: ms } }); } catch (e: any) { toast(e.message); }
    projects.reload();
  };
  const today = dayKey(new Date());
  const upcoming = [
    ...s.open.filter(t => t.due).map(t => ({ key: 't' + t.id, day: t.due.length <= 10 ? t.due : dayKey(new Date(t.due)), title: t.title, kind: 'Task', go: () => open('tasks', t.id) })),
    ...s.milestones.filter(m => !m.done && m.date).map(m => ({ key: 'm' + m.title + m.date, day: m.date!, title: m.title, kind: 'Milestone', go: undefined as undefined | (() => void) })),
    ...(p.deadline && p.status !== 'completed' ? [{ key: 'deadline', day: p.deadline, title: 'Project deadline', kind: 'Deadline', go: undefined }] : []),
  ].sort((a, b) => a.day.localeCompare(b.day)).slice(0, 8);
  // a timeline from start to deadline, with today and the milestones on it
  const t0 = p.start || (s.tasks.map(t => t._created_at?.slice(0, 10)).sort()[0]) || today, t1 = p.deadline;
  const pos = (d: string) => t1 && t1 > t0 ? Math.max(0, Math.min(1, (+new Date(d) - +new Date(t0)) / (+new Date(t1) - +new Date(t0)))) : null;
  return <div className="pln">
    <div className="pj-crumb"><Link to="/planner/projects">{I.left} Projects</Link></div>
    <div className="pj-hero" style={{ ['--pc' as any]: catColour(me, p.category) }}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <h1 className="pj-name">{p.name}</h1>
        <div className="row" style={{ gap: 10, marginTop: 6 }}><Status v={p.status} />{p.owner && <Person id={p.owner} small />}
          <span className="small muted">{p.start ? fmtDate(p.start) : 'No start date'} → {p.deadline ? fmtDate(p.deadline) : 'no deadline'}</span></div>
        {p.description && <p className="pj-desc">{p.description}</p>}
      </div>
      <div className="row nowrap" style={{ gap: 8, alignSelf: 'flex-start' }}>
        {editable && <button className="btn ghost sm" onClick={() => open('projects', p.id)}>{I.edit} Edit project</button>}
      </div>
    </div>
    <div className="pl-summary">
      <div className="pl-stat blue ring-stat"><Ring pct={s.pct} size={54} /><span className="pl-stat-l">Progress<br /><span className="tiny muted">{s.total ? `${s.doneN + s.milestones.filter(m => m.done).length} of ${s.total} done` : 'Nothing to track yet'}</span></span></div>
      <Stat label="Open tasks" value={s.open.length} tone="pink" />
      <Stat label="Overdue" value={s.overdue} tone={s.overdue ? 'bad' : 'sage'} />
      <div className="pl-stat sage"><span className="pl-stat-v num">{s.daysLeft == null ? '–' : s.daysLeft < 0 ? `${-s.daysLeft}` : s.daysLeft}</span><span className="pl-stat-l">{s.daysLeft == null ? 'No deadline' : s.daysLeft < 0 ? 'Days over' : 'Days to deadline'}</span></div>
    </div>
    {t1 && <div className="pj-timeline" aria-label="Timeline">
      <div className="pj-track"><span className="pj-fill" style={{ width: `${(pos(today) ?? 0) * 100}%` }} />
        {pos(today) != null && <span className="pj-today" style={{ left: `${pos(today)! * 100}%` }}><span>Today</span></span>}
        {s.milestones.filter(m => m.date).map(m => <span key={m.title + m.date} className={'pj-ms' + (m.done ? ' done' : '')} style={{ left: `${(pos(m.date!) ?? 0) * 100}%` }} title={`${m.title} · ${fmtDate(m.date)}`}>{I.diamond}</span>)}
      </div>
      <div className="row tiny muted" style={{ justifyContent: 'space-between', marginTop: 6 }}><span>{fmtDate(t0)}</span><span>{fmtDate(t1)}</span></div>
    </div>}
    <div className="pj-body">
      <section className="pl-panel">
        <header className="pl-panel-head"><h2>Tasks</h2><span className="pl-count">{s.tasks.length}</span><span className="spacer" />
          {can('planner', 'create') && <button className="btn ghost sm" onClick={() => create('tasks', { status: 'not started', assignee: me.user.id, priority: 'normal', project: p.id, category: p.category })}>{I.plus} Task</button>}</header>
        <QuickCapture onDone={tasks.reload} defaults={{ project: p.id, ...(p.category ? { category: p.category } : {}) }} placeholder="Add a task to this project…" />
        {!tasks.rows ? <Shimmer rows={4} /> : <TaskList rows={s.tasks} projects={projects.rows || []} onChanged={tasks.reload} showProject={false}
          empty={<div className="pl-empty sm"><b>No tasks yet</b><span className="small muted">Add the first one above. Tasks with a due date appear on the calendar.</span></div>} />}
      </section>
      <div className="stack" style={{ gap: 16 }}>
        <section className="pl-panel">
          <header className="pl-panel-head"><h2>Milestones</h2><span className="pl-count">{s.milestones.filter(m => m.done).length}/{s.milestones.length}</span></header>
          {editable ? <MilestonesEditor value={p.milestones || []} onChange={saveMilestones} /> : !s.milestones.length ? <p className="pl-quiet">No milestones yet.</p>
            : <ul className="ms-list">{s.milestones.map(m => <li key={m.title + m.date} className={m.done ? 'done' : ''}>{I.diamond} {m.title}<span className="tiny muted">{m.date ? fmtDate(m.date) : 'no date'}</span></li>)}</ul>}
          <p className="pl-hint" style={{ marginTop: 8 }}>Milestones with a date show on the calendar; drag them there to move them.</p>
        </section>
        <section className="pl-panel">
          <header className="pl-panel-head"><h2>Coming up</h2></header>
          {!upcoming.length ? <p className="pl-quiet">Nothing dated yet.</p> : <ul className="up-list">{upcoming.map(u => <li key={u.key} className={u.day < today ? 'late' : ''} onClick={u.go} style={{ cursor: u.go ? 'pointer' : 'default' }}>
            <span className="up-date"><b>{new Date(u.day + 'T12:00:00').getDate()}</b>{new Date(u.day + 'T12:00:00').toLocaleDateString('en-GB', { month: 'short' })}</span>
            <span className="pl-ell" style={{ flex: 1 }}>{u.title}</span><span className="tiny muted">{u.kind}</span></li>)}</ul>}
          <button className="btn link small" style={{ marginTop: 8 }} onClick={() => nav('/planner/calendar')}>{I.calendar} Open the calendar</button>
        </section>
      </div>
    </div>
  </div>;
}

// ticks, dates, adding and removing save at once; renaming saves after a short pause
function MilestonesEditor({ value, onChange }: { value: any[]; onChange: (v: any[]) => void }) {
  const [draft, setDraft] = useState(value);
  const timer = useRef<any>(null);
  useEffect(() => { if (!timer.current) setDraft(value); }, [JSON.stringify(value)]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const change = (v: any[]) => {
    const structural = v.length !== draft.length || v.some((m, n) => m.done !== draft[n]?.done || m.date !== draft[n]?.date);
    setDraft(v); clearTimeout(timer.current); timer.current = null;
    if (structural) onChange(v);
    else timer.current = setTimeout(() => { timer.current = null; onChange(v); }, 700);
  };
  return <MilestonesInput value={draft} onChange={change} />;
}
