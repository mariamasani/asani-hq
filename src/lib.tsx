import { THEME_COLOURS, isHex } from '../shared/theme';
import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';

export class ApiError extends Error { status: number; constructor(m: string, s: number) { super(m); this.status = s; } }

export async function api<T = any>(path: string, opts: { method?: string; body?: any; form?: FormData } = {}): Promise<T> {
  const res = await fetch('/api' + path, {
    method: opts.method || (opts.body || opts.form ? 'POST' : 'GET'),
    headers: { 'x-asani': '1', ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opts.form || (opts.body ? JSON.stringify(opts.body) : undefined),
    credentials: 'same-origin',
  });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !location.pathname.startsWith('/login') && !location.pathname.startsWith('/invite') && !location.pathname.startsWith('/setup')) location.href = '/login';
    throw new ApiError(j.error || 'Something went wrong', res.status);
  }
  return j;
}

export function useApi<T = any>(path: string | null, deps: any[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!path);
  const load = useCallback(async (suffix = '') => {
    if (!path) return;
    setLoading(true); setError(null);
    try { setData(await api<T>(path + suffix)); } catch (e: any) { setError(e.message); } finally { setLoading(false); }
  }, [path]);
  useEffect(() => { load(); }, [load, ...deps]);
  return { data, error, loading, reload: load, setData };
}

// ── session context ──
export interface Me {
  user: { id: string; email: string; name: string; title: string; role: string; avatar: string | null; settings: any; has_password: boolean; has_google: boolean };
  teams: { id: string; name: string; colour: string }[];
  access: Record<string, string[]>;
  categories: { id: string; label: string; colour: string }[];
  pillars: { id: string; name: string; colour: string }[];
  lists: Record<'campaign_types' | 'campaign_channels', { name: string; colour: string }[]>;
  calendarConnected: boolean; calendarCanWrite: boolean; googleAvailable: boolean;
  perms: { manageUsers: boolean; superAdmin: boolean };
}
// mirrors the server rule: edit/delete your own things if you can create in that section
export function canDo(me: Me, section: string, action: 'view' | 'create' | 'edit' | 'delete', owner?: string | null) {
  const a = me.access[section] || [];
  if (a.includes(action)) return true;
  return (action === 'edit' || action === 'delete') && !!owner && owner === me.user.id && a.includes('create');
}
export interface Directory { users: { id: string; name: string; email: string; title: string; role: string; avatar: string | null }[]; teams: { id: string; name: string; colour: string }[] }

const Ctx = createContext<{ me: Me; dir: Directory; refresh: () => Promise<void>; toast: (m: string) => void; can: (s: string, a: 'view' | 'create' | 'edit' | 'delete', owner?: string | null) => boolean } | null>(null);
export const useSession = () => useContext(Ctx)!;

export function SessionProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [dir, setDir] = useState<Directory>({ users: [], teams: [] });
  const [msg, setMsg] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    const [m, d] = await Promise.all([api<Me>('/me'), api<Directory>('/directory')]);
    setMe(m); setDir(d);
    let kit: string | null = m.user.settings?.adobeKit || null; try { kit = kit || localStorage.getItem('asani:kit'); } catch { /* storage off */ }
    document.documentElement.dataset.density = m.user.settings?.density || 'comfortable';
    if (kit && !document.getElementById('adobe-kit')) {
      const l = document.createElement('link'); l.id = 'adobe-kit'; l.rel = 'stylesheet';
      l.href = `https://use.typekit.net/${String(kit).replace(/[^a-z0-9]/gi, '')}.css`; document.head.appendChild(l);
    }
  }, []);
  useEffect(() => { refresh().catch(() => {}); }, [refresh]);
  const toast = useCallback((m: string) => { setMsg(m); setTimeout(() => setMsg(null), 2600); }, []);
  if (!me) return <>{fallback}</>;
  return <Ctx.Provider value={{ me, dir, refresh, toast, can: (s, a, o) => canDo(me, s, a, o) }}>{children}{msg && <div className="toast">{msg}</div>}</Ctx.Provider>;
}

// ── formatting ──
export const gbp = (n: number | null | undefined, cur = 'GBP', dp = 0) =>
  n == null || isNaN(n) ? '–' : new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur || 'GBP', maximumFractionDigits: dp, minimumFractionDigits: dp }).format(n);
export const pct = (n: number | null | undefined, dp = 1) => (n == null || isNaN(n) ? '–' : (n * 100).toFixed(dp) + '%');
export const int = (n: number | null | undefined) => (n == null ? '–' : new Intl.NumberFormat('en-GB').format(n));
export const fmtDate = (s?: string | null, withTime = false) => {
  if (!s) return '–';
  const d = new Date(s.length <= 10 ? s + 'T00:00:00' : s);
  if (isNaN(+d)) return s;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })
    + (withTime && s.length > 10 ? ' · ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
};
export const ago = (s: string) => {
  const m = Math.round((Date.now() - new Date(s).getTime()) / 60000);
  if (m < 1) return 'just now'; if (m < 60) return `${m}m ago`; const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`; const d = Math.round(h / 24); return d < 30 ? `${d}d ago` : fmtDate(s);
};
export const initials = (n: string) => n.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map(x => x[0]?.toUpperCase()).join('');
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const money = (n: number | null | undefined, dp = 0) => gbp(n, 'GBP', dp);
export const toCsv = (rows: any[][]) => rows.map(r => r.map(x => `"${String(x ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
export function download(name: string, text: string, type = 'text/csv') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click();
}
export const isoDay = (d: Date) => dayKey(d);

// ── brand logo ──
// Served by the API so a Super Admin can replace it in Settings > Brand without a code change.
// The brand colours a Super Admin sets in Settings > Brand. Kept in this browser too, so pages open in the right colours.
const THEME_KEY = 'asani:theme:v2';
export function applyTheme(t: Record<string, string>, el: HTMLElement = document.documentElement) {
  for (const c of THEME_COLOURS) if (isHex(t[c.key])) el.style.setProperty('--' + c.key, t[c.key]);
}
export function rememberTheme(t: Record<string, string>) {
  applyTheme(t);
  try { localStorage.setItem(THEME_KEY, JSON.stringify(t)); } catch { /* private mode */ }
}
export function loadTheme() {
  try { const t = JSON.parse(localStorage.getItem(THEME_KEY) || 'null'); if (t) applyTheme(t); } catch { /* ignore */ }
  return fetch('/api/brand/theme').then(r => r.ok ? r.json() : null).then((t: any) => { if (t) rememberTheme(t); }).catch(() => {});
}

// After an upload, bumpLogo() gives every logo on the page a fresh URL so it updates at once.
export type LogoSlot = 'main' | 'light' | 'favicon';
let logoVersion = 0;
const logoListeners = new Set<() => void>();
export function bumpLogo() {
  logoVersion++; logoListeners.forEach(f => f());
  // the browser tab's icon follows the uploaded favicon at once
  document.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]').forEach(l => { l.href = logoSrc('favicon'); });
}
export const logoSrc = (slot: LogoSlot, v = logoVersion) => `/api/brand/logo/${slot}${v ? `?v=${v}` : ''}`;
export function useLogo(slot: LogoSlot) {
  const v = useSyncExternalStore(f => { logoListeners.add(f); return () => logoListeners.delete(f); }, () => logoVersion);
  return logoSrc(slot, v);
}

// a value remembered in this browser (view choices, filters)
export function useStored<T>(key: string, initial: T | (() => T)) {
  const [v, setV] = useState<T>(() => {
    try { const raw = localStorage.getItem(key); if (raw != null) return JSON.parse(raw); } catch { /* ignore */ }
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  return [v, (x: T) => { setV(x); try { localStorage.setItem(key, JSON.stringify(x)); } catch { /* ignore */ } }] as const;
}

// date headings for the bell: Upcoming, Today, Yesterday, then the day itself
// each kind of notification has its own emoji, in the bell and in alerts
export const NOTE_EMOJI: Record<string, string> = { mail: '💌', assigned: '🙋‍♀️', due: '⏰', overdue: '🚨', compliance: '📋', stock: '📦', integration: '🔌' };
export const noteEmoji = (kind: string) => NOTE_EMOJI[kind] || '🔔';

// ── alerts on this device, even with the app closed (Web Push through public/sw.js) ──
// iPhone and iPad only allow them for the app added to the Home Screen (iOS 16.4 or later).
export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isHomeScreenApp = () => matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true;
export type PushState = 'on' | 'off' | 'blocked' | 'home-screen' | 'unsupported';
const pushSupported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';
export function swRegistration() {
  if (!('serviceWorker' in navigator)) return Promise.resolve(null);
  return navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => null);
}
export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return isIOS() && !isHomeScreenApp() ? 'home-screen' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  const reg = await swRegistration();
  const sub = await reg?.pushManager.getSubscription().catch(() => null);
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}
const keyBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return pushState();
  if (Notification.permission !== 'granted' && await Notification.requestPermission() !== 'granted') return pushState();
  const reg = await swRegistration();
  if (!reg) throw new Error('This browser wouldn’t set up alerts.');
  await navigator.serviceWorker.ready;
  const { publicKey } = await api('/push/key');
  let sub = await reg.pushManager.getSubscription();
  // a device signed up with an older key signs up again
  if (sub && sub.options?.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== publicKey) { await sub.unsubscribe(); sub = null; }
  sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  await api('/push/subscribe', { body: sub.toJSON() });
  return 'on';
}
export async function disablePush() {
  const reg = await swRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) { await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => null); await sub.unsubscribe().catch(() => null); }
}
export function noteGroups<T extends { at?: string | null }>(items: T[], today = new Date()): { label: string; items: T[] }[] {
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const t = iso(today), y = iso(new Date(today.getTime() - 86400000));
  const dayOf = (at?: string | null) => (at ? (at.length > 10 ? iso(new Date(at)) : at.slice(0, 10)) : '');
  const label = (d: string) => !d ? 'Earlier' : d > t ? 'Upcoming' : d === t ? 'Today' : d === y ? 'Yesterday'
    : (() => { const x = new Date(d + 'T12:00:00'); return [x.toLocaleDateString('en-GB', { weekday: 'short' }), x.getDate(), x.toLocaleDateString('en-GB', { month: 'short' }), d.slice(0, 4) !== t.slice(0, 4) ? x.getFullYear() : ''].join(' ').trim(); })();
  const sorted = [...items].sort((p, q) => { const a = dayOf(p.at), b = dayOf(q.at); return !a ? 1 : !b ? -1 : b.localeCompare(a); });
  const out: { label: string; items: T[] }[] = [];
  for (const i of sorted) { const l = label(dayOf(i.at)); const g = out.find(x => x.label === l); if (g) g.items.push(i); else out.push({ label: l, items: [i] }); }
  return out;
}

