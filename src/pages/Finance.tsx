import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { money, useApi } from '../lib';
import { useActions } from '../actions';
import { CollectionView } from '../records';
import { BarList, Kpi, NotConnected, Tabs } from '../ui';

export default function Finance() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'overview';
  return <>
    <div className="page-head"><div><div className="eyebrow">Finance</div><h1>Where the money goes</h1>
      <p>A light view of revenue, spending and budgets. Your accounting software is still the official record.</p></div></div>
    <Tabs value={tab} onChange={t => setParams({ tab: t })} items={[{ key: 'overview', label: 'Overview' }, { key: 'expenses', label: 'Expenses' }, { key: 'budgets', label: 'Budgets' }]} />
    {tab === 'overview' && <Overview />}
    {tab === 'expenses' && <CollectionView collection="expenses" defaults={{ date: new Date().toISOString().slice(0, 10), recurring: 'one-off' }}
      intro="Log spending as it happens. Link an expense to a campaign or launch and it counts against that budget. Monthly and yearly ones repeat automatically." />}
    {tab === 'budgets' && <CollectionView collection="budgets" defaults={{ scope: 'expense category', category: 'marketing' }}
      intro="Monthly budgets for the whole business or one category. Campaign and launch budgets are set on the campaign or launch itself." />}
  </>;
}

function Overview() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const { version } = useActions();
  const f = useApi<any>(`/finance?month=${month}`, [month]);
  useEffect(() => { f.reload(); }, [version]);
  const d = f.data;
  const label = new Date(month + '-15').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  return <div className="stack" style={{ gap: 16 }}>
    <div className="row"><input className="input" type="month" style={{ width: 180 }} value={month} onChange={e => e.target.value && setMonth(e.target.value)} aria-label="Month" />
      <span className="small muted">Figures for {label}</span></div>
    {f.error && <div className="error">{f.error}</div>}
    {!d ? <p className="small muted">Loading…</p> : <>
      {d.revenue.connected === false && <NotConnected what="Shopify">Revenue and profit need Shopify. Expenses and budgets below work without it.</NotConnected>}
      {d.revenue.error && <div className="error">{d.revenue.error}</div>}
      <div className="grid g4">
        <Kpi label="Revenue (net sales)" value={d.revenue.netSales != null ? money(d.revenue.netSales) : '–'} sub={d.revenue.totalSales != null ? `${money(d.revenue.totalSales)} total sales incl. shipping + tax` : 'Needs Shopify'} />
        <Kpi label="Expenses" value={money(d.spent)} sub="From your expenses log" />
        <Kpi label="Gross profit" estimate value={d.profit ? money(d.profit.grossProfit) : '–'} sub={d.profit ? `Net sales minus ${money(d.profit.cogs)} product cost` : 'Needs Shopify + unit costs'} />
        <Kpi label="Contribution profit" estimate value={d.profit ? money(d.profit.contribution) : '–'} sub={d.profit ? `After ${money(d.profit.marketing)} marketing spend` : 'Needs Shopify + unit costs'} />
      </div>
      {d.profit && <div className="notice">
        Estimates use the landed unit costs on your products{d.profit.costCoverage < 1 ? `, which cover ${Math.round(d.profit.costCoverage * 100)}% of units sold this month. Add unit costs (and matching SKUs) to the rest for a fuller picture` : ''}.
        Estimated net profit after all logged expenses: <b>{money(d.profit.estimatedNet)}</b>. It isn’t your accounts: it leaves out anything not logged here.</div>}
      <div className="grid g3 top">
        <div className="card"><div className="card-head"><h2>Money in vs out</h2></div>
          {d.revenue.totalSales != null ? <BarList rows={[{ label: 'In: total sales', value: d.revenue.totalSales }, { label: 'Out: logged expenses', value: d.spent, over: d.spent > d.revenue.totalSales }]} fmt={n => money(n)} />
            : <p className="small muted">Shows once Shopify is connected. Logged expenses this month: <b>{money(d.spent)}</b>.</p>}
          <p className="tiny muted">Based on sales and logged expenses, not bank balances.</p></div>
        <div className="card"><div className="card-head"><h2>Monthly spending</h2></div>
          <BarList rows={d.trend.map((t: any) => ({ label: new Date(t.month + '-15').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }), value: t.spent }))} fmt={n => money(n)} /></div>
        <div className="card"><div className="card-head"><h2>By category</h2></div>
          {Object.keys(d.byCategory).length ? <BarList rows={Object.entries(d.byCategory).sort((a: any, b: any) => b[1] - a[1]).map(([k, v]: any) => ({ label: k[0].toUpperCase() + k.slice(1), value: v }))} fmt={n => money(n)} />
            : <p className="small muted" style={{ margin: 0 }}>No expenses logged for {label}.</p>}</div>
      </div>
      <div className="grid g3 top">
        <Budgets title="Monthly budgets" rows={d.budgets} empty="No monthly budgets set." />
        <Budgets title="Campaign budgets" rows={d.campaignBudgets} empty="No campaigns with a budget." note="All linked expenses to date" />
        <Budgets title="Launch budgets" rows={d.launchBudgets} empty="No launches with a budget." note="All linked expenses to date" />
      </div>
      {d.profit && <div className="card flush"><div className="card-head" style={{ padding: '16px 18px 0' }}><h2>Product profitability · {label}</h2><span className="estimate" style={{ marginRight: 18 }}>estimate</span></div>
        <div className="table-wrap"><table className="t"><thead><tr><th>Product</th><th className="r">Units</th><th className="r">Revenue</th><th className="r">Unit cost</th><th className="r">Product cost</th><th className="r">Gross profit</th><th className="r">Margin</th></tr></thead>
          <tbody>{d.profit.lines.map((l: any) => <tr key={l.title}><td className="strong">{l.title}</td><td className="r num">{l.units}</td><td className="r num">{money(l.revenue)}</td>
            <td className="r num">{l.unitCost != null ? money(l.unitCost, 2) : <span className="muted">not set</span>}</td><td className="r num">{l.cogs != null ? money(l.cogs) : '–'}</td>
            <td className="r num">{l.gross != null ? money(l.gross) : '–'}</td><td className="r num">{l.gross != null && l.revenue ? Math.round(l.gross / l.revenue * 100) + '%' : '–'}</td></tr>)}</tbody></table></div>
        {!d.profit.lines.length && <p className="small muted" style={{ padding: '0 18px 16px' }}>No sales this month.</p>}</div>}
    </>}
  </div>;
}

function Budgets({ title, rows, empty, note }: { title: string; rows: any[]; empty: string; note?: string }) {
  return <div className="card"><div className="card-head"><h2>{title}</h2></div>
    {!rows.length ? <p className="small muted" style={{ margin: 0 }}>{empty}</p> :
      <BarList rows={rows.map(b => ({ label: b.name, value: b.actual, max: Math.max(b.planned, b.actual), over: b.actual > b.planned, sub: `${money(b.actual)} of ${money(b.planned)} · ${b.actual > b.planned ? money(b.actual - b.planned) + ' over' : money(b.planned - b.actual) + ' left'}` }))} fmt={n => money(n)} />}
    {note && rows.length > 0 && <p className="tiny muted" style={{ marginBottom: 0 }}>{note}</p>}</div>;
}
