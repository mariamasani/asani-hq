// The Sales page's two pictures: the revenue line on its petal-pink panel, and the channel donut.
// Both draw only what Shopify returned; empty stretches stay at zero rather than being smoothed into sales.
import { useEffect, useRef, useState } from 'react';
import { niceMax } from './charts';

// a smooth line that never overshoots: monotone cubic (Fritsch–Carlson), so a quiet day never dips below zero
export function smoothPath(pts: [number, number][]) {
  const n = pts.length;
  if (n < 2) return '';
  if (n === 2) return `M${pts[0][0]},${pts[0][1]}L${pts[1][0]},${pts[1][1]}`;
  const dx: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) { dx.push(pts[i + 1][0] - pts[i][0]); m.push((pts[i + 1][1] - pts[i][1]) / (dx[i] || 1)); }
  const t: number[] = [m[0]];
  for (let i = 1; i < n - 1; i++) t.push(m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2);
  t.push(m[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  const f = (v: number) => v.toFixed(1);
  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${f(pts[i][0] + h)},${f(pts[i][1] + t[i] * h)} ${f(pts[i + 1][0] - h)},${f(pts[i + 1][1] - t[i + 1] * h)} ${f(pts[i + 1][0])},${f(pts[i + 1][1])}`;
  }
  return d;
}

export const ROSE_LINE = '#C2507A';

export function RevenueChart({ labels, series, previous, orders, fmt, fmtAxis, height = 290, pulse = 0, compareLabel }: {
  labels: string[]; series: number[]; previous?: number[]; orders?: number[]; fmt: (n: number) => string; fmtAxis: (n: number) => string;
  height?: number; pulse?: number; compareLabel: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(800);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => { const ro = new ResizeObserver(e => setW(Math.max(280, e[0].contentRect.width))); if (ref.current) ro.observe(ref.current); return () => ro.disconnect(); }, []);
  const n = labels.length;
  const pad = { l: 54, r: 18, t: 18, b: 30 };
  const top = niceMax(Math.max(1, ...series, ...(previous || [])) * 1.08);
  const x = (i: number) => pad.l + (n <= 1 ? 0 : (i / (n - 1)) * (w - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - v / top) * (height - pad.t - pad.b);
  const pts = series.map((v, i) => [x(i), y(v)] as [number, number]);
  const line = smoothPath(pts);
  const base = y(0);
  const area = line ? `${line}L${x(n - 1).toFixed(1)},${base}L${x(0).toFixed(1)},${base}Z` : '';
  const prev = previous && previous.some(v => v > 0) ? smoothPath(previous.map((v, i) => [x(i), y(v)])) : '';
  const every = Math.ceil(n / Math.max(2, Math.floor((w - pad.l) / 78)));
  const sig = labels.join('|');   // a new period draws in afresh; new sales in the same period ease the line up instead
  const h = hover;
  const last = n - 1;
  return <div ref={ref} className="rev-chart" onMouseLeave={() => setHover(null)}>
    <svg width="100%" height={height} role="img" aria-label={`Revenue over ${n} ${n === 1 ? 'point' : 'points'}, ${fmt(series.reduce((a, b) => a + b, 0))} in total`}
      onMouseMove={e => { const r = e.currentTarget.getBoundingClientRect(); const i = Math.round(((e.clientX - r.left - pad.l) / (w - pad.l - pad.r)) * (n - 1)); setHover(Math.max(0, Math.min(n - 1, i))); }}>
      <defs>
        <linearGradient id="rev-fill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={ROSE_LINE} stopOpacity="0.26" />
          <stop offset="55%" stopColor="#E89AB4" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <filter id="rev-glow" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="5" /></filter>
      </defs>
      {[0, top / 2, top].map((v, k) => <g key={k}>
        <line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} className={'rev-grid' + (k === 0 ? ' base' : '')} />
        <text x={pad.l - 10} y={y(v) + 4} textAnchor="end" className="rev-axis">{fmtAxis(v)}</text></g>)}
      {labels.map((l, i) => (i % every === 0 || i === last) && (i === last || last - i >= every * 0.6) &&
        <text key={i} x={x(i)} y={height - 8} textAnchor={i === 0 ? 'start' : i === last ? 'end' : 'middle'} className="rev-axis">{l}</text>)}
      {prev && <path className="rev-prev" d={prev} fill="none" />}
      <g key={sig} className="rev-draw">
        <path className="rev-area" d={area} fill="url(#rev-fill)" />
        <path className="rev-glow" d={line} fill="none" stroke={ROSE_LINE} filter="url(#rev-glow)" />
        <path className="rev-line" d={line} pathLength={1} fill="none" stroke={ROSE_LINE} />
        {n > 0 && <g className="rev-end" style={{ transform: `translate(${x(last)}px, ${y(series[last])}px)` }}>
          <circle key={pulse} className={'rev-halo' + (pulse ? ' go' : '')} r="7" />
          <circle r="5" fill={ROSE_LINE} stroke="#fff" strokeWidth="2.5" />
        </g>}
      </g>
      {h != null && <g className="rev-hover"><line x1={x(h)} x2={x(h)} y1={pad.t} y2={base} />
        <circle cx={x(h)} cy={y(series[h])} r="5.5" fill="#fff" stroke={ROSE_LINE} strokeWidth="2.5" /></g>}
    </svg>
    {h != null && <div className="rev-tip" style={{ left: Math.min(Math.max(0, x(h) - 85), w - 180) }}>
      <span className="tiny muted">{labels[h]}</span>
      <b className="num">{fmt(series[h])}</b>
      {orders && <span className="tiny">{orders[h]} order{orders[h] === 1 ? '' : 's'}</span>}
      {previous && <span className="tiny muted">{compareLabel}: {fmt(previous[h])}</span>}
    </div>}
  </div>;
}

// the channel donut: slices in a fixed colour per channel, a 2px gap between them, hatched grey for unattributed
export type Slice = { key: string; label: string; value: number; colour: string; hatch?: boolean };
export function Donut({ slices, size = 220, thickness = 30, active, onActive, children }: {
  slices: Slice[]; size?: number; thickness?: number; active?: string | null; onActive?: (k: string | null) => void; children?: React.ReactNode;
}) {
  const r = (size - thickness) / 2 - 4, C = 2 * Math.PI * r;
  const total = slices.reduce((a, s) => a + s.value, 0);
  const shown = slices.filter(s => s.value > 0);
  const gap = shown.length > 1 ? 2.5 : 0;
  let at = 0;
  return <div className="donut" style={{ width: size, height: size }}>
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={shown.map(s => `${s.label} ${Math.round(s.value / total * 100)}%`).join(', ')}>
      <defs><pattern id="donut-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="6" height="6" fill="#D5D9E1" /><line x1="0" y1="0" x2="0" y2="6" stroke="#B4BAC6" strokeWidth="2.2" /></pattern></defs>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#F3F4F7" strokeWidth={thickness} />
      <g transform={`rotate(-90 ${size / 2} ${size / 2})`}>
        {total > 0 && shown.map((s, i) => {
          const len = (s.value / total) * C, start = at; at += len;
          return <circle key={s.key} data-key={s.key} className={'donut-seg' + (active && active !== s.key ? ' dim' : '') + (active === s.key ? ' on' : '')}
            cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.hatch ? 'url(#donut-hatch)' : s.colour} strokeWidth={thickness}
            strokeDasharray={`${Math.max(0.5, len - gap)} ${C}`} strokeDashoffset={-start}
            style={{ ['--len' as any]: Math.max(0.5, len - gap), ['--C' as any]: C, animationDelay: `${i * 70}ms` }}
            onMouseEnter={() => onActive?.(s.key)} onMouseLeave={() => onActive?.(null)} />;
        })}
      </g>
    </svg>
    <div className="donut-mid">{children}</div>
  </div>;
}
