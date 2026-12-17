import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useSub } from '../nav';
import { COLLECTION_MAP, optionLabel, type Field } from '../../shared/collections';
import { COSTING_BLANK, DEV_PIPELINE, PRODUCT_STATUS, SUPPLIER_KINDS, costing, pricesFrom, scenarioInputs, statusForStage, type CostInputs } from '../../shared/products';
import { api, fmtDate, money, useApi, useSession } from '../lib';
import { useActions } from '../actions';
import { FieldInput, bust, useRecords, type Rec } from '../records';
import { Empty, I, Media, PageHead } from '../ui';

// ─────────────── shared bits ───────────────
export const today = () => new Date().toISOString().slice(0, 10);
export const daysUntil = (d?: string | null) => (d ? Math.round((Date.parse(d) - Date.parse(today())) / 86400000) : null);
export const field = (col: string, key: string): Field => COLLECTION_MAP[col].fields.find(f => f.key === key)!;
export const pctOf = (n: number | null | undefined) => (n == null ? '–' : `${Math.round(n * 100)}%`);
export const STATUS_TONE: Record<string, string> = { concept: 'concept', development: 'dev', sampling: 'sampling', 'ready to launch': 'ready', live: 'live', discontinued: 'off' };
export const productPath = (id: string, view?: string) => `/products/products/${id}${view && view !== 'overview' ? '/' + view : ''}`;

// a quiet status: a small dot and the word, not a coloured badge
export const Dot = ({ s, label }: { s: string; label?: string }) => <span className="pd-status"><i className={'pdot ' + (STATUS_TONE[s] || s.replace(/\s+/g, '-'))} />{label ?? optionLabel(s)}</span>;

export function ProductImage({ src, name, className = '' }: { src?: string | null; name: string; className?: string }) {
  return <div className={'pd-img ' + className}><Media src={src} alt={name} fallback={<span className="pd-img-name">{name}</span>} /></div>;
}

export function Bar({ value, label }: { value: number | null; label?: string }) {
  return <span className="pd-bar" role="progressbar" aria-label={label} aria-valuenow={value == null ? 0 : Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
    <i style={{ width: `${Math.round((value || 0) * 100)}%` }} /></span>;
}

// a short form in a modal: groups of fields from a collection, saved together
export function FormModal({ title, collection, record, groups, defaults, onClose, onSaved, footer }: {
  title: string; collection: string; record?: Rec | null; groups: { title?: string; keys: string[] }[]; defaults?: Record<string, any>;
  onClose: () => void; onSaved: (r: Rec) => void; footer?: ReactNode;
}) {
  const [form, setForm] = useState<Record<string, any>>(() => ({ ...defaults, ...record }));
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const save = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr('');
    const keys = groups.flatMap(g => g.keys);
    const body: Record<string, any> = {};
    for (const k of keys) if (!record || form[k] !== record[k]) body[k] = form[k] ?? null;
    if (!record) for (const [k, v] of Object.entries(defaults || {})) if (!(k in body)) body[k] = v;
    try {
      const r = record ? await api<Rec>(`/records/${collection}/${record.id}`, { method: 'PATCH', body }) : await api<Rec>(`/records/${collection}`, { body });
      bust(collection); onSaved(r); onClose();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return <div className="modal-scrim" onClick={onClose}><form className="modal pd-modal" onClick={e => e.stopPropagation()} onSubmit={save} role="dialog" aria-label={title}>
    <div className="pd-modal-head"><h2>{title}</h2><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>{I.x}</button></div>
    <div className="pd-modal-body">
      {groups.map((g, i) => <fieldset key={i} className="pd-group">{g.title && <legend>{g.title}</legend>}
        <div className="form-grid">{g.keys.map(k => { const f = field(collection, k);
          return <label key={k} className={'field' + (f.type === 'longtext' || f.wide || f.type === 'image' || f.type === 'relations' ? ' wide' : '')}>{f.label}{f.required && ' *'}
            <FieldInput f={f} value={form[k]} onChange={v => setForm(s => ({ ...s, [k]: v }))} />{f.help && <span className="help">{f.help}</span>}</label>; })}</div>
      </fieldset>)}
      {err && <p className="small down">{err}</p>}
    </div>
    <div className="pd-modal-foot">{footer}<span className="spacer" /><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Saving…' : record ? 'Save' : 'Add'}</button></div>
  </form></div>;
}

// a new product: just the essentials, then its page opens
export function NewProduct({ defaults, onClose, onSaved }: { defaults?: Record<string, any>; onClose: () => void; onSaved?: () => void }) {
  const go = useNavigate();
  return <FormModal title="New product" collection="products" defaults={{ status: 'concept', ...defaults }} groups={[{ keys: ['name', 'category', 'status', 'image'] }]}
    onClose={onClose} onSaved={r => { onSaved?.(); go(productPath(r.id)); }} />;
}

export const SUPPLIER_GROUPS = [
  { title: 'Company', keys: ['name', 'kind'] }, { title: 'Contact', keys: ['contact', 'email', 'phone'] },
  { title: 'Costs and terms', keys: ['costs', 'moq', 'lead', 'terms'] }, { title: 'Quotes, documents and notes', keys: ['quotes', 'docs', 'notes'] },
];

export const DISCLAIMER = 'This organises your compliance paperwork. It doesn’t judge whether a product is legally compliant; your safety assessor and Responsible Person do that.';
export const CM_TONE: Record<string, string> = { 'not started': 'todo', 'in progress': 'doing', complete: 'done', 'not applicable': 'na' };
// ─────────────── the section ───────────────
export default function Products() {
  const sub = useSub('products');
  if (!sub) return null; // the bare section address is sent to its first page
  const tab = sub.key;
  return <div className="products">
    <PageHead title={sub.label} />
    {tab === 'products' && <ProductCards />}
    {tab === 'development' && <Development />}
    {tab === 'compliance' && <Compliance />}
    {tab === 'launches' && <Launches />}
    {tab === 'costing' && <Costing />}
    {tab === 'manufacturers' && <Suppliers />}
  </div>;
}

// ─────────────── Products: the hub ───────────────
function ProductCards() {
  const { can } = useSession();
  const { create, version } = useActions();
  const go = useNavigate();
  const { rows, reload } = useRecords('products');
  const sups = useRecords('manufacturers');
  const [filter, setFilter] = useState('all'), [q, setQ] = useState('');
  useEffect(() => { reload(); sups.reload(); }, [version]);
  if (!rows) return <p className="small muted">Loading…</p>;
  const present = PRODUCT_STATUS.filter(s => rows.some(r => r.status === s));
  const shown = rows.filter(r => (filter === 'all' || r.status === filter) && (!q || `${r.name} ${r.category || ''} ${r.sku || ''}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => PRODUCT_STATUS.indexOf(a.status) - PRODUCT_STATUS.indexOf(b.status) || String(a.name).localeCompare(String(b.name)));
  const supName = (id?: string) => sups.rows?.find(s => s.id === id)?.name;
  return <>
    <div className="pd-toolbar">
      {rows.length > 0 && <div className="chips" role="group" aria-label="Status">
        <button className={'chip' + (filter === 'all' ? ' on' : '')} onClick={() => setFilter('all')}>All {rows.length}</button>
        {present.map(s => <button key={s} className={'chip' + (filter === s ? ' on' : '')} onClick={() => setFilter(s)}>{optionLabel(s)} {rows.filter(r => r.status === s).length}</button>)}
      </div>}
      <span className="spacer" />
      {rows.length > 6 && <input className="input pd-search" placeholder="Search products" value={q} onChange={e => setQ(e.target.value)} aria-label="Search products" />}
      {can('products', 'create') && <button className="btn" onClick={() => create('products')}>{I.plus} New product</button>}
    </div>
    {!rows.length ? <div className="pd-empty"><Empty title="Your products live here">Add your first product: a name and a picture is enough to start. Development notes, packaging, compliance and the launch all hang off it.</Empty></div>
      : !shown.length ? <p className="small muted">Nothing matches.</p>
      : <div className="pc-grid">{shown.map(p => <button key={p.id} className="pc-card" onClick={() => go(productPath(p.id))}>
        <ProductImage src={p.image} name={p.name} />
        <span className="pc-meta">
          {p.category && <span className="pd-eyebrow">{p.category}</span>}
          <span className="pc-name">{p.name}</span>
          <span className="pc-line"><Dot s={p.status} /><span className="pc-price">{p.rrp ? money(p.rrp, 2) : ''}</span></span>
          {supName(p.manufacturer) && <span className="pc-maker">{supName(p.manufacturer)}</span>}
        </span>
      </button>)}</div>}
  </>;
}

// ─────────────── Development: the pipeline ───────────────
function Development() {
  const { version } = useActions();
  const { can, toast } = useSession();
  const go = useNavigate();
  const list = useApi<any[]>('/products/pipeline', [version]);
  const [over, setOver] = useState<string | null>(null);
  if (!list.data) return <p className="small muted">Loading…</p>;
  const move = async (id: string, stage: string) => {
    const p = list.data!.find(x => x.id === id); if (!p || p.dev_stage === stage) return;
    list.setData(list.data!.map(x => x.id === id ? { ...x, dev_stage: stage } : x));
    try { await api(`/records/products/${id}`, { method: 'PATCH', body: { dev_stage: stage, status: statusForStage(stage, p.status) } }); bust('products'); list.reload(); }
    catch (e: any) { toast(e.message); list.reload(); }
  };
  const canMove = can('products', 'edit');
  return <>
    <p className="pd-intro">Products still in the works, by stage. Drag one along as it moves; notes, samples and conversations live on the product itself.</p>
    {!list.data.length ? <div className="pd-empty"><Empty title="Nothing in development">New products appear here until they’re live.</Empty></div>
      : <div className="dp-board">{DEV_PIPELINE.map(s => { const items = list.data!.filter(p => p.dev_stage === s);
        return <section key={s} className={'dp-col' + (over === s ? ' over' : '')} aria-label={optionLabel(s)}
          onDragOver={e => { if (canMove) { e.preventDefault(); setOver(s); } }} onDragLeave={() => setOver(null)}
          onDrop={e => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData('text/plain'); if (id) move(id, s); }}>
          <h2>{optionLabel(s)} <span className="muted">{items.length || ''}</span></h2>
          {items.map(p => <article key={p.id} className="dp-card" draggable={canMove} onDragStart={e => e.dataTransfer.setData('text/plain', p.id)} onClick={() => go(productPath(p.id, 'development'))}>
            <div className="dp-card-top"><ProductImage src={p.image} name={p.name} className="dp-thumb" /><div><div className="strong">{p.name}</div>{p.manufacturer && <div className="tiny soft">{p.manufacturer}</div>}</div></div>
            {p.latest && <p className="dp-latest"><span className="tiny muted">{fmtDate(p.latest.date)}</span> {p.latest.text.length > 110 ? p.latest.text.slice(0, 110) + '…' : p.latest.text}</p>}
            {(p.samples > 0 || p.feedback > 0) && <div className="tiny soft">{[p.samples && `${p.samples} sample request${p.samples > 1 ? 's' : ''}`, p.feedback && `${p.feedback} feedback`].filter(Boolean).join(' · ')}</div>}
          </article>)}
        </section>; })}</div>}
  </>;
}

// ─────────────── Compliance: progress across products ───────────────
function Compliance() {
  const { version } = useActions();
  const go = useNavigate();
  const o = useApi<{ rows: any[]; reviews: any[] }>('/products/compliance', [version]);
  if (!o.data) return <p className="small muted">Loading…</p>;
  const { rows, reviews } = o.data;
  return <div className="pd-narrow wide">
    <p className="notice">{DISCLAIMER}</p>
    {!rows.length ? <div className="pd-empty"><Empty title="Add a product first">Each product gets its own checklist: CPSR, PIF, label approval, INCI list, stability and compatibility testing.</Empty></div> : <>
      <div className="cm-legend tiny soft"><span><i className="cm-dot done" /> Complete</span><span><i className="cm-dot doing" /> In progress</span><span><i className="cm-dot todo" /> Not started</span><span><i className="cm-dot na" /> Not applicable</span></div>
      <ul className="cm-rows">{rows.map(r => <li key={r.id}><button onClick={() => go(productPath(r.id, 'compliance'))}>
        <ProductImage src={r.image} name={r.name} className="cm-thumb" />
        <span className="cm-name"><span className="strong">{r.name}</span><span className="tiny soft">{r.done} of {r.total} complete</span></span>
        <Bar value={r.progress} label={`${r.name} compliance`} />
        <span className="cm-dots">{r.items.filter((i: any) => i.core).map((i: any) => <i key={i.type} className={'cm-dot ' + CM_TONE[i.status] + (i.overdue ? ' late' : '')} title={`${i.label}: ${optionLabel(i.status)}`} />)}</span>
      </button></li>)}</ul>
      <section className="pd-block"><div className="pd-block-head"><h2>Coming up for review</h2></div>
        {!reviews.length ? <p className="muted small">No review dates in the next 60 days.</p> : <ul className="pd-plain">{reviews.map(r =>
          <li key={r.product + r.type + r.review} className="cm-review"><button className="btn link sm" onClick={() => go(productPath(r.product, 'compliance'))}>{r.label} · {r.productName}</button>
            <span className={'small ' + (r.overdue ? 'down' : 'soft')}>{r.overdue ? 'Overdue · ' : ''}{fmtDate(r.review)}</span></li>)}</ul>}
      </section>
    </>}
  </div>;
}

// ─────────────── Launches ───────────────
function Launches() {
  const { version, open } = useActions();
  const { can } = useSession();
  const go = useNavigate();
  const ls = useApi<any[]>('/products/launches', [version]);
  const [planning, setPlanning] = useState(false);
  if (!ls.data) return <p className="small muted">Loading…</p>;
  const past = ls.data.filter(l => l.status === 'launched' || (l.target && l.target < today()));
  const upcoming = ls.data.filter(l => !past.includes(l));
  const row = (l: any) => { const d = l.target ? new Date(l.target + 'T00:00:00') : null; const days = daysUntil(l.target);
    return <li key={l.id}><button onClick={() => l.product ? go(productPath(l.product, 'launch')) : open('launches', l.id)}>
      <span className="ln-date">{d ? <><b>{d.getDate()}</b><span>{d.toLocaleDateString('en-GB', { month: 'short' })}</span></> : '–'}</span>
      <ProductImage src={l.image} name={l.productName || l.name} className="cm-thumb" />
      <span className="ln-name"><span className="strong">{l.productName || l.name}</span>
        <span className="tiny soft">{l.status === 'launched' ? 'Launched' : days == null ? '' : days > 0 ? `in ${days} days` : days === 0 ? 'today' : `${-days} days ago`}{l.next ? ` · next: ${l.next.title}` : ''}</span></span>
      {l.progress.total > 0 ? <span className="ln-prog"><Bar value={l.progress.progress} label={`${l.productName || l.name} launch progress`} /><span className="tiny soft">{l.progress.done}/{l.progress.total}</span></span> : <span />}
    </button></li>; };
  return <>
    <div className="pd-toolbar"><p className="pd-intro" style={{ margin: 0 }}>Set a date and the launch tasks appear in the Planner, dated backwards from launch day. Move the date and they move too.</p><span className="spacer" />
      {can('products', 'create') && <button className="btn" onClick={() => setPlanning(true)}>{I.plus} Plan a launch</button>}</div>
    {!upcoming.length ? <div className="pd-empty"><Empty title="No launches coming up">Plan one from here or from a product’s Launch tab.</Empty></div> : <ul className="ln-rows">{upcoming.map(row)}</ul>}
    {past.length > 0 && <details className="pd-more"><summary>Past launches · {past.length}</summary><ul className="ln-rows">{[...past].reverse().map(row)}</ul></details>}
    {planning && <PlanLaunch onClose={() => setPlanning(false)} onSaved={productId => productId ? go(productPath(productId, 'launch')) : ls.reload()} />}
  </>;
}
function PlanLaunch({ onClose, onSaved }: { onClose: () => void; onSaved: (productId: string | null) => void }) {
  const { toast } = useSession();
  const products = useRecords('products');
  const [product, setProduct] = useState(''), [date, setDate] = useState('');
  useEffect(() => { products.reload(); }, []);
  const chosen = products.rows?.find(p => p.id === product);
  useEffect(() => { if (chosen?.launch_date && !date) setDate(chosen.launch_date); }, [product]);
  return <div className="modal-scrim" onClick={onClose}><form className="modal pd-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="Plan a launch" onSubmit={async e => {
    e.preventDefault(); if (!chosen || !date) return;
    try { await api('/records/launches', { body: { name: `${chosen.name} launch`, product: chosen.id, target: date, status: 'planning' } }); bust('launches'); toast('Launch planned, tasks added to the Planner'); onClose(); onSaved(chosen.id); }
    catch (x: any) { toast(x.message); }
  }}>
    <div className="pd-modal-head"><h2>Plan a launch</h2><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>{I.x}</button></div>
    <div className="pd-modal-body"><div className="form-grid">
      <label className="field">Product<select className="select input" value={product} onChange={e => setProduct(e.target.value)} required><option value="">Choose…</option>
        {(products.rows || []).filter(p => p.status !== 'discontinued').map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label className="field">Launch date<input className="input" type="date" value={date} onChange={e => setDate(e.target.value)} required /></label>
    </div><p className="pd-note">Nine tasks go into the Planner: finalise formulation, approve packaging, product photography, website listing, gifting and PR, email, SMS, social content and launch day.</p></div>
    <div className="pd-modal-foot"><span className="spacer" /><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={!product || !date}>Plan the launch</button></div>
  </form></div>;
}

// ─────────────── Costing: the calculator ───────────────
type Scenario = Rec & { c: CostInputs };
function Costing() {
  const { toast, can } = useSession();
  const [params, setParams] = useSearchParams();
  const scenarios = useRecords('costings'), products = useRecords('products');
  const [c, setC] = useState<CostInputs>(COSTING_BLANK);
  const [name, setName] = useState(''); const [product, setProduct] = useState(params.get('product') || '');
  const [loaded, setLoaded] = useState<string | null>(null);
  const [compare, setCompare] = useState<string[]>([]);
  const r = useMemo(() => costing(c), [c]);
  const saved: Scenario[] = useMemo(() => (scenarios.rows || []).map(s => ({ ...s, c: scenarioInputs(s.inputs) })), [scenarios.rows]);
  const load = (s: Scenario) => { setC(s.c); setName(s.name); setProduct(s.product || ''); setLoaded(s.id); };
  // a link from a product opens its scenario
  useEffect(() => {
    const id = params.get('scenario'); const s = id && saved.find(x => x.id === id);
    if (s && loaded !== s.id) load(s);
  }, [saved]);
  const num = (k: keyof CostInputs, label: string, help?: string, step = 0.01) => <label className="field">{label}
    <input className="input num" type="number" step={step} min="0" inputMode="decimal" value={c[k] as number} onChange={e => setC(s => ({ ...s, [k]: Number(e.target.value) }))} />{help && <span className="help">{help}</span>}</label>;
  const current = saved.find(s => s.id === loaded) || null;
  const prod = products.rows?.find(p => p.id === product) || null;
  const inUse = !!(prod && loaded && prod.costing === loaded);
  const save = async (asNew: boolean) => {
    if (!name) { toast('Name the scenario first'); return null; }
    const body = { name, product: product || null, inputs: JSON.stringify(c) };
    const s = current && !asNew ? await api<Rec>(`/records/costings/${current.id}`, { method: 'PATCH', body }) : await api<Rec>('/records/costings', { body });
    toast(current && !asNew ? 'Scenario updated' : 'Scenario saved'); setLoaded(s.id); setParams(product ? { product, scenario: s.id } : {}, { replace: true }); scenarios.reload();
    return s.id as string;
  };
  const useOnProduct = async () => {
    if (!product) return;
    const id = await save(false);   // saves the loaded scenario, or this one as a new scenario
    if (!id) return;
    await api(`/records/products/${product}`, { method: 'PATCH', body: pricesFrom(c, id) }); bust('products'); products.reload();
    toast(`Prices and landed cost now on ${prod?.name || 'the product'}`);
  };
  const tone = (m: number, good: number, ok: number) => m >= good ? 'up' : m >= ok ? '' : 'down';
  const cmp = saved.filter(s => compare.includes(s.id));
  const groups = [...(products.rows || []).filter(p => saved.some(s => s.product === p.id)).map(p => ({ key: p.id, label: p.name, inUse: p.costing as string | undefined })),
    ...(saved.some(s => !s.product || !products.rows?.some(p => p.id === s.product)) ? [{ key: '', label: 'Not linked to a product', inUse: undefined }] : [])];
  const inGroup = (g: string) => saved.filter(s => g ? s.product === g : !s.product || !products.rows?.some(p => p.id === s.product));
  return <div className="stack" style={{ gap: 16 }}>
    <div className="grid g2 top">
      <div className="card">
        <div className="card-head"><h2>Costs per unit (£)</h2><button className="btn ghost sm" onClick={() => { setC(COSTING_BLANK); setLoaded(null); setName(''); }}>Clear</button></div>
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
        {can('products', 'create') && <div className="card cs-save"><div className="card-head"><h2>{current ? 'Scenario' : 'Save'}</h2>
          {current && <span className="small soft">{inUse ? <span className="cs-inuse">{I.check} In use on {prod?.name}</span> : 'Loaded'}</span>}</div>
          <div className="form-grid">
            <label className="field">Scenario name<input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Good Gloss at £34" /></label>
            <label className="field">Product<select className="select input" value={product} onChange={e => setProduct(e.target.value)}><option value="">–</option>{(products.rows || []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            {current ? <><button className="btn" onClick={() => save(false)}>Save changes</button><button className="btn ghost" onClick={() => save(true)}>Save as new</button></>
              : <button className="btn" onClick={() => save(true)}>Save scenario</button>}
            <button className="btn ghost" disabled={!product} onClick={useOnProduct}>Use these prices on the product</button></div>
          <p className="tiny muted" style={{ marginBottom: 0 }}>Using a scenario saves it and puts its retail, wholesale and landed cost on the product, so Finance and the product page use the same figures.</p>
        </div>}
      </div>
    </div>
    <div className="card"><div className="card-head"><h2>Saved scenarios</h2><span className="small muted">Tick two or more to compare</span></div>
      {!saved.length ? <p className="small muted" style={{ margin: 0 }}>Nothing saved yet. Save a few versions (different manufacturers, prices, order sizes) to compare them side by side.</p>
        : groups.map(g => <div key={g.key} className="cs-group"><h3>{g.label}</h3>{inGroup(g.key).map(s => <div key={s.id} className={'list-item cs-row' + (loaded === s.id ? ' on' : '')}>
          <input type="checkbox" className="tick" style={{ borderRadius: 4 }} checked={compare.includes(s.id)} onChange={e => setCompare(x => e.target.checked ? [...x, s.id] : x.filter(y => y !== s.id))} aria-label={`Compare ${s.name}`} />
          <span className="li-title" style={{ flex: 1 }}>{s.name}{g.inUse === s.id && <span className="cs-inuse">· in use</span>}</span>
          <span className="small muted">{money(s.c.manufacturing, 2)} to make · {money(s.c.retail, 2)} · {Math.round(costing(s.c).grossMargin * 100)}% margin</span>
          <button className="btn ghost sm" onClick={() => { load(s); setParams(s.product ? { product: s.product, scenario: s.id } : {}, { replace: true }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Load</button></div>)}</div>)}
      {cmp.length > 1 && <div className="table-wrap" style={{ marginTop: 14 }}><table className="t cs-compare"><thead><tr><th /> {cmp.map(s => <th key={s.id} className="r">{s.name}</th>)}</tr></thead><tbody>
        {([['Manufacturing', (x: CostInputs) => money(x.manufacturing, 2)], ['Packaging', (x: CostInputs) => money(x.packaging, 2)], ['Freight + duties', (x: CostInputs) => money(x.freight + x.duties, 2)],
          ['Landed cost', (x: CostInputs) => money(costing(x).landed, 2)], ['Retail (inc VAT)', (x: CostInputs) => money(x.retail, 2)], ['Wholesale (ex VAT)', (x: CostInputs) => x.wholesale ? money(x.wholesale, 2) : '–'],
          ['Gross margin', (x: CostInputs) => `${Math.round(costing(x).grossMargin * 100)}%`], ['Contribution / unit', (x: CostInputs) => money(costing(x).contribution, 2)],
          ['Contribution margin', (x: CostInputs) => `${Math.round(costing(x).contributionMargin * 100)}%`], ['Wholesale margin', (x: CostInputs) => x.wholesale ? `${Math.round(costing(x).wholesaleMargin * 100)}%` : '–'],
          ['Break-even', (x: CostInputs) => costing(x).breakEven?.toLocaleString('en-GB') ?? '–']] as [string, (x: CostInputs) => string][]).map(([l, f]) =>
          <tr key={l}><td className="soft">{l}</td>{cmp.map(s => <td key={s.id} className="r num">{f(s.c)}</td>)}</tr>)}
      </tbody></table></div>}
    </div>
  </div>;
}

// ─────────────── Manufacturers & suppliers: a simple directory ───────────────
function Suppliers() {
  const { version, bump } = useActions();
  const { can } = useSession();
  const go = useNavigate();
  const list = useApi<any[]>('/products/suppliers', [version]);
  const [kind, setKind] = useState('all'), [adding, setAdding] = useState(false);
  if (!list.data) return <p className="small muted">Loading…</p>;
  const present = SUPPLIER_KINDS.filter(k => list.data!.some(s => s.kind === k));
  const shown = list.data.filter(s => kind === 'all' || s.kind === kind);
  return <>
    <div className="pd-toolbar">
      {present.length > 1 && <div className="chips"><button className={'chip' + (kind === 'all' ? ' on' : '')} onClick={() => setKind('all')}>All</button>
        {present.map(k => <button key={k} className={'chip' + (kind === k ? ' on' : '')} onClick={() => setKind(k)}>{optionLabel(k)}s</button>)}</div>}
      <span className="spacer" />
      {can('products', 'create') && <button className="btn" onClick={() => setAdding(true)}>{I.plus} Add supplier</button>}
    </div>
    {!list.data.length ? <div className="pd-empty"><Empty title="No suppliers yet">Keep manufacturers, packaging and raw material suppliers here: contacts, MOQs, lead times, terms and quotes.</Empty></div>
      : <ul className="sp-rows">{shown.map(s => <li key={s.id}><button onClick={() => go(`/products/manufacturers/${s.id}`)}>
        <span className="sp-name"><span className="strong">{s.name}</span><span className="tiny soft">{[s.kind && optionLabel(s.kind), s.contact].filter(Boolean).join(' · ')}</span></span>
        <span className="sp-terms small soft">{[s.moq && `MOQ ${s.moq}`, s.lead && `${s.lead} lead time`].filter(Boolean).join(' · ')}</span>
        <span className="sp-products">{s.products.slice(0, 4).map((p: any) => <ProductImage key={p.id} src={p.image} name={p.name} className="sp-thumb" />)}
          <span className="tiny soft">{s.products.length ? `${s.products.length} product${s.products.length > 1 ? 's' : ''}` : ''}</span></span>
        {I.right}</button></li>)}</ul>}
    {adding && <FormModal title="Add supplier" collection="manufacturers" groups={SUPPLIER_GROUPS} defaults={{ kind: 'manufacturer' }} onClose={() => setAdding(false)}
      onSaved={r => { bump(); go(`/products/manufacturers/${r.id}`); }} />}
  </>;
}
