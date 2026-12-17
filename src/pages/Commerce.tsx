// Commerce: Sales (with a live order feed), Product Performance and Inventory. Shopify is the source of truth:
// every figure and every order shown here is Shopify's own, and managing orders and products happens there.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSub } from '../nav';
import { ago, api, fmtDate, int, money, useApi, useStored } from '../lib';
import { CountUp, I, NotConnected, PageHead, Seg } from '../ui';
import { MultiLine, Sparkline } from '../charts';
import { Donut, RevenueChart, type Slice } from '../revenue';
import { change } from '../studio';
import { CHANNEL_COLOUR, CHART_VIEWS, SALES_RANGES, VIEW_LABEL, VIEW_RANGE, breakdown, moneyShort, previousLabel, cover, mergeLive, pickView, rangeIsLive, statusWord, stockRows, type LiveOrder, type SalesRange } from '../commerce';

const BLUE = '#1E8AB0', ROSE = '#C2507A', VIOLET = '#7A5CC8';
const COMPARE = [BLUE, ROSE, VIOLET];

export default function Commerce() {
  const sub = useSub('commerce');
  if (!sub) return null; // the bare section address is sent to its first page
  const tab = sub.key;
  return <>
    <PageHead title={sub.label} />
    <div className="commerce page-fade" key={tab}>
      {tab === 'sales' && <Sales />}
      {tab === 'products' && <ProductPerf />}
      {tab === 'inventory' && <Inventory />}
    </div>
  </>;
}

// ── shared pieces
// long: whether the three-year range is on offer (Product Performance breaks sales down by product, so it stops at 12 months)
function useSales(long = true) {
  const [stored, setRange] = useStored<SalesRange>('asani.commerce.range', 'this_month');
  const ranges = SALES_RANGES.filter(r => long || r.key !== 'last_3_years');
  const range = ranges.some(r => r.key === stored) ? stored : 'last_12_months';
  const [from, setFrom] = useState(''), [to, setTo] = useState('');
  const ready = range !== 'custom' || (!!from && !!to && from <= to);
  const s = useApi<any>(ready ? `/commerce/sales?range=${range}${range === 'custom' ? `&from=${from}&to=${to}` : ''}` : null, [range, from, to]);
  const picker = <div className="com-range">
    <select className="select input" value={range} onChange={e => setRange(e.target.value as SalesRange)} aria-label="Date range">{ranges.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
    {range === 'custom' && <><input className="input" type="date" aria-label="From" value={from} onChange={e => setFrom(e.target.value)} /><span className="muted small">to</span>
      <input className="input" type="date" aria-label="To" value={to} onChange={e => setTo(e.target.value)} /></>}
  </div>;
  return { s, range, setRange, from, to, picker, ready };
}

const ok = (s: any) => s.data && s.data.connected !== false && !s.data.error;
function Gate({ s, children, what = 'sales' }: { s: any; children: ReactNode; what?: string }) {
  if (s.error) return <div className="error">{s.error}</div>;
  if (!s.data) return <div className="com-loading" aria-busy="true"><span /><span /><span /><span /><p className="small muted">Loading {what} from Shopify…</p></div>;
  if (s.data.connected === false) return <NotConnected what="Shopify" />;
  if (s.data.error) return <div className="error">{s.data.error}</div>;
  return <>{children}</>;
}
function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return <div className="com-empty"><span className="com-empty-ic" aria-hidden="true">{icon}</span><b>{title}</b>{children && <span className="small muted">{children}</span>}</div>;
}
const BAG = <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 7h12l-1 13H7z" /><path d="M9 7a3 3 0 0 1 6 0" /></svg>;
const CHART = <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19h16" /><path d="m5 15 4-4 3 3 6-6" /></svg>;
const BOX = <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m3 7 9-4 9 4-9 4z" /><path d="M3 7v10l9 4 9-4V7" /><path d="M12 11v10" /></svg>;

function Thumb({ src, name, size = 40 }: { src?: string | null; name: string; size?: number }) {
  const [bad, setBad] = useState(false);
  return <span className="com-thumb" style={{ width: size, height: size }}>
    {src && !bad ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} /> : <span aria-hidden="true">{(name || '?').trim()[0]?.toUpperCase()}</span>}</span>;
}
function Change({ now, before, label = 'vs previous' }: { now: number | null | undefined; before: number | null | undefined; label?: string }) {
  const c = change(now, before);
  if (c == null) return <span className="chg none">No earlier sales to compare</span>;
  return <span className={'chg ' + (Math.abs(c) < 0.005 ? 'flat' : c > 0 ? 'up' : 'down')}>{Math.abs(c) < 0.005 ? '→' : c > 0 ? '↑' : '↓'} {Math.abs(c * 100).toFixed(0)}%<span className="chg-vs"> {label}</span></span>;
}

// ── live orders: asks Shopify every 30 seconds while the page is open and showing
function useLive(onNew: (ids: string[], orders: LiveOrder[]) => void) {
  const [state, setState] = useState<{ orders: LiveOrder[] | null; connected: boolean; error: string | null; checkedAt: string | null; ordersLink: string | null }>({ orders: null, connected: true, error: null, checkedAt: null, ordersLink: null });
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [pulse, setPulse] = useState(0);
  const cb = useRef(onNew); cb.current = onNew;
  const seen = useRef<LiveOrder[]>([]);
  useEffect(() => {
    let alive = true, first = true;
    const check = async () => {
      try {
        const r = await api<any>('/commerce/live');
        if (!alive) return;
        if (r.connected === false) { setState(s => ({ ...s, connected: false, orders: [] })); return; }
        // merged here, not inside a state updater: the first answer is what was already there, never news
        const { list, fresh: f } = mergeLive(seen.current, r.orders || []);
        seen.current = list;
        if (!first && f.length) { setFresh(new Set(f)); setPulse(p => p + 1); cb.current(f, list); }
        first = false;
        setState({ orders: list, connected: true, error: null, checkedAt: r.checkedAt || new Date().toISOString(), ordersLink: r.ordersLink || null });
      } catch (e: any) { if (alive) setState(s => ({ ...s, error: e.message, orders: s.orders || [] })); }
    };
    check();
    const t = setInterval(() => { if (document.visibilityState === 'visible') check(); }, 30000);
    // coming back to the tab checks straight away
    const back = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', back);
    return () => { alive = false; clearInterval(t); document.removeEventListener('visibilitychange', back); };
  }, []);
  return { ...state, fresh, pulse };
}

// ═════════════════════════════ Sales ═════════════════════════════
// One big revenue picture on petal pink, the live feed under it, then where the revenue came from. The rest stays white.
function Sales() {
  const { s, range, setRange, from, to, picker, ready } = useSales();
  const [view, setView] = useStored<string>('asani.commerce.view', 'day');
  const [bump, setBump] = useState(0);
  const [gain, setGain] = useState<number | null>(null);
  const [flash, setFlash] = useState(false);
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(false), 1800); return () => clearTimeout(t); }, [flash]);
  useEffect(() => { if (gain == null) return; const t = setTimeout(() => setGain(null), 4200); return () => clearTimeout(t); }, [gain]);
  const [chVersion, setChVersion] = useState(0);
  const live = useLive((ids, orders) => {
    // a new order: Shopify's figures for this period are fetched again, and the totals roll up to them
    if (rangeIsLive(range, to)) {
      s.reload('&refresh=1'); setBump(b => b + 1); setFlash(true); setChVersion(v => v + 1);
      setGain(orders.filter(o => ids.includes(o.id)).reduce((a, o) => a + o.total, 0));
    }
  });
  const d = s.data, c = d?.current, p = d?.prior;
  const v = pickView(d?.views, view, d?.bucket || 'day');
  const chart = d?.views?.[v];
  const hasSales = !!c && c.orders > 0;
  const choose = (k: string) => {
    setView(k);
    if (d?.views && !d.views[k]) setRange(VIEW_RANGE[k]);   // a view this period can't show picks a period that suits it
  };
  const views = [...(d?.views?.hour ? ['hour'] : []), ...CHART_VIEWS];
  return <div className="stack" style={{ gap: 18 }}>
    <section className={'rev-hero' + (flash ? ' bumped' : '')} aria-label="Revenue">
      <div className="rev-left">
        <span className="rev-eyebrow">Total revenue <span className="rev-sep">·</span> <span className="rev-range-name">{SALES_RANGES.find(r => r.key === range)?.label}</span></span>
        <div className="rev-figure" data-metric="total">{c && ok(s) ? <CountUp value={c.totalSales} format={n => money(n, 2)} ms={1100} /> : <span className="rev-placeholder" />}
          {gain != null && gain > 0 && <span className="rev-gain" key={bump}>+{money(gain, 2)}</span>}</div>
        {c && ok(s) && <div className="rev-compare">{p.totalSales ? <><Change now={c.totalSales} before={p.totalSales} label="" />
          <span className="tiny soft">vs {previousLabel(range)} · <b className="num">{money(p.totalSales, 2)}</b></span></>
          : <span className="tiny soft">No sales in {previousLabel(range)} to compare with</span>}</div>}
        {c && ok(s) && <div className="rev-stats">
          <RevStat k="net" label="Net revenue" value={c.netSales} fmt={n => money(n, 2)} before={p.netSales} flash={flash} />
          <RevStat k="orders" label="Orders" value={c.orders} fmt={int} before={p.orders} sub={`${int(c.units)} units`} flash={flash} />
          <RevStat k="aov" label="Average order" value={c.aov} fmt={n => money(n, 2)} before={p.orders ? p.aov : null} />
        </div>}
      </div>
      <div className="rev-right">
        <div className="rev-bar">
          {ok(s) && <div className="seg rev-views" role="tablist" aria-label="Chart view">{views.map(k => <button key={k} role="tab" aria-selected={v === k} className={v === k ? 'on' : ''} onClick={() => choose(k)}>{VIEW_LABEL[k]}</button>)}</div>}
          <span className="spacer" />
          <LiveBadge live={live} />
          {ok(s) && <button className="icon-btn rev-refresh" onClick={() => { s.reload('&refresh=1'); setChVersion(x => x + 1); }} disabled={s.loading} aria-label="Refresh" title={s.loading ? 'Refreshing…' : 'Refresh from Shopify'}>{I.refresh}</button>}
          {picker}
        </div>
        {!ready ? <p className="small muted">Pick a start and end date.</p> : <Gate s={s}>{ok(s) && <>
          {d.truncated && <div className="notice small">Showing the most recent {int(d.limit || 2000)} orders in this period.</div>}
          {!hasSales ? <EmptyState icon={CHART} title="No sales in this period yet">{rangeIsLive(range, to) ? 'The line fills in as orders come in.' : 'Try a longer or more recent period.'}</EmptyState>
            : chart ? <>
              <RevenueChart labels={chart.labels} series={chart.series} previous={chart.previous} orders={chart.orders} pulse={bump} height={196}
                fmt={n => money(n, 2)} fmtAxis={n => moneyShort(n, money(0).replace(/[\d.,\s]/g, '') || '£')} compareLabel={cap(previousLabel(range))} />
              <div className="rev-legend tiny"><span><i className="solid" />This period</span><span><i className="dash" />{cap(previousLabel(range))}</span></div>
            </> : <EmptyState icon={CHART} title="Not enough of this period for a chart">Choose a longer period to see revenue over time.</EmptyState>}
        </>}</Gate>}
      </div>
    </section>

    <LiveFeed live={live} ordersLink={d?.ordersLink} />

    {ready && <Channels pageRange={range} pageFrom={from} pageTo={to} version={chVersion} />}

    {ready && ok(s) && <div className="com-grid">
      <section className="card com-break">
        <div className="card-head"><h2>Gross to net</h2><span className="tiny muted">{SALES_RANGES.find(r => r.key === range)?.label}</span></div>
        {!hasSales ? <EmptyState icon={BAG} title="Nothing to break down yet">Gross sales, discounts, refunds and net sales show once there are orders in this period.</EmptyState> : <>
          <div className="brk">{breakdown(c).map(r => <div key={r.key} className={'brk-row ' + r.kind} data-key={r.key}>
            <span className="brk-label">{r.label}</span>
            <span className="brk-track"><span className="brk-bar" style={{ ['--w' as any]: Math.max(r.value ? 0.015 : 0, r.width) }} /></span>
            <b className="num brk-val">{r.kind === 'minus' && r.value ? '−' : ''}{money(Math.abs(r.value), 2)}</b>
          </div>)}</div>
          <p className="tiny muted" style={{ margin: '10px 0 0' }}>Net sales are gross sales less discounts and refunds; total revenue also includes shipping and tax. {cap(previousLabel(range))}: {money(p.netSales, 2)} net.</p>
        </>}
      </section>
      <section className="card com-recent">
        <div className="card-head"><h2>Recent orders</h2><span className="spacer" />
          {d.ordersLink && <a className="btn ghost sm" href={d.ordersLink} target="_blank" rel="noreferrer">Manage orders in Shopify {I.ext}</a>}</div>
        {!d.orders.length ? <EmptyState icon={BAG} title="No orders in this period">They’ll appear here, newest first.</EmptyState>
          : <ul className="rec-list">{d.orders.slice(0, 5).map((o: any) => <li key={o.id}>
            <a href={o.link} target="_blank" rel="noreferrer" className="rec-row" title="Open in Shopify">
              <Thumb src={o.image} name={o.firstItem || o.customer} size={34} />
              <span className="rec-main"><b>{o.name}</b><span className="tiny muted">{o.customer} · {fmtDate(o.createdAt, true)}</span></span>
              <span className="rec-tags"><span className={'badge ' + (o.financial === 'PAID' ? 'good' : '')}>{statusWord(o.financial)}</span>
                <span className={'badge ' + (o.fulfilment === 'FULFILLED' ? 'good' : o.fulfilment === 'UNFULFILLED' ? 'gold' : '')}>{statusWord(o.fulfilment)}</span></span>
              <b className="num">{money(o.total, 2)}</b>
            </a></li>)}</ul>}
      </section>
    </div>}
  </div>;
}
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

// one line each: the label (with a quiet note), the figure, and its change
function RevStat({ k, label, value, fmt, before, sub, flash }: { k: string; label: string; value: number; fmt: (n: number) => string; before: number | null; sub?: string; flash?: boolean }) {
  return <div className={'rev-stat com-kpi' + (flash ? ' bump' : '')} data-metric={k}>
    <span className="rev-stat-l"><span className="pm-label">{label}</span>{sub && <span className="tiny muted">{sub}</span>}</span>
    <b className="pm-value num"><CountUp value={value} format={fmt} /></b>
    <span className="rev-stat-c">{before ? <Change now={value} before={before} label="" /> : null}</span>
  </div>;
}

function LiveBadge({ live }: { live: ReturnType<typeof useLive> }) {
  if (!live.connected) return null;
  return <span className={'live-badge' + (live.error ? ' off' : '')} title={live.error || (live.checkedAt ? `Last checked ${new Date(live.checkedAt).toLocaleTimeString('en-GB')}` : 'Connecting')}>
    <span className="live-dot" key={live.pulse} />{live.error ? 'Live updates paused' : 'Live'}</span>;
}

// the live feed: a slim row of the newest orders under the chart; a new one slides in at the front
function LiveFeed({ live, ordersLink }: { live: ReturnType<typeof useLive>; ordersLink?: string | null }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 30000); return () => clearInterval(t); }, []);   // keeps "2m ago" current
  const link = ordersLink || live.ordersLink;
  return <section className="card com-live" aria-live="polite">
    <div className="card-head"><h2>Live orders</h2><span className={'live-dot sm' + (live.error ? ' off' : '')} key={live.pulse} aria-hidden="true" />
      <span className="tiny muted live-note">Checked every 30 seconds{live.checkedAt ? ` · last ${new Date(live.checkedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
      <span className="spacer" />{link && <a className="btn ghost sm" href={link} target="_blank" rel="noreferrer">Manage in Shopify {I.ext}</a>}</div>
    {live.orders == null ? <p className="small muted">Checking Shopify…</p>
      : live.error && !live.orders.length ? <p className="small muted">Couldn’t reach Shopify just now: {live.error}</p>
      : !live.orders.length ? <p className="small muted">No orders yet. New orders appear here as soon as Shopify has them.</p>
      : <ol className="live-list">{live.orders.map(o => <li key={o.id} className={live.fresh.has(o.id) ? 'arrive' : ''} data-id={o.id}>
        <a href={o.link} target="_blank" rel="noreferrer" title={`${o.name} · ${o.items} item${o.items === 1 ? '' : 's'}${o.firstItem ? ` · ${o.firstItem}` : ''} · open in Shopify`}>
          <Thumb src={o.image} name={o.firstItem || o.customer} size={34} />
          <span className="live-main"><b>{o.customer}</b><span className="tiny muted">{o.firstItem || `${o.items} item${o.items === 1 ? '' : 's'}`}</span></span>
          <span className="live-side"><b className="num">{money(o.total, 2)}</b><span className="tiny muted">{ago(o.createdAt)}</span></span>
        </a></li>)}</ol>}
  </section>;
}

// ── where revenue comes from
function Channels({ pageRange, pageFrom, pageTo, version }: { pageRange: string; pageFrom: string; pageTo: string; version: number }) {
  const [own, setOwn] = useStored<string>('asani.commerce.chrange', 'same');
  const [myFrom, setFrom] = useState(''), [myTo, setTo] = useState('');
  const same = own === 'same';
  const range = same ? pageRange : own;
  const from = same ? pageFrom : myFrom, to = same ? pageTo : myTo;
  const ready = range !== 'custom' || (!!from && !!to && from <= to);
  const q = `/commerce/channels?range=${range}${range === 'custom' ? `&from=${from}&to=${to}` : ''}`;
  const s = useApi<any>(ready ? q : null, [range, from, to]);
  useEffect(() => { if (version && ready) s.reload('&refresh=1'); }, [version]);
  const [active, setActive] = useState<string | null>(null);
  const d = s.data;
  const rows: any[] = d?.channels || [];
  const un = d?.unattributed;
  const slices: Slice[] = [...rows.map(r => ({ key: r.key, label: r.label, value: r.revenue, colour: CHANNEL_COLOUR[r.key] })),
    ...(un ? [{ key: 'unattributed', label: 'Not attributed', value: un.revenue, colour: CHANNEL_COLOUR.unattributed, hatch: true }] : [])];
  const top = Math.max(...rows.map(r => r.share), un?.share || 0, 0.0001);
  return <section className="card ch-card">
    <div className="card-head"><div><h2>Where revenue comes from</h2><span className="tiny muted">From each order’s last visit before buying, as Shopify recorded it</span></div><span className="spacer" />
      <div className="com-range"><select className="select input" value={own} onChange={e => setOwn(e.target.value)} aria-label="Channel date range">
        <option value="same">Same as above</option>{SALES_RANGES.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
        {own === 'custom' && <><input className="input" type="date" aria-label="Channels from" value={myFrom} onChange={e => setFrom(e.target.value)} /><span className="muted small">to</span>
          <input className="input" type="date" aria-label="Channels to" value={myTo} onChange={e => setTo(e.target.value)} /></>}</div></div>
    {!ready ? <p className="small muted">Pick a start and end date.</p>
      : <Gate s={s} what="channels">{d && d.connected !== false && (!d.available ? <EmptyState icon={CHART} title="Channel data isn’t available">{d.message}</EmptyState>
      : !d.orders ? <EmptyState icon={CHART} title="No sales in this period">Revenue by channel shows once there are orders.</EmptyState> : <>
        {d.truncated && <div className="notice small">Based on the most recent 4,000 orders in this period.</div>}
        <div className="ch-body">
          <Donut slices={slices} active={active} onActive={setActive}>
            <b className="num ch-mid-v"><CountUp value={Math.round(d.attributedShare * 100)} format={n => `${Math.round(n)}%`} /></b>
            <span className="tiny muted">attributed</span>
            <span className="tiny soft num">{money(d.attributed, 2)} of {money(d.total, 2)}</span>
          </Donut>
          <div className="ch-table" role="table" aria-label="Revenue by channel">
            <div className="ch-row head" role="row"><span role="columnheader">Channel</span><span role="columnheader" className="r">Revenue</span><span role="columnheader">Share</span><span role="columnheader" className="r">Orders</span></div>
            {rows.map(r => <ChRow key={r.key} r={r} top={top} active={active} onActive={setActive} />)}
            {un && <ChRow r={un} top={top} active={active} onActive={setActive} />}
          </div>
        </div>
        <p className="tiny muted ch-how">Channels come only from evidence on the visit: campaign (UTM) tags, ad click IDs, Shopify’s marketing activity and the referring site. A visit with no referrer counts as Direct. Orders without any visit data (in person, draft orders, or visits Shopify couldn’t track) stay <b>Not attributed</b> rather than being guessed.</p>
      </>)}</Gate>}
  </section>;
}
function ChRow({ r, top, active, onActive }: { r: any; top: number; active: string | null; onActive: (k: string | null) => void }) {
  const un = r.key === 'unattributed';
  return <div className={'ch-row' + (un ? ' un' : '') + (!r.orders ? ' none' : '') + (active === r.key ? ' on' : active ? ' dim' : '')} role="row" data-key={r.key}
    onMouseEnter={() => r.orders && onActive(r.key)} onMouseLeave={() => onActive(null)}>
    <span role="cell" className="ch-name"><i className={'ch-sw' + (un ? ' hatch' : '')} style={{ background: un ? undefined : CHANNEL_COLOUR[r.key] }} />
      <span><b>{r.label}</b>{r.sources?.length ? <span className="tiny muted ch-src">{r.sources.slice(0, un ? 2 : 3).map((x: any) => x.name).join(un ? ' · ' : ', ')}{r.sources.length > 3 && !un ? ` +${r.sources.length - 3}` : ''}</span>
        : <span className="tiny muted ch-src">{un ? 'Every order had visit data' : 'No sales'}</span>}</span></span>
    <b role="cell" className="num r">{money(r.revenue, 2)}</b>
    <span role="cell" className="ch-share"><span className="ch-track"><span className={'ch-bar' + (un ? ' hatch' : '')} style={{ ['--w' as any]: r.share / top, background: un ? undefined : CHANNEL_COLOUR[r.key] }} /></span>
      <span className="num">{r.orders ? `${(r.share * 100).toFixed(r.share < 0.1 && r.share > 0 ? 1 : 0)}%` : '–'}</span></span>
    <span role="cell" className="num r">{int(r.orders)}</span>
  </div>;
}

// ═════════════════════════════ Product Performance ═════════════════════════════
function ProductPerf() {
  const { s, picker, ready } = useSales(false);
  const [metric, setMetric] = useStored<'revenue' | 'units'>('asani.commerce.metric', 'revenue');
  const [picked, setPicked] = useState<string[] | null>(null);
  const d = s.data;
  const products: any[] = d?.products || [];
  const chosen = picked ?? products.slice(0, Math.min(3, products.length)).map(p => p.key);
  const toggle = (k: string) => setPicked(cur => { const c = cur ?? chosen; return c.includes(k) ? c.filter(x => x !== k) : c.length >= 3 ? [...c.slice(1), k] : [...c, k]; });
  const val = (p: any) => metric === 'revenue' ? p.revenue : p.units;
  const fmt = (n: number) => metric === 'revenue' ? money(n) : int(Math.round(n));
  const ranked = useMemo(() => [...products].sort((a, b) => val(b) - val(a)), [products, metric]);
  const top = Math.max(1, ...products.map(val));
  return <div className="stack" style={{ gap: 16 }}>
    <div className="com-bar">{picker}<span className="spacer" /><Seg value={metric} onChange={setMetric} items={[{ key: 'revenue', label: 'Revenue' }, { key: 'units', label: 'Units sold' }]} />
      {ok(s) && <button className="btn ghost sm" onClick={() => s.reload('&refresh=1')}>{I.refresh} Refresh</button>}</div>
    {!ready ? <p className="small muted">Pick a start and end date.</p> : <Gate s={s} what="products">{ok(s) && (!products.length
      ? <div className="card"><EmptyState icon={BOX} title="No product sales in this period">Bestsellers, trends and comparisons show here once products sell. Try a longer period.</EmptyState></div> : <>
      <div className="best-grid">{ranked.slice(0, 3).map((x, i) => <article key={x.key} className="best-card" data-rank={i + 1}>
        <div className="best-img"><Thumb src={x.image} name={x.title} size={96} /><span className="best-rank">No. {i + 1}</span></div>
        <div className="best-body">
          <b className="best-title">{x.title}</b>
          <div className="best-figs"><span><span className="tiny muted">Revenue</span><b className="num"><CountUp value={x.revenue} format={n => money(n)} /></b></span>
            <span><span className="tiny muted">Units</span><b className="num"><CountUp value={x.units} format={n => int(Math.round(n))} /></b></span></div>
          <div className="row nowrap" style={{ gap: 8 }}><Change now={val(x)} before={metric === 'revenue' ? x.prevRevenue : x.prevUnits} />
            <span className="spacer" /><Sparkline values={metric === 'revenue' ? x.series : x.unitSeries} colour={COMPARE[i]} /></div>
        </div>
      </article>)}</div>

      <div className="com-grid even">
        <section className="card">
          <div className="card-head"><h2>{metric === 'revenue' ? 'Revenue by product' : 'Units sold by product'}</h2><span className="tiny muted">Top {Math.min(8, ranked.length)}</span></div>
          <ul className="prod-bars">{ranked.slice(0, 8).map(x => <li key={x.key}>
            <Thumb src={x.image} name={x.title} size={30} />
            <span className="pb-main"><span className="pb-name">{x.title}</span><span className="pb-track"><span className="pb-bar" style={{ ['--w' as any]: val(x) / top }} /></span></span>
            <b className="num">{fmt(val(x))}</b></li>)}</ul>
        </section>
        <section className="card">
          <div className="card-head"><h2>Compare products</h2><span className="tiny muted">Choose up to three</span></div>
          <div className="cmp-chips">{ranked.slice(0, 10).map(x => { const at = chosen.indexOf(x.key);
            return <button key={x.key} className={'cmp-chip' + (at >= 0 ? ' on' : '')} aria-pressed={at >= 0} onClick={() => toggle(x.key)} style={at >= 0 ? { ['--c' as any]: COMPARE[at] } : undefined}>
              {at >= 0 && <i />}{x.title}</button>; })}</div>
          {d.labels.length < 2 ? <EmptyState icon={CHART} title="Not enough of this period to compare">Choose a longer period.</EmptyState>
            : !chosen.length ? <EmptyState icon={CHART} title="Pick a product to compare" />
            : <MultiLine label="Product comparison" labels={d.labels} fmt={fmt}
              series={chosen.map((k, i) => { const x = products.find(p => p.key === k)!; return { name: x.title, colour: COMPARE[i], values: metric === 'revenue' ? x.series : x.unitSeries }; })} />}
        </section>
      </div>

      <section className="card flush">
        <div className="card-head pad"><h2>All products</h2><span className="tiny muted">{products.length} sold in this period</span></div>
        <div className="table-wrap"><table className="t com-table">
          <thead><tr><th>Product</th><th className="r">Units</th><th className="r">Revenue</th><th className="r">Share</th><th className="r">Avg price</th><th>vs previous</th><th>Trend</th><th /></tr></thead>
          <tbody>{ranked.map((x, i) => <tr key={x.key} data-key={x.key}>
            <td><div className="row nowrap" style={{ gap: 10 }}><Thumb src={x.image} name={x.title} size={34} /><span><b>{x.title}</b>{x.sku && <div className="tiny muted">{x.sku}</div>}</span></div></td>
            <td className="r num">{int(x.units)}</td><td className="r num">{money(x.revenue, 2)}</td>
            <td className="r num">{x.share == null ? '–' : `${Math.round(x.share * 100)}%`}</td>
            <td className="r num">{x.avgPrice == null ? '–' : money(x.avgPrice, 2)}</td>
            <td><Change now={val(x)} before={metric === 'revenue' ? x.prevRevenue : x.prevUnits} label="" /></td>
            <td><Sparkline values={metric === 'revenue' ? x.series : x.unitSeries} colour={i < 3 ? COMPARE[i] : '#8C93A8'} /></td>
            <td className="r">{x.link && <a className="icon-btn" href={x.link} target="_blank" rel="noreferrer" aria-label={`Open ${x.title} in Shopify`} title="Open in Shopify">{I.ext}</a>}</td>
          </tr>)}</tbody></table></div>
      </section>
    </>)}</Gate>}
  </div>;
}

// ═════════════════════════════ Inventory ═════════════════════════════
function Inventory() {
  const s = useApi<any>('/commerce/inventory');
  const [show, setShow] = useStored<'all' | 'attention'>('asani.commerce.stock', 'all');
  const [q, setQ] = useState('');
  const d = s.data;
  const rows = useMemo(() => d?.products ? stockRows(d.products) : [], [d]);
  const alerts = rows.filter(r => r.state !== 'ok');
  const list = rows.filter(r => show === 'all' || r.state !== 'ok').filter(r => !q || `${r.title} ${r.variant || ''} ${r.sku || ''}`.toLowerCase().includes(q.toLowerCase()));
  const lead = d?.settings?.leadTimeDays ?? 60;
  return <div className="stack" style={{ gap: 16 }}>
    <div className="com-bar"><span className="small soft" style={{ maxWidth: 640 }}>Days of stock are estimated from the last 30 days of sales. Reorder thresholds come from each product’s reorder point (by SKU) in Products, or the default in Settings.</span>
      <span className="spacer" />{ok(s) && <button className="btn ghost sm" onClick={() => s.reload('?refresh=1')} disabled={s.loading}>{I.refresh} {s.loading ? 'Refreshing…' : 'Refresh'}</button>}</div>
    <Gate s={s} what="stock">{ok(s) && (!rows.length ? <div className="card"><EmptyState icon={BOX} title="No active products in Shopify">Stock levels show here once products are active in your store.</EmptyState></div> : <>
      <div className="primary-grid com-kpis">
        <Stat k="products" label="Active products" value={d.products.length} tint="var(--powder-50)" accent={BLUE} />
        <Stat k="units" label="Units in stock" value={rows.reduce((a, r) => a + Math.max(0, r.stock), 0)} tint="var(--blush-50)" accent={ROSE} />
        <Stat k="alerts" label="Low-stock alerts" value={alerts.length} tint={alerts.length ? 'var(--blush-50)' : 'var(--sage-50, #F3F8F4)'} accent={alerts.length ? ROSE : '#4E9A5B'} sub={`Lead time ${lead} days`} />
        <Stat k="sold" label="Sold · last 30 days" value={rows.reduce((a, r) => a + r.sold30, 0)} tint="var(--butter-50, #FFF9EA)" accent={VIOLET} sub="units" />
      </div>

      <section className={'card stock-alerts' + (alerts.length ? '' : ' calm')}>
        <div className="card-head"><h2>Low-stock alerts</h2><span className="tiny muted">{alerts.length ? `${alerts.length} to look at` : 'All clear'}</span></div>
        {!alerts.length ? <EmptyState icon={BOX} title="Everything is stocked">Nothing is below its reorder threshold or due to run out within the lead time.</EmptyState>
          : <ul className="alert-list">{alerts.slice(0, 6).map(r => <li key={r.key} className={r.state}>
            <Thumb src={r.image} name={r.title} size={40} />
            <span className="al-main"><b>{r.title}</b><span className="tiny muted">{[r.variant, r.sku].filter(Boolean).join(' · ') || 'Single variant'}</span></span>
            <span className="al-figs"><b className="num">{int(r.stock)}</b><span className="tiny muted">in stock · reorder at {int(r.reorderPoint)}</span></span>
            <span className={'stock-tag ' + r.state}>{r.state === 'out' ? 'Out of stock' : r.daysLeft != null ? `≈ ${r.daysLeft} days left` : 'Below threshold'}</span>
            <a className="icon-btn" href={r.link} target="_blank" rel="noreferrer" aria-label={`Open ${r.title} in Shopify`}>{I.ext}</a>
          </li>)}</ul>}
        {alerts.length > 6 && <button className="btn ghost sm" onClick={() => setShow('attention')}>See all {alerts.length}</button>}
      </section>

      <section className="card flush">
        <div className="row stock-bar"><input className="input" placeholder="Search products or SKUs" aria-label="Search stock" value={q} onChange={e => setQ(e.target.value)} />
          <Seg value={show} onChange={setShow} items={[{ key: 'all', label: 'All' }, { key: 'attention', label: `Needs attention${alerts.length ? ` (${alerts.length})` : ''}` }]} /></div>
        {!list.length ? <EmptyState icon={BOX} title={show === 'attention' ? 'Nothing needs attention' : 'Nothing matches'} />
          : <div className="table-wrap"><table className="t com-table stock-table">
          <thead><tr><th>Product</th><th className="r">In stock</th><th className="r">Reorder at</th><th className="r">Sold · 30 days</th><th>Days left <span className="estimate">est.</span></th><th>Runs out</th><th>Status</th></tr></thead>
          <tbody>{list.map(r => { const cv = cover(r.daysLeft, lead);
            return <tr key={r.key} data-state={r.state}>
              <td><div className="row nowrap" style={{ gap: 10 }}><Thumb src={r.image} name={r.title} size={34} /><span><a className="strong" href={r.link} target="_blank" rel="noreferrer">{r.title}</a>
                {(r.variant || r.sku) && <div className="tiny muted">{[r.variant, r.sku].filter(Boolean).join(' · ')}</div>}</span></div></td>
              <td className="r num">{int(r.stock)}</td><td className="r num">{int(r.reorderPoint)}</td><td className="r num">{int(r.sold30)}</td>
              <td>{r.daysLeft == null ? <span className="muted small" title="No sales in the last 30 days">No recent sales</span>
                : <span className="days"><span className="days-track"><span className={'days-bar ' + r.state} style={{ ['--w' as any]: cv }} /></span><b className="num">{int(r.daysLeft)}</b></span>}</td>
              <td className="small nowrap">{r.runsOut ? fmtDate(r.runsOut) : '–'}</td>
              <td><span className={'stock-tag ' + r.state}>{r.state === 'out' ? 'Out of stock' : r.state === 'reorder' ? 'Reorder' : 'In stock'}</span></td>
            </tr>; })}</tbody></table></div>}
      </section>
    </>)}</Gate>
  </div>;
}

function Stat({ k, label, value, tint, accent, sub }: { k: string; label: string; value: number; tint: string; accent: string; sub?: string }) {
  return <div className="pmetric com-kpi" data-metric={k} style={{ ['--tint' as any]: tint, ['--accent' as any]: accent }}>
    <div className="pm-label"><span className="pm-dot" />{label}</div>
    <div className="pm-value"><CountUp value={value} format={n => int(Math.round(n))} /></div>
    {sub && <div className="tiny muted">{sub}</div>}
  </div>;
}
