import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CAMPAIGN_STAGES, COLLECTION_MAP, LISTS, campaignStage, optionLabel, type ListKey } from '../../shared/collections';
import { PHASE_LABEL, channelKind, colourOf, duplicateTouchpoint, phaseOf, roas, stageCounts, touchDone, type Phase } from '../../shared/campaigns';
import { api, ago, fmtDate, int, money, pct, useApi, useSession, useStored } from '../lib';
import { useActions } from '../actions';
import { FieldInput, RecordDrawer, RelationName, type Rec } from '../records';
import { Calendar, CalNav, type CalItem } from '../calendar';
import { Empty, I, Person, RateTip, Status, Tabs } from '../ui';
import { thumbUrl } from '../studio';
import { rateTip } from '../sends';

const DEF = COLLECTION_MAP.campaigns;
const field = (k: string) => DEF.fields.find(f => f.key === k)!;
const STAGE_LABEL: Record<string, string> = { planning: 'Planning', upcoming: 'Upcoming', active: 'Active', completed: 'Completed' };

export function Bar({ value, label }: { value: number | null | undefined; label?: string }) {
  const v = value == null ? 0 : Math.max(0, Math.min(1, value));
  return <span className="cbar" role="progressbar" aria-label={label || 'Progress'} aria-valuenow={Math.round(v * 100)} aria-valuemin={0} aria-valuemax={100}>
    <span className="bar-track"><span className="bar-fill" style={{ width: `${v * 100}%` }} /></span>
    <span className="tiny muted num">{value == null ? '–' : `${Math.round(v * 100)}%`}</span></span>;
}
export function Tag({ list, name }: { list: ListKey; name?: string | null }) {
  const { me } = useSession();
  if (!name) return <span className="muted">–</span>;
  return <span className="ctag" style={{ background: colourOf(me.lists?.[list], name) }}>{name}</span>;
}

// ═════════════════════════════════ Landing ═════════════════════════════════
type SortKey = 'name' | 'type' | 'status' | 'start' | 'end' | 'progress' | 'outstanding';
const sortVal = (r: Rec, k: SortKey) => k === 'status' ? CAMPAIGN_STAGES.indexOf(campaignStage(r.status)) : k === 'progress' ? r._progress ?? -1 : k === 'outstanding' ? r._outstanding ?? 0 : String(r[k] || '').toLowerCase() || '￿';

export function CampaignsHome() {
  const { me, can, toast } = useSession();
  const go = useNavigate();
  const { version } = useActions();
  const s = useApi<Rec[]>('/campaigns/summary', [version]);
  const [view, setView] = useStored<'table' | 'board'>('asani.campaigns.view', 'table');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [stage, setStage] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'start', dir: 1 });
  const [params, setParams] = useSearchParams();
  const [creating, setCreatingState] = useState(() => params.get('new') === '1');
  useEffect(() => { if (params.get('new') === '1') setCreatingState(true); }, [params]);
  const setCreating = (v: boolean) => { setCreatingState(v); if (!v && params.get('new')) setParams({}, { replace: true }); };
  const [lists, setLists] = useState(false);
  const rows = s.data || [];
  const counts = stageCounts(rows);
  const types = me.lists?.campaign_types || [];
  const list = useMemo(() => rows
    .filter(r => !q || `${r.name} ${r.description || ''} ${r.objective || ''}`.toLowerCase().includes(q.toLowerCase()))
    .filter(r => !type || String(r.type || '').toLowerCase() === type.toLowerCase())
    .filter(r => !stage || campaignStage(r.status) === stage)
    .sort((a, b) => { const x = sortVal(a, sort.key), y = sortVal(b, sort.key); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; }), [rows, q, type, stage, sort]);
  const move = async (id: string, to: string) => {
    s.setData(rows.map(r => r.id === id ? { ...r, status: to } : r));
    try { await api(`/records/campaigns/${id}`, { method: 'PATCH', body: { status: to } }); } catch (e: any) { toast(e.message); }
    s.reload();
  };
  const Th = ({ k, children, className }: { k: SortKey; children: ReactNode; className?: string }) => <th className={className} aria-sort={sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
    <button className="th-sort" onClick={() => setSort({ key: k, dir: sort.key === k ? (sort.dir === 1 ? -1 : 1) : 1 })}>{children}{sort.key === k && (sort.dir === 1 ? I.up : I.down)}</button></th>;

  return <div className="campaigns">
    <div className="page-head camp-head">
      <div><h1>Campaigns</h1><p>Plan, organise and track everything happening across Aṣani.</p></div>
      <div className="row camp-head-right">
        <div className="camp-counts" aria-label="Campaign counts">
          {(['active', 'upcoming', 'completed'] as const).map(k => <button key={k} className={'camp-count' + (stage === k ? ' on' : '')} onClick={() => setStage(stage === k ? '' : k)}>
            <span className={'sdot ' + k} /><b className="num">{counts[k]}</b> {STAGE_LABEL[k]}</button>)}
        </div>
        {can('marketing', 'create') && <button className="btn" onClick={() => setCreating(true)}>{I.plus} New campaign</button>}
      </div>
    </div>

    <div className="row camp-toolbar">
      <input className="input" style={{ maxWidth: 240 }} placeholder="Search campaigns" aria-label="Search campaigns" value={q} onChange={e => setQ(e.target.value)} />
      <label className="mini-select">Type<select value={type} onChange={e => setType(e.target.value)}><option value="">All</option>{types.map(t => <option key={t.name} value={t.name}>{t.name}</option>)}</select></label>
      <label className="mini-select">Status<select value={stage} onChange={e => setStage(e.target.value)}><option value="">All</option>{CAMPAIGN_STAGES.map(t => <option key={t} value={t}>{STAGE_LABEL[t]}</option>)}</select></label>
      <span className="spacer" />
      {can('marketing', 'edit') && <button className="btn ghost sm" onClick={() => setLists(true)}>Types & channels</button>}
      <div className="seg icon-seg" role="group" aria-label="View">
        <button className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}>{I.list} Table</button>
        <button className={view === 'board' ? 'on' : ''} onClick={() => setView('board')}>{I.grid} Board</button></div>
    </div>

    {s.error && <div className="error">{s.error}</div>}
    {!s.data ? <div className="card muted small">Loading…</div> : !rows.length ? <div className="card"><Empty title="No campaigns yet">
      <p className="small soft">Start with a name. Dates, budget and the rest can wait until you know them.</p>
      {can('marketing', 'create') && <button className="btn" onClick={() => setCreating(true)}>{I.plus} New campaign</button>}</Empty></div>
    : view === 'table' ? <div className="card flush">{!list.length ? <Empty title="Nothing matches" /> : <div className="table-wrap"><table className="t camp-table">
      <thead><tr><Th k="name">Campaign</Th><Th k="type">Type</Th><Th k="status">Status</Th><Th k="start">Start</Th><Th k="end">End</Th><Th k="progress">Progress</Th><Th k="outstanding" className="r">Outstanding</Th></tr></thead>
      <tbody>{list.map(r => <tr key={r.id} className="click" onClick={() => go(`/marketing/campaigns/${r.id}`)}>
        <td><div className="row nowrap" style={{ gap: 10 }}><Cover r={r} /><div><Link className="strong" to={`/marketing/campaigns/${r.id}`} onClick={e => e.stopPropagation()}>{r.name}</Link>
          {r.objective && <div className="tiny muted clamp1">{r.objective}</div>}</div></div></td>
        <td><Tag list="campaign_types" name={r.type} /></td>
        <td><Status v={campaignStage(r.status)} /></td>
        <td className="nowrap">{r.start ? fmtDate(r.start) : <span className="muted">–</span>}</td>
        <td className="nowrap">{r.end ? fmtDate(r.end) : <span className="muted">–</span>}</td>
        <td style={{ minWidth: 140 }}><Bar value={r._progress} /></td>
        <td className="r num">{r._items ? <span className={r._overdue ? 'od' : ''} title={r._overdue ? `${r._overdue} overdue` : undefined}>{r._outstanding}</span> : <span className="muted">–</span>}</td>
      </tr>)}</tbody></table></div>}</div>
    : <Board rows={list} onMove={move} canMove={can('marketing', 'edit')} />}

    {creating && <CampaignForm onClose={() => setCreating(false)} onSaved={r => go(`/marketing/campaigns/${r.id}`)} />}
    {lists && <ListEditor keys={['campaign_types', 'campaign_channels']} onClose={() => setLists(false)} />}
  </div>;
}

function Cover({ r, size = 34 }: { r: Rec; size?: number }) {
  const { me } = useSession();
  const src = thumbUrl(r.cover, 120);
  return src ? <img className="ccover" src={src} alt="" style={{ width: size, height: size }} />
    : <span className="ccover" style={{ width: size, height: size, background: colourOf(me.lists?.campaign_types, r.type) }} aria-hidden="true">{(r.name || '?').trim()[0]?.toUpperCase()}</span>;
}

function Board({ rows, onMove, canMove }: { rows: Rec[]; onMove: (id: string, to: string) => void; canMove: boolean }) {
  const go = useNavigate();
  const [over, setOver] = useState<string | null>(null);
  return <div className="camp-board">{CAMPAIGN_STAGES.map(st => {
    const items = rows.filter(r => campaignStage(r.status) === st);
    return <section key={st} className={'cb-col' + (over === st ? ' drop' : '')} aria-label={STAGE_LABEL[st]} data-stage={st}
      onDragOver={e => { if (!canMove) return; e.preventDefault(); setOver(st); }} onDragLeave={() => setOver(null)}
      onDrop={e => { setOver(null); const id = e.dataTransfer.getData('text/record'); if (id) onMove(id, st); }}>
      <h4><span className={'sdot ' + st} />{STAGE_LABEL[st]}<span className="muted num">{items.length}</span></h4>
      {items.map(r => <article key={r.id} className="cb-card" draggable={canMove} onDragStart={e => e.dataTransfer.setData('text/record', r.id)} onClick={() => go(`/marketing/campaigns/${r.id}`)}>
        {thumbUrl(r.cover) && <img src={thumbUrl(r.cover, 360)!} alt="" className="cb-img" />}
        <div className="cb-body">
          <div className="strong">{r.name}</div>
          <div className="row" style={{ gap: 6, marginTop: 6 }}>{r.type && <Tag list="campaign_types" name={r.type} />}
            <span className="tiny muted">{r.start ? fmtDate(r.start) : 'No dates yet'}{r.end ? ` – ${fmtDate(r.end)}` : ''}</span></div>
          <div style={{ marginTop: 10 }}><Bar value={r._progress} /></div>
          {r._items > 0 && <div className="tiny muted" style={{ marginTop: 4 }}>{r._outstanding} outstanding{r._overdue ? <span className="od"> · {r._overdue} overdue</span> : ''}</div>}
        </div>
      </article>)}
      {!items.length && <div className="cb-empty tiny muted">Drop a campaign here</div>}
    </section>;
  })}</div>;
}

// ═════════════════════════════════ Create / edit ═════════════════════════════════
const CREATE_FIELDS = ['name', 'type', 'status', 'start', 'end', 'description', 'objective', 'audience', 'messaging', 'budget', 'discount_codes', 'cover', 'drive'];
function CampaignForm({ record, onClose, onSaved }: { record?: Rec; onClose: () => void; onSaved: (r: Rec) => void }) {
  const { toast, can } = useSession();
  const go = useNavigate();
  const [form, setForm] = useState<Record<string, any>>(() => record ? { ...record, status: campaignStage(record.status) } : { status: 'planning', make_tasks: false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, v: any) => setForm(f => ({ ...f, [k]: v }));
  const keys = record ? CREATE_FIELDS : [...CREATE_FIELDS, 'make_tasks'];
  const save = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!String(form.name || '').trim()) { setErr('Give the campaign a name.'); return; }
    setBusy(true); setErr(null);
    try {
      const body = Object.fromEntries(keys.map(k => [k, form[k] ?? null]));
      const r = record ? await api(`/records/campaigns/${record.id}`, { method: 'PATCH', body }) : await api('/records/campaigns', { body });
      toast(r._automation || (record ? 'Saved' : 'Campaign created'));
      onSaved(r); onClose();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const remove = async () => {
    if (!record || !confirm('Delete this campaign? Its touchpoints stay, and an admin can restore it.')) return;
    try { await api(`/records/campaigns/${record.id}`, { method: 'DELETE' }); toast('Campaign deleted'); go('/marketing/campaigns'); } catch (e: any) { setErr(e.message); }
  };
  return <div className="modal-scrim" onClick={onClose}><form className="modal camp-form" onClick={e => e.stopPropagation()} onSubmit={save} role="dialog" aria-label={record ? 'Edit campaign' : 'New campaign'}>
    <h2>{record ? 'Campaign details' : 'New campaign'}</h2>
    <p className="small muted" style={{ marginTop: 4 }}>Only the name is needed now. Fill in the rest as plans firm up.</p>
    {err && <div className="error" style={{ margin: '8px 0' }}>{err}</div>}
    <div className="form-grid" style={{ marginTop: 14 }}>
      {keys.map(k => { const f = field(k);
        if (f.type === 'checkbox') return <div key={k} className="field wide"><FieldInput f={f} value={form[k]} onChange={v => set(k, v)} />{f.help && <span className="help">{f.help}</span>}</div>;
        const wide = f.wide || f.type === 'longtext' || f.type === 'media' || k === 'name';
        return f.type === 'media' ? <div key={k} className="field wide">{f.label}<FieldInput f={f} value={form[k]} onChange={v => set(k, v)} />{f.help && <span className="help">{f.help}</span>}</div>
          : <label key={k} className={'field' + (wide ? ' wide' : '')}>{f.label}{f.required && ' *'}<FieldInput f={f} value={form[k]} onChange={v => set(k, v)} />{f.help && <span className="help">{f.help}</span>}</label>;
      })}
    </div>
    <div className="row" style={{ marginTop: 18 }}>
      <button className="btn" type="submit" disabled={busy}>{busy ? 'Saving…' : record ? 'Save changes' : 'Create campaign'}</button>
      <button className="btn ghost" type="button" onClick={onClose}>Cancel</button><span className="spacer" />
      {record && can('marketing', 'delete', record._created_by) && <button type="button" className="btn danger" onClick={remove}>Delete</button>}
    </div>
  </form></div>;
}

// campaign types and channels, editable; renaming one renames it everywhere
function ListEditor({ keys, onClose }: { keys: ListKey[]; onClose: () => void }) {
  const { me, refresh, toast } = useSession();
  const [lists, setLists] = useState(() => Object.fromEntries(keys.map(k => [k, (me.lists?.[k] || LISTS[k].defaults).map(i => ({ ...i, from: i.name as string | null }))])) as Record<string, { name: string; colour: string; from: string | null }[]>);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = (k: string, n: number, p: any) => setLists(l => ({ ...l, [k]: l[k].map((x, i) => i === n ? { ...x, ...p } : x) }));
  const save = async () => {
    setBusy(true); setErr(null);
    try { for (const k of keys) await api(`/marketing/lists/${k}`, { method: 'PUT', body: { items: lists[k] } }); await refresh(); toast('Saved'); onClose(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return <div className="modal-scrim" onClick={onClose}><div className="modal pillar-editor" style={{ padding: 22 }} onClick={e => e.stopPropagation()} role="dialog" aria-label="Edit lists">
    {err && <div className="error" style={{ marginBottom: 10 }}>{err}</div>}
    {keys.map(k => <div key={k} style={{ marginBottom: 18 }}>
      <h2 style={{ marginBottom: 4 }}>{LISTS[k].label}</h2>
      <p className="small muted" style={{ marginTop: 0 }}>Renaming one updates everything that uses it. Removing one leaves existing records as they are.</p>
      <div className="stack" style={{ gap: 8 }}>
        {lists[k].map((x, n) => <div key={n} className="row nowrap pillar-row">
          <input type="color" aria-label="Colour" value={x.colour} onChange={e => set(k, n, { colour: e.target.value })} />
          <input className="input" aria-label={`${LISTS[k].label} name`} value={x.name} onChange={e => set(k, n, { name: e.target.value })} />
          <button className="icon-btn" aria-label="Remove" onClick={() => setLists(l => ({ ...l, [k]: l[k].filter((_, i) => i !== n) }))}>{I.x}</button>
        </div>)}
        <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setLists(l => ({ ...l, [k]: [...l[k], { name: '', colour: '#C9DCCB', from: null }] }))}>{I.plus} Add</button>
      </div></div>)}
    <div className="row"><button className="btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button><button className="btn ghost" onClick={onClose}>Cancel</button></div>
  </div></div>;
}

// ═════════════════════════════════ Workspace ═════════════════════════════════
const VIEWS = [{ key: 'overview', label: 'Overview' }, { key: 'touchpoints', label: 'Touchpoints' }, { key: 'timeline', label: 'Timeline' }, { key: 'results', label: 'Results' }, { key: 'reporting', label: 'Reporting' }] as const;
type ViewKey = typeof VIEWS[number]['key'];
export const workspaceView = (raw?: string): ViewKey => (VIEWS.some(v => v.key === raw) ? raw as ViewKey : 'overview');

export type Workspace = { campaign: Rec; touchpoints: Rec[]; tasks: Rec[]; posts: Rec[]; sends: Rec[]; creators: Rec[]; expenses: Rec[]; launches: Rec[];
  progress: { total: number; done: number; outstanding: number; overdue: number; progress: number | null }; budget: any; activity: any[]; canSee: { planner: boolean; finance: boolean } };

export function CampaignWorkspace() {
  const { id = '', view: rawView } = useParams();
  const view = workspaceView(rawView);
  const go = useNavigate();
  const { can, toast } = useSession();
  const { version } = useActions();
  const w = useApi<Workspace>(`/campaigns/${id}/workspace`, [version]);
  const [editing, setEditing] = useState(false);
  const [touch, setTouch] = useState<{ rec: Rec | null; defaults?: any } | null>(null);
  const d = w.data;
  const reload = () => w.reload();
  if (w.error) return <div className="campaigns"><Link to="/marketing/campaigns" className="back-link">{I.left} Campaigns</Link><div className="card"><Empty title="Campaign not found">{w.error}</Empty></div></div>;
  if (!d) return <div className="campaigns"><Link to="/marketing/campaigns" className="back-link">{I.left} Campaigns</Link><div className="card muted small">Loading…</div></div>;
  const c = d.campaign;
  const canEdit = can('marketing', 'edit', c._created_by);
  const setStage = async (s: string) => {
    w.setData({ ...d, campaign: { ...c, status: s } });
    try { await api(`/records/campaigns/${c.id}`, { method: 'PATCH', body: { status: s } }); } catch (e: any) { toast(e.message); reload(); }
  };
  const ctx: Ctx = { d, reload, openTouch: (rec, defaults) => setTouch({ rec, defaults }), canEdit };
  return <div className="campaigns workspace">
    <Link to="/marketing/campaigns" className="back-link">{I.left} Campaigns</Link>
    <header className="cw-head">
      <Cover r={c} size={52} />
      <div className="cw-title">
        <h1>{c.name}</h1>
        <div className="row" style={{ gap: 8 }}>
          {c.type && <Tag list="campaign_types" name={c.type} />}
          <label className="stage-select"><span className={'sdot ' + campaignStage(c.status)} />
            <select aria-label="Status" value={campaignStage(c.status)} disabled={!canEdit} onChange={e => setStage(e.target.value)}>{CAMPAIGN_STAGES.map(s => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select></label>
          <span className="small soft">{c.start ? fmtDate(c.start) : 'No start date'}{c.end ? ` – ${fmtDate(c.end)}` : ''}</span>
        </div>
      </div>
      <span className="spacer" />
      <div className="cw-progress"><span className="tiny muted">Progress</span><Bar value={d.progress.progress} /></div>
      {canEdit && <button className="btn ghost sm" onClick={() => setEditing(true)}>{I.edit} Edit details</button>}
    </header>
    <Tabs value={view} onChange={(v: ViewKey) => go(`/marketing/campaigns/${id}${v === 'overview' ? '' : '/' + v}`)} items={VIEWS} />
    <div className="cw-body page-fade" key={view}>
      {view === 'overview' && <OverviewTab {...ctx} />}
      {view === 'touchpoints' && <TouchpointsTab {...ctx} />}
      {view === 'timeline' && <TimelineTab {...ctx} />}
      {view === 'results' && <ResultsTab {...ctx} />}
      {view === 'reporting' && <ReportingTab {...ctx} />}
    </div>
    {editing && <CampaignForm record={c} onClose={() => setEditing(false)} onSaved={reload} />}
    {touch && <RecordDrawer collection="touchpoints" record={touch.rec} defaults={{ campaign: c.id, status: 'planned', ...touch.defaults }} onClose={() => setTouch(null)} onSaved={reload} />}
  </div>;
}
type Ctx = { d: Workspace; reload: () => void; openTouch: (rec: Rec | null, defaults?: any) => void; canEdit: boolean };

// ─────────────── Overview ───────────────
function OverviewTab({ d, openTouch, canEdit }: Ctx) {
  const c = d.campaign;
  const { open, create } = useActions();
  const { can } = useSession();
  const today = new Date().toISOString().slice(0, 10);
  const work = [...d.touchpoints.map(t => ({ id: t.id, col: 'touchpoints', title: t.title, due: t.due, done: touchDone(t, d.tasks), rec: t })),
    ...d.tasks.filter(t => !d.touchpoints.some(x => x.task === t.id)).map(t => ({ id: t.id, col: 'tasks', title: t.title, due: t.due, done: t.status === 'completed', rec: t }))];
  const upcoming = work.filter(x => !x.done && x.due).sort((a, b) => String(a.due).localeCompare(String(b.due))).slice(0, 6);
  const b = d.budget;
  const linked = [
    { label: 'Posts', n: d.posts.filter(x => !x._elsewhere).length, to: '/marketing/content?tab=calendar' },
    { label: 'Email & SMS sends', n: d.sends.filter(x => !x._elsewhere).length, to: '/marketing/email' },
    { label: 'Influencers & PR', n: d.creators.filter(x => !x._elsewhere).length, to: '/marketing/creators' },
    ...(d.canSee.planner ? [{ label: 'Planner tasks', n: d.tasks.filter(x => !x._elsewhere).length, to: '/planner/tasks' }] : []),
  ];
  const brief = [['Objective', c.objective], ['Target audience', c.audience], ['Key messaging', c.messaging]].filter(([, v]) => v);
  return <div className="cw-split">
    <div className="stack" style={{ gap: 16 }}>
      <section className="card">
        <div className="eyebrow">About</div>
        {c.description ? <p className="cw-desc">{c.description}</p> : <p className="small muted">No description yet.</p>}
        {brief.length > 0 && <dl className="cw-brief">{brief.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>}
        {(c.drive || c.assets) && <div className="row" style={{ gap: 8, marginTop: 14 }}>
          {c.drive && <a className="btn ghost sm" href={c.drive} target="_blank" rel="noreferrer">{I.link} Drive folder {I.ext}</a>}
          {c.assets && <a className="btn ghost sm" href={c.assets} target="_blank" rel="noreferrer">Creative assets {I.ext}</a>}</div>}
      </section>

      <section className="card">
        <div className="card-head"><h2>Budget</h2>{d.canSee.finance && can('finance', 'create') && <button className="btn ghost sm" onClick={() => create('expenses', { campaign: c.id, date: today, category: 'marketing' })}>{I.plus} Log an expense</button>}</div>
        {b.allocated == null && b.actual === 0 && b.estimated == null ? <p className="small muted">No budget or costs yet. Add a budget in Edit details, and estimated or actual costs on touchpoints.</p> : <>
          <div className="budget-row">
            <div><span className="tiny muted">Allocated</span><b className="num">{b.allocated != null ? money(b.allocated) : '–'}</b></div>
            <div><span className="tiny muted">Estimated</span><b className="num">{b.estimated != null ? money(b.estimated) : '–'}</b></div>
            <div><span className="tiny muted">Actual</span><b className="num">{money(b.actual)}</b></div>
            <div><span className="tiny muted">Remaining</span><b className={'num' + (b.remaining != null && b.remaining < 0 ? ' od' : '')}>{b.remaining != null ? money(b.remaining) : '–'}</b></div>
          </div>
          {b.allocated ? <div className="bar-track" style={{ marginTop: 12 }}><div className={'bar-fill' + (b.actual > b.allocated ? ' over' : '')} style={{ width: `${Math.min(100, (b.actual / b.allocated) * 100)}%` }} /></div> : null}
          {(b.lines.length > 0 || b.expenses.length > 0) && <details className="budget-lines"><summary className="small">Costs by activity</summary>
            <table className="t"><thead><tr><th>Activity</th><th className="r">Estimated</th><th className="r">Actual</th></tr></thead><tbody>
              {b.lines.map((l: any) => <tr key={l.id} className="click" onClick={() => openTouch(d.touchpoints.find(t => t.id === l.id) || null)}><td>{l.title}{l.fromExpense && <span className="tiny muted"> · from Finance</span>}</td><td className="r num">{l.estimated != null ? money(l.estimated, 2) : '–'}</td><td className="r num">{l.actual != null ? money(l.actual, 2) : '–'}</td></tr>)}
              {b.expenses.map((e: any) => <tr key={e.id} className="click" onClick={() => open('expenses', e.id)}><td>{e.name} <span className="tiny muted">· expense</span></td><td className="r muted">–</td><td className="r num">{money(e.amount, 2)}</td></tr>)}
            </tbody></table></details>}
        </>}
      </section>

      <section className="card">
        <div className="card-head"><h2>Linked across HQ</h2></div>
        <div className="linked-grid">{linked.map(l => <Link key={l.label} to={l.to} className="linked-cell"><b className="num">{l.n}</b><span className="small soft">{l.label}</span></Link>)}</div>
        <p className="tiny muted" style={{ marginBottom: 0 }}>Records stay in their own section and point at this campaign, so nothing is entered twice.</p>
      </section>
    </div>

    <div className="stack" style={{ gap: 16 }}>
      <section className="card">
        <div className="eyebrow">Progress</div>
        <div className="prog-big"><b className="num">{d.progress.progress == null ? '–' : `${Math.round(d.progress.progress * 100)}%`}</b><Bar value={d.progress.progress} /></div>
        <div className="stat-trio">
          <div><b className="num">{d.progress.done}</b><span className="tiny muted">Completed</span></div>
          <div><b className="num">{d.progress.outstanding}</b><span className="tiny muted">Outstanding</span></div>
          <div><b className={'num' + (d.progress.overdue ? ' od' : '')}>{d.progress.overdue}</b><span className="tiny muted">Overdue</span></div>
        </div>
      </section>

      <section className="card">
        <div className="card-head"><h2>Upcoming deadlines</h2>{canEdit && <button className="btn ghost sm" onClick={() => openTouch(null)}>{I.plus} Touchpoint</button>}</div>
        {!upcoming.length ? <p className="small muted">Nothing due. Add touchpoints with dates to see them here.</p> :
          <ul className="dl-list">{upcoming.map(x => <li key={x.id} className="click" onClick={() => x.col === 'touchpoints' ? openTouch(x.rec) : open('tasks', x.id)}>
            <span className={'dl-date' + (String(x.due).slice(0, 10) < today ? ' od' : '')}>{fmtDate(x.due)}</span><span className="clamp1">{x.title}</span></li>)}</ul>}
      </section>

      <section className="card">
        <div className="card-head"><h2>Recent activity</h2></div>
        {!d.activity.length ? <p className="small muted">No activity yet.</p> :
          <ul className="act-list">{d.activity.slice(0, 6).map(a => <li key={a.id}><span className="small">{a.summary}</span><span className="tiny muted">{a.actor_name || 'Aṣani HQ'} · {ago(a.created_at)}</span></li>)}</ul>}
      </section>
    </div>
  </div>;
}

// ─────────────── Touchpoints ───────────────
function TouchpointsTab({ d, reload, openTouch, canEdit }: Ctx) {
  const { me, can, toast } = useSession();
  const { open } = useActions();
  const [closed, setClosed] = useStored<string[]>('asani.camp.closed', []);
  const [lists, setLists] = useState(false);
  const channels = me.lists?.campaign_channels || [];
  const used = [...new Set(d.touchpoints.map(t => t.channel).filter(Boolean))] as string[];
  const names = [...channels.map(c => c.name), ...used.filter(u => !channels.some(c => c.name.toLowerCase() === u.toLowerCase()))];
  const of = (name: string | null) => d.touchpoints.filter(t => name ? String(t.channel || '').toLowerCase() === name.toLowerCase() : !t.channel)
    .sort((a, b) => String(a.due || '￿').localeCompare(String(b.due || '￿')));
  const groups = [...names.map(n => ({ name: n as string | null, items: of(n) })), { name: null, items: of(null) }].filter(g => g.items.length);
  const empty = names.filter(n => !of(n).length);
  const act = async (fn: () => Promise<any>, msg: string) => { try { const r = await fn(); toast(msg); reload(); return r; } catch (e: any) { toast(e.message); } };
  const toggle = (t: Rec) => act(() => api(`/records/touchpoints/${t.id}`, { method: 'PATCH', body: { status: touchDone(t, d.tasks) ? 'in progress' : 'completed' } }), touchDone(t, d.tasks) ? 'Marked not done' : 'Marked done');
  const dup = (t: Rec) => act(() => api('/records/touchpoints', { body: duplicateTouchpoint(t) }), 'Touchpoint duplicated');
  const del = (t: Rec) => { if (confirm(`Delete “${t.title}”? Linked posts, sends and tasks are kept.`)) act(() => api(`/records/touchpoints/${t.id}`, { method: 'DELETE' }), 'Touchpoint deleted'); };
  const task = (t: Rec) => act(() => api(`/touchpoints/${t.id}/task`, { body: {} }), 'Task added to the Planner');
  const make = (t: Rec, kind: 'post' | 'send') => act(async () => { const r = await api(`/touchpoints/${t.id}/make`, { body: { kind } }); open(r.collection, r.id); return r; }, kind === 'post' ? 'Post started in Content Studio' : 'Send added to the Email & SMS plan');
  const find = (rows: Rec[], id?: string) => id ? rows.find(r => r.id === id) : null;
  return <div className="stack" style={{ gap: 14 }}>
    <div className="row">
      <p className="small soft" style={{ margin: 0, maxWidth: 620 }}>Every activity in the campaign, by channel. Link each one to the post, send, contact or task it’s about: the record stays in its own section.</p>
      <span className="spacer" />
      {can('marketing', 'edit') && <button className="btn ghost sm" onClick={() => setLists(true)}>Edit channels</button>}
      {canEdit && <button className="btn" onClick={() => openTouch(null)}>{I.plus} Add touchpoint</button>}
    </div>
    {!d.touchpoints.length && <div className="card"><Empty title="No touchpoints yet"><p className="small soft">Add the posts, emails, influencer gifting, events and ads that make up this campaign.</p></Empty></div>}
    {groups.map(g => { const key = g.name || '—'; const isClosed = closed.includes(key); const colour = colourOf(channels, g.name);
      return <section key={key} className="tp-group card flush" data-channel={key}>
        <button className="tp-head" aria-expanded={!isClosed} onClick={() => setClosed(isClosed ? closed.filter(x => x !== key) : [...closed, key])}>
          <span className="tp-swatch" style={{ background: colour }} /><span className="strong">{g.name || 'No channel'}</span>
          <span className="tiny muted">{g.items.filter(t => touchDone(t, d.tasks)).length}/{g.items.length} done</span><span className="spacer" />{isClosed ? I.down : I.up}</button>
        {!isClosed && <div className="tp-list">
          {g.items.map(t => { const done = touchDone(t, d.tasks); const post = find(d.posts, t.post), send = find(d.sends, t.send), creator = find(d.creators, t.creator), tk = find(d.tasks, t.task), exp = find(d.expenses, t.expense);
            const kind = channelKind(t.channel);
            return <div key={t.id} className={'tp-row' + (done ? ' done' : '')} data-id={t.id}>
              <button className={'tp-check' + (done ? ' on' : '')} aria-label={done ? `Mark “${t.title}” not done` : `Mark “${t.title}” done`} disabled={!canEdit} onClick={() => toggle(t)}>{done && I.check}</button>
              <div className="touch-main" onClick={() => openTouch(t)}>
                <div className="tp-title">{t.milestone && <span className="ms" title="Key milestone">◆</span>}{t.title}</div>
                <div className="tp-meta">
                  <span className={t.due && !done && String(t.due).slice(0, 10) < new Date().toISOString().slice(0, 10) ? 'od' : ''}>{t.due ? fmtDate(t.due, true) : 'No date'}</span>
                  {t.owner && <Person id={t.owner} />}
                  {(t.est_cost != null || t.actual_cost != null || exp) && <span className="num">{exp ? money(exp.amount) : t.actual_cost != null ? money(t.actual_cost) : `~${money(t.est_cost)}`}</span>}
                </div>
                <div className="tp-links" onClick={e => e.stopPropagation()}>
                  {post && <LinkChip label="Post" title={post.title} status={post.status} onClick={() => open('posts', post.id)} />}
                  {send && <LinkChip label={send.channel === 'sms' ? 'SMS' : 'Email'} title={send.name} status={send.status} onClick={() => open('crm', send.id)} />}
                  {creator && <LinkChip label="Contact" title={creator.name} status={creator.status} onClick={() => open('creators', creator.id)} />}
                  {tk && <LinkChip label="Task" title={tk.title} status={tk.status} onClick={() => open('tasks', tk.id)} />}
                  {t.task && !tk && !d.canSee.planner && <span className="lchip muted">Planner task</span>}
                  {exp && <LinkChip label="Expense" title={exp.name} onClick={() => open('expenses', exp.id)} />}
                  {t.link && <a className="lchip" href={t.link} target="_blank" rel="noreferrer">{I.link} Asset</a>}
                  {canEdit && !t.task && can('planner', 'create') && <button className="lchip add" onClick={() => task(t)}>{I.plus} Planner task</button>}
                  {canEdit && kind === 'post' && !t.post && <button className="lchip add" onClick={() => make(t, 'post')}>{I.plus} Start post</button>}
                  {canEdit && kind === 'send' && !t.send && <button className="lchip add" onClick={() => make(t, 'send')}>{I.plus} Start send</button>}
                </div>
              </div>
              <Status v={done ? 'completed' : t.status} />
              {canEdit && <span className="row-actions nowrap">
                <button className="icon-btn" aria-label={`Edit “${t.title}”`} title="Edit" onClick={() => openTouch(t)}>{I.edit}</button>
                <button className="icon-btn" aria-label={`Duplicate “${t.title}”`} title="Duplicate" onClick={() => dup(t)}>{I.copy}</button>
                <button className="icon-btn" aria-label={`Delete “${t.title}”`} title="Delete" onClick={() => del(t)}>{I.trash}</button></span>}
            </div>; })}
          {canEdit && <button className="tp-add small" onClick={() => openTouch(null, { channel: g.name })}>{I.plus} Add to {g.name || 'this list'}</button>}
        </div>}
      </section>; })}
    {canEdit && empty.length > 0 && <div className="row tp-more"><span className="tiny muted">Add to</span>{empty.map(n => <button key={n} className="lchip add" onClick={() => openTouch(null, { channel: n })}>
      <span className="tp-swatch" style={{ background: colourOf(channels, n) }} />{n}</button>)}</div>}
    {lists && <ListEditor keys={['campaign_channels']} onClose={() => setLists(false)} />}
  </div>;
}
function LinkChip({ label, title, status, onClick }: { label: string; title: string; status?: string; onClick: () => void }) {
  return <button className="lchip" onClick={onClick} title={`Open ${label.toLowerCase()}`}><span className="lchip-k">{label}</span><span className="clamp1">{title}</span>{status && <span className="tiny muted">· {optionLabel(status)}</span>}</button>;
}

// ─────────────── Timeline ───────────────
type TItem = { id: string; col: string; title: string; date: string | null; done: boolean; milestone: boolean; channel: string | null; status?: string; rec?: Rec };
export function timelineItems(d: Pick<Workspace, 'campaign' | 'touchpoints' | 'tasks'>): TItem[] {
  const c = d.campaign;
  const out: TItem[] = [
    ...d.touchpoints.map(t => ({ id: t.id, col: 'touchpoints', title: t.title, date: t.due || null, done: touchDone(t, d.tasks), milestone: !!t.milestone, channel: t.channel || null, status: t.status, rec: t })),
    ...d.tasks.filter(t => !d.touchpoints.some(x => x.task === t.id)).map(t => ({ id: t.id, col: 'tasks', title: t.title, date: t.due || null, done: t.status === 'completed', milestone: false, channel: null, status: t.status, rec: t })),
  ];
  if (c.start) out.push({ id: 'start', col: 'campaign', title: 'Campaign starts', date: c.start, done: false, milestone: true, channel: null });
  if (c.end) out.push({ id: 'end', col: 'campaign', title: 'Campaign ends', date: c.end, done: false, milestone: true, channel: null });
  return out.sort((a, b) => String(a.date || '￿').localeCompare(String(b.date || '￿')) || (a.col === 'campaign' ? -1 : 1));
}
function TimelineTab({ d, reload, openTouch }: Ctx) {
  const { me, toast } = useSession();
  const { open } = useActions();
  const [mode, setMode] = useStored<'list' | 'calendar'>('asani.camp.timeline', 'list');
  const c = d.campaign;
  const [anchor, setAnchor] = useState(() => new Date((c.start || new Date().toISOString().slice(0, 10)).slice(0, 10) + 'T12:00:00'));
  const items = timelineItems(d);
  const channels = me.lists?.campaign_channels || [];
  const click = (x: { id: string; col: string; rec?: Rec }) => x.col === 'touchpoints' ? openTouch(x.rec || null) : x.col === 'tasks' ? open('tasks', x.id) : null;
  const today = new Date().toISOString().slice(0, 10);
  const phases: Phase[] = ['before', 'during', 'after', 'undated'];
  const cal: CalItem[] = items.filter(x => x.date).map(x => ({ id: x.id, collection: x.col === 'campaign' ? 'campaigns' : x.col, source: 'hq', title: (x.milestone ? '◆ ' : '') + x.title,
    start: x.date!, allDay: true, category: 'campaign', status: x.status, done: x.done, colour: x.col === 'campaign' ? '#23263A' : colourOf(channels, x.channel), locked: x.col === 'campaign' }));
  const onMove = async (i: CalItem, day: string) => {
    if (i.collection === 'campaigns') return;
    const col = i.collection, key = 'due';
    const cur = items.find(x => x.id === i.id)?.date || '';
    const time = cur.length > 10 ? cur.slice(10) : 'T09:00:00.000Z';
    try { await api(`/records/${col}/${i.id}`, { method: 'PATCH', body: { [key]: day + time } }); reload(); } catch (e: any) { toast(e.message); }
  };
  return <div className="stack" style={{ gap: 14 }}>
    <div className="row">
      <div className="seg icon-seg" role="group" aria-label="Timeline view">
        <button className={mode === 'list' ? 'on' : ''} onClick={() => setMode('list')}>{I.list} List</button>
        <button className={mode === 'calendar' ? 'on' : ''} onClick={() => setMode('calendar')}>{I.grid} Calendar</button></div>
      {mode === 'calendar' && <CalNav view="month" anchor={anchor} setAnchor={setAnchor} />}
      <span className="spacer" />
      <span className="tiny muted row" style={{ gap: 12 }}><span><span className="ms">◆</span> milestone</span><span><span className="tl-dot done" /> done</span><span><span className="tl-dot" /> planned</span></span>
    </div>
    {!items.length ? <div className="card"><Empty title="Nothing on the timeline yet"><p className="small soft">Add dates to the campaign and its touchpoints.</p></Empty></div>
      : mode === 'calendar' ? <div className="card flush cal-card"><Calendar view="month" anchor={anchor} items={cal} onItem={i => click({ id: i.id, col: i.collection, rec: items.find(x => x.id === i.id)?.rec })} onMove={onMove} /></div>
      : <div className="timeline">{phases.map(p => { const list = items.filter(x => (x.col === 'campaign' ? 'during' : phaseOf(x.date, c.start, c.end)) === p);
        if (!list.length) return null;
        return <section key={p} className={'tl-phase ' + p}><h3 className="tl-label">{PHASE_LABEL[p]}</h3>
          <ol className="tl-list">{list.map(x => <li key={x.col + x.id} className={'tl-item' + (x.done ? ' done' : '') + (x.milestone ? ' milestone' : '') + (x.col === 'campaign' ? ' camp' : '')} onClick={() => click(x)}>
            <span className={'tl-date' + (!x.done && x.date && x.date.slice(0, 10) < today && x.col !== 'campaign' ? ' od' : '')}>{x.date ? fmtDate(x.date) : '–'}</span>
            <span className={'tl-dot' + (x.done ? ' done' : '')} style={x.col !== 'campaign' && !x.done ? { borderColor: colourOf(channels, x.channel) } : undefined}>{x.milestone && <span className="ms">◆</span>}</span>
            <span className="tl-title">{x.title}</span>
            {x.channel && <span className="tiny muted">{x.channel}</span>}
            {x.col === 'tasks' && <span className="tiny muted">Planner task</span>}
            {x.col !== 'campaign' && <Status v={x.done ? 'completed' : x.status} />}
          </li>)}</ol></section>; })}</div>}
  </div>;
}

// ─────────────── Results ───────────────
const RESULT_TEXT = ['r_email', 'r_social', 'r_influencer', 'r_outcomes', 'r_worked', 'r_improve', 'results'];
function ResultsTab({ d, reload, canEdit }: Ctx) {
  const c = d.campaign;
  const { toast } = useSession();
  const r = useApi<any>(`/campaigns/${c.id}/results`, []);
  const [form, setForm] = useState<Record<string, any>>(() => Object.fromEntries(['r_revenue', 'r_spend', 'r_orders', 'r_traffic', ...RESULT_TEXT].map(k => [k, c[k] ?? ''])));
  const [busy, setBusy] = useState(false);
  useEffect(() => { setForm(Object.fromEntries(['r_revenue', 'r_spend', 'r_orders', 'r_traffic', ...RESULT_TEXT].map(k => [k, c[k] ?? '']))); }, [c.id, c._updated_at]);
  const set = (k: string, v: any) => setForm(f => ({ ...f, [k]: v }));
  const save = async () => {
    setBusy(true);
    try { await api(`/records/campaigns/${c.id}`, { method: 'PATCH', body: form }); toast('Results saved'); reload(); } catch (e: any) { toast(e.message); } finally { setBusy(false); }
  };
  const num = (v: any) => v === '' || v == null ? null : Number(v);
  const x = r.data;
  const sh = x?.shopify, kl = x?.klaviyo, ig = x?.instagram;
  const att = sh?.attributed;
  return <div className="stack" style={{ gap: 16 }}>
    <div className="notice small">Only figures that can be traced to this campaign count as its results: orders that used its discount codes, Klaviyo results of its own sends, and insights of its own Instagram posts. Store-wide sales in the same dates are shown separately as general business performance.</div>

    <div className="res-grid">
      <section className="card res-card">
        <div className="card-head"><h2>Shopify</h2>{sh?.connected && !sh.hidden && <span className="tiny muted">{c.start ? `${fmtDate(c.start)} – ${c.end ? fmtDate(c.end) : 'today'}` : ''}</span>}</div>
        {!x ? <p className="small muted">{r.error || 'Loading…'}</p> : sh.hidden ? <p className="small muted">You don’t have access to Commerce.</p>
          : sh.connected === false ? <p className="small muted">Shopify isn’t connected.</p> : sh.needsDates ? <p className="small muted">Add a start date to see sales for the campaign period.</p>
          : sh.notStarted ? <p className="small muted">The campaign hasn’t started yet.</p> : sh.error ? <div className="error small">{sh.error}</div> : <>
            <div className="res-label">Attributed to this campaign</div>
            {att ? <div className="res-figs"><Fig k="Revenue" v={money(att.totalSales, 2)} /><Fig k="Orders" v={int(att.orders)} /><Fig k="Avg order" v={money(att.aov, 2)} /></div>
              : <p className="small muted">Add the campaign’s discount codes in Edit details to attribute orders. Nothing is attributed without them.</p>}
            {att && sh.byCode?.length > 1 && <div className="tiny muted">{sh.byCode.map((b: any) => `${b.code}: ${b.orders} orders`).join(' · ')}</div>}
            <div className="res-label general">General business performance <span className="tiny muted">(all store orders in these dates, not attributed)</span></div>
            <div className="res-figs muted-figs"><Fig k="Store sales" v={money(sh.store.totalSales, 2)} /><Fig k="Orders" v={int(sh.store.orders)} /></div>
            {sh.truncated && <p className="tiny muted">Only the most recent 2,000 orders were counted.</p>}
          </>}
      </section>

      <section className="card res-card">
        <div className="card-head"><h2>Klaviyo</h2></div>
        {!x ? <p className="small muted">Loading…</p> : kl.error ? <div className="error small">{kl.error}</div> : kl.connected === false ? <p className="small muted">Klaviyo isn’t connected.</p>
          : !kl.sends ? <p className="small muted">No email or SMS sends are linked to this campaign.</p>
          : !kl.linked ? <p className="small muted">{kl.sends} send{kl.sends > 1 ? 's' : ''} planned. Paste each send’s Klaviyo campaign ID on it to pull its results.</p> : <>
            <div className="res-label">Results of this campaign’s sends (Klaviyo’s attribution)</div>
            <table className="t compact"><thead><tr><th>Send</th><th className="r">Recipients</th><th className="r">Open</th><th className="r">Click</th><th className="r">Revenue</th></tr></thead><tbody>
              {kl.rows.map((s: any) => <tr key={s.id}><td>{s.name}</td>{s.found ? <><td className="r num">{int(s.recipients)}</td><td className="r num">{s.channel === 'sms' ? '–' : pct(s.open_rate)}</td><td className="r num">{pct(s.click_rate)}</td><td className="r num">{s.conversion_value != null ? money(s.conversion_value, 2) : '–'}</td></>
                : <td colSpan={4} className="tiny muted">No report from Klaviyo yet (only the last 90 days are available)</td>}</tr>)}</tbody></table>
          </>}
      </section>

      <section className="card res-card">
        <div className="card-head"><h2>Instagram</h2></div>
        {!x ? <p className="small muted">Loading…</p> : ig.error ? <div className="error small">{ig.error}</div> : !ig.planned ? <p className="small muted">No Content Studio posts are linked to this campaign.</p>
          : !ig.connected && !ig.matched ? <p className="small muted">Instagram isn’t connected.</p> : !ig.matched ? <p className="small muted">{ig.planned} post{ig.planned > 1 ? 's' : ''} planned. Insights appear once they’re published and matched.</p> : <>
            <div className="res-label">Insights of this campaign’s {ig.matched} published post{ig.matched > 1 ? 's' : ''}</div>
            <div className="res-figs"><Fig k="Reach" v={int(ig.totals.reach)} /><Fig k="Views" v={int(ig.totals.views)} /><Fig k="Interactions" v={int(ig.totals.interactions)} /></div>
            <ul className="res-posts">{ig.posts.slice(0, 5).map((p: any) => <li key={p.id}><a href={p.permalink} target="_blank" rel="noreferrer" className="clamp1">{p.title || 'Instagram post'}</a><span className="tiny muted num">{int(p.reach)} reach · {int(p.interactions)} interactions</span></li>)}</ul>
          </>}
      </section>
    </div>

    <section className="card">
      <div className="card-head"><h2>Campaign results</h2><span className="tiny muted">Optional. Enter what you can confirm.</span></div>
      <fieldset disabled={!canEdit} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="res-inputs">
          <Num k="r_revenue" form={form} set={set} hint={att ? { label: `Use ${money(att.totalSales, 2)} from Shopify codes`, v: att.totalSales } : null} />
          <Num k="r_spend" form={form} set={set} hint={d.budget.actual ? { label: `Use ${money(d.budget.actual, 2)} actual costs`, v: d.budget.actual } : null} />
          <div className="field"><span>Return on spend</span><div className="roas num">{roas(num(form.r_revenue), num(form.r_spend)) != null ? `${roas(num(form.r_revenue), num(form.r_spend))}×` : '–'}</div><span className="help">Attributed revenue ÷ total expenditure.</span></div>
          <Num k="r_orders" form={form} set={set} hint={att ? { label: `Use ${att.orders} from Shopify codes`, v: att.orders } : null} />
          <Num k="r_traffic" form={form} set={set} />
        </div>
        <div className="res-notes">
          {RESULT_TEXT.map(k => <label key={k} className={'field' + (k === 'results' ? ' full' : '')}>{field(k).label}<textarea className="input" value={form[k] ?? ''} onChange={e => set(k, e.target.value)}
            placeholder={k === 'results' ? 'What you learned, and what to do next time.' : ''} /></label>)}
        </div>
      </fieldset>
      {canEdit && <div className="row" style={{ marginTop: 14 }}><button className="btn" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save results'}</button></div>}
    </section>
  </div>;
}
// ─────────────── Reporting ───────────────
// every piece of content in the campaign, its live link and its results, in one place
function ReportingTab({ d }: Ctx) {
  const { open } = useActions();
  const r = useApi<any>(`/campaigns/${d.campaign.id}/reporting`, [d.campaign._updated_at, d.posts.length, d.sends.length, d.creators.length]);
  const x = r.data;
  if (!x) return <div className="card muted small">{r.error || 'Loading…'}</div>;
  const t = x.totals;
  const na = <span className="muted" title="Not available">—</span>;
  const n = (v: number | null | undefined) => v == null ? na : int(v);
  const live = (href?: string | null, label = 'View live') => href ? <a className="crm-link" href={href} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()}>{label} {I.ext}</a> : <span className="muted">–</span>;
  return <div className="stack camp-report" style={{ gap: 16 }}>
    <div className="notice small">Everything that went into this campaign, with its live link and results. Figures are shown only where they’ve been reported: Instagram insights for matched posts, Klaviyo results for sends with a campaign ID, and what’s been noted on each influencer.</div>
    {x.notes?.length > 0 && <div className="notice small unavail">{x.notes.map((m: string) => <div key={m}>{m}</div>)}</div>}
    <div className="rep-sum">
      <div className="fig"><span className="tiny muted">Pieces of content</span><b className="num">{int(t.pieces)}</b></div>
      <div className="fig"><span className="tiny muted">Influencer posts live</span><b className="num">{int(t.influencer_live)} <span className="tiny muted">of {int(t.influencers)}</span></b></div>
      <div className="fig"><span className="tiny muted">Instagram reach</span><b className="num">{n(t.reach)}</b></div>
      <div className="fig"><span className="tiny muted">Interactions</span><b className="num">{n(t.interactions)}</b></div>
      <div className="fig"><span className="tiny muted">Email & SMS recipients</span><b className="num">{n(t.recipients)}</b></div>
      <div className="fig"><span className="tiny muted">Email & SMS revenue</span><b className="num">{t.email_revenue == null ? na : money(t.email_revenue, 2)}</b></div>
    </div>

    <section className="card flush rep-sec" data-sec="influencers">
      <div className="card-head pad"><h2>Influencer collaborations</h2><span className="tiny muted">{x.influencers.length} contact{x.influencers.length === 1 ? '' : 's'}</span></div>
      {!x.influencers.length ? <p className="small muted pad">No influencer or PR contacts are linked to this campaign. Set the campaign on a contact in Influencer & PR, or link one from a touchpoint.</p>
        : <div className="table-wrap"><table className="t"><thead><tr><th>Contact</th><th>Status</th><th>Product gifted</th><th className="r">Audience</th><th className="r">Cost</th><th>Results</th><th>Live link</th></tr></thead>
        <tbody>{x.influencers.map((i: any) => <tr key={i.id} className="click" data-id={i.id} onClick={() => open('creators', i.id)}>
          <td><b>{i.name}</b>{i.handle && <div className="tiny muted">{i.handle}{i.platform ? ` · ${optionLabel(i.platform)}` : ''}</div>}</td>
          <td>{i.status ? <Status v={i.status} /> : <span className="muted">–</span>}</td>
          <td className="small">{i.products.length ? <RelationName collection="products" id={i.products} /> : i.gifted || <span className="muted">–</span>}</td>
          <td className="r num">{n(i.audience)}</td>
          <td className="r num">{i.cost == null ? <span className="muted">–</span> : money(i.cost, 2)}</td>
          <td className="small rep-notes">{i.results || <span className="muted">–</span>}</td>
          <td>{live(i.live)}</td>
        </tr>)}</tbody></table></div>}
    </section>

    <section className="card flush rep-sec" data-sec="content">
      <div className="card-head pad"><h2>Social content</h2><span className="tiny muted">{x.content.length} post{x.content.length === 1 ? '' : 's'}{!x.connected.instagram ? ' · Instagram isn’t connected' : ''}</span></div>
      {!x.content.length ? <p className="small muted pad">No Content Studio posts are linked to this campaign.</p>
        : <div className="table-wrap"><table className="t"><thead><tr><th>Post</th><th>Date</th><th className="r">Reach</th><th className="r">Views</th><th className="r">Likes</th><th className="r">Comments</th><th className="r">Shares</th><th className="r">Saves</th><th>Live link</th></tr></thead>
        <tbody>{x.content.map((p: any) => <tr key={p.id} className="click" data-id={p.id} onClick={() => open('posts', p.id)}>
          <td><b>{p.title}</b><div className="tiny muted">{[p.format ? optionLabel(p.format) : null, p.status ? optionLabel(p.status) : null].filter(Boolean).join(' · ')}{!p.matched && p.status === 'published' ? ' · insights appear once it’s matched' : ''}</div></td>
          <td className="nowrap small">{p.date ? fmtDate(p.date) : <span className="muted">No date</span>}</td>
          <td className="r num">{n(p.reach)}</td><td className="r num">{n(p.views)}</td><td className="r num">{n(p.likes)}</td><td className="r num">{n(p.comments)}</td><td className="r num">{n(p.shares)}</td><td className="r num">{n(p.saves)}</td>
          <td>{live(p.live)}</td>
        </tr>)}</tbody></table></div>}
    </section>

    <section className="card flush rep-sec" data-sec="emails">
      <div className="card-head pad"><h2>Emails & texts</h2><span className="tiny muted">{x.emails.length} send{x.emails.length === 1 ? '' : 's'}{!x.connected.klaviyo ? ' · Klaviyo isn’t connected' : ''}</span></div>
      {!x.emails.length ? <p className="small muted pad">No email or SMS sends are linked to this campaign.</p>
        : <div className="table-wrap"><table className="t"><thead><tr><th>Send</th><th>Date</th><th className="r">Recipients</th><th className="r">Open rate</th><th className="r">Click rate</th><th className="r">Revenue</th><th>Creative</th><th>Live link</th></tr></thead>
        <tbody>{x.emails.map((e: any) => <tr key={e.id} className="click" data-id={e.id} onClick={() => open('crm', e.id)}>
          <td><b>{e.name}</b><div className="tiny muted"><span className={'chan-tag ' + e.channel}>{e.channel === 'sms' ? 'SMS' : 'Email'}</span>{!e.klaviyo_id ? ' Add its Klaviyo campaign ID for results' : !e.found ? ' No Klaviyo report yet' : ''}</div></td>
          <td className="nowrap small">{e.send_at ? fmtDate(e.send_at, true) : <span className="muted">No date</span>}</td>
          <td className="r num">{n(e.recipients)}</td>
          <td className="r num">{e.channel === 'sms' ? <span className="muted" title="SMS has no opens">n/a</span> : e.open_rate == null ? na : <RateTip tip={rateTip(e, 'open')}>{pct(e.open_rate)}</RateTip>}</td>
          <td className="r num">{e.click_rate == null ? na : <RateTip tip={rateTip(e, 'click')}>{pct(e.click_rate)}</RateTip>}</td>
          <td className="r num">{e.revenue == null ? na : money(e.revenue, 2)}</td>
          <td>{live(e.creative, 'Open')}</td>
          <td>{live(e.live)}</td>
        </tr>)}</tbody></table></div>}
    </section>
  </div>;
}

const Fig = ({ k, v }: { k: string; v: ReactNode }) => <div className="fig"><span className="tiny muted">{k}</span><b className="num">{v}</b></div>;
function Num({ k, form, set, hint }: { k: string; form: any; set: (k: string, v: any) => void; hint?: { label: string; v: number } | null }) {
  const f = field(k);
  return <label className="field">{f.label}<input className="input num" type="number" step="any" inputMode="decimal" value={form[k] ?? ''} onChange={e => set(k, e.target.value)} />
    {hint && <button type="button" className="btn link tiny" onClick={() => set(k, hint.v)}>{hint.label}</button>}</label>;
}
