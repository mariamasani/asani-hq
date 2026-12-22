import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { dayKey, fmtDate, money, useApi, useSession } from '../lib';
import { MiniMonth, TaskList } from './Planner';
import { Agenda, itemDay, useCalendar, type CalItem } from '../calendar';
import { QuickCapture } from '../capture';
import { useActions } from '../actions';
import { Globe, globeMode, type GlobeMode, type GlobePlace } from '../globe';
import { CountUp, LineChart } from '../ui';
import { HomeWidgets, PriorityInbox, usePhone } from '../home-widgets';

const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };

// the time now, to the second
export const clockText = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(t); }, []);
  return <time className="home-clock num" dateTime={now.toISOString()} aria-label="Current time">{clockText(now)}</time>;
}

const todayKey = () => new Date().toISOString().slice(0, 10);

// Home, laid out like a page: the greeting; the globe beside business performance; today (calendar
// and tasks together); and the business at a glance. Every figure appears once.
export default function Overview() {
  const { me, can } = useSession();
  const { version } = useActions();
  const o = useApi<any>('/overview', [version]);
  const d = o.data;
  const commerce = can('commerce', 'view');
  // on a phone: a small globe beside today's orders, revenue in one row, then your widgets (actionable first)
  const phone = usePhone();
  return <div className={'home' + (phone ? ' home-phone' : '')}>
    <header className="page-head hero home-hero home-head">
      <div className="eyebrow home-date">{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}<Clock /></div>
      <h1 className="title-xl">{greeting()}{me.user.name ? <>, <span className="home-name">{me.user.name.split(' ')[0]}</span></> : ''}</h1>
      {d && <p className="home-summary">{summary(d)}</p>}
    </header>
    {o.error && <div className="error">{o.error}</div>}

    {commerce && <section className="home-band" aria-label="Orders and performance">
      <OrdersHero d={d} compact={phone} />
      <Performance d={d} compact={phone} />
    </section>}

    {phone ? <HomeWidgets d={d} reload={o.reload} /> : <>
    <section className="home-section" aria-labelledby="home-today">
      <div className="hs-head"><h2 id="home-today">Today</h2><Link className="btn link sm" to="/planner/calendar">Open the Planner</Link></div>
      <TodayPanel d={d} reload={o.reload} />
    </section>

    {can('inbox', 'view') && <section className="home-section" aria-labelledby="home-inbox">
      <div className="hs-head"><h2 id="home-inbox">Priority inbox</h2><Link className="btn link sm" to="/inbox">Open the Inbox</Link></div>
      <div className="card hw-card home-inbox" data-widget="inbox"><PriorityInbox /></div>
    </section>}

    <section className="home-section" aria-labelledby="home-glance">
      <div className="hs-head"><h2 id="home-glance">Business at a glance</h2></div>
      <Glance d={d} commerce={commerce} />
    </section>
    </>}
  </div>;
}

function summary(d: any) {
  const due = d.tasks.today.length, late = d.tasks.overdue.length;
  const bits = [due && `${due} task${due > 1 ? 's' : ''} due today`, late && `${late} overdue`].filter(Boolean);
  return bits.length ? bits.join(' · ') : 'Nothing urgent today.';
}

const countryName = (code: string) => { try { return code ? new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(code) || code : 'Unknown'; } catch { return code; } };

// ── the globe: where orders are going, with today's revenue and orders ──
function OrdersHero({ d, compact }: { d: any; compact?: boolean }) {
  const [tick, setTick] = useState(0);
  const [mode, setMode] = useState<GlobeMode>(() => globeMode());
  useEffect(() => { const t = setInterval(() => { setTick(n => n + 1); setMode(globeMode()); }, 60_000); return () => clearInterval(t); }, []);
  const g = useApi<any>('/home/globe', [tick]);
  const [tip, setTip] = useState<{ p: GlobePlace; x: number; y: number } | null>(null);
  const today = d?.sales?.today;
  const off = today?.connected === false;
  const places: GlobePlace[] = off ? [] : g.data?.places || [];
  const ordersToday = places.reduce((a, p) => a + p.ordersToday, 0), countriesToday = places.filter(p => p.ordersToday).length;
  const label = off ? 'Globe. Shopify isn’t connected.' : `Globe showing orders from ${places.length} ${places.length === 1 ? 'country' : 'countries'} this week, ${ordersToday} placed today.`;
  return <section className={'hero-globe ' + mode + (compact ? ' compact' : '')} data-widget="orders" data-mode={mode}>
    <div className="hg-globe"><Globe fit={compact} places={places} label={label} mode={mode} onHover={(p, x, y) => setTip(p ? { p, x, y } : null)} />
    {tip && <div className={'hg-tip' + (tip.y < 90 ? ' below' : '')} style={{ left: tip.x, top: tip.y }} role="tooltip">
      <b>{countryName(tip.p.country)}</b>
      <span>{tip.p.ordersToday ? `${tip.p.ordersToday} order${tip.p.ordersToday === 1 ? '' : 's'} today · ${money(tip.p.revenueToday, 2)}` : 'No orders today'}</span>
      <span className="soft">{tip.p.ordersWeek} this week · {money(tip.p.revenueWeek, 2)}</span></div>}</div>
    <div className="hg-info">
    <div className="hg-top"><span className="hg-eyebrow">Today’s orders</span>
      {!off && g.data?.available && <span className="hg-live">{ordersToday ? `${countriesToday} ${countriesToday === 1 ? 'country' : 'countries'}` : 'No orders yet today'}</span>}</div>
    {places.length > 0 && <ul className="sr-only" aria-label="Orders by country">{places.map(p => <li key={p.country + p.lat}>{countryName(p.country)}: {p.ordersToday} today ({money(p.revenueToday, 2)}), {p.ordersWeek} this week ({money(p.revenueWeek, 2)})</li>)}</ul>}
    <div className="hg-figs">
      {off ? <p className="small hg-note">Connect Shopify to see today’s orders here.</p> : !today ? <p className="small hg-note">Loading…</p> : today.error ? <p className="small hg-note">{today.error}</p> : <>
        <div className="hg-fig"><span className="hg-label">Revenue today</span><span className="hg-value"><CountUp value={today.current.totalSales} format={n => money(n)} /></span></div>
        <div className="hg-fig"><span className="hg-label">Orders today</span><span className="hg-value"><CountUp value={today.current.orders} /></span></div>
      </>}
    </div>
    {g.data && !g.data.available && g.data.note && <p className="tiny hg-foot">{g.data.note}</p>}
    </div>
  </section>;
}

// ── business performance: yesterday, this week and this month, each against the period before ──
function Change({ s, vs }: { s: any; vs: string }) {
  const now = s?.current?.totalSales, before = s?.prior?.totalSales;
  if (!s || s.error || now == null) return null;
  if (!before) return <span className="chg none">No sales {vs.replace(/^vs /, '')}</span>;
  const delta = (now - before) / before;
  return <span className={'chg ' + (delta >= 0 ? 'up' : 'down')}>{delta >= 0 ? '↑' : '↓'} {Math.abs(delta * 100).toFixed(0)}% <span className="chg-vs">{vs}</span></span>;
}
function Performance({ d, compact }: { d: any; compact?: boolean }) {
  const s = d?.sales;
  const m = s?.month;
  const figs = [
    { key: 'yesterday', label: 'Yesterday', s: s?.yesterday, vs: 'vs the day before' },
    { key: 'week', label: 'This week', s: s?.week, vs: 'vs last week' },
    { key: 'month', label: 'This month', s: m, vs: 'vs the same days last month' },
  ];
  return <section className={'card home-perf' + (compact ? ' compact' : '')} data-widget="performance">
    <div className="hp-head"><h2>Business performance</h2><Link className="btn link sm" to="/commerce/sales">Sales</Link></div>
    {!s ? <p className="small muted">Loading…</p> : m?.connected === false ? <p className="small muted">Revenue shows here once Shopify is connected.</p> : <>
      <div className="hp-figs">{figs.map(f => <div key={f.key} className="hp-fig" data-metric={f.key}>
        <span className="hp-label">{f.label}</span>
        <span className="hp-value num">{f.s?.error ? '–' : f.s ? money(f.s.current.totalSales) : '–'}</span>
        <span className="hp-sub">{f.s && !f.s.error ? <>{f.s.current.orders} order{f.s.current.orders === 1 ? '' : 's'}{compact ? ' ' : ' · '}<Change s={f.s} vs={f.vs} /></> : f.s?.error || ''}</span>
      </div>)}</div>
      {/* the chart lives on Sales on a phone */}
      {!compact && m && !m.error && m.series?.length > 1 && <div className="hp-chart"><LineChart labels={m.labels} series={m.series} previous={m.previous} fmt={n => money(n)} height={130} label="Revenue this month against last month" />
        <div className="hp-legend tiny"><span><i className="now" />This month</span><span><i className="prev" />Last month</span></div></div>}
    </>}
  </section>;
}

// ── today: the mini calendar, the chosen day's schedule and today's tasks, as on the Planner ──
function TodayPanel({ d, reload }: { d: any; reload: () => void }) {
  const { openItem, version } = useActions();
  const nav = useNavigate();
  const [day, setDay] = useState(() => new Date());
  const cal = useCalendar('day', day);
  useEffect(() => { cal.reload(); }, [version]);
  const key = dayKey(day), isToday = key === dayKey(new Date());
  const items = (cal.data?.items || []).filter((i: CalItem) => itemDay(i.start) === key && i.collection !== 'tasks');
  const marks = useMemo(() => new Set((cal.data?.items || []).map((i: CalItem) => itemDay(i.start))), [cal.data]);
  const tasks = d ? [...d.tasks.overdue, ...d.tasks.today] : [];
  return <div className="card home-today" data-widget="today">
    <div className="ht-cal"><MiniMonth anchor={day} onPick={setDay} marks={marks} /></div>
    <div className="ht-day" data-widget="calendar">
      <div className="ht-sub"><h3>{isToday ? 'Schedule' : day.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
        <button className="btn link sm" onClick={() => nav(`/planner/calendar?date=${key}`)}>Open day</button></div>
      {cal.data?.google && !cal.data.google.connected && cal.data.google.available && <a className="btn ghost sm" style={{ marginBottom: 8 }} href="/api/auth/google?consent=1">Connect Google Calendar</a>}
      {!cal.data ? <p className="small muted">Loading…</p> : <Agenda items={items} onItem={openItem} empty={isToday ? 'Nothing in the calendar today.' : 'Nothing in the calendar.'} />}
    </div>
    <div className="ht-tasks" data-widget="tasks">
      <div className="ht-sub"><h3>Today’s tasks</h3><Link className="btn link sm" to="/planner/tasks">All tasks</Link></div>
      <QuickCapture onDone={reload} />
      {!d ? <p className="small muted">Loading…</p> : <TaskList rows={tasks} projects={[]} onChanged={reload} showProject={false} empty={<p className="small muted" style={{ margin: '10px 0 0' }}>Nothing due today.</p>} />}
    </div>
  </div>;
}

// ── the business at a glance: launches and campaigns, deadlines, stock ──
type Row = { key: string; title: string; when: string; tag?: string; late?: boolean; go: () => void };
function Rows({ rows, empty }: { rows: Row[]; empty: string }) {
  if (!rows.length) return <p className="small muted" style={{ margin: 0 }}>{empty}</p>;
  return <ul className="home-list">{rows.map(r => <li key={r.key}><button onClick={r.go}>
    <span className="hl-title">{r.title}</span>{r.tag && <span className="hl-tag">{r.tag}</span>}<span className={'hl-when' + (r.late ? ' late' : '')}>{r.when}</span></button></li>)}</ul>;
}
function Glance({ d, commerce }: { d: any; commerce: boolean }) {
  const { open } = useActions();
  const nav = useNavigate();
  const t = todayKey();
  const upcoming: Row[] = !d ? [] : [
    ...d.campaigns.map((x: any) => ({ key: 'c' + x.id, title: x.name, date: x.start || '9999', tag: 'Campaign', go: () => nav(`/marketing/campaigns/${x.id}`) })),
    ...(d.productLaunches || []).map((x: any) => ({ key: 'p' + x.id, title: x.name, date: x.date, tag: 'Launch', go: () => nav(`/products/products/${x.id}`) })),
    ...d.launches.filter((x: any) => x.target).map((x: any) => ({ key: 'l' + x.id, title: x.name, date: x.target, tag: 'Launch', go: () => open('launches', x.id) })),
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5).map(x => ({ ...x, when: x.date === '9999' ? 'No date' : x.date <= t ? 'Running' : fmtDate(x.date) }));
  const deadlines: Row[] = !d ? [] : [
    ...d.tasks.upcoming.map((x: any) => ({ key: 't' + x.id, title: x.title, date: x.due.slice(0, 10), go: () => open('tasks', x.id) })),
    ...(d.projectDates || []).map((x: any, i: number) => ({ key: 'p' + i + x.id, title: x.title, date: x.date, go: () => nav('/planner/projects') })),
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 5).map(x => ({ ...x, when: fmtDate(x.date) }));
  const s = d?.stock;
  const low = (s?.products || []).filter((p: any) => p.state !== 'ok').slice(0, 5);
  return <div className={'card home-glance' + (commerce ? '' : ' two')}>
    <div className="hgl-col" data-widget="upcoming"><h3>Launches and campaigns</h3>{!d ? <p className="small muted">Loading…</p> : <Rows rows={upcoming} empty="Nothing coming up." />}</div>
    <div className="hgl-col" data-widget="deadlines"><h3>Upcoming deadlines</h3>{!d ? <p className="small muted">Loading…</p> : <Rows rows={deadlines} empty="Nothing due in the next two weeks." />}</div>
    {commerce && <div className="hgl-col" data-widget="stock"><h3>Stock alerts <Link className="btn link sm" to="/commerce/inventory">Inventory</Link></h3>
      {!s ? <p className="small muted">{d ? 'Needs Shopify.' : 'Loading…'}</p> : s.connected === false ? <p className="small muted" style={{ margin: 0 }}>Needs Shopify.</p> : s.error ? <div className="error">{s.error}</div>
        : !low.length ? <p className="small muted" style={{ margin: 0 }}>Every product is above its reorder point.</p>
        : <ul className="home-list">{low.map((p: any) => <li key={p.id}><Link to="/commerce/inventory">
          <span className="hl-title">{p.title}</span><span className={'hl-tag' + (p.state === 'out' ? ' bad' : '')}>{p.state === 'out' ? 'Out of stock' : 'Reorder'}</span><span className="hl-when num">{p.stock} left</span></Link></li>)}</ul>}</div>}
  </div>;
}
