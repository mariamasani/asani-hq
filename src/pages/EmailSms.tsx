// Brand & Marketing › Email & SMS. Klaviyo performance for the chosen dates (every card, chart and table moves
// together), and the send plan for organising campaigns that are built and sent in Klaviyo.
// Only figures Klaviyo returns are shown; anything it can't report says so instead of showing a zero.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { optionLabel } from '../../shared/collections';
import { ago, fmtDate, int, money, pct, useApi, useSession, useStored } from '../lib';
import { RecordBoard, RecordTable, useRecords } from '../records';
import { useActions } from '../actions';
import { Calendar, CalNav, moveItem, type CalItem } from '../calendar';
import { CHANNEL_COLOUR, rateTip, sendItems } from '../sends';
import { CountUp, I, NotConnected, RateTip, Seg, Status } from '../ui';
import { Sparkline, StackedBars, TrendChart } from '../charts';
import { periodBounds, change } from '../studio';

const PERIODS = [{ key: '7', label: '7 days' }, { key: '30', label: '30 days' }, { key: '90', label: '90 days' }, { key: 'this_month', label: 'This month' }, { key: 'last_month', label: 'Last month' }, { key: 'custom', label: 'Custom' }] as const;
const BLUE = '#1E8AB0', PINK = '#C2507A', VIOLET = '#7A5CC8', SAGE = '#4F7F5C';
const short = (d: string) => new Date(d + (d.length <= 10 ? 'T12:00:00' : '')).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export default function EmailSms() {
  const [mode, setMode] = useStored<'performance' | 'plan'>('asani.email.mode', 'performance');
  return <div className="stack email-sms" style={{ gap: 18 }}>
    <div className="row"><Seg value={mode} onChange={setMode} items={[{ key: 'performance', label: 'Performance' }, { key: 'plan', label: 'Send plan' }]} /></div>
    {mode === 'plan' ? <SendPlan /> : <Performance />}
  </div>;
}

// ── the send plan: a calendar like Content Studio's (the default), with the table and board still there
type PlanView = 'calendar' | 'table' | 'board';
type PlanRange = 'thisweek' | 'twoweeks' | 'month';
function SendPlan() {
  const { can, toast } = useSession();
  const { open, create, version } = useActions();
  const { rows, error, reload } = useRecords('crm');
  const [view, setView] = useStored<PlanView>('asani.email.planview', 'calendar');
  const [range, setRange] = useStored<PlanRange>('asani.email.planrange', 'month');
  const [anchor, setAnchor] = useState(new Date());
  useEffect(() => { reload(); }, [version]);
  const items = useMemo(() => sendItems(rows || []), [rows]);
  const undated = (rows || []).filter(r => !r.send_at);
  const canCreate = can('marketing', 'create');
  const fresh = (extra: Record<string, any> = {}) => create('crm', { status: 'planning', channel: 'email', ...extra });
  const slot = (day: string, hour?: number) => { if (!canCreate) return; const d = new Date(day + 'T00:00:00'); d.setHours(hour ?? 10, 0, 0, 0); fresh({ send_at: d.toISOString() }); };
  const move = async (i: CalItem, day: string, hour?: number) => {
    if (i.locked) { toast('Sent emails and texts stay on the day they went out.'); return; }
    await moveItem(i, day, hour); toast('Moved'); await reload();
  };
  return <div className="stack" style={{ gap: 14 }}>
    <div className="soft small" style={{ maxWidth: 680 }}>Plan upcoming emails and texts here and keep track of where each one is. They’re designed and sent in Klaviyo; add the creative (a Figma link or an upload) and paste the send’s Klaviyo campaign ID on it to pull its results.</div>
    {error && <div className="error">{error}</div>}
    <section className="card planner send-plan">
      <div className="planner-bar">
        {view === 'calendar' && <CalNav view={range} anchor={anchor} setAnchor={setAnchor} />}
        <span className="spacer" />
        <div className="seg icon-seg" role="group" aria-label="View">
          <button className={view === 'calendar' ? 'on' : ''} onClick={() => setView('calendar')}>{I.grid} Calendar</button>
          <button className={view === 'table' ? 'on' : ''} onClick={() => setView('table')}>{I.list} Table</button>
          <button className={view === 'board' ? 'on' : ''} onClick={() => setView('board')}>Board</button>
        </div>
        {canCreate && <button className="btn" onClick={() => fresh()}>{I.plus} New send</button>}
      </div>
      {view === 'calendar' && <div className="planner-filters">
        <Seg value={range} onChange={setRange} items={[{ key: 'thisweek', label: 'Week' }, { key: 'twoweeks', label: '2 weeks' }, { key: 'month', label: 'Month' }]} />
        <span className="legend small"><i style={{ background: CHANNEL_COLOUR.email }} />Email<i style={{ background: CHANNEL_COLOUR.sms }} />SMS</span>
      </div>}
      {!rows ? <div className="muted small">Loading…</div>
        : view === 'calendar' ? <>
          <Calendar view={range} anchor={anchor} items={items} onItem={i => open('crm', i.id)} onSlot={slot} onMove={move}
            onMore={day => { setRange('thisweek'); setAnchor(new Date(day + 'T12:00:00')); }} />
          {undated.length > 0 && <div className="send-undated">
            <div className="eyebrow">No send date yet</div>
            <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>{undated.map(r => <button key={r.id} className="send-chip" onClick={() => open('crm', r.id)}>
              <span className={'chan-tag ' + (r.channel === 'sms' ? 'sms' : 'email')}>{r.channel === 'sms' ? 'SMS' : 'Email'}</span>{r.name || 'Untitled send'}</button>)}</div>
          </div>}
        </>
        : view === 'board' ? <RecordBoard collection="crm" rows={rows} onOpen={r => open('crm', r.id)} onMoved={reload}
          render={r => <div className="send-tile">
            <span className={'chan-tag ' + (r.channel === 'sms' ? 'sms' : 'email')}>{r.channel === 'sms' ? 'SMS' : 'Email'}</span>
            <span className="small muted">{r.send_at ? fmtDate(r.send_at, true) : 'No date yet'}</span>
          </div>} />
        : <RecordTable collection="crm" rows={rows} onOpen={r => open('crm', r.id)} />}
    </section>
  </div>;
}

function Performance() {
  const [period, setPeriod] = useStored<string>('asani.email.period', '30');
  const [custom, setCustom] = useState(() => periodBounds('30'));
  const b = period === 'custom' ? custom : periodBounds(period);
  const r = useApi<any>(`/marketing/email-sms?from=${b.from}&to=${b.to}`, [b.from, b.to]);
  const d = r.data;
  return <div className={'stack' + (r.loading ? ' is-loading' : '')} style={{ gap: 18 }}>
    <div className="row report-bar">
      <Seg value={period} onChange={setPeriod} items={PERIODS} />
      {period === 'custom' && <div className="row nowrap" style={{ gap: 6 }}>
        <input className="input" type="date" aria-label="From" value={custom.from} max={custom.to} onChange={e => setCustom({ ...custom, from: e.target.value })} />
        <span className="muted">to</span>
        <input className="input" type="date" aria-label="To" value={custom.to} min={custom.from} onChange={e => setCustom({ ...custom, to: e.target.value })} /></div>}
      <span className="spacer" />
      {d?._cachedAt && <span className="tiny muted">Updated {ago(d._cachedAt)}</span>}
      {d?.connected && <button className="btn ghost sm" onClick={() => r.reload('&refresh=1')}>{I.refresh} Refresh</button>}
    </div>
    {r.error ? <div className="error">{r.error}</div> : !d ? <p className="small muted">Loading Klaviyo…</p>
      : d.connected === false ? <NotConnected what="Klaviyo" /> : d.error ? <div className="error">{d.error}</div> : <Report d={d} />}
  </div>;
}

function Report({ d }: { d: any }) {
  const t = d.totals, p = d.previous;
  const label = `Compared with ${fmtDate(d.previous_from)} – ${fmtDate(d.previous_to)}`;
  const c = (k: string) => d.comparable ? change(t[k], p[k]) : null;
  // the revenue chart: daily for short ranges, weekly beyond about seven weeks
  const chart = useMemo(() => weekly(d.series), [d.series]);
  const revSpark = chart.labels.map((_: any, i: number) => (chart.campaign?.[i] ?? 0) + (chart.flow?.[i] ?? 0));
  const rep = d.reported || { campaigns: true, flows: true, revenue: t.revenue != null };
  const answered = rep.campaigns || rep.flows;
  // nothing delivered: rates can't be worked out, which isn't the same as Klaviyo not providing them
  const noRate = answered && !t.delivered ? 'Nothing delivered in this range yet' : undefined;
  const quiet = answered && !t.sent && !d.campaigns.length && !d.flows.length;
  const noRevenue = !revSpark.some((v: number) => v > 0);
  return <>
    <p className="report-period"><b>{fmtDate(d.from)} – {fmtDate(d.to)}</b><span className="muted"> · compared with the {d.days} days before</span></p>
    {quiet && <div className="notice small empty-note"><b>Nothing sent from Klaviyo in these dates yet.</b> Klaviyo is connected and answering;
      campaign and flow results appear here as soon as you start sending.</div>}
    {d.unavailable?.length > 0 && <div className="notice small unavail">
      <b>Some figures aren’t available from Klaviyo</b>, so they’re left out rather than shown as zero:
      <ul>{d.unavailable.map((u: any, i: number) => <li key={i}><b>{u.what}</b>: {u.reason}</li>)}</ul></div>}

    <section className="rsec">
      <div className="primary-grid kpi-6">
        <KCard k="revenue" label="Email & SMS revenue" tint="var(--blush-100)" accent={PINK} value={t.revenue} fmt={n => money(n)} c={c('revenue')} cl={label} spark={revSpark}
          sub={t.revenue != null ? `${money(t.campaign_revenue ?? 0)} campaigns · ${money(t.flow_revenue ?? 0)} flows` : 'Revenue isn’t available from Klaviyo'} />
        <KCard k="campaign_revenue" label="Campaign revenue" tint="var(--powder-100)" accent={BLUE} value={t.campaign_revenue} fmt={n => money(n)} c={c('campaign_revenue')} cl={label} spark={chart.campaign} />
        <KCard k="flow_revenue" label="Flow revenue" tint="var(--sage-100)" accent={SAGE} value={t.flow_revenue} fmt={n => money(n)} c={c('flow_revenue')} cl={label} spark={chart.flow} />
        <KCard k="sent" label="Messages sent" tint="var(--butter-100)" accent={VIOLET} value={t.sent} fmt={int} c={c('sent')} cl={label} empty={answered ? undefined : 'Klaviyo didn’t return this'} />
        <KCard k="open_rate" label="Open rate (email)" tint="var(--powder-100)" accent={BLUE} value={t.open_rate} fmt={n => pct(n)} c={c('open_rate')} cl={label} empty={noRate} tip={rateTip({ ...t, channel: 'email' }, 'open')} />
        <KCard k="click_rate" label="Click rate" tint="var(--blush-100)" accent={PINK} value={t.click_rate} fmt={n => pct(n)} c={c('click_rate')} cl={label} empty={noRate} tip={rateTip(t, 'click')} />
      </div>
    </section>

    <div className="es-grid">
      <section className="chart-card" style={{ ['--tint' as any]: 'var(--powder-50)' }}>
        <div className="chart-head"><h3>Revenue over time</h3><span className="tiny muted">{chart.weekly ? 'By week' : 'By day'} · campaign revenue on the day each was sent</span>
          <span className="spacer" /><span className="legend"><i style={{ background: BLUE }} />Campaigns<i style={{ background: PINK }} />Flows</span></div>
        {!chart.campaign && !chart.flow ? <p className="chart-empty">Revenue isn’t available from Klaviyo for this account.</p>
          : chart.labels.length < 2 ? <p className="chart-empty">Not enough days in this range for a chart.</p>
          : noRevenue ? <p className="chart-empty">No email or SMS revenue in this range yet.</p>
          : <StackedBars label="Revenue over time" labels={chart.labels.map(short)} a={chart.campaign || chart.labels.map(() => null)} b={chart.flow || chart.labels.map(() => null)}
            colours={[BLUE, PINK]} names={['Campaigns', 'Flows']} fmt={n => money(n)} />}
      </section>
      <Channels ch={d.channels} />
    </div>

    <div className="es-grid">
      <Engagement campaigns={d.campaigns} />
      <TopCampaigns campaigns={d.campaigns} />
    </div>

    <Campaigns campaigns={d.campaigns} failed={!rep.campaigns} />
    <Flows flows={d.flows} failed={!rep.flows} />
  </>;
}

// value null: "Not available" (Klaviyo didn't provide it) unless `empty` says why there's nothing to show
function KCard({ k, label, tint, accent, value, fmt, c, cl, sub, spark, empty, tip }: { k: string; label: string; tint: string; accent: string; value: number | null; fmt: (n: number) => string; c: number | null; cl: string; sub?: string; spark?: (number | null)[] | null; empty?: string; tip?: string | null }) {
  if (value == null && empty) return <div className="pmetric" data-metric={k} style={{ ['--tint' as any]: tint, ['--accent' as any]: accent }}>
    <div className="pm-label"><span className="pm-dot" />{label}</div>
    <div className="pm-value"><span className="muted">—</span></div>
    <div className="pm-foot"><span className="chg none">{empty}</span></div>
  </div>;
  return <div className="pmetric" data-metric={k} style={{ ['--tint' as any]: tint, ['--accent' as any]: accent }}>
    <div className="pm-label"><span className="pm-dot" />{label}</div>
    <div className="pm-value">{value == null ? <span className="na" title="Klaviyo doesn’t return this for your account">Not available</span> : <RateTip tip={tip ?? null}><CountUp value={value} format={fmt} /></RateTip>}</div>
    {sub && <div className="tiny muted">{sub}</div>}
    <div className="pm-foot">{value == null ? <span className="chg none">Not reported by Klaviyo</span> : c == null ? <span className="chg none" title={cl}>No earlier data to compare</span>
      : <span className={'chg ' + (Math.abs(c) < 0.005 ? 'flat' : c > 0 ? 'up' : 'down')} title={cl}>{Math.abs(c) < 0.005 ? '→' : c > 0 ? '↑' : '↓'} {Math.abs(c * 100).toFixed(0)}%<span className="chg-vs"> vs previous</span></span>}
      {spark && <Sparkline values={spark} colour={accent} />}</div>
  </div>;
}

// daily points grouped into weeks when the range is long, so the chart stays readable
export function weekly(s: { labels: string[]; campaign: (number | null)[] | null; flow: (number | null)[] | null; interval?: string }) {
  if (!s || s.labels.length <= 49 || s.interval === 'weekly') return { ...s, weekly: s?.interval === 'weekly' };
  const labels: string[] = [], campaign: (number | null)[] = [], flow: (number | null)[] = [];
  for (let i = 0; i < s.labels.length; i += 7) {
    labels.push(s.labels[i]);
    const add = (xs: (number | null)[] | null) => { if (!xs) return null; const v = xs.slice(i, i + 7).filter((x): x is number => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) * 100) / 100 : null; };
    campaign.push(add(s.campaign)); flow.push(add(s.flow));
  }
  return { labels, campaign: s.campaign ? campaign : null, flow: s.flow ? flow : null, weekly: true };
}

function Channels({ ch }: { ch: any }) {
  const rows: [string, (x: any) => ReactNode, (x: any) => number | null][] = [
    ['Sent', x => x.sent == null ? '—' : int(x.sent), x => x.sent],
    ['Revenue', x => x.revenue == null ? '—' : money(x.revenue), x => x.revenue],
    ['Click rate', x => x.click_rate == null ? '—' : pct(x.click_rate), x => x.click_rate],
    ['Open rate', x => x.open_rate == null ? (x === ch.sms ? 'n/a for SMS' : '—') : pct(x.open_rate), x => x.open_rate],
  ];
  return <section className="rcard channels">
    <div className="rcard-head"><h3>Email versus SMS</h3><span className="tiny muted">Campaigns and single-channel flows</span></div>
    <div className="ch-grid">
      <span />
      <span className="chan-tag email">Email</span><span className="chan-tag sms">SMS</span>
      {rows.map(([name, show, val]) => { const e = val(ch.email), s = val(ch.sms), max = Math.max(e || 0, s || 0) || 1;
        return [<span key={name} className="ch-name small">{name}</span>,
          <span key={name + 'e'} className="ch-cell"><b className="num">{show(ch.email)}</b><span className="ch-bar"><i style={{ width: `${((e || 0) / max) * 100}%`, background: BLUE }} /></span></span>,
          <span key={name + 's'} className="ch-cell"><b className="num">{show(ch.sms)}</b><span className="ch-bar"><i style={{ width: `${((s || 0) / max) * 100}%`, background: PINK }} /></span></span>]; })}
    </div>
  </section>;
}

function Engagement({ campaigns }: { campaigns: any[] }) {
  const pts = [...campaigns].filter(c => c.channel === 'email' && c.send_time).sort((a, b) => a.send_time.localeCompare(b.send_time));
  return <section className="chart-card engagement" style={{ ['--tint' as any]: 'var(--sage-100)' }}>
    <div className="chart-head"><h3>Engagement by campaign</h3><span className="tiny muted">Email open and click rates, in the order they were sent</span></div>
    {pts.filter(c => c.open_rate != null).length < 2 ? <p className="chart-empty">Engagement trends show once two or more email campaigns have been reported in this range.</p> : <div className="eng-pair">
      <div><div className="tiny muted">Open rate</div><TrendChart label="Open rate by campaign" points={pts.map(c => ({ label: short(c.send_time), value: c.open_rate }))} colour={BLUE} fill="#97C2CC" fmt={n => pct(n, 0)} height={150} /></div>
      <div><div className="tiny muted">Click rate</div><TrendChart label="Click rate by campaign" points={pts.map(c => ({ label: short(c.send_time), value: c.click_rate }))} colour={PINK} fill="#F3C6D0" fmt={n => pct(n, 1)} height={150} /></div>
    </div>}
  </section>;
}

function TopCampaigns({ campaigns }: { campaigns: any[] }) {
  const list = campaigns.filter(c => c.revenue != null && c.revenue > 0).sort((a, b) => b.revenue - a.revenue).slice(0, 6);
  const max = list[0]?.revenue || 1;
  return <section className="rcard">
    <div className="rcard-head"><h3>Revenue by campaign</h3><span className="tiny muted">Klaviyo’s attribution</span></div>
    {!campaigns.some(c => c.revenue != null) ? <p className="chart-empty">Campaign revenue isn’t available from Klaviyo for this account.</p>
      : !list.length ? <p className="chart-empty">No campaign revenue in this range.</p>
      : <div className="cbars">{list.map(c => <div key={c.id} className="cbar-row">
        <div className="cbar-top"><span className="cbar-name"><span className={'chan-dot ' + c.channel} />{c.name}</span><b className="num">{money(c.revenue)}</b></div>
        <div className="cbar-track"><div className="cbar-fill" style={{ width: `${(c.revenue / max) * 100}%`, background: c.channel === 'sms' ? PINK : BLUE }} /></div>
      </div>)}</div>}
  </section>;
}

type SortKey = 'name' | 'channel' | 'send_time' | 'recipients' | 'open_rate' | 'click_rate' | 'revenue' | 'status';
function Campaigns({ campaigns, failed }: { campaigns: any[]; failed?: boolean }) {
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'send_time', dir: -1 });
  const [open, setOpen] = useState<any | null>(null);
  const list = useMemo(() => [...campaigns].sort((a, b) => {
    const x = a[sort.key], y = b[sort.key];
    if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
    return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y))) * sort.dir;
  }), [campaigns, sort]);
  const Th = ({ k, children, r }: { k: SortKey; children: ReactNode; r?: boolean }) => <th className={r ? 'r' : ''} aria-sort={sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
    <button className="th-sort" onClick={() => setSort({ key: k, dir: sort.key === k ? (sort.dir === 1 ? -1 : 1) : (k === 'name' || k === 'channel' || k === 'status' ? 1 : -1) })}>{children}{sort.key === k && (sort.dir === 1 ? I.up : I.down)}</button></th>;
  return <section className="rsec">
    <div className="rsec-head"><h2>Campaigns</h2><span className="small muted">Sent in this range. Click one for its full results.</span></div>
    <div className="card flush">{!list.length ? <p className="chart-empty" style={{ padding: 18 }}>{failed ? 'Campaign results couldn’t be loaded from Klaviyo just now (see the note above). Press Refresh to try again.' : 'No campaigns were sent in this range.'}</p> : <div className="table-wrap"><table className="t es-table">
      <thead><tr><Th k="name">Campaign</Th><Th k="channel">Type</Th><Th k="send_time">Sent</Th><Th k="recipients" r>Recipients</Th><Th k="open_rate" r>Open rate</Th><Th k="click_rate" r>Click rate</Th><Th k="revenue" r>Revenue</Th><Th k="status">Status</Th></tr></thead>
      <tbody>{list.map(c => <tr key={c.id} className="click" data-id={c.id} onClick={() => setOpen(c)}>
        <td><b>{c.name}</b></td><td><span className={'chan-tag ' + c.channel}>{c.channel === 'sms' ? 'SMS' : 'Email'}</span></td>
        <td className="nowrap small">{c.send_time ? fmtDate(c.send_time, true) : '–'}</td>
        <td className="r num">{c.recipients == null ? <span className="muted">—</span> : int(c.recipients)}</td>
        <td className="r num">{c.channel === 'sms' ? <span className="muted" title="SMS has no opens">n/a</span> : c.open_rate == null ? <span className="muted">—</span> : <RateTip tip={rateTip(c, 'open')}>{pct(c.open_rate)}</RateTip>}</td>
        <td className="r num">{c.click_rate == null ? <span className="muted">—</span> : <RateTip tip={rateTip(c, 'click')}>{pct(c.click_rate)}</RateTip>}</td>
        <td className="r num">{c.revenue == null ? <span className="muted" title="Not available from Klaviyo">—</span> : money(c.revenue, 2)}</td>
        <td><Status v={String(c.status || '').toLowerCase() || null} /></td>
      </tr>)}</tbody></table></div>}</div>
    {open && <CampaignDetail c={open} onClose={() => setOpen(null)} />}
  </section>;
}

function CampaignDetail({ c, onClose }: { c: any; onClose: () => void }) {
  const fig = (label: string, v: ReactNode, note?: string) => <div className="fig"><span className="tiny muted">{label}</span><b className="num">{v}</b>{note && <span className="tiny muted">{note}</span>}</div>;
  const na = <span className="na">Not available</span>;
  return <div className="modal-scrim" onClick={onClose}><div className="modal campaign-detail" role="dialog" aria-label={c.name} onClick={e => e.stopPropagation()}>
    <div className="row"><span className={'chan-tag ' + c.channel}>{c.channel === 'sms' ? 'SMS' : 'Email'}</span><Status v={String(c.status || '').toLowerCase() || null} /><span className="spacer" /><button className="icon-btn" aria-label="Close" onClick={onClose}>{I.x}</button></div>
    <h2>{c.name}</h2>
    <p className="small muted" style={{ marginTop: 2 }}>{c.send_time ? `Sent ${fmtDate(c.send_time, true)}` : 'Not sent'}</p>
    {!c.reported && <div className="notice small">Klaviyo hasn’t reported on this campaign for these dates.</div>}
    <div className="detail-figs">
      {fig('Recipients', c.recipients == null ? na : int(c.recipients))}
      {fig('Delivered', c.delivered == null ? na : int(c.delivered))}
      {fig('Open rate', c.channel === 'sms' ? 'n/a' : c.open_rate == null ? na : pct(c.open_rate), c.channel === 'sms' ? 'SMS has no opens' : c.opens != null ? `${int(c.opens)} unique opens` : undefined)}
      {fig('Click rate', c.click_rate == null ? na : pct(c.click_rate), c.clicks != null ? `${int(c.clicks)} unique clicks` : undefined)}
      {fig('Conversions', c.conversions == null ? na : int(c.conversions))}
      {fig('Revenue', c.revenue == null ? na : money(c.revenue, 2), 'Klaviyo’s attribution')}
      {fig('Unsubscribe rate', c.unsubscribe_rate == null ? na : pct(c.unsubscribe_rate, 2))}
      {fig('Revenue per recipient', c.revenue != null && c.recipients ? money(c.revenue / c.recipients, 2) : na)}
    </div>
  </div></div>;
}

function Flows({ flows, failed }: { flows: any[]; failed?: boolean }) {
  return <section className="rsec">
    <div className="rsec-head"><h2>Automated flows</h2><span className="small muted">Welcome series, abandoned checkout and the rest, in this range</span></div>
    {!flows.length ? <div className="card"><p className="chart-empty">{failed ? 'Flow results couldn’t be loaded from Klaviyo just now (see the note above). Press Refresh to try again.' : 'No flow activity in this range.'}</p></div> : <div className="flow-grid">{flows.map(f =>
      <article key={f.id} className={'flow-card' + (f.flag ? ' ' + f.flag : '')} data-id={f.id}>
        <div className="row nowrap" style={{ gap: 8 }}>
          <b className="flow-name">{f.name}</b><span className="spacer" />
          {f.status && <Status v={String(f.status).toLowerCase()} />}
        </div>
        {f.flag && <div className={'flow-flag ' + f.flag}>{f.flag === 'top' ? '★ Top earner' : '! Needs attention'}<span>{f.reason}</span></div>}
        <div className="flow-figs">
          <div><span className="tiny muted">Revenue</span><b className="num">{f.revenue == null ? '—' : money(f.revenue)}</b></div>
          <div><span className="tiny muted">Recipients</span><b className="num">{f.recipients == null ? '—' : int(f.recipients)}</b></div>
          <div><span className="tiny muted">Open rate</span><b className="num">{f.open_rate == null ? '—' : <RateTip tip={rateTip(f, 'open')}>{pct(f.open_rate)}</RateTip>}</b></div>
          <div><span className="tiny muted">Click rate</span><b className="num">{f.click_rate == null ? '—' : <RateTip tip={rateTip(f, 'click')}>{pct(f.click_rate)}</RateTip>}</b></div>
        </div>
        {f.trigger && <div className="tiny muted">{optionLabel(String(f.trigger).toLowerCase())} trigger · {f.channels.map((x: string) => x === 'sms' ? 'SMS' : 'Email').join(' & ')}</div>}
      </article>)}</div>}
  </section>;
}
