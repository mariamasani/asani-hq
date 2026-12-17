import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, fmtDate, money, useApi, useSession } from '../lib';
import { Agenda, itemDay, useCalendar, type CalItem } from '../calendar';
import { QuickCapture } from '../capture';
import { useActions } from '../actions';
import { quoteOfTheDay } from '../../shared/quotes';
import { Globe, globeMode, type GlobeMode, type GlobePlace } from '../globe';
import { CountUp, LineChart } from '../ui';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

// the time now, to the second
export const clockText = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return <time className="home-clock num" dateTime={now.toISOString()} aria-label="Current time">{clockText(now)}</time>;
}

const todayKey = () => new Date().toISOString().slice(0, 10);

// Home: a small globe of today's orders, today's calendar and tasks, and a few compact cards
export default function Overview() {
  const { me, can } = useSession();
  const { version } = useActions();
  const o = useApi<any>('/overview', [version]);
  const d = o.data;
  const commerce = can('commerce', 'view');
  return <div className="home">
    <div className="page-head hero home-hero">
      <div>
        <div className="eyebrow home-date">{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}<Clock /></div>
        <h1 className="title-xl">{greeting()}{me.user.name ? <>, <span className="home-name">{me.user.name.split(' ')[0]}</span></> : ''}</h1>
        {d && <p className="home-summary">{summary(d)}</p>}
      </div>
      <QuoteCard />
    </div>
    {o.error && <div className="error">{o.error}</div>}
    <div className={'home-main' + (commerce ? '' : ' no-globe')}>
      {commerce && <OrdersHero d={d} />}
      <TodayCalendar />
      <TodayTasks d={d} reload={o.reload} />
    </div>
    <div className="home-row">
      {commerce && <MonthCard d={d} />}
      <Deadlines d={d} />
      <Upcoming d={d} />
      {commerce && <StockAlerts d={d} />}
    </div>
  </div>;
}

function summary(d: any) {
  const due = d.tasks.today.length, late = d.tasks.overdue.length;
  const bits = [due && `${due} task${due > 1 ? 's' : ''} due today`, late && `${late} overdue`].filter(Boolean);
  return bits.length ? bits.join(' · ') : 'Nothing urgent today.';
}

const countryName = (code: string) => { try { return code ? new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(code) || code : 'Unknown'; } catch { return code; } };

// ── the globe: where today's orders are going, with today's figures beneath ──
function OrdersHero({ d }: { d: any }) {
  const [tick, setTick] = useState(0);
  const [mode, setMode] = useState<GlobeMode>(() => globeMode());
  useEffect(() => { const t = setInterval(() => { setTick(n => n + 1); setMode(globeMode()); }, 60_000); return () => clearInterval(t); }, []);
  const g = useApi<any>('/home/globe', [tick]);
  const [tip, setTip] = useState<{ p: GlobePlace; x: number; y: number } | null>(null);
  const today = d?.sales?.today, month = d?.sales?.month;
  const off = today?.connected === false;
  const places: GlobePlace[] = off ? [] : g.data?.places || [];
  const ordersToday = places.reduce((a, p) => a + p.ordersToday, 0), countriesToday = places.filter(p => p.ordersToday).length;
  const label = off ? 'Globe. Shopify isn’t connected.' : `Globe showing orders from ${places.length} ${places.length === 1 ? 'country' : 'countries'} this week, ${ordersToday} placed today.`;
  return <section className={'card hero-globe ' + mode} data-widget="orders" data-mode={mode}>
    <Globe places={places} label={label} mode={mode} onHover={(p, x, y) => setTip(p ? { p, x, y } : null)} />
    <div className="hg-top"><span className="hg-eyebrow">Orders</span>
      {!off && g.data?.available && <span className="hg-live">{ordersToday ? `${ordersToday} today · ${countriesToday} ${countriesToday === 1 ? 'country' : 'countries'}` : 'No orders yet today'}</span>}</div>
    {tip && <div className={'hg-tip' + (tip.y < 90 ? ' below' : '')} style={{ left: tip.x, top: tip.y }} role="tooltip">
      <b>{countryName(tip.p.country)}</b>
      <span>{tip.p.ordersToday ? `${tip.p.ordersToday} order${tip.p.ordersToday === 1 ? '' : 's'} today · ${money(tip.p.revenueToday, 2)}` : 'No orders today'}</span>
      <span className="soft">{tip.p.ordersWeek} this week · {money(tip.p.revenueWeek, 2)}</span></div>}
    {places.length > 0 && <ul className="sr-only" aria-label="Orders by country">{places.map(p => <li key={p.country + p.lat}>{countryName(p.country)}: {p.ordersToday} today ({money(p.revenueToday, 2)}), {p.ordersWeek} this week ({money(p.revenueWeek, 2)})</li>)}</ul>}
    <div className="hg-figs">
      {off ? <p className="small hg-note">Connect Shopify to see today’s orders here.</p> : !today ? <p className="small hg-note">Loading…</p> : today.error ? <p className="small hg-note">{today.error}</p> : <>
        <div className="hg-fig"><span className="hg-label">Revenue today</span><span className="hg-value"><CountUp value={today.current.totalSales} format={n => money(n)} /></span></div>
        <div className="hg-fig"><span className="hg-label">Orders today</span><span className="hg-value"><CountUp value={today.current.orders} /></span></div>
        {month && !month.error && <div className="hg-fig"><span className="hg-label">This month</span><span className="hg-value"><CountUp value={month.current.totalSales} format={n => money(n)} /></span></div>}
      </>}
    </div>
    {g.data && !g.data.available && g.data.note && <p className="tiny hg-foot">{g.data.note}</p>}
  </section>;
}

function QuoteCard() {
  const q = quoteOfTheDay();
  return <figure className="home-quote" data-widget="quote">
    <blockquote>“{q.text}”</blockquote><cite>{q.by}</cite>
  </figure>;
}

function TodayCalendar() {
  const { openItem, version } = useActions();
  const cal = useCalendar('day', new Date());
  useEffect(() => { cal.reload(); }, [version]);
  const t = todayKey();
  const items = (cal.data?.items || []).filter((i: CalItem) => itemDay(i.start) === t && i.collection !== 'tasks');
  return <section className="card home-card" data-widget="calendar">
    <div className="card-head"><h2>Today</h2><Link className="btn link sm" to="/planner/calendar">Calendar</Link></div>
    {cal.data?.google && !cal.data.google.connected && cal.data.google.available && <a className="btn ghost sm" style={{ marginBottom: 8 }} href="/api/auth/google?consent=1">Connect Google Calendar</a>}
    {!cal.data ? <p className="small muted">Loading…</p> : <Agenda items={items} onItem={openItem} empty="Nothing in the calendar today." />}
  </section>;
}

function TodayTasks({ d, reload }: { d: any; reload: () => void }) {
  const { open } = useActions();
  const t = todayKey();
  const done = async (x: any) => { await api(`/records/tasks/${x.id}`, { method: 'PATCH', body: { status: 'completed' } }); reload(); };
  const list = d ? [...d.tasks.overdue, ...d.tasks.today] : [];
  return <section className="card home-card" data-widget="tasks">
    <div className="card-head"><h2>Today’s tasks</h2><Link className="btn link sm" to="/planner/tasks">Tasks</Link></div>
    <QuickCapture onDone={reload} />
    {!d ? <p className="small muted">Loading…</p> : !list.length ? <p className="small muted" style={{ margin: '8px 0 0' }}>Nothing due today.</p>
      : <ul className="home-list home-tasks">{list.map((x: any) => <li key={x.id}>
        <input type="checkbox" className="tick" onChange={() => done(x)} aria-label={`Mark ${x.title} done`} />
        <button onClick={() => open('tasks', x.id)}><span className="hl-title">{x.title}</span>
          <span className={'hl-when' + (x.due.slice(0, 10) < t ? ' late' : '')}>{x.due.slice(0, 10) < t ? `Overdue · ${fmtDate(x.due)}` : x.due.length > 10 ? new Date(x.due).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : 'Today'}</span></button></li>)}</ul>}
  </section>;
}

function MonthCard({ d }: { d: any }) {
  const m = d?.sales?.month;
  const now = m?.current?.totalSales, before = m?.prior?.totalSales;
  const delta = before ? (now - before) / before : null;
  return <section className="card home-card" data-widget="month">
    <div className="card-head"><h2>Revenue this month</h2><Link className="btn link sm" to="/commerce/sales">Sales</Link></div>
    {!m ? <p className="small muted">Loading…</p> : m.connected === false ? <p className="small muted" style={{ margin: 0 }}>Needs Shopify.</p> : m.error ? <div className="error">{m.error}</div> : <>
      <div className="hm-figure"><span className="hm-value num">{money(now)}</span>
        <span className={'chg ' + (delta == null ? 'none' : delta >= 0 ? 'up' : 'down')}>{delta == null ? 'No sales in the same days last month' : `${delta >= 0 ? '↑' : '↓'} ${Math.abs(delta * 100).toFixed(0)}% vs the same days last month (${money(before)})`}</span></div>
      {m.series?.length > 1 && <LineChart labels={m.labels} series={m.series} previous={m.previous} fmt={n => money(n)} height={80} label="Revenue this month against last month" />}
    </>}
  </section>;
}

type Row = { key: string; title: string; when: string; tag?: string; late?: boolean; go: () => void };
function Rows({ rows, empty }: { rows: Row[]; empty: string }) {
  if (!rows.length) return <p className="small muted" style={{ margin: 0 }}>{empty}</p>;
  return <ul className="home-list">{rows.map(r => <li key={r.key}><button onClick={r.go}>
    <span className="hl-title">{r.title}</span>{r.tag && <span className="hl-tag">{r.tag}</span>}<span className={'hl-when' + (r.late ? ' late' : '')}>{r.when}</span></button></li>)}</ul>;
}

function Deadlines({ d }: { d: any }) {
  const { open } = useActions();
  const nav = useNavigate();
  const t = todayKey();
  const rows: Row[] = !d ? [] : [
    ...d.tasks.upcoming.map((x: any) => ({ key: 't' + x.id, title: x.title, date: x.due.slice(0, 10), go: () => open('tasks', x.id) })),
    ...(d.projectDates || []).map((x: any, i: number) => ({ key: 'p' + i + x.id, title: x.title, date: x.date, go: () => nav('/planner/projects') })),
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5).map(x => ({ ...x, late: x.date < t, when: x.date < t ? `Overdue · ${fmtDate(x.date)}` : x.date === t ? 'Today' : fmtDate(x.date) }));
  return <section className="card home-card" data-widget="deadlines">
    <div className="card-head"><h2>Upcoming deadlines</h2><Link className="btn link sm" to="/planner/tasks">Tasks</Link></div>
    {!d ? <p className="small muted">Loading…</p> : <Rows rows={rows} empty="Nothing due in the next two weeks." />}
  </section>;
}

function Upcoming({ d }: { d: any }) {
  const { open } = useActions();
  const nav = useNavigate();
  const rows: Row[] = !d ? [] : [
    ...d.campaigns.map((x: any) => ({ key: 'c' + x.id, title: x.name, date: x.start || '9999', tag: 'Campaign', go: () => nav(`/marketing/campaigns/${x.id}`) })),
    ...(d.productLaunches || []).map((x: any) => ({ key: 'p' + x.id, title: x.name, date: x.date, tag: 'Launch', go: () => nav(`/products/products/${x.id}`) })),
    ...d.launches.filter((x: any) => x.target).map((x: any) => ({ key: 'l' + x.id, title: x.name, date: x.target, tag: 'Launch', go: () => open('launches', x.id) })),
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6).map(x => ({ ...x, when: x.date === '9999' ? 'No date' : x.date <= todayKey() ? 'Running' : fmtDate(x.date) }));
  return <section className="card home-card" data-widget="upcoming">
    <div className="card-head"><h2>Launches and campaigns</h2></div>
    {!d ? <p className="small muted">Loading…</p> : <Rows rows={rows} empty="No launches or campaigns coming up." />}
  </section>;
}

function StockAlerts({ d }: { d: any }) {
  const s = d?.stock;
  const low = (s?.products || []).filter((p: any) => p.state !== 'ok').slice(0, 5);
  return <section className="card home-card" data-widget="stock">
    <div className="card-head"><h2>Stock alerts</h2><Link className="btn link sm" to="/commerce/inventory">Inventory</Link></div>
    {!s ? <p className="small muted">{d ? 'Needs Shopify.' : 'Loading…'}</p> : s.connected === false ? <p className="small muted" style={{ margin: 0 }}>Needs Shopify.</p> : s.error ? <div className="error">{s.error}</div>
      : !low.length ? <p className="small muted" style={{ margin: 0 }}>Every product is above its reorder point.</p>
      : <ul className="home-list">{low.map((p: any) => <li key={p.id}><Link to="/commerce/inventory">
        <span className="hl-title">{p.title}</span><span className={'hl-tag' + (p.state === 'out' ? ' bad' : '')}>{p.state === 'out' ? 'Out of stock' : 'Reorder'}</span><span className="hl-when num">{p.stock} left</span></Link></li>)}</ul>}
  </section>;
}
