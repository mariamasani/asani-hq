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
import { Empty, I, Media, PageHead, Seg, Status, Tabs } from '../ui';
import {
  DATE_RANGES, STATE_LABEL, STUDIO_TABS, calView, duplicateOf, feedTiles, filterPosts, periodBounds, pillarColour, postItems,
  postThumb, postWhen, sortPosts, studioTab, swapDates, thumbUrl, toneOf, unscheduledPosts, formatName, postBlurb, type DateRange, type Filters, type SortKey, type StudioTab, type Tile,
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
    {tab === 'overview' && <StudioOverview posts={posts.rows} ig={ig} goto={setTab} openPost={id => open('posts', id)} connectCard={<ConnectCard />} insightsCard={<InsightsNeeded />} />}
    {tab === 'calendar' && (posts.rows ? <Planner rows={posts.rows} setRows={posts.setRows} reload={posts.reload} ig={ig} goIdeas={() => setTab('ideas')} /> : <p className="small muted">Loading…</p>)}
    {tab === 'ideas' && <IdeasLibrary posts={posts.rows || []} onPlanned={() => posts.reload()} />}
    {tab === 'reporting' && <Reporting ig={ig} connectCard={<ConnectCard />} insightsCard={<InsightsNeeded />} />}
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
  const duplicate = async (r: Rec) => { const res = await api('/records/posts', { body: duplicateOf(r) }); toast('Duplicated'); await reload(); open('posts', res.id); };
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
    <FeedPanel rows={rows} ig={ig} open={feedOpen} setOpen={setFeedOpen} onOpen={id => open('posts', id)}
      onSwap={can('marketing', 'edit') ? (a, b) => { const s = swapDates(rows, a, b); if (s) patchDates(s); else toast('Only planned posts with dates can swap places.'); } : undefined} />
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
          <span className="un-actions" onClick={e => e.stopPropagation()}>
            <button className="icon-btn" title="Edit" aria-label={`Edit “${r.title || 'Untitled'}”`} onClick={() => onOpen(r.id)}>{I.edit}</button>
            {onDuplicate && <button className="icon-btn" title="Duplicate" aria-label={`Duplicate “${r.title || 'Untitled'}”`} onClick={() => onDuplicate(r)}>{I.copy}</button>}
            {onDelete && <button className="icon-btn" title="Delete" aria-label={`Delete “${r.title || 'Untitled'}”`} onClick={() => onDelete(r)}>{I.trash}</button>}
          </span>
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

function FeedPanel({ rows, ig, open, setOpen, onOpen, onSwap }: {
  rows: Rec[]; ig: Ig; open: boolean; setOpen: (v: boolean) => void; onOpen: (id: string) => void; onSwap?: (a: string, b: string) => void;
}) {
  const [count, setCount] = useState(9);
  const [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<string | null>(null);
  const tiles = useMemo(() => feedTiles(rows, ig.media), [rows, ig.media]);
  const s = ig.status, a = s?.account;
  if (!open) return <aside className="feed-panel closed card"><button className="fp-open" onClick={() => setOpen(true)} aria-label="Show the Instagram feed preview">{I.insta}<span>Feed preview</span></button></aside>;
  const click = (t: Tile) => t.post ? onOpen(t.post.id) : t.ig?.permalink && window.open(t.ig.permalink, '_blank', 'noopener');
  return <aside className="feed-panel card" aria-label="Instagram feed preview">
    <div className="fp-head">
      <span className="fp-avatar">{a?.picture ? <img src={a.picture} alt="" referrerPolicy="no-referrer" /> : <img src={logoSrc('main')} alt="" />}</span>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="strong ellipsis">{a ? '@' + a.username : 'Instagram'}</div>
        <div className="tiny muted ellipsis">{!s ? 'Loading…' : s.connected ? <><span className="dot good" /> Connected{s.last_sync ? ` · synced ${ago(s.last_sync)}` : ''}</> : <><span className="dot" /> Not connected · showing the plan only</>}</div>
      </div>
      <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Hide the feed preview" title="Hide">{I.right}</button>
    </div>
    {a && <div className="fp-counts"><span><b>{int(a.media_count)}</b> posts</span><span><b>{int(a.followers)}</b> followers</span><span><b>{int(a.follows)}</b> following</span></div>}
    {!tiles.length ? <p className="small muted" style={{ padding: '8px 2px' }}>Posts with a date show here in feed order.</p> :
      <div className="fp-grid">{tiles.slice(0, count).map(t => <button key={t.key} type="button" data-key={t.key} data-state={t.state}
        className={'fp-tile' + (t.movable && onSwap ? ' movable' : '') + (over === t.key ? ' over' : '') + (drag === t.key ? ' dragging' : '')}
        title={`${t.title} · ${STATE_LABEL[t.state]} · ${fmtDate(t.when)}`} onClick={() => click(t)}
        draggable={!!(t.movable && onSwap)} onDragStart={e => { setDrag(t.key); e.dataTransfer.setData('text/tile', t.key); }} onDragEnd={() => { setDrag(null); setOver(null); }}
        onDragOver={e => { if (t.movable && drag && drag !== t.key) { e.preventDefault(); setOver(t.key); } }} onDragLeave={() => setOver(null)}
        onDrop={e => { e.preventDefault(); const k = e.dataTransfer.getData('text/tile') || drag; setOver(null); setDrag(null); if (k && k !== t.key && onSwap) onSwap(k, t.key); }}>
        {t.image ? <Media src={t.image} alt="" fallback={<span className="fp-ph">{t.title}</span>} /> : <span className="fp-ph">{t.title}</span>}
        {(t.format === 'reel' || t.format === 'video' || t.format === 'carousel') && <span className="fp-kind">{t.format === 'carousel' ? I.stack : I.play}</span>}
        <span className={'fp-mark ' + t.state} aria-label={STATE_LABEL[t.state]}>{t.state === 'published' ? I.check : t.state === 'scheduled' ? I.clock : null}</span>
      </button>)}</div>}
    {tiles.length > count && <button className="btn ghost sm fp-more" onClick={() => setCount(c => c + 9)}>Show more · {tiles.length - count}</button>}
    <div className="fp-legend tiny"><span><i className="fp-mark published">{I.check}</i>Published</span><span><i className="fp-mark scheduled">{I.clock}</i>Scheduled</span><span><i className="fp-mark planned" />Planned</span></div>
    <p className="tiny muted" style={{ margin: '6px 0 0' }}>{onSwap ? 'Drag a planned post onto another to swap their dates and see the grid change. ' : ''}<a href="/feed/" target="_blank" rel="noreferrer">Open the full preview {I.ext}</a></p>
  </aside>;
}

// ═════════════════════════════════ Ideas ═════════════════════════════════
function IdeasLibrary({ posts, onPlanned }: { posts: Rec[]; onPlanned: () => void }) {
  const { can, me, refresh } = useSession();
  const { open, create, version } = useActions();
  const ideas = useRecords('ideas');
  const [mode, setMode] = useStored<'cards' | 'list'>('asani.ideas.mode', 'cards');
  const [q, setQ] = useState(''), [pillar, setPillar] = useState(''), [format, setFormat] = useState('');
  const [planning, setPlanning] = useState<Rec | null>(null);
  const [editPillars, setEditPillars] = useState(false);
  useEffect(() => { ideas.reload(); }, [version]);
  const pillars = me.pillars || [];
  const list = (ideas.rows || []).filter(r => (!pillar || String(r.pillar || '').toLowerCase() === pillar.toLowerCase()) && (!format || r.format === format)
    && (!q || [r.title, r.description, r.hook, r.notes].some(x => String(x || '').toLowerCase().includes(q.toLowerCase()))));
  const postFor = (id: string) => posts.find(p => p.idea === id);
  const plan = (r: Rec) => { const p = postFor(r.id); if (p) open('posts', p.id); else setPlanning(r); };
  const canPlan = can('marketing', 'create');
  return <div className="stack" style={{ gap: 14 }}>
    <div className="row ideas-bar">
      <input className="input search-input" placeholder="Search ideas" value={q} onChange={e => setQ(e.target.value)} aria-label="Search ideas" />
      <label className="mini-select"><span>Pillar</span><select value={pillar} onChange={e => setPillar(e.target.value)} aria-label="Pillar filter"><option value="">All</option>{pillars.map(p => <option key={p.name} value={p.name}>{p.name}</option>)}</select></label>
      <label className="mini-select"><span>Format</span><select value={format} onChange={e => setFormat(e.target.value)} aria-label="Suggested format filter"><option value="">All</option>{POST_FORMATS.map(f => <option key={f} value={f}>{optionLabel(f)}</option>)}</select></label>
      <span className="spacer" />
      <div className="seg icon-seg" role="group" aria-label="View"><button className={mode === 'cards' ? 'on' : ''} onClick={() => setMode('cards')}>{I.grid} Cards</button><button className={mode === 'list' ? 'on' : ''} onClick={() => setMode('list')}>{I.list} List</button></div>
      {can('marketing', 'edit') && <button className="btn ghost" onClick={() => setEditPillars(true)}>Content pillars</button>}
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
            {postFor(r.id) ? <button className="btn ghost sm" onClick={() => plan(r)}>Open post</button> : canPlan && <button className="btn sm" onClick={() => plan(r)}>Make a post</button>}
          </div>
        </div>
      </article>)}</div>
      : <div className="card flush"><div className="table-wrap"><table className="t">
        <thead><tr><th style={{ width: 52 }} /><th>Idea</th><th>Hook</th><th>Pillar</th><th>Format</th><th>Status</th><th /></tr></thead>
        <tbody>{list.map(r => <tr key={r.id} className="click" data-id={r.id} onClick={() => open('ideas', r.id)}>
          <td><Thumb src={thumbUrl(r.image)} format={r.format} /></td><td><b>{r.title}</b></td><td className="small soft">{r.hook || '–'}</td>
          <td><PillarDot name={r.pillar} pillars={pillars} /></td><td>{r.format ? optionLabel(r.format) : '–'}</td><td><Status v={postFor(r.id) ? 'planned' : r.status} /></td>
          <td className="r" onClick={e => e.stopPropagation()}>{postFor(r.id) ? <button className="btn ghost sm" onClick={() => plan(r)}>Open post</button> : canPlan && <button className="btn sm" onClick={() => plan(r)}>Make a post</button>}</td>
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
