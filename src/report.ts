// What the Reporting page shows and in what order. Pure functions, so the rules can be tested:
// only real figures, a change only against a comparable earlier period, null kept apart from 0.
import { change } from './studio';

export type MetricKey = 'shares' | 'saves' | 'comments' | 'likes';
// shares, saves, comments, likes: the four that matter most, in this order. Colours (blue, pink, violet, green, in that
// order) checked for colour-blind separation; pink and green are never next to each other.
export const METRICS: { key: MetricKey; label: string; colour: string; tint: string; verb: string }[] = [
  { key: 'shares', label: 'Shares', colour: '#1E8AB0', tint: '#E9F7FC', verb: 'shared' },
  { key: 'saves', label: 'Saves', colour: '#C2507A', tint: '#F9E6EA', verb: 'saved' },
  { key: 'comments', label: 'Comments', colour: '#7A5CC8', tint: '#F1ECFA', verb: 'commented on' },
  { key: 'likes', label: 'Likes', colour: '#4E9A5B', tint: '#EEF5EF', verb: 'liked' },
];
export const metricOf = (k: MetricKey) => METRICS.find(m => m.key === k)!;

// growth and visibility charts each get their own tone
export const GROWTH = {
  followers: { colour: '#23263A', fill: '#F3C6D0', tint: '#FDF3F5' },
  reach: { colour: '#1E8AB0', fill: '#97C2CC', tint: '#F2FAFD' },
  views: { colour: '#4E9A5B', fill: '#C9DCCB', tint: '#F3F8F4' },
};

const FORMAT_COLOUR: Record<string, string> = { reel: '#1E8AB0', carousel: '#C2507A', static: '#7A5CC8', video: '#4E9A5B', story: '#4E9A5B' };
export const formatColour = (f?: string | null) => FORMAT_COLOUR[String(f || '')] || '#8A8FA3';

// % change vs the previous period, only when that period has as much synced history as this one
export const periodChange = (now: number | null | undefined, before: number | null | undefined, comparable: boolean) => (comparable ? change(now, before) : null);

// highest first; posts without the figure go last, ties broken by overall interactions
export function sortByMetric<T extends { metrics: Record<MetricKey, number | null>; interactions?: number }>(list: T[], key: MetricKey): T[] {
  return [...list].sort((a, b) => {
    const x = a.metrics[key], y = b.metrics[key];
    if (x == null && y == null) return (b.interactions || 0) - (a.interactions || 0);
    if (x == null) return 1;
    if (y == null) return -1;
    return y - x || (b.interactions || 0) - (a.interactions || 0);
  });
}

// the sum of the four content metrics, only when every one of them is known
export function engagementTotal(t: Partial<Record<MetricKey, number | null>> | null | undefined) {
  if (!t) return null;
  const vs = METRICS.map(m => t[m.key]);
  return vs.every(v => typeof v === 'number') ? (vs as number[]).reduce((a, b) => a + b, 0) : null;
}

export const postTitle = (p: { title?: string | null; caption?: string | null }) => p.title || (p.caption || '').split('\n')[0].trim() || 'Instagram post';

export type Highlight = { key: string; label: string; text: string; tone: string };
// short answers to "what's working?", built only from figures that exist
export function highlights(d: any, pillarColour: (name: string) => string = () => '#8A8FA3'): Highlight[] {
  const out: Highlight[] = [];
  const posts: any[] = d?.post_list || [];
  for (const k of ['shares', 'saves'] as MetricKey[]) {
    const top = sortByMetric(posts, k)[0];
    if (top && (top.metrics[k] || 0) > 0) out.push({ key: 'top-' + k, label: `Most ${metricOf(k).verb}`, text: `${postTitle(top)} · ${top.metrics[k]} ${k}`, tone: metricOf(k).colour });
  }
  const pillars = (d?.pillars || []).map((p: any) => ({ name: p.name, score: engagementTotal(Object.fromEntries(METRICS.map(m => [m.key, p.metrics?.[m.key]?.avg ?? null]))) }))
    .filter((p: any) => p.score != null).sort((a: any, b: any) => b.score - a.score);
  if (pillars.length > 1) out.push({ key: 'pillar', label: 'Strongest pillar', text: `${pillars[0].name} · ${Math.round(pillars[0].score)} shares, saves, comments and likes per post`, tone: pillarColour(pillars[0].name) });
  const now = engagementTotal(d?.totals), before = engagementTotal(d?.previous);
  const c = periodChange(now, before, !!d?.comparable);
  if (c != null) out.push({ key: 'engagement', label: 'Engagement', text: `${c >= 0 ? 'Up' : 'Down'} ${Math.abs(c * 100).toFixed(0)}% on the previous period`, tone: c >= 0 ? '#3F8A60' : '#C0485A' });
  const f = d?.followers?.change;
  if (f != null) out.push({ key: 'growth', label: 'Followers', text: `${f >= 0 ? '+' : '−'}${Math.abs(f)} in this period`, tone: f >= 0 ? '#3F8A60' : '#C0485A' });
  return out;
}

// top posts for the Overview: shares first, then saves, comments, likes. Only posts with at least one of those figures.
export function topPosts<T extends { metrics: Record<MetricKey, number | null> }>(list: T[], n = 3): T[] {
  const has = list.filter(p => METRICS.some(m => p.metrics[m.key] != null));
  return [...has].sort((a, b) => {
    for (const m of METRICS) { const d = (b.metrics[m.key] ?? -1) - (a.metrics[m.key] ?? -1); if (d) return d; }
    return 0;
  }).slice(0, n);
}

export type Insight = { key: string; title: string; detail: string; tone: string };
// at most three observations, each backed by real figures; none when the data is too thin to say anything honest
export function contentInsights(d: any, pillarColour: (name: string) => string = () => '#8A8FA3'): Insight[] {
  if (!d) return [];
  const out: Insight[] = [];
  const avg = (g: any, k: MetricKey) => g?.metrics?.[k]?.avg ?? null;
  // the format people share most, when at least two formats have shares to compare
  const formats = (d.formats || []).filter((f: any) => f.posts >= 2 && avg(f, 'shares') != null).sort((a: any, b: any) => avg(b, 'shares') - avg(a, 'shares'));
  if (formats.length >= 2 && avg(formats[0], 'shares') > avg(formats[1], 'shares')) {
    const [a, b] = formats;
    out.push({ key: 'format', title: `${label(a.name)}s get shared most`, tone: formatColour(a.name),
      detail: `${round(avg(a, 'shares'))} shares per post, against ${round(avg(b, 'shares'))} for ${label(b.name).toLowerCase()}s (${a.posts} and ${b.posts} posts).` });
  }
  // the strongest pillar on shares and saves together
  const pillars = (d.pillars || []).filter((p: any) => p.posts >= 2 && avg(p, 'shares') != null && avg(p, 'saves') != null)
    .map((p: any) => ({ ...p, score: avg(p, 'shares') + avg(p, 'saves') })).sort((a: any, b: any) => b.score - a.score);
  if (pillars.length >= 2 && pillars[0].score > pillars[1].score)
    out.push({ key: 'pillar', title: `${pillars[0].name} resonates most`, tone: pillarColour(pillars[0].name),
      detail: `${round(pillars[0].score)} shares and saves per post, the most of any pillar (${pillars[0].posts} posts).` });
  // saves or shares against the previous period, whichever moved more
  if (d.comparable) {
    const moves = (['saves', 'shares'] as MetricKey[]).map(k => ({ k, c: change(d.totals?.[k], d.previous?.[k]) })).filter(m => m.c != null && Math.abs(m.c) >= 0.05)
      .sort((a, b) => Math.abs(b.c!) - Math.abs(a.c!));
    if (moves.length) {
      const { k, c } = moves[0];
      out.push({ key: 'change', title: `${metricOf(k).label} ${c! > 0 ? 'up' : 'down'} ${Math.abs(c! * 100).toFixed(0)}%`, tone: metricOf(k).colour,
        detail: `${d.totals[k]} ${k} in the last ${d.days} days, against ${d.previous[k]} in the ${d.days} days before.` });
    }
  }
  return out.slice(0, 3);
}
const round = (n: number) => (n < 10 ? n.toFixed(1) : String(Math.round(n)));
const label = (f: string) => ({ reel: 'Reel', carousel: 'Carousel', static: 'Static post', video: 'Video', story: 'Story' } as Record<string, string>)[f] || f;

// the next seven days of the content plan, counted from the shared posts store
export const ACTIVITY = [
  { key: 'planned', label: 'Planned', colour: '#C2507A' },
  { key: 'scheduled', label: 'Scheduled', colour: '#1E8AB0' },
  { key: 'published', label: 'Published', colour: '#4E9A5B' },
] as const;
export function activityWeek(posts: { status?: string; date?: string | null; published_at?: string | null }[], today = new Date()) {
  const key = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const days = Array.from({ length: 7 }, (_, i) => { const x = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i); return { day: key(x), date: x, planned: 0, scheduled: 0, published: 0 }; });
  for (const p of posts) {
    const when = p.status === 'published' && p.published_at ? p.published_at : p.date;
    if (!when || p.status === 'idea') continue;
    const k = key(new Date(String(when).length <= 10 ? when + 'T12:00:00' : when));
    const d = days.find(x => x.day === k);
    if (!d) continue;
    d[p.status === 'published' ? 'published' : p.status === 'scheduled' ? 'scheduled' : 'planned']++;
  }
  return days;
}
