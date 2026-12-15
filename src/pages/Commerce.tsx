import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { fmtDate, int, money, useApi } from '../lib';
import { BarList, I, Kpi, LineChart, NotConnected, Spark, Status, Tabs } from '../ui';

const RANGES = [{ key: 'today', label: 'Today' }, { key: 'yesterday', label: 'Yesterday' }, { key: 'this_week', label: 'This week' }, { key: 'last_week', label: 'Last week' },
  { key: 'this_month', label: 'This month' }, { key: 'last_month', label: 'Last month' }, { key: 'custom', label: 'Custom' }];

function useSales() {
  const [range, setRange] = useState('this_month');
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const ready = range !== 'custom' || (from && to);
  const s = useApi<any>(ready ? `/commerce/sales?range=${range}${range === 'custom' ? `&from=${from}&to=${to}` : ''}` : null, [range, from, to]);
  const picker = <div className="row">
    <select className="select input" style={{ width: 160 }} value={range} onChange={e => setRange(e.target.value)} aria-label="Date range">{RANGES.map(r => <option key={r.key} value={r.key}>{r.label}</option>)}</select>
    {range === 'custom' && <><input className="input" type="date" style={{ width: 150 }} value={from} onChange={e => setFrom(e.target.value)} /><span className="muted">to</span><input className="input" type="date" style={{ width: 150 }} value={to} onChange={e => setTo(e.target.value)} /></>}
    {s.data?.connected && <button className="btn ghost sm" onClick={() => s.reload('&refresh=1')}>{I.refresh} Refresh</button>}
  </div>;
  return { s, picker, ready };
}

export default function Commerce() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'sales';
  return <>
    <div className="page-head"><div><div className="eyebrow">Commerce</div><h1>How the shop is doing</h1>
      <p>Straight from Shopify, which stays the source of truth for orders, products and stock.</p></div></div>
    <Tabs value={tab} onChange={t => setParams({ tab: t })} items={[{ key: 'sales', label: 'Sales' }, { key: 'orders', label: 'Orders' }, { key: 'products', label: 'Product performance' }, { key: 'inventory', label: 'Inventory' }]} />
    {tab === 'sales' && <Sales />}
    {tab === 'orders' && <Orders />}
    {tab === 'products' && <ProductPerf />}
    {tab === 'inventory' && <Inventory />}
  </>;
}

const ok = (s: any) => s.data && s.data.connected !== false && !s.data.error;
const Gate = ({ s, children }: { s: any; children: any }) => s.error ? <div className="error">{s.error}</div> : !s.data ? <p className="small muted">Loading Shopify…</p>
  : s.data.connected === false ? <NotConnected what="Shopify" /> : s.data.error ? <div className="error">{s.data.error}</div> : children;

function Sales() {
  const { s, picker, ready } = useSales();
  const d = s.data, c = d?.current, p = d?.prior;
  return <div className="stack" style={{ gap: 16 }}>
    {picker}
    {!ready ? <p className="small muted">Pick a start and end date.</p> : <Gate s={s}>{ok(s) && <>
      {d.truncated && <div className="notice">Showing the most recent 2,000 orders in this range.</div>}
      <div className="grid g4">
        <Kpi label="Total sales" value={money(c.totalSales)} now={c.totalSales} before={p.totalSales} />
        <Kpi label="Net sales" value={money(c.netSales)} now={c.netSales} before={p.netSales} />
        <Kpi label="Orders" value={int(c.orders)} now={c.orders} before={p.orders} />
        <Kpi label="Average order value" value={money(c.aov, 2)} now={c.aov} before={p.aov} />
      </div>
      <div className="grid g3 top">
        <div className="card span2"><div className="card-head"><h2>Sales over time</h2><span className="tiny muted">Solid: this period · dashed: previous period</span></div>
          <LineChart labels={d.labels} series={d.series} previous={d.previous} fmt={n => money(n)} /></div>
        <div className="card"><div className="card-head"><h2>Breakdown</h2></div>
          {[['Gross sales', c.grossSales, p.grossSales], ['Discounts', -c.discounts, -p.discounts], ['Refunds', -c.refunds, -p.refunds], ['Net sales', c.netSales, p.netSales]].map(([l, v, b]: any, i) =>
            <div key={l} className="list-item" style={i === 3 ? { fontWeight: 600 } : undefined}><span style={{ flex: 1 }}>{l}</span><span className="small muted num">{money(b)}</span><span className="num" style={{ width: 90, textAlign: 'right' }}>{money(v)}</span></div>)}
          <div className="list-item"><span style={{ flex: 1 }}>Units sold</span><span className="small muted num">{int(p.units)}</span><span className="num" style={{ width: 90, textAlign: 'right' }}>{int(c.units)}</span></div>
          <p className="tiny muted">Right column is this period, grey is the previous one. Total sales includes shipping and tax; net sales doesn’t.</p></div>
      </div>
      <div className="card"><div className="card-head"><h2>Revenue by product</h2></div>
        {d.products.length ? <BarList rows={d.products.slice(0, 8).map((x: any) => ({ label: x.title, value: x.revenue, sub: `${x.units} units` }))} fmt={n => money(n)} /> : <p className="small muted">No sales in this range.</p>}</div>
    </>}</Gate>}
  </div>;
}

function Orders() {
  const { s, picker, ready } = useSales();
  return <div className="stack" style={{ gap: 16 }}>{picker}
    {ready && <Gate s={s}>{ok(s) && <div className="card flush"><div className="table-wrap"><table className="t">
      <thead><tr><th>Order</th><th>Date</th><th>Customer</th><th>Payment</th><th>Fulfilment</th><th className="r">Value</th><th /></tr></thead>
      <tbody>{s.data.orders.map((o: any) => <tr key={o.id} className="click" onClick={() => window.open(o.link, '_blank', 'noopener')}>
        <td className="strong">{o.name}</td><td className="small">{fmtDate(o.createdAt, true)}</td><td>{o.customer}</td>
        <td><span className="badge">{o.financial?.toLowerCase().replace(/_/g, ' ')}</span></td>
        <td><span className={'badge ' + (o.fulfilment === 'FULFILLED' ? 'good' : o.fulfilment === 'UNFULFILLED' ? 'gold' : '')}>{o.fulfilment?.toLowerCase().replace(/_/g, ' ')}</span></td>
        <td className="r num">{money(o.total, 2)}</td><td className="r">{I.ext}</td></tr>)}</tbody></table></div>
      {!s.data.orders.length && <p className="small muted" style={{ padding: 16 }}>No orders in this range.</p>}
      <p className="tiny muted" style={{ padding: '10px 14px' }}>The latest 25 orders in the range. Open one to manage it in Shopify.</p></div>}</Gate>}
  </div>;
}

function ProductPerf() {
  const { s, picker, ready } = useSales();
  return <div className="stack" style={{ gap: 16 }}>{picker}
    {ready && <Gate s={s}>{ok(s) && <div className="card flush"><div className="table-wrap"><table className="t">
      <thead><tr><th>Product</th><th className="r">Units</th><th className="r">Revenue</th><th className="r">Share</th><th>Over time</th></tr></thead>
      <tbody>{s.data.products.map((x: any) => <tr key={x.title}><td className="strong">{x.title}</td><td className="r num">{int(x.units)}</td><td className="r num">{money(x.revenue)}</td>
        <td className="r num">{s.data.current.netSales ? Math.round(x.revenue / s.data.products.reduce((a: number, y: any) => a + y.revenue, 0) * 100) + '%' : '–'}</td>
        <td><Spark values={x.series} /></td></tr>)}</tbody></table></div>
      {!s.data.products.length && <p className="small muted" style={{ padding: 16 }}>No sales in this range.</p>}</div>}</Gate>}
  </div>;
}

function Inventory() {
  const s = useApi<any>('/commerce/inventory');
  const d = s.data;
  return <div className="stack" style={{ gap: 16 }}>
    <Gate s={s}>{ok(s) && <>
      <div className="row"><span className="small soft">Estimated days of stock use the last 30 days of sales. Set a reorder point on each product (by SKU) in Products, or use the default in Settings.</span><span className="spacer" />
        <button className="btn ghost sm" onClick={() => s.reload('?refresh=1')}>{I.refresh} Refresh</button></div>
      <div className="grid g4">
        <Kpi label="Active products" value={d.products.length} />
        <Kpi label="Units in stock" value={int(d.products.reduce((a: number, p: any) => a + Math.max(0, p.stock), 0))} />
        <Kpi label="Need reordering" value={d.needsAction} sub={`Lead time set to ${d.settings.leadTimeDays} days`} />
        <Kpi label="Sold · last 30 days" value={int(d.products.reduce((a: number, p: any) => a + p.variants.reduce((b: number, v: any) => b + v.sold30, 0), 0))} sub="units" />
      </div>
      <div className="card flush"><div className="table-wrap"><table className="t">
        <thead><tr><th>Product / variant</th><th className="r">In stock</th><th className="r">Reorder at</th><th className="r">Sold 30d</th><th className="r">Days left <span className="estimate">est.</span></th><th>Runs out</th><th>Status</th></tr></thead>
        <tbody>{d.products.flatMap((p: any) => p.variants.map((v: any, i: number) => <tr key={p.id + i}>
          <td>{i === 0 && <div className="row nowrap">{p.image && <img src={p.image} alt="" width="32" height="32" style={{ borderRadius: 4, objectFit: 'cover' }} />}<a className="strong" href={p.link} target="_blank" rel="noreferrer">{p.title}</a></div>}
            {(p.variants.length > 1 || v.title !== 'Default Title') && <div className="small muted" style={{ paddingLeft: p.image ? 42 : 0 }}>{v.title}{v.sku ? ` · ${v.sku}` : ''}</div>}</td>
          <td className="r num">{int(v.stock)}</td><td className="r num">{v.reorderPoint}</td><td className="r num">{v.sold30}</td><td className="r num">{v.daysLeft ?? '–'}</td>
          <td className="small">{v.runsOut ? fmtDate(v.runsOut) : '–'}</td><td><Status v={v.state === 'ok' ? null : v.state} />{v.state === 'ok' && <span className="small muted">OK</span>}</td></tr>))}</tbody></table></div></div>
    </>}</Gate>
  </div>;
}
