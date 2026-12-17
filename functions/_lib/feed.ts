// The Instagram feed preview (feed/app.html) and its settings page (feed/settings.html) were built
// against Notion + Google Drive. This file gives them the same data, from Aṣani HQ's own posts.
// The Drive media routes (/t, /v, /f) are carried over from that worker unchanged in behaviour.
import type { Env } from './core';
import { getSetting, setSetting, newId, now } from './core';

// ── content pillars: one ordered list, shared by posts, ideas, the calendar and the feed ──
export interface Pillar { id: string; name: string; colour: string; details?: PillarDetails }
// what a pillar is for, written up in its own page in Content Studio > Pillars
export const PILLAR_DETAIL_KEYS = ['description', 'goal', 'guidelines', 'examples', 'hashtags', 'notes'] as const;
export type PillarDetails = Partial<Record<typeof PILLAR_DETAIL_KEYS[number], string>>;
export function cleanPillarDetails(input: unknown): PillarDetails {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const out: PillarDetails = {};
  for (const k of PILLAR_DETAIL_KEYS) {
    const v = typeof src[k] === 'string' ? (src[k] as string).replace(/\r\n/g, '\n').trim().slice(0, 8000) : '';
    if (v) out[k] = v;
  }
  return out;
}
export const DEFAULT_PILLARS: Pillar[] = [
  { id: 'pil_product', name: 'Product', colour: '#e8a5b5' },
  { id: 'pil_education', name: 'Education', colour: '#97c2cc' },
  { id: 'pil_bts', name: 'Behind the scenes', colour: '#a9c8ad' },
  { id: 'pil_community', name: 'Community', colour: '#f3c6d0' },
  { id: 'pil_lifestyle', name: 'Lifestyle', colour: '#c6b8e2' },
  { id: 'pil_launch', name: 'Launch', colour: '#9bbfe2' },
];
export const getPillars = (env: Env) => getSetting<Pillar[]>(env, 'pillars', DEFAULT_PILLARS);
const same = (a?: string | null, b?: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
export const pillarFor = (pillars: Pillar[], name?: string | null) => pillars.find(p => same(p.name, name)) || null;

const PILLAR_COLLECTIONS = ['posts', 'ideas'];
async function pillarRows(env: Env) {
  const { results } = await env.DB.prepare(`SELECT id, data FROM records WHERE archived = 0 AND collection IN (${PILLAR_COLLECTIONS.map(() => '?').join(',')})`)
    .bind(...PILLAR_COLLECTIONS).all<{ id: string; data: string }>();
  return results.map(r => ({ id: r.id, data: JSON.parse(r.data) }));
}

// Save the pillar list. Renaming moves every post and idea across; removing leaves them without a pillar.
// Details sent with a pillar replace its old ones; a pillar sent without details keeps the ones it had.
export async function savePillars(env: Env, actor: string, input: { optionId?: string | null; name: string; colour: string; details?: unknown }[]) {
  const old = await getPillars(env);
  const want = input.slice(0, 30).map(x => ({
    id: x.optionId && old.some(o => o.id === x.optionId) ? x.optionId : null,
    name: String(x.name || '').replace(/\s+/g, ' ').trim().slice(0, 90),
    colour: /^#[0-9a-f]{6}$/i.test(x.colour || '') ? x.colour.toLowerCase() : '#9b9a97',
    details: x.details !== undefined ? cleanPillarDetails(x.details) : undefined,
  })).filter(x => x.name);
  const seen = new Set<string>();
  for (const x of want) {
    const k = x.name.toLowerCase();
    if (seen.has(k)) throw new Error(`There are two pillars called "${x.name}". Rename one and save again.`);
    seen.add(k);
  }
  const next: Pillar[] = want.map(x => {
    const details = x.details ?? old.find(o => o.id === x.id)?.details ?? {};
    return { id: x.id || newId('pil'), name: x.name, colour: x.colour, ...(Object.keys(details).length ? { details } : {}) };
  });
  const moveTo = new Map<string, string | null>(); // old name (lower) → new name, or null when removed
  for (const o of old) {
    const n = next.find(p => p.id === o.id);
    if (!n) moveTo.set(o.name.toLowerCase(), null);
    else if (n.name !== o.name) moveTo.set(o.name.toLowerCase(), n.name);
  }
  let moved = 0;
  if (moveTo.size) {
    const stmts = [];
    for (const r of await pillarRows(env)) {
      const k = String(r.data.pillar || '').trim().toLowerCase();
      if (!k || !moveTo.has(k)) continue;
      const to = moveTo.get(k);
      if (to) r.data.pillar = to; else delete r.data.pillar;
      stmts.push(env.DB.prepare('UPDATE records SET data = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(r.data), actor, now(), r.id));
      moved++;
    }
    for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50));
  }
  await setSetting(env, 'pillars', next);
  return { pillars: next, moved, renamed: [...moveTo].filter(([, v]) => v).length, removed: [...moveTo].filter(([, v]) => !v).length };
}

export async function pillarCounts(env: Env) {
  const counts: Record<string, number> = {};
  for (const r of await pillarRows(env)) { const k = String(r.data.pillar || '').trim().toLowerCase(); if (k) counts[k] = (counts[k] || 0) + 1; }
  return counts;
}

// ── profile + highlights shown at the top of the feed ──
export interface FeedProfile { name: string; handle: string; bio: string; website: string; image: string; photo?: string }
export interface FeedSettings { profile: FeedProfile; highlights: { id: string; name: string; image: string }[] }
export const getFeedSettings = (env: Env) => getSetting<FeedSettings>(env, 'feed', { profile: { name: '', handle: '', bio: '', website: '', image: '' }, highlights: [] });

const urlOrEmpty = (v: unknown) => { const s = String(v || '').trim(); return /^https?:\/\/\S+$/.test(s) && s.length < 2000 ? s : ''; };
export async function saveFeedSettings(env: Env, body: any) {
  const cur = await getFeedSettings(env);
  const p = body?.profile;
  if (p) cur.profile = {
    name: String(p.name || '').slice(0, 90), handle: String(p.handle || '').replace(/^@/, '').slice(0, 60), bio: String(p.bio || '').slice(0, 150),
    website: urlOrEmpty(p.website), image: urlOrEmpty(p.image), ...(cur.profile.photo ? { photo: cur.profile.photo } : {}),
  };
  if (Array.isArray(body?.highlights)) cur.highlights = body.highlights.slice(0, 30)
    .map((h: any) => ({ id: typeof h.id === 'string' && h.id ? h.id.slice(0, 40) : newId('hl'), name: String(h.name || '').trim().slice(0, 40), image: urlOrEmpty(h.image) }))
    .filter((h: any) => h.name);
  await setSetting(env, 'feed', cur);
  return cur;
}

// ── media links, as the feed expects them: Drive files by id, everything else by address ──
export function driveId(u?: string | null) {
  if (!u) return null;
  const m = u.match(/\/d\/([\w-]{20,})/) || u.match(/[?&]id=([\w-]{20,})/);
  return m && /google\.com/.test(u) ? m[1] : null;
}
export function folderId(u?: string | null) {
  const m = String(u || '').match(/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]{10,})/);
  return m ? m[1] : null;
}
export function media(u?: string | null): { id: string; raw: string } | { src: string } | null {
  const s = String(u || '').trim();
  if (!s) return null;
  const id = driveId(s);
  return id ? { id, raw: s } : { src: s };
}
const isVideoUrl = (u: string) => /\.(mp4|m4v|mov|webm)(\?|#|$)/i.test(u.split('?')[0]);

export async function folderFiles(id: string, env: Env) {
  const cache = typeof caches !== 'undefined' ? (caches as any).default : null;
  const key = new Request(`https://cache.local/folder/${id}`);
  const hit = cache && await cache.match(key);
  if (hit) return hit.json();
  if (!env.GOOGLE_API_KEY) throw new Error('Add a Google Drive API key in Settings > Integrations to show Drive folders.');
  const q = encodeURIComponent(`'${id}' in parents and trashed = false`);
  const r = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=name_natural&pageSize=50&fields=files(id,mimeType)&supportsAllDrives=true&includeItemsFromAllDrives=true&key=${env.GOOGLE_API_KEY}`);
  if (!r.ok) throw new Error('Drive folder ' + r.status);
  const j: any = await r.json();
  const files = (j.files || []).filter((f: any) => /^(image|video)\//.test(f.mimeType || '')).slice(0, 20)
    .map((f: any) => ({ id: f.id, raw: `https://drive.google.com/file/d/${f.id}/view`, ...(f.mimeType.startsWith('video/') ? { isVideo: true } : {}) }));
  if (cache) await cache.put(key, new Response(JSON.stringify(files), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=60' } }));
  return files;
}

// A post as the feed draws it. "Creative asset" is the post itself (photo, video, or a Drive folder of
// carousel slides); "Cover for the grid" is the Reel cover, and the fallback picture for the others.
export function feedFormat(format?: string | null, folder?: boolean, asset?: string) {
  const f = String(format || '');
  if (/reel|video/i.test(f) || (!f && asset && isVideoUrl(asset))) return 'Reel';
  if (/carousel/i.test(f) || (!f && folder)) return 'Carousel';
  return 'Photo';
}
export function toFeedPost(r: { id: string; data: any }, pillars: Pillar[]) {
  const d = r.data, asset = String(d.asset || '').trim(), cover = media(d.image);
  const folder = folderId(asset), content = folder ? null : media(asset);
  const fmt = feedFormat(d.format, !!folder, asset);
  const pil = pillarFor(pillars, d.pillar);
  return {
    id: r.id, url: '/marketing/content?post=' + encodeURIComponent(r.id), title: d.title || '', date: d.date || null, format: fmt,
    pillar: pil ? pil.name : d.pillar || null, pillarColor: null, caption: d.caption || '', pinned: !!d.pinned,
    cover: fmt === 'Reel' ? cover : fmt === 'Photo' ? content || cover : cover,
    video: fmt === 'Reel' ? content : null,
    slides: fmt === 'Carousel' && content ? [content] : [] as any[],
    _folder: folder,
  };
}
export const onInstagram = (d: any) => {
  const pl: string[] = Array.isArray(d.platform) ? d.platform : [];
  return (!pl.length || pl.includes('instagram')) && d.format !== 'story';
};

export async function buildFeed(env: Env, canEdit: boolean) {
  const [{ results }, pillars, settings] = await Promise.all([
    env.DB.prepare("SELECT id, data FROM records WHERE collection = 'posts' AND archived = 0").all<{ id: string; data: string }>(),
    getPillars(env), getFeedSettings(env),
  ]);
  // unscheduled posts (no date yet) wait in Content Studio and only join the feed once they have a date
  const posts = results.map(r => ({ id: r.id, data: JSON.parse(r.data) })).filter(r => onInstagram(r.data) && (r.data.date || r.data.status === 'published')).map(r => toFeedPost(r, pillars));
  const withFolders = posts.filter(p => p._folder);
  for (let i = 0; i < withFolders.length; i += 6) await Promise.all(withFolders.slice(i, i + 6).map(async p => {
    p.slides = await folderFiles(p._folder!, env).catch(() => []);
    (p as any).folderError = !p.slides.length;
  }));
  // your real Instagram posts that aren't in the plan, so the mock-up continues the live grid. Read-only.
  const live = await liveInstagram(env, new Set(results.map(r => r.id)));
  // the profile from the feed settings, falling back to the connected Instagram account
  const acct = await getSetting<any>(env, 'instagram_account', null);
  const p = { ...settings.profile, handle: settings.profile.handle || acct?.username || '', name: settings.profile.name || acct?.name || '' };
  const image = p.photo ? { src: p.photo } : media(p.image) || (acct?.picture ? { src: acct.picture } : null);
  return {
    canEdit,
    profile: { id: null, handle: p.handle, name: p.name, bio: p.bio, website: p.website, image },
    highlights: settings.highlights.map(h => ({ id: canEdit ? h.id : null, name: h.name, image: media(h.image) })),
    pillarColors: Object.fromEntries(pillars.map(x => [x.name, x.colour])),
    pillars: pillars.map(x => ({ name: x.name, color: null, rowId: null })),
    posts: [...posts.map(({ _folder, ...x }) => x), ...live],
  };
}

// ── Google Drive media, for Drive links on posts (from the feed worker) ──
export async function driveThumb(id: string, url: URL, env: Env) {
  const w = Math.min(Math.max(parseInt(url.searchParams.get('w') || '800', 10) || 800, 100), 2000);
  const cache = typeof caches !== 'undefined' ? (caches as any).default : null;
  const cacheKey = new Request(`https://cache.local/t/${id}/${w}`);
  const hit = cache && await cache.match(cacheKey);
  if (hit) return hit;
  let r = await fetch(`https://drive.google.com/thumbnail?id=${id}&sz=w${w}`, { redirect: 'follow' });
  let type = r.headers.get('content-type') || '';
  if (!r.ok || !type.startsWith('image/')) {
    // fall back to the original file (works for images shared as "anyone with the link")
    if (!env.GOOGLE_API_KEY) return new Response('Image unavailable', { status: 404 });
    r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&key=${env.GOOGLE_API_KEY}`);
    type = r.headers.get('content-type') || '';
    if (!r.ok || !type.startsWith('image/')) return new Response('Image unavailable', { status: 404 });
  }
  const res = new Response(r.body, { headers: { 'content-type': type, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff' } });
  if (cache) await cache.put(cacheKey, res.clone());
  return res;
}

export async function driveFile(id: string, request: Request, env: Env) {
  if (!env.GOOGLE_API_KEY) return new Response('Add a Google Drive API key in Settings > Integrations to play Drive videos.', { status: 500 });
  const headers: Record<string, string> = {};
  const range = request.headers.get('range');
  if (range) headers.range = range;
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${id}?alt=media&acknowledgeAbuse=false&key=${env.GOOGLE_API_KEY}`, { headers });
  if (!r.ok && r.status !== 206) return new Response('Video unavailable', { status: r.status });
  const out = new Headers();
  for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) { const v = r.headers.get(h); if (v) out.set(h, v); }
  if (!out.has('accept-ranges')) out.set('accept-ranges', 'bytes');
  out.set('cache-control', 'private, max-age=3600');
  out.set('x-content-type-options', 'nosniff');
  out.set('content-security-policy', "default-src 'none'; sandbox");
  return new Response(r.body, { status: r.status, headers: out });
}

// Instagram posts not linked to a planned post, as read-only feed tiles (newest 60)
async function liveInstagram(env: Env, planned: Set<string>) {
  try {
    const { results } = await env.DB.prepare("SELECT * FROM ig_media WHERE (post_id IS NULL OR post_id = '') AND (product_type IS NULL OR product_type != 'STORY') ORDER BY timestamp DESC LIMIT 60").all<any>();
    return results.filter(m => !planned.has(m.post_id)).map(m => {
      const reel = m.product_type === 'REELS' || m.media_type === 'VIDEO';
      const cover = m.media_type === 'VIDEO' ? (m.thumbnail_url ? { src: m.thumbnail_url } : null) : (m.media_url ? { src: m.media_url } : null);
      return {
        id: 'ig:' + m.id, url: null, permalink: m.permalink || null, readOnly: true, title: String(m.caption || '').split('\n')[0].slice(0, 80) || 'Instagram post',
        date: m.timestamp || null, format: reel ? 'Reel' : m.media_type === 'CAROUSEL_ALBUM' ? 'Carousel' : 'Photo', pillar: null, pillarColor: null, caption: m.caption || '', pinned: false,
        cover, video: reel && m.media_url ? { src: m.media_url } : null, slides: m.media_type === 'CAROUSEL_ALBUM' && cover ? [cover] : [],
      };
    });
  } catch { return []; }   // Instagram history tables not created yet
}
