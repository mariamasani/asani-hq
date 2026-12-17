// Email & SMS: Klaviyo's Reporting API, faked. One campaign report and one flow series cover the chosen dates
// and the period before; refused statistics are dropped and listed, never shown as zeros.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Env } from '../functions/_lib/core';
import { emailBounds, flagFlows } from '../functions/_lib/klaviyo';
import { weekly } from '../src/pages/EmailSms';
import { call, makeUser, startEnv } from './helpers';

const realFetch = globalThis.fetch;
const DAY = 86400000;
const day = (n: number) => new Date(Date.now() - n * DAY).toISOString().slice(0, 10);
const at = (n: number) => new Date(Date.now() - n * DAY).toISOString();
let refuse: string[] = [];
const seen: { path: string; body: any }[] = [];
const reply = (body: any, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

async function fakeKlaviyo(input: RequestInfo | URL, init?: RequestInit) {
  const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  if (u.hostname !== 'a.klaviyo.com') return realFetch(input as any, init);
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  seen.push({ path: u.pathname, body });
  const p = u.pathname;
  if (p === '/api/metrics/') return reply({ data: [{ id: 'M1', attributes: { name: 'Placed Order' } }] });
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
    const row = (id: string, ch: string, s: Record<string, number>) => ({ groupings: { campaign_id: id, send_channel: ch }, statistics: Object.fromEntries(stats.map(k => [k, s[k] ?? 0])) });
    return reply({ data: { attributes: { results: [
      row('E1', 'email', { recipients: 1000, delivered: 980, opens_unique: 490, clicks_unique: 49, unsubscribes: 2, conversions: 10, conversion_value: 500 }),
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
      { groupings: { flow_id: 'F1', send_channel: 'email' }, statistics: per({ recipients: 10, delivered: 10, opens_unique: 6, clicks_unique: 2, unsubscribes: 0, conversions: 1, conversion_value: 20 }) },
      { groupings: { flow_id: 'F2', send_channel: 'email' }, statistics: per({ recipients: 5, delivered: 5, opens_unique: 3, clicks_unique: 1, unsubscribes: 0, conversions: 1, conversion_value: 30 }) },
      { groupings: { flow_id: 'F3', send_channel: 'email' }, statistics: per({ recipients: 8, delivered: 8, opens_unique: 2, clicks_unique: 0, unsubscribes: 1, conversions: 0, conversion_value: 0 }) },
    ] } } });
  }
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
    expect(req).toMatchObject({ conversion_metric_id: 'M1', group_by: ['campaign_id', 'send_channel'] });
    expect(new Date(req.timeframe.end).getTime() - new Date(req.timeframe.start).getTime()).toBe(60 * DAY);   // both periods
    // campaigns sent in the range only, newest first
    expect(d.campaigns.map((c: any) => c.id)).toEqual(['E1', 'S1', 'E2']);
    const e1 = d.campaigns[0];
    expect(e1).toMatchObject({ channel: 'email', recipients: 1000, revenue: 500, status: 'Sent' });
    expect(e1.open_rate).toBeCloseTo(0.5);
    expect(d.campaigns[1].open_rate).toBeNull();          // SMS has no opens
    // flows: 30 days of 20, 30 and 0 a day
    expect(d.flows.map((f: any) => f.name)).toEqual(['Abandoned checkout', 'Welcome series', 'Browse abandon']);
    expect(d.flows[0]).toMatchObject({ revenue: 900, recipients: 150, flag: 'top' });
    // totals and the period before
    expect(d.totals.campaign_revenue).toBe(850);
    expect(d.totals.flow_revenue).toBe(1500);
    expect(d.totals.revenue).toBe(2350);
    expect(d.totals.sent).toBe(2100 + 690);
    expect(d.previous.campaign_revenue).toBe(400);
    expect(d.comparable).toBe(true);
    expect(d.channels.sms).toMatchObject({ sent: 300, revenue: 150, open_rate: null });
    expect(d.series.labels).toHaveLength(30);
    expect(d.series.flow[0]).toBe(50);
    expect(d.unavailable).toEqual([]);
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
  it('turns away bad dates and people outside Brand & Marketing', async () => {
    expect((await get('/marketing/email-sms?from=2026-12-10&to=2026-12-01')).status).toBe(400);
    expect((await get('/marketing/email-sms?from=2024-01-01&to=2026-12-01')).status).toBe(400);
    const outsider = await makeUser(env, 'contributor');
    expect((await call(env, `/marketing/email-sms?from=${day(6)}&to=${day(0)}`, { cookie: outsider.cookie })).status).toBe(403);
  });
});
