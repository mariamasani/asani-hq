// Content Studio's shared logic: the calendar, the list and the Instagram feed preview all read the same
// posts through these, so a change in one shows in the others.
import { COLLECTION_MAP, duplicateData, optionLabel } from '../shared/collections';
import { mediaKind } from './ui';
import type { CalItem, View } from './calendar';
import type { Rec } from './records';

export type Pillar = { name: string; colour: string };
export type DateRange = 'thisweek' | 'twoweeks' | 'month' | 'all';
export const DATE_RANGES: { key: DateRange; label: string }[] = [
  { key: 'thisweek', label: 'Week' }, { key: 'twoweeks', label: '2 weeks' }, { key: 'month', label: 'Month' }, { key: 'all', label: 'All dates' },
];
export const calView = (r: DateRange): View => (r === 'all' ? 'month' : r);

// when a post sits on the calendar: the day it went live once it's published, otherwise its planned date
export const postWhen = (r: Rec): string | null => (r.status === 'published' && r.published_at ? r.published_at : r.date) || null;

export const pillarColour = (pillars: Pillar[], name?: string | null) =>
  pillars.find(p => !!name && p.name.toLowerCase() === String(name).trim().toLowerCase())?.colour;

// soft status colours, shared by the calendar dots, list labels and the feed's markers
export type FeedState = 'published' | 'scheduled' | 'planned';
export const feedState = (status?: string | null): FeedState => (status === 'published' ? 'published' : status === 'scheduled' ? 'scheduled' : 'planned');
export const STATE_LABEL: Record<FeedState, string> = { published: 'Published', scheduled: 'Scheduled', planned: 'Planned' };
export const toneOf = (status?: string | null) =>
  status === 'published' ? 'good' : status === 'scheduled' || status === 'in progress' ? 'blue' : status === 'awaiting approval' ? 'gold' : status === 'idea' || status === 'unscheduled' || !status ? '' : 'pink';

const driveIdOf = (u: string) => (/google\.com/.test(u) && (u.match(/\/d\/([\w-]{20,})/) || u.match(/[?&]id=([\w-]{20,})/))?.[1]) || null;
// a small picture for a post's media: Drive goes through our thumbnail route, images are used as they are
export function thumbUrl(src?: string | null, w = 240): string | null {
  if (!src) return null;
  const id = driveIdOf(src);
  if (id) return `/t/${id}?w=${w}`;
  return mediaKind(src) === 'image' ? src : null;
}
// the post's own picture, else the real one from Instagram once it's matched
export const postThumb = (r: Rec, ig?: { image?: string | null } | null) => thumbUrl(r.image) || thumbUrl(r.asset) || ig?.image || null;

export function postItems(rows: Rec[], pillars: Pillar[], igByPost: Map<string, any> = new Map()): CalItem[] {
  return rows.filter(postWhen).map(r => ({
    id: r.id, collection: 'posts', source: 'hq', title: r.title, start: postWhen(r)!, category: 'content', status: r.status,
    done: false, colour: pillarColour(pillars, r.pillar), card: true, thumb: postThumb(r, igByPost.get(r.id)),
    sub: r.format ? optionLabel(r.format) : undefined, tone: toneOf(r.status), locked: r.status === 'published',
  }));
}

export interface Filters { status: string; format: string; range: DateRange }
export function inRange(r: Rec, range: DateRange, from: Date, to: Date) {
  if (range === 'all') return true;
  const w = postWhen(r); if (!w) return false;
  const t = new Date(w.length <= 10 ? w + 'T12:00:00' : w).getTime();
  return t >= from.getTime() && t < to.getTime();
}
export const filterPosts = (rows: Rec[], f: Filters, from: Date, to: Date, withDates = false) =>
  rows.filter(r => (!f.status || r.status === f.status) && (!f.format || r.format === f.format) && (!withDates || inRange(r, f.range, from, to)));

export type SortKey = 'title' | 'format' | 'pillar' | 'date' | 'status';
export function sortPosts(rows: Rec[], key: SortKey, dir: 1 | -1) {
  const statusOrder = COLLECTION_MAP.posts.fields.find(f => f.key === 'status')!.options!;
  const val = (r: Rec) => key === 'date' ? (postWhen(r) || '\uffff') : key === 'status' ? statusOrder.indexOf(r.status) : String(r[key] || '').toLowerCase();
  return [...rows].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || String(a.title).localeCompare(String(b.title)); });
}

// a copy to start from: the same content as a new post, waiting in Unscheduled Posts (same rule as the server's)
export const duplicateOf = (r: Rec) => duplicateData('posts', r);

// The feed preview: newest at the top left, as on Instagram. Planned and scheduled posts sit above
// what's already live. Instagram posts that aren't in the planner are added, read-only, so the grid
// matches the real account.
export interface Tile { key: string; post: Rec | null; ig: any | null; when: string; state: FeedState; image: string | null; title: string; format: string | null; pinned: boolean; movable: boolean }
export function feedTiles(rows: Rec[], media: any[] = []): Tile[] {
  const igByPost = new Map(media.filter(m => m.post_id).map(m => [m.post_id, m]));
  const onInstagram = (r: Rec) => !r.platform?.length || r.platform.includes('instagram');
  const tiles: Tile[] = rows.filter(r => postWhen(r) && onInstagram(r) && r.format !== 'story').map(r => ({
    key: r.id, post: r, ig: igByPost.get(r.id) || null, when: postWhen(r)!, state: feedState(r.status), image: postThumb(r, igByPost.get(r.id)),
    title: r.title || 'Untitled', format: r.format || null, pinned: !!r.pinned, movable: r.status !== 'published',
  }));
  const linked = new Set(rows.map(r => r.id));
  for (const m of media) {
    if ((m.post_id && linked.has(m.post_id)) || m.product_type === 'STORY' || !m.timestamp) continue;
    tiles.push({ key: 'ig:' + m.id, post: null, ig: m, when: m.timestamp, state: 'published', image: m.image || null, title: (m.caption || '').split('\n')[0].slice(0, 60) || 'Instagram post',
      format: m.product_type === 'REELS' ? 'reel' : m.media_type === 'CAROUSEL_ALBUM' ? 'carousel' : 'static', pinned: false, movable: false });
  }
  return tiles.sort((a, b) => Number(b.pinned) - Number(a.pinned) || (a.when < b.when ? 1 : a.when > b.when ? -1 : 0));
}

// rearranging the plan: two posts trade places by trading dates
export function swapDates(rows: Rec[], a: string, b: string): { id: string; date: string }[] | null {
  const x = rows.find(r => r.id === a), y = rows.find(r => r.id === b);
  if (!x || !y || a === b || x.status === 'published' || y.status === 'published' || !x.date || !y.date) return null;
  return [{ id: x.id, date: y.date }, { id: y.id, date: x.date }];
}

// change against the previous period, or null when there's nothing honest to compare
export function change(now?: number | null, before?: number | null) {
  if (now == null || before == null || before === 0) return null;
  return (now - before) / Math.abs(before);
}

export type StudioTab = 'overview' | 'calendar' | 'ideas' | 'pillars' | 'reporting';
export const STUDIO_TABS: { key: StudioTab; label: string }[] = [
  { key: 'overview', label: 'Overview' }, { key: 'calendar', label: 'Calendar' }, { key: 'ideas', label: 'Ideas' }, { key: 'pillars', label: 'Pillars' }, { key: 'reporting', label: 'Reporting' },
];
export const studioTab = (raw: string | null): StudioTab => (STUDIO_TABS.some(t => t.key === raw) ? raw as StudioTab : 'overview');

// report periods: the last N whole days, or calendar months
export function periodBounds(key: string, today = new Date()): { from: string; to: string } {
  const d = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const y = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (key === 'this_month') return { from: d(new Date(today.getFullYear(), today.getMonth(), 1)), to: d(today.getDate() === 1 ? today : y) };
  if (key === 'last_month') return { from: d(new Date(today.getFullYear(), today.getMonth() - 1, 1)), to: d(new Date(today.getFullYear(), today.getMonth(), 0)) };
  const n = key === '7' ? 7 : key === '90' ? 90 : 30;
  return { from: d(new Date(y.getFullYear(), y.getMonth(), y.getDate() - n + 1)), to: d(y) };
}

// Unscheduled Posts: real posts with no date yet (not ideas, not published), newest first
export function unscheduledPosts(rows: Rec[], pillar = '') {
  return rows.filter(r => !r.date && r.status !== 'published' && (!pillar || String(r.pillar || '').toLowerCase() === pillar.toLowerCase()))
    .sort((a, b) => String(b._created_at || '').localeCompare(String(a._created_at || '')) || String(a.title || '').localeCompare(String(b.title || '')));
}
// how formats read on cards
const FORMAT_NAMES: Record<string, string> = { reel: 'Reel', carousel: 'Carousel', static: 'Static Post', story: 'Stories', video: 'Video', pin: 'Pin', live: 'Live' };
export const formatName = (f?: string | null) => (f ? FORMAT_NAMES[f] || f : null);
// a short line to describe a post on a card
export const postBlurb = (r: Rec) => String(r.brief || r.caption || '').split('\n').map(s => s.trim()).find(Boolean)?.slice(0, 110) || '';

// how each content pillar is used across the plan: posts by state, and ideas waiting
export function pillarUsage(pillars: { name: string }[], posts: Rec[], ideas: Rec[]) {
  const same = (a?: string | null, b?: string) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const total = posts.filter(p => p.pillar).length;
  return pillars.map(p => {
    const mine = posts.filter(x => same(x.pillar, p.name));
    return {
      name: p.name, posts: mine.length, share: total ? mine.length / total : 0,
      published: mine.filter(x => x.status === 'published').length,
      planned: mine.filter(x => x.status !== 'published' && x.date).length,
      unscheduled: mine.filter(x => x.status !== 'published' && !x.date).length,
      ideas: ideas.filter(x => same(x.pillar, p.name)).length,
    };
  });
}
