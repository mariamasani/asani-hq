// A product's own page (overview, development, packaging, documents, launch) and a supplier's page.
// Everything stays a record of its own: compliance documents, launch plans, Planner tasks, scenarios and suppliers are linked, not copied.
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { optionLabel } from '../../shared/collections';
import { COMPLIANCE_OTHER, COMPLIANCE_STATUS, DEV_PIPELINE, LOG_KINDS, PRODUCT_STATUS, REVIEW_CRITERIA, VERDICTS, costing, logKind, logVersions, scenarioInputs, sortLog, stageAfterEntry, statusForStage, type LogEntry, type LogFile, type DocFolder } from '../../shared/products';
import { api, fmtDate, money, useApi, useSession } from '../lib';
import { useActions } from '../actions';
import { FieldInput, bust, useRecords, type Rec } from '../records';
import { Empty, I, MoreMenu, Tabs } from '../ui';
import { RichArea, RichText } from '../rich';
import { Bar, FormModal, ProductImage, STATUS_TONE, SUPPLIER_GROUPS, daysUntil, field, pctOf, productPath, today } from './Products';

// ─────────────── a product's own page ───────────────
type Workspace = {
  product: Rec; suppliers: Rec[]; documents: { count: number; folders: DocFolder[] };
  launches: any[]; launch: any | null; launchDate: string | null; costings: Rec[]; canTasks: boolean;
};
const VIEWS = [{ key: 'overview', label: 'Overview' }, { key: 'development', label: 'Development' }, { key: 'packaging', label: 'Packaging' },
  { key: 'documents', label: 'Documents' }, { key: 'launch', label: 'Launch' }] as const;
type View = typeof VIEWS[number]['key'];
type PCtx = { w: Workspace; p: Rec; canEdit: boolean; patch: (body: Record<string, any>, msg?: string) => Promise<void>; reload: () => void; go: (v: View) => void };

export function ProductPage() {
  const { id = '', view: raw } = useParams();
  const want = raw === 'compliance' ? 'documents' : raw;   // old links to the Compliance tab
  const view: View = VIEWS.some(v => v.key === want) ? want as View : 'overview';
  const nav = useNavigate();
  const { can, toast } = useSession();
  const { version, bump } = useActions();
  const ws = useApi<Workspace>(`/products/${id}/workspace`, [version]);
  const [editing, setEditing] = useState(false);
  const w = ws.data;
  const back = <Link to="/products/products" className="back-link">{I.left} Products</Link>;
  if (ws.error) return <div className="products">{back}<Empty title="Product not found">{ws.error}</Empty></div>;
  if (!w) return <div className="products">{back}<p className="small muted">Loading…</p></div>;
  const p = w.product;
  const canEdit = can('products', 'edit', p._created_by);
  const patch = async (body: Record<string, any>, msg?: string) => {
    ws.setData({ ...w, product: { ...p, ...body } });
    try { await api(`/records/products/${p.id}`, { method: 'PATCH', body }); bust('products'); if (msg) toast(msg); ws.reload(); }
    catch (e: any) { toast(e.message); ws.reload(); }
  };
  const remove = async () => {
    if (!confirm(`Delete “${p.name}”? Its documents, launch plans and scenarios are kept.`)) return;
    try { await api(`/records/products/${p.id}`, { method: 'DELETE' }); bust('products'); toast('Product deleted'); nav('/products/products'); } catch (e: any) { toast(e.message); }
  };
  const ctx: PCtx = { w, p, canEdit, patch, reload: () => ws.reload(), go: v => nav(productPath(p.id, v)) };
  const counts: Partial<Record<View, string>> = { documents: w.documents.count ? ` ${w.documents.count}` : '' };
  return <div className="products pd-page">
    {back}
    <header className="pd-head">
      <ProductImage src={p.image} name={p.name} className="pd-head-img" />
      <div className="pd-head-text">
        {p.category && <div className="pd-eyebrow">{p.category}</div>}
        <h1>{p.name}</h1>
        <div className="pd-head-line">
          <label className="stage-select"><i className={'pdot ' + STATUS_TONE[p.status]} />
            <select aria-label="Status" value={p.status} disabled={!canEdit} onChange={e => patch({ status: e.target.value })}>{PRODUCT_STATUS.map(s => <option key={s} value={s}>{optionLabel(s)}</option>)}</select></label>
          {p.size && <span className="soft small">{p.size}</span>}
          {p.rrp != null && <span className="soft small">{money(p.rrp, 2)}</span>}
        </div>
      </div>
      <span className="spacer" />
      {canEdit && <button className="btn ghost sm" onClick={() => setEditing(true)}>{I.edit} Edit details</button>}
      {can('products', 'delete', p._created_by) && <MoreMenu label="More" items={[{ label: 'Delete product', danger: true, onClick: remove }]} />}
    </header>
    <Tabs value={view} onChange={(v: View) => ctx.go(v)} items={VIEWS.map(v => ({ ...v, label: v.label + (counts[v.key] || '') }))} />
    <div className="page-fade" key={view}>
      {view === 'overview' && <OverviewTab {...ctx} />}
      {view === 'development' && <DevelopmentTab {...ctx} />}
      {view === 'packaging' && <PackagingTab {...ctx} />}
      {view === 'documents' && <DocumentsTab {...ctx} />}
      {view === 'launch' && <LaunchTab {...ctx} />}
    </div>
    {editing && <FormModal title="Edit product" collection="products" record={p} onClose={() => setEditing(false)} onSaved={() => { bump(); }}
      groups={[{ title: 'The product', keys: ['name', 'category', 'status', 'image', 'description'] }, { title: 'Details', keys: ['size', 'sku', 'launch_date', 'reorder_point'] },
        { title: 'Pricing', keys: ['rrp', 'wholesale', 'unit_cost'] }, { title: 'Links', keys: ['shopify', 'docs'] }]} />}
  </div>;
}

// a block of the page that reads as text and turns into a short form when you edit it
function Editable({ title, keys, p, canEdit, patch, children, empty, collection = 'products' }: {
  title: string; keys: string[]; p: Rec; canEdit: boolean; patch: PCtx['patch']; children: ReactNode; empty?: boolean; collection?: string;
}) {
  const [form, setForm] = useState<Record<string, any> | null>(null);
  const save = async () => {
    if (!form) return;
    const body: Record<string, any> = {};
    for (const k of keys) if (form[k] !== p[k]) body[k] = form[k] ?? null;
    setForm(null); if (Object.keys(body).length) await patch(body, 'Saved');
  };
  return <section className="pd-block">
    <div className="pd-block-head"><h2>{title}</h2>{canEdit && !form && <button className="btn link sm" onClick={() => setForm(Object.fromEntries(keys.map(k => [k, p[k] ?? null])))}>{empty ? 'Add' : 'Edit'}</button>}</div>
    {form ? <div className="pd-edit">
      <div className="form-grid">{keys.map(k => { const f = field(collection, k);
        if (f.type === 'longtext') return <div key={k} className="field wide">{f.label}
          <RichArea value={form[k] || ''} onChange={v => setForm(s => ({ ...s!, [k]: v || null }))} label={f.label} />{f.help && <span className="help">{f.help}</span>}</div>;
        return <label key={k} className={'field' + (f.type === 'relations' || keys.length === 1 ? ' wide' : '')}>{f.label}
          <FieldInput f={f} value={form[k]} onChange={v => setForm(s => ({ ...s!, [k]: v }))} />{f.help && <span className="help">{f.help}</span>}</label>; })}</div>
      <div className="row" style={{ marginTop: 12 }}><button className="btn sm" onClick={save}>Save</button><button className="btn ghost sm" onClick={() => setForm(null)}>Cancel</button></div>
    </div> : children}
  </section>;
}

const Facts = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="pd-facts">{rows.map(([l, v]) => <div key={l}><dt>{l}</dt><dd>{v ?? <span className="muted">–</span>}</dd></div>)}</dl>;
const ExtLink = ({ href, children }: { href?: string | null; children: ReactNode }) => href ? <a href={href} target="_blank" rel="noreferrer" className="pd-link">{children} {I.ext}</a> : null;

function OverviewTab({ w, p, canEdit, patch, go }: PCtx) {
  const inUse = w.costings.find(s => s.id === p.costing) || null;
  const calc = inUse ? costing(scenarioInputs(inUse.inputs)) : null;
  const ex = p.rrp ? p.rrp / 1.2 : null, margin = calc ? calc.grossMargin : ex && p.unit_cost ? (ex - p.unit_cost) / ex : null;
  const maker = w.suppliers.find(s => s.id === p.manufacturer);
  const launchIn = daysUntil(w.launchDate);
  return <div className="pd-split">
    <div className="pd-main">
      <Editable title="About" keys={['description']} p={p} canEdit={canEdit} patch={patch} empty={!p.description}>
        {p.description ? <RichText className="pd-prose" text={p.description} /> : <p className="muted small">A line or two on what it is and who it’s for.</p>}
      </Editable>
      <Editable title="Details" keys={['category', 'size', 'sku']} p={p} canEdit={canEdit} patch={patch}>
        <Facts rows={[['Category', p.category], ['Size / volume', p.size], ['SKU', p.sku]]} />
      </Editable>
      <Editable title="Pricing" keys={['rrp', 'wholesale', 'unit_cost']} p={p} canEdit={canEdit} patch={patch}>
        <Facts rows={[['Retail (inc VAT)', p.rrp != null ? money(p.rrp, 2) : null], ['Wholesale (ex VAT)', p.wholesale != null ? money(p.wholesale, 2) : null],
          ['Landed cost', p.unit_cost != null ? money(p.unit_cost, 2) : null], ['Gross margin', margin != null ? pctOf(margin) : null]]} />
        <p className="pd-note">{inUse ? <>Prices come from the <Link to={`/products/costing?product=${p.id}&scenario=${inUse.id}`}>“{inUse.name}”</Link> scenario.</>
          : w.costings.length ? <>{w.costings.length} costing scenario{w.costings.length > 1 ? 's' : ''} saved; none applied yet.</> : 'No costing scenario yet.'}{' '}
          <Link to={`/products/costing?product=${p.id}${inUse ? `&scenario=${inUse.id}` : ''}`}>Open in the calculator</Link></p>
      </Editable>
      <details className="pd-more">
        <summary>More details</summary>
        <Editable title="Links and stock" keys={['manufacturer', 'launch_date', 'reorder_point', 'shopify', 'docs']} p={p} canEdit={canEdit} patch={patch}>
          <Facts rows={[['Formulator', maker ? <Link to={`/products/manufacturers/${maker.id}`}>{maker.name}</Link> : null], ['Launch date', p.launch_date ? fmtDate(p.launch_date) : null],
            ['Reorder at', p.reorder_point != null ? `${p.reorder_point} units` : null], ['Shopify', p.shopify ? <ExtLink href={p.shopify}>Product listing</ExtLink> : null],
            ['Drive folder', p.docs ? <ExtLink href={p.docs}>Open folder</ExtLink> : null]]} />
        </Editable>
      </details>
    </div>
    <aside className="pd-side">
      <button className="pd-glance" onClick={() => go('development')}><span className="pd-glance-l">Development</span><span>{optionLabel(p.dev_stage)}</span>
        {maker && <span className="small soft">with {maker.name}</span>}</button>
      <button className="pd-glance" onClick={() => go('documents')}><span className="pd-glance-l">Documents</span>
        <span>{w.documents.count ? `${w.documents.count} document${w.documents.count === 1 ? '' : 's'}` : 'None yet'}</span>
        {w.documents.folders.some(f => f.name) && <span className="small soft">{w.documents.folders.filter(f => f.name).map(f => f.name).join(' · ')}</span>}</button>
      <button className="pd-glance" onClick={() => go('launch')}><span className="pd-glance-l">Launch</span>
        <span>{w.launchDate ? fmtDate(w.launchDate) : 'No date yet'}{launchIn != null && launchIn >= 0 && w.launch?.status !== 'launched' ? <span className="soft"> · {launchIn === 0 ? 'today' : `in ${launchIn} days`}</span> : ''}</span>
        {w.launch && w.launch.progress.total > 0 && <><Bar value={w.launch.progress.progress} label="Launch progress" /><span className="small soft">{w.launch.progress.done} of {w.launch.progress.total} tasks done</span></>}</button>
    </aside>
  </div>;
}

// ── Development: the stage, and a timeline of formulator conversations and samples (requested → received → reviewed) ──
const KIND_LABEL: Record<string, string> = { conversation: 'Formulator conversation', 'sample requested': 'Sample requested', 'sample received': 'Sample received', 'sample review': 'Sample review' };
const KIND_SHORT: Record<string, string> = { conversation: 'Conversation', 'sample requested': 'Requested', 'sample received': 'Received', 'sample review': 'Review' };
const VERDICT_TONE: Record<string, string> = { approved: 'good', 'approved with changes': 'warn', 'needs another round': 'warn', rejected: 'bad' };
const newId = () => Math.random().toString(36).slice(2, 10);
function DevelopmentTab({ w, p, canEdit, patch }: PCtx) {
  const log: LogEntry[] = (Array.isArray(p.dev_log) ? p.dev_log : []).map((e: LogEntry) => ({ ...e, kind: logKind(e.kind) }));
  const [kind, setKind] = useState('all');
  const [version, setVersion] = useState('');
  const [newest, setNewest] = useState(true);   // the latest first; the button flips it
  const [entry, setEntry] = useState<LogEntry | null>(null);
  const maker = w.suppliers.find(s => s.id === p.manufacturer);
  const makers = w.suppliers.filter(s => !s.kind || s.kind === 'manufacturer');
  const stageAt = DEV_PIPELINE.indexOf(p.dev_stage);
  const versions = logVersions(log);
  const shown = sortLog(log, newest).filter(e => (kind === 'all' || e.kind === kind) && (!version || e.version === version));
  const blank = (k: string): LogEntry => {
    const last = sortLog(log, true);
    const e: LogEntry = { id: '', kind: k, date: today(), text: '', maker: p.manufacturer || last.find(x => x.maker)?.maker || null, version: null };
    // a received sample starts from the latest request; a review from the latest sample received
    if (k === 'sample received') { const r = last.find(x => x.kind === 'sample requested'); if (r) Object.assign(e, { maker: r.maker || e.maker, version: r.version }); }
    if (k === 'sample review') { const r = last.find(x => x.kind === 'sample received'); if (r) Object.assign(e, { sample: r.id, maker: r.maker || e.maker, version: r.version }); }
    return e;
  };
  const save = (e: LogEntry) => {
    const isNew = !e.id;
    const next = isNew ? [...log, { ...e, id: newId() }] : log.map(x => x.id === e.id ? e : x);
    const stage = isNew ? stageAfterEntry(e, p.dev_stage) : p.dev_stage;
    setEntry(null);
    patch({ dev_log: next, ...(stage !== p.dev_stage ? { dev_stage: stage, status: statusForStage(stage, p.status) } : {}) },
      stage !== p.dev_stage ? `Logged · moved to ${optionLabel(stage)}` : isNew ? 'Added to the timeline' : 'Entry updated');
  };
  return <div className="pd-split">
    <div className="pd-main">
      <section className="pd-block">
        <div className="pd-block-head"><h2>Stage</h2></div>
        <ol className="pd-steps" aria-label="Development stage">{DEV_PIPELINE.map((s, i) =>
          <li key={s} className={i < stageAt ? 'done' : i === stageAt ? 'on' : ''}>
            <button disabled={!canEdit || i === stageAt} onClick={() => patch({ dev_stage: s, status: statusForStage(s, p.status) }, `Moved to ${optionLabel(s)}`)}>
              <i />{optionLabel(s)}</button></li>)}</ol>
      </section>
      <section className="pd-block">
        <div className="pd-block-head"><h2>Development timeline</h2></div>
        {canEdit && !entry && <div className="dl-add" role="group" aria-label="Add to the timeline">
          {LOG_KINDS.map(k => <button key={k} className={'dl-add-btn k-' + k.replace(/ /g, '-')} onClick={() => setEntry(blank(k))}><i />{KIND_LABEL[k]}</button>)}</div>}
        {entry && <LogForm entry={entry} log={log} makers={makers} versions={versions} onCancel={() => setEntry(null)} onSave={save} />}
        {log.length > 1 && <div className="dl-filters">
          <div className="chips">{['all', ...LOG_KINDS.filter(k => log.some(e => e.kind === k))].map(k => <button key={k} className={'chip' + (kind === k ? ' on' : '')} onClick={() => setKind(k)}>{k === 'all' ? 'Everything' : KIND_SHORT[k]}</button>)}</div>
          {versions.length > 1 && <select className="select input sm" value={version} onChange={e => setVersion(e.target.value)} aria-label="Version"><option value="">Every version</option>{versions.map(v => <option key={v}>{v}</option>)}</select>}
          <button className="btn link small" onClick={() => setNewest(!newest)}>{newest ? 'Newest first' : 'Oldest first'}</button>
        </div>}
        {!log.length && !entry ? <p className="muted small">Nothing logged yet. Conversations and samples you log here build the product’s development history.</p>
          : !shown.length ? <p className="muted small">Nothing matches.</p>
          : <ol className="dl-timeline">{shown.map(e => <TimelineEntry key={e.id} e={e} log={log} makers={w.suppliers} canEdit={canEdit}
            onEdit={() => setEntry(e)} onDelete={() => confirm('Delete this entry?') && patch({ dev_log: log.filter(x => x.id !== e.id) }, 'Entry deleted')} />)}</ol>}
      </section>
    </div>
    <aside className="pd-side">
      <Editable title="Formulator" keys={['manufacturer']} p={p} canEdit={canEdit} patch={patch} empty={!maker}>
        {maker ? <div className="pd-maker"><Link to={`/products/manufacturers/${maker.id}`} className="strong">{maker.name}</Link>
          <span className="small soft">{[maker.contact, maker.lead && `Lead time ${maker.lead}`, maker.moq && `MOQ ${maker.moq}`].filter(Boolean).join(' · ')}</span></div>
          : <p className="muted small">No formulator yet.</p>}
      </Editable>
      <Editable title="Formulation notes" keys={['formulation']} p={p} canEdit={canEdit} patch={patch} empty={!p.formulation}>
        {p.formulation ? <RichText className="pd-prose small" text={p.formulation} /> : <p className="muted small">Ingredients, shades, texture, what’s changed between versions.</p>}
      </Editable>
    </aside>
  </div>;
}

function Dots({ value, onChange, label }: { value?: number | null; onChange?: (n: number | null) => void; label: string }) {
  return <span className="dl-dots" role={onChange ? 'radiogroup' : 'img'} aria-label={onChange ? label : `${label}: ${value || 0} out of 5`}>
    {[1, 2, 3, 4, 5].map(n => onChange
      ? <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} out of 5`} className={n <= (value || 0) ? 'on' : ''} onClick={() => onChange(value === n ? null : n)} />
      : <i key={n} className={n <= (value || 0) ? 'on' : ''} />)}</span>;
}

function TimelineEntry({ e, log, makers, canEdit, onEdit, onDelete }: { e: LogEntry; log: LogEntry[]; makers: Rec[]; canEdit: boolean; onEdit: () => void; onDelete: () => void }) {
  const maker = makers.find(s => s.id === e.maker);
  const sample = e.kind === 'sample review' && e.sample ? log.find(x => x.id === e.sample) : null;
  const request = e.kind === 'sample received' ? sortLog(log, true).find(x => x.kind === 'sample requested' && x.date <= e.date && (!e.version || x.version === e.version)) : null;
  const reviews = e.kind === 'sample received' ? log.filter(x => x.kind === 'sample review' && x.sample === e.id) : [];
  const crits = REVIEW_CRITERIA.filter(k => e.criteria?.[k]);
  const short = (t: string) => t.replace(/[*_]/g, '').replace(/\s+/g, ' ').trim();
  // the line under the title: version, formulator, and what this entry belongs to
  const sub: ReactNode[] = [];
  if (e.version) sub.push(<span key="v" className="dl-ver">{e.version}</span>);
  if (maker) sub.push(<Link key="m" className="dl-maker" to={`/products/manufacturers/${maker.id}`}>{maker.name}</Link>);
  if (sample) sub.push(<span key="s">Sample received {fmtDate(sample.date)}{sample.reference ? ` · ${sample.reference}` : ''}</span>);
  if (e.reference) sub.push(<span key="r">Ref. {e.reference}</span>);
  return <li className={'dl-entry k-' + e.kind.replace(/ /g, '-')} data-kind={e.kind}>
    <span className="dl-when"><b>{new Date(e.date + 'T12:00:00').getDate()}</b>{new Date(e.date + 'T12:00:00').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' })}</span>
    <span className="dl-node" aria-hidden="true" />
    <article className="dl-card">
      <header className="dl-head">
        <div className="dl-head-main">
          <span className="dl-kind">{KIND_LABEL[e.kind]}</span>
          {sub.length > 0 && <div className="dl-sub">{sub.map((x, i) => <Fragment key={i}>{i > 0 && <span className="dl-sep" aria-hidden="true">·</span>}{x}</Fragment>)}</div>}
        </div>
        {e.verdict && <span className={'dl-verdict ' + (VERDICT_TONE[e.verdict] || '')}><i />{optionLabel(e.verdict)}</span>}
        {canEdit && <MoreMenu label="Entry options" items={[{ label: 'Edit', onClick: onEdit }, { label: 'Delete', danger: true, onClick: onDelete }]} />}
      </header>
      {e.kind === 'sample requested' && e.text && <div className="dl-sec"><span className="dl-lab">Requested</span><RichText className="dl-text" text={e.text} /></div>}
      {e.kind !== 'sample requested' && e.kind !== 'sample review' && e.text && <RichText className="dl-text" text={e.text} />}
      {(e.quote || e.expected) && <dl className="dl-facts">
        {e.quote && <div><dt>Quote / terms</dt><dd>{e.quote}</dd></div>}
        {e.expected && <div><dt>Expected</dt><dd>{fmtDate(e.expected)}</dd></div>}</dl>}
      {request && <p className="dl-meta">Requested {fmtDate(request.date)}{request.text ? `: ${short(request.text).length > 80 ? short(request.text).slice(0, 80) + '…' : short(request.text)}` : ''}</p>}
      {crits.length > 0 && <dl className="dl-criteria">{crits.map(k => { const c = e.criteria![k]!;
        return <div key={k} className="dl-crit-row" data-criterion={k}><dt>{optionLabel(k)}</dt>
          <dd className="dl-crit-score">{c.rating ? <Dots value={c.rating} label={optionLabel(k)} /> : <span className="dl-none">–</span>}</dd>
          <dd className="dl-crit-note">{c.note || ''}</dd></div>; })}</dl>}
      {e.kind === 'sample review' && e.text && <RichText className="dl-text dl-overall" text={e.text} />}
      {e.files && e.files.length > 0 && <div className="dl-files">{e.files.map(f => /^image\//.test(f.mime || '') || /\.(jpe?g|png|webp|gif|heic)$/i.test(f.name)
        ? <a key={f.id} href={f.url} target="_blank" rel="noreferrer" className="dl-thumb" title={f.name}><img src={f.url} alt={f.name} loading="lazy" /></a>
        : <a key={f.id} href={f.url} target="_blank" rel="noreferrer" className="dl-file">{I.clip}<span>{f.name}</span></a>)}</div>}
      {e.link && <ExtLink href={e.link}>Open link</ExtLink>}
      {reviews.length > 0 && <p className="dl-meta">Reviewed: {reviews.map(r => optionLabel(r.verdict || 'notes')).join(', ')}</p>}
      {e.changes && <section className="dl-changes"><span className="dl-lab">Changes requested</span><RichText text={e.changes} /></section>}
    </article>
  </li>;
}

function LogForm({ entry, log, makers, versions, onSave, onCancel }: { entry: LogEntry; log: LogEntry[]; makers: Rec[]; versions: string[]; onSave: (e: LogEntry) => void; onCancel: () => void }) {
  const { toast } = useSession();
  const [e, setE] = useState<LogEntry>(entry);
  const [busy, setBusy] = useState(false);
  const set = (x: Partial<LogEntry>) => setE(v => ({ ...v, ...x }));
  const received = sortLog(log, true).filter(x => x.kind === 'sample received' && x.id !== e.id);
  const ok = e.kind === 'sample received' ? !!(e.text.trim() || e.version || e.reference || e.files?.length)
    : e.kind === 'sample review' ? !!(e.verdict || e.text.trim() || e.changes) : !!e.text.trim();
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const added: LogFile[] = [];
      for (const f of Array.from(files)) { const fd = new FormData(); fd.append('file', f); const r = await api('/files', { form: fd }); added.push({ id: r.id, name: r.name, url: r.url, mime: r.mime }); }
      set({ files: [...(e.files || []), ...added] });
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  const makerField = <label className="field">Formulator<select className="select input" value={e.maker || ''} onChange={x => set({ maker: x.target.value || null })}>
    <option value="">None</option>{makers.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>;
  const versionField = <label className="field">Version<input className="input" list="dl-versions" value={e.version || ''} onChange={x => set({ version: x.target.value })} placeholder="e.g. V2, Shade 3" />
    <datalist id="dl-versions">{versions.map(v => <option key={v} value={v} />)}</datalist></label>;
  const dateField = (label = 'Date') => <label className="field">{label}<input className="input" type="date" value={e.date} onChange={x => set({ date: x.target.value })} /></label>;
  return <form className={'pd-logform dl-form k-' + e.kind.replace(/ /g, '-')} data-kind={e.kind} onSubmit={ev => { ev.preventDefault(); if (ok) onSave({ ...e, text: e.text.trim() }); }}>
    <div className="dl-form-head"><span className="dl-kind">{KIND_LABEL[e.kind]}</span>{!entry.id && <span className="small soft">{{
      conversation: 'A discussion, quote, negotiation or update.', 'sample requested': 'What you’ve asked the formulator to send.',
      'sample received': 'A sample that has arrived.', 'sample review': 'The team’s assessment of a sample.' }[e.kind]}</span>}</div>
    <div className="form-grid">
      {e.kind === 'conversation' && <>
        {makerField}{dateField()}
        <div className="field wide">What was discussed<RichArea value={e.text} onChange={v => set({ text: v })} label="What was discussed" autoFocus placeholder="Pricing, timelines, formulation changes, next steps…" /></div>
        <label className="field">Quote or terms <span className="soft">(optional)</span><input className="input" value={e.quote || ''} onChange={x => set({ quote: x.target.value })} placeholder="£2.10/unit at 1,000 MOQ" /></label>
        <label className="field">Link <span className="soft">(optional)</span><input className="input" value={e.link || ''} onChange={x => set({ link: x.target.value })} placeholder="Email or quote in Drive" /></label>
      </>}
      {e.kind === 'sample requested' && <>
        {makerField}{versionField}
        <div className="field wide">What’s requested<RichArea value={e.text} onChange={v => set({ text: v })} label="What’s requested" autoFocus placeholder="3 shades of the tinted balm, 50ml each, with the softer fragrance" /></div>
        {dateField('Requested on')}
        <label className="field">Expected by <span className="soft">(optional)</span><input className="input" type="date" value={e.expected || ''} onChange={x => set({ expected: x.target.value || null })} /></label>
      </>}
      {e.kind === 'sample received' && <>
        {dateField('Arrived')}{versionField}
        {makerField}
        <label className="field">Reference <span className="soft">(optional)</span><input className="input" value={e.reference || ''} onChange={x => set({ reference: x.target.value })} placeholder="Batch or sample number" /></label>
        <div className="field wide">Notes <span className="soft">(optional)</span><RichArea value={e.text} onChange={v => set({ text: v })} label="Notes" placeholder="What arrived, condition, anything missing" /></div>
        <div className="field wide"><span>Photos and files</span>
          <div className="dl-files">{(e.files || []).map(f => <span key={f.id} className="dl-file">{I.clip}<span>{f.name}</span>
            <button type="button" className="icon-btn sm" aria-label={`Remove ${f.name}`} onClick={() => set({ files: (e.files || []).filter(x => x.id !== f.id) })}>{I.x}</button></span>)}
            <label className="btn ghost sm dl-upload">{busy ? 'Uploading…' : <>{I.plus} Add photos or files</>}<input type="file" multiple hidden accept="image/*,application/pdf" onChange={x => { upload(x.target.files); x.target.value = ''; }} /></label></div></div>
      </>}
      {e.kind === 'sample review' && <>
        <label className="field">Sample<select className="select input" value={e.sample || ''} onChange={x => { const r = received.find(s => s.id === x.target.value); set({ sample: r?.id || null, version: r?.version || e.version, maker: r?.maker || e.maker }); }}>
          <option value="">Not linked</option>{received.map(r => <option key={r.id} value={r.id}>{[r.version, r.reference, `received ${fmtDate(r.date)}`].filter(Boolean).join(' · ')}</option>)}</select></label>
        {dateField('Reviewed on')}
        <div className="field wide"><span>Assessment</span><div className="dl-assess">{REVIEW_CRITERIA.map(k => { const c = e.criteria?.[k] || {};
          const put = (x: Partial<typeof c>) => set({ criteria: { ...(e.criteria || {}), [k]: { ...c, ...x } } });
          return <div key={k} className="dl-crit" data-criterion={k}><span className="dl-crit-l">{optionLabel(k)}</span><Dots value={c.rating} onChange={n => put({ rating: n })} label={optionLabel(k)} />
            <input className="input sm" value={c.note || ''} onChange={x => put({ note: x.target.value })} placeholder="Notes" aria-label={`${optionLabel(k)} notes`} /></div>; })}</div></div>
        <div className="field wide"><span>Verdict</span><div className="seg dl-verdicts" role="radiogroup" aria-label="Verdict">{VERDICTS.map(v =>
          <button key={v} type="button" role="radio" aria-checked={e.verdict === v} className={e.verdict === v ? 'on' : ''} onClick={() => set({ verdict: e.verdict === v ? null : v })}>{optionLabel(v)}</button>)}</div></div>
        <div className="field wide">Changes requested <span className="soft">(optional)</span><RichArea value={e.changes || ''} onChange={v => set({ changes: v })} label="Changes requested" placeholder="Less wax, a touch more pigment, softer scent" /></div>
        <div className="field wide">Overall notes <span className="soft">(optional)</span><RichArea value={e.text} onChange={v => set({ text: v })} label="Overall notes" /></div>
      </>}
    </div>
    <div className="row" style={{ marginTop: 10 }}><button className="btn sm" disabled={!ok || busy}>{entry.id ? 'Save' : 'Add to timeline'}</button><button type="button" className="btn ghost sm" onClick={onCancel}>Cancel</button></div>
  </form>;
}

// ── Packaging ──
function PackagingTab({ w, p, canEdit, patch }: PCtx) {
  const linked = w.suppliers.filter(s => Array.isArray(p.suppliers) && p.suppliers.includes(s.id));
  return <div className="pd-split">
    <div className="pd-main">
      <Editable title="Specification" keys={['packaging', 'pack_materials', 'pack_dimensions']} p={p} canEdit={canEdit} patch={patch} empty={!p.packaging && !p.pack_materials && !p.pack_dimensions}>
        {p.packaging && <RichText className="pd-prose" text={p.packaging} />}
        <Facts rows={[['Materials', p.pack_materials], ['Dimensions', p.pack_dimensions]]} />
      </Editable>
      <Editable title="Files" keys={['pack_drive']} p={p} canEdit={canEdit} patch={patch} empty={!p.pack_drive}>
        {p.pack_drive ? <ExtLink href={p.pack_drive}>Packaging artwork and specs in Drive</ExtLink> : <p className="muted small">Link the Drive folder with artwork, dielines and spec sheets.</p>}
      </Editable>
    </div>
    <aside className="pd-side">
      <Editable title="Suppliers" keys={['suppliers']} p={p} canEdit={canEdit} patch={patch} empty={!linked.length}>
        {linked.length ? <ul className="pd-plain">{linked.map(s => <li key={s.id}><Link to={`/products/manufacturers/${s.id}`}>{s.name}</Link>{s.kind && <span className="small soft"> · {optionLabel(s.kind)}</span>}</li>)}</ul>
          : <p className="muted small">Packaging, printing and component suppliers for this product.</p>}
      </Editable>
    </aside>
  </div>;
}

// ── Documents: folders you make, with the documents you need in them (a PIF is a folder that keeps growing) ──
const DOC_TONE: Record<string, string> = { 'not started': 'todo', 'in progress': 'doing', complete: 'done', 'not applicable': 'na' };
type DocDraft = { folder?: string | null; record?: Rec | null } | null;
function DocumentsTab({ w, p, canEdit, patch, reload }: PCtx) {
  const { toast } = useSession();
  const [draft, setDraft] = useState<DocDraft>(null);
  const [naming, setNaming] = useState<{ from: string | null; name: string } | null>(null);
  const folders = w.documents.folders;
  const names = folders.map(f => f.name).filter(Boolean) as string[];
  const own: string[] = Array.isArray(p.doc_folders) ? p.doc_folders : [];
  const run = async (f: () => Promise<any>, msg: string) => { try { await f(); bust('compliance'); toast(msg); reload(); } catch (e: any) { toast(e.message); } };
  const saveFolder = async () => {
    if (!naming) return;
    const name = naming.name.replace(/\s+/g, ' ').trim();
    if (!name) return setNaming(null);
    if (names.some(n => n.toLowerCase() === name.toLowerCase() && n !== naming.from)) return toast('There’s already a folder with that name');
    setNaming(null);
    if (!naming.from) return patch({ doc_folders: [...own, name] }, 'Folder added');
    // renaming moves its documents with it
    const docs = folders.find(f => f.name === naming.from)?.docs || [];
    await run(async () => {
      for (const d of docs) await api(`/records/compliance/${d.id}`, { method: 'PATCH', body: { folder: name } });
      await api(`/records/products/${p.id}`, { method: 'PATCH', body: { doc_folders: [...own.filter(f => f !== naming.from), name] } });
    }, 'Folder renamed');
  };
  const removeFolder = (f: DocFolder) => {
    if (!confirm(f.docs.length ? `Remove the folder “${f.name}”? Its ${f.docs.length} document${f.docs.length > 1 ? 's' : ''} stay, outside any folder.` : `Remove the folder “${f.name}”?`)) return;
    run(async () => {
      for (const d of f.docs) await api(`/records/compliance/${d.id}`, { method: 'PATCH', body: { folder: null } });
      await api(`/records/products/${p.id}`, { method: 'PATCH', body: { doc_folders: own.filter(x => x.toLowerCase() !== f.name!.toLowerCase()) } });
    }, 'Folder removed');
  };
  const removeDoc = (d: Rec) => confirm(`Remove “${d.name}”?`) && run(() => api(`/records/compliance/${d.id}`, { method: 'DELETE' }), 'Document removed');
  return <div className="pd-narrow wide">
    {canEdit && <div className="row" style={{ gap: 8 }}>
      <button className="btn sm" onClick={() => setDraft({ folder: null })}>{I.plus} Add document</button>
      <button className="btn ghost sm" onClick={() => setNaming({ from: null, name: '' })}>New folder</button></div>}
    {naming && <form className="row doc-naming" onSubmit={e => { e.preventDefault(); saveFolder(); }}>
      <input className="input" autoFocus value={naming.name} onChange={e => setNaming({ ...naming, name: e.target.value })} placeholder="Folder name, e.g. PIF" aria-label="Folder name" />
      <button className="btn sm">{naming.from ? 'Rename' : 'Add folder'}</button><button type="button" className="btn ghost sm" onClick={() => setNaming(null)}>Cancel</button></form>}
    {!folders.length ? <div className="pd-empty"><Empty title="No documents yet">Make folders for what this product needs (PIF, CPSR, testing, labels…) and add documents as they come in: a Drive link or an uploaded copy.</Empty></div>
      : <div className="doc-folders">{folders.map(f => <details key={f.name || '·'} className="doc-folder" open>
        <summary><span className="doc-folder-name">{f.name || 'Not in a folder'}</span><span className="tiny muted">{f.docs.length} document{f.docs.length === 1 ? '' : 's'}</span>
          <span className="spacer" />
          {canEdit && f.name && <span className="row nowrap" style={{ gap: 2 }} onClick={e => e.preventDefault()}>
            <button className="btn link sm" onClick={() => setDraft({ folder: f.name })}>{I.plus} Add</button>
            <MoreMenu label={`${f.name} folder options`} items={[{ label: 'Rename folder', onClick: () => setNaming({ from: f.name, name: f.name! }) }, { label: 'Remove folder', danger: true, onClick: () => removeFolder(f) }]} /></span>}
        </summary>
        {!f.docs.length ? <p className="tiny muted doc-empty">Empty. Add the first document.</p> : <ul className="doc-list">{f.docs.map(d => <li key={d.id}>
          <i className={'cm-dot ' + DOC_TONE[d.status]} title={optionLabel(d.status)} aria-hidden="true" />
          <button className="doc-name" onClick={() => canEdit && setDraft({ record: d })}>{d.name}</button>
          <span className="small soft doc-meta">{[d.status !== 'not started' && optionLabel(d.status), d.review && `Review ${fmtDate(d.review)}`].filter(Boolean).join(' · ')}</span>
          {d.drive && <a className="icon-btn" href={d.drive} target="_blank" rel="noreferrer" aria-label={`Open ${d.name}`}>{I.ext}</a>}
          {d.file && <a className="icon-btn" href={`/api/files/${d.file}`} target="_blank" rel="noreferrer" aria-label={`Open the uploaded copy of ${d.name}`}>{I.clip}</a>}
          {canEdit && <MoreMenu label={`${d.name} options`} items={[{ label: 'Edit', onClick: () => setDraft({ record: d }) }, { label: 'Remove', danger: true, onClick: () => removeDoc(d) }]} />}
        </li>)}</ul>}
      </details>)}</div>}
    {draft && <DocForm product={p.id} folders={names} draft={draft} onClose={() => setDraft(null)} onSaved={() => { bust('compliance'); reload(); }} />}
  </div>;
}
function DocForm({ product, folders, draft, onClose, onSaved }: { product: string; folders: string[]; draft: NonNullable<DocDraft>; onClose: () => void; onSaved: () => void }) {
  const { toast } = useSession();
  const rec = draft.record || null;
  const keys = ['drive', 'file', 'status', 'issued', 'review', 'notes'];
  const [form, setForm] = useState<Record<string, any>>(() => rec ? { ...rec } : { name: '', folder: draft.folder || '', status: 'in progress' });
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); if (!String(form.name || '').trim()) return toast('Name the document');
    setBusy(true);
    const body: Record<string, any> = Object.fromEntries(['name', 'folder', ...keys].map(k => [k, form[k] === '' ? null : form[k] ?? null]));
    try {
      if (rec) await api(`/records/compliance/${rec.id}`, { method: 'PATCH', body }); else await api('/records/compliance', { body: { ...body, product } });
      toast(rec ? 'Document saved' : 'Document added'); onSaved(); onClose();
    } catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return <div className="modal-scrim" onClick={onClose}><form className="modal pd-modal" onClick={e => e.stopPropagation()} onSubmit={save} role="dialog" aria-label={rec ? 'Edit document' : 'Add document'}>
    <div className="pd-modal-head"><h2>{rec ? 'Document' : 'Add a document'}</h2><button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>{I.x}</button></div>
    <div className="pd-modal-body"><div className="form-grid">
      <label className="field wide">Document name<input className="input" autoFocus value={form.name || ''} onChange={e => setForm({ ...form, name: e.target.value })} placeholder="e.g. Stability report, March batch" /></label>
      <label className="field">Folder<select className="select input" value={form.folder || ''} onChange={e => setForm({ ...form, folder: e.target.value })}>
        <option value="">Not in a folder</option>{[...new Set([...folders, ...(form.folder ? [form.folder] : [])])].map(f => <option key={f} value={f}>{f}</option>)}</select></label>
      {keys.map(k => { const f = field('compliance', k);
        return <label key={k} className={'field' + (k === 'notes' || k === 'drive' ? ' wide' : '')}>{k === 'status' ? 'Status' : f.label}<FieldInput f={f} value={form[k]} onChange={v => setForm(s => ({ ...s, [k]: v }))} /></label>; })}
    </div></div>
    <div className="pd-modal-foot"><span className="spacer" /><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" disabled={busy}>{busy ? 'Saving…' : rec ? 'Save' : 'Add'}</button></div>
  </form></div>;
}

// ── Launch ──
function LaunchTab({ w, p, canEdit, reload }: PCtx) {
  const { can, toast } = useSession();
  const { open } = useActions();
  const [date, setDate] = useState(p.launch_date || '');
  const l = w.launch;
  const canPlan = can('products', 'create');
  if (!l) return <div className="pd-narrow pd-launch-empty">
    <Empty title="No launch planned yet">Pick a launch date and Aṣani HQ adds the launch tasks to your Planner, dated backwards from the day: finalise formulation, approve packaging, photography, website listing, gifting and PR, email, SMS and social content.</Empty>
    {canPlan && <form className="row pd-plan" onSubmit={async e => {
      e.preventDefault(); if (!date) return;
      try { await api('/records/launches', { body: { name: `${p.name} launch`, product: p.id, target: date, status: 'planning' } }); bust('launches'); toast('Launch planned, tasks added to the Planner'); reload(); } catch (x: any) { toast(x.message); }
    }}><label className="field">Launch date<input className="input" type="date" value={date} onChange={e => setDate(e.target.value)} required /></label><button className="btn" disabled={!date}>Plan the launch</button></form>}
  </div>;
  const editL = canEdit && can('products', 'edit', l._created_by);
  const days = daysUntil(l.target);
  const setL = async (body: Record<string, any>, msg: string) => { try { await api(`/records/launches/${l.id}`, { method: 'PATCH', body }); bust('launches'); toast(msg); reload(); } catch (e: any) { toast(e.message); } };
  const tick = async (t: any) => { try { await api(`/records/tasks/${t.id}`, { method: 'PATCH', body: { status: t.status === 'completed' ? 'not started' : 'completed' } }); reload(); } catch (e: any) { toast(e.message); } };
  return <div className="pd-split">
    <div className="pd-main">
      <section className="pd-block pd-launch">
        <div className="pd-launch-date"><span className="display">{fmtDate(l.target)}</span>
          <span className="soft">{l.status === 'launched' ? 'Launched' : days == null ? '' : days > 0 ? `${days} days to go` : days === 0 ? 'Launch day' : `${-days} days ago`}</span></div>
        {l.progress.total > 0 && <div className="pd-launch-prog"><Bar value={l.progress.progress} label="Launch progress" /><span className="small soft">{l.progress.done} of {l.progress.total} tasks done</span></div>}
      </section>
      <section className="pd-block">
        <div className="pd-block-head"><h2>Tasks</h2>{w.canTasks && <Link to="/planner/tasks" className="btn link sm">Open the Planner</Link>}</div>
        {!w.canTasks ? <p className="muted small">The launch tasks are in the Planner.</p>
          : !l.tasks.length ? <p className="muted small">No tasks on this launch.</p>
          : <ul className="pd-tasks">{l.tasks.map((t: any) => <li key={t.id} className={t.status === 'completed' ? 'done' : t.due && t.due < today() ? 'late' : ''}>
            <button className="tp-check" aria-label={t.status === 'completed' ? `Mark ${t.title} not done` : `Mark ${t.title} done`} onClick={() => tick(t)}>{t.status === 'completed' && I.check}</button>
            <button className="pd-task-title" onClick={() => open('tasks', t.id)}>{t.title}</button>
            <span className="small soft">{t.due ? fmtDate(t.due) : ''}</span></li>)}</ul>}
      </section>
    </div>
    <aside className="pd-side">
      <section className="pd-block">
        <div className="pd-block-head"><h2>Plan</h2>{editL && <button className="btn link sm" onClick={() => open('launches', l.id)}>All details</button>}</div>
        <label className="field">Launch date<input className="input" type="date" value={l.target || ''} disabled={!editL} onChange={e => e.target.value && setL({ target: e.target.value }, 'Launch date moved; open tasks moved with it')} /></label>
        <span className="help">Open tasks move with the date.</span>
        <label className="field" style={{ marginTop: 12 }}>Status<select className="select input" value={l.status || 'planning'} disabled={!editL} onChange={e => setL({ status: e.target.value }, 'Saved')}>
          {['planning', 'in production', 'ready', 'launched'].map(s => <option key={s} value={s}>{optionLabel(s)}</option>)}</select></label>
        {(l.stock_arrival || l.budget != null) && <Facts rows={[['Stock arrives', l.stock_arrival ? fmtDate(l.stock_arrival) : null], ['Budget', l.budget != null ? money(l.budget) : null]]} />}
      </section>
      {w.launches.length > 1 && <section className="pd-block"><div className="pd-block-head"><h2>Other launches</h2></div>
        <ul className="pd-plain">{w.launches.filter(x => x.id !== l.id).map(x => <li key={x.id}><button className="btn link sm" onClick={() => open('launches', x.id)}>{x.name}</button> <span className="small soft">{fmtDate(x.target)}</span></li>)}</ul></section>}
    </aside>
  </div>;
}

export function SupplierPage() {
  const { id = '' } = useParams();
  const { can, toast } = useSession();
  const { version, bump } = useActions();
  const nav = useNavigate();
  const list = useApi<any[]>('/products/suppliers', [version]);
  const products = useRecords('products');
  const [editing, setEditing] = useState(false), [linking, setLinking] = useState('');
  useEffect(() => { products.reload(); }, [version]);
  const back = <Link to="/products/manufacturers" className="back-link">{I.left} Manufacturers</Link>;
  if (!list.data) return <div className="products">{back}<p className="small muted">Loading…</p></div>;
  const s = list.data.find(x => x.id === id);
  if (!s) return <div className="products">{back}<Empty title="Supplier not found" /></div>;
  const canEdit = can('products', 'edit', s._created_by);
  const unlinked = (products.rows || []).filter(p => !s.products.some((x: any) => x.id === p.id));
  const link = async (pid: string) => {
    const p = products.rows?.find(x => x.id === pid); if (!p) return;
    const body = s.kind === 'manufacturer' || !s.kind ? { manufacturer: s.id } : { suppliers: [...(Array.isArray(p.suppliers) ? p.suppliers : []), s.id] };
    try { await api(`/records/products/${pid}`, { method: 'PATCH', body }); bust('products'); toast(`Linked to ${p.name}`); setLinking(''); bump(); } catch (e: any) { toast(e.message); }
  };
  const remove = async () => {
    if (!confirm(`Delete ${s.name}? Products keep their details.`)) return;
    try { await api(`/records/manufacturers/${s.id}`, { method: 'DELETE' }); bust('manufacturers'); toast('Supplier deleted'); nav('/products/manufacturers'); } catch (e: any) { toast(e.message); }
  };
  return <div className="products pd-page">
    {back}
    <header className="pd-head">
      <div className="pd-head-text">
        {s.kind && <div className="pd-eyebrow">{optionLabel(s.kind)}</div>}
        <h1>{s.name}</h1>
        <div className="pd-head-line soft small">{[s.contact, s.email && <a key="e" href={`mailto:${s.email}`}>{s.email}</a>, s.phone && <a key="p" href={`tel:${s.phone}`}>{s.phone}</a>].filter(Boolean).map((x, i) => <span key={i}>{x}</span>)}</div>
      </div>
      <span className="spacer" />
      {canEdit && <button className="btn ghost sm" onClick={() => setEditing(true)}>{I.edit} Edit</button>}
      {can('products', 'delete', s._created_by) && <MoreMenu label="More" items={[{ label: 'Delete supplier', danger: true, onClick: remove }]} />}
    </header>
    <div className="pd-split">
      <div className="pd-main">
        <section className="pd-block"><div className="pd-block-head"><h2>Terms</h2></div>
          <Facts rows={[['MOQ', s.moq], ['Lead time', s.lead], ['Payment terms', s.terms]]} /></section>
        <section className="pd-block"><div className="pd-block-head"><h2>Communication notes</h2></div>
          {s.notes ? <RichText className="pd-prose" text={s.notes} /> : <p className="muted small">Nothing noted yet. Conversations about a specific product can also go in that product’s development log.</p>}</section>
      </div>
      <aside className="pd-side">
        <section className="pd-block"><div className="pd-block-head"><h2>Quotes and documents</h2></div>
          {s.quotes || s.docs ? <ul className="pd-plain">{s.quotes && <li><ExtLink href={s.quotes}>Quotes</ExtLink></li>}{s.docs && <li><ExtLink href={s.docs}>Documents</ExtLink></li>}</ul> : <p className="muted small">Add Drive links to quotes and documents.</p>}</section>
        <section className="pd-block"><div className="pd-block-head"><h2>Products</h2></div>
          {!s.products.length ? <p className="muted small">Not linked to a product yet.</p>
            : <ul className="sp-linked">{s.products.map((p: any) => <li key={p.id}><Link to={productPath(p.id)}><ProductImage src={p.image} name={p.name} className="sp-thumb" /><span>{p.name}<span className="tiny soft"> · {p.role === 'manufacturer' ? 'manufacturer' : 'supplier'}</span></span></Link></li>)}</ul>}
          {canEdit && unlinked.length > 0 && <select className="select input sp-link" aria-label="Link a product" value={linking} onChange={e => { setLinking(e.target.value); if (e.target.value) link(e.target.value); }}>
            <option value="">Link a product…</option>{unlinked.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}
        </section>
      </aside>
    </div>
    {editing && <FormModal title={`Edit ${s.name}`} collection="manufacturers" record={s} groups={SUPPLIER_GROUPS} onClose={() => setEditing(false)} onSaved={() => bump()} />}
  </div>;
}
