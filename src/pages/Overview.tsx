import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDate, money, useApi, useSession, dayKey } from '../lib';
import { useActions } from '../actions';
import { Agenda, itemDay, useCalendar, type CalItem } from '../calendar';
import { QuickCapture } from '../capture';
import { Empty, I, LineChart, NotConnected, Person, Status } from '../ui';

type W = { id: string; on: boolean };
const WIDGETS: { id: string; label: string; span?: number; section?: string }[] = [
  { id: 'sales', label: 'Business performance', span: 3, section: 'commerce' },
  { id: 'priorities', label: 'My priorities' },
  { id: 'meetings', label: 'Today’s calendar' },
  { id: 'alerts', label: 'Needs attention' },
  { id: 'chart', label: 'Sales vs last month', span: 2, section: 'commerce' },
  { id: 'deadlines', label: 'Upcoming deadlines' },
  { id: 'bestsellers', label: 'Bestsellers this month', section: 'commerce' },
  { id: 'stock', label: 'Stock overview', section: 'commerce' },
  { id: 'content', label: 'Scheduled content', section: 'marketing' },
  { id: 'campaigns', label: 'Upcoming campaigns', section: 'marketing' },
  { id: 'launches', label: 'Product launches', section: 'products' },
  { id: 'development', label: 'Product development', section: 'products' },
  { id: 'reminders', label: 'Reminders' },
];
const DEFAULT: W[] = WIDGETS.map(w => ({ id: w.id, on: !['reminders'].includes(w.id) }));

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

export default function Overview() {
  const { me, refresh, can, toast } = useSession();
  const { create, open, newEvent, version } = useActions();
  const nav = useNavigate();
  const o = useApi<any>('/overview', [version]);
  const cal = useCalendar('day', new Date());
  const [editing, setEditing] = useState(false);
  const saved: W[] = me.user.settings?.widgets || DEFAULT;
  const [layout, setLayout] = useState<W[]>(() => [...saved, ...DEFAULT.filter(d => !saved.some(s => s.id === d.id)).map(d => ({ ...d, on: false }))]);
  useEffect(() => { cal.reload(); }, [version]);

  const allowedW = (w: typeof WIDGETS[number]) => !w.section || me.access[w.section]?.includes('view');
  const saveLayout = async () => { await api('/me', { method: 'PATCH', body: { settings: { widgets: layout } } }); await refresh(); setEditing(false); toast('Dashboard saved'); };
  const move = (i: number, d: number) => setLayout(l => { const n = [...l]; const j = i + d; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j], n[i]]; return n; });

  const d = o.data;
  const done = async (t: any) => { await api(`/records/tasks/${t.id}`, { method: 'PATCH', body: { status: 'completed' } }); o.reload(); };
  const quick = [
    { label: 'Task', s: 'planner', go: () => create('tasks', { status: 'not started', assignee: me.user.id }) },
    { label: 'Project', s: 'planner', go: () => create('projects', { status: 'active', owner: me.user.id }) },
    { label: 'Campaign', s: 'marketing', go: () => nav('/marketing/campaigns?new=1') },
    { label: 'Social post', s: 'marketing', go: () => create('posts', { status: 'unscheduled', platform: ['instagram'] }) },
    { label: 'Product', s: 'products', go: () => create('products', { status: 'concept' }) },
    { label: 'Expense', s: 'finance', go: () => create('expenses', { date: new Date().toISOString().slice(0, 10), recurring: 'one-off' }) },
    ...(me.calendarCanWrite ? [{ label: 'Calendar event', s: 'planner', go: () => newEvent() }] : []),
  ].filter(q => can(q.s, 'create'));

  const today = dayKey(new Date());
  const todays = (cal.data?.items || []).filter((i: CalItem) => itemDay(i.start) === today && i.collection !== 'tasks');
  const openItem = (i: CalItem) => i.source === 'google' ? i.link && window.open(i.link, '_blank', 'noopener') : open(i.collection, i.id);

  const body: Record<string, () => ReactNode> = {
    sales: () => !d ? null : d.sales.month?.connected === false ? <NotConnected what="Shopify" /> : d.sales.month?.error ? <div className="error">{d.sales.month.error}</div> :
      <div className="grid g4" style={{ gap: 12 }}>
        <Metric label="Revenue today" s={d.sales.today} k="totalSales" />
        <Metric label="Revenue this week" s={d.sales.week} k="totalSales" />
        <Metric label="Revenue this month" s={d.sales.month} k="totalSales" />
        <Metric label="Orders this month" s={d.sales.month} k="orders" count sub={`${money(d.sales.month.current.aov, 2)} average order`} />
      </div>,
    priorities: () => <>
      <QuickCapture onDone={o.reload} />
      <div style={{ marginTop: 8 }}>
        {!d ? null : !d.tasks.today.length && !d.tasks.overdue.length ? <p className="small muted">Nothing due today.</p> :
          [...d.tasks.overdue, ...d.tasks.today].map((t: any) => <div key={t.id} className="list-item">
            <input type="checkbox" className="tick" onChange={() => done(t)} aria-label="Mark complete" />
            <div className="click" style={{ flex: 1, cursor: 'pointer' }} onClick={() => open('tasks', t.id)}>
              <div className="li-title">{t.title}</div>
              <div className="row tiny" style={{ gap: 6, marginTop: 2 }}>{t.due.slice(0, 10) < today ? <span className="badge bad">Overdue · {fmtDate(t.due)}</span> : <span className="muted">{fmtDate(t.due, true)}</span>}{t.priority && t.priority !== 'normal' && <Status v={t.priority} />}</div>
            </div></div>)}
      </div></>,
    meetings: () => <>
      {cal.data?.google && !cal.data.google.connected && cal.data.google.available && <a className="btn ghost sm" style={{ marginBottom: 8 }} href="/api/auth/google?consent=1">Connect Google Calendar</a>}
      {cal.data?.google && !cal.data.google.available && <p className="tiny muted">Google Calendar isn’t connected, so only Aṣani items show.</p>}
      <Agenda items={todays} onItem={openItem} empty="No meetings, posts or launches today." /></>,
    alerts: () => <Alerts />,
    chart: () => !d ? null : d.sales.month?.connected === false ? <NotConnected what="Shopify" /> : d.sales.month?.error ? null :
      <LineChart labels={d.sales.month.labels} series={d.sales.month.series} previous={d.sales.month.previous} fmt={n => money(n)} height={210} />,
    deadlines: () => !d ? null : <List items={d.tasks.upcoming} empty="No deadlines in the next two weeks." render={(t: any) => [t.title, fmtDate(t.due)]} onOpen={(t: any) => open('tasks', t.id)} />,
    reminders: () => !d ? null : <List items={d.tasks.reminders} empty="No reminders. Start a quick add with “remind me”." render={(t: any) => [t.title, t.due ? fmtDate(t.due) : '']} onOpen={(t: any) => open('tasks', t.id)} />,
    bestsellers: () => !d ? null : d.sales.month?.connected === false ? <NotConnected what="Shopify" /> : !d.sales.month?.products?.length ? <p className="small muted">No sales yet this month.</p> :
      d.sales.month.products.map((p: any, i: number) => <div key={p.title} className="list-item"><span className="muted small" style={{ width: 16 }}>{i + 1}</span><span style={{ flex: 1 }} className="li-title">{p.title}</span><span className="small muted">{p.units} sold</span><b className="num">{money(p.revenue)}</b></div>),
    stock: () => !d?.stock ? null : d.stock.connected === false ? <NotConnected what="Shopify" /> : d.stock.error ? <div className="error">{d.stock.error}</div> :
      <>{d.stock.needsAction ? <p className="small" style={{ marginTop: 0 }}><b>{d.stock.needsAction}</b> product{d.stock.needsAction > 1 ? 's' : ''} need reordering.</p> : <p className="small muted" style={{ marginTop: 0 }}>Everything is above its reorder point.</p>}
        {d.stock.products.slice(0, 5).map((p: any) => <div key={p.id} className="list-item"><span className="li-title" style={{ flex: 1 }}>{p.title}</span><span className="num small">{p.stock} in stock</span>{p.state !== 'ok' && <Status v={p.state} />}</div>)}
        <Link className="small" to="/commerce/inventory">All stock</Link></>,
    content: () => !d ? null : <List items={d.posts} empty="Nothing scheduled. Plan a post in Brand & Marketing." render={(p: any) => [p.title, fmtDate(p.date, true), p.status]} onOpen={(p: any) => open('posts', p.id)} />,
    campaigns: () => !d ? null : <List items={d.campaigns} empty="No campaigns planned." render={(x: any) => [x.name, x.start ? fmtDate(x.start) : 'no date', x.status]} onOpen={(x: any) => nav(`/marketing/campaigns/${x.id}`)} />,
    launches: () => !d ? null : <List items={d.launches} empty="No launches planned yet." render={(x: any) => [x.name, x.target ? fmtDate(x.target) : '', x.status]} onOpen={(x: any) => open('launches', x.id)} />,
    development: () => !d ? null : <List items={d.development} empty="No products in development." render={(x: any) => [x.name, '', x.status]} onOpen={(x: any) => open('products', x.id)} />,
  };

  const shopifyOff = d?.sales?.month?.connected === false;
  // one "connect Shopify" note is enough; the other sales widgets wait until it's connected
  const visible = layout.filter(w => w.on).map(w => WIDGETS.find(x => x.id === w.id)!).filter(w => w && allowedW(w) && !(shopifyOff && ['chart', 'bestsellers', 'stock'].includes(w.id)));
  return <>
    <div className="page-head hero">
      <div><div className="eyebrow">{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
        <h1 className="title-xl">{greeting()}{me.user.name ? `, ${me.user.name.split(' ')[0]}` : ''}</h1>
        {d && <p>{summary(d)}</p>}</div>
      <button className="btn ghost sm" onClick={() => editing ? saveLayout() : setEditing(true)}>{editing ? 'Save dashboard' : 'Customise'}</button>
    </div>

    {quick.length > 0 && !editing && <div className="row desk-only" style={{ marginBottom: 20, gap: 8 }}>
      <span className="small muted" style={{ marginRight: 4 }}>Quick add</span>
      {quick.map(q => <button key={q.label} className="btn ghost sm" onClick={q.go}>{I.plus} {q.label}</button>)}
    </div>}

    {editing ? <div className="card" style={{ maxWidth: 560 }}>
      <h2 style={{ marginBottom: 4 }}>Your dashboard</h2><p className="small muted" style={{ marginTop: 0 }}>Choose what shows and in what order. Keep it to what you actually check.</p>
      {layout.map((w, i) => { const def = WIDGETS.find(x => x.id === w.id); if (!def || !allowedW(def)) return null;
        return <div key={w.id} className="list-item" style={{ alignItems: 'center' }}>
          <label className="check" style={{ flex: 1 }}><input type="checkbox" checked={w.on} onChange={e => setLayout(l => l.map(x => x.id === w.id ? { ...x, on: e.target.checked } : x))} />{def.label}</label>
          <button className="icon-btn" onClick={() => move(i, -1)} aria-label="Move up">{I.up}</button><button className="icon-btn" onClick={() => move(i, 1)} aria-label="Move down">{I.down}</button>
        </div>; })}
      <div className="row" style={{ marginTop: 14 }}><button className="btn" onClick={saveLayout}>Save</button><button className="btn ghost" onClick={() => setLayout(DEFAULT)}>Reset</button><button className="btn link" onClick={() => setEditing(false)}>Cancel</button></div>
    </div> : <div className="grid g3 top">
      {o.error && <div className="error spanall">{o.error}</div>}
      {visible.map(w => <section key={w.id} className={'card' + (w.span === 3 ? ' spanall' : w.span === 2 ? ' span2' : '')} style={w.id === 'sales' ? { background: 'transparent', border: 0, boxShadow: 'none', padding: 0 } : undefined}>
        {w.id !== 'sales' && <div className="card-head"><h2>{w.label}</h2></div>}
        {!d && w.id !== 'meetings' && w.id !== 'alerts' ? <p className="small muted">Loading…</p> : body[w.id]()}
      </section>)}
      {!visible.length && <div className="card spanall"><Empty title="An empty dashboard">Use Customise to choose what shows here.</Empty></div>}
    </div>}
  </>;
}

function Metric({ label, s, k, count, sub }: { label: string; s: any; k: string; count?: boolean; sub?: string }) {
  if (!s || s.error) return <div className="card kpi"><div className="label">{label}</div><div className="value muted">–</div></div>;
  const now = s.current[k], before = s.prior[k];
  const delta = before ? (now - before) / before : null;
  return <div className="card kpi"><div className="label">{label}</div><div className="value">{count ? now : money(now)}</div>
    <div className={'sub ' + (delta == null ? '' : delta >= 0 ? 'up' : 'down')}>{delta == null ? sub || 'No sales in the previous period' : `${delta >= 0 ? '↑' : '↓'} ${Math.abs(delta * 100).toFixed(0)}% vs previous${sub ? ' · ' + sub : ''}`}</div></div>;
}

function List({ items, empty, render, onOpen }: { items: any[]; empty: string; render: (x: any) => any[]; onOpen: (x: any) => void }) {
  if (!items.length) return <p className="small muted" style={{ margin: 0 }}>{empty}</p>;
  return <>{items.map(x => { const [t, when, status] = render(x); return <div key={x.id} className="list-item click" onClick={() => onOpen(x)}>
    <span className="li-title" style={{ flex: 1, minWidth: 0 }}>{t}</span>{when && <span className="small muted">{when}</span>}<Status v={status} />{x.assignee && <Person id={x.assignee} small />}
  </div>; })}</>;
}

function Alerts() {
  const { open, version } = useActions();
  const n = useApi<any>('/notifications', [version]);
  const items = (n.data?.items || []).filter((i: any) => i.kind !== 'due' && i.kind !== 'overdue').slice(0, 6);
  if (!n.data) return <p className="small muted">Loading…</p>;
  if (!items.length) return <p className="small muted" style={{ margin: 0 }}>Nothing needs your attention.</p>;
  return <>{items.map((i: any) => <div key={i.key} className="list-item click" onClick={() => i.collection && open(i.collection, i.record_id)}>
    <span className="swatch" style={{ marginTop: 6, background: i.kind === 'integration' ? 'var(--bad)' : 'var(--gold)' }} /><span style={{ flex: 1 }}>{i.title}</span></div>)}</>;
}

function summary(d: any) {
  const bits: string[] = [];
  const due = d.tasks.today.length, late = d.tasks.overdue.length;
  if (due) bits.push(`${due} task${due > 1 ? 's' : ''} due today`);
  if (late) bits.push(`${late} overdue`);
  if (d.posts.filter((p: any) => p.date.slice(0, 10) === new Date().toISOString().slice(0, 10)).length) bits.push('content going out today');
  return bits.length ? bits.join(', ') + '.' : 'Nothing urgent today.';
}
