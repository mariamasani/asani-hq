import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { CAMPAIGN_STAGES, COLLECTION_MAP, LISTS, campaignStage, optionLabel, type ListKey } from '../../shared/collections';
import { ACTIVITY_GROUPS, channelKind, colourOf, duplicateTouchpoint, roas, roi, stageCounts, type Activity } from '../../shared/campaigns';
import { api, ago, fmtDate, int, money, pct, useApi, useSession, useStored } from '../lib';
import { useActions } from '../actions';
import { FieldInput, RecordDrawer, type Rec } from '../records';
import { Empty, I, Person, Status, Tabs, useDismiss } from '../ui';
import { thumbUrl } from '../studio';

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
const CREATE_FIELDS = ['name', 'type', 'status', 'start', 'end', 'description', 'objective', 'audience', 'messaging', 'budget', 'utm_campaign', 'cover', 'drive'];
// images on the posts linked to a campaign, to use as its cover
export const postImages = (posts: Rec[]) => [...new Set(posts.map(p => p.image || p.asset).filter((u: any) => typeof u === 'string' && thumbUrl(u)))] as string[];

function CampaignForm({ record, posts = [], onClose, onSaved }: { record?: Rec; posts?: Rec[]; onClose: () => void; onSaved: (r: Rec) => void }) {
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
        return f.type === 'media' ? <div key={k} className="field wide">{f.label}<FieldInput f={f} value={form[k]} onChange={v => set(k, v)} />{f.help && <span className="help">{f.help}</span>}
          {k === 'cover' && postImages(posts).length > 0 && <div className="cover-pick" role="group" aria-label="Use an image from a linked post"><span className="tiny muted">Or use one from a linked post</span>
            <div className="cover-pick-row">{postImages(posts).map(u => <button type="button" key={u} className={'cover-opt' + (form.cover === u ? ' on' : '')} aria-pressed={form.cover === u} onClick={() => set('cover', u)}><img src={thumbUrl(u, 160)!} alt="" /></button>)}</div></div>}</div>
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
export function ListEditor({ keys, onClose }: { keys: ListKey[]; onClose: () => void }) {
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
// Three views: Overview (the snapshot), Activity (everything linked to the campaign, in date order) and Results.
const VIEWS = [{ key: 'overview', label: 'Overview' }, { key: 'activity', label: 'Activity' }, { key: 'results', label: 'Results' }] as const;
type ViewKey = typeof VIEWS[number]['key'];
// the old Touchpoints and Timeline addresses open Activity
export const workspaceView = (raw?: string): ViewKey => raw === 'touchpoints' || raw === 'timeline' ? 'activity' : (VIEWS.some(v => v.key === raw) ? raw as ViewKey : 'overview');

type Spend = { allocated: number | null; estimated: number | null; actual: number; remaining: number | null; fromFinance: number; other: { id: string; name: string; amount: number; date: string | null }[] };
export type Workspace = { campaign: Rec; touchpoints: Rec[]; tasks: Rec[]; posts: Rec[]; sends: Rec[]; creators: Rec[]; expenses: Rec[]; launches: Rec[]; activities: Activity[];
  progress: { total: number; done: number; outstanding: number; overdue: number; progress: number | null }; budget: Spend; activity: any[]; canSee: { planner: boolean; finance: boolean } };

export function CampaignWorkspace() {
  const { id = '', view: rawView } = useParams();
  const view = workspaceView(rawView);
  const go = useNavigate();
  const { can, toast } = useSession();
  const { version } = useActions();
  const w = useApi<Workspace>(`/campaigns/${id}/workspace`, [version]);
  const [editing, setEditing] = useState(false);
  const [touch, setTouch] = useState<{ rec: Rec | null; defaults?: any } | null>(null);
  useEffect(() => { if (rawView === 'touchpoints' || rawView === 'timeline') go(`/marketing/campaigns/${id}/activity`, { replace: true }); }, [rawView]);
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
  const ctx: Ctx = { d, reload, openTouch: (rec, defaults) => setTouch({ rec, defaults }), canEdit, go: (v: ViewKey) => go(`/marketing/campaigns/${id}${v === 'overview' ? '' : '/' + v}`) };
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
      {canEdit && <button className="btn ghost sm" onClick={() => setEditing(true)}>{I.edit} Edit details</button>}
    </header>
    <Tabs value={view} onChange={(v: ViewKey) => ctx.go(v)} items={VIEWS.map(v => v.key === 'activity' ? { ...v, label: `Activity${d.activities.length ? ` · ${d.activities.length}` : ''}` } : v)} />
    <div className="cw-body page-fade" key={view}>
      {view === 'overview' && <OverviewTab {...ctx} />}
      {view === 'activity' && <ActivityTab {...ctx} />}
      {view === 'results' && <ResultsTab {...ctx} />}
    </div>
    {editing && <CampaignForm record={c} posts={d.posts} onClose={() => setEditing(false)} onSaved={reload} />}
    {touch && <RecordDrawer collection="touchpoints" record={touch.rec} defaults={{ campaign: c.id, status: 'planned', ...touch.defaults }} onClose={() => setTouch(null)} onSaved={reload} />}
  </div>;
}
type Ctx = { d: Workspace; reload: () => void; openTouch: (rec: Rec | null, defaults?: any) => void; canEdit: boolean; go: (v: ViewKey) => void };

// opening an activity opens its own record, wherever it lives
function useOpenActivity(d: Workspace, openTouch: Ctx['openTouch']) {
  const { open } = useActions();
  return (a: Activity) => a.collection === 'touchpoints' ? openTouch(d.touchpoints.find(t => t.id === a.id) || null) : open(a.collection, a.id);
}
const KIND_LABEL: Record<string, string> = { post: 'Post', email: 'Email', sms: 'SMS', influencer: 'Influencer & PR', activity: 'Activity', task: 'Planner task', 'ad spend': 'Ad spend' };
const GROUP_COLOUR: Record<string, string> = { social: '#F3C6D0', email: '#BFDDE6', influencer: '#E3D7F2', paid: '#F7D9C4', other: '#DCE8DC', tasks: '#E6E8EE' };
const GROUP_ICON: Record<string, ReactNode> = { social: I.insta, email: I.note, influencer: I.users, paid: I.spark, other: I.flag, tasks: I.check };
const today = () => new Date().toISOString().slice(0, 10);
const isLate = (a: Activity) => !a.done && !!a.date && String(a.date).slice(0, 10) < today();

function Thumb({ a, size = 44 }: { a: Activity; size?: number }) {
  const src = thumbUrl(a.thumb, 160);
  const [bad, setBad] = useState(false);
  return src && !bad ? <img className="act-thumb" src={src} alt="" style={{ width: size, height: size }} onError={() => setBad(true)} />
    : <span className="act-thumb icon" style={{ width: size, height: size, background: GROUP_COLOUR[a.group] }} aria-hidden="true">{GROUP_ICON[a.group]}</span>;
}

// ─────────────── Overview ───────────────
function OverviewTab({ d, openTouch, go }: Ctx) {
  const c = d.campaign;
  const { create } = useActions();
  const { can } = useSession();
  const openA = useOpenActivity(d, openTouch);
  const b = d.budget;
  const t = today();
  const upcoming = d.activities.filter(a => !a.done && a.date && a.collection !== 'expenses')
    .sort((x, y) => String(x.date).localeCompare(String(y.date))).slice(0, 6);
  const deadlines = [...(c.start && c.start >= t ? [{ label: 'Campaign starts', date: c.start }] : []), ...(c.end && c.end >= t ? [{ label: 'Campaign ends', date: c.end }] : [])];
  const p = d.progress;
  return <div className="ov-grid">
    <section className="card ov-about">
      {(() => { const img = thumbUrl(c.cover, 900) ? c.cover : postImages(d.posts)[0]; return img ? <img className="ov-cover" src={thumbUrl(img, 900)!} alt="" /> : null; })()}
      <div className="eyebrow">About this campaign</div>
      {c.description ? <p className="cw-desc">{c.description}</p> : <p className="small muted">No description yet. Add one in Edit details.</p>}
      {c.objective && <p className="small soft ov-objective"><b>Objective</b> {c.objective}</p>}
      {c.drive && <a className="btn ghost sm" href={c.drive} target="_blank" rel="noreferrer">{I.link} Drive folder {I.ext}</a>}
    </section>

    <section className="card ov-progress">
      <div className="eyebrow">Progress</div>
      <div className="prog-big"><b className="num">{p.progress == null ? '–' : `${Math.round(p.progress * 100)}%`}</b><Bar value={p.progress} /></div>
      <div className="stat-trio">
        <button className="linkish" onClick={() => go('activity')}><b className="num">{p.total}</b><span className="tiny muted">Activities</span></button>
        <div><b className="num">{p.done}</b><span className="tiny muted">Completed</span></div>
        <div><b className={'num' + (p.overdue ? ' od' : '')}>{p.outstanding}</b><span className="tiny muted">Outstanding{p.overdue ? ` · ${p.overdue} late` : ''}</span></div>
      </div>
    </section>

    <section className="card ov-budget">
      <div className="card-head"><h2>Budget</h2><span className="spacer" />{b.allocated != null && <span className="tiny muted">of {money(b.allocated)} budget</span>}</div>
      <div className="budget-row three">
        <div><span className="tiny muted">Estimated</span><b className="num">{b.estimated != null ? money(b.estimated) : '–'}</b></div>
        <div><span className="tiny muted">Actual</span><b className="num">{money(b.actual)}</b></div>
        <div><span className="tiny muted">Remaining</span><b className={'num' + (b.remaining != null && b.remaining < 0 ? ' od' : '')}>{b.remaining != null ? money(b.remaining) : '–'}</b></div>
      </div>
      {b.allocated ? <div className="bar-track budget-bar" title={`${money(b.actual)} spent of ${money(b.allocated)}`}>
        {b.estimated != null && <div className="bar-est" style={{ width: `${Math.min(100, (b.estimated / b.allocated) * 100)}%` }} />}
        <div className={'bar-fill' + (b.actual > b.allocated ? ' over' : '')} style={{ width: `${Math.min(100, (b.actual / b.allocated) * 100)}%` }} /></div> : null}
      <p className="tiny muted" style={{ margin: '10px 0 0' }}>{b.allocated == null && b.actual === 0 && b.estimated == null
        ? 'Add a budget in Edit details, and costs on activities in Activity.'
        : `Actual comes from activity costs${b.fromFinance ? `, ${money(b.fromFinance)} of it from Finance expenses` : ''}.`}
        {d.canSee.finance && can('finance', 'create') && <> <button className="btn link tiny" onClick={() => create('expenses', { campaign: c.id, date: t, category: 'marketing' })}>Log an expense</button></>}</p>
    </section>

    <section className="card ov-upcoming">
      <div className="card-head"><h2>Coming up</h2><span className="spacer" /><button className="btn ghost sm" onClick={() => go('activity')}>All activity {I.right}</button></div>
      {!upcoming.length && !deadlines.length ? <p className="small muted">Nothing scheduled. Activities with dates show here.</p>
        : <ul className="up-list">
          {[...deadlines.map(x => ({ d: String(x.date).slice(0, 10), el: <li key={x.label} className="up-row camp"><span className="cw-up-date">{fmtDate(x.date)}</span><span className="up-dia" aria-hidden="true">◆</span><span className="strong">{x.label}</span></li> })),
            ...upcoming.map(a => ({ d: String(a.date).slice(0, 10), el: <li key={a.key} className="up-row click" onClick={() => openA(a)} data-key={a.key}>
            <span className={'cw-up-date' + (isLate(a) ? ' od' : '')}>{fmtDate(a.date!)}</span><Thumb a={a} size={30} />
            <span className="up-main"><span className="clamp1">{a.title}</span><span className="tiny muted">{KIND_LABEL[a.kind] || a.kind}</span></span>
            <Status v={a.status} /></li> }))].sort((x, y) => x.d.localeCompare(y.d)).map(x => x.el)}
        </ul>}
    </section>

    <section className="card ov-recent">
      <div className="card-head"><h2>Recent activity</h2></div>
      {!d.activity.length ? <p className="small muted">Nothing yet.</p> :
        <ul className="act-list">{d.activity.slice(0, 5).map(a => <li key={a.id}><span className="small">{a.summary}</span><span className="tiny muted">{a.actor_name || 'Aṣani HQ'} · {ago(a.created_at)}</span></li>)}</ul>}
    </section>
  </div>;
}

// ─────────────── Activity ───────────────
function ActivityTab({ d, reload, openTouch, canEdit }: Ctx) {
  const c = d.campaign;
  const { can, toast } = useSession();
  const { create } = useActions();
  const openA = useOpenActivity(d, openTouch);
  const [group, setGroup] = useState<string>('all');
  const [state, setState] = useStored<'all' | 'todo' | 'done'>('asani.camp.state', 'all');
  const [adding, setAdding] = useState(false);
  const [costOf, setCostOf] = useState<Activity | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const menuBox = useRef<HTMLSpanElement>(null), addBox = useRef<HTMLDivElement>(null);
  useDismiss(!!menu, () => setMenu(null), menuBox);
  useDismiss(adding, () => setAdding(false), addBox);
  const [lists, setLists] = useState(false);
  const { open } = useActions();
  const items = d.activities;
  // a manual activity can still become a post, a send or a Planner task (linked, never copied), be duplicated or deleted
  const run = async (fn: () => Promise<any>, msg: string) => { setMenu(null); try { const r = await fn(); toast(msg); reload(); return r; } catch (e: any) { toast(e.message); } };
  const touchOf = (a: Activity) => d.touchpoints.find(t => t.id === a.id);
  const make = (t: Rec, kind: 'post' | 'send') => run(async () => { const r = await api(`/touchpoints/${t.id}/make`, { body: { kind } }); open(r.collection, r.id); return r; }, kind === 'post' ? 'Post started in Content Studio' : 'Send added to the Email & SMS plan');
  const counts = Object.fromEntries(ACTIVITY_GROUPS.map(g => [g.key, items.filter(a => a.group === g.key).length]));
  const list = items.filter(a => (group === 'all' || a.group === group) && (state === 'all' || (state === 'done') === a.done));
  const t = today();
  // month by month, with the campaign's start and end and today marked
  const marks = [...(c.start ? [{ key: 'start', date: c.start, label: 'Campaign starts' }] : []), ...(c.end ? [{ key: 'end', date: c.end, label: 'Campaign ends' }] : [])];
  type Row = { type: 'item'; a: Activity } | { type: 'mark'; key: string; date: string; label: string } | { type: 'today' };
  const dated = list.filter(a => a.date), undated = list.filter(a => !a.date);
  const rows: Row[] = [...dated.map(a => ({ type: 'item' as const, a })), ...marks.map(m => ({ type: 'mark' as const, ...m }))]
    .sort((x, y) => String(x.type === 'item' ? x.a.date : x.date).slice(0, 10).localeCompare(String(y.type === 'item' ? y.a.date : y.date).slice(0, 10)) || (x.type === 'mark' ? -1 : 1));
  const at = rows.findIndex(r => String(r.type === 'item' ? r.a.date : (r as any).date).slice(0, 10) > t);
  if (rows.length && group === 'all' && state === 'all') rows.splice(at < 0 ? rows.length : at, 0, { type: 'today' });
  const monthOf = (r: Row) => r.type === 'today' ? t.slice(0, 7) : String(r.type === 'item' ? r.a.date : r.date).slice(0, 7);
  const months: { m: string; rows: Row[] }[] = [];
  for (const r of rows) { const m = monthOf(r); const last = months[months.length - 1]; if (last && last.m === m) last.rows.push(r); else months.push({ m, rows: [r] }); }
  const toggle = async (a: Activity) => {
    try {
      if (a.collection === 'touchpoints') await api(`/records/touchpoints/${a.id}`, { method: 'PATCH', body: { status: a.done ? 'in progress' : 'completed' } });
      else await api(`/records/tasks/${a.id}`, { method: 'PATCH', body: { status: a.done ? 'in progress' : 'completed' } });
      toast(a.done ? 'Marked not done' : 'Marked done'); reload();
    } catch (e: any) { toast(e.message); }
  };
  const add = (what: string) => {
    setAdding(false);
    if (what === 'activity') return openTouch(null);
    if (what === 'posts') return create('posts', { campaign: c.id, status: 'unscheduled', platform: ['instagram'] });
    if (what === 'crm') return create('crm', { campaign: c.id, channel: 'email', status: 'planning' });
    if (what === 'creators') return create('creators', { campaign: c.id, status: 'shortlist' });
    if (what === 'expenses') return create('expenses', { campaign: c.id, date: t, category: 'advertising' });
    if (what === 'tasks') return create('tasks', { campaign: c.id, category: 'campaign', status: 'not started' });
  };
  const item = (a: Activity) => <li key={a.key} className={'act-row' + (a.done ? ' done' : '') + (a.milestone ? ' milestone' : '')} data-key={a.key} data-group={a.group}>
    <span className={'act-date' + (isLate(a) ? ' od' : '')}>{a.date ? <><b className="num">{new Date(String(a.date).slice(0, 10) + 'T12:00:00').getDate()}</b>
      <span>{new Date(String(a.date).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short' })}</span></> : <span>–</span>}</span>
    <button className="act-open" onClick={() => openA(a)} title={`Open ${KIND_LABEL[a.kind]?.toLowerCase() || 'activity'}`}>
      <Thumb a={a} />
      <span className="act-main">
        <span className="act-title">{a.milestone && <span className="ms" title="Key milestone">◆ </span>}{a.title}</span>
        <span className="act-meta"><span className="act-kind" style={{ background: GROUP_COLOUR[a.group] }}>{KIND_LABEL[a.kind] || a.kind}</span>
          {a.channel && a.collection === 'touchpoints' && <span className="tiny muted">{a.channel}</span>}
          {a.date && String(a.date).length > 10 && <span className="tiny muted">{new Date(a.date).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>}
          {a.owner && <Person id={a.owner} small />}
          {a.elsewhere && <span className="tiny muted">from another campaign</span>}</span>
      </span>
    </button>
    <span className="act-cost">{a.actual != null ? <><b className="num">{money(a.actual, 2)}</b>{a.expense && <span className="tiny muted" title="Recorded in Finance">Finance</span>}</>
      : a.estimated != null ? <span className="num soft">~{money(a.estimated)}</span> : null}</span>
    <Status v={a.done && a.collection === 'touchpoints' ? 'completed' : a.status} />
    <span className="act-actions">
      {canEdit && a.collection !== 'expenses' && <button className="icon-btn" aria-label={`Costs for “${a.title}”`} title="Estimated and actual cost" onClick={() => setCostOf(a)}>£</button>}
      {canEdit && a.collection === 'touchpoints' && touchOf(a) && (() => { const t = touchOf(a)!; const k = channelKind(t.channel);
        return <span className="menu-wrap" ref={menu === a.key ? menuBox : undefined}><button className="icon-btn" aria-label={`More for “${a.title}”`} onClick={() => setMenu(menu === a.key ? null : a.key)}>{I.dots}</button>
          {menu === a.key && <><div className="pop-menu small-menu" role="menu">
            {can('marketing', 'create') && k !== 'send' && <button role="menuitem" onClick={() => make(t, 'post')}>Start post</button>}
            {can('marketing', 'create') && k === 'send' && <button role="menuitem" onClick={() => make(t, 'send')}>Start send</button>}
            {d.canSee.planner && can('planner', 'create') && !t.task && <button role="menuitem" onClick={() => run(() => api(`/touchpoints/${t.id}/task`, { body: {} }), 'Task added to the Planner')}>Planner task</button>}
            <button role="menuitem" onClick={() => run(() => api('/records/touchpoints', { body: duplicateTouchpoint(t) }), 'Activity duplicated')}>Duplicate</button>
            <button role="menuitem" onClick={() => { if (confirm(`Delete “${t.title}”? Linked posts, sends and tasks are kept.`)) run(() => api(`/records/touchpoints/${t.id}`, { method: 'DELETE' }), 'Activity deleted'); else setMenu(null); }}>Delete</button>
          </div></>}</span>; })()}
      {canEdit && (a.collection === 'touchpoints' || a.collection === 'tasks') && <button className={'tp-check' + (a.done ? ' on' : '')} aria-label={a.done ? `Mark “${a.title}” not done` : `Mark “${a.title}” done`} onClick={() => toggle(a)}>{a.done && I.check}</button>}
    </span>
  </li>;
  return <div className="stack" style={{ gap: 14 }}>
    <div className="act-bar">
      <div className="act-filters" role="group" aria-label="Channel">
        <button className={'chip' + (group === 'all' ? ' on' : '')} onClick={() => setGroup('all')}>All <span className="num">{items.length}</span></button>
        {ACTIVITY_GROUPS.filter(g => counts[g.key]).map(g => <button key={g.key} className={'chip' + (group === g.key ? ' on' : '')} onClick={() => setGroup(g.key)} data-group={g.key}>
          <i style={{ background: GROUP_COLOUR[g.key] }} />{g.label} <span className="num">{counts[g.key]}</span></button>)}
      </div>
      <span className="spacer" />
      <div className="seg" role="group" aria-label="Status">{(['all', 'todo', 'done'] as const).map(k => <button key={k} className={state === k ? 'on' : ''} onClick={() => setState(k)}>{k === 'all' ? 'All' : k === 'todo' ? 'To do' : 'Done'}</button>)}</div>
      {canEdit && <div className="menu-wrap" ref={addBox}><button className="btn sm" onClick={() => setAdding(!adding)} aria-expanded={adding}>{I.plus} Add</button>
        {adding && <><div className="pop-menu" role="menu">
          <button role="menuitem" onClick={() => add('activity')}><b>Activity</b><span className="tiny muted">An ad, event, shoot or anything else</span></button>
          {can('marketing', 'create') && <><button role="menuitem" onClick={() => add('posts')}><b>Post</b><span className="tiny muted">In Content Studio</span></button>
            <button role="menuitem" onClick={() => add('crm')}><b>Email or SMS send</b><span className="tiny muted">In the Email & SMS plan</span></button>
            <button role="menuitem" onClick={() => add('creators')}><b>Influencer or PR contact</b><span className="tiny muted">In Influencer & PR</span></button></>}
          {d.canSee.finance && can('finance', 'create') && <button role="menuitem" onClick={() => add('expenses')}><b>Ad spend</b><span className="tiny muted">An expense in Finance</span></button>}
          {d.canSee.planner && can('planner', 'create') && <button role="menuitem" onClick={() => add('tasks')}><b>Task</b><span className="tiny muted">In the Planner</span></button>}
          {can('marketing', 'edit') && <button role="menuitem" className="menu-foot" onClick={() => { setAdding(false); setLists(true); }}><span className="small">Edit channels…</span></button>}
        </div></>}</div>}
    </div>
    {!items.length ? <div className="card"><Empty title="No activity yet"><p className="small soft">Posts, emails, influencer work and ads linked to this campaign appear here automatically. Link them by choosing this campaign on the record, or add one here.</p></Empty></div>
      : !list.length ? <div className="card"><Empty title="Nothing matches" /></div>
      : <div className="card act-card">
        {months.map(g => <section key={g.m} className="act-month"><h3 className="act-month-h">{new Date(g.m + '-01T12:00:00').toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h3>
          <ol className="act-list-rows">{g.rows.map((r, n) => r.type === 'item' ? item(r.a)
            : r.type === 'today' ? <li key={'today' + n} className="act-today"><span>Today</span></li>
            : <li key={r.key} className="act-mark"><span className="act-date"><b className="num">{new Date(r.date.slice(0, 10) + 'T12:00:00').getDate()}</b></span><span className="ms">◆</span><b>{r.label}</b></li>)}</ol>
        </section>)}
        {undated.length > 0 && <section className="act-month"><h3 className="act-month-h">No date yet</h3><ol className="act-list-rows">{undated.map(item)}</ol></section>}
      </div>}
    <p className="tiny muted" style={{ margin: 0 }}>Each item is the record in its own section (Content Studio, Email & SMS, Influencer & PR, Finance or the Planner); opening it opens that record. Anything that names this campaign appears here by itself.</p>
    {lists && <ListEditor keys={['campaign_channels']} onClose={() => setLists(false)} />}
    {costOf && <CostDialog a={costOf} d={d} onClose={() => setCostOf(null)} onSaved={() => { setCostOf(null); reload(); }} />}
  </div>;
}

// an activity's estimated and actual cost; the actual can be recorded in Finance as an expense, or linked to one
function CostDialog({ a, d, onClose, onSaved }: { a: Activity; d: Workspace; onClose: () => void; onSaved: () => void }) {
  const { can, toast } = useSession();
  const { open } = useActions();
  const [est, setEst] = useState(a.estimated ?? '' as any);
  const [act, setAct] = useState(a.actual != null && !a.expense ? a.actual : '' as any);
  const [exp, setExp] = useState<string>(a.expense ? 'keep' : 'none');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const linked = a.expense ? d.expenses.find(e => e.id === a.expense) : null;
  const free = d.budget.other || [];
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api(`/campaigns/${d.campaign.id}/activity-cost`, { method: 'PUT', body: { collection: a.collection, id: a.id, estimated: est, actual: exp === 'keep' && linked ? linked.amount : act, expense: exp } });
      toast(exp === 'new' ? 'Saved, and recorded in Finance' : 'Costs saved'); onSaved();
    } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return <div className="modal-scrim" onClick={onClose}><form className="modal cost-modal" onClick={e => e.stopPropagation()} onSubmit={save} role="dialog" aria-label="Activity costs">
    <h2>Costs</h2><p className="small muted" style={{ marginTop: 4 }}>{a.title}</p>
    {err && <div className="error" style={{ margin: '8px 0' }}>{err}</div>}
    <div className="form-grid" style={{ marginTop: 12 }}>
      <label className="field">Estimated cost (£)<input className="input num" type="number" min="0" step="0.01" value={est} onChange={e => setEst(e.target.value)} /></label>
      {exp === 'keep' && linked ? <div className="field">Actual cost<div className="cost-linked"><b className="num">{money(Number(linked.amount), 2)}</b>
        <span className="tiny muted">from the Finance expense “{linked.name}”</span></div></div>
        : <label className="field">Actual cost (£)<input className="input num" type="number" min="0" step="0.01" value={act} onChange={e => setAct(e.target.value)} /></label>}
    </div>
    {d.canSee.finance && <div className="cost-finance">
      {a.expense ? <div className="row" style={{ gap: 8 }}><span className="small">Linked to Finance{linked ? `: ${linked.name}` : ''}</span>
        {linked && <button type="button" className="btn link tiny" onClick={() => open('expenses', linked.id)}>Open</button>}
        <button type="button" className="btn link tiny" onClick={() => { setExp(exp === 'none' ? 'keep' : 'none'); if (linked) setAct(linked.amount); }}>{exp === 'none' ? 'Keep the link' : 'Unlink'}</button></div>
        : <>
          {can('finance', 'create') && <label className="check small"><input type="checkbox" checked={exp === 'new'} onChange={e => setExp(e.target.checked ? 'new' : 'none')} />Record the actual cost in Finance as an expense</label>}
          {free.length > 0 && <label className="field" style={{ marginTop: 8 }}>Or link an expense already in Finance
            <select className="select input" value={free.some(f => f.id === exp) ? exp : ''} onChange={e => setExp(e.target.value || 'none')}>
              <option value="">None</option>{free.map(f => <option key={f.id} value={f.id}>{f.name} · {money(f.amount, 2)}</option>)}</select></label>}
        </>}
    </div>}
    <div className="row" style={{ marginTop: 18 }}><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="btn ghost" onClick={onClose}>Cancel</button></div>
  </form></div>;
}

// ─────────────── Results ───────────────
const RESULT_TEXT = ['r_outcomes', 'r_worked', 'r_improve', 'results'];
const MANUAL = ['r_revenue', 'r_orders', 'r_spend', 'r_traffic', 'r_views', 'r_reach', 'r_engagement', 'r_opens', 'r_clicks', 'r_conversions'];
const val = (v: any) => (v === '' || v == null || !isFinite(Number(v)) ? null : Number(v));
// a figure from an integration if there is one, else one typed in, and where it came from
const pick = (auto: number | null | undefined, manual: any, autoFrom: string) => auto != null ? { v: auto, from: autoFrom } : val(manual) != null ? { v: val(manual)!, from: 'Entered' } : { v: null, from: '' };

function ResultsTab({ d, reload, canEdit }: Ctx) {
  const c = d.campaign;
  const r = useApi<any>(`/campaigns/${c.id}/results`, [c._updated_at]);
  const [editing, setEditing] = useState(false), [linking, setLinking] = useState(false);
  const x = r.data;
  const sh = x?.shopify, kl = x?.klaviyo, ig = x?.instagram, inf = x?.influencer, ma = x?.meta;
  const shOk = sh && !sh.error && !sh.hidden && sh.connected !== false && !sh.needsDates && !sh.notStarted;
  const store = shOk ? sh.store : null;           // every order in the campaign dates: the store's revenue, not the campaign's
  const tagged = shOk ? sh.tagged : null;         // orders whose visit carried this campaign's utm_campaign tag
  const ads = ma?.totals || null;                 // Meta Ads, for the linked ad campaigns, as Meta reports it
  // what was typed in wins, because that is someone's confirmed figure
  const rev = val(c.r_revenue) != null ? { v: val(c.r_revenue)!, from: 'Entered' } : tagged ? { v: tagged.revenue as number, from: 'Tracked links' } : { v: null as number | null, from: '' };
  const ord = val(c.r_orders) != null ? { v: val(c.r_orders)!, from: 'Entered' } : tagged ? { v: tagged.orders as number, from: 'Tracked links' } : { v: null as number | null, from: '' };
  const activity = (x?.spend?.actual ?? d.budget.actual) || 0;
  const spendAuto = activity + (ads?.spend || 0);
  const spend = val(c.r_spend) != null ? { v: val(c.r_spend)!, from: 'Entered' } : { v: spendAuto, from: ads?.spend ? 'Activity costs + Meta Ads' : 'Activity costs' };
  const ro = rev.v ? roas(rev.v, spend.v) : null, ri = rev.v ? roi(rev.v, spend.v) : null;
  const views = pick(ig?.totals?.views, c.r_views, 'Instagram'), reach = pick(ig?.totals?.reach, c.r_reach, 'Instagram'), eng = pick(ig?.totals?.interactions, c.r_engagement, 'Instagram');
  const kt = kl?.totals;
  const opens = pick(kt?.opens, c.r_opens, 'Klaviyo'), clicks = pick(kt?.clicks, c.r_clicks, 'Klaviyo'), conv = pick(kt?.conversions, c.r_conversions, 'Klaviyo');
  const notes = RESULT_TEXT.filter(k => c[k]);
  const tag = x?.tag || '';
  const shopHint = !x ? 'Loading…' : sh?.hidden ? 'No Commerce access' : sh?.connected === false ? 'Shopify isn’t connected' : sh?.needsDates ? 'Needs a start date' : sh?.notStarted ? 'Not started yet' : sh?.error ? 'Shopify error' : undefined;
  const channels = shOk ? [...(sh.channels || []).filter((ch: any) => ch.orders > 0), ...(sh.unattributed?.orders ? [sh.unattributed] : [])] : [];
  return <div className="stack" style={{ gap: 16 }}>
    <div className="row res-intro">
      <p className="small soft" style={{ margin: 0, maxWidth: 780 }}><b>Store revenue</b> is every Shopify order in the campaign dates, whatever brought it in. <b>Attributed revenue</b> is only the orders tracked to this campaign: visits from links tagged <code>utm_campaign={tag || '…'}</code>. Meta Ads figures are Meta’s own and kept separate.</p>
      <span className="spacer" />{canEdit && <button className="btn ghost sm" onClick={() => setEditing(true)}>{I.edit} Enter figures</button>}
    </div>

    <div className="res-kpis">
      <Kpi k="store" label="Store revenue in the campaign dates" v={store ? money(store.revenue, 2) : null} from="Shopify" tone="blue" sub={store ? `${int(store.orders)} orders` : undefined} hint={shopHint} />
      <Kpi k="revenue" label="Attributed revenue" v={rev.v != null ? money(rev.v, 2) : null} from={rev.from} tone="pink" sub={ord.v != null ? `${int(ord.v)} orders` : undefined} hint={shopHint} />
      <Kpi k="spend" label="Campaign spend" v={money(spend.v, 2)} from={spend.from} tone="cream" sub={d.budget.allocated != null ? `of ${money(d.budget.allocated)} budget` : undefined} />
      <Kpi k="roas" label="ROAS" v={ro != null ? `${ro}×` : null} from="Attributed revenue ÷ spend" tone="sage" hint={!rev.v ? 'Needs attributed revenue' : 'Needs spend'} />
      <Kpi k="roi" label="ROI" v={ri != null ? `${ri > 0 ? '+' : ''}${ri}%` : null} from="(Attributed revenue − spend) ÷ spend" tone={ri != null && ri < 0 ? 'bad' : 'sage'} hint={!rev.v ? 'Needs attributed revenue' : 'Needs spend'} />
    </div>

    <div className="res-two">
      <section className="card res-rev">
        <div className="card-head"><h2>Revenue in the campaign dates</h2>{x?.period?.from && <span className="tiny muted">{fmtDate(x.period.from)} – {x.period.to ? fmtDate(x.period.to) : 'today'}</span>}</div>
        {!x ? <p className="small muted">{r.error || 'Loading…'}</p> : sh?.hidden ? <p className="small muted">You don’t have access to Commerce.</p>
          : sh?.connected === false ? <p className="small muted">Shopify isn’t connected.</p> : sh?.needsDates ? <p className="small muted">Add a start date to see the store’s revenue in the campaign dates.</p>
          : sh?.notStarted ? <p className="small muted">The campaign hasn’t started yet.</p> : sh?.error ? <div className="error small">{sh.error}</div> : <>
            <div className="rev-split">
              <div className="rev-split-bar" role="img" aria-label={`Attributed ${money(tagged?.revenue || 0)} of ${money(store?.revenue || 0)} store revenue`}>
                <span className="att" style={{ width: `${store?.revenue ? Math.min(100, ((tagged?.revenue || 0) / store.revenue) * 100) : 0}%` }} /></div>
              <div className="rev-split-legend">
                <span><i className="att" />Tracked to this campaign <b className="num">{money(tagged?.revenue || 0, 2)}</b></span>
                <span><i />All store revenue in these dates <b className="num">{money(store?.revenue || 0, 2)}</b></span>
              </div>
            </div>
            {tagged?.orders ? <p className="small soft" style={{ margin: '10px 0 0' }}>{int(tagged.orders)} order{tagged.orders === 1 ? '' : 's'} came from links tagged <code>utm_campaign={tag}</code>.</p>
              : <p className="small muted" style={{ margin: '10px 0 0' }}>No orders tracked to this campaign yet. Add <code>?utm_campaign={tag}</code> to the links in your bio, emails and ads; Meta and Klaviyo can add it for you.</p>}
            {channels.length > 0 && <div className="res-sources"><span className="tiny muted">Where store revenue came from, by visit (the whole store, not just this campaign)</span>
              {channels.map((ch: any) => <div key={ch.key} className="res-source" data-channel={ch.key}><span className="small">{ch.label}</span><span className="tiny muted">{int(ch.orders)} order{ch.orders === 1 ? '' : 's'}</span><b className="num small">{money(ch.revenue, 2)}</b></div>)}</div>}
            {sh.truncated && <p className="tiny muted">Very busy period: the newest orders are counted, the oldest may be missing.</p>}
          </>}
      </section>
      <section className="card res-spend">
        <div className="card-head"><h2>Spend</h2></div>
        <SpendBars b={d.budget} />
        {ads?.spend ? <p className="tiny muted" style={{ margin: '6px 0 0' }}>Plus <b className="num">{money(ads.spend, 2)}</b> Meta ad spend in the campaign dates. If you also record that spend as an expense on this campaign, use Enter figures to set the total once.</p> : null}
      </section>
    </div>

    <div className="res-channels">
      <MetaCard ma={ma} canEdit={canEdit} onLink={() => setLinking(true)} />
      <section className="card res-ch" data-channel="social">
        <div className="card-head"><h2><i style={{ background: GROUP_COLOUR.social }} />Social</h2><span className="tiny muted">{ig?.matched ? `${ig.matched} of ${ig.planned} posts matched` : ig?.planned ? `${ig.planned} posts` : ''}</span></div>
        <div className="mini-figs"><Mini k="Views" p={views} /><Mini k="Reach" p={reach} /><Mini k="Engagement" p={eng} /></div>
        {ig?.posts?.length > 0 && <div className="res-thumbs">{ig.posts.slice(0, 6).map((p: any) => <a key={p.id} href={p.permalink} target="_blank" rel="noreferrer" title={`${p.title || 'Instagram post'} · ${int(p.reach)} reach`}>
          {p.image || x?.thumbs?.[p.post_id] ? <img src={thumbUrl(x?.thumbs?.[p.post_id], 160) || p.image} alt="" /> : <span />}</a>)}</div>}
        {!ig?.planned && <p className="tiny muted">No posts linked yet.</p>}
        {ig?.planned > 0 && !ig?.matched && <p className="tiny muted">Insights appear once posts are published and matched to Instagram.</p>}
      </section>
      <section className="card res-ch" data-channel="email">
        <div className="card-head"><h2><i style={{ background: GROUP_COLOUR.email }} />Email & SMS</h2><span className="tiny muted">{kl?.sends ? `${kl.linked} of ${kl.sends} sends in Klaviyo` : ''}</span></div>
        <div className="mini-figs"><Mini k="Opens" p={opens} sub={kt?.open_rate != null ? pct(kt.open_rate) : undefined} /><Mini k="Clicks" p={clicks} sub={kt?.click_rate != null ? pct(kt.click_rate) : undefined} /><Mini k="Conversions" p={conv} /></div>
        {kt?.revenue != null && <p className="small soft" style={{ margin: '8px 0 0' }}>Klaviyo credits <b className="num">{money(kt.revenue, 2)}</b> to these sends (its own attribution window; may overlap the tracked orders).</p>}
        {kl?.connected === false && <p className="tiny muted">Klaviyo isn’t connected.</p>}
        {kl?.sends > 0 && !kl?.linked && <p className="tiny muted">Paste each send’s Klaviyo campaign ID on it to pull its results.</p>}
        {!kl?.sends && <p className="tiny muted">No sends linked yet.</p>}
      </section>
      <section className="card res-ch" data-channel="influencer">
        <div className="card-head"><h2><i style={{ background: GROUP_COLOUR.influencer }} />Influencer & PR</h2></div>
        <div className="mini-figs"><Mini k="Contacts" p={{ v: inf?.contacts ?? null, from: inf ? 'Influencer & PR' : '' }} /><Mini k="Gifted" p={{ v: inf?.gifted ?? null, from: '' }} /><Mini k="Posted" p={{ v: inf?.posted ?? null, from: '' }} /></div>
        {inf?.audience != null && <p className="small soft" style={{ margin: '8px 0 0' }}>Posted to about <b className="num">{int(inf.audience)}</b> followers combined.</p>}
        {inf?.links?.length > 0 && <div className="code-list">{inf.links.map((l: any) => <a key={l.id} className="code-chip" href={l.link} target="_blank" rel="noreferrer">{l.name} {I.ext}</a>)}</div>}
      </section>
      {val(c.r_traffic) != null && <section className="card res-ch"><div className="card-head"><h2>Website</h2></div><div className="mini-figs"><Mini k="Sessions" p={{ v: val(c.r_traffic), from: 'Entered' }} /></div></section>}
    </div>

    <section className="card">
      <div className="card-head"><h2>Notes & learnings</h2><span className="spacer" />{canEdit && <button className="btn ghost sm" onClick={() => setEditing(true)}>{I.edit} Edit</button>}</div>
      {!notes.length && !c.r_email && !c.r_social && !c.r_influencer ? <p className="small muted">What worked, what to change next time. Add notes with Enter figures.</p>
        : <dl className="res-notes-view">{[...notes, 'r_email', 'r_social', 'r_influencer'].filter(k => c[k]).map(k => <div key={k}><dt>{field(k).label}</dt><dd>{c[k]}</dd></div>)}</dl>}
    </section>
    {linking && <MetaLink c={c} onClose={() => setLinking(false)} onSaved={() => { setLinking(false); reload(); }} />}
    {editing && <FiguresForm c={c} hints={{ r_revenue: tagged?.revenue, r_orders: tagged?.orders, r_spend: spendAuto }} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); r.reload(); }} />}
  </div>;
}
// paid Meta campaigns linked to this one: five figures, as Meta reports them
function MetaCard({ ma, canEdit, onLink }: { ma: any; canEdit: boolean; onLink: () => void }) {
  const { me } = useSession();
  const t = ma?.totals;
  const n = (v: number | null | undefined) => ({ v: v ?? null, from: 'Meta' });
  return <section className="card res-ch" data-channel="paid">
    <div className="card-head"><h2><i style={{ background: GROUP_COLOUR.paid }} />Meta Ads</h2>
      {ma?.connected && canEdit && <button className="btn link sm" onClick={onLink}>{ma.linked ? 'Change ad campaigns' : 'Link ad campaigns'}</button>}</div>
    {!ma ? <p className="tiny muted">Loading…</p>
      : ma.connected === false ? <p className="tiny muted">Connect Meta Ads to see spend and results for your paid campaigns.{me.perms.superAdmin && <> <Link to="/settings?tab=integrations">Connect it in Settings</Link></>}</p>
      : ma.error ? <div className="error small">{ma.error}</div>
      : !ma.linked ? <p className="tiny muted">Link the Meta ad campaigns that belong to this campaign to see their spend and results.</p>
      : <>
        <div className="mini-figs meta-figs">
          <div className="mini-fig" data-metric="ad spend"><span className="tiny muted">Ad spend</span><b className="num">{money(t?.spend || 0, 2)}</b><span className="tiny muted" /></div>
          <Mini k="Impressions" p={n(t?.impressions)} /><Mini k="Clicks" p={n(t?.clicks)} /><Mini k="Conversions" p={n(t?.conversions)} />
          <div className="mini-fig" data-metric="ad revenue"><span className="tiny muted">Revenue</span><b className="num">{t?.revenue != null ? money(t.revenue, 2) : '–'}</b><span className="tiny muted">{t?.roas != null ? `${t.roas}× ROAS` : ''}</span></div>
        </div>
        <p className="tiny muted" style={{ margin: '8px 0 0' }}>{ma.linked} ad campaign{ma.linked === 1 ? '' : 's'}. Conversions and revenue are purchases Meta credits to these ads, by its own attribution settings; they can overlap the tracked Shopify orders, so they’re not added to them.</p>
      </>}
  </section>;
}
function MetaLink({ c, onClose, onSaved }: { c: Rec; onClose: () => void; onSaved: () => void }) {
  const { toast } = useSession();
  const list = useApi<{ connected: boolean; items: { id: string; name: string; status: string; start: string | null }[]; error?: string }>('/marketing/meta/campaigns');
  const [picked, setPicked] = useState<string[]>(Array.isArray(c.meta_campaigns) ? c.meta_campaigns : []);
  const [q, setQ] = useState('');
  const save = async () => {
    try { await api(`/records/campaigns/${c.id}`, { method: 'PATCH', body: { meta_campaigns: picked } }); toast('Ad campaigns linked'); onSaved(); } catch (e: any) { toast(e.message); }
  };
  const items = (list.data?.items || []).filter(i => !q || i.name.toLowerCase().includes(q.toLowerCase()));
  return <div className="modal-scrim" onClick={onClose}><div className="modal meta-modal" onClick={e => e.stopPropagation()} role="dialog" aria-label="Link Meta ad campaigns">
    <h2>Meta ad campaigns</h2>
    <p className="small soft">Tick the ad campaigns that belong to “{c.name}”. Their figures are counted over this campaign’s dates.</p>
    {(list.data?.items.length || 0) > 8 && <input className="input" placeholder="Search ad campaigns" value={q} onChange={e => setQ(e.target.value)} aria-label="Search ad campaigns" />}
    <div className="meta-list">{!list.data ? <p className="small muted">Loading…</p> : list.data.error ? <div className="error small">{list.data.error}</div>
      : !list.data.items.length ? <p className="small muted">No campaigns in this ad account yet.</p>
      : items.map(i => <label key={i.id} className="check meta-item"><input type="checkbox" checked={picked.includes(i.id)} onChange={e => setPicked(p => e.target.checked ? [...p, i.id] : p.filter(x => x !== i.id))} />
        <span>{i.name}<span className="tiny muted"> · {i.status.replace(/_/g, ' ')}{i.start ? ` · from ${fmtDate(i.start.slice(0, 10))}` : ''}</span></span></label>)}</div>
    <div className="row" style={{ justifyContent: 'flex-end', marginTop: 14 }}><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn" onClick={save} disabled={!list.data}>Save</button></div>
  </div></div>;
}
function Kpi({ k, label, v, from, tone, sub, hint }: { k: string; label: string; v: ReactNode; from: string; tone: string; sub?: string; hint?: string }) {
  return <div className={'res-kpi ' + tone} data-metric={k}><span className="tiny muted">{label}</span><b className="num">{v ?? '–'}</b>
    <span className="tiny res-from">{v != null ? from : hint || 'Not available'}{sub ? ` · ${sub}` : ''}</span></div>;
}
function Mini({ k, p, sub }: { k: string; p: { v: number | null; from: string }; sub?: string }) {
  return <div className="mini-fig" data-metric={k.toLowerCase()}><span className="tiny muted">{k}</span><b className="num">{p.v != null ? int(p.v) : '–'}</b>
    <span className="tiny muted">{p.v != null ? [sub, p.from === 'Entered' ? 'entered' : ''].filter(Boolean).join(' · ') : ''}</span></div>;
}
function SpendBars({ b }: { b: Spend }) {
  const top = Math.max(b.allocated || 0, b.estimated || 0, b.actual || 0, 1);
  const rows = [{ k: 'Budget', v: b.allocated, c: 'budget' }, { k: 'Estimated', v: b.estimated, c: 'est' }, { k: 'Actual', v: b.actual, c: 'act' }];
  return <div className="spend-bars">{rows.map(r => <div key={r.k} className="spend-row" data-key={r.c}><span className="small">{r.k}</span>
    <span className="spend-track"><span className={'spend-fill ' + r.c} style={{ width: `${((r.v || 0) / top) * 100}%` }} /></span><b className="num">{r.v != null ? money(r.v) : '–'}</b></div>)}
    <p className="tiny muted" style={{ margin: '6px 0 0' }}>{b.remaining != null ? (b.remaining >= 0 ? `${money(b.remaining)} left of the budget.` : `${money(-b.remaining)} over budget.`) : 'Set a budget in Edit details.'}{b.fromFinance ? ` ${money(b.fromFinance)} is recorded in Finance.` : ''}</p>
  </div>;
}
function FiguresForm({ c, hints, onClose, onSaved }: { c: Rec; hints: Record<string, number | undefined>; onClose: () => void; onSaved: () => void }) {
  const { toast } = useSession();
  const keys = [...MANUAL, ...RESULT_TEXT, 'r_email', 'r_social', 'r_influencer'];
  const [form, setForm] = useState<Record<string, any>>(() => Object.fromEntries(keys.map(k => [k, c[k] ?? ''])));
  const [busy, setBusy] = useState(false);
  const set = (k: string, v: any) => setForm(f => ({ ...f, [k]: v }));
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try { await api(`/records/campaigns/${c.id}`, { method: 'PATCH', body: Object.fromEntries(keys.map(k => [k, form[k] === '' ? null : form[k]])) }); toast('Results saved'); onSaved(); }
    catch (x: any) { toast(x.message); } finally { setBusy(false); }
  };
  return <div className="modal-scrim" onClick={onClose}><form className="modal figures-modal" onClick={e => e.stopPropagation()} onSubmit={save} role="dialog" aria-label="Enter figures">
    <h2>Campaign figures</h2>
    <p className="small muted" style={{ marginTop: 4 }}>Fill in what the integrations can’t see. Leave a box empty to use the live figure where there is one.</p>
    <div className="res-inputs">{MANUAL.map(k => { const f = field(k); const h = hints[k];
      return <label key={k} className="field">{f.label}<input className="input num" type="number" step="any" min="0" inputMode="decimal" value={form[k] ?? ''} onChange={e => set(k, e.target.value)} />
        {h != null && h !== 0 && <button type="button" className="btn link tiny" onClick={() => set(k, h)}>Use {k === 'r_orders' ? int(h) : money(h, 2)}</button>}</label>; })}</div>
    <div className="res-notes">{[...RESULT_TEXT, 'r_email', 'r_social', 'r_influencer'].map(k => <label key={k} className={'field' + (k === 'results' ? ' full' : '')}>{field(k).label}
      <textarea className="input" value={form[k] ?? ''} onChange={e => set(k, e.target.value)} /></label>)}</div>
    <div className="row" style={{ marginTop: 16 }}><button className="btn" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button><button type="button" className="btn ghost" onClick={onClose}>Cancel</button></div>
  </form></div>;
}
