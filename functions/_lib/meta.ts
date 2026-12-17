// Meta Ads, read-only: the ad campaigns in one ad account, and five figures for the ones linked to an Aśani campaign:
// spend, impressions, clicks, purchases and purchase value. Revenue here is what Meta credits to its ads, by its own
// attribution settings; it's reported as Meta's figure and never added to Shopify's.
import { cached, markSync, type Env } from './core';

export const META_GRAPH = 'https://graph.facebook.com/v21.0';
export const metaConfigured = (env: Env) => !!env.META_ADS_TOKEN && !!env.META_AD_ACCOUNT_ID;
export const adAccount = (id?: string | null) => { const d = String(id || '').replace(/\D/g, ''); return d ? `act_${d}` : ''; };

async function graph(env: Env, path: string, params: Record<string, string> = {}) {
  const u = new URL(META_GRAPH + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await fetch(u, { headers: { Authorization: `Bearer ${env.META_ADS_TOKEN}` } });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const m = j.error?.message || `Meta said ${r.status}`;
    await markSync(env, 'meta', m);
    throw new Error(/expired|session/i.test(m) ? 'The Meta access token has expired. A Super Admin can paste a new one in Settings > Integrations.'
      : /permission|ads_read|ads_management/i.test(m) ? 'The Meta token can’t read this ad account. It needs the ads_read permission and access to the account.' : m);
  }
  return j;
}

export async function accountName(env: Env) {
  const j = await graph(env, `/${adAccount(env.META_AD_ACCOUNT_ID)}`, { fields: 'name,currency' });
  await markSync(env, 'meta');
  return { name: j.name as string, currency: j.currency as string };
}

// the ad campaigns, newest first, for picking which belong to an Aśani campaign
export async function adCampaigns(env: Env, force = false) {
  return cached(env, 'meta:campaigns', 900, async () => {
    const out: { id: string; name: string; status: string; start: string | null; stop: string | null }[] = [];
    let after: string | null = null, pages = 0;
    do {
      const j: any = await graph(env, `/${adAccount(env.META_AD_ACCOUNT_ID)}/campaigns`, { fields: 'id,name,effective_status,start_time,stop_time', limit: '100', ...(after ? { after } : {}) });
      for (const c of j.data || []) out.push({ id: String(c.id), name: c.name, status: String(c.effective_status || '').toLowerCase(), start: c.start_time || null, stop: c.stop_time || null });
      after = j.paging?.next ? j.paging?.cursors?.after || null : null;
    } while (after && ++pages < 10);
    await markSync(env, 'meta');
    return { items: out.sort((a, b) => String(b.start || '').localeCompare(String(a.start || ''))) };
  }, force);
}

// Meta reports a purchase under several names that count the same purchases; take the first it gives, never a sum
const PURCHASE = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase', 'onsite_web_purchase'];
const pick = (list?: { action_type: string; value: string }[]) => {
  for (const k of PURCHASE) { const a = (list || []).find(x => x.action_type === k); if (a) return Number(a.value) || 0; }
  return null;
};
export function adFigures(rows: any[]) {
  const per = rows.map(r => ({ id: String(r.campaign_id), name: r.campaign_name || null, spend: Number(r.spend) || 0, impressions: Number(r.impressions) || 0,
    clicks: Number(r.clicks) || 0, conversions: pick(r.actions), revenue: pick(r.action_values) }));
  const sum = (k: 'spend' | 'impressions' | 'clicks') => per.reduce((a, r) => a + r[k], 0);
  const opt = (k: 'conversions' | 'revenue') => per.some(r => r[k] != null) ? per.reduce((a, r) => a + (r[k] || 0), 0) : null;
  const r2 = (n: number | null) => n == null ? null : Math.round(n * 100) / 100;
  const spend = sum('spend'), revenue = opt('revenue');
  return { campaigns: per, totals: { spend: r2(spend)!, impressions: sum('impressions'), clicks: sum('clicks'), conversions: opt('conversions'), revenue: r2(revenue),
    roas: revenue != null && spend > 0 ? Math.round((revenue / spend) * 100) / 100 : null } };
}

// the linked ad campaigns' figures, over the Aśani campaign's dates (or their whole life when it has none)
export async function adResults(env: Env, ids: string[], from?: string | null, to?: string | null) {
  if (!ids.length) return { campaigns: [], totals: null };
  const today = new Date().toISOString().slice(0, 10);
  const until = to && to < today ? to : today;
  const range: Record<string, string> = from && from <= until ? { time_range: JSON.stringify({ since: from, until }) } : { date_preset: 'maximum' };
  return cached(env, `meta:insights:${ids.slice().sort().join(',')}:${range.time_range || 'max'}`, 1800, async () => {
    const j: any = await graph(env, `/${adAccount(env.META_AD_ACCOUNT_ID)}/insights`, { level: 'campaign', fields: 'campaign_id,campaign_name,spend,impressions,clicks,actions,action_values',
      filtering: JSON.stringify([{ field: 'campaign.id', operator: 'IN', value: ids }]), limit: '100', ...range });
    await markSync(env, 'meta');
    const f = adFigures(j.data || []);
    // linked campaigns with nothing in these dates still show, with zeros
    for (const id of ids) if (!f.campaigns.some(c => c.id === id)) f.campaigns.push({ id, name: null, spend: 0, impressions: 0, clicks: 0, conversions: null, revenue: null });
    return f;
  });
}
