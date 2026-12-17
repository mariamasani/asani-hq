// Content Studio › Reporting. Shares, saves, comments and likes lead; growth and visibility follow; then the posts,
// Reels, formats and pillars behind them, and the audience. Every figure is Instagram's own: missing ones say so.
import { useState, type ReactNode } from 'react';
import { optionLabel } from '../../shared/collections';
import { ago, fmtDate, int, pct, useApi, useSession, useStored } from '../lib';
import { CountUp, I, Seg } from '../ui';
import { Sparkline, TrendChart, type Point } from '../charts';
import { GROWTH, METRICS, formatColour, metricOf, periodChange, postTitle, sortByMetric, highlights, type MetricKey } from '../report';
import { periodBounds, pillarColour, thumbUrl } from '../studio';

const PERIODS = [{ key: '7', label: '7 days' }, { key: '30', label: '30 days' }, { key: '90', label: '90 days' }, { key: 'this_month', label: 'This month' }, { key: 'last_month', label: 'Last month' }, { key: 'custom', label: 'Custom' }] as const;
const shortDay = (k: string) => new Date(k + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const METRIC_ITEMS = METRICS.map(m => ({ key: m.key, label: m.label }));

// unavailable is not zero: it reads "Not available" and says why
function NA({ why, short }: { why: string; short?: boolean }) {
  return <span className="na" title={why}>{short ? '—' : 'Not available'}</span>;
}
function ChangePill({ c, label }: { c: number | null; label: string }) {
  if (c == null) return <span className="chg none" title={label}>No earlier data to compare</span>;
  const flat = Math.abs(c) < 0.005;
  return <span className={'chg ' + (flat ? 'flat' : c > 0 ? 'up' : 'down')} title={label}>
    <span aria-hidden="true">{flat ? '→' : c > 0 ? '↑' : '↓'}</span> {Math.abs(c * 100).toFixed(0)}%<span className="chg-vs"> vs previous</span></span>;
}

export default function Reporting({ ig, connectCard, insightsCard }: { ig: { status: any; loading: boolean }; connectCard: ReactNode; insightsCard: ReactNode }) {
  const { toast, me } = useSession();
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
  if (!connected) return <>{connectCard}</>;
  const pillarOf = (name: string) => pillarColour(me.pillars || [], name);

  return <div className={'reporting' + (r.loading ? ' is-loading' : '')}>
    <div className="row report-bar">
      <Seg value={period} onChange={setPeriod} items={PERIODS} />
      {period === 'custom' && <div className="row nowrap" style={{ gap: 6 }}>
        <input className="input" type="date" aria-label="From" value={custom.from} max={custom.to} onChange={e => setCustom({ ...custom, from: e.target.value })} />
        <span className="muted">to</span>
        <input className="input" type="date" aria-label="To" value={custom.to} min={custom.from} onChange={e => setCustom({ ...custom, to: e.target.value })} /></div>}
      <span className="spacer" />
      <button className="btn" disabled={!d || busy} onClick={pdf}>{I.download} {busy ? 'Making PDF…' : 'Generate report'}</button>
    </div>
    {ig.status?.insights === false && insightsCard}
    {r.error ? <div className="error">{r.error}</div> : !d ? <p className="small muted">Loading Instagram data…</p> : <Report d={d} pillarOf={pillarOf} />}
  </div>;
}

function Report({ d, pillarOf }: { d: any; pillarOf: (n: string) => string }) {
  const why = d.insights === false ? 'Needs Meta’s insights permission (instagram_manage_insights).' : 'Instagram doesn’t provide this number for this account.';
  const na = (k: string) => d.unsupported?.includes(k);
  const compareLabel = `Compared with ${fmtDate(d.previous_from)} – ${fmtDate(d.previous_to)}`;
  const hl = highlights(d, pillarOf);
  return <>
    <p className="report-period">
      <b>{fmtDate(d.from)} – {fmtDate(d.to)}</b>
      <span className="muted"> · compared with the {d.days} days before</span>
      {d.days_covered < d.days && <span className="muted"> · Instagram history covers {d.days_covered} of these {d.days} days, and grows with each sync</span>}
    </p>

    {hl.length > 0 && <section className="glance" aria-label="At a glance">
      {hl.map(h => <div key={h.key} className="glance-item"><span className="glance-dot" style={{ background: h.tone }} /><div><div className="glance-label">{h.label}</div><div className="glance-text">{h.text}</div></div></div>)}
    </section>}

    <section className="rsec">
      <div className="rsec-head"><h2>Content performance</h2><span className="small muted">What people did with your content in this period</span></div>
      <div className="primary-grid">{METRICS.map(m => {
        const v = d.totals?.[m.key];
        const c = periodChange(v, d.previous?.[m.key], !!d.comparable);
        return <div key={m.key} className="pmetric" style={{ ['--tint' as any]: m.tint, ['--accent' as any]: m.colour }} data-metric={m.key}>
          <div className="pm-label"><span className="pm-dot" />{m.label}</div>
          <div className="pm-value">{na(m.key) ? <NA why={why} /> : v == null ? <span className="muted" title="No synced days in this period yet">–</span> : <CountUp value={v} format={int} />}</div>
          <div className="pm-foot">{!na(m.key) && v != null ? <ChangePill c={c} label={compareLabel} /> : <span className="chg none">{na(m.key) ? why : 'Waiting for a sync'}</span>}
            <Sparkline values={(d.daily || []).map((x: any) => x[m.key])} colour={m.colour} /></div>
        </div>;
      })}</div>
    </section>

    <Growth d={d} na={na} why={why} compareLabel={compareLabel} />

    <section className="rsec">
      <div className="rsec-head"><h2>Content that performed best</h2><span className="small muted">Sort by any of your four key metrics</span></div>
      <div className="best-grid">
        <BestPosts title="Posts" rows={(d.post_list || []).filter((p: any) => !p.reel)} empty="No feed posts in this period." pillarOf={pillarOf} />
        <BestPosts title="Reels" rows={(d.post_list || []).filter((p: any) => p.reel)} empty="No Reels in this period." pillarOf={pillarOf} />
      </div>
    </section>

    <section className="rsec">
      <div className="rsec-head"><h2>What resonates</h2><span className="small muted">Average per post, so formats and pillars with more posts don’t win by volume</span></div>
      <div className="best-grid">
        <Compare title="By format" rows={d.formats.map((f: any) => ({ ...f, label: optionLabel(f.name), colour: formatColour(f.name) }))} empty="No posts in this period." />
        <Compare title="By content pillar" rows={(d.pillars || []).map((p: any) => ({ ...p, label: p.name, colour: pillarOf(p.name) }))}
          empty="Pillars appear once Instagram posts are matched to planner posts that have a pillar. Add the Instagram link to a planner post to match it."
          note={d.unmatched_posts ? `${d.unmatched_posts} post${d.unmatched_posts === 1 ? ' isn’t' : 's aren’t'} matched to a planner post with a pillar, so ${d.unmatched_posts === 1 ? 'it’s' : 'they’re'} left out here.` : null} />
      </div>
    </section>

    <Audience a={d.audience} why={d.insights === false ? why : null} />
  </>;
}

// ── Growth & visibility ──
function Growth({ d, na, why, compareLabel }: { d: any; na: (k: string) => boolean; why: string; compareLabel: string }) {
  const days: any[] = d.daily || [];
  const pts = (k: string): Point[] => days.map(x => ({ label: shortDay(x.day), value: x[k] ?? null }));
  const known = (k: string) => days.filter(x => x[k] != null).length;
  const stat = (k: string, label: string) => {
    const v = d.totals?.[k];
    const c = periodChange(v, d.previous?.[k], !!d.comparable);
    return <div className="gstat" key={k}><span className="gstat-label">{label}</span>
      <b className="num">{na(k) ? <NA why={why} /> : v == null ? <span className="muted">–</span> : <CountUp value={v} format={int} />}</b>
      {!na(k) && v != null && c != null && <span className={'chg mini ' + (c >= 0 ? 'up' : 'down')} title={compareLabel}>{c >= 0 ? '↑' : '↓'} {Math.abs(c * 100).toFixed(0)}%</span>}</div>;
  };
  const f = d.followers || {};
  const fpts = days.filter(x => x.followers != null).map(x => ({ label: shortDay(x.day), value: x.followers }));
  return <section className="rsec">
    <div className="rsec-head"><h2>Growth &amp; visibility</h2><span className="small muted">Who saw your content, and whether the account is growing</span></div>
    <div className="gstats">
      <div className="gstat"><span className="gstat-label">Follower growth</span>
        <b className="num">{f.change == null ? <span className="muted" title="Needs two days of follower totals in this period">–</span> : <span className={f.change >= 0 ? 'up' : 'down'}>{f.change >= 0 ? '+' : '−'}{int(Math.abs(f.change))}</span>}</b>
        {f.end != null && <span className="tiny muted">{int(f.end)} followers</span>}</div>
      {stat('reach', 'Accounts reached')}
      {stat('views', 'Views')}
      {stat('profile_views', 'Profile visits')}
      {stat('website_clicks', 'Website clicks')}
    </div>
    <div className="chart-card wide" style={{ ['--tint' as any]: GROWTH.followers.tint }}>
      <div className="chart-head"><h3>Followers</h3><span className="tiny muted">Recorded once a day since Instagram was connected</span></div>
      {fpts.length >= 2 ? <TrendChart label="Followers by day" points={fpts} colour={GROWTH.followers.colour} fill={GROWTH.followers.fill} zero={false} fmt={n => int(Math.round(n))} height={210} />
        : <p className="chart-empty">Instagram doesn’t share past follower totals, so this line starts on the day it was connected and appears after two days.</p>}
    </div>
    <div className="best-grid">
      {(['reach', 'views'] as const).map(k => <div key={k} className="chart-card" style={{ ['--tint' as any]: GROWTH[k].tint }}>
        <div className="chart-head"><h3>{k === 'reach' ? 'Daily reach' : 'Views over time'}</h3><span className="tiny muted">{k === 'reach' ? 'Accounts reached each day' : 'Times your content was seen each day'}</span></div>
        {na(k) ? <p className="chart-empty">{why}</p> : known(k) >= 2
          ? <TrendChart label={k === 'reach' ? 'Accounts reached by day' : 'Views by day'} points={pts(k)} colour={GROWTH[k].colour} fill={GROWTH[k].fill} area={k === 'views'} fmt={n => int(Math.round(n))} height={190} />
          : <p className="chart-empty">Not enough synced days in this period yet.</p>}
      </div>)}
    </div>
  </section>;
}

// ── best posts and Reels, sortable by each key metric ──
function BestPosts({ title, rows, empty, pillarOf }: { title: string; rows: any[]; empty: string; pillarOf: (n: string) => string }) {
  const [by, setBy] = useStored<MetricKey>(`asani.report.sort.${title}`, 'shares');
  const [all, setAll] = useState(false);
  const sorted = sortByMetric(rows, by);
  const list = all ? sorted : sorted.slice(0, 5);
  const m = metricOf(by);
  return <div className="rcard best-card" data-list={title}>
    <div className="rcard-head"><h3>Best-performing {title === 'Reels' ? 'Reels' : 'posts'}</h3>
      <div className="metric-tabs" role="group" aria-label={`Sort ${title.toLowerCase()} by`}>{METRIC_ITEMS.map(i => <button key={i.key} className={by === i.key ? 'on' : ''}
        style={by === i.key ? { background: metricOf(i.key).tint, color: metricOf(i.key).colour } : undefined} onClick={() => setBy(i.key)}>{i.label}</button>)}</div></div>
    {!rows.length ? <p className="chart-empty">{empty}</p> : <ol className="bp-list">{list.map((p, n) => {
      const top = n === 0 && (p.metrics[by] || 0) > 0;
      return <li key={p.id} className={'bp-row' + (top ? ' top' : '')} style={top ? { ['--tint' as any]: m.tint } : undefined}>
        <span className="bp-rank">{n + 1}</span>
        <a className="bp-thumb" href={p.permalink || undefined} target="_blank" rel="noreferrer" aria-label={`Open “${postTitle(p)}” on Instagram`}>
          {thumbUrl(p.image, 160) ? <img src={thumbUrl(p.image, 160)!} alt="" loading="lazy" /> : <span className="bp-noimg">{I.insta}</span>}
          {p.reel && <span className="bp-reel">{I.play}</span>}</a>
        <div className="bp-text"><a href={p.permalink || undefined} target="_blank" rel="noreferrer" className="bp-title">{postTitle(p)}</a>
          <span className="tiny muted">{fmtDate(p.timestamp)} · {optionLabel(p.format)}{p.pillar && <> · <span className="sdot" style={{ background: pillarOf(p.pillar) }} />{p.pillar}</>}</span></div>
        <div className="bp-metrics">{METRICS.map(x => <span key={x.key} className={'bp-m' + (x.key === by ? ' on' : '')} style={{ ['--accent' as any]: x.colour }} title={x.label}>
          <b className="num">{p.metrics[x.key] == null ? <NA short why={`${x.label}: not available for this post`} /> : int(p.metrics[x.key])}</b><span className="tiny">{x.label}</span></span>)}</div>
      </li>;
    })}</ol>}
    {rows.length > 5 && <button className="btn link small" onClick={() => setAll(!all)}>{all ? 'Show top 5' : `Show all ${rows.length}`}</button>}
  </div>;
}

// ── formats and pillars, compared on one metric at a time ──
function Compare({ title, rows, empty, note }: { title: string; rows: any[]; empty: string; note?: string | null }) {
  const [by, setBy] = useStored<MetricKey>(`asani.report.compare.${title}`, 'shares');
  const vals = rows.map(r => ({ ...r, v: r.metrics?.[by]?.avg ?? null })).sort((a, b) => (b.v ?? -1) - (a.v ?? -1));
  const max = Math.max(0, ...vals.map(r => r.v ?? 0)) || 1;
  return <div className="rcard" data-compare={title}>
    <div className="rcard-head"><h3>{title}</h3>
      <div className="metric-tabs" role="group" aria-label={`Compare ${title.toLowerCase()} by`}>{METRIC_ITEMS.map(i => <button key={i.key} className={by === i.key ? 'on' : ''}
        style={by === i.key ? { background: metricOf(i.key).tint, color: metricOf(i.key).colour } : undefined} onClick={() => setBy(i.key)}>{i.label}</button>)}</div></div>
    {!rows.length ? <p className="chart-empty">{empty}</p> : <div className="cbars">{vals.map(r => <div key={r.name} className="cbar-row">
      <div className="cbar-top"><span className="cbar-name"><span className="sdot" style={{ background: r.colour }} />{r.label}</span>
        <span className="num">{r.v == null ? <NA why={`${metricOf(by).label} isn’t available for these posts`} /> : <><b>{r.v < 10 ? r.v.toFixed(1) : int(Math.round(r.v))}</b><span className="tiny muted"> per post</span></>}</span></div>
      <div className="cbar-track"><div className="cbar-fill" style={{ width: `${((r.v ?? 0) / max) * 100}%`, background: r.colour }} /></div>
      <div className="tiny muted">{r.posts} post{r.posts === 1 ? '' : 's'}{r.metrics?.[by]?.total != null ? ` · ${int(r.metrics[by].total)} ${metricOf(by).label.toLowerCase()} in total` : ''}</div>
    </div>)}</div>}
    {note && rows.length > 0 && <p className="tiny muted" style={{ marginBottom: 0 }}>{note}</p>}
  </div>;
}

// ── audience ──
const AUD_TONES = ['#1E8AB0', '#C2507A', '#B8862F'];
function Audience({ a, why }: { a: any; why: string | null }) {
  const head = <div className="rsec-head"><h2>Audience</h2>{a?.available && <span className="small muted">Your followers, from Instagram · updated {ago(a.at)}</span>}</div>;
  if (!a?.available) return <section className="rsec">{head}<div className="rcard unavailable">
    <span className="cc-icon">{I.insta}</span><div><div className="strong">Audience details aren’t available yet</div>
      <div className="small soft">{why || 'Instagram shares follower age, gender and location for accounts with at least 100 followers. They appear here after the next sync.'}</div></div></div></section>;
  const bars = (rows: any[] | null, tone: string, n = 6, fmt = (s: string) => s) => {
    if (!rows?.length) return <p className="chart-empty small">Instagram hasn’t shared this one for your account.</p>;
    const total = rows.reduce((s, r) => s + r.value, 0) || 1;
    return <div className="aud-bars">{rows.slice(0, n).map(r => <div key={r.label}>
      <div className="row nowrap" style={{ justifyContent: 'space-between' }}><span className="small">{fmt(r.label)}</span><span className="small num">{pct(r.value / total, 0)}</span></div>
      <div className="cbar-track"><div className="cbar-fill" style={{ width: `${(r.value / total) * 100}%`, background: tone }} /></div></div>)}</div>;
  };
  const gender = (s: string) => ({ F: 'Women', M: 'Men', U: 'Not specified' } as any)[s] || s;
  const country = (s: string) => { try { return new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(s) || s; } catch { return s; } };
  return <section className="rsec">{head}
    <div className="aud-grid">
      <div className="rcard"><h3>Age</h3>{bars(a.age, AUD_TONES[0], 7)}</div>
      <div className="rcard"><h3>Gender</h3>{bars(a.gender, AUD_TONES[1], 3, gender)}</div>
      <div className="rcard"><h3>Top countries</h3>{bars(a.country, AUD_TONES[2], 6, country)}</div>
    </div></section>;
}
