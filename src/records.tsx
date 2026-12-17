import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { COLLECTION_MAP, optionLabel, type Field } from '../shared/collections';
import type { Milestone, Subtask } from '../shared/planner';
import { Link, useLocation } from 'react-router-dom';
import { api, ago, download, fmtDate, gbp, toCsv, useSession } from './lib';
import { Drawer, Empty, I, MediaPreview, Person, Seg, Status, Embed, embedUrl, mediaKind } from './ui';

export type Rec = Record<string, any> & { id: string };

// shared cache of related lists, so dropdowns and names don't refetch constantly
const cache: Record<string, Promise<Rec[]>> = {};
export const relationRows = (collection: string) => (cache[collection] ||= api<Rec[]>(`/records/${collection}`).catch(() => []));
export const bust = (collection: string) => { delete cache[collection]; };

export function useRecords(collection: string) {
  const [rows, setRows] = useState<Rec[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = async () => {
    try { bust(collection); const r = await api<Rec[]>(`/records/${collection}`); setRows(r); } catch (e: any) { setError(e.message); setRows([]); }
  };
  useEffect(() => { load(); }, [collection]);
  return { rows, error, reload: load, setRows };
}

export const titleOf = (collection: string, r: Rec) => r[COLLECTION_MAP[collection].titleField] || COLLECTION_MAP[collection].singular;

export function RelationName({ collection, id }: { collection: string; id?: string | string[] }) {
  const [name, setName] = useState('');
  const ids = Array.isArray(id) ? id : id ? [id] : [];
  useEffect(() => {
    if (ids.length) relationRows(collection).then(r => setName(ids.map(i => { const x = r.find(y => y.id === i); return x ? titleOf(collection, x) : ''; }).filter(Boolean).join(', ')));
  }, [collection, ids.join()]);
  return <>{ids.length ? name || '…' : '–'}</>;
}

export function Cell({ f, v }: { f: Field; v: any }) {
  const { me, dir } = useSession();
  if (v == null || v === '' || (Array.isArray(v) && !v.length)) return <span className="muted">–</span>;
  switch (f.type) {
    case 'money': return <span className="num">{gbp(v, 'GBP', 2)}</span>;
    case 'number': return <span className="num">{v}</span>;
    case 'date': return <>{fmtDate(v)}</>;
    case 'datetime': return <>{fmtDate(v, true)}</>;
    case 'user': return <Person id={v} />;
    case 'team': return <>{dir.teams.find(t => t.id === v)?.name || '–'}</>;
    case 'relation': case 'relations': return <RelationName collection={f.relation!} id={v} />;
    case 'multiselect': return <span className="row" style={{ gap: 4 }}>{v.map((x: string) => <span key={x} className="badge">{optionLabel(x)}</span>)}</span>;
    case 'select': return f.key === 'status' || f.key === 'priority' ? <Status v={v} /> : <>{optionLabel(v)}</>;
    case 'list': { const it = me.lists?.[f.list!]?.find(x => x.name.toLowerCase() === String(v).toLowerCase()); return <span className="row nowrap" style={{ gap: 6 }}><span className="swatch" style={{ background: it?.colour || '#E4DFD8' }} />{it?.name || v}</span>; }
    case 'pillar': { const p = me.pillars?.find(x => x.name.toLowerCase() === String(v).toLowerCase()); return <span className="row nowrap" style={{ gap: 6 }}><span className="swatch" style={{ background: p?.colour || '#BDB5AA' }} />{p?.name || optionLabel(v)}</span>; }
    case 'category': { const c = me.categories.find(x => x.id === v); return <span className="row nowrap" style={{ gap: 6 }}><span className="swatch" style={{ background: c?.colour }} />{c?.label || v}</span>; }
    case 'media': return <a href={v} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="row nowrap" style={{ gap: 4 }}>{({ video: 'Video', image: 'Image', embed: 'Preview', link: 'Open' } as const)[mediaKind(v) || 'link']} {I.ext}</a>;
    case 'url': case 'image': return <a href={v} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="row nowrap" style={{ gap: 4 }}>{embedUrl(v) ? 'preview' : 'open'} {I.ext}</a>;
    case 'checkbox': return <>{v ? 'Yes' : '–'}</>;
    case 'file': return <span className="badge blue">Attached</span>;
    case 'checklist': case 'milestones': return Array.isArray(v) ? <span className="num">{v.filter((x: any) => x.done).length}/{v.length}</span> : <span className="muted">–</span>;
    default: return <>{String(v).length > 70 ? String(v).slice(0, 70) + '…' : String(v)}</>;
  }
}
const plain = (f: Field, v: any, dir: any) => v == null ? '' : (f.type === 'checklist' || f.type === 'milestones') && Array.isArray(v) ? v.map((x: any) => `${x.done ? '[x]' : '[ ]'} ${x.text || x.title}${x.date ? ' ' + x.date : ''}`).join('; ') : Array.isArray(v) ? v.join('; ') : f.type === 'user' ? dir.users.find((u: any) => u.id === v)?.name || v : v;

export function FieldInput({ f, value, onChange }: { f: Field; value: any; onChange: (v: any) => void }) {
  const { me, dir } = useSession();
  const [rel, setRel] = useState<Rec[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (f.relation) relationRows(f.relation).then(setRel); }, [f]);
  const upload = async (file: File, asImage: boolean) => {
    if (file.size > 95_000_000) { alert('Files must be under 95 MB. For bigger videos, paste a Drive link instead.'); return; }
    setBusy(true);
    try { const fd = new FormData(); fd.append('file', file); const r = await api('/files', { form: fd }); onChange(asImage ? r.url : r.id); }
    catch (e: any) { alert(e.message); } finally { setBusy(false); }
  };
  const v = value ?? '';
  switch (f.type) {
    case 'longtext': return <textarea className="input" value={v} placeholder={f.placeholder} onChange={e => onChange(e.target.value)} />;
    case 'number': case 'money': return <input className="input num" type="number" step="any" inputMode="decimal" value={v} onChange={e => onChange(e.target.value)} />;
    case 'date': return <input className="input" type="date" value={String(v).slice(0, 10)} onChange={e => onChange(e.target.value)} />;
    case 'datetime': return <input className="input" type="datetime-local" value={v ? toLocal(v) : ''} onChange={e => onChange(e.target.value ? new Date(e.target.value).toISOString() : '')} />;
    case 'select': return <select className="select input" value={v} onChange={e => onChange(e.target.value)}><option value="">–</option>{f.options!.map(o => <option key={o} value={o}>{optionLabel(o)}</option>)}</select>;
    case 'pillar': {
      const names = (me.pillars || []).map(p => p.name);
      const cur = names.find(n => n.toLowerCase() === String(v).toLowerCase()) ?? v;
      return <select className="select input" value={cur} onChange={e => onChange(e.target.value)}><option value="">–</option>{cur && !names.includes(cur) && <option value={cur}>{optionLabel(cur)}</option>}{names.map(n => <option key={n} value={n}>{n}</option>)}</select>;
    }
    case 'list': {
      const names = (me.lists?.[f.list!] || []).map(p => p.name);
      const cur = names.find(n => n.toLowerCase() === String(v).toLowerCase()) ?? v;
      return <select className="select input" value={cur} onChange={e => onChange(e.target.value)}><option value="">–</option>{cur && !names.includes(cur) && <option value={cur}>{cur}</option>}{names.map(n => <option key={n} value={n}>{n}</option>)}</select>;
    }
    case 'multiselect': {
      const arr: string[] = Array.isArray(value) ? value : [];
      return <div className="chips">{f.options!.map(o => <button type="button" key={o} className={'chip' + (arr.includes(o) ? ' on' : '')} onClick={() => onChange(arr.includes(o) ? arr.filter(x => x !== o) : [...arr, o])}>{optionLabel(o)}</button>)}</div>;
    }
    case 'relations': {
      const arr: string[] = Array.isArray(value) ? value : [];
      if (!rel.length) return <span className="small muted">Nothing to link yet.</span>;
      return <div className="chips">{rel.map(r => <button type="button" key={r.id} className={'chip' + (arr.includes(r.id) ? ' on' : '')} onClick={() => onChange(arr.includes(r.id) ? arr.filter(x => x !== r.id) : [...arr, r.id])}>{titleOf(f.relation!, r)}</button>)}</div>;
    }
    case 'user': return <select className="select input" value={v} onChange={e => onChange(e.target.value)}><option value="">–</option>{dir.users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select>;
    case 'team': return <select className="select input" value={v} onChange={e => onChange(e.target.value)}><option value="">–</option>{dir.teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select>;
    case 'category': return <select className="select input" value={v} onChange={e => onChange(e.target.value)}><option value="">–</option>{me.categories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select>;
    case 'relation': return <select className="select input" value={v} onChange={e => onChange(e.target.value)}><option value="">–</option>{rel.map(r => <option key={r.id} value={r.id}>{titleOf(f.relation!, r)}</option>)}</select>;
    case 'checkbox': return <label className="check"><input type="checkbox" checked={!!value} onChange={e => onChange(e.target.checked)} />{f.label}</label>;
    case 'image': return <div className="stack">
      <div className="row nowrap"><input className="input" value={v} placeholder="Paste an image or Drive link" onChange={e => onChange(e.target.value)} />
        <label className="btn ghost sm">{busy ? '…' : 'Upload'}<input hidden type="file" accept="image/*" onChange={e => e.target.files?.[0] && upload(e.target.files[0], true)} /></label></div>
      {v && !embedUrl(v) && <img src={v} alt="" style={{ maxWidth: 120, borderRadius: 6 }} />}
    </div>;
    case 'media': return <div className="stack media-field">
      <div className="row nowrap"><input className="input" value={v} placeholder={f.placeholder || 'Paste a Google Drive link, or upload'} onChange={e => onChange(e.target.value)} />
        <label className="btn ghost sm">{busy ? 'Uploading…' : f.accept ? 'Upload a file' : 'Upload image or video'}<input hidden type="file" accept={f.accept || 'image/*,video/*'} disabled={busy} onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) upload(file, true); }} /></label>
        {v && <button type="button" className="btn ghost sm" onClick={() => onChange('')}>Remove</button>}</div>
      {v && <MediaPreview src={v} />}
    </div>;
    case 'file': return <FileField id={value || null} accept={f.accept} busy={busy} onChange={onChange}
      onPick={file => { if (f.accept && !f.accept.split(',').includes(file.type)) { alert('Upload a PDF, JPG or PNG.'); return; } upload(file, false); }} />;
    case 'checklist': return <ChecklistInput value={Array.isArray(value) ? value : []} onChange={onChange} />;
    case 'milestones': return <MilestonesInput value={Array.isArray(value) ? value : []} onChange={onChange} />;
    default: return <input className="input" value={v} placeholder={f.placeholder} onChange={e => onChange(e.target.value)} />;
  }
}

const newSid = () => Math.random().toString(36).slice(2, 10);
// a task's subtasks: tick, rename, remove, and a line to add one (Enter adds)
export function ChecklistInput({ value, onChange, compact }: { value: Subtask[]; onChange: (v: Subtask[]) => void; compact?: boolean }) {
  const [text, setText] = useState('');
  const add = () => { const t = text.trim(); if (!t) return; onChange([...value, { id: newSid(), text: t, done: false }]); setText(''); };
  return <div className={'checklist' + (compact ? ' compact' : '')}>
    {value.map((x, n) => <div key={x.id} className={'cl-row' + (x.done ? ' done' : '')}>
      <input type="checkbox" className="tick" checked={x.done} aria-label={`Done: ${x.text}`} onChange={e => onChange(value.map((y, m) => m === n ? { ...y, done: e.target.checked } : y))} />
      <input className="cl-text" value={x.text} aria-label="Subtask" onChange={e => onChange(value.map((y, m) => m === n ? { ...y, text: e.target.value } : y))} />
      <button type="button" className="icon-btn sm" aria-label={`Remove ${x.text}`} onClick={() => onChange(value.filter((_, m) => m !== n))}>{I.x}</button>
    </div>)}
    <div className="cl-row add"><span className="cl-plus">{I.plus}</span>
      <input className="cl-text" value={text} placeholder="Add a subtask" aria-label="Add a subtask" onChange={e => setText(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} onBlur={add} /></div>
  </div>;
}
// a project's milestones: a title and a day each; they show on the Planner calendar
export function MilestonesInput({ value, onChange }: { value: Milestone[]; onChange: (v: Milestone[]) => void }) {
  const [f, setF] = useState({ title: '', date: '' });
  const add = () => { if (!f.title.trim()) return; onChange([...value, { id: newSid(), title: f.title.trim(), date: f.date || null, done: false }]); setF({ title: '', date: '' }); };
  const set = (n: number, p: Partial<Milestone>) => onChange(value.map((y, m) => m === n ? { ...y, ...p } : y));
  return <div className="checklist milestones">
    {value.map((x, n) => <div key={x.id} className={'cl-row' + (x.done ? ' done' : '')}>
      <input type="checkbox" className="tick" checked={x.done} aria-label={`Reached: ${x.title}`} onChange={e => set(n, { done: e.target.checked })} />
      <input className="cl-text" value={x.title} aria-label="Milestone" onChange={e => set(n, { title: e.target.value })} />
      <input className="input sm cl-date" type="date" value={x.date || ''} aria-label="Milestone date" onChange={e => set(n, { date: e.target.value || null })} />
      <button type="button" className="icon-btn sm" aria-label={`Remove ${x.title}`} onClick={() => onChange(value.filter((_, m) => m !== n))}>{I.x}</button>
    </div>)}
    <div className="cl-row add"><span className="cl-plus">{I.plus}</span>
      <input className="cl-text" value={f.title} placeholder="Add a milestone" aria-label="Add a milestone" onChange={e => setF({ ...f, title: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
      <input className="input sm cl-date" type="date" value={f.date} aria-label="New milestone date" onChange={e => setF({ ...f, date: e.target.value })} />
      <button type="button" className="btn ghost sm" disabled={!f.title.trim()} onClick={add}>Add</button></div>
  </div>;
}
const toLocal = (iso: string) => { const d = new Date(iso); if (isNaN(+d)) return ''; return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

// records that point at this one: tasks for a campaign, posts in a campaign, documents for a product…
function Links({ collection, id, onOpen }: { collection: string; id: string; onOpen: (c: string, id: string) => void }) {
  const [links, setLinks] = useState<any[] | null>(null);
  useEffect(() => { api(`/records/${collection}/${id}/links`).then(setLinks).catch(() => setLinks([])); }, [collection, id]);
  if (!links?.length) return null;
  const groups: Record<string, any[]> = {};
  for (const l of links) (groups[l.label] ||= []).push(l);
  return <div style={{ marginTop: 22 }}>
    <div className="eyebrow" style={{ marginBottom: 6 }}>Connected</div>
    {Object.entries(groups).map(([label, items]) => <div key={label} style={{ marginBottom: 10 }}>
      <div className="small strong" style={{ margin: '8px 0 2px' }}>{label} · {items.length}</div>
      {items.sort((a, b) => String(a.date || '').localeCompare(String(b.date || ''))).map(l => <div key={l.id} className="list-item click" onClick={() => onOpen(l.collection, l.id)}>
        <span className="li-title" style={{ flex: 1, fontWeight: 500 }}>{l.title}</span>{l.date && <span className="small muted">{fmtDate(l.date)}</span>}<Status v={l.status} />
      </div>)}
    </div>)}
  </div>;
}

export function RecordDrawer({ collection, record, defaults, onClose, onSaved, extra }: {
  collection: string; record?: Rec | null; defaults?: Record<string, any>; onClose: () => void; onSaved: (r: Rec | null) => void; extra?: (r: Rec) => ReactNode;
}) {
  const def = COLLECTION_MAP[collection];
  const { can, toast } = useSession();
  const [current, setCurrent] = useState<{ collection: string; rec: Rec | null }>({ collection, rec: record || null });
  const [form, setForm] = useState<Record<string, any>>(() => record ? { ...record } : { ...(defaults || {}) });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<'details' | 'history'>('details');
  const [history, setHistory] = useState<any[] | null>(null);
  const cd = COLLECTION_MAP[current.collection];
  const rec = current.rec;
  const path = useLocation().pathname;
  const campaignId = rec ? (current.collection === 'campaigns' ? rec.id : rec.campaign) : null;
  const canEdit = rec ? can(cd.section, 'edit', rec._created_by) : can(cd.section, 'create');
  const canDelete = rec && can(cd.section, 'delete', rec._created_by);
  useEffect(() => { if (tab === 'history' && rec) api(`/records/${current.collection}/${rec.id}/history`).then(setHistory); }, [tab, rec?.id]);
  const jump = async (c: string, id: string) => { try { const r = await api<Rec>(`/records/${c}/${id}`); setCurrent({ collection: c, rec: r }); setForm({ ...r }); setTab('details'); setHistory(null); } catch (e: any) { toast(e.message); } };

  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const payload = Object.fromEntries(cd.fields.filter(f => !f.system && !f.hidden).map(f => [f.key, form[f.key] ?? null]));
      const r = rec ? await api(`/records/${current.collection}/${rec.id}`, { method: 'PATCH', body: payload }) : await api(`/records/${current.collection}`, { body: payload });
      bust(current.collection);
      toast(r._automation || (rec ? 'Saved' : `${cd.singular[0].toUpperCase() + cd.singular.slice(1)} added`));
      onSaved(r); onClose();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  // posts and ideas can be copied from here (and so from the calendar, list and feed): a new record, the original untouched
  const canDuplicate = !!rec && ['posts', 'ideas'].includes(current.collection) && can(cd.section, 'create');
  const duplicate = async () => {
    if (!rec) return;
    try {
      const r = await api(`/records/${current.collection}/${rec.id}/duplicate`, { body: {} });
      bust(current.collection);
      toast(current.collection === 'posts' ? 'Duplicated. The copy is in Unscheduled Posts' : 'Idea duplicated');
      onSaved(r);
    } catch (e: any) { setErr(e.message); }
  };
  const remove = async () => {
    if (!rec || !confirm(`Delete this ${cd.singular}? An admin can restore it.`)) return;
    try { await api(`/records/${current.collection}/${rec.id}`, { method: 'DELETE' }); bust(current.collection); toast('Deleted'); onSaved(null); onClose(); } catch (e: any) { setErr(e.message); }
  };
  // media fields show their own preview, so only plain link fields get the one at the bottom
  const link = ['link', 'drive', 'asset', 'docs'].filter(k => cd.fields.find(f => f.key === k)?.type === 'url').map(k => form[k]).find(Boolean);
  const fields = cd.fields.filter(f => !f.system && !f.hidden);
  return <Drawer title={rec ? titleOf(current.collection, rec) : `New ${cd.singular}`} onClose={onClose}
    footer={canEdit ? <>
      <button className="btn" onClick={save} disabled={busy}>{busy ? 'Saving…' : rec ? 'Save changes' : `Add ${cd.singular}`}</button>
      <button className="btn ghost" onClick={onClose}>Cancel</button><span className="spacer" />
      {canDuplicate && <button className="btn ghost" onClick={duplicate}>{I.copy} Duplicate</button>}
      {canDelete && <button className="btn danger" onClick={remove}>Delete</button>}
    </> : <span className="small muted">You can view this but not change it.</span>}>
    {current.collection !== collection && <button className="btn link small" style={{ marginBottom: 10 }} onClick={() => { setCurrent({ collection, rec: record || null }); setForm(record ? { ...record } : { ...(defaults || {}) }); }}>← Back</button>}
    {rec && <div className="tabs" style={{ marginBottom: 16 }}>
      <button className={tab === 'details' ? 'on' : ''} onClick={() => setTab('details')}>Details</button>
      <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>History</button>
    </div>}
    {err && <div className="error" style={{ marginBottom: 12 }}>{err}</div>}
    {tab === 'details' ? <>
      {campaignId && !path.startsWith(`/marketing/campaigns/${campaignId}`) && <Link className="btn ghost sm open-campaign" style={{ marginBottom: 14 }} to={`/marketing/campaigns/${campaignId}`} onClick={onClose}>
        {current.collection === 'campaigns' ? 'Open the campaign workspace' : 'Open its campaign'} {I.right}</Link>}
      {rec && extra && current.collection === collection && <div style={{ marginBottom: 16 }}>{extra(rec)}</div>}
      {rec?.auto_from && <div className="notice" style={{ marginBottom: 14 }}>Created automatically from a {rec.auto_from}. It moves if that date changes, until it’s completed.</div>}
      <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="form-grid">
          {fields.map(f => f.type === 'checkbox'
            ? <div key={f.key} className="field wide"><FieldInput f={f} value={form[f.key]} onChange={v => setForm(s => ({ ...s, [f.key]: v }))} />{f.help && <span className="help">{f.help}</span>}</div>
            : f.type === 'media' || f.type === 'file' || f.type === 'checklist' || f.type === 'milestones' ? <div key={f.key} className="field wide">{f.label}{f.required && ' *'}
              <FieldInput f={f} value={form[f.key]} onChange={v => setForm(s => ({ ...s, [f.key]: v }))} />
              {f.help && <span className="help">{f.help}</span>}</div>
            : <label key={f.key} className={'field' + (f.wide || f.type === 'longtext' || f.type === 'multiselect' || f.type === 'relations' ? ' wide' : '')}>
              {f.label}{f.required && ' *'}
              <FieldInput f={f} value={form[f.key]} onChange={v => setForm(s => ({ ...s, [f.key]: v }))} />
              {f.help && <span className="help">{f.help}</span>}
            </label>)}
        </div>
      </fieldset>
      {link && embedUrl(link) && <div style={{ marginTop: 20 }}><div className="eyebrow" style={{ marginBottom: 8 }}>Preview</div><Embed url={link} /></div>}
      {rec && <Links collection={current.collection} id={rec.id} onOpen={jump} />}
      {rec && <p className="tiny muted" style={{ marginTop: 20 }}>Added {ago(rec._created_at)} by <Person id={rec._created_by} small /> · edited {ago(rec._updated_at)}</p>}
    </> : <ul className="history">
      {!history ? <li className="muted">Loading…</li> : !history.length ? <li className="muted">No changes yet.</li> : history.map(h => <li key={h.id}>
        <b>{h.actor_name || h.actor_email || 'System'}</b> · <span className="muted">{ago(h.created_at)}</span><div>{h.summary}</div>
        {h.action === 'update' && h.changes && <pre className="diff">{Object.entries(h.changes).map(([k, c]: any) => `${cd.fields.find(f => f.key === k)?.label || k}: ${short(c.from)} → ${short(c.to)}`).join('\n')}</pre>}
      </li>)}
    </ul>}
  </Drawer>;
}
const short = (v: any) => v == null ? '–' : (Array.isArray(v) ? v.join(', ') : String(v)).slice(0, 70);

export function RecordTable({ collection, rows, onOpen, filter }: { collection: string; rows: Rec[]; onOpen: (r: Rec) => void; filter?: (r: Rec) => boolean }) {
  const def = COLLECTION_MAP[collection];
  const { dir } = useSession();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 }>({ k: def.dateField || '_updated_at', dir: def.dateField ? 1 : -1 });
  const sf = def.statusField ? def.fields.find(f => f.key === def.statusField) : null;
  const list = useMemo(() => rows.filter(r => !filter || filter(r)).filter(r => !status || r[def.statusField!] === status)
    .filter(r => !q || JSON.stringify(r).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => String(a[sort.k] ?? '￿').localeCompare(String(b[sort.k] ?? '￿'), undefined, { numeric: true }) * sort.dir), [rows, q, status, sort, filter]);
  const cols = def.listFields.map(k => def.fields.find(f => f.key === k)!);
  const exportCsv = () => download(`asani-${def.key}.csv`, toCsv([def.fields.filter(f => !f.system && !f.hidden).map(f => f.label), ...list.map(r => def.fields.filter(f => !f.system && !f.hidden).map(f => plain(f, r[f.key], dir)))]));
  return <div className="card flush">
    <div className="row" style={{ padding: '12px 14px', borderBottom: '1px solid var(--line-2)' }}>
      <input className="input" style={{ maxWidth: 240 }} placeholder={`Filter ${def.label.toLowerCase()}`} value={q} onChange={e => setQ(e.target.value)} />
      {sf && <select className="select input" style={{ maxWidth: 190 }} value={status} onChange={e => setStatus(e.target.value)}>
        <option value="">Any {sf.label.toLowerCase()}</option>{sf.options!.map(o => <option key={o} value={o}>{optionLabel(o)}</option>)}</select>}
      <span className="spacer" /><span className="small muted">{list.length} of {rows.length}</span>
      <button className="btn ghost sm" onClick={exportCsv}>Export CSV</button>
    </div>
    {list.length === 0 ? <Empty title={rows.length ? 'Nothing matches' : `No ${def.label.toLowerCase()} yet`} /> :
      <div className="table-wrap"><table className="t"><thead><tr>{cols.map(f => <th key={f.key} style={{ cursor: 'pointer' }}
        onClick={() => setSort(s => ({ k: f.key, dir: s.k === f.key ? (s.dir * -1 as 1 | -1) : 1 }))}>{f.label}{sort.k === f.key ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}</th>)}</tr></thead>
        <tbody>{list.map(r => <tr key={r.id} className="click" onClick={() => onOpen(r)}>{cols.map((f, i) => <td key={f.key} className={i === 0 ? 'strong' : ''}><Cell f={f} v={r[f.key]} /></td>)}</tr>)}</tbody>
      </table></div>}
  </div>;
}

export function RecordBoard({ collection, rows, onOpen, onMoved, render }: { collection: string; rows: Rec[]; onOpen: (r: Rec) => void; onMoved: () => void; render?: (r: Rec) => ReactNode }) {
  const def = COLLECTION_MAP[collection];
  const sf = def.fields.find(f => f.key === def.statusField)!;
  const [over, setOver] = useState<string | null>(null);
  const { toast, can } = useSession();
  const move = async (id: string, to: string) => {
    try { await api(`/records/${collection}/${id}`, { method: 'PATCH', body: { [sf.key]: to } }); onMoved(); } catch (e: any) { toast(e.message); }
  };
  const groups = ['', ...sf.options!].map(o => ({ o, items: rows.filter(r => (r[sf.key] || '') === o) })).filter(g => g.o || g.items.length);
  return <div className="board">{groups.map(g => <div key={g.o} className={'col' + (over === g.o ? ' drop' : '')}
    onDragOver={e => { e.preventDefault(); setOver(g.o); }} onDragLeave={() => setOver(null)}
    onDrop={e => { setOver(null); const id = e.dataTransfer.getData('text/record'); if (id) move(id, g.o); }}>
    <h4><span>{g.o ? optionLabel(g.o) : 'No status'}</span><span className="muted">{g.items.length}</span></h4>
    {g.items.map(r => <div key={r.id} className="tile" draggable={can(def.section, 'edit', r._created_by)} onDragStart={e => e.dataTransfer.setData('text/record', r.id)} onClick={() => onOpen(r)}>
      <div className="t">{titleOf(collection, r)}</div>
      {render ? render(r) : <div className="row small muted" style={{ gap: 8 }}>
        {def.dateField && r[def.dateField] && <span>{fmtDate(r[def.dateField])}</span>}
        {r.priority && r.priority !== 'normal' && <Status v={r.priority} />}
        {(r.assignee || r.owner) && <Person id={r.assignee || r.owner} small />}
      </div>}
    </div>)}
  </div>)}</div>;
}

export function CollectionView({ collection, intro, board, defaults, filter, actions, extra, render }: {
  collection: string; intro?: ReactNode; board?: boolean; defaults?: Record<string, any>; filter?: (r: Rec) => boolean; actions?: ReactNode; extra?: (r: Rec) => ReactNode;
  render?: (r: Rec) => ReactNode;   // what a board card shows under its title
}) {
  const def = COLLECTION_MAP[collection];
  const { can } = useSession();
  const { rows, error, reload } = useRecords(collection);
  const [open, setOpen] = useState<Rec | null | 'new'>(null);
  const [mode, setMode] = useState<'table' | 'board'>(board ? 'board' : 'table');
  return <div className="stack" style={{ gap: 14 }}>
    <div className="row">
      {intro && <div className="soft small" style={{ maxWidth: 620 }}>{intro}</div>}
      <span className="spacer" />{actions}
      {def.statusField && <Seg value={mode} onChange={setMode} items={[{ key: 'table', label: 'Table' }, { key: 'board', label: 'Board' }]} />}
      {can(def.section, 'create') && <button className="btn" onClick={() => setOpen('new')}>{I.plus} New {def.singular}</button>}
    </div>
    {error && <div className="error">{error}</div>}
    {!rows ? <div className="card muted small">Loading…</div> : mode === 'board' && def.statusField
      ? <RecordBoard collection={collection} rows={filter ? rows.filter(filter) : rows} onOpen={setOpen} onMoved={reload} render={render} />
      : <RecordTable collection={collection} rows={rows} onOpen={setOpen} filter={filter} />}
    {open && <RecordDrawer collection={collection} record={open === 'new' ? null : open} defaults={defaults} extra={extra} onClose={() => setOpen(null)} onSaved={() => reload()} />}
  </div>;
}

export function OpenRecord({ target, onClose, onSaved }: { target: { collection: string; id: string } | null; onClose: () => void; onSaved?: () => void }) {
  const [rec, setRec] = useState<Rec | null>(null);
  useEffect(() => { setRec(null); if (target) api<Rec>(`/records/${target.collection}/${target.id}`).then(setRec).catch(() => onClose()); }, [target?.collection, target?.id]);
  if (!target || !rec) return null;
  return <RecordDrawer collection={target.collection} record={rec} onClose={onClose} onSaved={() => onSaved?.()} />;
}

// one place to open any record or create one, used by search, quick actions, notifications
export function useOpener() {
  const [target, setTarget] = useState<{ collection: string; id: string } | null>(null);
  const [creating, setCreating] = useState<{ collection: string; defaults?: any } | null>(null);
  return { target, setTarget, creating, setCreating };
}

// an uploaded file kept on the record: a preview, open, download, replace and remove
export function FileField({ id, accept, busy, onChange, onPick }: { id: string | null; accept?: string; busy: boolean; onChange: (v: any) => void; onPick: (f: File) => void }) {
  const [meta, setMeta] = useState<{ name: string; mime: string; size: number } | null>(null);
  useEffect(() => { setMeta(null); if (id) api(`/files/${id}/meta`).then(setMeta).catch(() => setMeta(null)); }, [id]);
  const pick = <label className="btn ghost sm">{busy ? 'Uploading…' : id ? 'Replace' : 'Upload'}<input hidden type="file" accept={accept} disabled={busy} onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) onPick(file); }} /></label>;
  if (!id) return <div className="row file-field"><span className="small muted">No file</span>{pick}</div>;
  const isImg = meta?.mime?.startsWith('image/');
  return <div className="file-field">
    <a className="file-thumb" href={`/api/files/${id}`} target="_blank" rel="noreferrer" aria-label="Preview">
      {isImg ? <img src={`/api/files/${id}`} alt="" /> : <span className="file-kind">{meta?.mime === 'application/pdf' ? 'PDF' : 'FILE'}</span>}</a>
    <div className="stack" style={{ gap: 4, minWidth: 0 }}>
      <span className="small strong file-name">{meta?.name || 'Uploaded file'}</span>
      <span className="row" style={{ gap: 4 }}>
        <a className="btn ghost sm" href={`/api/files/${id}`} target="_blank" rel="noreferrer">Preview</a>
        <a className="btn ghost sm" href={`/api/files/${id}?download=1`} download>Download</a>
        {pick}<button type="button" className="btn ghost sm" onClick={() => onChange(null)}>Remove</button></span>
    </div>
  </div>;
}
