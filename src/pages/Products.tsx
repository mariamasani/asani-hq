import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { COMPLIANCE_TYPES } from '../../shared/collections';
import { api, fmtDate, money, useSession } from '../lib';
import { useActions } from '../actions';
import { CollectionView, RecordBoard, useRecords, type Rec } from '../records';
import { Empty, I, Status, Tabs, embedUrl } from '../ui';

export default function Products() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'products';
  return <>
    <div className="page-head"><div><div className="eyebrow">Products</div><h1>From concept to counter</h1>
      <p>Products, manufacturers, development, compliance paperwork, costing and launches.</p></div></div>
    <Tabs value={tab} onChange={t => setParams({ tab: t })} items={[
      { key: 'products', label: 'Products' }, { key: 'development', label: 'Development' }, { key: 'compliance', label: 'Compliance' },
      { key: 'launches', label: 'Launches' }, { key: 'costing', label: 'Costing' }, { key: 'manufacturers', label: 'Manufacturers' },
    ]} />
    {tab === 'products' && <ProductCards />}
    {tab === 'development' && <Development />}
    {tab === 'compliance' && <Compliance />}
    {tab === 'launches' && <CollectionView collection="launches" defaults={{ status: 'planning' }}
      intro="Set a target date and the launch tasks (production, photography, website, gifting, email/SMS, content) appear in the Planner, dated backwards from launch day. Move the date and they move too." />}
    {tab === 'costing' && <Costing />}
    {tab === 'manufacturers' && <CollectionView collection="manufacturers" intro="Contacts, costs, MOQs, lead times, terms and quotes. Open one to see the products linked to it." />}
  </>;
}

function ProductCards() {
  const { can } = useSession();
  const { open, create, version } = useActions();
  const { rows, reload } = useRecords('products');
  useEffect(() => { reload(); }, [version]);
  return <>
    <div className="row" style={{ marginBottom: 14 }}><span className="spacer" />{can('products', 'create') && <button className="btn" onClick={() => create('products', { status: 'concept' })}>{I.plus} New product</button>}</div>
    {!rows ? <p className="small muted">Loading…</p> : !rows.length ? <div className="card"><Empty title="No products yet">Add Good Gloss to start.</Empty></div> :
      <div className="grid g4">{rows.map(p => {
        const ex = p.rrp ? p.rrp / 1.2 : null, m = ex && p.unit_cost ? (ex - p.unit_cost) / ex : null;
        const img = p.image && !embedUrl(p.image) ? p.image : null;
        return <div key={p.id} className="card flush" style={{ cursor: 'pointer' }} onClick={() => open('products', p.id)}>
          <div style={{ aspectRatio: '1', background: img ? `center / cover url("${img}")` : 'var(--powder-50)', display: 'grid', placeItems: 'center', borderBottom: '1px solid var(--line-2)' }}>
            {!img && <span className="display" style={{ fontSize: 28, fontStyle: 'italic', color: 'var(--gold-deep)' }}>{p.name}</span>}</div>
          <div style={{ padding: 14 }}>
            <div className="row nowrap" style={{ justifyContent: 'space-between' }}><span className="strong">{p.name}</span><Status v={p.status} /></div>
            <div className="small muted">{[p.category, p.size].filter(Boolean).join(' · ') || '–'}</div>
            <div className="row small" style={{ marginTop: 10, gap: 14 }}><span>RRP <b>{money(p.rrp, 2)}</b></span><span>Cost <b>{money(p.unit_cost, 2)}</b></span>{m != null && <span>Margin <b>{Math.round(m * 100)}%</b></span>}</div>
          </div></div>;
      })}</div>}
  </>;
}

function Development() {
  const { open, version } = useActions();
  const { rows, reload } = useRecords('products');
  useEffect(() => { reload(); }, [version]);
  return <>
    <p className="small soft" style={{ marginTop: 0 }}>Drag a product along as it moves from concept to delivery. Notes, quotes and sample feedback go on the product or its manufacturer.</p>
    {!rows ? <p className="small muted">Loading…</p> : <RecordBoard collection="products" rows={rows.filter(r => r.status !== 'discontinued')} onOpen={r => open('products', r.id)} onMoved={reload}
      render={r => <div className="small muted">{r.launch_date ? `Launch ${fmtDate(r.launch_date)}` : r.category || ''}</div>} />}
  </>;
}

function Compliance() {
  const { can } = useSession();
  const { open, create, version } = useActions();
  const products = useRecords('products'), docs = useRecords('compliance');
  useEffect(() => { products.reload(); docs.reload(); }, [version]);
  if (!products.rows || !docs.rows) return <p className="small muted">Loading…</p>;
  const list = products.rows.filter(p => p.status !== 'discontinued');
  const today = new Date().toISOString().slice(0, 10), soon = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  const find = (p: string, t: string) => docs.rows!.find(d => d.product === p && d.type === t);
  const due = docs.rows.filter(d => d.review && d.review <= soon && d.status !== 'not applicable').sort((a, b) => a.review.localeCompare(b.review));
  return <div className="stack" style={{ gap: 16 }}>
    <div className="notice">This organises your compliance paperwork. It doesn’t judge whether a product is legally compliant; your safety assessor and Responsible Person do that.</div>
    {!list.length ? <div className="card"><Empty title="Add a product first">Each product gets its own compliance checklist.</Empty></div> : <div className="card flush"><div className="table-wrap"><table className="t">
      <thead><tr><th>Product</th><th>In place</th>{COMPLIANCE_TYPES.map(t => <th key={t} style={{ whiteSpace: 'normal', minWidth: 92, fontSize: 10.5 }}>{t}</th>)}</tr></thead>
      <tbody>{list.map(p => {
        const relevant = COMPLIANCE_TYPES.filter(t => find(p.id, t)?.status !== 'not applicable');
        const ok = relevant.filter(t => find(p.id, t)?.status === 'in place').length;
        return <tr key={p.id}><td className="strong">{p.name}</td><td className="num small">{ok} / {relevant.length}</td>
          {COMPLIANCE_TYPES.map(t => { const d = find(p.id, t); const late = d?.review && d.review < today;
            return <td key={t} style={{ cursor: 'pointer' }} onClick={() => d ? open('compliance', d.id) : can('products', 'create') && create('compliance', { product: p.id, type: t, status: 'missing' })}>
              {d ? <span className={'badge ' + (late ? 'bad' : d.status === 'in place' ? 'good' : d.status === 'missing' ? 'bad' : d.status === 'not applicable' ? '' : 'gold')}>{late ? 'review' : d.status === 'not applicable' ? 'n/a' : d.status}</span>
                : <span className="tiny muted">+ add</span>}</td>; })}</tr>;
      })}</tbody></table></div></div>}
    <div className="card"><div className="card-head"><h2>Review dates in the next 60 days</h2></div>
      {!due.length ? <p className="small muted" style={{ margin: 0 }}>Nothing due for review.</p> : due.map(d => <div key={d.id} className="list-item click" onClick={() => open('compliance', d.id)}>
        <span className="li-title" style={{ flex: 1 }}>{d.type} · {list.find(p => p.id === d.product)?.name || ''}</span><span className={'small ' + (d.review < today ? 'down' : 'muted')}>{fmtDate(d.review)}</span></div>)}</div>
  </div>;
}

// ── costing ──
const BLANK = { manufacturing: 0, packaging: 0, freight: 0, duties: 0, fulfilment: 0, feePct: 1.5, feeFixed: 0.25, other: 0, retail: 0, wholesale: 0, vat: true, fixed: 0, unitsPerOrder: 1.3 };
type C = typeof BLANK;
function calc(c: C) {
  const landed = c.manufacturing + c.packaging + c.freight + c.duties;
  const net = c.vat ? c.retail / 1.2 : c.retail;
  const fees = c.retail * c.feePct / 100 + c.feeFixed / Math.max(1, c.unitsPerOrder);
  const fulfil = c.fulfilment / Math.max(1, c.unitsPerOrder);
  const gross = net - landed;
  const contribution = gross - fees - fulfil - c.other;
  const wholesaleProfit = c.wholesale - landed;
  return { landed, net, fees, fulfil, gross, grossMargin: net ? gross / net : 0, contribution, contributionMargin: net ? contribution / net : 0,
    wholesaleProfit, wholesaleMargin: c.wholesale ? wholesaleProfit / c.wholesale : 0, breakEven: contribution > 0 ? Math.ceil(c.fixed / contribution) : null };
}

function Costing() {
  const { toast, can } = useSession();
  const scenarios = useRecords('costings'), products = useRecords('products');
  const [c, setC] = useState<C>(BLANK);
  const [name, setName] = useState(''); const [product, setProduct] = useState('');
  const [compare, setCompare] = useState<string[]>([]);
  const r = useMemo(() => calc(c), [c]);
  const num = (k: keyof C, label: string, help?: string, step = 0.01) => <label className="field">{label}
    <input className="input num" type="number" step={step} min="0" inputMode="decimal" value={c[k] as number} onChange={e => setC(s => ({ ...s, [k]: Number(e.target.value) }))} />{help && <span className="help">{help}</span>}</label>;
  const save = async () => {
    if (!name) return toast('Name the scenario first');
    await api('/records/costings', { body: { name, product: product || null, inputs: JSON.stringify(c) } }); toast('Scenario saved'); scenarios.reload();
  };
  const toProduct = async () => { if (!product) return; await api(`/records/products/${product}`, { method: 'PATCH', body: { rrp: c.retail || null, wholesale: c.wholesale || null, unit_cost: Math.round(r.landed * 100) / 100 } }); toast('Prices and landed cost saved to the product'); };
  const tone = (m: number, good: number, ok: number) => m >= good ? 'up' : m >= ok ? '' : 'down';
  const saved: any[] = (scenarios.rows || []).map(s => ({ ...s, c: { ...BLANK, ...JSON.parse(s.inputs || '{}') } as C }));
  const cmp = saved.filter(s => compare.includes(s.id));
  return <div className="stack" style={{ gap: 16 }}>
    <div className="grid g2 top">
      <div className="card">
        <div className="card-head"><h2>Costs per unit (£)</h2><button className="btn ghost sm" onClick={() => setC(BLANK)}>Clear</button></div>
        <div className="form-grid">
          {num('manufacturing', 'Manufacturing cost')}{num('packaging', 'Packaging', 'If not included above')}
          {num('freight', 'Freight + shipping in')}{num('duties', 'Duties + customs')}
          {num('fulfilment', 'Fulfilment per order', 'Pick, pack and postage you pay')}{num('unitsPerOrder', 'Units per order', 'Spreads per-order costs', 0.1)}
          {num('feePct', 'Payment fee %', 'Check your Shopify plan', 0.1)}{num('feeFixed', 'Payment fee per order')}
          {num('other', 'Other per unit', 'e.g. your £1 charity donation')}{num('fixed', 'One-off costs to recover', 'CPSR, testing, moulds, shoot…', 1)}
        </div>
        <div className="hr" />
        <div className="form-grid">
          {num('retail', 'Retail price (inc VAT)', undefined, 0.5)}{num('wholesale', 'Wholesale price (ex VAT)', undefined, 0.5)}
          <label className="check wide"><input type="checkbox" checked={c.vat} onChange={e => setC({ ...c, vat: e.target.checked })} />VAT registered (20% comes off the retail price)</label>
        </div>
      </div>
      <div className="stack" style={{ gap: 16 }}>
        <div className="card">
          {[['Landed cost per unit', money(r.landed, 2), ''], ['Net retail price (ex VAT)', money(r.net, 2), ''], ['Gross profit per unit', money(r.gross, 2), ''],
            ['Gross margin', `${Math.round(r.grossMargin * 100)}%`, tone(r.grossMargin, .7, .6)], ['Contribution per unit', money(r.contribution, 2), ''],
            ['Contribution margin', `${Math.round(r.contributionMargin * 100)}%`, tone(r.contributionMargin, .5, .35)],
            ['Wholesale profit per unit', money(r.wholesaleProfit, 2), ''], ['Wholesale margin', c.wholesale ? `${Math.round(r.wholesaleMargin * 100)}%` : '–', tone(r.wholesaleMargin, .5, .35)],
            ['Break-even quantity', r.breakEven != null ? `${r.breakEven.toLocaleString('en-GB')} units` : c.fixed ? 'Never at this price' : '–', r.breakEven == null && c.fixed ? 'down' : '']].map(([l, v, t]) =>
            <div key={l} className="list-item"><span style={{ flex: 1 }} className="soft">{l}</span><b className={'num ' + t}>{v}</b></div>)}
          <p className="tiny muted" style={{ marginBottom: 0 }}>Contribution is what’s left per unit sold online after landed cost, payment fees, fulfilment and other per-unit costs. Break-even divides one-off costs by that.</p>
        </div>
        {can('products', 'create') && <div className="card"><div className="card-head"><h2>Save</h2></div>
          <div className="form-grid">
            <label className="field">Scenario name<input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Good Gloss at £34" /></label>
            <label className="field">Product<select className="select input" value={product} onChange={e => setProduct(e.target.value)}><option value="">–</option>{(products.rows || []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          </div>
          <div className="row" style={{ marginTop: 12 }}><button className="btn" onClick={save}>Save scenario</button>
            <button className="btn ghost" disabled={!product} onClick={toProduct}>Use these prices on the product</button></div></div>}
      </div>
    </div>
    <div className="card"><div className="card-head"><h2>Saved scenarios</h2><span className="small muted">Tick two or more to compare</span></div>
      {!saved.length ? <p className="small muted" style={{ margin: 0 }}>Nothing saved yet.</p> : saved.map(s => <div key={s.id} className="list-item" style={{ alignItems: 'center' }}>
        <input type="checkbox" className="tick" style={{ borderRadius: 4 }} checked={compare.includes(s.id)} onChange={e => setCompare(x => e.target.checked ? [...x, s.id] : x.filter(y => y !== s.id))} aria-label="Compare" />
        <span className="li-title" style={{ flex: 1 }}>{s.name}</span><span className="small muted">{money(s.c.retail, 2)} · {Math.round(calc(s.c).grossMargin * 100)}% margin</span>
        <button className="btn ghost sm" onClick={() => { setC(s.c); setName(s.name); setProduct(s.product || ''); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Load</button></div>)}
      {cmp.length > 1 && <div className="table-wrap" style={{ marginTop: 14 }}><table className="t"><thead><tr><th /> {cmp.map(s => <th key={s.id} className="r">{s.name}</th>)}</tr></thead><tbody>
        {([['Retail (inc VAT)', (x: C) => money(x.retail, 2)], ['Landed cost', (x: C) => money(calc(x).landed, 2)], ['Gross margin', (x: C) => `${Math.round(calc(x).grossMargin * 100)}%`],
          ['Contribution / unit', (x: C) => money(calc(x).contribution, 2)], ['Wholesale margin', (x: C) => x.wholesale ? `${Math.round(calc(x).wholesaleMargin * 100)}%` : '–'],
          ['Break-even', (x: C) => calc(x).breakEven?.toLocaleString('en-GB') ?? '–']] as [string, (x: C) => string][]).map(([l, f]) =>
          <tr key={l}><td className="soft">{l}</td>{cmp.map(s => <td key={s.id} className="r num">{f(s.c)}</td>)}</tr>)}
      </tbody></table></div>}
    </div>
  </div>;
}
