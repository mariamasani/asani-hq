// Content Studio (Brand & Marketing): Overview, Calendar (planner + Instagram feed preview), Ideas, Reporting.
// Every view reads the same posts, so a change anywhere shows everywhere. Instagram is read-only here:
// Aṣani HQ plans and measures content, it never publishes or schedules anything to Instagram.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { COLLECTION_MAP, POST_FORMATS, optionLabel } from '../../shared/collections';
import { api, ago, fmtDate, int, logoSrc, pct, useApi, useSession } from '../lib';
import { useActions } from '../actions';
import { CalNav, Calendar, movedValue, rangeFor, type CalItem } from '../calendar';
import { useRecords, type Rec } from '../records';
import { Empty, I, LineChart, Media, PageHead, Seg, Status, Tabs } from '../ui';
import {
  DATE_RANGES, STATE_LABEL, STUDIO_TABS, calView, change, duplicateOf, feedTiles, filterPosts, periodBounds, pillarColour, postItems,
  postThumb, postWhen, sortPosts, studioTab, swapDates, thumbUrl, toneOf, type DateRange, type Filters, type SortKey, type StudioTab, type Tile,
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
    {tab === 'overview' && <StudioOverview posts={posts.rows} ig={ig} goto={setTab} />}
    {tab === 'calendar' && (posts.rows ? <Planner rows={posts.rows} setRows={posts.setRows} reload={posts.reload} ig={ig} /> : <p className="small muted">Loading…</p>)}
    {tab === 'ideas' && <IdeasLibrary posts={posts.rows || []} onPlanned={() => posts.reload()} />}
    {tab === 'reporting' && <Reporting ig={ig} />}
  </div>;
}

function IgChip({ ig }: { ig: Ig }) {
  const s = ig.status;
  if (!s) return null;
  if (!s.connected) return <span className="conn-chip off">{I.insta}<span>Instagram not connected</span></span>;
  return <span className={'conn-chip' + (s.last_error ? ' warn' : '')} title={s.last_error || ''}>{I.insta}<span>@{s.account?.username}</span>
    <span className="muted">{s.syncing ? 'Syncing…' : s.last_sync ? `Synced ${ago(s.last_sync)}` : 'Not synced yet'}</span></span>;
}

// an "unavailable" value that says why, instead of a made-up number
const NA = ({ why }: { why: string }) => <span className="na" title={why}>Not available</span>;

// ═════════════════════════════════ Overview ═════════════════════════════════
function StudioOverview({ posts, ig, goto }: { posts: Rec[] | null; ig: Ig; goto: (t: StudioTab) => void }) {
  const o = useApi<any>('/instagram/overview', [ig.status?.last_sync]);
  const { open } = useActions();
  const { me } = useSession();
  const d = o.data;
  const connected = !!d?.connected;
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const publishedThisMonth = (posts || []).filter(r => r.status === 'published' && r.published_at && new Date(r.published_at) >= monthStart).length;
  const upcoming = (posts || []).filter(r => r.status !== 'published' && r.date && new Date(r.date) >= new Date(new Date().setHours(0, 0, 0, 0)))
    .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 6);
  const metric = (k: string) => !connected ? null : d.unsupported.includes(k) ? 'na' : d.totals[k];
  const history = (d?.history || []).filter((h: any) => h.followers != null);
  const newF = (d?.history || []).filter((h: any) => h.new_followers != null);
  const why = d?.insights === false ? 'Needs Meta’s insights permission (instagram_manage_insights).' : 'Instagram doesn’t provide this number for this account.';
  const dash = !connected ? <span className="muted">–</span> : null;
  const stat = (k: string, f = int) => dash || (metric(k) === 'na' ? <NA why={why} /> : metric(k) == null ? <span className="muted" title="Not synced yet">–</span> : f(metric(k) as number));
  return <div className="stack" style={{ gap: 18 }}>
    {d && !connected && <ConnectCard />}
    {d && connected && d.insights === false && <InsightsNeeded />}
    <div className="metric-row">
      <Metric label="Followers" value={connected ? int(d.followers) : dash}
        sub={connected && d.followers_change != null ? <Delta n={d.followers_change} suffix={` since ${fmtDate(d.followers_since)}`} /> : connected && d.new_followers != null ? `${int(d.new_followers)} new in 30 days` : null} />
      <Metric label="Accounts reached" hint="Last 30 days, added up day by day" value={stat('reach')} sub={connected && <Change now={d.totals.reach} before={d.previous?.reach} />} />
      <Metric label="Accounts engaged" hint="Last 30 days, added up day by day" value={stat('accounts_engaged')} sub={connected && <Change now={d.totals.accounts_engaged} before={d.previous?.accounts_engaged} />} />
      <Metric label="Engagement rate" hint="Interactions ÷ accounts reached, averaged over posts from the last 30 days"
        value={dash || (d.engagement_rate == null ? <span className="muted" title="No posts with reach in the last 30 days">–</span> : pct(d.engagement_rate))}
        sub={connected && d.posts_rated ? `${d.posts_rated} post${d.posts_rated === 1 ? '' : 's'}` : null} />
    </div>
    <div className="ov-split">
      <div className="card">
        <div className="card-head"><h2>Follower growth</h2><span className="tiny muted">{history.length >= 2 ? `Since ${fmtDate(history[0].day)}` : ''}</span></div>
        {!connected ? <p className="small muted">Appears once Instagram is connected.</p>
          : history.length >= 2 ? <LineChart label="Followers by day" zero={false} labels={history.map((h: any) => shortDay(h.day))} series={history.map((h: any) => h.followers)} fmt={n => int(Math.round(n))} height={200} />
          : newF.length >= 2 ? <><p className="tiny muted" style={{ marginTop: 0 }}>New followers each day, from Instagram. The follower total is recorded daily from {fmtDate(d.account?.connected_at || d.followers_since)}, so its line fills in from there.</p>
            <LineChart label="New followers by day" labels={newF.map((h: any) => shortDay(h.day))} series={newF.map((h: any) => h.new_followers)} fmt={n => int(Math.round(n))} height={180} /></>
          : <p className="small muted">Instagram doesn’t share past follower totals, so the line starts on the day it was connected and grows with each daily sync.</p>}
      </div>
      <div className="card stat-list">
        <div className="stat"><span>Profile visits <span className="tiny muted">30 days</span></span><b>{stat('profile_views')}</b></div>
        <div className="stat"><span>Website clicks <span className="tiny muted">30 days</span></span><b>{stat('website_clicks')}</b></div>
        <div className="stat"><span>Posts published this month</span><b>{publishedThisMonth}</b></div>
        <p className="tiny muted" style={{ margin: '4px 0 0' }}>Published posts are the ones marked Published in the planner{connected && d.posts_this_month != null ? `; Instagram shows ${d.posts_this_month} this month` : ''}.</p>
      </div>
    </div>
    <div className="card">
      <div className="card-head"><h2>Upcoming content</h2><button className="btn ghost sm" onClick={() => goto('calendar')}>Open calendar {I.right}</button></div>
      {!posts ? <p className="small muted">Loading…</p> : !upcoming.length ? <Empty title="Nothing planned yet">Plan posts in the calendar, or turn an idea into a post.</Empty>
        : <div className="upcoming">{upcoming.map(r => <button key={r.id} className="up-item" onClick={() => open('posts', r.id)}>
          <Thumb src={postThumb(r)} format={r.format} />
          <span className="up-text"><b>{r.title || 'Untitled'}</b><span className="tiny muted">{fmtDate(r.date, true)}{r.format ? ' · ' + optionLabel(r.format) : ''}</span></span>
          <PillarDot name={r.pillar} pillars={me.pillars || []} /><Status v={r.status} />
        </button>)}</div>}
    </div>
  </div>;
}
const shortDay = (k: string) => new Date(k + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

function Metric({ label, value, sub, hint }: { label: string; value: ReactNode; sub?: ReactNode; hint?: string }) {
  return <div className="card metric"><div className="label" title={hint}>{label}</div><div className="value">{value}</div>{sub ? <div className="sub">{sub}</div> : <div className="sub">&nbsp;</div>}</div>;
}
function Delta({ n, suffix = '' }: { n: number; suffix?: string }) {
  return <span className={n >= 0 ? 'up' : 'down'}>{n >= 0 ? '+' : '−'}{int(Math.abs(n))}<span className="muted">{suffix}</span></span>;
}
function Change({ now, before, label = 'vs previous 30 days' }: { now?: number | null; before?: number | null; label?: string }) {
  const c = change(now, before);
  if (c == null) return null;
  return <span className={c >= 0 ? 'up' : 'down'}>{c >= 0 ? '↑' : '↓'} {Math.abs(c * 100).toFixed(0)}% <span className="muted">{label}</span></span>;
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
function Planner({ rows, setRows, reload, ig }: { rows: Rec[]; setRows: (f: (r: Rec[] | null) => Rec[] | null) => void; reload: () => Promise<void>; ig: Ig }) {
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
  const unscheduled = rows.filter(r => !r.date && r.status !== 'published');

  // change dates here first, then save; put them back if the save fails
  const patchDates = async (changes: { id: string; date: string | null }[]) => {
    const before = new Map(rows.map(r => [r.id, r.date]));
    setRows(rs => (rs || []).map(r => { const c = changes.find(x => x.id === r.id); return c ? { ...r, date: c.date } : r; }));
    try { for (const c of changes) await api(`/records/posts/${c.id}`, { method: 'PATCH', body: { date: c.date } }); }
    catch (e: any) { toast(e.message); setRows(rs => (rs || []).map(r => before.has(r.id) && changes.some(c => c.id === r.id) ? { ...r, date: before.get(r.id) ?? null } : r)); }
  };
  const move = async (i: CalItem, day: string, hour?: number) => {
    const r = rows.find(x => x.id === i.id);
    if (r?.status === 'published') { toast('Published posts stay on the day they went out. Change “Published on” in the post to correct it.'); return; }
    await patchDates([{ id: i.id, date: movedValue({ ...i, start: r?.date || i.start }, day, hour) as string }]);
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
        <Unscheduled rows={unscheduled} pillars={pillars} onOpen={id => open('posts', id)} onDrop={i => i.start && patchDates([{ id: i.id, date: null }])} />
      </> : <PostList rows={listRows} pillars={pillars} igByPost={igByPost} sort={sort} setSort={setSort}
        onOpen={id => open('posts', id)} onDuplicate={can('marketing', 'create') ? duplicate : undefined}
        onDelete={can('marketing', 'delete') ? remove : undefined} onPublished={can('marketing', 'edit') ? markPublished : undefined} />}
    </section>
    <FeedPanel rows={rows} ig={ig} open={feedOpen} setOpen={setFeedOpen} onOpen={id => open('posts', id)}
      onSwap={can('marketing', 'edit') ? (a, b) => { const s = swapDates(rows, a, b); if (s) patchDates(s); else toast('Only planned posts with dates can swap places.'); } : undefined} />
  </div>;
}

function Unscheduled({ rows, pillars, onOpen, onDrop }: { rows: Rec[]; pillars: { name: string; colour: string }[]; onOpen: (id: string) => void; onDrop: (i: CalItem) => void }) {
  const [over, setOver] = useState(false);
  return <div className={'unscheduled' + (over ? ' drop' : '')} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
    onDrop={e => { e.preventDefault(); setOver(false); const raw = e.dataTransfer.getData('text/cal'); if (raw) onDrop(JSON.parse(raw)); }}>
    <div className="tiny muted un-head">Unscheduled · {rows.length}<span> · drag onto a day to schedule, or drag a post here to take its date off</span></div>
    <div className="un-list">{rows.slice(0, 24).map(r => <span key={r.id} className="idea-card" draggable data-id={r.id}
      onDragStart={e => e.dataTransfer.setData('text/cal', JSON.stringify({ id: r.id, collection: 'posts', source: 'hq', title: r.title, start: '', category: 'content' }))}
      onClick={() => onOpen(r.id)}><span className="swatch" style={{ background: pillarColour(pillars, r.pillar) || 'var(--line)' }} />{r.title || 'Untitled'}</span>)}
      {rows.length > 24 && <span className="tiny muted">and {rows.length - 24} more in List view</span>}
      {!rows.length && <span className="tiny muted">Nothing waiting for a date.</span>}</div>
  </div>;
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
            {postFor(r.id) ? <button className="btn ghost sm" onClick={() => plan(r)}>Open post</button> : canPlan && <button className="btn sm" onClick={() => plan(r)}>Plan it</button>}
          </div>
        </div>
      </article>)}</div>
      : <div className="card flush"><div className="table-wrap"><table className="t">
        <thead><tr><th style={{ width: 52 }} /><th>Idea</th><th>Hook</th><th>Pillar</th><th>Format</th><th>Status</th><th /></tr></thead>
        <tbody>{list.map(r => <tr key={r.id} className="click" data-id={r.id} onClick={() => open('ideas', r.id)}>
          <td><Thumb src={thumbUrl(r.image)} format={r.format} /></td><td><b>{r.title}</b></td><td className="small soft">{r.hook || '–'}</td>
          <td><PillarDot name={r.pillar} pillars={pillars} /></td><td>{r.format ? optionLabel(r.format) : '–'}</td><td><Status v={postFor(r.id) ? 'planned' : r.status} /></td>
          <td className="r" onClick={e => e.stopPropagation()}>{postFor(r.id) ? <button className="btn ghost sm" onClick={() => plan(r)}>Open post</button> : canPlan && <button className="btn sm" onClick={() => plan(r)}>Plan it</button>}</td>
        </tr>)}</tbody></table></div></div>}
    {planning && <PlanIdea idea={planning} onClose={() => setPlanning(null)} onDone={id => { setPlanning(null); ideas.reload(); onPlanned(); open('posts', id); }} />}
    {editPillars && <PillarEditor onClose={() => setEditPillars(false)} onSaved={() => { refresh(); onPlanned(); }} />}
  </div>;
}

// an idea becomes a planned post: everything on it is carried across
function PlanIdea({ idea, onClose, onDone }: { idea: Rec; onClose: () => void; onDone: (postId: string) => void }) {
  const { toast } = useSession();
  const [day, setDay] = useState(''), [time, setTime] = useState('18:00'), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setErr(null);
    try { const r = await api(`/records/ideas/${idea.id}/convert`, { body: { date: day ? new Date(`${day}T${time || '18:00'}:00`).toISOString() : null } }); toast(day ? 'Planned in the calendar' : 'Added to the planner, unscheduled'); onDone(r.id); }
    catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return <div className="modal-scrim" onClick={onClose}><div className="modal" style={{ padding: 22, maxWidth: 440 }} onClick={e => e.stopPropagation()} role="dialog" aria-label="Plan this idea">
    <h2 style={{ marginBottom: 4 }}>Plan “{idea.title}”</h2>
    <p className="small muted" style={{ marginTop: 0 }}>The title, pillar, format, reference image, hook (as the caption) and description, notes and reference link (as the brief) go into a new post. The idea stays in the library.</p>
    {err && <div className="error" style={{ marginBottom: 10 }}>{err}</div>}
    <div className="form-grid">
      <label className="field">Day <span className="tiny muted">(optional)</span><input className="input" type="date" value={day} onChange={e => setDay(e.target.value)} /></label>
      <label className="field">Time<input className="input" type="time" value={time} disabled={!day} onChange={e => setTime(e.target.value)} /></label>
    </div>
    <div className="row" style={{ marginTop: 16 }}><button className="btn" disabled={busy} onClick={go}>{busy ? 'Planning…' : day ? 'Add to the calendar' : 'Add without a date'}</button><button className="btn ghost" onClick={onClose}>Cancel</button></div>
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

// ═════════════════════════════════ Reporting ═════════════════════════════════
const PERIODS = [{ key: '7', label: '7 days' }, { key: '30', label: '30 days' }, { key: '90', label: '90 days' }, { key: 'this_month', label: 'This month' }, { key: 'last_month', label: 'Last month' }, { key: 'custom', label: 'Custom' }] as const;

function Reporting({ ig }: { ig: Ig }) {
  const { toast } = useSession();
  const [period, setPeriod] = useStored<string>('asani.report.period', '30');
  const [custom, setCustom] = useState(() => periodBounds('30'));
  const b = period === 'custom' ? custom : periodBounds(period);
  const connected = !!ig.status?.connected;
  const r = useApi<any>(connected ? `/instagram/report?from=${b.from}&to=${b.to}` : null, [b.from, b.to, ig.status?.last_sync]);
  const d = r.data;
  const [busy, setBusy] = useState(false);
  const pdf = async () => {
    setBusy(true);
    try { const { reportPdf } = await import('../report-pdf'); await reportPdf(d); }
    catch (e: any) { toast('Couldn’t make the PDF: ' + e.message); } finally { setBusy(false); }
  };
  if (ig.loading) return <p className="small muted">Loading…</p>;
  if (!connected) return <ConnectCard />;
  const na = (k: string) => d?.unsupported?.includes(k);
  const why = d?.insights === false ? 'Needs Meta’s insights permission (instagram_manage_insights).' : 'Instagram doesn’t provide this number for this account.';
  const cell = (k: string, f: (n: number) => string = int) => na(k) ? <NA why={why} /> : d.totals[k] == null ? <span className="muted">–</span> : f(d.totals[k]);
  const prevLabel = d ? `vs ${fmtDate(d.previous_from)} – ${fmtDate(d.previous_to)}` : '';
  return <div className="stack" style={{ gap: 16 }}>
    <div className="row report-bar">
      <Seg value={period} onChange={setPeriod} items={PERIODS} />
      {period === 'custom' && <div className="row nowrap" style={{ gap: 6 }}>
        <input className="input" type="date" aria-label="From" value={custom.from} max={custom.to} onChange={e => setCustom({ ...custom, from: e.target.value })} />
        <span className="muted">to</span>
        <input className="input" type="date" aria-label="To" value={custom.to} min={custom.from} onChange={e => setCustom({ ...custom, to: e.target.value })} /></div>}
      <span className="spacer" />
      <button className="btn" disabled={!d || busy} onClick={pdf}>{I.download} {busy ? 'Making PDF…' : 'Generate report'}</button>
    </div>
    {ig.status?.insights === false && <InsightsNeeded />}
    {r.error ? <div className="error">{r.error}</div> : !d ? <p className="small muted">Loading Instagram data…</p> : <>
      <p className="tiny muted" style={{ margin: '-4px 0 0' }}>{fmtDate(d.from)} – {fmtDate(d.to)}, compared with the {d.days} days before ({fmtDate(d.previous_from)} – {fmtDate(d.previous_to)}).
        {d.days_covered < d.days && ` Instagram history covers ${d.days_covered} of these ${d.days} days: it starts when Instagram was connected (with up to 30 days filled in) and grows with each sync.`}</p>
      <div className="card report-stats">
        <RStat label="Follower growth" value={d.followers.change == null ? <span className="muted" title="Needs two days of follower totals in this period">–</span> : <Delta n={d.followers.change} />}
          sub={d.followers.end != null ? `${int(d.followers.end)} followers` : ''} />
        <RStat label="Accounts reached" hint="Added up day by day" value={cell('reach')} now={d.totals.reach} before={d.previous.reach} prev={prevLabel} />
        <RStat label="Views" value={cell('views')} now={d.totals.views} before={d.previous.views} prev={prevLabel} />
        <RStat label="Engagement rate" hint="Interactions ÷ accounts reached, averaged over the period’s posts" value={d.engagement_rate == null ? <span className="muted">–</span> : pct(d.engagement_rate)}
          now={d.engagement_rate} before={d.previous_engagement_rate} prev={prevLabel} />
        <RStat label="Likes" value={cell('likes')} now={d.totals.likes} before={d.previous.likes} prev={prevLabel} />
        <RStat label="Comments" value={cell('comments')} now={d.totals.comments} before={d.previous.comments} prev={prevLabel} />
        <RStat label="Shares" value={cell('shares')} now={d.totals.shares} before={d.previous.shares} prev={prevLabel} />
        <RStat label="Saves" value={cell('saves')} now={d.totals.saves} before={d.previous.saves} prev={prevLabel} />
      </div>
      <div className="grid g2 top">
        <div className="card"><div className="card-head"><h2>Followers</h2></div>
          {(d.daily || []).filter((x: any) => x.followers != null).length >= 2
            ? <LineChart label="Followers by day" zero={false} labels={d.daily.filter((x: any) => x.followers != null).map((x: any) => shortDay(x.day))} series={d.daily.filter((x: any) => x.followers != null).map((x: any) => x.followers)} fmt={n => int(Math.round(n))} height={190} />
            : <p className="small muted">Follower totals are recorded once a day from when Instagram was connected; the line appears after two days.</p>}</div>
        <div className="card"><div className="card-head"><h2>Daily reach</h2></div>
          {na('reach') ? <p className="small muted">{why}</p> : (d.daily || []).filter((x: any) => x.reach != null).length >= 2
            ? <LineChart label="Accounts reached by day" labels={d.daily.filter((x: any) => x.reach != null).map((x: any) => shortDay(x.day))} series={d.daily.filter((x: any) => x.reach != null).map((x: any) => x.reach)} fmt={n => int(Math.round(n))} height={190} />
            : <p className="small muted">Not enough days synced in this period yet.</p>}</div>
      </div>
      <div className="grid g2 top">
        <BestList title="Best-performing posts" rows={d.best_posts} empty="No feed posts in this period." />
        <BestList title="Best-performing Reels" rows={d.best_reels} empty="No Reels in this period." />
      </div>
      <div className="grid g2 top">
        <PerfTable title="By content format" rows={d.formats} label={(n: string) => optionLabel(n)} />
        <PerfTable title="By content pillar" rows={d.pillars} label={(n: string) => n} empty="Pillars show once Instagram posts are matched to planner posts (by their Instagram link, or one post on the same day)." />
      </div>
      <Audience a={d.audience} />
    </>}
  </div>;
}

function RStat({ label, value, now, before, sub, hint, prev }: { label: string; value: ReactNode; now?: number | null; before?: number | null; sub?: ReactNode; hint?: string; prev?: string }) {
  const c = change(now, before);
  return <div className="rstat"><div className="label" title={hint}>{label}</div><div className="value">{value}</div>
    <div className="sub">{c != null ? <span className={c >= 0 ? 'up' : 'down'} title={prev}>{c >= 0 ? '↑' : '↓'} {Math.abs(c * 100).toFixed(0)}%<span className="muted"> vs before</span></span> : sub || <span className="muted">&nbsp;</span>}</div></div>;
}

function BestList({ title, rows, empty }: { title: string; rows: any[]; empty: string }) {
  return <div className="card"><div className="card-head"><h2>{title}</h2></div>
    {!rows.length ? <p className="small muted">{empty}</p> : <div className="best">{rows.map((p: any, n: number) => <a key={p.id} className="best-item" href={p.permalink || undefined} target="_blank" rel="noreferrer">
      <span className="best-n">{n + 1}</span><Thumb src={p.image} format={p.format} />
      <span className="best-text"><b className="ellipsis">{p.title || (p.caption || '').split('\n')[0] || 'Instagram post'}</b><span className="tiny muted">{fmtDate(p.timestamp)} · {optionLabel(p.format)}</span></span>
      <span className="best-num"><b>{int(p.interactions)}</b><span className="tiny muted">interactions</span></span>
      <span className="best-num"><b>{p.insights.reach != null ? int(p.insights.reach) : '–'}</b><span className="tiny muted">reached</span></span>
    </a>)}</div>}</div>;
}

function PerfTable({ title, rows, label, empty = 'No posts in this period.' }: { title: string; rows: any[]; label: (n: string) => string; empty?: string }) {
  return <div className="card flush"><div className="card-head" style={{ padding: '16px 18px 0' }}><h2>{title}</h2></div>
    {!rows.length ? <p className="small muted" style={{ padding: '0 18px 16px' }}>{empty}</p> : <div className="table-wrap"><table className="t">
      <thead><tr><th>{title.replace('By content ', '').replace(/^\w/, c => c.toUpperCase())}</th><th className="r">Posts</th><th className="r">Avg. interactions</th><th className="r">Reached</th><th className="r">Engagement</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.name}><td><b>{label(r.name)}</b></td><td className="r num">{r.posts}</td><td className="r num">{r.avg_interactions == null ? '–' : int(Math.round(r.avg_interactions))}</td>
        <td className="r num">{r.reach == null ? '–' : int(r.reach)}</td><td className="r num">{pct(r.rate)}</td></tr>)}</tbody></table></div>}</div>;
}

function Audience({ a }: { a: any }) {
  if (!a?.available) return <div className="card"><div className="card-head"><h2>Audience</h2></div>
    <p className="small muted">Not available: Instagram shares follower demographics for accounts with at least 100 followers, and they appear here after a sync.</p></div>;
  const bars = (rows: any[] | null, n = 6, fmt = (s: string) => s) => {
    if (!rows?.length) return <p className="small muted">Not available.</p>;
    const total = rows.reduce((s, r) => s + r.value, 0) || 1;
    return <div className="stack" style={{ gap: 9 }}>{rows.slice(0, n).map(r => <div key={r.label}>
      <div className="row nowrap" style={{ justifyContent: 'space-between' }}><span className="small">{fmt(r.label)}</span><span className="small num">{pct(r.value / total, 0)}</span></div>
      <div className="bar-track"><div className="bar-fill" style={{ width: `${(r.value / total) * 100}%` }} /></div></div>)}</div>;
  };
  const gender = (s: string) => ({ F: 'Women', M: 'Men', U: 'Not specified' } as any)[s] || s;
  const country = (s: string) => { try { return new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(s) || s; } catch { return s; } };
  return <div className="card"><div className="card-head"><h2>Audience</h2><span className="tiny muted">Followers, from Instagram · updated {ago(a.at)}</span></div>
    <div className="grid g3 top audience">
      <div><div className="eyebrow">Age</div>{bars(a.age, 7)}</div>
      <div><div className="eyebrow">Gender</div>{bars(a.gender, 3, gender)}</div>
      <div><div className="eyebrow">Top countries</div>{bars(a.country, 6, country)}</div>
    </div></div>;
}
