// Email & SMS: Klaviyo's Reporting API, faked. One campaign report and one flow series cover the chosen dates
// and the period before; refused statistics are dropped and listed, never shown as zeros.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../functions/_lib/core';
import { emailBounds, flagFlows, pause } from '../functions/_lib/klaviyo';
import { weekly } from '../src/pages/EmailSms';
import { call, makeUser, startEnv } from './helpers';

const realFetch = globalThis.fetch;
const DAY = 86400000;
const day = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
const at = (n: number) => new Date(Date.now() - n * DAY).toISOString();
let refuse: string[] = [];
// 'normal': a sending account; 'new': no Placed Order metric, nothing sent; 'quiet': a store that hasn't sent yet;
// 'campaignsDown': the campaign report fails
// 'noValues': the only Placed Order metric is one Klaviyo won't report revenue against
let mode: 'normal' | 'new' | 'quiet' | 'campaignsDown' | 'noValues' = 'normal';
// Klaviyo's burst limit on report endpoints (one a second; shortened here), and a one-off 429 with Retry-After
const BURST_MS = 40;
const lastReport: Record<string, number> = {};
let throttleOnce = false;
const PLACED_API = { id: 'M2', attributes: { name: 'Placed Order', integration: { key: 'api', name: 'API', category: 'API' } } };
const PLACED_SHOPIFY = { id: 'M1', attributes: { name: 'Placed Order', integration: { key: 'shopify', name: 'Shopify', category: 'eCommerce' } } };
const seen: { path: string; body: any }[] = [];
const reply = (body: any, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function fakeKlaviyo(input: RequestInfo | URL, init?: RequestInit) {
  const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (u.hostname !== 'a.klaviyo.com') return realFetch(input as any, init);
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  seen.push({ path: u.pathname, body });
  const p = u.pathname;
  if (p === '/api/metrics/') return reply({ data: mode === 'new' ? [{ id: 'M9', attributes: { name: 'Subscribed to List' } }]
    : mode === 'noValues' ? [{ id: 'M0', attributes: { name: 'Opened Email' } }, PLACED_API]
    // the API's Placed Order is listed first: it must not be the one picked
    : [{ id: 'M0', attributes: { name: 'Opened Email' } }, PLACED_API, PLACED_SHOPIFY] });
  if ((mode === 'new' || mode === 'quiet') && (p === '/api/campaigns/' || p === '/api/flows/')) return reply({ data: [] });
  // the rules Klaviyo's reporting API enforces
  if (p.endsWith('-reports/')) {
    const a = body?.data?.attributes || {};
    const need = p.includes('flow') ? ['flow_id', 'flow_message_id'] : ['campaign_id', 'campaign_message_id'];
    const missing = a.group_by ? need.find(g => !a.group_by.includes(g)) : null;
    if (missing) return reply({ errors: [{ detail: `Grouping by ${missing} is required` }] }, 400);
    if (!a.conversion_metric_id) return reply({ errors: [{ detail: 'conversion_metric_id is required' }] }, 400);
    const t = Date.now();
    if (t - (lastReport[p] || 0) < BURST_MS) return reply({ errors: [{ detail: 'Request was throttled.' }] }, 429);
    lastReport[p] = t;
    if (throttleOnce) { throttleOnce = false; return new Response(JSON.stringify({ errors: [{ detail: 'Request was throttled.' }] }), { status: 429, headers: { 'retry-after': '0' } }); }
    const wantsValues = (a.statistics || []).some((x: string) => x.startsWith('conversion'));
    if (a.conversion_metric_id === 'M2' && wantsValues) return reply({ errors: [{ detail: 'Passed in conversion metric does not support querying for values data' }] }, 400);
    if (a.timeframe?.start && (new Date(a.timeframe.end).getTime() - new Date(a.timeframe.start).getTime()) / DAY > 365) return reply({ errors: [{ detail: 'Timeframe must be 1 year or less' }] }, 400);
    if (mode === 'campaignsDown' && p.includes('campaign')) return reply({ errors: [{ detail: 'Internal error' }] }, 500);
    if (mode === 'new' || mode === 'quiet') return reply({ data: { attributes: { results: [], date_times: [] } } });
  }
  if (p === '/api/campaigns/') {
    const sms = (u.searchParams.get('filter') || '').includes('sms');
    return reply({ data: sms ? [{ id: 'S1', attributes: { name: 'Flash sale text', status: 'Sent', send_time: at(3) } }]
      : [{ id: 'E1', attributes: { name: 'December launch', status: 'Sent', send_time: at(2) } }, { id: 'E2', attributes: { name: 'Gift guide', status: 'Sent', send_time: at(10) } },
         { id: 'E0', attributes: { name: 'Last month', status: 'Sent', send_time: at(40) } }, { id: 'EX', attributes: { name: 'Ancient', status: 'Sent', send_time: at(400) } }] });
  }
  if (p === '/api/flows/') return reply({ data: [{ id: 'F1', attributes: { name: 'Welcome series', status: 'live', trigger_type: 'Added to List' } },
    { id: 'F2', attributes: { name: 'Abandoned checkout', status: 'live', trigger_type: 'Metric' } }, { id: 'F3', attributes: { name: 'Browse abandon', status: 'live', trigger_type: 'Metric' } }] });
  const stats: string[] = body?.data?.attributes?.statistics || [];
  const bad = stats.filter(s => refuse.includes(s));
  if (bad.length) return reply({ errors: [{ detail: `'${bad[0]}' is not a valid statistic for this report` }] }, 400);
  if (p === '/api/campaign-values-reports/') {
    const row = (id: string, ch: string, s: Record<string, number>, msg = id + 'm') => ({ groupings: { campaign_id: id, campaign_message_id: msg, send_channel: ch }, statistics: Object.fromEntries(stats.map(k => [k, s[k] ?? 0])) });
    return reply({ data: { attributes: { results: [
      // E1 went out as two messages (an A/B test): Klaviyo reports each one
      row('E1', 'email', { recipients: 600, delivered: 580, opens_unique: 290, clicks_unique: 29, unsubscribes: 1, conversions: 6, conversion_value: 300 }, 'E1a'),
      row('E1', 'email', { recipients: 400, delivered: 400, opens_unique: 200, clicks_unique: 20, unsubscribes: 1, conversions: 4, conversion_value: 200 }, 'E1b'),
      row('E2', 'email', { recipients: 800, delivered: 800, opens_unique: 320, clicks_unique: 24, unsubscribes: 1, conversions: 4, conversion_value: 200 }),
      row('S1', 'sms', { recipients: 300, delivered: 290, opens_unique: 0, clicks_unique: 29, unsubscribes: 3, conversions: 3, conversion_value: 150 }),
      row('E0', 'email', { recipients: 900, delivered: 900, opens_unique: 300, clicks_unique: 20, unsubscribes: 1, conversions: 5, conversion_value: 400 }),
    ] } } });
  }
  if (p === '/api/flow-series-reports/') {
    const { start, end } = body.data.attributes.timeframe;
    const dates: string[] = []; for (let t = new Date(start).getTime(); t < new Date(end).getTime(); t += DAY) dates.push(new Date(t).toISOString());
    const per = (s: Record<string, number>) => Object.fromEntries(stats.map(k => [k, dates.map(() => s[k] ?? 0)]));
    return reply({ data: { attributes: { date_times: dates, results: [
      // the welcome series has two emails, reported separately
      { groupings: { flow_id: 'F1', flow_message_id: 'F1a', send_channel: 'email' }, statistics: per({ recipients: 6, delivered: 6, opens_unique: 4, clicks_unique: 1, unsubscribes: 0, conversions: 1, conversion_value: 12 }) },
      { groupings: { flow_id: 'F1', flow_message_id: 'F1b', send_channel: 'email' }, statistics: per({ recipients: 4, delivered: 4, opens_unique: 2, clicks_unique: 1, unsubscribes: 0, conversions: 0, conversion_value: 8 }) },
      { groupings: { flow_id: 'F2', send_channel: 'email' }, statistics: per({ recipients: 5, delivered: 5, opens_unique: 3, clicks_unique: 1, unsubscribes: 0, conversions: 1, conversion_value: 30 }) },
      { groupings: { flow_id: 'F3', send_channel: 'email' }, statistics: per({ recipients: 8, delivered: 8, opens_unique: 2, clicks_unique: 0, unsubscribes: 1, conversions: 0, conversion_value: 0 }) },
    ] } } });
  }
  if (p === '/api/flow-values-reports/') return reply({ data: { attributes: { results: [
    { groupings: { flow_id: 'F1', flow_message_id: 'F1a', send_channel: 'email' }, statistics: { recipients: 60, conversion_value: 120, conversions: 2, open_rate: .5, click_rate: .1, unsubscribe_rate: 0 } },
    { groupings: { flow_id: 'F1', flow_message_id: 'F1b', send_channel: 'email' }, statistics: { recipients: 40, conversion_value: 80, conversions: 1, open_rate: .4, click_rate: .1, unsubscribe_rate: 0 } },
  ] } } });
  return reply({ errors: [{ detail: 'not faked ' + p }] }, 404);
}

describe('Email & SMS logic', () => {
  it('the previous period is the same length, just before', () => {
    const b = emailBounds('2026-12-01', '2026-12-10');
    expect(b.days).toBe(10);
    expect(b.prevStart.toISOString().slice(0, 10)).toBe('2026-11-21');
  });
  it('long ranges chart by week', () => {
    const labels = Array.from({ length: 60 }, (_, i) => `d${i}`);
    const w = weekly({ labels, campaign: labels.map(() => 1), flow: labels.map(() => null), interval: 'daily' });
    expect(w.labels).toHaveLength(9);
    expect(w.campaign![0]).toBe(7);
    expect(w.flow![0]).toBeNull();      // no figures stays unknown, not 0
    expect(weekly({ labels: labels.slice(0, 30), campaign: null, flow: null, interval: 'daily' }).labels).toHaveLength(30);
  });
  it('flags the highest-earning flows and the ones that need a look', () => {
    const f = (revenue: number, delivered: number, click_rate: number, unsubscribe_rate: number) => ({ revenue, delivered, click_rate, unsubscribe_rate, flag: null, reason: null });
    const flows = flagFlows([f(900, 500, .05, .002), f(500, 500, .04, .002), f(300, 500, .05, .002), f(10, 500, .05, .03), f(0, 500, .005, .002), f(0, 20, 0, .5)]);
    expect(flows.map(x => x.flag)).toEqual(['top', 'top', 'top', 'attention', 'attention', null]);
    expect(flows[3].reason).toMatch(/Unsubscribes/);
    expect(flows[4].reason).toMatch(/Clicks/);
  });
});

describe('Email & SMS API', () => {
  let env: Env, dispose: () => Promise<void>, admin: { cookie: string };
  const get = async (path: string) => { const r = await call(env, path, { cookie: admin.cookie }); return { status: r.status, body: await r.json() as any }; };
  beforeAll(async () => {
    pause.ms = 60;
    ({ env, dispose } = await startEnv());
    globalThis.fetch = fakeKlaviyo as any;
    admin = await makeUser(env, 'super_admin');
  }, 60_000);
  afterAll(async () => { globalThis.fetch = realFetch; await dispose?.(); });

  it('says when Klaviyo isn’t connected', async () => {
    expect((await get(`/marketing/email-sms?from=${day(29)}&to=${day(0)}`)).body).toEqual({ connected: false });
  });
  it('reports the range with the period before, from two report requests', async () => {
    await call(env, '/admin/integrations/klaviyo/keys', { method: 'PUT', cookie: admin.cookie, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ values: { KLAVIYO_PRIVATE_KEY: 'pk_test_123456' } }) });
    seen.length = 0;
    const { body: d } = await get(`/marketing/email-sms?from=${day(29)}&to=${day(0)}`);
    expect(d.connected).toBe(true);
    expect(seen.filter(s => s.path.endsWith('-reports/')).map(s => s.path).sort()).toEqual(['/api/campaign-values-reports/', '/api/flow-series-reports/']);
    const req = seen.find(s => s.path === '/api/campaign-values-reports/')!.body.data.attributes;
    // Klaviyo requires the message as well as the campaign or flow in the grouping, and a conversion metric
    expect(req).toMatchObject({ conversion_metric_id: 'M1', group_by: ['campaign_id', 'campaign_message_id', 'send_channel'] });
    expect(seen.find(s => s.path === '/api/flow-series-reports/')!.body.data.attributes).toMatchObject({ conversion_metric_id: 'M1', group_by: ['flow_id', 'flow_message_id', 'send_channel'] });
    expect(new Date(req.timeframe.end).getTime() - new Date(req.timeframe.start).getTime()).toBe(60 * DAY);   // both periods
    // campaigns sent in the range only, newest first
    expect(d.campaigns.map((c: any) => c.id)).toEqual(['E1', 'S1', 'E2']);
    const e1 = d.campaigns[0];
    expect(e1).toMatchObject({ channel: 'email', recipients: 1000, revenue: 500, status: 'Sent' });
    expect(e1.open_rate).toBeCloseTo(0.5);                 // both messages added up: 490 of 980
    expect(e1.delivered).toBe(980);
    expect(d.campaigns[1].open_rate).toBeNull();          // SMS has no opens
    // flows: 30 days of 20, 30 and 0 a day
    expect(d.flows.map((f: any) => f.name)).toEqual(['Abandoned checkout', 'Welcome series', 'Browse abandon']);
    expect(d.flows[0]).toMatchObject({ revenue: 900, recipients: 150, flag: 'top' });
    // totals and the period before
    expect(d.totals.campaign_revenue).toBe(850);
    expect(d.totals.flow_revenue).toBe(1500);
    expect(d.totals.revenue).toBe(2350);
    expect(d.totals.sent).toBe(2100 + 690);
    // the counts behind the rates, for the hover: who received it and who opened or clicked
    expect(e1).toMatchObject({ opens: 490, clicks: 49 });
    expect(d.totals.opens).toBeGreaterThanOrEqual(490 + 320);
    expect(d.totals.open_rate).toBeCloseTo(d.totals.opens / d.totals.email_delivered);
    expect(d.totals.click_rate).toBeCloseTo(d.totals.clicks / d.totals.delivered);
    expect(d.totals.email_delivered).toBeLessThan(d.totals.delivered);   // texts aren't opened
    for (const f of d.flows) expect(f).toHaveProperty('opens');
    expect(d.previous.campaign_revenue).toBe(400);
    expect(d.comparable).toBe(true);
    expect(d.channels.sms).toMatchObject({ sent: 300, revenue: 150, open_rate: null });
    expect(d.series.labels).toHaveLength(30);
    expect(d.series.flow[0]).toBe(50);
    expect(d.unavailable).toEqual([]);
    expect(d.reported).toEqual({ campaigns: true, flows: true, revenue: true });
    expect(d.partial).toBe(false);
  });
  it('drops a statistic Klaviyo refuses, says why, and never shows it as zero', async () => {
    refuse = ['conversion_value'];
    const { body: d } = await get(`/marketing/email-sms?from=${day(13)}&to=${day(0)}&refresh=1`);
    refuse = [];
    expect(d.totals.revenue).toBeNull();
    expect(d.totals.campaign_revenue).toBeNull();
    expect(d.campaigns[0].revenue).toBeNull();
    expect(d.series.campaign).toBeNull();
    expect(d.unavailable.map((u: any) => u.what)).toEqual(['Campaigns: conversion value', 'Flows: conversion value']);
    expect(d.unavailable[0].reason).toContain('not a valid statistic');
    expect(d.totals.sent).toBeGreaterThan(0);   // everything else still comes through
  });
  it('picks the Placed Order metric Klaviyo can report revenue on (Shopify’s), not just the first one', async () => {
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'klaviyo:%'").run();
    seen.length = 0;
    const { body: d } = await get(`/marketing/email-sms?from=${day(29)}&to=${day(0)}&refresh=1`);
    const reports = seen.filter(s => s.path.endsWith('-reports/'));
    expect(reports.map(r => r.body.data.attributes.conversion_metric_id)).toEqual(['M1', 'M1']);   // no wasted requests
    expect(d.unavailable).toEqual([]);
    expect(d.totals.revenue).toBe(2350);
  });
  it('when Klaviyo won’t report revenue on the metric: one clear note, everything else shown, no rate-limit errors', async () => {
    mode = 'noValues'; seen.length = 0;
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'klaviyo:%'").run();
    await env.DB.prepare("DELETE FROM app_settings WHERE key = 'klaviyo_metric_values'").run();
    const { body: d } = await get(`/marketing/email-sms?from=${day(29)}&to=${day(0)}&refresh=1`);
    expect(d.error).toBeUndefined();
    expect(d.unavailable.map((u: any) => u.what)).toEqual(['Revenue and conversions']);
    expect(d.unavailable[0].reason).toMatch(/does not support querying for values data/);
    expect(d.unavailable[0].reason).toMatch(/Shopify/);
    expect(d.reported).toEqual({ campaigns: true, flows: true, revenue: false });
    expect(d.totals.revenue).toBeNull();
    expect(d.totals.sent).toBe(2100 + 690);
    expect(d.totals.open_rate).toBeGreaterThan(0);
    // flows didn't try the refused metric again: 2 campaign requests (refused, then counts) and 1 flow request
    expect(seen.filter(s => s.path.endsWith('-reports/')).map(s => s.path)).toEqual(['/api/campaign-values-reports/', '/api/campaign-values-reports/', '/api/flow-series-reports/']);
    // and it's remembered: the next look doesn't spend a request asking again
    seen.length = 0;
    await get(`/marketing/email-sms?from=${day(6)}&to=${day(0)}&refresh=1`);
    expect(seen.filter(s => s.path.endsWith('-reports/')).length).toBe(2);
    mode = 'normal';
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'klaviyo:%'").run();
  });
  it('a short “retry after” from Klaviyo is waited out rather than shown as an error', async () => {
    throttleOnce = true;
    const { body: d } = await get(`/marketing/email-sms?from=${day(29)}&to=${day(0)}&refresh=1`);
    expect(throttleOnce).toBe(false);
    expect(d.unavailable).toEqual([]);
    expect(d.reported).toMatchObject({ campaigns: true, flows: true });
  });
  it('a brand-new account: no errors, zeros where nothing was sent, revenue explained', async () => {
    mode = 'new'; seen.length = 0;
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'klaviyo:%'").run();
    const { body: d } = await get(`/marketing/email-sms?from=${day(29)}&to=${day(0)}&refresh=1`);
    mode = 'normal';
    expect(d.error).toBeUndefined();
    // still a valid request: another metric stands in as the required conversion metric, and no revenue is asked for
    const req = seen.find(s => s.path === '/api/campaign-values-reports/')!.body.data.attributes;
    expect(req.conversion_metric_id).toBe('M9');
    expect(req.statistics).not.toContain('conversion_value');
    expect(d.totals).toMatchObject({ sent: 0, revenue: null, open_rate: null, click_rate: null });
    expect(d.campaigns).toEqual([]);
    expect(d.flows).toEqual([]);
    expect(d.reported).toEqual({ campaigns: true, flows: true, revenue: false });
    expect(d.unavailable.map((u: any) => u.what)).toEqual(['Revenue and conversions']);
    expect(d.unavailable[0].reason).toMatch(/Placed Order/);
  });
  it('a store that hasn’t sent yet shows £0 revenue and 0 sent, not "unavailable"', async () => {
    mode = 'quiet';
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'klaviyo:%'").run();
    const { body: d } = await get(`/marketing/email-sms?from=${day(6)}&to=${day(0)}&refresh=1`);
    mode = 'normal';
    expect(d.totals).toMatchObject({ revenue: 0, campaign_revenue: 0, flow_revenue: 0, sent: 0, open_rate: null });
    expect(d.channels.email).toMatchObject({ sent: 0, revenue: 0 });
    expect(d.unavailable).toEqual([]);
    expect(d.comparable).toBe(false);
  });
  it('if the campaign report fails, flows and the campaign list still show, and it’s retried soon', async () => {
    mode = 'campaignsDown';
    await env.DB.prepare("DELETE FROM cache WHERE key LIKE 'klaviyo:%'").run();
    const { status, body: d } = await get(`/marketing/email-sms?from=${day(29)}&to=${day(0)}&refresh=1`);
    mode = 'normal';
    expect(status).toBe(200);
    expect(d.error).toBeUndefined();
    expect(d.reported).toMatchObject({ campaigns: false, flows: true });
    expect(d.flows.length).toBe(3);
    expect(d.totals.flow_revenue).toBe(1500);
    expect(d.totals.campaign_revenue).toBeNull();
    expect(d.campaigns.map((c: any) => c.id)).toEqual(['E1', 'S1', 'E2']);   // the list still shows, without figures
    expect(d.campaigns[0].recipients).toBeNull();
    expect(d.unavailable.map((u: any) => u.what)).toContain('Campaign performance');
    const row = await env.DB.prepare(`SELECT expires_at FROM cache WHERE key = 'klaviyo:report:${day(29)}:${day(0)}'`).first<{ expires_at: number }>();
    expect(row!.expires_at - Date.now() / 1000).toBeLessThan(400);          // a partial answer is kept for minutes, not hours
  });
  it('a year-long range stays inside Klaviyo’s one-year limit', async () => {
    seen.length = 0;
    const { body: d } = await get(`/marketing/email-sms?from=${day(364)}&to=${day(0)}&refresh=1`);
    expect(d.error).toBeUndefined();
    const t = seen.find(s => s.path === '/api/campaign-values-reports/')!.body.data.attributes.timeframe;
    expect((new Date(t.end).getTime() - new Date(t.start).getTime()) / DAY).toBeLessThanOrEqual(365);
    expect(d.comparable).toBe(false);
    expect(d.unavailable).toEqual([]);
  });
  it('campaign results elsewhere (Campaigns › Results) add up every message of a campaign', async () => {
    const { body: k } = await get('/marketing/klaviyo?refresh=1');
    expect(k.reportError).toBeNull();
    const e1 = k.campaigns.find((c: any) => c.id === 'E1');
    expect(e1).toMatchObject({ recipients: 1000, delivered: 980, conversion_value: 500 });
    expect(k.flows.find((f: any) => f.id === 'F1')).toMatchObject({ recipients: 100, revenue: 200 });
  });
  it('turns away bad dates and people outside Brand & Marketing', async () => {
    expect((await get('/marketing/email-sms?from=2026-12-10&to=2026-12-01')).status).toBe(400);
    expect((await get('/marketing/email-sms?from=2024-01-01&to=2026-12-01')).status).toBe(400);
    const outsider = await makeUser(env, 'contributor');
    expect((await call(env, `/marketing/email-sms?from=${day(6)}&to=${day(0)}`, { cookie: outsider.cookie })).status).toBe(403);
  });
});
