// Where an order came from, read only from what Shopify recorded about the customer's visit before they ordered:
// campaign (UTM) tags, ad click IDs on the landing page, the marketing activity Shopify linked, the kind of visit
// Shopify reported, and the referring site. When none of that says anything, the order is not given a channel:
// it stays "Not attributed". Nothing here guesses.

export const CHANNELS = [
  { key: 'social', label: 'Organic social' },
  { key: 'email', label: 'Email & SMS' },
  { key: 'paid', label: 'Paid advertising' },
  { key: 'search', label: 'Organic search' },
  { key: 'direct', label: 'Direct' },
  { key: 'other', label: 'Other & referral' },
] as const;
export type ChannelKey = typeof CHANNELS[number]['key'] | 'unattributed';

export type Visit = {
  source?: string | null; sourceType?: string | null; sourceDescription?: string | null; referrerUrl?: string | null; landingPage?: string | null;
  utmParameters?: { source?: string | null; medium?: string | null; campaign?: string | null } | null;
  marketingEvent?: { channel?: string | null; type?: string | null } | null;
} | null | undefined;
export type Attribution = { channel: ChannelKey; source: string; evidence: string };

const SEARCH = [['google.', 'Google'], ['bing.com', 'Bing'], ['duckduckgo.com', 'DuckDuckGo'], ['search.yahoo.', 'Yahoo'], ['yahoo.com', 'Yahoo'], ['ecosia.org', 'Ecosia'],
  ['baidu.com', 'Baidu'], ['yandex.', 'Yandex'], ['search.brave.com', 'Brave Search'], ['qwant.com', 'Qwant']] as const;
const SOCIAL = [['instagram.com', 'Instagram'], ['facebook.com', 'Facebook'], ['fb.com', 'Facebook'], ['fb.me', 'Facebook'], ['messenger.com', 'Facebook'],
  ['tiktok.com', 'TikTok'], ['pinterest.', 'Pinterest'], ['pin.it', 'Pinterest'], ['t.co', 'X (Twitter)'], ['twitter.com', 'X (Twitter)'], ['x.com', 'X (Twitter)'],
  ['linkedin.com', 'LinkedIn'], ['lnkd.in', 'LinkedIn'], ['youtube.com', 'YouTube'], ['youtu.be', 'YouTube'], ['threads.net', 'Threads'], ['threads.com', 'Threads'],
  ['reddit.com', 'Reddit'], ['snapchat.com', 'Snapchat'], ['whatsapp.com', 'WhatsApp'], ['wa.me', 'WhatsApp'], ['linktr.ee', 'Linktree'], ['lemon8-app.com', 'Lemon8']] as const;
const WEBMAIL = [['mail.google.com', 'Gmail'], ['outlook.live.com', 'Outlook'], ['outlook.office', 'Outlook'], ['mail.yahoo.com', 'Yahoo Mail'], ['mail.aol.com', 'AOL Mail'],
  ['icloud.com', 'iCloud Mail'], ['klaviyo', 'Klaviyo']] as const;
// names people put in utm_source
const SOCIAL_NAMES: Record<string, string> = { instagram: 'Instagram', ig: 'Instagram', insta: 'Instagram', facebook: 'Facebook', fb: 'Facebook', meta: 'Facebook',
  tiktok: 'TikTok', tt: 'TikTok', pinterest: 'Pinterest', twitter: 'X (Twitter)', x: 'X (Twitter)', linkedin: 'LinkedIn', youtube: 'YouTube', threads: 'Threads',
  snapchat: 'Snapchat', reddit: 'Reddit', whatsapp: 'WhatsApp', linktree: 'Linktree', linkinbio: 'Link in bio', lemon8: 'Lemon8' };
const EMAIL_NAMES: Record<string, string> = { klaviyo: 'Klaviyo', email: 'Email', newsletter: 'Newsletter', mailchimp: 'Mailchimp', shopify_email: 'Shopify Email', omnisend: 'Omnisend', sms: 'SMS', postscript: 'Postscript', attentive: 'Attentive' };
const SEARCH_NAMES: Record<string, string> = { google: 'Google', bing: 'Bing', duckduckgo: 'DuckDuckGo', yahoo: 'Yahoo', ecosia: 'Ecosia', baidu: 'Baidu', yandex: 'Yandex' };

const host = (u?: string | null) => { try { return u ? new URL(u).hostname.toLowerCase().replace(/^www\./, '').replace(/^(l|lm|m|mobile)\./, '') : ''; } catch { return ''; } };
const match = (h: string, list: readonly (readonly [string, string])[]) => h ? list.find(([d]) => d.endsWith('.') ? h.startsWith(d) || h.includes('.' + d) : h === d || h.endsWith('.' + d))?.[1] ?? null : null;
const norm = (s?: string | null) => String(s || '').trim().toLowerCase();
const title = (s: string) => s.replace(/[_-]+/g, ' ').replace(/\b\w/g, m => m.toUpperCase());
const named = (s: string, ...maps: Record<string, string>[]) => { for (const m of maps) if (m[s.replace(/[\s.-]+/g, '_')] || m[s]) return m[s.replace(/[\s.-]+/g, '_')] || m[s]; return null; };

const PAID_MEDIUM = /^(cpc|ppc|cpm|cpv|cpa|paid|paid[_ -]?(social|search|media|ads?)|ads?|display|banner|retargeting|remarketing|sem|shopping|pmax|video_ads?)$|(^|[_ -])paid([_ -]|$)/;
const EMAIL_MEDIUM = /^(e-?mail|newsletter|klaviyo|flow|campaign_email|sms|text|mms)$/;
const SOCIAL_MEDIUM = /^(social|organic[_ -]?social|social[_ -]?(organic|media|network)|sm|post|story|stories|reel|reels|bio|link[_ -]?in[_ -]?bio|profile|influencer|ugc)$/;
const CLICK_IDS: [string, string][] = [['gclid', 'Google Ads'], ['gbraid', 'Google Ads'], ['wbraid', 'Google Ads'], ['dclid', 'Google Ads'], ['msclkid', 'Microsoft Ads'], ['ttclid', 'TikTok Ads'], ['li_fat_id', 'LinkedIn Ads'], ['twclid', 'X Ads'], ['epik', 'Pinterest Ads'], ['sccid', 'Snapchat Ads']];

export function classifyVisit(v: Visit, opts: { storeHosts?: string[] } = {}): Attribution | null {
  if (!v) return null;
  const utm = v.utmParameters || {};
  const us = norm(utm.source), um = norm(utm.medium);
  const ref = host(v.referrerUrl);
  const own = ref && (opts.storeHosts || []).some(h => ref === h || ref.endsWith('.' + h));
  const refHost = own ? '' : ref;
  const sourceName = us ? (named(us, SOCIAL_NAMES, EMAIL_NAMES, SEARCH_NAMES) || title(us)) : null;
  const tag = (k: string, val: string) => `${k}=${val}`;

  // 1. campaign tags someone set on purpose
  if (um) {
    if (PAID_MEDIUM.test(um)) return { channel: 'paid', source: sourceName || match(refHost, SOCIAL) || match(refHost, SEARCH) || 'Ads', evidence: tag('utm_medium', um) };
    if (EMAIL_MEDIUM.test(um)) return { channel: 'email', source: sourceName || (um === 'sms' || um === 'text' ? 'SMS' : 'Email'), evidence: tag('utm_medium', um) };
    if (SOCIAL_MEDIUM.test(um)) return { channel: 'social', source: sourceName || match(refHost, SOCIAL) || 'Social', evidence: tag('utm_medium', um) };
    if (um === 'organic' || um === 'seo' || um === 'organic_search') {
      const s = us && SEARCH_NAMES[us] ? SEARCH_NAMES[us] : match(refHost, SEARCH);
      if (s) return { channel: 'search', source: s, evidence: tag('utm_medium', um) };
      const so = us && SOCIAL_NAMES[us] ? SOCIAL_NAMES[us] : match(refHost, SOCIAL);
      if (so) return { channel: 'social', source: so, evidence: tag('utm_medium', um) };
    }
    if (/^(referral|affiliate|partner|pr|press|blog|qr|print|offline|podcast)$/.test(um)) return { channel: 'other', source: sourceName || refHost || title(um), evidence: tag('utm_medium', um) };
  }
  // 2. an ad click ID on the landing page (fbclid isn't one: Meta adds it to ordinary links too)
  const lp = String(v.landingPage || '');
  for (const [id, label] of CLICK_IDS) if (new RegExp(`[?&]${id}=`).test(lp)) return { channel: 'paid', source: label, evidence: `${id} on the landing page` };
  // 3. marketing activity Shopify linked to the visit
  const mc = norm(v.marketingEvent?.channel), mt = norm(v.marketingEvent?.type);
  if (mc || mt) {
    if (['ad', 'retargeting', 'display'].includes(mt) || mc === 'display') return { channel: 'paid', source: sourceName || title(mc || mt), evidence: `Shopify marketing activity (${mt || mc})` };
    if (mc === 'email' || ['newsletter', 'abandoned_cart', 'transactional', 'message'].includes(mt)) return { channel: 'email', source: sourceName || 'Email', evidence: `Shopify marketing activity (${mt || mc})` };
    if (mc === 'social' && mt === 'post') return { channel: 'social', source: sourceName || match(refHost, SOCIAL) || 'Social', evidence: 'Shopify marketing activity (post)' };
  }
  // 4. a campaign source with no medium
  if (us) {
    if (EMAIL_NAMES[us.replace(/[\s.-]+/g, '_')]) return { channel: 'email', source: EMAIL_NAMES[us.replace(/[\s.-]+/g, '_')], evidence: tag('utm_source', us) };
    if (SOCIAL_NAMES[us]) return { channel: 'social', source: SOCIAL_NAMES[us], evidence: tag('utm_source', us) };
  }
  // 5. the kind of visit Shopify reported
  const st = norm(v.sourceType);
  if (['ad', 'retargeting', 'display'].includes(st)) return { channel: 'paid', source: sourceName || match(refHost, SOCIAL) || match(refHost, SEARCH) || 'Ads', evidence: `Shopify visit type: ${st}` };
  if (['newsletter', 'abandoned_cart', 'transactional', 'message'].includes(st)) return { channel: 'email', source: sourceName || 'Email', evidence: `Shopify visit type: ${st.replace('_', ' ')}` };
  if (st === 'seo') return { channel: 'search', source: match(refHost, SEARCH) || sourceName || 'Search', evidence: 'Shopify visit type: SEO' };
  if (st === 'post') return { channel: 'social', source: match(refHost, SOCIAL) || sourceName || 'Social', evidence: 'Shopify visit type: post' };
  // 6. the site the customer came from
  const wm = match(refHost, WEBMAIL);   // before search: mail.google.com is Gmail, not Google search
  if (wm) return { channel: 'email', source: wm, evidence: `came from ${refHost}` };
  const se = match(refHost, SEARCH);
  if (se) return { channel: 'search', source: se, evidence: `came from ${refHost}` };
  const so = match(refHost, SOCIAL);
  if (so) return { channel: 'social', source: so, evidence: `came from ${refHost}` };
  if (refHost) return { channel: 'other', source: refHost, evidence: `came from ${refHost}` };
  if (['affiliate', 'link', 'loyalty', 'notification', 'storefront_app'].includes(st)) return { channel: 'other', source: sourceName || title(st), evidence: `Shopify visit type: ${st.replace('_', ' ')}` };
  // 7. Shopify saw the visit and nothing referred it: typed in, a bookmark, or an app that hides where it came from
  if (us) return { channel: 'other', source: sourceName!, evidence: tag('utm_source', us) };
  if (!ref || own || st === 'direct' || norm(v.source) === 'direct') return { channel: 'direct', source: 'Direct', evidence: 'no referrer or campaign tags' };
  return null;
}

// one order: the last visit Shopify recorded before it, or the first if that's all there is
export function attributeOrder(o: { sourceName?: string | null; journey?: { ready?: boolean | null; firstVisit?: Visit; lastVisit?: Visit } | null }, opts: { storeHosts?: string[] } = {}): Attribution & { why?: string } {
  const sn = norm(o.sourceName);
  const none = (why: string) => ({ channel: 'unattributed' as const, source: why, evidence: why, why });
  if (sn === 'pos') return none('In-person sale (POS)');
  if (sn === 'shopify_draft_order') return none('Draft order created in Shopify');
  const j = o.journey;
  if (!j) return none('Shopify has no visit data for this order');
  if (j.ready === false) return none('Shopify is still processing this order’s visits');
  const a = classifyVisit(j.lastVisit, opts) || classifyVisit(j.firstVisit, opts);
  return a || none('The visit carried no source information');
}

export type ChannelRow = { key: ChannelKey; label: string; revenue: number; orders: number; share: number; sources: { name: string; revenue: number; orders: number }[] };
const r2 = (n: number) => Math.round(n * 100) / 100;
export function channelBreakdown(orders: { total: number; attribution: Attribution & { why?: string } }[]) {
  const total = orders.reduce((a, o) => a + o.total, 0);
  const rows = new Map<ChannelKey, { revenue: number; orders: number; sources: Map<string, { revenue: number; orders: number }> }>();
  for (const o of orders) {
    const k = o.attribution.channel;
    const r = rows.get(k) || { revenue: 0, orders: 0, sources: new Map() };
    r.revenue += o.total; r.orders++;
    const name = k === 'unattributed' ? o.attribution.why || 'Unknown' : o.attribution.source;
    const s = r.sources.get(name) || { revenue: 0, orders: 0 }; s.revenue += o.total; s.orders++; r.sources.set(name, s);
    rows.set(k, r);
  }
  const out = (key: ChannelKey, label: string): ChannelRow => {
    const r = rows.get(key);
    return { key, label, revenue: r2(r?.revenue || 0), orders: r?.orders || 0, share: total && r ? r.revenue / total : 0,
      sources: r ? [...r.sources].map(([name, s]) => ({ name, revenue: r2(s.revenue), orders: s.orders })).sort((a, b) => b.revenue - a.revenue) : [] };
  };
  const channels = CHANNELS.map(c => out(c.key, c.label));
  const unattributed = out('unattributed', 'Not attributed');
  const attributed = channels.reduce((a, c) => a + c.revenue, 0);
  return { total: r2(total), orders: orders.length, attributed: r2(attributed), attributedShare: total ? attributed / total : 0, channels, unattributed };
}

// ── a campaign's own orders ──
// An order belongs to a campaign only when a visit before it carried the campaign's utm_campaign tag:
// a link someone tagged on purpose. Everything else in the campaign dates is store revenue, not the campaign's.
export const campaignTag = (s?: string | null) => String(s || '').trim().toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
export function visitTags(journey?: { firstVisit?: Visit; lastVisit?: Visit } | null) {
  return [journey?.firstVisit, journey?.lastVisit].map(v => campaignTag(v?.utmParameters?.campaign)).filter(Boolean);
}
export function campaignBreakdown(orders: { total: number; attribution: Attribution & { why?: string }; tags: string[] }[], tag: string) {
  const mine = tag ? orders.filter(o => o.tags.includes(tag)) : [];
  const sum = (l: { total: number }[]) => r2(l.reduce((a, o) => a + o.total, 0));
  return { store: { revenue: sum(orders), orders: orders.length }, tagged: { revenue: sum(mine), orders: mine.length }, ...channelBreakdown(orders) };
}
