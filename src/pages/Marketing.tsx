import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { optionLabel } from '../../shared/collections';
import { useSub } from '../nav';
import { SectionOverview } from '../ui';
import { api, fmtDate, money, pct, useApi, useSession, int, logoSrc } from '../lib';
import { useActions } from '../actions';
import { CalNav, Calendar, movedValue, type CalItem, type View } from '../calendar';
import { CollectionView, RecordBoard, RecordTable, useRecords, type Rec } from '../records';
import { Empty, I, Kpi, Media, NotConnected, PageHead, Seg, Status, embedUrl } from '../ui';

export default function Marketing() {
  const sub = useSub('marketing');
  if (!sub) return <SectionOverview section="marketing" title="Brand & Marketing" />;
  const tab = sub.key;
  return <>
    <PageHead title={sub.label} />
    {tab === 'library' && <Library />}
    {tab === 'content' && <Content />}
    {tab === 'ideas' && <Ideas />}
    {tab === 'campaigns' && <CollectionView collection="campaigns" defaults={{ status: 'planning', make_tasks: true }}
      intro="Open a campaign to see its posts, email and SMS sends, creators, expenses and tasks together. Tick “create the key tasks” and the Planner fills itself in." />}
    {tab === 'email' && <Email />}
    {tab === 'creators' && <CollectionView collection="creators" board defaults={{ status: 'shortlist' }} intro="Who you’ve contacted, what you sent, what it cost and what they posted." />}
  </>;
}

const LIB_TYPES = ['brand strategy', 'brand guidelines', 'logo files', 'typography', 'colour palette', 'brand messaging', 'photography', 'packaging designs', 'creative assets'];
function Library() {
  const { can } = useSession();
  const { open, create, version } = useActions();
  const { rows, reload } = useRecords('library');
  const [type, setType] = useState('');
  useEffect(() => { reload(); }, [version]);
  const list = (rows || []).filter(r => !type || r.type === type);
  return <>
    <div className="row" style={{ marginBottom: 16 }}>
      <div className="chips"><button className={'chip' + (!type ? ' on' : '')} onClick={() => setType('')}>All</button>
        {LIB_TYPES.map(t => <button key={t} className={'chip' + (type === t ? ' on' : '')} onClick={() => setType(t)}>{optionLabel(t)}</button>)}</div>
      <span className="spacer" />{can('marketing', 'create') && <button className="btn" onClick={() => create('library', { type: type || null })}>{I.plus} Add</button>}
    </div>
    <p className="small muted" style={{ marginTop: -6 }}>Files live in Google Drive. Paste the link here and it previews inside Aṣani HQ.</p>
    {!rows ? <p className="small muted">Loading…</p> : !list.length ? <div className="card"><Empty title="Nothing here yet">Add your brand strategy, guidelines and logo folder from Drive.</Empty></div> :
      <div className="grid g4">{list.map(r => <div key={r.id} className="card flush" style={{ cursor: 'pointer' }} onClick={() => open('library', r.id)}>
        <div style={{ aspectRatio: '16 / 10', background: r.thumb && !embedUrl(r.thumb) ? `center / cover url("${r.thumb}")` : 'var(--powder-50)', display: 'grid', placeItems: 'center', borderBottom: '1px solid var(--line-2)' }}>
          {!(r.thumb && !embedUrl(r.thumb)) && <img src={logoSrc('main')} alt="" style={{ width: '38%', opacity: .35 }} />}</div>
        <div style={{ padding: 14 }}><div className="eyebrow">{optionLabel(r.type) || 'Brand'}</div><div className="strong" style={{ marginTop: 4 }}>{r.title}</div>
          <div className="tiny muted" style={{ marginTop: 6 }}>{embedUrl(r.link) ? 'Previews from Drive' : r.link ? 'External link' : 'Notes only'}</div></div>
      </div>)}</div>}
  </>;
}

// Content planning: the calendar, the Instagram feed preview (feed/app.html, in a frame) and undated
// ideas grouped by pillar, all reading one list of posts. A change on any side shows on the others at once.
const RANGES = [{ key: 'thisweek', label: 'This week' }, { key: 'twoweeks', label: 'Next 2 weeks' }, { key: 'month', label: 'Month' }] as const;
type Range = typeof RANGES[number]['key'];
const RANGE_KEY = 'asani.contentRange';

export const pillarColour = (pillars: { name: string; colour: string }[], name?: string | null) =>
  pillars.find(p => !!name && p.name.toLowerCase() === String(name).trim().toLowerCase())?.colour;

// posts with a date go on the calendar; posts without one are ideas
export function contentItems(rows: Rec[], pillars: { name: string; colour: string }[]): CalItem[] {
  return rows.filter(r => r.date).map(r => ({ id: r.id, collection: 'posts', source: 'hq', title: r.title, start: r.date, category: 'content',
    status: r.status, done: r.status === 'published', colour: pillarColour(pillars, r.pillar) }));
}
export function ideasByPillar(rows: Rec[], pillars: { name: string; colour: string }[]) {
  const ideas = rows.filter(r => !r.date);
  const groups = pillars.map(p => ({ name: p.name, colour: p.colour, posts: ideas.filter(r => String(r.pillar || '').trim().toLowerCase() === p.name.toLowerCase()) }));
  const rest = ideas.filter(r => !pillarColour(pillars, r.pillar));
  return rest.length ? [...groups, { name: 'No pillar', colour: '#BDB5AA', posts: rest }] : groups;
}

function Content() {
  const { can, me, refresh, toast } = useSession();
  const { open, create, version } = useActions();
  const { rows, reload, setRows } = useRecords('posts');
  const [range, setRangeState] = useState<Range>(() => (RANGES.some(r => r.key === localStorage.getItem(RANGE_KEY)) ? localStorage.getItem(RANGE_KEY) : 'twoweeks') as Range);
  const setRange = (r: Range) => { setRangeState(r); localStorage.setItem(RANGE_KEY, r); };
  const [anchor, setAnchor] = useState(new Date());
  const [editPillars, setEditPillars] = useState(false);
  const [params, setParams] = useSearchParams();
  const frame = useRef<HTMLIFrameElement>(null);
  const pillars = me.pillars || [];
  const pingFeed = () => frame.current?.contentWindow?.postMessage({ type: 'asani:refresh' }, location.origin);

  // a post saved in the drawer
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } reload().then(pingFeed); }, [version]);
  // the feed (plan grid) or its settings page saved something
  useEffect(() => {
    const on = (e: MessageEvent) => { if (e.origin === location.origin && e.data?.type === 'asani:changed') { reload(); refresh(); pingFeed(); } };
    window.addEventListener('message', on); return () => window.removeEventListener('message', on);
  }, []);
  // links from the feed: open a post, or add one
  useEffect(() => {
    const post = params.get('post'), add = params.get('new');
    if (!post && !add) return;
    if (post) open('posts', post);
    if (add && can('marketing', 'create')) create('posts', { status: 'idea', platform: ['instagram'] });
    params.delete('post'); params.delete('new'); setParams(params, { replace: true });
  }, [params]);

  // change a post's date here first, then save, then tell the feed
  const setDate = async (id: string, date: string | null) => {
    const before = rows?.find(r => r.id === id);
    setRows(rs => (rs || []).map(r => r.id === id ? { ...r, date } : r));
    try { await api(`/records/posts/${id}`, { method: 'PATCH', body: { date } }); pingFeed(); }
    catch (e: any) { toast(e.message); setRows(rs => (rs || []).map(r => r.id === id ? { ...r, date: before?.date ?? null } : r)); }
  };
  const items = useMemo(() => contentItems(rows || [], pillars), [rows, pillars]);
  const slot = (day: string, hour?: number) => { if (!can('marketing', 'create')) return; const d = new Date(day + 'T00:00:00'); d.setHours(hour ?? 18, 0, 0, 0); create('posts', { status: 'planned', platform: ['instagram'], date: d.toISOString() }); };
  const calView = range as View;
  return <div className="stack" style={{ gap: 14 }}>
    <div className="row"><CalNav view={calView} anchor={anchor} setAnchor={setAnchor} /><span className="spacer" />
      <Seg value={range} onChange={setRange} items={RANGES} />
      {can('marketing', 'edit') && <button className="btn ghost" onClick={() => setEditPillars(true)}>Content pillars</button>}
      {can('marketing', 'create') && <button className="btn" onClick={() => create('posts', { status: 'idea', platform: ['instagram'] })}>{I.plus} New post</button>}</div>
    {!rows ? <p className="small muted">Loading…</p> : <>
      <div className="content-split">
        <div className="card" style={{ minWidth: 0 }}>
          <Calendar view={calView} anchor={anchor} items={items} onItem={i => open('posts', i.id)} onSlot={slot}
            onMove={async (i, day, hour) => setDate(i.id, movedValue(i, day, hour) as string)} />
          <p className="tiny muted" style={{ marginTop: 10 }}>Drag a post to another day, or drag an idea in from below. Drag a post down into ideas to take its date off.</p>
        </div>
        <div className="card flush feed-frame"><iframe ref={frame} src="/feed/" title="Instagram feed preview" /></div>
      </div>
      <IdeasPanel groups={ideasByPillar(rows, pillars)} onOpen={id => open('posts', id)} onDrop={i => i.start && setDate(i.id, null)} />
    </>}
    {editPillars && <PillarEditor onClose={() => setEditPillars(false)} onSaved={() => { refresh(); reload().then(pingFeed); }} />}
  </div>;
}

function IdeasPanel({ groups, onOpen, onDrop }: { groups: ReturnType<typeof ideasByPillar>; onOpen: (id: string) => void; onDrop: (i: CalItem) => void }) {
  const [over, setOver] = useState(false);
  return <div className={'card ideas-panel' + (over ? ' drop' : '')} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
    onDrop={e => { e.preventDefault(); setOver(false); const raw = e.dataTransfer.getData('text/cal'); if (raw) onDrop(JSON.parse(raw)); }}>
    <div className="card-head"><h2>Ideas</h2><span className="tiny muted">Posts without a date, by content pillar. Drag one onto a day to schedule it.</span></div>
    <div className="idea-cols">{groups.map(g => <div key={g.name} className="idea-col" style={{ ['--pc' as any]: g.colour }}>
      <div className="idea-head"><span className="swatch" style={{ background: g.colour }} />{g.name}<span className="muted">{g.posts.length}</span></div>
      {g.posts.map(r => <div key={r.id} className="idea-card" draggable data-id={r.id}
        onDragStart={e => e.dataTransfer.setData('text/cal', JSON.stringify({ id: r.id, collection: 'posts', source: 'hq', title: r.title, start: '', category: 'content' }))}
        onClick={() => onOpen(r.id)}>{r.title || 'Untitled'}{r.format && <span className="tiny muted"> · {optionLabel(r.format)}</span>}</div>)}
      {!g.posts.length && <div className="tiny muted idea-empty">No ideas yet</div>}
    </div>)}</div>
  </div>;
}

// add, rename, recolour, reorder and remove content pillars. Renaming moves every post across.
type PillarRow = { optionId: string | null; name: string; colour: string; posts: number };
function PillarEditor({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { toast } = useSession();
  const [list, setList] = useState<PillarRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<{ pillars: PillarRow[] }>('/feed/settings').then(r => setList(r.pillars)).catch(e => setErr(e.message)); }, []);
  const set = (n: number, p: Partial<PillarRow>) => setList(l => l!.map((x, i) => i === n ? { ...x, ...p } : x));
  const move = (n: number, d: number) => setList(l => { const a = [...l!]; const [x] = a.splice(n, 1); a.splice(n + d, 0, x); return a; });
  const remove = (n: number) => { const x = list![n]; if (x.posts && !confirm(`${x.posts} post${x.posts === 1 ? '' : 's'} use “${x.name}”. Remove it? They’ll be left without a pillar.`)) return; setList(l => l!.filter((_, i) => i !== n)); };
  const save = async () => {
    setBusy(true); setErr(null);
    try { await api('/feed/settings', { body: { pillars: list!.map(x => ({ optionId: x.optionId, name: x.name, colour: x.colour })) } }); toast('Pillars saved'); onSaved(); onClose(); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return <div className="modal-scrim" onClick={onClose}><div className="modal pillar-editor" style={{ padding: 22 }} onClick={e => e.stopPropagation()}>
    <h2 style={{ marginBottom: 6 }}>Content pillars</h2>
    <p className="small muted" style={{ marginTop: 0 }}>Renaming a pillar updates every post that uses it. Colours show in the calendar, ideas and the feed’s content map.</p>
    {err && <div className="error" style={{ marginBottom: 10 }}>{err}</div>}
    {!list ? <p className="small muted">Loading…</p> : <div className="stack" style={{ gap: 8 }}>
      {list.map((x, n) => <div key={x.optionId || 'new' + n} className="row nowrap pillar-row">
        <input type="color" aria-label="Colour" value={x.colour} onChange={e => set(n, { colour: e.target.value })} />
        <input className="input" aria-label="Pillar name" value={x.name} onChange={e => set(n, { name: e.target.value })} />
        <span className="tiny muted nowrap">{x.posts} post{x.posts === 1 ? '' : 's'}</span>
        <button className="icon-btn" aria-label="Move up" disabled={!n} onClick={() => move(n, -1)}>↑</button>
        <button className="icon-btn" aria-label="Move down" disabled={n === list.length - 1} onClick={() => move(n, 1)}>↓</button>
        <button className="icon-btn" aria-label="Remove" onClick={() => remove(n)}>{I.x}</button>
      </div>)}
      <button className="btn ghost sm" style={{ alignSelf: 'flex-start' }} onClick={() => setList([...list, { optionId: null, name: '', colour: '#9b9a97', posts: 0 }])}>{I.plus} Add pillar</button>
    </div>}
    <div className="row" style={{ marginTop: 18 }}><button className="btn" disabled={!list || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button><button className="btn ghost" onClick={onClose}>Cancel</button></div>
  </div></div>;
}

function Ideas() {
  const { toast, can } = useSession();
  const { open, version, bump } = useActions();
  const [day, setDay] = useState('');
  const toPost = async (r: Rec) => { const res = await api(`/records/ideas/${r.id}/convert`, { body: { date: day ? new Date(day + 'T18:00:00').toISOString() : null } }); toast('Now in the content calendar'); bump(); open('posts', res.id); };
  return <div key={version}><CollectionView collection="ideas" board defaults={{ status: 'new', type: 'content idea' }}
    intro="Hooks, concepts, references, UGC ideas and trends. When one’s ready, open it and turn it into a post."
    extra={r => can('marketing', 'create') && r.status !== 'scheduled' ? <div className="notice row">
      <span style={{ flex: 1 }}>Ready to use this one?</span><input type="date" className="input" style={{ width: 150, height: 30 }} value={day} onChange={e => setDay(e.target.value)} />
      <button className="btn sm" onClick={() => toPost(r)}>Turn into a post</button></div> : null} /></div>;
}

function Email() {
  const k = useApi<any>('/marketing/klaviyo');
  const [mode, setMode] = useState<'performance' | 'plan'>('performance');
  const d = k.data;
  return <div className="stack" style={{ gap: 16 }}>
    <div className="row"><Seg value={mode} onChange={setMode} items={[{ key: 'performance', label: 'Klaviyo performance' }, { key: 'plan', label: 'Send plan' }]} /><span className="spacer" />
      {mode === 'performance' && d?.connected && <><span className="tiny muted">{d._cachedAt ? `Updated ${new Date(d._cachedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
        <button className="btn ghost sm" onClick={() => k.reload('?refresh=1')}>{I.refresh} Refresh</button></>}</div>
    {mode === 'plan' ? <CollectionView collection="crm" board defaults={{ status: 'planning', channel: 'email' }} intro="Plan sends here, build and send them in Klaviyo. Paste the Klaviyo campaign ID on a send to pull its results." />
      : k.error ? <div className="error">{k.error}</div> : !d ? <p className="small muted">Loading Klaviyo…</p> : d.connected === false ? <NotConnected what="Klaviyo" /> : d.error ? <div className="error">{d.error}</div> : <>
        {d.reportError && <div className="notice">{d.reportError}</div>}
        <div className="grid g4">
          <Kpi label="Campaign revenue · 90 days" value={money(d.totals.campaignRevenue)} sub={`${d.totals.sends} sends`} />
          <Kpi label="Flow revenue · 90 days" value={money(d.totals.flowRevenue)} sub="Automations" />
          <Kpi label="Email open rate" value={pct(d.totals.email.open)} sub={`${pct(d.totals.email.click)} click · ${pct(d.totals.email.conversion)} convert`} />
          <Kpi label="Unsubscribe rate" value={pct(d.totals.email.unsub, 2)} sub={`SMS ${pct(d.totals.sms.unsub, 2)}`} />
        </div>
        <div className="card flush"><div className="card-head" style={{ padding: '16px 18px 0' }}><h2>Campaigns</h2></div><div className="table-wrap"><table className="t">
          <thead><tr><th>Campaign</th><th>Sent</th><th className="r">Recipients</th><th className="r">Open</th><th className="r">Click</th><th className="r">Conversion</th><th className="r">Unsub</th><th className="r">Revenue</th></tr></thead>
          <tbody>{d.campaigns.map((c: any) => <tr key={c.id}><td><b>{c.name}</b><div className="tiny muted">{c.channel.toUpperCase()} · {optionLabel(c.status)}</div></td><td className="small">{c.sendTime ? fmtDate(c.sendTime) : '–'}</td>
            <td className="r num">{int(c.recipients)}</td><td className="r num">{c.channel === 'sms' ? '–' : pct(c.open_rate)}</td><td className="r num">{pct(c.click_rate)}</td><td className="r num">{pct(c.conversion_rate)}</td>
            <td className="r num">{pct(c.unsubscribe_rate, 2)}</td><td className="r num">{c.conversion_value != null ? money(c.conversion_value) : '–'}</td></tr>)}</tbody></table></div></div>
        <div className="card flush"><div className="card-head" style={{ padding: '16px 18px 0' }}><h2>Automated flows · last 90 days</h2></div>
          {!d.flows.length ? <p className="small muted" style={{ padding: '0 18px 16px' }}>No flow activity in the last 90 days.</p> : <div className="table-wrap"><table className="t">
          <thead><tr><th>Flow</th><th className="r">Recipients</th><th className="r">Open</th><th className="r">Click</th><th className="r">Conversion</th><th className="r">Unsub</th><th className="r">Revenue</th></tr></thead>
          <tbody>{d.flows.map((f: any) => <tr key={f.id}><td><b>{f.name}</b></td><td className="r num">{int(f.recipients)}</td><td className="r num">{pct(f.open_rate)}</td><td className="r num">{pct(f.click_rate)}</td>
            <td className="r num">{pct(f.conversion_rate)}</td><td className="r num">{pct(f.unsubscribe_rate, 2)}</td><td className="r num">{money(f.revenue)}</td></tr>)}</tbody></table></div>}</div>
      </>}
  </div>;
}
