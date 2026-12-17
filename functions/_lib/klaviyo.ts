// Email & SMS performance from Klaviyo's Reporting API, for any date range, with the period before it.
// Klaviyo's report endpoints are tightly rate-limited, so one request covers both periods: a campaign
// values report (each campaign falls in a period by its send date) and a flow series report (each day
// falls in a period). Rates are worked out from counts, the way Klaviyo defines them (unique opens or
// clicks ÷ delivered). A statistic Klaviyo refuses is dropped and listed as unavailable with its reason;
// nothing is replaced with a guess. When Klaviyo answers and there simply were no sends, the counts are 0.
//
// Klaviyo's report requests must group by the message as well as the campaign or flow
// (campaign_id + campaign_message_id, flow_id + flow_message_id), and must name a conversion metric even
// when no revenue is asked for. Results come back per message and are added up per campaign or flow here.
// Campaigns and flows are fetched independently: if one fails, the other still shows.
import { cached, type Env } from './core';
import { NO_VALUES, kfetch, klaviyoConfigured, klaviyoMetrics, revenueMetrics, setMetricVerdict } from './integrations';

const DAY = 86400000;
const COUNTS = ['recipients', 'delivered', 'opens_unique', 'clicks_unique', 'unsubscribes'];
const CONVERSIONS = ['conversions', 'conversion_value'];

export type Unavailable = { what: string; reason: string };
type Stats = Record<string, number | null>;

const key = (d: Date) => d.toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = (xs: (number | null | undefined)[]) => { const v = xs.filter((x): x is number => typeof x === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) : null; };
const ratio = (a: number | null, b: number | null) => (a != null && b ? a / b : null);
// a total Klaviyo reported on: no rows means nothing happened, so 0 rather than unknown
const total = (ok: boolean, xs: (number | null | undefined)[]) => ok ? sum(xs) ?? 0 : null;

export const CAMPAIGN_GROUPING = ['campaign_id', 'campaign_message_id', 'send_channel'];
export const FLOW_GROUPING = ['flow_id', 'flow_message_id', 'send_channel'];
// Klaviyo's reporting timeframe can be at most a year
const MAX_REPORT_DAYS = 365;
const friendly = (msg: string) => /\b429\b|rate limit|throttl/i.test(msg) ? 'Klaviyo’s reporting limit was reached. Press Refresh in a minute.'
  : /401|403|permission|scope|not authorized|forbidden/i.test(msg) ? 'The Klaviyo key can’t read reports. Give it read access to Campaigns, Flows and Metrics in Klaviyo, then save it again in Settings.'
  : msg.replace(/^Klaviyo:\s*/, '');

// Klaviyo's report endpoints allow about one request a second and a few a minute, so requests go one at a
// time, a retry waits a moment, and a short "retry after" from Klaviyo is honoured once.
export const pause = { ms: 1100 };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function post(env: Env, path: string, body: unknown) {
  try { return await kfetch(env, path, body); }
  catch (e: any) {
    const wait = e?.status === 429 ? (e.retryAfter ?? 2) : null;
    if (wait == null || wait > 8) throw e;
    await sleep(wait * 1000 + 250);
    return kfetch(env, path, body);
  }
}

// a report request; a statistic Klaviyo names in an error is dropped and the request retried.
// A conversion metric Klaviyo can't report revenue for is thrown back to the caller, which tries another.
async function report(env: Env, path: string, attributes: Record<string, any>, stats: string[], unavailable: Unavailable[], label: string) {
  let left = [...stats];
  for (let attempt = 0; attempt < 3 && left.length; attempt++) {
    if (attempt) await sleep(pause.ms);
    try {
      return { body: await post(env, path, { data: { type: path.includes('flow') ? 'flow-series-report' : 'campaign-values-report', attributes: { ...attributes, statistics: left } } }), stats: left };
    } catch (e: any) {
      const msg = String(e.message || e);
      if (e?.status === 429 || /rate limit|throttl/i.test(msg) || NO_VALUES.test(msg)) throw e;
      const drop = left.filter(s => new RegExp(`\\b${s}\\b`).test(msg));
      if (!drop.length) throw e;
      for (const s of drop) unavailable.push({ what: `${label}: ${s.replace(/_/g, ' ')}`, reason: friendly(msg) });
      left = left.filter(s => !drop.includes(s));
    }
  }
  throw new Error(`Klaviyo returned no ${label.toLowerCase()} statistics.`);
}
// a section that fails is listed and left empty; the rest of the page carries on
async function section<T>(what: string, unavailable: Unavailable[], fn: () => Promise<T>): Promise<T | null> {
  try { return await fn(); }
  catch (e: any) { unavailable.push({ what, reason: friendly(String(e?.message || e)) }); return null; }
}

// campaigns, newest first, until they're older than the window (a few pages at most)
async function listCampaigns(env: Env, since: Date) {
  const out: any[] = [];
  for (const channel of ['email', 'sms']) {
    let url: string | null = `/campaigns/?filter=${encodeURIComponent(`equals(messages.channel,'${channel}')`)}&sort=-scheduled_at`;
    for (let page = 0; url && page < 4; page++) {
      const j: any = await kfetch(env, url).catch((e: any) => { if (channel === 'sms') return { data: [] }; throw e; });
      for (const c of j.data || []) out.push({ ...c, channel });
      const last = j.data?.[j.data.length - 1]?.attributes;
      const lastTime = last?.send_time || last?.scheduled_at;
      url = j.links?.next && lastTime && new Date(lastTime) >= since ? String(j.links.next).replace('https://a.klaviyo.com/api', '') : null;
    }
  }
  return out;
}

async function listFlows(env: Env) {
  const out: any[] = [];
  let url: string | null = '/flows/';
  for (let page = 0; url && page < 3; page++) {
    const j: any = await kfetch(env, url);
    out.push(...(j.data || []));
    url = j.links?.next ? String(j.links.next).replace('https://a.klaviyo.com/api', '') : null;
  }
  return out;
}

export function emailBounds(from: string, to: string) {
  const start = new Date(from + 'T00:00:00Z'), end = new Date(new Date(to + 'T00:00:00Z').getTime() + DAY);
  const days = Math.round((end.getTime() - start.getTime()) / DAY);
  const prevStart = new Date(start.getTime() - days * DAY);
  return { start, end, days, prevStart };
}

// the email and SMS picture for a range, with the period before it for comparison
export async function emailSmsReport(env: Env, from: string, to: string, force = false) {
  if (!klaviyoConfigured(env)) return { connected: false };
  // a full answer is kept for 3 hours (Klaviyo's report limits are tight); a partly failed one for 5 minutes
  return cached(env, `klaviyo:report:${from}:${to}`, (v: any) => v.partial ? 300 : 3 * 3600, async () => {
    const { start, end, days } = emailBounds(from, to);
    // one request covers this period and the one before, as long as that fits in Klaviyo's one-year limit
    const compare = days * 2 <= MAX_REPORT_DAYS;
    const prevStart = compare ? emailBounds(from, to).prevStart : start;
    const unavailable: Unavailable[] = [];
    const metrics = await section('Klaviyo metrics', unavailable, () => klaviyoMetrics(env)) || { placed: [] as string[], other: '' };
    const candidates = metrics.placed.length ? await revenueMetrics(env).catch(() => metrics.placed) : [];
    const timeframe = { start: prevStart.toISOString(), end: end.toISOString() };
    const interval = (end.getTime() - prevStart.getTime()) / DAY <= 200 ? 'daily' : 'weekly';
    const none = { body: { data: { attributes: { results: [], date_times: [] } } }, stats: COUNTS };

    // The conversion metric: the first Placed Order metric Klaviyo will report revenue against. If none will,
    // counts are still reported (against any metric Klaviyo accepts) and revenue is marked unavailable.
    let revenueMetric = '', countsMetric = '', refused = '';
    const withMetric = async (path: string, attrs: Record<string, any>, label: string) => {
      const run = (id: string, stats: string[]) => report(env, path, { ...attrs, conversion_metric_id: id }, stats, unavailable, label);
      if (revenueMetric) return run(revenueMetric, [...COUNTS, ...CONVERSIONS]);
      if (!countsMetric) for (const id of candidates.slice(0, 3)) {
        try { const r = await run(id, [...COUNTS, ...CONVERSIONS]); revenueMetric = id; await setMetricVerdict(env, id, true); return r; }
        catch (e: any) {
          const msg = String(e?.message || e);
          if (!NO_VALUES.test(msg)) throw e;
          refused = msg.replace(/^Klaviyo:\s*/, ''); await setMetricVerdict(env, id, false); await sleep(pause.ms);
        }
      }
      const fallbacks = countsMetric ? [countsMetric] : [...new Set([...metrics.placed, metrics.other].filter(Boolean))].slice(0, 2);
      let last: any = null;
      for (const id of fallbacks) {
        try { const r = await run(id, COUNTS); countsMetric = id; return r; }
        catch (e: any) { last = e; if (!NO_VALUES.test(String(e?.message || e))) throw e; await sleep(pause.ms); }
      }
      throw last || new Error('Klaviyo has no metric to report against yet.');
    };

    // without any metric at all the account has never sent or tracked anything: nothing to report yet.
    // The two lists go alongside; the two reports go one after the other (campaigns first settle the metric).
    const anyMetric = metrics.placed.length || metrics.other;
    const lists = Promise.all([section('Campaign list', unavailable, () => listCampaigns(env, prevStart)), section('Flow names', unavailable, () => listFlows(env))]);
    const campRes = anyMetric ? await section('Campaign performance', unavailable, () => withMetric('/campaign-values-reports/', { timeframe, group_by: CAMPAIGN_GROUPING }, 'Campaigns')) : none;
    const flowRes = anyMetric ? await section('Flow performance', unavailable, () => withMetric('/flow-series-reports/', { timeframe, interval, group_by: FLOW_GROUPING }, 'Flows')) : none;
    const [campaignList, flowList] = await lists;
    if (!metrics.placed.length) unavailable.unshift({ what: 'Revenue and conversions', reason: 'Klaviyo has no “Placed Order” metric yet (it appears once a store order reaches Klaviyo), so revenue can’t be attributed to emails or texts.' });
    else if (!revenueMetric && refused) unavailable.unshift({ what: 'Revenue and conversions', reason: `Klaviyo won’t report revenue against the “Placed Order” metric in this account (“${refused}”). In Klaviyo, check that the Shopify integration is connected and syncing orders. Everything else is shown.` });
    const campOk = !!campRes, flowOk = !!flowRes;
    const camp = campRes || { body: {} as any, stats: [] as string[] }, flow = flowRes || { body: {} as any, stats: [] as string[] };
    const has = (stats: string[], k: string) => stats.includes(k);

    // ── campaigns: one row each, placed in a period by its send date
    const statsByCampaign = new Map<string, { channel: string; s: Stats }>();
    for (const r of camp.body.data?.attributes?.results || []) {
      const id = r.groupings?.campaign_id; if (!id) continue;
      const prev = statsByCampaign.get(id);
      const s: Stats = {};
      for (const k of camp.stats) s[k] = typeof r.statistics?.[k] === 'number' ? r.statistics[k] : null;
      if (prev) for (const k of camp.stats) s[k] = sum([prev.s[k], s[k]]);
      statsByCampaign.set(id, { channel: r.groupings.send_channel || prev?.channel || 'email', s });
    }
    const campaigns = (campaignList || []).map(c => {
      const a = c.attributes || {}, when = a.send_time || a.scheduled_at || null, st = statsByCampaign.get(c.id);
      const s = st?.s || {}, channel = st?.channel || c.channel;
      return {
        id: c.id, name: a.name || 'Campaign', channel, status: a.status || null, send_time: when,
        // reported but not in the results: Klaviyo had nothing for it (e.g. still sending), so 0
        recipients: campOk ? s.recipients ?? 0 : null, delivered: campOk ? s.delivered ?? 0 : null,
        open_rate: channel === 'sms' || !has(camp.stats, 'opens_unique') ? null : ratio(s.opens_unique ?? null, s.delivered ?? null),
        click_rate: has(camp.stats, 'clicks_unique') || has(flow.stats, 'clicks_unique') ? ratio(s.clicks_unique ?? null, s.delivered ?? null) : null,
        unsubscribe_rate: has(camp.stats, 'unsubscribes') ? ratio(s.unsubscribes ?? null, s.delivered ?? null) : null,
        conversions: has(camp.stats, 'conversions') ? s.conversions ?? null : null,
        revenue: has(camp.stats, 'conversion_value') ? r2(s.conversion_value ?? 0) : null,
        opens: s.opens_unique ?? null, clicks: s.clicks_unique ?? null,
        reported: !!st,
      };
    }).filter(c => c.send_time && new Date(c.send_time) >= prevStart && new Date(c.send_time) < end);
    const inPeriod = (t: string, a: Date, b: Date) => { const d = new Date(t); return d >= a && d < b; };
    const curCampaigns = campaigns.filter(c => inPeriod(c.send_time!, start, end)), prevCampaigns = campaigns.filter(c => inPeriod(c.send_time!, prevStart, start));

    // ── flows: daily (or weekly) series, summed per period
    const dates: string[] = (flow.body.data?.attributes?.date_times || []).map((d: string) => d);
    const names = new Map((flowList || []).map((f: any) => [f.id, f.attributes || {}]));
    const perFlow = new Map<string, { channel: Set<string>; cur: Stats; prev: Stats; series: Record<string, (number | null)[]> }>();
    for (const r of flow.body.data?.attributes?.results || []) {
      const id = r.groupings?.flow_id; if (!id) continue;
      const f = perFlow.get(id) || { channel: new Set<string>(), cur: {}, prev: {}, series: {} };
      f.channel.add(r.groupings.send_channel || 'email');
      for (const k of flow.stats) {
        const vals: (number | null)[] = (r.statistics?.[k] || []).map((v: any) => typeof v === 'number' ? v : null);
        const cur = vals.filter((_, i) => dates[i] && new Date(dates[i]) >= start), prev = vals.filter((_, i) => dates[i] && new Date(dates[i]) < start);
        // opens only count for email
        const isOpen = k === 'opens_unique' && r.groupings.send_channel === 'sms';
        f.cur[k] = isOpen ? f.cur[k] ?? null : sum([f.cur[k], sum(cur)]);
        f.prev[k] = isOpen ? f.prev[k] ?? null : sum([f.prev[k], sum(prev)]);
        if (k === 'delivered' && r.groupings.send_channel !== 'sms') { f.cur.email_delivered = sum([f.cur.email_delivered, sum(cur)]); f.prev.email_delivered = sum([f.prev.email_delivered, sum(prev)]); }
        f.series[k] = vals.map((v, i) => (f.series[k]?.[i] ?? null) == null ? v : v == null ? f.series[k][i] : (f.series[k][i] as number) + v);
      }
      perFlow.set(id, f);
    }
    const flows = [...perFlow.entries()].map(([id, f]) => {
      const meta: any = names.get(id) || {};
      const s = f.cur;
      return {
        id, name: meta.name || 'Flow', status: meta.status || null, trigger: meta.trigger_type || null, channels: [...f.channel],
        recipients: s.recipients ?? null, delivered: s.delivered ?? null, email_delivered: f.channel.has('email') ? s.email_delivered ?? null : null,
        // the counts behind the rates, for the hover on open and click rate
        opens: f.channel.has('email') && has(flow.stats, 'opens_unique') ? s.opens_unique ?? null : null, clicks: has(flow.stats, 'clicks_unique') ? s.clicks_unique ?? null : null,
        open_rate: f.channel.has('email') && has(flow.stats, 'opens_unique') ? ratio(s.opens_unique ?? null, s.email_delivered ?? null) : null,
        click_rate: has(flow.stats, 'clicks_unique') ? ratio(s.clicks_unique ?? null, s.delivered ?? null) : null,
        unsubscribe_rate: has(flow.stats, 'unsubscribes') ? ratio(s.unsubscribes ?? null, s.delivered ?? null) : null,
        conversions: has(flow.stats, 'conversions') ? s.conversions ?? null : null,
        revenue: has(flow.stats, 'conversion_value') ? (s.conversion_value != null ? r2(s.conversion_value) : null) : null,
        previous_revenue: has(flow.stats, 'conversion_value') ? f.prev.conversion_value ?? null : null,
        flag: null as null | 'top' | 'attention', reason: null as string | null,
      };
    }).filter(f => (f.recipients || 0) > 0 || (f.revenue || 0) > 0).sort((a, b) => (b.revenue ?? -1) - (a.revenue ?? -1) || (b.recipients ?? 0) - (a.recipients ?? 0));
    flagFlows(flows);

    // ── totals for this period and the one before
    const totals = (cs: typeof campaigns, fl: { s: Stats; channels: string[] }[]) => {
      const camRev = total(has(camp.stats, 'conversion_value'), cs.map(c => c.revenue));
      const flowRev = total(has(flow.stats, 'conversion_value'), fl.map(f => f.s.conversion_value));
      const emailCs = cs.filter(c => c.channel === 'email');
      const emailFl = fl.filter(f => f.channels.includes('email'));
      const delivered = sum([...cs.map(c => c.delivered), ...fl.map(f => f.s.delivered ?? null)]);
      const emailDelivered = sum([...emailCs.map(c => c.delivered), ...emailFl.map(f => f.s.email_delivered ?? null)]);
      return {
        revenue: camRev == null && flowRev == null ? null : r2((camRev || 0) + (flowRev || 0)),
        campaign_revenue: camRev == null ? null : r2(camRev), flow_revenue: flowRev == null ? null : r2(flowRev),
        sent: total(campOk || flowOk, [...cs.map(c => c.recipients), ...fl.map(f => f.s.recipients ?? null)]),
        delivered: total(campOk || flowOk, [delivered]),
        open_rate: has(camp.stats, 'opens_unique') || has(flow.stats, 'opens_unique') ? ratio(sum([...emailCs.map(c => c.opens), ...emailFl.map(f => f.s.opens_unique ?? null)]), emailDelivered) : null,
        click_rate: has(camp.stats, 'clicks_unique') ? ratio(sum([...cs.map(c => c.clicks), ...fl.map(f => f.s.clicks_unique ?? null)]), delivered) : null,
        // the counts behind the rates: who received it and who acted
        email_delivered: total(campOk || flowOk, [emailDelivered]),
        opens: has(camp.stats, 'opens_unique') || has(flow.stats, 'opens_unique') ? sum([...emailCs.map(c => c.opens), ...emailFl.map(f => f.s.opens_unique ?? null)]) ?? 0 : null,
        clicks: has(camp.stats, 'clicks_unique') ? sum([...cs.map(c => c.clicks), ...fl.map(f => f.s.clicks_unique ?? null)]) ?? 0 : null,
      };
    };
    const flowCur = [...perFlow.values()].map(f => ({ s: f.cur, channels: [...f.channel] })), flowPrev = [...perFlow.values()].map(f => ({ s: f.prev, channels: [...f.channel] }));
    const now = totals(curCampaigns, flowCur), before = totals(prevCampaigns, flowPrev);

    // ── revenue over time: flow revenue per day or week, campaign revenue on the day each was sent
    const curIdx = dates.map((d, i) => [d, i] as const).filter(([d]) => new Date(d) >= start);
    const bucketOf = (t: string) => { let k = -1; curIdx.forEach(([d], j) => { if (new Date(d) <= new Date(t)) k = j; }); return k; };
    const flowSeries = curIdx.map(([, i]) => sum([...perFlow.values()].map(f => f.series.conversion_value?.[i] ?? null)));
    const campSeries = curIdx.map(() => 0 as number | null);
    for (const c of curCampaigns) { const b = bucketOf(c.send_time!); if (b >= 0 && c.revenue != null) campSeries[b] = (campSeries[b] || 0) + c.revenue; }
    const series = { labels: curIdx.map(([d]) => key(new Date(d))), interval, campaign: has(camp.stats, 'conversion_value') ? campSeries.map(v => v == null ? null : r2(v)) : null,
      flow: has(flow.stats, 'conversion_value') ? flowSeries.map(v => v == null ? null : r2(v)) : null };

    // ── email versus SMS
    const channel = (ch: string) => {
      const cs = curCampaigns.filter(c => c.channel === ch);
      const fl = [...perFlow.entries()].filter(([, f]) => f.channel.has(ch) && f.channel.size === 1).map(([, f]) => f.cur);
      const delivered = sum([...cs.map(c => c.delivered), ...fl.map(f => f.delivered ?? null)]);
      return {
        sent: total(campOk || flowOk, [...cs.map(c => c.recipients), ...fl.map(f => f.recipients ?? null)]),
        revenue: total(has(camp.stats, 'conversion_value') || has(flow.stats, 'conversion_value'), [...cs.map(c => c.revenue), ...fl.map(f => f.conversion_value ?? null)]),
        click_rate: ratio(sum([...cs.map(c => c.clicks), ...fl.map(f => f.clicks_unique ?? null)]), delivered),
        open_rate: ch === 'sms' ? null : ratio(sum([...cs.map(c => c.opens), ...fl.map(f => f.opens_unique ?? null)]), delivered),
        campaigns: cs.length,
      };
    };

    return {
      connected: true, from, to, days, previous_from: key(emailBounds(from, to).prevStart), previous_to: key(new Date(start.getTime() - DAY)),
      // what Klaviyo answered for, so an empty account reads as "nothing sent yet" rather than "unavailable"
      reported: { campaigns: campOk, flows: flowOk, revenue: !!revenueMetric && (has(camp.stats, 'conversion_value') || has(flow.stats, 'conversion_value')) },
      partial: !campOk || !flowOk || !campaignList,
      totals: now, previous: before,
      // comparisons only when Klaviyo reported on the earlier period too
      comparable: compare && (prevCampaigns.some(c => c.reported) || flowPrev.some(f => (f.s.recipients || 0) > 0)),
      series, channels: { email: channel('email'), sms: channel('sms') },
      campaigns: curCampaigns.sort((a, b) => String(b.send_time).localeCompare(String(a.send_time))),
      flows, unavailable,
    };
  }, force);
}

// the flows worth celebrating, and the ones that may need a look
export function flagFlows(flows: { revenue: number | null; delivered: number | null; click_rate: number | null; unsubscribe_rate: number | null; flag: any; reason: string | null }[]) {
  const withRevenue = flows.filter(f => (f.revenue || 0) > 0).sort((a, b) => b.revenue! - a.revenue!);
  for (const f of withRevenue.slice(0, 3)) { f.flag = 'top'; f.reason = 'One of your highest-earning flows'; }
  const rated = flows.filter(f => (f.delivered || 0) >= 100 && f.click_rate != null);
  const avgClick = rated.length ? rated.reduce((a, f) => a + f.click_rate!, 0) / rated.length : null;
  const unsubs = flows.filter(f => (f.delivered || 0) >= 100 && f.unsubscribe_rate != null);
  const avgUnsub = unsubs.length ? unsubs.reduce((a, f) => a + f.unsubscribe_rate!, 0) / unsubs.length : null;
  for (const f of flows) {
    if (f.flag || (f.delivered || 0) < 100) continue;
    if (avgUnsub != null && f.unsubscribe_rate != null && f.unsubscribe_rate > Math.max(0.005, avgUnsub * 2)) { f.flag = 'attention'; f.reason = 'Unsubscribes are high compared with your other flows'; }
    else if (avgClick != null && rated.length >= 3 && f.click_rate != null && f.click_rate < avgClick * 0.5) { f.flag = 'attention'; f.reason = 'Clicks are low compared with your other flows'; }
  }
  return flows;
}
