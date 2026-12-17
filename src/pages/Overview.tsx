import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { fmtDate, money, useApi, useSession } from '../lib';
import { useActions } from '../actions';
import { quoteOfTheDay } from '../../shared/quotes';
import { Globe, type GlobePoint } from '../globe';
import { CountUp, LineChart, NotConnected } from '../ui';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

// the time now, to the second
export const clockText = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return <time className="home-clock num" dateTime={now.toISOString()} aria-label="Current time">{clockText(now)}</time>;
}

const todayKey = () => new Date().toISOString().slice(0, 10);

// Home: the globe of today's orders is the one visual; a few quiet cards around it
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
    </div>
    {o.error && <div className="error">{o.error}</div>}
    <div className="home-main">
      {commerce ? <OrdersHero d={d} /> : <QuoteCard big />}
      <div className="home-side">
        {commerce && <QuoteCard />}
        {commerce && <MonthCard d={d} />}
        <Deadlines d={d} />
      </div>
    </div>
    <div className="home-row">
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

// ── the hero: today's orders on the globe, with today's figures beside it ──
function OrdersHero({ d }: { d: any }) {
  const [tick, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick(n => n + 1), 60_000); return () => clearInterval(t); }, []);
  const g = useApi<any>('/home/globe', [tick]);
  const today = d?.sales?.today, month = d?.sales?.month;
  const points: GlobePoint[] = g.data?.points || [];
  const todays = points.filter(p => p.today);
  const off = today?.connected === false;
  const places = useMemo(() => new Set(todays.map(p => `${Math.round(p.lat)},${Math.round(p.lng)}`)).size, [g.data]);
  const label = off ? 'Globe. Shopify isn’t connected.' : `Globe showing ${todays.length} order${todays.length === 1 ? '' : 's'} placed today and ${points.length - todays.length} earlier this week.`;
  return <section className="card hero-globe" data-widget="orders">
    <Globe points={off ? [] : points} label={label} />
    <div className="hg-top"><span className="hg-eyebrow">Orders around the world</span>
      {!off && g.data?.available && <span className="hg-live"><i />{todays.length ? `${todays.length} today${places > 1 ? ` · ${places} places` : ''}` : 'Waiting for today’s first order'}</span>}</div>
    <div className="hg-figs">
      {off ? <NotConnected what="Shopify">Today’s revenue and orders, and where they’re going, show here once Shopify is connected.</NotConnected> : !today ? <p className="small muted">Loading…</p> : today.error ? <div className="error">{today.error}</div> : <>
        <div className="hg-fig hg-main"><span className="hg-label">Revenue today</span><span className="hg-value"><CountUp value={today.current.totalSales} format={n => money(n)} /></span></div>
        <div className="hg-pair">
          <div className="hg-fig"><span className="hg-label">Orders today</span><span className="hg-value sm"><CountUp value={today.current.orders} /></span></div>
          {month && !month.error && <div className="hg-fig"><span className="hg-label">This month</span><span className="hg-value sm"><CountUp value={month.current.totalSales} format={n => money(n)} /></span></div>}
        </div>
      </>}
      {g.data && !g.data.available && g.data.note && <p className="tiny hg-note">{g.data.note}</p>}
      {g.data?.available && g.data.unplaced > 0 && <p className="tiny hg-note">{g.data.unplaced} order{g.data.unplaced > 1 ? 's' : ''} this week had no address to place.</p>}
    </div>
  </section>;
}

function QuoteCard({ big }: { big?: boolean }) {
  const q = quoteOfTheDay();
  return <section className={'card home-quote' + (big ? ' big' : '')} data-widget="quote">
    <span className="hq-eyebrow">Today’s quote</span>
    <blockquote>“{q.text}”</blockquote><cite>{q.by}</cite>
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
      {m.series?.length > 1 && <LineChart labels={m.labels} series={m.series} previous={m.previous} fmt={n => money(n)} height={110} label="Revenue this month against last month" />}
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
    ...[...d.tasks.overdue, ...d.tasks.today, ...d.tasks.upcoming].map((x: any) => ({ key: 't' + x.id, title: x.title, date: x.due.slice(0, 10), go: () => open('tasks', x.id) })),
    ...(d.projectDates || []).map((x: any, i: number) => ({ key: 'p' + i + x.id, title: x.title, date: x.date, go: () => nav('/planner/projects') })),
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6).map(x => ({ ...x, late: x.date < t, when: x.date < t ? `Overdue · ${fmtDate(x.date)}` : x.date === t ? 'Today' : fmtDate(x.date) }));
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
