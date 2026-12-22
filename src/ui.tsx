import { useEffect, useRef, useState, type ReactNode, type RefObject, type SyntheticEvent } from 'react';

// A menu or panel that closes when you tap or click anywhere outside it (or press Escape). It listens on the whole
// page, so the tap also does whatever you tapped; an invisible layer wouldn't, and iPhones ignore taps on one.
export function useDismiss(open: boolean, close: () => void, ...inside: RefObject<HTMLElement | null>[]) {
  const latest = useRef(close); latest.current = close;
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!inside.some(r => r.current?.contains(e.target as Node))) latest.current(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') latest.current(); };
    document.addEventListener('pointerdown', away, true); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key); };
  }, [open]);
}
import { createPortal } from 'react-dom';
import { optionLabel } from '../shared/collections';
import { Link } from 'react-router-dom';
import { initials, useSession } from './lib';

// thin-line icon set, 1.5 stroke, 18px
const ic = (d: ReactNode, size = 18) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{d}</svg>;
export const I = {
  home: ic(<><path d="M4 10.5 12 4l8 6.5" /><path d="M6 9v10a1 1 0 0 0 1 1h3.5v-5.5h3V20H17a1 1 0 0 0 1-1V9" /></>),
  overview: ic(<><path d="M4 13h6V4H4zM14 20h6v-9h-6zM14 4h6v4h-6zM4 20h6v-3H4z" /></>),
  marketing: ic(<><path d="M12 3l2.4 5.4L20 9l-4.2 3.9L17 19l-5-3-5 3 1.2-6.1L4 9l5.6-.6z" /></>),
  commerce: ic(<><path d="M5 8h14l-1.2 11.1a1 1 0 0 1-1 .9H7.2a1 1 0 0 1-1-.9z" /><path d="M9 8V6.5a3 3 0 0 1 6 0V8" /></>),
  products: ic(<><path d="M9 3h6v3l2 3v11a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V9l2-3z" /><path d="M7 13h10" /></>),
  planner: ic(<><rect x="4" y="5" width="16" height="15" rx="1.5" /><path d="M4 10h16M9 3v4M15 3v4" /></>),
  finance: ic(<><path d="M4 19V5M4 19h16" /><path d="M8 15l3-4 3 2 5-6" /></>),
  search: ic(<><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></>, 16),
  bell: ic(<><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20a2 2 0 0 0 4 0" /></>),
  plus: ic(<path d="M12 5v14M5 12h14" />, 16),
  menu: ic(<path d="M4 7h16M4 12h16M4 17h16" />),
  x: ic(<path d="M6 6l12 12M18 6L6 18" />, 16),
  left: ic(<path d="M15 6l-6 6 6 6" />, 16),
  right: ic(<path d="M9 6l6 6-6 6" />, 16),
  up: ic(<path d="M6 15l6-6 6 6" />, 14),
  down: ic(<path d="M6 9l6 6 6-6" />, 14),
  ext: ic(<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />, 13),
  refresh: ic(<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />, 14),
  settings: ic(<><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>, 16),
  drag: ic(<><circle cx="9" cy="7" r="1" /><circle cx="15" cy="7" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="9" cy="17" r="1" /><circle cx="15" cy="17" r="1" /></>, 14),
  link: ic(<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />, 14),
  logout: ic(<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" />, 16),
  check: ic(<path d="M5 12.5l4.2 4.2L19 7" />, 14),
  clock: ic(<><circle cx="12" cy="12" r="8" /><path d="M12 8v4.5l3 1.8" /></>, 14),
  lock: ic(<><rect x="6" y="11" width="12" height="9" rx="2" /><path d="M9 11V8a3 3 0 0 1 6 0v3" /></>, 14),
  copy: ic(<><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></>, 15),
  reply: ic(<path d="M10 8L5 12.5l5 4.5M5.5 12.5H14a5 5 0 0 1 5 5V19" />, 16),
  replyAll: ic(<path d="M11 8l-4.5 4.5L11 17M7 8l-4.5 4.5L7 17M7 12.5h8a5 5 0 0 1 5 5V19" />, 16),
  forward: ic(<path d="M14 8l5 4.5-5 4.5M18.5 12.5H10a5 5 0 0 0-5 5V19" />, 16),
  restore: ic(<path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5" />, 15),
  trash: ic(<path d="M5 7h14M10 7V4.5h4V7M7 7l1 12.5a1 1 0 0 0 1 .9h6a1 1 0 0 0 1-.9L17 7" />, 15),
  edit: ic(<path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4" />, 15),
  grid: ic(<><rect x="4" y="4" width="7" height="7" rx="1.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><rect x="4" y="13" width="7" height="7" rx="1.5" /><rect x="13" y="13" width="7" height="7" rx="1.5" /></>, 15),
  list: ic(<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01" />, 15),
  insta: ic(<><rect x="4" y="4" width="16" height="16" rx="5" /><circle cx="12" cy="12" r="3.6" /><path d="M16.8 7.2h.01" /></>, 16),
  play: ic(<path d="M8 5.5v13l10.5-6.5z" />, 12),
  stack: ic(<><rect x="7" y="7" width="12" height="12" rx="2" /><path d="M4 15V6a2 2 0 0 1 2-2h9" /></>, 12),
  download: ic(<path d="M12 4v11M7 10l5 5 5-5M5 20h14" />, 15),
  dots: ic(<><circle cx="5" cy="12" r="1.4" fill="currentColor" /><circle cx="12" cy="12" r="1.4" fill="currentColor" /><circle cx="19" cy="12" r="1.4" fill="currentColor" /></>, 16),
  spark: ic(<path d="M12 4v4M12 16v4M4 12h4M16 12h4M6.5 6.5l2.5 2.5M15 15l2.5 2.5M6.5 17.5L9 15M15 9l2.5-2.5" />, 15),
  video: ic(<><rect x="3.5" y="6.5" width="12" height="11" rx="2.5" /><path d="M15.5 10.5l5-3v9l-5-3" /></>, 16),
  pin: ic(<><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.3" /></>, 16),
  users: ic(<><circle cx="9" cy="8.5" r="3" /><path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6M15.5 5.8a3 3 0 0 1 0 5.4M17.5 14.6c1.7.6 2.7 2.1 3 4.4" /></>, 16),
  repeat: ic(<path d="M17 3.5l3 3-3 3M4 11.5v-1a4 4 0 0 1 4-4h12M7 20.5l-3-3 3-3M20 12.5v1a4 4 0 0 1-4 4H4" />, 15),
  flag: ic(<path d="M5.5 21V4.5M5.5 4.5h11l-2 4 2 4h-11" />, 15),
  clip: ic(<path d="M19 11.5l-7.3 7.3a4.6 4.6 0 0 1-6.5-6.5l7.6-7.6a3 3 0 0 1 4.3 4.3l-7.4 7.4a1.5 1.5 0 0 1-2.2-2.1l6.8-6.8" />, 16),
  note: ic(<><path d="M6 3.5h9l4 4v13H6z" /><path d="M14.5 3.5v4.5H19M9 12h7M9 15.5h7" /></>, 16),
  alarm: ic(<><circle cx="12" cy="13" r="7" /><path d="M12 9.5V13l2.3 1.8M4.5 5.5l2.5-2M19.5 5.5l-2.5-2" /></>, 16),
  diamond: ic(<path d="M12 3.5l8.5 8.5-8.5 8.5L3.5 12z" />, 12),
  inbox: ic(<><path d="M4 13.5V6.5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v7" /><path d="M4 13.5h4.5l1.5 2.5h4l1.5-2.5H20V18a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z" /></>),
  star: ic(<path d="M12 4.5l2.3 4.7 5.2.7-3.8 3.6.9 5.1-4.6-2.4-4.6 2.4.9-5.1-3.8-3.6 5.2-.7z" />, 16),
  tag: ic(<><path d="M4 12.2V5a1 1 0 0 1 1-1h7.2l7.8 7.8-8 8z" /><circle cx="8.5" cy="8.5" r="1.3" /></>, 16),
  send: ic(<path d="M4.5 12 20 4.5 15.5 20l-3.2-6.3zM12.3 13.7 20 4.5" />, 16),
  calendar: ic(<><rect x="4" y="5" width="16" height="15" rx="2.5" /><path d="M4 10h16M9 3v4M15 3v4" /></>, 16),
};

export function Avatar({ name, src, lg }: { name: string; src?: string | null; lg?: boolean }) {
  return <span className={'avatar' + (lg ? ' lg' : '')}>{src ? <img src={src} alt="" /> : initials(name || '?')}</span>;
}
export function Person({ id, small }: { id?: string | null; small?: boolean }) {
  const { dir } = useSession();
  const u = dir.users.find(x => x.id === id);
  if (!u) return <span className="muted">–</span>;
  return <span className="row nowrap" style={{ gap: 6 }}><Avatar name={u.name} src={u.avatar} />{!small && <span>{u.name.split(' ')[0]}</span>}</span>;
}

// colour only where status carries meaning
const TONE: Record<string, string> = {
  completed: 'good', published: 'good', sent: 'good', live: 'good', launched: 'good', 'in place': 'good', active: 'good', posted: 'good', delivered: 'good',
  'in progress': 'blue', scheduled: 'blue', upcoming: 'blue', planned: 'pink', 'in production': 'blue', 'in review': 'blue', copy: 'blue', design: 'blue', ready: 'blue', agreed: 'blue', gifted: 'blue',
  'awaiting approval': 'gold', requested: 'gold', planning: 'gold', 'on hold': 'gold', invited: 'gold',
  urgent: 'bad', missing: 'bad', expired: 'bad', disabled: 'bad', out: 'bad', overdue: 'bad', 'no post': 'bad',
  high: 'pink', 'love it': 'pink', reorder: 'warn',
};
export const Status = ({ v }: { v?: string | null }) => (v ? <span className={'badge ' + (TONE[v] || '')}>{optionLabel(v)}</span> : null);

export function Drawer({ title, onClose, children, footer, actions }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; actions?: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return <>
    <div className="drawer-scrim" onClick={onClose} />
    <aside className="drawer" role="dialog" aria-modal="true">
      <header><h2>{title}</h2>{actions}<button className="icon-btn" onClick={onClose} aria-label="Close">{I.x}</button></header>
      <div className="body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </aside>
  </>;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: any) => void; items: readonly { key: T; label: string }[] }) {
  return <div className="tabs" role="tablist">{items.map(i => <button role="tab" key={i.key} className={i.key === value ? 'on' : ''} onClick={() => onChange(i.key)}>{i.label}</button>)}</div>;
}
export const PageHead = ({ title, children }: { title: string; children?: ReactNode }) =>
  <div className="page-head"><h1>{title}</h1>{children && <div className="row">{children}</div>}</div>;
export function Seg<T extends string>({ value, onChange, items }: { value: T; onChange: (v: any) => void; items: readonly { key: T; label: string }[] }) {
  return <div className="seg">{items.map(i => <button key={i.key} className={i.key === value ? 'on' : ''} onClick={() => onChange(i.key)}>{i.label}</button>)}</div>;
}

export function Kpi({ label, value, now, before, sub, estimate }: { label: string; value: ReactNode; now?: number; before?: number; sub?: ReactNode; estimate?: boolean }) {
  const delta = now != null && before ? (now - before) / before : null;
  return <div className="card kpi">
    <div className="row" style={{ justifyContent: 'space-between' }}><span className="label">{label}</span>{estimate && <span className="estimate">estimate</span>}</div>
    <div className="value">{value}</div>
    {delta != null && isFinite(delta) ? <div className={'sub ' + (delta >= 0 ? 'up' : 'down')}>{delta >= 0 ? '↑' : '↓'} {Math.abs(delta * 100).toFixed(0)}% vs previous period</div>
      : sub ? <div className="sub">{sub}</div> : null}
  </div>;
}

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><div className="display">{title}</div>{children}</div>;
export const Loading = ({ what = '' }: { what?: string }) => <div className="muted small" style={{ padding: 16 }}>Loading{what && ` ${what}`}…</div>;

// shown wherever an integration isn't connected: never sample numbers
export function NotConnected({ what, children }: { what: string; children?: ReactNode }) {
  const { me } = useSession();
  return <div className="connect">
    <span style={{ color: 'var(--accent)', marginTop: 2 }}>{I.link}</span>
    <div><div className="strong">{what} isn’t connected</div>
      <div className="small soft">{children || `Nothing here is made up: once ${what} is connected, real numbers appear.`} {me.perms.superAdmin ? <Link to="/settings?tab=integrations">Connect it in Settings</Link> : 'Ask a super admin to connect it.'}</div></div>
  </div>;
}

export function LineChart({ labels, series, previous, height = 220, fmt, zero = true, label = 'Chart' }: { labels: string[]; series: number[]; previous?: number[]; height?: number; fmt: (n: number) => string; zero?: boolean; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => { const ro = new ResizeObserver(e => setW(e[0].contentRect.width)); if (ref.current) ro.observe(ref.current); return () => ro.disconnect(); }, []);
  if (!series.length) return null;
  const pad = { l: 48, r: 8, t: 10, b: 24 };
  const hi = Math.max(...series, ...(previous || [])), lo0 = Math.min(...series, ...(previous || []));
  // totals like followers sit far from zero: fit the axis to the values instead
  const lo = zero ? 0 : lo0 - Math.max(1, hi - lo0) * .2;
  const max = zero ? Math.max(1, hi) * 1.12 : hi + Math.max(1, hi - lo0) * .2;
  const top = zero ? max / 1.12 : hi;
  const x = (i: number) => pad.l + (series.length <= 1 ? (w - pad.l - pad.r) / 2 : (i / (series.length - 1)) * (w - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - (v - lo) / (max - lo)) * (height - pad.t - pad.b);
  const path = (arr: number[]) => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const every = Math.ceil(labels.length / Math.max(2, Math.floor(w / 74)));
  return <div ref={ref} style={{ position: 'relative' }}>
    <svg width="100%" height={height} onMouseLeave={() => setHover(null)} role="img" aria-label={label}
      onMouseMove={e => { const r = (e.currentTarget as SVGElement).getBoundingClientRect(); const i = Math.round(((e.clientX - r.left - pad.l) / (w - pad.l - pad.r)) * (series.length - 1)); setHover(Math.max(0, Math.min(series.length - 1, i))); }}>
      {[0, .5, 1].map(f => { const v = zero ? top * f : lo0 + (top - lo0) * f; return <g key={f}><line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} style={{ stroke: 'var(--line-2)' }} /><text x={pad.l - 8} y={y(v) + 3.5} textAnchor="end" fontSize="10" style={{ fill: 'var(--ink-3)' }}>{fmt(v)}</text></g>; })}
      {labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle'} fontSize="10" style={{ fill: 'var(--ink-3)' }}>{l}</text>)}
      {previous && <path d={path(previous)} fill="none" style={{ stroke: 'var(--blush)' }} strokeWidth="1.75" strokeDasharray="3 4" />}
      <path key={series.join(',')} className="trend-line" pathLength={1} d={path(series)} fill="none" style={{ stroke: 'var(--accent)' }} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {hover != null && <g><line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={height - pad.b} style={{ stroke: 'var(--line)' }} strokeDasharray="2 3" /><circle cx={x(hover)} cy={y(series[hover])} r="4" style={{ fill: 'var(--accent)', stroke: '#fff' }} strokeWidth="2" /></g>}
    </svg>
    {hover != null && <div className="pop small" style={{ top: 0, left: Math.min(Math.max(0, x(hover) - 80), w - 170), padding: '6px 10px', pointerEvents: 'none' }}>
      <b>{labels[hover]}</b> · {fmt(series[hover])}{previous && <span className="muted"> · before {fmt(previous[hover] || 0)}</span>}
    </div>}
  </div>;
}

export function Spark({ values, w = 90, h = 26 }: { values: number[]; w?: number; h?: number }) {
  const max = Math.max(1, ...values);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${(i / Math.max(1, values.length - 1)) * w},${h - (v / max) * (h - 2) - 1}`).join('');
  return <svg width={w} height={h}><path d={d} fill="none" style={{ stroke: 'var(--powder)' }} strokeWidth="1.5" /></svg>;
}

export function BarList({ rows, fmt }: { rows: { label: ReactNode; value: number; sub?: ReactNode; max?: number; over?: boolean }[]; fmt: (n: number) => string }) {
  const max = Math.max(1, ...rows.map(r => r.max ?? r.value));
  return <div className="stack" style={{ gap: 12 }}>{rows.map((r, i) => <div key={i}>
    <div className="row nowrap" style={{ justifyContent: 'space-between', marginBottom: 5, gap: 12 }}><span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</span><b className="num">{fmt(r.value)}</b></div>
    <div className="bar-track"><div className={'bar-fill' + (r.over ? ' over' : '')} style={{ width: `${Math.min(100, (r.value / max) * 100)}%` }} /></div>
    {r.sub && <div className="tiny muted" style={{ marginTop: 4 }}>{r.sub}</div>}
  </div>)}</div>;
}

// Google Drive / Docs / Figma / Canva previews; Drive stays the home of the file
export function embedUrl(url?: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname === 'docs.google.com') return url.replace(/\/(edit|view)([?#].*)?$/, '/preview');
    if (u.hostname === 'drive.google.com') {
      const m = url.match(/\/file\/d\/([^/]+)/), f = url.match(/\/folders\/([^/?#]+)/), o = u.searchParams.get('id');
      if (m) return `https://drive.google.com/file/d/${m[1]}/preview`;
      if (f) return `https://drive.google.com/embeddedfolderview?id=${f[1]}#grid`;
      if (o) return `https://drive.google.com/file/d/${o}/preview`;
    }
    if (/(^|\.)figma\.com$/.test(u.hostname)) return `https://www.figma.com/embed?embed_host=asani&url=${encodeURIComponent(url)}`;
    if (/(^|\.)canva\.com$/.test(u.hostname) && /\/view/.test(u.pathname)) return url.split('?')[0] + '?embed';
  } catch { /* not a url */ }
  return null;
}
// What a pasted or uploaded link is, so it can be shown the right way
export type MediaKind = 'image' | 'video' | 'embed' | 'link';
const VIDEO = /\.(mp4|m4v|mov|webm|ogv)$/i, IMAGE = /\.(png|jpe?g|gif|webp|avif|heic|svg)$/i;
export function mediaKind(url?: string | null): MediaKind | null {
  if (!url) return null;
  const path = url.split(/[?#]/)[0];
  if (VIDEO.test(path)) return 'video';
  if (IMAGE.test(path)) return 'image';
  if (embedUrl(url)) return 'embed';
  if (path.startsWith('/api/files/')) return 'link';  // an uploaded document
  return /^https?:\/\//.test(url) ? 'image' : 'link'; // a plain web address: try it as a picture
}
// Drive files have a thumbnail the viewer can see if they have access to the file
export function driveThumb(url?: string | null) {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.hostname !== 'drive.google.com') return null;
    const id = url.match(/\/file\/d\/([^/]+)/)?.[1] || u.searchParams.get('id');
    return id ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w800` : null;
  } catch { return null; }
}
// A small picture of an image, video or Drive file, for tiles like the feed preview
export function Media({ src, alt = '', fallback = null }: { src?: string | null; alt?: string; fallback?: ReactNode }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [src]);
  const kind = mediaKind(src);
  const thumb = kind === 'embed' ? driveThumb(src) : null;
  if (!src || failed) return <>{fallback}</>;
  if (kind === 'video') return <video src={src + '#t=0.1'} muted playsInline preload="metadata" aria-label={alt} onError={() => setFailed(true)} />;
  if (kind === 'image') return <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />;
  if (thumb) return <img src={thumb} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
  return <>{fallback}</>;
}
// Full preview: plays videos, shows images, embeds Drive / Docs / Figma / Canva
export function MediaPreview({ src }: { src?: string | null }) {
  const kind = mediaKind(src);
  if (!src) return null;
  if (kind === 'video') return <video className="media-preview" src={src} controls playsInline preload="metadata" />;
  if (kind === 'image') return <img className="media-preview" src={src} alt="" />;
  if (kind === 'embed') return <Embed url={src} />;
  return <a className="btn ghost sm" href={src} target="_blank" rel="noreferrer">Open file {I.ext}</a>;
}

export function Embed({ url }: { url: string }) {
  const src = embedUrl(url);
  return src ? <iframe className="embed" src={src} title="Preview" allow="clipboard-write" loading="lazy" /> : null;
}

// a three-dot menu for a card or row: Edit, Duplicate, Delete and the like.
// It floats above the page (rendered at the top level), so cards that clip, scroll or lift can't trap it.
export function MoreMenu({ label, items }: { label: string; items: { label: string; onClick: () => void; danger?: boolean }[] }) {
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null), pop = useRef<HTMLDivElement>(null);
  // where the menu goes: under its button, or above it near the bottom of the screen
  const place = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return null;
    const below = window.innerHeight - r.bottom > 44 * items.length + 24;
    return { top: below ? r.bottom + 4 : Math.max(8, r.top - 4 - (44 * items.length + 12)), right: Math.max(8, window.innerWidth - r.right) };
  };
  const open = !!at;
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!ref.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node)) setAt(null); };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setAt(null);
    const follow = () => setAt(place());   // stays with its button when the page or a row scrolls
    document.addEventListener('pointerdown', close, true); document.addEventListener('keydown', key);
    window.addEventListener('scroll', follow, true); window.addEventListener('resize', follow);
    return () => { document.removeEventListener('pointerdown', close, true); document.removeEventListener('keydown', key); window.removeEventListener('scroll', follow, true); window.removeEventListener('resize', follow); };
  }, [open]);
  if (!items.length) return null;
  const toggle = () => setAt(at ? null : place());
  return <span ref={ref} className={'more-menu' + (at ? ' open' : '')} onClick={e => e.stopPropagation()} draggable={false} onDragStart={e => e.preventDefault()}>
    <button type="button" className="icon-btn more-btn" aria-label={label} aria-haspopup="menu" aria-expanded={!!at} onClick={toggle}>{I.dots}</button>
    {at && createPortal(<div ref={pop} className="pop menu more-pop" role="menu" style={{ position: 'fixed', top: at.top, right: at.right, left: 'auto', zIndex: 95 }} onClick={e => e.stopPropagation()}>
      {items.map(i => <button key={i.label} type="button" role="menuitem" className={i.danger ? 'danger' : ''} onClick={() => { setAt(null); i.onClick(); }}>{i.label}</button>)}</div>, document.body)}
  </span>;
}

// a number that counts up to its value when it first appears or changes; still and exact for reduced motion
const motionOff = () => typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || (navigator as any).webdriver;
export function CountUp({ value, format = (n: number) => String(Math.round(n)), ms = 700 }: { value: number; format?: (n: number) => string; ms?: number }) {
  const [shown, setShown] = useState(() => motionOff() ? value : 0);
  const from = useRef(shown);
  useEffect(() => {
    if (motionOff() || !isFinite(value)) { setShown(value); return; }
    const start = performance.now(), a = from.current, b = value;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / ms), e = 1 - Math.pow(1 - p, 3);
      const v = a + (b - a) * e; setShown(v); from.current = v;
      if (p < 1) raf = requestAnimationFrame(tick); else { setShown(b); from.current = b; }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <span className="count-up" data-value={value}>{format(Number.isInteger(value) ? Math.round(shown) : shown)}</span>;
}

// the received / acted counts behind a rate, shown on hover or focus (kept on screen even inside scrolling tables)
export function RateTip({ tip, children }: { tip: string | null; children: ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  if (!tip) return <>{children}</>;
  const show = (e: SyntheticEvent<HTMLElement>) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: r.left + r.width / 2, y: r.top }); };
  return <span className="rate-tip" tabIndex={0} aria-label={tip} onMouseEnter={show} onFocus={show} onMouseLeave={() => setAt(null)} onBlur={() => setAt(null)}>
    {children}{at && <span className="rate-bubble" role="tooltip" style={{ left: at.x, top: at.y }}>{tip.split(' · ').map(t => <span key={t}>{t}</span>)}</span>}
  </span>;
}
