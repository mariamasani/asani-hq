import { useEffect, useState } from 'react';
import { Link } from "react-router-dom";
import { optionLabel } from '../../shared/collections';
import { useSub } from '../nav';
import { fmtDate, money, useApi } from '../lib';
import { useActions } from '../actions';
import { CollectionView } from '../records';
import { BarList, Kpi, NotConnected, PageHead } from '../ui';

export default function Finance() {
  const sub = useSub('finance');
  if (!sub) return null; // the bare section address is sent to its first page
  const tab = sub.key;
  return <>
    <PageHead title={sub.label} />
    {tab === 'overview' && <Overview />}
    {tab === 'expenses' && <CollectionView collection="expenses" defaults={{ date: new Date().toISOString().slice(0, 10), recurring: 'one-off' }}
      intro="Everything Aśani spends, with its receipt or invoice kept on the expense. Click an expense to edit it or replace its receipt. Link one to a campaign and it counts towards that campaign’s budget." />}
  </>;
}

type Trend = { month: string; revenue: number | null; spent: number };
const monthName = (ym: string, o: Intl.DateTimeFormatOptions = { month: 'short' }) => new Date(ym + '-15').toLocaleDateString('en-GB', o);

function Overview() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const { version } = useActions();
  const f = useApi<any>(`/finance?month=${month}`, [month]);
  useEffect(() => { f.reload(); }, [version]);
  const d = f.data;
  const label = monthName(month, { month: 'long', year: 'numeric' });
  const needs = d?.revenue.connected === false ? 'Needs Shopify' : 'Needs Shopify + unit costs';
  return <div className="stack" style={{ gap: 16 }}>
    <div className="row"><input className="input" type="month" style={{ width: 180 }} value={month} onChange={e => e.target.value && setMonth(e.target.value)} aria-label="Month" />
      <span className="small muted">Figures for {label}</span></div>
    {f.error && <div className="error">{f.error}</div>}
    {!d ? <p className="small muted">Loading…</p> : <>
      {d.revenue.connected === false && <NotConnected what="Shopify">Revenue and profit come from Shopify. Expenses work without it.</NotConnected>}
      {d.revenue.error && <div className="error">{d.revenue.error}</div>}
      <div className="grid g4 fin-kpis">
        <Kpi label="Total revenue" value={d.revenue.revenue != null ? money(d.revenue.revenue) : '–'} sub={d.revenue.revenue != null ? `Shopify net sales · ${d.revenue.orders} order${d.revenue.orders === 1 ? '' : 's'}` : 'Needs Shopify'} />
        <Kpi label="Logged expenses" value={money(d.spent)} sub={`${d.expenseCount} expense${d.expenseCount === 1 ? '' : 's'} this month`} />
        <Kpi label="Gross profit" estimate value={d.profit ? money(d.profit.grossProfit) : '–'} sub={d.profit ? `Revenue minus ${money(d.profit.cogs)} product costs` : needs} />
        <Kpi label="Estimated net profit" estimate value={d.profit ? money(d.profit.netProfit) : '–'} sub={d.profit ? 'Gross profit minus logged expenses' : needs} />
      </div>
      {d.profit && d.profit.costCoverage < 1 && <p className="small soft" style={{ margin: 0 }}>Product costs come from the unit costs on your products, which cover {Math.round(d.profit.costCoverage * 100)}% of units sold this month. Add unit costs to the rest for a fuller picture.</p>}
      <div className="grid fin-row top">
        <div className="card"><div className="card-head"><h2>Revenue vs expenses</h2><span className="tiny muted">last 6 months</span></div>
          <TrendChart rows={d.trend} hasRevenue={d.trend.some((t: Trend) => t.revenue != null)} /></div>
        <div className="card"><div className="card-head"><h2>Spending by category</h2></div>
          {Object.keys(d.byCategory).length ? <BarList rows={Object.entries(d.byCategory).sort((a: any, b: any) => b[1] - a[1]).map(([k, v]: any) => ({ label: optionLabel(k), value: v }))} fmt={n => money(n)} />
            : <p className="small muted" style={{ margin: 0 }}>No expenses logged for {label}.</p>}</div>
      </div>
      <div className="grid fin-row top">
        <div className="card"><div className="card-head"><h2>Recent expenses</h2><Link className="btn link sm" to="/finance/expenses">All expenses</Link></div>
          {!d.recent.length ? <p className="small muted" style={{ margin: 0 }}>Nothing logged yet.</p> : <ul className="fin-recent">{d.recent.map((e: any) => <li key={e.id}>
            <span className="stack" style={{ gap: 2, minWidth: 0 }}><span className="strong fin-name">{e.name}</span>
              <span className="tiny muted">{[fmtDate(e.date), e.category && optionLabel(e.category), e.supplier].filter(Boolean).join(' · ')}</span></span>
            <span className="spacer" />{e.attachment && <a className="tiny" href={`/api/files/${e.attachment}`} target="_blank" rel="noreferrer">Receipt</a>}
            <b className="num">{money(e.amount, 2)}</b></li>)}</ul>}</div>
        <div className="card flush"><div className="card-head" style={{ padding: '16px 18px 0' }}><h2>Product profitability</h2><span className="estimate" style={{ marginRight: 18 }}>estimate</span></div>
          {!d.profit ? <p className="small muted" style={{ padding: '0 18px 16px' }}>{needs}.</p> : !d.profit.lines.length ? <p className="small muted" style={{ padding: '0 18px 16px' }}>No sales in {label}.</p>
            : <div className="table-wrap"><table className="t"><thead><tr><th>Product</th><th className="r">Units</th><th className="r">Revenue</th><th className="r">Product cost</th><th className="r">Gross profit</th><th className="r">Margin</th></tr></thead>
              <tbody>{d.profit.lines.map((l: any) => <tr key={l.title}><td className="strong">{l.title}</td><td className="r num">{l.units}</td><td className="r num">{money(l.revenue)}</td>
                <td className="r num">{l.cogs != null ? money(l.cogs) : <span className="muted">no unit cost</span>}</td>
                <td className="r num">{l.gross != null ? money(l.gross) : '–'}</td><td className="r num">{l.gross != null && l.revenue ? Math.round(l.gross / l.revenue * 100) + '%' : '–'}</td></tr>)}</tbody></table></div>}</div>
      </div>
      <p className="tiny muted">A simple picture from Shopify sales and the expenses logged here, not your accounts.</p>
    </>}
  </div>;
}

// grouped monthly bars: revenue (Shopify order totals) and logged expenses, with a hover tooltip and a table view
function TrendChart({ rows, hasRevenue }: { rows: Trend[]; hasRevenue: boolean }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...rows.map(r => Math.max(r.revenue || 0, r.spent)));
  const H = 160;
  return <div className="fin-chart">
    <div className="fin-legend tiny"><span><i className="fin-key rev" />Revenue</span><span><i className="fin-key exp" />Expenses</span></div>
    <div className="fin-plot" style={{ height: H + 22 }} role="img" aria-label="Revenue and expenses by month">
      {rows.map((r, i) => <div key={r.month} className={'fin-month' + (hover === i ? ' on' : '')} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
        <div className="fin-bars" style={{ height: H }}>
          <i className="fin-bar rev" style={{ height: `${(r.revenue || 0) / max * 100}%` }} />
          <i className="fin-bar exp" style={{ height: `${r.spent / max * 100}%` }} /></div>
        <span className="tiny muted">{monthName(r.month)}</span>
        {hover === i && <div className="fin-tip small"><b>{monthName(r.month, { month: 'long', year: 'numeric' })}</b>
          <span><i className="fin-key rev" />Revenue {r.revenue != null ? money(r.revenue) : '–'}</span><span><i className="fin-key exp" />Expenses {money(r.spent)}</span></div>}
      </div>)}
    </div>
    {!hasRevenue && <p className="tiny muted" style={{ margin: '6px 0 0' }}>Revenue shows once Shopify is connected.</p>}
    <details className="fin-table"><summary className="tiny">Show as a table</summary>
      <table className="t"><thead><tr><th>Month</th><th className="r">Revenue</th><th className="r">Expenses</th></tr></thead>
        <tbody>{rows.map(r => <tr key={r.month}><td>{monthName(r.month, { month: 'short', year: 'numeric' })}</td><td className="r num">{r.revenue != null ? money(r.revenue) : '–'}</td><td className="r num">{money(r.spent)}</td></tr>)}</tbody></table></details>
    <p className="tiny muted" style={{ margin: '6px 0 0' }}>Revenue here is Shopify order totals for each month.</p>
  </div>;
}
