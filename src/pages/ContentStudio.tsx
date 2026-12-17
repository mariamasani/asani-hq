// Content Studio (Brand & Marketing): Overview, Calendar (planner + Instagram feed preview), Ideas, Reporting.
// Every view reads the same posts, so a change anywhere shows everywhere. Instagram is read-only here:
// Aṣani HQ plans and measures content, it never publishes or schedules anything to Instagram.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { COLLECTION_MAP, POST_FORMATS, optionLabel, placePostStatus } from '../../shared/collections';
import { api, ago, fmtDate, int, logoSrc, useApi, useSession } from '../lib';
import { useActions } from '../actions';
import Reporting from './Reporting';
import StudioOverview from './StudioOverview';
import { CalNav, Calendar, movedValue, rangeFor, type CalItem } from '../calendar';
import { useRecords, type Rec } from '../records';
import { Empty, I, Media, MoreMenu, PageHead, Seg, Status, Tabs } from '../ui';
import {
  DATE_RANGES, STATE_LABEL, STUDIO_TABS, calView, duplicateOf, feedTiles, filterPosts, periodBounds, pillarColour, postItems,
  postThumb, postWhen, sortPosts, studioTab, swapDates, thumbUrl, toneOf, unscheduledPosts, formatName, postBlurb, pillarUsage, type DateRange, type Filters, type SortKey, type StudioTab, type Tile,
} from '../studio';

const POST_STATUSES = COLLECTION_MAP.posts.fields.find(f => f.key === 'status')!.options!;

// a setting that stays put between visits (view, filters, the feed panel open or closed)
function useStored<T>(key: string, initial: T | (() => T)) {
  const [v, setV] = useState<T>(() => {
    try { const raw = localStorage.getItem(key); if (raw != null) return JSON.parse(raw); } catch { /* ignore */ }
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  return [v, (x: T) => { setV(x); try { localStorage.setItem(key, JSON.stringify(x)); } catch { /* ignore */ } }] as const;
}

// Instagram's connection, account and real posts; a background sync is refreshed in once it's done
function useInstagram() {
  const status = useApi<any>('/instagram/status');
  const media = useApi<any[]>(status.data?.connected ? '/instagram/media' : null, [status.data?.last_sync]);
  const polls = useRef(0);
  useEffect(() => {
    if (!status.data?.syncing || polls.current > 6) return;
    const t = setTimeout(() => { polls.current++; status.reload(); }, 15000);
    return () => clearTimeout(t);
  }, [status.data]);
  const sync = async () => { const r = await api('/instagram/sync', { method: 'POST' }).catch(e => ({ ok: false, message: e.message })); await status.reload(); return r; };
  return { status: status.data, media: media.data || [], loading: !status.data, sync, reload: () => { status.reload(); media.reload(); } };
}
type Ig = ReturnType<typeof useInstagram>;

export default function ContentStudio() {
  const [params, setParams] = useSearchParams();
  const { open, create, version } = useActions();
  const { can } = useSession();
  const tab = studioTab(params.get('tab') || (params.get('post') || params.get('new') ? 'calendar' : null));
  const setTab = (t: StudioTab) => { const q = new URLSearchParams(params); q.set('tab', t); setParams(q); };
  const posts = useRecords('posts');
  const ig = useInstagram();

  // a post saved in the drawer, anywhere
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } posts.reload(); }, [version]);
  // links from the full feed preview and notifications: open a post, or add one
  useEffect(() => {
    const post = params.get('post'), add = params.get('new');
    if (!post && !add) return;
    if (post) open('posts', post);
    if (add && can('marketing', 'create')) create('posts', { status: 'planned', platform: ['instagram'] });
    const q = new URLSearchParams(params); q.delete('post'); q.delete('new'); q.set('tab', 'calendar'); setParams(q, { replace: true });
  }, [params]);

  return <div className="studio">
    <PageHead title="Content Studio"><IgChip ig={ig} /></PageHead>
    <Tabs value={tab} onChange={setTab} items={STUDIO_TABS} />
    <div key={tab} className="page-fade">
    {tab === 'overview' && <StudioOverview posts={posts.rows} ig={ig} goto={setTab} openPost={id => open('posts', id)} connectCard={<ConnectCard />} insightsCard={<InsightsNeeded />} />}
    {tab === 'calendar' && (posts.rows ? <Planner rows={posts.rows} setRows={posts.setRows} reload={posts.reload} ig={ig} goIdeas={() => setTab('ideas')} /> : <p className="small muted">Loading…</p>)}
    {tab === 'ideas' && <IdeasLibrary posts={posts.rows || []} onPlanned={() => posts.reload()} onPillars={() => setTab('pillars')} />}
    {tab === 'pillars' && <PillarsStudio posts={posts.rows || []} onSaved={() => posts.reload()} />}
    {tab === 'reporting' && <Reporting ig={ig} connectCard={<ConnectCard />} insightsCard={<InsightsNeeded />} />}
    </div>
  </div>;
}

function IgChip({ ig }: { ig: Ig }) {
  const s = ig.status;
  if (!s) return null;
  if (!s.connected) return <span className="conn-chip off">{I.insta}<span>Instagram not connected</span></span>;
  return <span className={'conn-chip' + (s.last_error ? ' warn' : '')} title={s.last_error || ''}>{I.insta}<span>@{s.account?.username}</span>
    <span className="muted">{s.syncing ? 'Syncing…' : s.last_sync ? `Synced ${ago(s.last_sync)}` : 'Not synced yet'}</span></span>;
}

function ConnectCard() {
  const { me } = useSession();
  return <div className="card connect-card">
    <span className="cc-icon">{I.insta}</span>
    <div style={{ flex: 1 }}><div className="strong">Connect Instagram to see real numbers</div>
      <div className="small soft">Followers, reach, engagement and each post’s insights come from Instagram’s official API. Nothing is estimated, and Aṣani HQ never posts for you.</div></div>
    {me.perms.superAdmin ? <a className="btn sm" href="/settings?tab=integrations">Set up in Settings</a> : <span className="small muted">Ask a Super Admin to connect it.</span>}
  </div>;
}

// connected, but Meta didn't grant the insights permission: say exactly what's missing and how to add it
function InsightsNeeded() {
  const { me } = useSession();
  return <div className="card connect-card insights-needed">
    <span className="cc-icon">{I.insta}</span>
    <div style={{ flex: 1 }}><div className="strong">Instagram is connected, but Meta hasn’t shared insights</div>
      <div className="small soft">Followers, posts, likes and comments are syncing. Reach, views, saves, profile visits and audience need Meta’s <b>instagram_manage_insights</b> permission on your Facebook Login for Business configuration. Once it’s added, reconnect in Settings and they’ll come through. Nothing is estimated in the meantime.</div></div>
    {me.perms.superAdmin && <a className="btn sm ghost" href="/settings?tab=integrations">Open Settings</a>}
  </div>;
}

function Thumb({ src, format }: { src?: string | null; format?: string | null }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  return <span className="thumb">{src && !bad ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(true)} />
    : <span className="thumb-ph">{format === 'reel' || format === 'video' ? I.play : format === 'carousel' ? I.stack : ''}</span>}</span>;
}
function PillarDot({ name, pillars }: { name?: string | null; pillars: { name: string; colour: string }[] }) {
  if (!name) return <span className="muted">–</span>;
  return <span className="pillar-tag"><span className="swatch" style={{ background: pillarColour(pillars, name) || 'var(--line)' }} />{name}</span>;
}

// ═════════════════════════════════ Calendar ═════════════════════════════════
function Planner({ rows, setRows, reload, ig, goIdeas }: { rows: Rec[]; setRows: (f: (r: Rec[] | null) => Rec[] | null) => void; reload: () => Promise<void>; ig: Ig; goIdeas: () => void }) {
  const { can, me, toast } = useSession();
  const { open, create } = useActions();
  const pillars = me.pillars || [];
  const [mode, setMode] = useStored<'calendar' | 'list'>('asani.studio.mode', 'calendar');
  const [filters, setFilters] = useStored<Filters>('asani.studio.filters', { status: '', format: '', range: 'month' });
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'date', dir: 1 });
  const [anchor, setAnchor] = useState(new Date());
  const [feedOpen, setFeedOpen] = useStored('asani.studio.feed', () => typeof window === 'undefined' || window.innerWidth >= 1100);
  const range: DateRange = mode === 'calendar' && filters.range === 'all' ? 'month' : filters.range;
  const view = calView(range);
  const { from, to } = rangeFor(view, anchor);
  const igByPost = useMemo(() => new Map(ig.media.filter(m => m.post_id).map(m => [m.post_id, m])), [ig.media]);
  const items = useMemo(() => postItems(filterPosts(rows, filters, from, to), pillars, igByPost), [rows, filters, pillars, igByPost]);
  const listRows = useMemo(() => sortPosts(filterPosts(rows, { ...filters, range }, from, to, true), sort.key, sort.dir), [rows, filters, range, from.getTime(), sort]);

  // change the page first, then save; put things back if the save fails. A post's place (calendar or
  // Unscheduled Posts) follows its date, with the same rule the server uses, so nothing jumps around.
  const patchDates = async (changes: { id: string; date: string | null; status?: string }[]) => {
    const before = new Map(rows.map(r => [r.id, { date: r.date, status: r.status }]));
    const next = (r: Rec, c: { date: string | null; status?: string }) => { const x = { ...r, date: c.date, status: c.status ?? r.status }; return { ...x, status: placePostStatus(x) ?? x.status }; };
    setRows(rs => (rs || []).map(r => { const c = changes.find(x => x.id === r.id); return c ? next(r, c) : r; }));
    try {
      for (const c of changes) {
        const saved = await api<Rec>(`/records/posts/${c.id}`, { method: 'PATCH', body: c.status ? { date: c.date, status: c.status } : { date: c.date } });
        setRows(rs => (rs || []).map(r => r.id === saved.id ? { ...r, date: saved.date ?? null, status: saved.status } : r));
      }
    } catch (e: any) { toast(e.message); setRows(rs => (rs || []).map(r => before.has(r.id) && changes.some(c => c.id === r.id) ? { ...r, ...before.get(r.id) } : r)); }
  };
  const move = async (i: CalItem, day: string, hour?: number) => {
    const r = rows.find(x => x.id === i.id);
    if (r?.status === 'published') { toast('Published posts stay on the day they went out. Change “Published on” in the post to correct it.'); return; }
    await patchDates([{ id: i.id, date: movedValue({ ...i, start: r?.date || i.start }, day, hour) as string }]);
  };
  // back to Unscheduled Posts: the date comes off, everything else stays
  const unschedule = async (id: string) => {
    const r = rows.find(x => x.id === id);
    if (!r || !r.date) return;
    if (r.status === 'published') { toast('Published posts stay on the day they went out.'); return; }
    await patchDates([{ id, date: null, status: 'unscheduled' }]);
  };
  const slot = (day: string, hour?: number) => { if (!can('marketing', 'create')) return; const d = new Date(day + 'T00:00:00'); d.setHours(hour ?? 18, 0, 0, 0); create('posts', { status: 'planned', platform: ['instagram'], date: d.toISOString() }); };
  const duplicate = async (r: Rec) => {
    try { const res = await api<Rec>(`/records/posts/${r.id}/duplicate`, { body: {} }); setRows(rs => [res, ...(rs || [])]); toast(res.date ? 'Duplicated' : 'Duplicated. The copy is in Unscheduled Posts'); }
    catch (e: any) { toast(e.message); }
  };
  const remove = async (r: Rec) => {
    if (!confirm(`Delete “${r.title || 'this post'}”? It can be restored from the activity log.`)) return;
    await api(`/records/posts/${r.id}`, { method: 'DELETE' }); setRows(rs => (rs || []).filter(x => x.id !== r.id)); toast('Deleted');
  };
  const markPublished = async (r: Rec) => {
    await api(`/records/posts/${r.id}`, { method: 'PATCH', body: { status: 'published' } });
    await reload(); toast('Marked as published. If it went out on another day, change “Published on” in the post.');
  };
  const setF = (p: Partial<Filters>) => setFilters({ ...filters, ...p });

  return <div className={'studio-split' + (feedOpen ? '' : ' feed-closed')}>
    <section className="card planner">
      <div className="planner-bar">
        <CalNav view={view} anchor={anchor} setAnchor={setAnchor} />
        <span className="spacer" />
        <div className="seg icon-seg" role="group" aria-label="View">
          <button className={mode === 'calendar' ? 'on' : ''} onClick={() => setMode('calendar')}>{I.grid} Calendar</button>
          <button className={mode === 'list' ? 'on' : ''} onClick={() => setMode('list')}>{I.list} List</button>
        </div>
        {can('marketing', 'create') && <button className="btn" onClick={() => create('posts', { status: 'planned', platform: ['instagram'] })}>{I.plus} New post</button>}
      </div>
      <div className="planner-filters">
        <label className="mini-select"><span>Status</span><select value={filters.status} onChange={e => setF({ status: e.target.value })} aria-label="Status filter">
          <option value="">All</option>{POST_STATUSES.map(s => <option key={s} value={s}>{optionLabel(s)}</option>)}</select></label>
        <label className="mini-select"><span>Format</span><select value={filters.format} onChange={e => setF({ format: e.target.value })} aria-label="Format filter">
          <option value="">All</option>{POST_FORMATS.map(s => <option key={s} value={s}>{optionLabel(s)}</option>)}</select></label>
        <Seg value={range} onChange={(r: DateRange) => setF({ range: r })} items={DATE_RANGES.filter(r => mode === 'list' || r.key !== 'all')} />
        {(filters.status || filters.format) && <button className="btn ghost sm" onClick={() => setF({ status: '', format: '' })}>Clear filters</button>}
      </div>
      {mode === 'calendar' ? <>
        <Calendar view={view} anchor={anchor} items={items} onItem={i => open('posts', i.id)} onSlot={slot} onMove={move}
          onMore={day => { setFilters({ ...filters, range: 'thisweek' }); setAnchor(new Date(day + 'T12:00:00')); }} />
        <UnscheduledPosts rows={rows} pillars={pillars} onOpen={id => open('posts', id)} onDrop={unschedule}
          onDuplicate={can('marketing', 'create') ? duplicate : undefined} onDelete={can('marketing', 'delete') ? remove : undefined}
          onNew={can('marketing', 'create') ? () => create('posts', { status: 'unscheduled', platform: ['instagram'] }) : undefined} onIdeas={goIdeas} />
      </> : <PostList rows={listRows} pillars={pillars} igByPost={igByPost} sort={sort} setSort={setSort}
        onOpen={id => open('posts', id)} onDuplicate={can('marketing', 'create') ? duplicate : undefined}
        onDelete={can('marketing', 'delete') ? remove : undefined} onPublished={can('marketing', 'edit') ? markPublished : undefined} />}
    </section>
    <FeedFrame rows={rows} open={feedOpen} setOpen={setFeedOpen} onOpen={id => open('posts', id)} onChanged={() => { reload(); }} />
  </div>;
}

// Unscheduled Posts: posts you've decided to make that don't have a date yet. Drag one onto a day to plan it,
// or drag a post from the calendar back here to take its date off. One record throughout: only its date and status change.
function UnscheduledPosts({ rows, pillars, onOpen, onDrop, onDuplicate, onDelete, onNew, onIdeas }: {
  rows: Rec[]; pillars: { name: string; colour: string }[]; onOpen: (id: string) => void; onDrop: (id: string) => void;
  onDuplicate?: (r: Rec) => void; onDelete?: (r: Rec) => void; onNew?: () => void; onIdeas: () => void;
}) {
  const [over, setOver] = useState(false);
  const [openSec, setOpenSec] = useStored('asani.studio.unscheduled.open', true);
  const [pillar, setPillar] = useStored('asani.studio.unscheduled.pillar', '');
  const all = unscheduledPosts(rows);
  const list = unscheduledPosts(rows, pillar);
  const used = pillars.filter(p => all.some(r => String(r.pillar || '').toLowerCase() === p.name.toLowerCase()));
  return <section className={'unscheduled' + (over ? ' drop' : '') + (openSec ? '' : ' closed')} aria-label="Unscheduled Posts"
    onDragOver={e => { if (!e.dataTransfer.types.includes('text/cal')) return; e.preventDefault(); setOver(true); }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
    onDrop={e => { e.preventDefault(); setOver(false); const raw = e.dataTransfer.getData('text/cal'); if (!raw) return; try { const i = JSON.parse(raw); if (i.collection === 'posts' && i.start) onDrop(i.id); } catch { /* not a post */ } }}>
    <div className="un-head">
      <button className="un-toggle" aria-expanded={openSec} onClick={() => setOpenSec(!openSec)}>
        <span className="un-title">Unscheduled Posts</span><span className="un-count">{all.length}</span>{openSec ? I.up : I.down}</button>
      {openSec && used.length > 0 && <label className="mini-select"><span>Pillar</span><select value={pillar} onChange={e => setPillar(e.target.value)} aria-label="Filter unscheduled posts by pillar">
        <option value="">All</option>{used.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}</select></label>}
    </div>
    {openSec && <>
      <p className="un-desc">Content ready to be planned. Drag a post onto the calendar to assign a date.</p>
      {!all.length ? <div className="un-empty"><span>Nothing waiting for a date. Turn an idea into a post, or start a new one.</span>
        <span className="row" style={{ gap: 6 }}><button className="btn ghost sm" onClick={onIdeas}>Go to Ideas</button>{onNew && <button className="btn sm" onClick={onNew}>{I.plus} New post</button>}</span></div>
      : !list.length ? <div className="un-empty"><span>No unscheduled posts in this pillar.</span><button className="btn ghost sm" onClick={() => setPillar('')}>Show all</button></div>
      : <div className="un-list">{list.map(r => { const blurb = postBlurb(r); const thumb = postThumb(r);
        return <article key={r.id} className="un-card" draggable data-id={r.id} title="Drag onto a day to plan it"
          onDragStart={e => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/cal', JSON.stringify({ id: r.id, collection: 'posts', source: 'hq', title: r.title, start: '', category: 'content' })); }}
          onClick={() => onOpen(r.id)}>
          <span className="un-thumb">{thumb ? <img src={thumb} alt="" loading="lazy" draggable={false} /> : <span className="un-noimg">{I.insta}</span>}</span>
          <span className="un-body">
            <b className="un-name">{r.title || 'Untitled'}</b>
            <span className="un-meta">{formatName(r.format) || 'No format yet'}{r.pillar && <> · <span className="swatch" style={{ background: pillarColour(pillars, r.pillar) || 'var(--line)' }} />{r.pillar}</>}</span>
            {blurb && <span className="un-blurb">{blurb}</span>}
          </span>
          <span className="un-actions"><MoreMenu label={`More options for “${r.title || 'Untitled'}”`} items={[
            { label: 'Edit', onClick: () => onOpen(r.id) },
            ...(onDuplicate ? [{ label: 'Duplicate', onClick: () => onDuplicate(r) }] : []),
            ...(onDelete ? [{ label: 'Delete', onClick: () => onDelete(r), danger: true }] : []),
          ]} /></span>
        </article>; })}</div>}
    </>}
  </section>;
}

function PostList({ rows, pillars, igByPost, sort, setSort, onOpen, onDuplicate, onDelete, onPublished }: {
  rows: Rec[]; pillars: { name: string; colour: string }[]; igByPost: Map<string, any>; sort: { key: SortKey; dir: 1 | -1 }; setSort: (s: { key: SortKey; dir: 1 | -1 }) => void;
  onOpen: (id: string) => void; onDuplicate?: (r: Rec) => void; onDelete?: (r: Rec) => void; onPublished?: (r: Rec) => void;
}) {
  const Th = ({ k, children }: { k: SortKey; children: ReactNode }) => <th aria-sort={sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
    <button className="th-sort" onClick={() => setSort({ key: k, dir: sort.key === k ? (sort.dir === 1 ? -1 : 1) : 1 })}>{children}{sort.key === k && (sort.dir === 1 ? I.up : I.down)}</button></th>;
  if (!rows.length) return <Empty title="No posts here">Nothing matches these filters and dates.</Empty>;
  return <div className="table-wrap"><table className="t post-table">
    <thead><tr><th style={{ width: 52 }} /><Th k="title">Post</Th><Th k="format">Format</Th><Th k="pillar">Pillar</Th><Th k="date">Date</Th><Th k="status">Status</Th><th /></tr></thead>
    <tbody>{rows.map(r => <tr key={r.id} className="click" data-id={r.id} onClick={() => onOpen(r.id)}>
      <td><Thumb src={postThumb(r, igByPost.get(r.id))} format={r.format} /></td>
      <td><b>{r.title || 'Untitled'}</b></td>
      <td>{r.format ? optionLabel(r.format) : <span className="muted">–</span>}</td>
      <td><PillarDot name={r.pillar} pillars={pillars} /></td>
      <td className="small nowrap">{r.date ? fmtDate(r.date, true) : <span className="muted">No date</span>}
        {r.status === 'published' && r.published_at && <div className="tiny muted">Published {fmtDate(r.published_at)}</div>}</td>
      <td><Status v={r.status} /></td>
      <td className="r nowrap row-actions" onClick={e => e.stopPropagation()}>
        {onPublished && r.status !== 'published' && <button className="icon-btn" title="Mark as published" aria-label="Mark as published" onClick={() => onPublished(r)}>{I.check}</button>}
        <button className="icon-btn" title="Edit" aria-label="Edit" onClick={() => onOpen(r.id)}>{I.edit}</button>
        {onDuplicate && <button className="icon-btn" title="Duplicate" aria-label="Duplicate" onClick={() => onDuplicate(r)}>{I.copy}</button>}
        {onDelete && <button className="icon-btn" title="Delete" aria-label="Delete" onClick={() => onDelete(r)}>{I.trash}</button>}
      </td>
    </tr>)}</tbody>
  </table></div>;
}

// The Instagram feed preview: the original widget (feed/app.html, served at /feed/) with its bio, profile picture,
// highlights, grid, post viewer with video and carousels, content/preview toggle, plan grid, Post button, three-dot
// menu and settings. It reads the same posts as the calendar: this page tells it when they change, and it tells
// this page when the plan grid saves, a post is duplicated, or "Open post" is pressed.
function FeedFrame({ rows, open, setOpen, onOpen, onChanged }: { rows: Rec[]; open: boolean; setOpen: (v: boolean) => void; onOpen: (id: string) => void; onChanged: () => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const sig = useMemo(() => rows.map(r => `${r.id}:${r.date || ''}:${r.status || ''}:${r._updated_at || ''}`).join('|'), [rows]);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    const t = setTimeout(() => ref.current?.contentWindow?.postMessage({ type: 'asani:refresh' }, location.origin), 200);
    return () => clearTimeout(t);
  }, [sig]);
  const handlers = useRef({ onOpen, onChanged }); handlers.current = { onOpen, onChanged };
  const [viewer, setViewer] = useState(false);   // a post is open in the feed's viewer: give it the whole window
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== ref.current?.contentWindow) return;
      if (e.data?.type === 'asani:changed') handlers.current.onChanged();
      if (e.data?.type === 'asani:open' && typeof e.data.id === 'string') handlers.current.onOpen(e.data.id);
      if (e.data?.type === 'asani:viewer') setViewer(!!e.data.open);
    };
    window.addEventListener('message', on); return () => window.removeEventListener('message', on);
  }, []);
  if (!open) return <aside className="feed-panel closed card"><button className="fp-open" onClick={() => setOpen(true)} aria-label="Show the Instagram feed preview">{I.insta}<span>Feed preview</span></button></aside>;
  return <aside className={'feed-frame card flush' + (viewer ? ' viewing' : '')} aria-label="Instagram feed preview">
    <div className="ff-head"><span className="ff-title">{I.insta} Feed preview</span><span className="spacer" />
      <a className="btn link small" href="/feed/" target="_blank" rel="noreferrer">Full screen {I.ext}</a>
      <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Hide the feed preview" title="Hide">{I.right}</button></div>
    <iframe ref={ref} src="/feed/" title="Instagram feed preview" />
  </aside>;
}

// ═════════════════════════════════ Ideas ═════════════════════════════════
function IdeasLibrary({ posts, onPlanned, onPillars }: { posts: Rec[]; onPlanned: () => void; onPillars: () => void }) {
  const { can, me, refresh, toast } = useSession();
  const { open, create, version } = useActions();
  const ideas = useRecords('ideas');
  const [mode, setMode] = useStored<'cards' | 'list'>('asani.ideas.mode', 'cards');
  const [q, setQ] = useState(''), [pillar, setPillar] = useState(''), [format, setFormat] = useState('');
  const [planning, setPlanning] = useState<Rec | null>(null);
  const [editPillars, setEditPillars] = useState(false);
  useEffect(() => { ideas.reload(); }, [version]);
  const pillars = me.pillars || [];
  // an idea made into a post lives on in the calendar, so it leaves this tab (the idea record itself is kept)
  const list = (ideas.rows || []).filter(r => !posts.some(p => p.idea === r.id)).filter(r => (!pillar || String(r.pillar || '').toLowerCase() === pillar.toLowerCase()) && (!format || r.format === format)
    && (!q || [r.title, r.description, r.hook, r.notes].some(x => String(x || '').toLowerCase().includes(q.toLowerCase()))));
  const postFor = (id: string) => posts.find(p => p.idea === id);
  const plan = (r: Rec) => { const p = postFor(r.id); if (p) open('posts', p.id); else setPlanning(r); };
  const canPlan = can('marketing', 'create');
  const duplicateIdea = async (r: Rec) => {
    try { const res = await api<Rec>(`/records/ideas/${r.id}/duplicate`, { body: {} }); ideas.setRows(rs => [res, ...(rs || [])]); toast('Idea duplicated'); }
    catch (e: any) { toast(e.message); }
  };
  const deleteIdea = async (r: Rec) => {
    if (!confirm(`Delete the idea “${r.title}”? It can be restored from the activity log.`)) return;
    try { await api(`/records/ideas/${r.id}`, { method: 'DELETE' }); ideas.setRows(rs => (rs || []).filter(x => x.id !== r.id)); toast('Idea deleted'); } catch (e: any) { toast(e.message); }
  };
  const ideaMenu = (r: Rec) => <MoreMenu label={`More options for “${r.title}”`} items={[
    { label: 'Edit', onClick: () => open('ideas', r.id) },
    ...(canPlan ? [{ label: 'Duplicate', onClick: () => duplicateIdea(r) }] : []),
    ...(can('marketing', 'delete', r._created_by) ? [{ label: 'Delete', onClick: () => deleteIdea(r), danger: true }] : []),
  ]} />;
  return <div className="stack" style={{ gap: 14 }}>
    <div className="row ideas-bar">
      <input className="input search-input" placeholder="Search ideas" value={q} onChange={e => setQ(e.target.value)} aria-label="Search ideas" />
      <label className="mini-select"><span>Pillar</span><select value={pillar} onChange={e => setPillar(e.target.value)} aria-label="Pillar filter"><option value="">All</option>{pillars.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}</select></label>
      <label className="mini-select"><span>Format</span><select value={format} onChange={e => setFormat(e.target.value)} aria-label="Suggested format filter"><option value="">All</option>{POST_FORMATS.map(f => <option key={f} value={f}>{optionLabel(f)}</option>)}</select></label>
      <span className="spacer" />
      <div className="seg icon-seg" role="group" aria-label="View"><button className={mode === 'cards' ? 'on' : ''} onClick={() => setMode('cards')}>{I.grid} Cards</button><button className={mode === 'list' ? 'on' : ''} onClick={() => setMode('list')}>{I.list} List</button></div>
      <button className="btn ghost" onClick={onPillars}>Content pillars</button>
      {canPlan && <button className="btn" onClick={() => create('ideas', { status: 'new', type: 'content idea', pillar: pillar || null, format: format || null })}>{I.plus} New idea</button>}
    </div>
    {!ideas.rows ? <p className="small muted">Loading…</p> : !list.length ? <div className="card"><Empty title={ideas.rows.length ? 'No ideas match' : 'No ideas yet'}>Collect hooks, concepts and references here, then turn the good ones into posts.</Empty></div>
      : mode === 'cards' ? <div className="idea-grid">{list.map(r => <article key={r.id} className="card idea-tile" data-id={r.id} onClick={() => open('ideas', r.id)}>
        <div className="it-media" style={{ ['--pc' as any]: pillarColour(pillars, r.pillar) || 'var(--blush)' }}>
          {thumbUrl(r.image, 600) ? <Media src={thumbUrl(r.image, 600)} alt="" fallback={<span className="it-ph">{optionLabel(r.format) || 'Idea'}</span>} /> : <span className="it-ph">{optionLabel(r.format) || 'Idea'}</span>}
        </div>
        <div className="it-body">
          <div className="row nowrap it-tags"><PillarDot name={r.pillar} pillars={pillars} />{r.format && <span className="badge">{optionLabel(r.format)}</span>}</div>
          <h3>{r.title}</h3>
          {r.hook && <p className="it-hook">“{r.hook}”</p>}
          {r.description && <p className="small soft it-desc">{r.description}</p>}
          <div className="row nowrap it-foot" onClick={e => e.stopPropagation()}>
            {r.reference && <a className="tiny" href={r.reference} target="_blank" rel="noreferrer">Reference {I.ext}</a>}
            <span className="spacer" />
            {ideaMenu(r)}
            {postFor(r.id) ? <button className="btn ghost sm" onClick={() => plan(r)}>Open post</button> : canPlan && <button className="btn sm" onClick={() => plan(r)}>Make a post</button>}
          </div>
        </div>
      </article>)}</div>
      : <div className="card flush"><div className="table-wrap"><table className="t">
        <thead><tr><th style={{ width: 52 }} /><th>Idea</th><th>Hook</th><th>Pillar</th><th>Format</th><th>Status</th><th /></tr></thead>
        <tbody>{list.map(r => <tr key={r.id} className="click" data-id={r.id} onClick={() => open('ideas', r.id)}>
          <td><Thumb src={thumbUrl(r.image)} format={r.format} /></td><td><b>{r.title}</b></td><td className="small soft">{r.hook || '–'}</td>
          <td><PillarDot name={r.pillar} pillars={pillars} /></td><td>{r.format ? optionLabel(r.format) : '–'}</td><td><Status v={postFor(r.id) ? 'planned' : r.status} /></td>
          <td className="r nowrap" onClick={e => e.stopPropagation()}>{postFor(r.id) ? <button className="btn ghost sm" onClick={() => plan(r)}>Open post</button> : canPlan && <button className="btn sm" onClick={() => plan(r)}>Make a post</button>} {ideaMenu(r)}</td>
        </tr>)}</tbody></table></div></div>}
    {planning && <PlanIdea idea={planning} onClose={() => setPlanning(null)} onDone={id => { setPlanning(null); ideas.reload(); onPlanned(); open('posts', id); }} />}
    {editPillars && <PillarEditor onClose={() => setEditPillars(false)} onSaved={() => { refresh(); onPlanned(); }} />}
  </div>;
}

// an idea becomes a real post, with everything on it carried across. It waits in Unscheduled Posts until it gets a date.
function PlanIdea({ idea, onClose, onDone }: { idea: Rec; onClose: () => void; onDone: (postId: string) => void }) {
  const { toast } = useSession();
  const [format, setFormat] = useState<string>(idea.format || ''), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setErr(null);
    try { const r = await api(`/records/ideas/${idea.id}/convert`, { body: format ? { format } : {} }); toast('Added to Unscheduled Posts'); onDone(r.id); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return <div className="modal-scrim" onClick={onClose}><div className="modal" style={{ padding: 22, maxWidth: 440 }} onClick={e => e.stopPropagation()} role="dialog" aria-label="Make this idea a post">
    <h2 style={{ marginBottom: 4 }}>Make “{idea.title}” a post</h2>
    <p className="small muted" style={{ marginTop: 0 }}>The title, pillar, reference image, hook (as the caption) and the description, notes and reference link (as the brief) go into a new post in Unscheduled Posts. The idea stays in the library. Drag the post onto the calendar when you’re ready to give it a date.</p>
    {err && <div className="error" style={{ marginBottom: 10 }}>{err}</div>}
    <label className="field">Format<select className="select input" value={format} onChange={e => setFormat(e.target.value)} aria-label="Format">
      <option value="">Choose later</option>{POST_FORMATS.map(f => <option key={f} value={f}>{formatName(f)}</option>)}</select></label>
    <div className="row" style={{ marginTop: 16 }}><button className="btn" disabled={busy} onClick={go}>{busy ? 'Creating…' : 'Create post'}</button><button className="btn ghost" onClick={onClose}>Cancel</button></div>
  </div></div>;
}

// ═════════════════════════════════ Pillars ═════════════════════════════════
// Content pillars in their own place: a quiet list with how each is used, and a page per pillar for its write-up.
// Renaming a pillar moves its posts and ideas across; removing one leaves them without a pillar.
export const PILLAR_FIELDS: { key: string; label: string; hint: string; rows: number }[] = [
  { key: 'description', label: 'Description', hint: 'What this pillar is about, in a sentence or two.', rows: 3 },
  { key: 'goal', label: 'Goal', hint: 'What it should do for Aṣani: awareness, trust, sales, community…', rows: 2 },
  { key: 'guidelines', label: 'Guidelines', hint: 'Tone, visuals, dos and don’ts.', rows: 5 },
  { key: 'examples', label: 'Content examples', hint: 'Post ideas, formats and series that fit.', rows: 4 },
  { key: 'hashtags', label: 'Hashtags and keywords', hint: '', rows: 2 },
  { key: 'notes', label: 'Notes', hint: 'Anything else worth remembering.', rows: 4 },
];
type PillarFull = PillarRow & { details: Record<string, string> };
function PillarsStudio({ posts, onSaved }: { posts: Rec[]; onSaved: () => void }) {
  const { can, refresh, toast } = useSession();
  const ideas = useRecords('ideas');
  const [params, setParams] = useSearchParams();
  const openId = params.get('pillar');
  const go = (id: string | null) => setParams(p => { const q = new URLSearchParams(p); if (id) q.set('pillar', id); else q.delete('pillar'); return q; });
  const [list, setList] = useState<PillarFull[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => api<{ pillars: PillarFull[] }>('/pillars').then(r => setList(r.pillars)).catch(e => setErr(e.message));
  useEffect(() => { load(); }, []);
  const canEdit = can('marketing', 'edit');
  const usage = useMemo(() => pillarUsage(list || [], posts, ideas.rows || []), [list, posts, ideas.rows]);
  const after = async () => { await refresh(); await load(); onSaved(); ideas.reload(); };
  const saveList = async (next: PillarFull[], done: string) => {
    setErr(null);
    try { await api('/feed/settings', { body: { pillars: next.map(x => ({ optionId: x.optionId, name: x.name, colour: x.colour })) } }); toast(done); await after(); }
    catch (e: any) { setErr(e.message); }
  };
  const move = (n: number, d: number) => { const a = [...list!]; const [x] = a.splice(n, 1); a.splice(n + d, 0, x); saveList(a, 'Order saved'); };
  const remove = (n: number) => {
    const x = list![n];
    if (!confirm(x.posts ? `${x.posts} post${x.posts === 1 ? '' : 's'} and ideas use “${x.name}”. Remove it? They’ll be left without a pillar.` : `Remove the “${x.name}” pillar?`)) return;
    saveList(list!.filter((_, i) => i !== n), 'Pillar removed').then(() => go(null));
  };

  if (openId && list) {
    const n = list.findIndex(x => x.optionId === openId);
    const isNew = openId === 'new';
    if (n < 0 && !isNew) return <div className="stack" style={{ gap: 12 }}><button className="btn link back-link" onClick={() => go(null)}>{I.left} All pillars</button><Empty title="That pillar no longer exists" /></div>;
    const pillar: PillarFull = isNew ? { optionId: null, name: '', colour: '#97C2CC', posts: 0, details: {} } : list[n];
    return <PillarPage key={openId} pillar={pillar} usage={isNew ? null : usage[n]} canEdit={canEdit}
      posts={isNew ? [] : posts.filter(p => sameName(p.pillar, pillar.name))} ideas={isNew ? [] : (ideas.rows || []).filter(p => sameName(p.pillar, pillar.name))}
      onBack={() => go(null)} onRemove={isNew ? undefined : () => remove(n)}
      onSaved={async (saved, msg) => { toast(msg); await after(); if (isNew || saved.optionId !== openId) go(saved.optionId); }} />;
  }

  return <div className="stack pillars-studio" style={{ gap: 16 }}>
    <div className="row">
      <p className="small soft" style={{ margin: 0, maxWidth: 640 }}>Your content pillars and how much of the plan each one carries. Open a pillar to write up what it’s for, its guidelines and notes. Its colour marks it on the calendar, ideas and reports.</p>
      <span className="spacer" />
      {canEdit && <button className="btn" onClick={() => go('new')}>{I.plus} Add a pillar</button>}
    </div>
    {err && <div className="error">{err}</div>}
    {!list ? <p className="small muted">Loading…</p> : !list.length ? <div className="card"><Empty title="No pillars yet">{canEdit && <button className="btn" onClick={() => go('new')}>Add your first pillar</button>}</Empty></div>
      : <div className="card flush pillar-list">
        <div className="pl-row pl-head"><span>Pillar</span><span className="num">Posts</span><span className="num">Planned</span><span className="num">Published</span><span className="num">Ideas</span><span>Share of posts</span><span /></div>
        {list.map((x, n) => { const u = usage[n];
          return <div key={x.optionId} className="pl-row pillar-row" role="button" tabIndex={0} aria-label={`Open ${x.name}`}
            onClick={() => go(x.optionId)} onKeyDown={e => { if (e.key === 'Enter') go(x.optionId); }}>
            <span className="pl-name"><i className="pl-dot" style={{ background: x.colour }} /><span><b>{x.name}</b>
              <span className="small muted pl-desc">{x.details?.description || (canEdit ? 'No description yet' : '')}</span></span></span>
            <span className="num">{u?.posts ?? 0}</span><span className="num">{u?.planned ?? 0}</span><span className="num">{u?.published ?? 0}</span><span className="num">{u?.ideas ?? 0}</span>
            <span className="pl-share"><span className="pc-share"><span className="pc-bar" style={{ width: `${Math.round((u?.share || 0) * 100)}%`, background: x.colour }} /></span>
              <span className="tiny muted num">{Math.round((u?.share || 0) * 100)}%</span></span>
            <span onClick={e => e.stopPropagation()}>{canEdit && <MoreMenu label={`More options for ${x.name}`} items={[
              { label: 'Open', onClick: () => go(x.optionId) },
              ...(n ? [{ label: 'Move earlier', onClick: () => move(n, -1) }] : []),
              ...(n < list.length - 1 ? [{ label: 'Move later', onClick: () => move(n, 1) }] : []),
              { label: 'Remove', onClick: () => remove(n), danger: true },
            ]} />}</span>
          </div>; })}
      </div>}
  </div>;
}
const sameName = (a?: string | null, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

// one pillar: name, colour and its write-up, with the posts and ideas that use it
function PillarPage({ pillar, usage, canEdit, posts, ideas, onBack, onRemove, onSaved }: {
  pillar: PillarFull; usage: ReturnType<typeof pillarUsage>[number] | null; canEdit: boolean; posts: Rec[]; ideas: Rec[];
  onBack: () => void; onRemove?: () => void; onSaved: (p: PillarFull, msg: string) => void;
}) {
  const { open } = useActions();
  const start = { name: pillar.name, colour: pillar.colour, details: { ...pillar.details } };
  const [form, setForm] = useState(start);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(start);
  const setD = (k: string, v: string) => setForm(f => ({ ...f, details: { ...f.details, [k]: v } }));
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ pillar: PillarFull }>(pillar.optionId ? `/pillars/${pillar.optionId}` : '/pillars', { body: form });
      onSaved({ ...r.pillar, posts: pillar.posts }, pillar.optionId ? 'Pillar saved' : 'Pillar added');
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const recent = [...posts].sort((a, b) => String(b.date || b.updated_at || '').localeCompare(String(a.date || a.updated_at || ''))).slice(0, 8);
  return <div className="stack pillar-page" style={{ gap: 16 }}>
    <div className="row">
      <button className="btn link back-link" onClick={onBack}>{I.left} All pillars</button>
      <span className="spacer" />
      {canEdit && dirty && pillar.optionId && <button className="btn ghost" onClick={() => setForm(start)}>Undo changes</button>}
      {canEdit && <button className="btn" disabled={busy || !dirty || !form.name.trim()} onClick={save}>{busy ? 'Saving…' : pillar.optionId ? 'Save pillar' : 'Add pillar'}</button>}
      {canEdit && onRemove && <MoreMenu label="More options for this pillar" items={[{ label: 'Remove pillar', onClick: onRemove, danger: true }]} />}
    </div>
    {err && <div className="error">{err}</div>}
    <div className="pp-head">
      <label className="pp-swatch" title={canEdit ? 'Change colour' : undefined} style={{ background: form.colour }}>
        <input type="color" aria-label="Pillar colour" value={form.colour} disabled={!canEdit} onChange={e => setForm({ ...form, colour: e.target.value })} /></label>
      <input className="pp-name" aria-label="Pillar name" value={form.name} placeholder="Name this pillar" disabled={!canEdit} autoFocus={!pillar.optionId}
        onChange={e => setForm({ ...form, name: e.target.value })} />
    </div>
    {usage && <div className="pp-stats">
      <span><b className="num">{usage.posts}</b> posts</span><span><b className="num">{usage.planned}</b> planned</span>
      <span><b className="num">{usage.published}</b> published</span><span><b className="num">{usage.unscheduled}</b> unscheduled</span>
      <span><b className="num">{usage.ideas}</b> ideas</span><span><b className="num">{Math.round(usage.share * 100)}%</b> of posts</span>
    </div>}
    <div className="pp-grid">
      <div className="card stack pp-form" style={{ gap: 16 }}>
        {PILLAR_FIELDS.map(f => <label key={f.key} className="field">{f.label}
          <textarea className="input" rows={f.rows} value={form.details[f.key] || ''} placeholder={canEdit ? f.hint : ''} disabled={!canEdit} onChange={e => setD(f.key, e.target.value)} /></label>)}
      </div>
      <div className="stack" style={{ gap: 16 }}>
        <div className="card"><div className="card-head"><h2>Posts</h2><span className="tiny muted">{posts.length}</span></div>
          {!recent.length ? <p className="small muted" style={{ margin: 0 }}>No posts use this pillar yet.</p>
            : recent.map(r => <button key={r.id} className="list-item click pp-item" onClick={() => open('posts', r.id)}>
              <PpThumb src={postThumb(r)} />
              <span className="pp-item-t">{r.title || 'Untitled post'}</span><span className="tiny muted">{r.date ? `${fmtDate(r.date)} · ${optionLabel(r.status || '')}` : 'Unscheduled'}</span></button>)}
        </div>
        <div className="card"><div className="card-head"><h2>Ideas</h2><span className="tiny muted">{ideas.length}</span></div>
          {!ideas.length ? <p className="small muted" style={{ margin: 0 }}>No ideas filed under this pillar yet.</p>
            : ideas.slice(0, 8).map(r => <button key={r.id} className="list-item click pp-item" onClick={() => open('ideas', r.id)}>
              <PpThumb src={thumbUrl(r.image, 120)} />
              <span className="pp-item-t">{r.title || 'Untitled idea'}</span></button>)}
        </div>
      </div>
    </div>
  </div>;
}

// a little square picture beside a post or idea, where it has one
function PpThumb({ src }: { src?: string | null }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  return src && !bad ? <img className="pp-thumb" src={src} alt="" loading="lazy" onError={() => setBad(true)} /> : null;
}

// add, rename, recolour, reorder and remove content pillars. Renaming moves every post across.
type PillarRow = { optionId: string | null; name: string; colour: string; posts: number };
export function PillarEditor({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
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
    <p className="small muted" style={{ marginTop: 0 }}>Renaming a pillar updates every post that uses it. Colours show in the calendar, ideas and reports.</p>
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
