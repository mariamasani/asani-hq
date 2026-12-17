// A product's own page (overview, development, packaging, documents, launch) and a supplier's page.
// Everything stays a record of its own: compliance documents, launch plans, Planner tasks, scenarios and suppliers are linked, not copied.
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { optionLabel } from '../../shared/collections';
import { COMPLIANCE_OTHER, COMPLIANCE_STATUS, DEV_PIPELINE, LOG_KINDS, PRODUCT_STATUS, costing, scenarioInputs, sortLog, statusForStage, type LogEntry, type DocFolder } from '../../shared/products';
import { api, fmtDate, money, useApi, useSession } from '../lib';
import { useActions } from '../actions';
import { FieldInput, bust, useRecords, type Rec } from '../records';
import { Empty, I, MoreMenu, Tabs } from '../ui';
import { Bar, DISCLAIMER, FormModal, ProductImage, STATUS_TONE, SUPPLIER_GROUPS, daysUntil, field, pctOf, productPath, today } from './Products';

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
        return <label key={k} className={'field' + (f.type === 'longtext' || f.type === 'relations' || keys.length === 1 ? ' wide' : '')}>{f.label}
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
        {p.description ? <p className="pd-prose">{p.description}</p> : <p className="muted small">A line or two on what it is and who it’s for.</p>}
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
          <Facts rows={[['Manufacturer', maker ? <Link to={`/products/manufacturers/${maker.id}`}>{maker.name}</Link> : null], ['Launch date', p.launch_date ? fmtDate(p.launch_date) : null],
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

// ── Development ──
const KIND_LABEL: Record<string, string> = { note: 'Note', conversation: 'Manufacturer conversation', 'sample request': 'Sample request', 'sample feedback': 'Sample feedback' };
function DevelopmentTab({ w, p, canEdit, patch }: PCtx) {
  const log: LogEntry[] = Array.isArray(p.dev_log) ? p.dev_log : [];
  const [kind, setKind] = useState('all');
  const [entry, setEntry] = useState<LogEntry | null>(null);
  const maker = w.suppliers.find(s => s.id === p.manufacturer);
  const stageAt = DEV_PIPELINE.indexOf(p.dev_stage);
  const saveLog = (next: LogEntry[], msg: string) => patch({ dev_log: next.length ? next : null }, msg);
  const shown = sortLog(log).filter(e => kind === 'all' || e.kind === kind);
  const blank = (k = 'note'): LogEntry => ({ id: '', kind: k, date: today(), text: '', link: '' });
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
        <div className="pd-block-head"><h2>Log</h2>
          {canEdit && <div className="row" style={{ gap: 6 }}>
            <button className="btn ghost sm" onClick={() => setEntry(blank('sample request'))}>Sample request</button>
            <button className="btn ghost sm" onClick={() => setEntry(blank('sample feedback'))}>Sample feedback</button>
            <button className="btn sm" onClick={() => setEntry(blank())}>{I.plus} Add</button></div>}</div>
        <p className="pd-note" style={{ marginTop: 0 }}>Notes, manufacturer conversations, sample requests and feedback, with links to emails or files in Drive.</p>
        {entry && <LogForm entry={entry} onCancel={() => setEntry(null)} onSave={e => {
          const next = e.id ? log.map(x => x.id === e.id ? e : x) : [...log, { ...e, id: Math.random().toString(36).slice(2, 10) }];
          setEntry(null); saveLog(next, e.id ? 'Entry updated' : 'Added to the log');
        }} />}
        {log.length > 0 && <div className="chips" style={{ margin: '4px 0 10px' }}>
          {['all', ...LOG_KINDS.filter(k => log.some(e => e.kind === k))].map(k => <button key={k} className={'chip' + (kind === k ? ' on' : '')} onClick={() => setKind(k)}>{k === 'all' ? 'Everything' : KIND_LABEL[k]}</button>)}</div>}
        {!log.length && !entry ? <p className="muted small">Nothing logged yet. Each note, conversation and sample builds the development history.</p>
          : <ul className="pd-log">{shown.map(e => <li key={e.id}>
            <span className="pd-log-date">{fmtDate(e.date)}</span>
            <div className="pd-log-body"><span className="pd-log-kind">{KIND_LABEL[e.kind] || 'Note'}</span><p>{e.text}</p>{e.link && <ExtLink href={e.link}>Open link</ExtLink>}</div>
            {canEdit && <MoreMenu label="Entry options" items={[{ label: 'Edit', onClick: () => setEntry(e) },
              { label: 'Delete', danger: true, onClick: () => confirm('Delete this entry?') && saveLog(log.filter(x => x.id !== e.id), 'Entry deleted') }]} />}
          </li>)}</ul>}
      </section>
    </div>
    <aside className="pd-side">
      <Editable title="Manufacturer" keys={['manufacturer']} p={p} canEdit={canEdit} patch={patch} empty={!maker}>
        {maker ? <div className="pd-maker"><Link to={`/products/manufacturers/${maker.id}`} className="strong">{maker.name}</Link>
          <span className="small soft">{[maker.contact, maker.lead && `Lead time ${maker.lead}`, maker.moq && `MOQ ${maker.moq}`].filter(Boolean).join(' · ')}</span></div>
          : <p className="muted small">No manufacturer yet.</p>}
      </Editable>
      <Editable title="Formulation notes" keys={['formulation']} p={p} canEdit={canEdit} patch={patch} empty={!p.formulation}>
        {p.formulation ? <p className="pd-prose small">{p.formulation}</p> : <p className="muted small">Ingredients, shades, texture, what’s changed between versions.</p>}
      </Editable>
    </aside>
  </div>;
}

function LogForm({ entry, onSave, onCancel }: { entry: LogEntry; onSave: (e: LogEntry) => void; onCancel: () => void }) {
  const [e, setE] = useState(entry);
  return <form className="pd-logform" onSubmit={ev => { ev.preventDefault(); if (e.text.trim()) onSave({ ...e, link: e.link || null }); }}>
    <div className="form-grid">
      <label className="field">Type<select className="select input" value={e.kind} onChange={x => setE({ ...e, kind: x.target.value })}>{LOG_KINDS.map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select></label>
      <label className="field">Date<input className="input" type="date" value={e.date} onChange={x => setE({ ...e, date: x.target.value })} /></label>
      <label className="field wide">What happened<textarea className="input" autoFocus value={e.text} onChange={x => setE({ ...e, text: x.target.value })} placeholder={e.kind === 'sample feedback' ? 'Texture, colour, scent, wear… and what to change' : ''} /></label>
      <label className="field wide">Link (email, quote, photo or Drive file)<input className="input" value={e.link || ''} onChange={x => setE({ ...e, link: x.target.value })} placeholder="https://" /></label>
    </div>
    <div className="row" style={{ marginTop: 10 }}><button className="btn sm" disabled={!e.text.trim()}>{entry.id ? 'Save' : 'Add to log'}</button><button type="button" className="btn ghost sm" onClick={onCancel}>Cancel</button></div>
  </form>;
}

// ── Packaging ──
function PackagingTab({ w, p, canEdit, patch }: PCtx) {
  const linked = w.suppliers.filter(s => Array.isArray(p.suppliers) && p.suppliers.includes(s.id));
  return <div className="pd-split">
    <div className="pd-main">
      <Editable title="Specification" keys={['packaging', 'pack_materials', 'pack_dimensions']} p={p} canEdit={canEdit} patch={patch} empty={!p.packaging && !p.pack_materials && !p.pack_dimensions}>
        {p.packaging && <p className="pd-prose">{p.packaging}</p>}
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
    <p className="notice">{DISCLAIMER}</p>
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
    <Empty title="No launch planned yet">Pick a launch date and Aśani HQ adds the launch tasks to your Planner, dated backwards from the day: finalise formulation, approve packaging, photography, website listing, gifting and PR, email, SMS and social content.</Empty>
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
          {s.notes ? <p className="pd-prose">{s.notes}</p> : <p className="muted small">Nothing noted yet. Conversations about a specific product can also go in that product’s development log.</p>}</section>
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
