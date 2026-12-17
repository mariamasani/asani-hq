// Content Studio › Overview: the daily command centre. A quick snapshot (last 30 days), what's happening this week,
// what's coming up, what's working and a few honest observations. The full history lives in Reporting.
import { useMemo, type ReactNode } from 'react';
import { optionLabel } from '../../shared/collections';
import { fmtDate, int, useApi, useSession } from '../lib';
import { CountUp, I, Status } from '../ui';
import { Sparkline } from '../charts';
import { ACTIVITY, METRICS, activityWeek, contentInsights, metricOf, periodChange, postTitle, topPosts } from '../report';
import { change, periodBounds, pillarColour, postThumb, thumbUrl, type StudioTab } from '../studio';
import type { Rec } from '../records';

const DAY = 86400000;
const dayStart = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

function Trend({ c, label }: { c: number | null; label: string }) {
  if (c == null) return <span className="chg none">{label}</span>;
  const flat = Math.abs(c) < 0.005;
  return <span className={'chg ' + (flat ? 'flat' : c > 0 ? 'up' : 'down')}><span aria-hidden="true">{flat ? '→' : c > 0 ? '↑' : '↓'}</span> {Math.abs(c * 100).toFixed(0)}%<span className="chg-vs"> vs previous 30 days</span></span>;
}

export default function StudioOverview({ posts, ig, goto, openPost, connectCard, insightsCard }: {
  posts: Rec[] | null; ig: { status: any; loading: boolean }; goto: (t: StudioTab) => void; openPost: (id: string) => void; connectCard: ReactNode; insightsCard: ReactNode;
}) {
  const { me } = useSession();
  const connected = !!ig.status?.connected;
  const b = useMemo(() => periodBounds('30'), []);
  const r = useApi<any>(connected ? `/instagram/report?from=${b.from}&to=${b.to}` : null, [ig.status?.last_sync]);
  const d = r.data;
  const pillarOf = (n: string) => pillarColour(me.pillars || [], n);
  const why = d?.insights === false ? 'Needs Meta’s insights permission' : 'Not provided by Instagram for this account';

  // published counts come from the planner's own records
  const rows = posts || [];
  const published = (from: number, to: number) => rows.filter(p => p.status === 'published' && p.published_at && +new Date(p.published_at) >= from && +new Date(p.published_at) < to).length;
  const today = +dayStart();
  const pubNow = published(today - 30 * DAY, today + DAY), pubBefore = published(today - 60 * DAY, today - 30 * DAY);
  const week = activityWeek(rows as any[]);
  const upcoming = rows.filter(p => p.status !== 'published' && p.date && +new Date(p.date) >= today).sort((a, z) => String(a.date).localeCompare(String(z.date))).slice(0, 5);
  const top: any[] = d ? topPosts<any>(d.post_list || [], 3) : [];
  const insights = contentInsights(d, pillarOf);
  const followers = d?.account?.followers ?? ig.status?.account?.followers ?? null;
  const fchange = d?.followers?.change ?? null;
  const series = (k: string) => (d?.daily || []).map((x: any) => x[k]);

  const Card = ({ k, label, tint, accent, value, foot, spark }: { k: string; label: string; tint: string; accent: string; value: ReactNode; foot: ReactNode; spark?: (number | null)[] }) =>
    <div className="pmetric" data-metric={k} style={{ ['--tint' as any]: tint, ['--accent' as any]: accent }}>
      <div className="pm-label"><span className="pm-dot" />{label}</div>
      <div className="pm-value">{value}</div>
      <div className="pm-foot">{foot}{spark && <Sparkline values={spark} colour={accent} />}</div>
    </div>;
  const insightValue = (k: 'shares' | 'saves') => !connected ? <span className="muted">–</span> : !d ? <span className="muted">…</span>
    : d.unsupported?.includes(k) ? <span className="na" title={why}>Not available</span> : d.totals?.[k] == null ? <span className="muted" title="Not synced yet">–</span> : <CountUp value={d.totals[k]} format={int} />;

  return <div className="studio-ov">
    {ig.status && !connected && connectCard}
    {connected && ig.status?.insights === false && insightsCard}

    <section className="rsec">
      <div className="rsec-head"><h2>Last 30 days</h2><span className="small muted">{fmtDate(b.from)} – {fmtDate(b.to)}</span>
        <span className="spacer" /><button className="btn link small" onClick={() => goto('reporting')}>Full reporting {I.right}</button></div>
      <div className="primary-grid">
        <Card k="followers" label="Followers" tint="#F9E6EA" accent="#C2507A" spark={(d?.daily || []).map((x: any) => x.followers)}
          value={!connected ? <span className="muted">–</span> : followers == null ? <span className="muted">–</span> : <CountUp value={followers} format={int} />}
          foot={fchange != null ? <span className={'chg ' + (fchange > 0 ? 'up' : fchange < 0 ? 'down' : 'flat')}><span aria-hidden="true">{fchange > 0 ? '↑' : fchange < 0 ? '↓' : '→'}</span> {fchange >= 0 ? '+' : '−'}{int(Math.abs(fchange))}<span className="chg-vs"> in 30 days</span></span>
            : <span className="chg none">{connected ? 'Growth shows after two days of history' : 'Connect Instagram'}</span>} />
        {(['shares', 'saves'] as const).map(k => { const m = metricOf(k); const v = d?.totals?.[k];
          return <Card key={k} k={k} label={m.label} tint={m.tint} accent={m.colour} value={insightValue(k)} spark={series(k)}
            foot={v == null || d?.unsupported?.includes(k) ? <span className="chg none">{!connected ? 'Connect Instagram' : d?.unsupported?.includes(k) ? why : 'Waiting for a sync'}</span>
              : <Trend c={periodChange(v, d.previous?.[k], !!d.comparable)} label="No earlier data to compare" />} />; })}
        <Card k="published" label="Posts published" tint="#FBF5EA" accent="#8D6851" value={posts ? <CountUp value={pubNow} format={int} /> : <span className="muted">…</span>}
          foot={<Trend c={change(pubNow, pubBefore)} label={pubBefore ? '' : 'Marked Published in the planner'} />} />
      </div>
    </section>

    <div className="ov-grid">
      <section className="rcard activity">
        <div className="rcard-head"><h3>This week’s content</h3>
          <div className="act-legend">{ACTIVITY.map(a => <span key={a.key}><span className="sdot" style={{ background: a.colour }} />{a.label}</span>)}</div></div>
        <ActivityChart week={week} />
      </section>

      <section className="rcard coming">
        <div className="rcard-head"><h3>Coming up</h3><button className="btn link small" onClick={() => goto('calendar')}>Full calendar {I.right}</button></div>
        {!posts ? <p className="chart-empty">Loading…</p> : !upcoming.length ? <p className="chart-empty">Nothing scheduled yet. Plan a post in the calendar, or turn an idea into one.</p>
          : <ul className="upcoming coming-list">{upcoming.map(p => <li key={p.id}><button className="up-item" onClick={() => openPost(p.id)}>
            <PostThumb src={postThumb(p)} />
            <span className="up-text"><b>{p.title || (p.caption || '').split('\n')[0] || 'Untitled'}</b>
              <span className="tiny muted">{fmtDate(p.date, true)}{p.format ? ' · ' + optionLabel(p.format) : ''}</span></span>
            <Status v={p.status} /></button></li>)}</ul>}
      </section>
    </div>

    <div className="ov-grid">
      <section className="rcard top3">
        <div className="rcard-head"><h3>Top-performing content</h3><button className="btn link small" onClick={() => goto('reporting')}>See all in Reporting {I.right}</button></div>
        {!connected ? <p className="chart-empty">Connect Instagram to see how your posts perform.</p> : !d ? <p className="chart-empty">Loading…</p>
          : !top.length ? <p className="chart-empty">No posts with performance data in the last 30 days yet.</p>
          : <ol className="top-list">{top.map((p, n) => <li key={p.id}>
            <a className="top-thumb" href={p.permalink || undefined} target="_blank" rel="noreferrer" aria-label={`Open “${postTitle(p)}” on Instagram`}>
              {thumbUrl(p.image, 240) ? <img src={thumbUrl(p.image, 240)!} alt="" loading="lazy" /> : <span>{I.insta}</span>}<span className="top-rank">{n + 1}</span></a>
            <div className="top-cap">{postTitle(p)}</div>
            <div className="top-metrics">{METRICS.map(m => <span key={m.key} style={{ ['--accent' as any]: m.colour }} title={m.label}>
              <b className="num">{p.metrics[m.key] == null ? <span className="na" title={`${m.label}: not available`}>—</span> : int(p.metrics[m.key])}</b><span className="tiny">{m.label}</span></span>)}</div>
          </li>)}</ol>}
      </section>

      <section className="rcard insights">
        <div className="rcard-head"><h3>Content insights</h3></div>
        {!connected ? <p className="chart-empty">Insights appear once Instagram is connected.</p> : !d ? <p className="chart-empty">Loading…</p>
          : !insights.length ? <div className="insight-empty"><span className="cc-icon">{I.spark}</span><p className="small soft">Not enough publishing history to spot patterns yet. Once a few more posts have shares and saves, the formats and pillars that work best will show here.</p></div>
          : <ul className="insight-list">{insights.map(x => <li key={x.key} style={{ ['--accent' as any]: x.tone }}><b>{x.title}</b><span className="small soft">{x.detail}</span></li>)}</ul>}
      </section>
    </div>
  </div>;
}

function PostThumb({ src }: { src: string | null }) {
  return <span className="thumb">{src ? <img src={src} alt="" loading="lazy" /> : <span className="thumb-empty">{I.insta}</span>}</span>;
}

// stacked columns: planned, scheduled and published posts for each of the next seven days
function ActivityChart({ week }: { week: ReturnType<typeof activityWeek> }) {
  const max = Math.max(1, ...week.map(d => d.planned + d.scheduled + d.published));
  const total = week.reduce((s, d) => s + d.planned + d.scheduled + d.published, 0);
  return <div className="act-chart" role="img" aria-label={`Next seven days: ${total} post${total === 1 ? '' : 's'}`}>
    {week.map((d, i) => { const n = d.planned + d.scheduled + d.published;
      return <div key={d.day} className={'act-col' + (i === 0 ? ' today' : '')} title={ACTIVITY.map(a => `${a.label}: ${d[a.key]}`).join(' · ')}>
        <span className="act-n num">{n || ''}</span>
        <div className="act-stack" style={{ height: `${(n / max) * 100}%` }}>{ACTIVITY.map(a => d[a.key] > 0 && <span key={a.key} style={{ flex: d[a.key], background: a.colour }} />)}</div>
        <span className="act-day">{i === 0 ? 'Today' : d.date.toLocaleDateString('en-GB', { weekday: 'short' })}<span className="tiny muted">{d.date.getDate()}</span></span>
      </div>; })}
    {!total && <p className="act-empty small muted">Nothing planned for the next seven days.</p>}
  </div>;
}
