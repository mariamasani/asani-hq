// Home's widgets, on a phone and on desktop (a grid there). Each keeps its own layout: the screens differ.
// Every figure comes from an integration or record already in the app: Gmail (Priority inbox), the calendar and tasks
// (Today's agenda), Shopify (Stock watch, Monthly target) and the quote bank (Daily inspiration). Nothing invented.
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, dayKey, fmtDate, money, useApi, useSession } from './lib';
import { TaskList } from './pages/Planner';
import { QuickCapture } from './capture';
import { useActions } from './actions';
import { itemDay, itemTime, useCalendar, type CalItem } from './calendar';
import { quoteOfTheDay } from '../shared/quotes';

export type WidgetKey = 'inbox' | 'agenda' | 'tasks' | 'stock' | 'target' | 'launches' | 'quote';
type Device = 'phone' | 'desktop';
// wide: two columns of the desktop grid. desktopOnly: off on a phone until you turn it on (it can be).
export const WIDGETS: { key: WidgetKey; title: string; needs?: 'inbox' | 'commerce'; wide?: boolean; desktopOnly?: boolean }[] = [
  { key: 'inbox', title: 'Priority inbox', needs: 'inbox', wide: true },
  { key: 'agenda', title: 'Today’s agenda' },
  { key: 'tasks', title: 'Today’s tasks', desktopOnly: true },
  { key: 'stock', title: 'Stock watch', needs: 'commerce' },
  { key: 'target', title: 'Monthly target', needs: 'commerce' },
  { key: 'launches', title: 'Launches and campaigns', desktopOnly: true },
  { key: 'quote', title: 'Daily inspiration', wide: true },
];
const DEFAULT_ORDER: Record<Device, WidgetKey[]> = {
  phone: ['inbox', 'agenda', 'stock', 'target', 'quote', 'tasks', 'launches'],
  desktop: ['inbox', 'agenda', 'tasks', 'target', 'stock', 'launches', 'quote'],
};
export type Layout = { order: WidgetKey[]; hidden: WidgetKey[] };
// your saved order, with any widget added since put at the end (off on a phone if it's a desktop one)
export function layoutFrom(saved: any, device: Device = 'phone'): Layout {
  const known = WIDGETS.map(w => w.key);
  const had: WidgetKey[] = (Array.isArray(saved?.order) ? saved.order : []).filter((k: any) => known.includes(k));
  const order = [...had, ...DEFAULT_ORDER[device]].filter((k, i, a) => a.indexOf(k) === i);
  const hidden = (Array.isArray(saved?.hidden) ? saved.hidden : []).filter((k: any) => known.includes(k)) as WidgetKey[];
  if (device === 'phone') for (const w of WIDGETS) if (w.desktopOnly && !had.includes(w.key) && !hidden.includes(w.key)) hidden.push(w.key);
  return { order, hidden };
}
const SETTING: Record<Device, string> = { phone: 'home', desktop: 'homeDesktop' };

// a phone, by the same width the rest of the app uses for its phone layouts
export function usePhone() {
  const q = '(max-width: 700px)';
  const [on, setOn] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q); const f = () => setOn(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return on;
}

// ── the widget area: shown in your order; "Customise" to hide, show and reorder them (kept with your profile) ──
export function HomeWidgets({ d, reload, desktop }: { d: any; reload: () => void; desktop?: boolean }) {
  const { me, can } = useSession();
  const device: Device = desktop ? 'desktop' : 'phone';
  const [layout, setLayout] = useState<Layout>(() => layoutFrom(me.user.settings?.[SETTING[device]], device));
  const [editing, setEditing] = useState(false);
  const allowed = (w: typeof WIDGETS[number]) => !w.needs || can(w.needs, 'view');
  const avail = layout.order.map(k => WIDGETS.find(w => w.key === k)!).filter(allowed);
  const save = (next: Layout) => { setLayout(next); api('/me', { method: 'PATCH', body: { settings: { [SETTING[device]]: next } } }).catch(() => null); };
  const move = (k: WidgetKey, by: number) => {
    const keys = avail.map(w => w.key), i = keys.indexOf(k), j = i + by;
    if (j < 0 || j >= keys.length) return;
    [keys[i], keys[j]] = [keys[j], keys[i]];
    save({ ...layout, order: [...keys, ...layout.order.filter(x => !keys.includes(x))] });
  };
  const toggle = (k: WidgetKey) => save({ ...layout, hidden: layout.hidden.includes(k) ? layout.hidden.filter(x => x !== k) : [...layout.hidden, k] });
  const shown = avail.filter(w => !layout.hidden.includes(w.key));
  return <section className={'home-section hw-area' + (desktop ? ' hw-desk' : '')} aria-labelledby="home-widgets">
    <div className="hs-head"><h2 id="home-widgets">Your widgets</h2>
      <button className="btn link sm" onClick={() => setEditing(e => !e)} aria-expanded={editing}>{editing ? 'Done' : 'Customise'}</button></div>
    {editing && <ul className="card hw-edit" aria-label="Choose and order your widgets">{avail.map((w, i) => {
      const on = !layout.hidden.includes(w.key);
      return <li key={w.key} data-widget-option={w.key}>
        <label className="hw-switch"><input type="checkbox" checked={on} onChange={() => toggle(w.key)} /><span className="hw-track" aria-hidden="true" /><span>{w.title}</span></label>
        <span className="hw-move">
          <button className="icon-btn" disabled={i === 0} onClick={() => move(w.key, -1)} aria-label={`Move ${w.title} ${desktop ? 'earlier' : 'up'}`}>{desktop ? '←' : '↑'}</button>
          <button className="icon-btn" disabled={i === avail.length - 1} onClick={() => move(w.key, 1)} aria-label={`Move ${w.title} ${desktop ? 'later' : 'down'}`}>{desktop ? '→' : '↓'}</button>
        </span></li>;
    })}</ul>}
    {!shown.length && !editing && <p className="small muted">Every widget is hidden. {desktop ? 'Click' : 'Tap'} Customise to bring them back.</p>}
    <div className="hw-list">{shown.map(w => <Widget key={w.key} k={w.key} d={d} reload={reload} />)}</div>
  </section>;
}

function Widget({ k, d, reload }: { k: WidgetKey; d: any; reload: () => void }) {
  if (k === 'inbox') return <Card k={k} title="Priority inbox" link={{ to: '/inbox', label: 'Inbox' }}><PriorityInbox /></Card>;
  if (k === 'agenda') return <Card k={k} title="Today’s agenda" link={{ to: '/planner/calendar', label: 'Planner' }}><Agenda d={d} /></Card>;
  if (k === 'stock') return <Card k={k} title="Stock watch" link={{ to: '/commerce/inventory', label: 'Inventory' }}><StockWatch d={d} /></Card>;
  if (k === 'target') return <Card k={k} title="Monthly target" link={{ to: '/commerce/sales', label: 'Sales' }}><MonthlyTarget d={d} reload={reload} /></Card>;
  if (k === 'tasks') return <Card k={k} title="Today’s tasks" link={{ to: '/planner/tasks', label: 'All tasks' }}><Tasks d={d} reload={reload} /></Card>;
  if (k === 'launches') return <Card k={k} title="Launches and campaigns" link={{ to: '/marketing/campaigns', label: 'Campaigns' }}><Launches d={d} /></Card>;
  return <Card k={k} title="Daily inspiration"><Inspiration /></Card>;
}
function Card({ k, title, link, children }: { k: WidgetKey; title: string; link?: { to: string; label: string }; children: React.ReactNode }) {
  return <section className={'card hw-card' + (WIDGETS.find(w => w.key === k)?.wide ? ' wide' : '')} data-widget={k} aria-label={title}>
    <div className="hw-head"><h3>{title}</h3>{link && <Link className="btn link sm" to={link.to}>{link.label}</Link>}</div>
    {children}
  </section>;
}
const Wait = () => <p className="small muted hw-empty">Loading…</p>;

// ── Priority inbox: unread mail from favourites, starred, or marked Important by Gmail ──
type PItem = { id: string; from: { email: string; name: string | null }; subject: string; snippet: string; date: string; priority: 'top' | 'starred' | 'important'; mailbox: string | null };
const PRIORITY: Record<PItem['priority'], string> = { top: 'Top priority', starred: 'Starred', important: 'Important' };
const when = (iso: string) => { const d = new Date(iso); return dayKey(d) === dayKey(new Date()) ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); };
export function PriorityInbox() {
  const r = useApi<{ connected: boolean; available?: boolean; items: PItem[]; more?: boolean }>('/inbox/priority');
  const nav = useNavigate();
  if (r.error) return <p className="small muted hw-empty">{r.error}</p>;
  if (!r.data) return <Wait />;
  if (!r.data.connected) return <p className="small muted hw-empty">Connect Gmail in the <Link to="/inbox">Inbox</Link> to see your priority email here.</p>;
  if (!r.data.items.length) return <p className="small muted hw-empty">No unread priority email. You’re all caught up.</p>;
  return <ul className="hw-mail">{r.data.items.map(m => <li key={m.id}>
    <button onClick={() => nav(`/inbox?t=${encodeURIComponent(m.id)}`)} data-thread={m.id}>
      <span className="hw-av" aria-hidden="true">{(m.from.name || m.from.email).slice(0, 1).toUpperCase()}</span>
      <span className="hw-mail-main"><span className="hw-mail-top"><b>{m.from.name || m.from.email}</b><time dateTime={m.date}>{when(m.date)}</time></span>
        <span className="hw-mail-subj">{m.subject}</span></span>
      <span className={'hw-prio ' + m.priority}>{PRIORITY[m.priority]}</span>
    </button></li>)}
    {r.data.more && <li className="hw-more"><Link to="/inbox">More in the Inbox</Link></li>}
  </ul>;
}

// ── Today's agenda: this week as a strip (today highlighted, a dot on busy days), then everything on the chosen day ──
type ARow = { key: string; time: string; title: string; kind: string; late?: boolean; past?: boolean; sort: string; go: () => void };
function Agenda({ d }: { d: any }) {
  const { open, openItem, version } = useActions();
  const nav = useNavigate();
  const today = useMemo(() => new Date(), []);
  const cal = useCalendar('week', today);
  useEffect(() => { cal.reload(); }, [version]);
  const todayKey = dayKey(today);
  const [pick, setPick] = useState(todayKey);
  const week = useMemo(() => { const s = new Date(today.getFullYear(), today.getMonth(), today.getDate()); s.setDate(s.getDate() - ((s.getDay() + 6) % 7)); return Array.from({ length: 7 }, (_, i) => new Date(s.getFullYear(), s.getMonth(), s.getDate() + i)); }, [today]);
  if (!d || !cal.data) return <Wait />;
  const now = Date.now();
  const tasks = [...d.tasks.today, ...d.tasks.upcoming];
  const hhmm = (iso: string) => iso.length > 10 ? new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : 'All day';
  const kindOf = (c: string) => c === 'google' || c === 'events' ? 'Meeting' : c === 'posts' ? 'Post' : c === 'campaigns' ? 'Campaign' : 'Event';
  const rowsFor = (k: string): ARow[] => [
    ...(k === todayKey ? d.tasks.overdue.map((t: any) => ({ key: 'o' + t.id, time: 'Overdue', title: t.title, kind: 'Task', late: true, sort: '0' + t.due, go: () => open('tasks', t.id) })) : []),
    ...cal.data!.items.filter((i: CalItem) => itemDay(i.start) === k && i.collection !== 'tasks')
      .map((i: CalItem) => { const allDay = i.allDay || i.start.length <= 10;
        return { key: 'c' + i.collection + i.id, time: itemTime(i), title: i.title, kind: kindOf(i.collection), past: k === todayKey && !allDay && +new Date(i.end || i.start) < now, sort: '1' + (allDay ? '00' : i.start), go: () => openItem(i) }; }),
    ...tasks.filter((t: any) => t.due && itemDay(t.due) === k).map((t: any) => ({ key: 't' + t.id, time: t.due.length > 10 ? hhmm(t.due) : 'Due', title: t.title, kind: 'Task', sort: '1' + (t.due.length > 10 ? t.due : '00'), go: () => open('tasks', t.id) })),
    ...(d.projectDates || []).filter((x: any) => x.date === k).map((x: any, i: number) => ({ key: 'p' + i + x.id, time: 'Due', title: x.title, kind: 'Deadline', sort: '1' + '00', go: () => nav('/planner/projects') })),
    ...(d.productLaunches || []).filter((x: any) => x.date === k).map((x: any) => ({ key: 'l' + x.id, time: 'All day', title: x.name, kind: 'Launch', sort: '1' + '00', go: () => nav(`/products/products/${x.id}`) })),
  ].sort((a, b) => a.sort.localeCompare(b.sort));
  const rows = rowsFor(pick), shown = rows.slice(0, 7);
  const label = pick === todayKey ? 'Today' : new Date(pick + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  return <div className="hw-agenda-wrap">
    <div className="hw-week" role="group" aria-label="This week">{week.map(day => { const k = dayKey(day), busy = rowsFor(k).length > 0;
      return <button key={k} className={'hw-day' + (k === todayKey ? ' today' : '') + (k === pick ? ' on' : '')} onClick={() => setPick(k)} aria-pressed={k === pick}
        aria-current={k === todayKey ? 'date' : undefined} aria-label={day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) + (busy ? ', something on' : '')}>
        <span className="hw-dow">{day.toLocaleDateString('en-GB', { weekday: 'narrow' })}</span><span className="hw-dnum num">{day.getDate()}</span><i className={busy ? 'on' : ''} /></button>; })}</div>
    <div className="hw-day-label">{label}</div>
    {!rows.length ? <p className="small muted hw-empty">{pick === todayKey ? 'Nothing on today.' : 'Nothing on this day.'}</p>
      : <ul className="hw-agenda">{shown.map(r => <li key={r.key} className={r.past ? 'past' : ''}><button onClick={r.go}>
        <span className={'hw-time' + (r.late ? ' late' : '')}>{r.time}</span><span className="hw-a-title">{r.title}</span><span className="hw-kind">{r.kind}</span></button></li>)}
        {rows.length > shown.length && <li className="hw-more"><Link to={`/planner/calendar?date=${pick}`}>{rows.length - shown.length} more in the Planner</Link></li>}
      </ul>}
  </div>;
}

// ── Today's tasks: overdue and due today, ticked off here; add one in a line ──
function Tasks({ d, reload }: { d: any; reload: () => void }) {
  if (!d) return <Wait />;
  const rows = [...d.tasks.overdue, ...d.tasks.today];
  return <div className="hw-tasks"><QuickCapture onDone={reload} defaults={{ due: dayKey(new Date()) }} />
    <TaskList rows={rows} projects={[]} onChanged={reload} showProject={false} empty={<p className="small muted hw-empty">Nothing due today.</p>} /></div>;
}

// ── Launches and campaigns: what's running and what's coming ──
function Launches({ d }: { d: any }) {
  const { open } = useActions();
  const nav = useNavigate();
  if (!d) return <Wait />;
  const t = dayKey(new Date());
  const rows = [
    ...d.campaigns.map((x: any) => ({ key: 'c' + x.id, title: x.name, date: x.start || '9999', tag: 'Campaign', go: () => nav(`/marketing/campaigns/${x.id}`) })),
    ...(d.productLaunches || []).map((x: any) => ({ key: 'p' + x.id, title: x.name, date: x.date, tag: 'Launch', go: () => nav(`/products/products/${x.id}`) })),
    ...d.launches.filter((x: any) => x.target).map((x: any) => ({ key: 'l' + x.id, title: x.name, date: x.target, tag: 'Launch', go: () => open('launches', x.id) })),
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5);
  if (!rows.length) return <p className="small muted hw-empty">Nothing coming up.</p>;
  return <ul className="hw-agenda">{rows.map(r => <li key={r.key}><button onClick={r.go}>
    <span className="hw-a-title">{r.title}</span><span className="hw-kind">{r.tag}</span><span className="hw-time hw-when">{r.date === '9999' ? 'No date' : r.date <= t ? 'Running' : fmtDate(r.date)}</span></button></li>)}</ul>;
}

// ── Stock watch: products at or below their reorder point, from Shopify ──
function StockWatch({ d }: { d: any }) {
  const s = d?.stock;
  if (!d) return <Wait />;
  if (!s || s.connected === false) return <p className="small muted hw-empty">Connect Shopify to watch stock here.</p>;
  if (s.error) return <p className="small hw-empty down">{s.error}</p>;
  const low = (s.products || []).filter((p: any) => p.state !== 'ok');
  if (!low.length) return <p className="small muted hw-empty">Every product is above its reorder point.</p>;
  return <>
    <p className="hw-lede"><b className="num">{s.needsAction ?? low.length}</b> product{(s.needsAction ?? low.length) === 1 ? ' needs' : 's need'} attention</p>
    <ul className="hw-stock">{low.slice(0, 5).map((p: any) => <li key={p.id}><Link to="/commerce/inventory">
      <span className="hw-a-title">{p.title}</span><span className={'hw-pill ' + (p.state === 'out' ? 'out' : 'low')}>{p.state === 'out' ? 'Out of stock' : 'Reorder'}</span><span className="hw-left num">{p.stock} left</span></Link></li>)}</ul>
  </>;
}

// ── Monthly target: this month's revenue against the target, and whether it's on pace ──
export function targetProgress(revenue: number, target: number, now = new Date()) {
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate(), day = now.getDate();
  const expected = target * day / days;
  return { pct: Math.min(100, revenue / target * 100), pacePct: Math.min(100, expected / target * 100), toGo: Math.max(0, target - revenue), daysLeft: days - day, ahead: revenue >= expected, gap: Math.abs(revenue - expected), done: revenue >= target };
}
function MonthlyTarget({ d, reload }: { d: any; reload: () => void }) {
  const { toast } = useSession();
  const [edit, setEdit] = useState(false), [val, setVal] = useState('');
  if (!d) return <Wait />;
  const m = d.sales?.month;
  if (!m || m.connected === false) return <p className="small muted hw-empty">Connect Shopify to track a revenue target.</p>;
  if (m.error) return <p className="small hw-empty down">{m.error}</p>;
  const target = d.target?.amount as number | undefined, revenue = m.current.totalSales as number;
  const saveT = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await api('/home/target', { method: 'PUT', body: { amount: val.trim() === '' ? null : Number(val.replace(/[^\d.]/g, '')) } }); setEdit(false); reload(); }
    catch (err: any) { toast(err.message); }
  };
  if (edit) return <form className="hw-target-form" onSubmit={saveT}>
    <label className="small">Revenue target each month<input className="input" inputMode="decimal" autoFocus value={val} onChange={e => setVal(e.target.value)} placeholder="e.g. 10000" aria-label="Monthly revenue target" /></label>
    <div className="hw-target-acts"><button className="btn sm">Save</button><button type="button" className="btn link sm" onClick={() => setEdit(false)}>Cancel</button></div>
  </form>;
  if (!target) return <div className="hw-empty">
    <p className="small muted" style={{ margin: '0 0 8px' }}>{money(revenue)} so far this month. {d.canSetTarget ? 'Set a target to see your progress.' : 'No target has been set yet.'}</p>
    {d.canSetTarget && <button className="btn sm" onClick={() => { setVal(''); setEdit(true); }}>Set a target</button>}</div>;
  const p = targetProgress(revenue, target);
  return <div className="hw-target">
    <div className="hw-target-figs"><span className="hw-target-now num">{money(revenue)}</span><span className="hw-target-of">of {money(target)}</span>
      <span className="hw-target-pct num">{Math.floor(revenue / target * 100)}%</span></div>
    <Fill pct={p.pct} pace={p.pacePct} />
    <p className="hw-target-sub small">{p.done ? 'Target reached. ' : `${money(p.toGo)} to go · ${p.daysLeft} day${p.daysLeft === 1 ? '' : 's'} left. `}
      {!p.done && <span className={p.ahead ? 'up' : 'down'}>{p.ahead ? `Ahead of pace by ${money(p.gap)}` : `Behind pace by ${money(p.gap)}`}</span>}
      {d.canSetTarget && <button className="btn link sm hw-target-edit" onClick={() => { setVal(String(target)); setEdit(true); }}>Change</button>}</p>
  </div>;
}
// the bar fills up from empty to how far you are; the small mark is where you'd be at an even pace today
function Fill({ pct, pace }: { pct: number; pace: number }) {
  const [w, setW] = useState(0);
  useEffect(() => { const r = requestAnimationFrame(() => setW(pct)); return () => cancelAnimationFrame(r); }, [pct]);
  return <div className="hw-bar" role="progressbar" aria-label="Progress to the monthly target" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
    <i style={{ width: Math.max(w, w > 0 ? 3 : 0) + '%' }} /><b className="hw-pace" style={{ left: pace + '%' }} title="Where an even pace would be today" /></div>;
}

// ── Daily inspiration: the quote of the day; "Another" to read the next one ──
function Inspiration() {
  const [n, setN] = useState(0);
  const q = quoteOfTheDay(new Date(Date.now() + n * 86400000));
  return <figure className="hw-quote">
    <blockquote>“{q.text}”</blockquote>
    <figcaption>{q.by}<button className="btn link sm" onClick={() => setN(x => x + 1)}>Another</button></figcaption>
  </figure>;
}
