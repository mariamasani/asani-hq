// Charts for the Reporting page: one series each, one axis, a soft flat fill under the line (no gradients),
// a hover crosshair with the day and value, and a gentle draw-in that plays only when the data itself changes.
import { useEffect, useRef, useState } from 'react';

export type Point = { label: string; value: number | null };

// a line drawn through the days that have a figure; days without one leave a gap rather than a made-up 0
export function linePath(points: Point[], x: (i: number) => number, y: (v: number) => number) {
  let d = '', open = false;
  points.forEach((p, i) => {
    if (p.value == null) { open = false; return; }
    d += `${open ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`;
    open = true;
  });
  return d;
}
// the filled area under each unbroken run of days
export function areaPath(points: Point[], x: (i: number) => number, y: (v: number) => number, base: number) {
  const runs: number[][] = [];
  let run: number[] = [];
  points.forEach((p, i) => { if (p.value == null) { if (run.length) runs.push(run); run = []; } else run.push(i); });
  if (run.length) runs.push(run);
  return runs.map(r => `M${x(r[0]).toFixed(1)},${base.toFixed(1)}` + r.map(i => `L${x(i).toFixed(1)},${y(points[i].value!).toFixed(1)}`).join('') + `L${x(r[r.length - 1]).toFixed(1)},${base.toFixed(1)}Z`).join('');
}
// a nice round top for the axis
export function niceMax(v: number) {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v))), n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

export function TrendChart({ points, colour, fill, fmt, height = 220, zero = true, area = true, label, compare, compareLabel = 'Previous period' }: {
  points: Point[]; colour: string; fill?: string; fmt: (n: number) => string; height?: number; zero?: boolean; area?: boolean; label: string;
  compare?: Point[];   // the same stretch of the period before, as a quiet dashed line
  compareLabel?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => { const ro = new ResizeObserver(e => setW(e[0].contentRect.width)); if (ref.current) ro.observe(ref.current); return () => ro.disconnect(); }, []);
  const vals = points.map(p => p.value).filter((v): v is number => v != null);
  if (vals.length < 2) return null;
  const pad = { l: 44, r: 10, t: 12, b: 26 };
  const cvals = (compare || []).map(p => p.value).filter((v): v is number => v != null);
  const hi = Math.max(...vals, ...cvals), lo0 = Math.min(...vals);
  // totals like followers sit far from zero, so their axis fits the values
  const lo = zero ? 0 : Math.max(0, lo0 - Math.max(1, hi - lo0) * .25);
  const top = zero ? niceMax(hi * 1.05) : hi + Math.max(1, hi - lo0) * .25;
  const x = (i: number) => pad.l + (points.length <= 1 ? 0 : (i / (points.length - 1)) * (w - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - (v - lo) / (top - lo || 1)) * (height - pad.t - pad.b);
  const every = Math.ceil(points.length / Math.max(2, Math.floor(w / 70)));
  const sig = points.map(p => p.label + ':' + p.value).join('|');   // replay the draw-in only when the data changes
  const ticks = [lo, lo + (top - lo) / 2, top];
  const h = hover != null && points[hover]?.value != null ? hover : null;
  return <div ref={ref} className="trend" style={{ position: 'relative' }}>
    <svg width="100%" height={height} role="img" aria-label={`${label}: ${vals.length} days, from ${fmt(vals[0])} to ${fmt(vals[vals.length - 1])}`}
      onMouseLeave={() => setHover(null)}
      onMouseMove={e => { const r = (e.currentTarget as SVGElement).getBoundingClientRect(); const i = Math.round(((e.clientX - r.left - pad.l) / (w - pad.l - pad.r)) * (points.length - 1)); setHover(Math.max(0, Math.min(points.length - 1, i))); }}>
      {ticks.map((v, n) => <g key={n}><line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} className="grid-line" />
        <text x={pad.l - 8} y={y(v) + 3.5} textAnchor="end" className="axis">{fmt(v)}</text></g>)}
      {points.map((p, i) => i % every === 0 && <text key={i} x={x(i)} y={height - 7} textAnchor={i === 0 ? 'start' : i === points.length - 1 ? 'end' : 'middle'} className="axis">{p.label}</text>)}
      {compare && cvals.length > 1 && <path className="trend-compare" d={linePath(compare, x, y)} fill="none" strokeWidth="1.5" strokeDasharray="4 4" />}
      <g key={sig}>
        {area && <path className="trend-area" d={areaPath(points, x, y, y(lo))} fill={fill || colour} />}
        <path className="trend-line" d={linePath(points, x, y)} pathLength={1} fill="none" stroke={colour} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      </g>
      {h != null && <g><line x1={x(h)} x2={x(h)} y1={pad.t} y2={height - pad.b} className="crosshair" />
        <circle cx={x(h)} cy={y(points[h].value!)} r="4.5" fill={colour} stroke="#fff" strokeWidth="2" /></g>}
    </svg>
    {h != null && <div className="chart-tip" style={{ left: Math.min(Math.max(0, x(h) - 70), w - 150) }}>
      <span className="tiny muted">{points[h].label}</span><b className="num">{fmt(points[h].value!)}</b>
      {compare?.[h]?.value != null && <span className="tiny muted">{compareLabel}: {fmt(compare[h].value!)}</span>}</div>}
  </div>;
}

// a tiny trend line for a metric card; decorative, the card shows the number
export function Sparkline({ values, colour, w = 96, h = 30 }: { values: (number | null)[]; colour: string; w?: number; h?: number }) {
  const vals = values.filter((v): v is number => v != null);
  if (vals.length < 2) return null;
  const max = Math.max(...vals), min = Math.min(0, ...vals);
  const pts = values.map((v, i) => ({ label: String(i), value: v }));
  const x = (i: number) => 1 + (i / Math.max(1, values.length - 1)) * (w - 2);
  const y = (v: number) => h - 2 - ((v - min) / (max - min || 1)) * (h - 4);
  return <svg width={w} height={h} className="spark" aria-hidden="true" key={values.join(',')}>
    <path className="trend-area" d={areaPath(pts, x, y, h)} fill={colour} />
    <path className="trend-line" d={linePath(pts, x, y)} pathLength={1} fill="none" stroke={colour} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
  </svg>;
}

// stacked columns for two parts of one total (e.g. campaign and flow revenue), with a legend, hover details and a gentle grow-in
export function StackedBars({ labels, a, b, colours, names, fmt, height = 220, label }: {
  labels: string[]; a: (number | null)[]; b: (number | null)[]; colours: [string, string]; names: [string, string]; fmt: (n: number) => string; height?: number; label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => { const ro = new ResizeObserver(e => setW(e[0].contentRect.width)); if (ref.current) ro.observe(ref.current); return () => ro.disconnect(); }, []);
  const totals = labels.map((_, i) => (a[i] ?? 0) + (b[i] ?? 0));
  const pad = { l: 48, r: 8, t: 10, b: 26 };
  const top = niceMax(Math.max(1, ...totals) * 1.05);
  const slot = (w - pad.l - pad.r) / Math.max(1, labels.length), bw = Math.max(3, Math.min(28, slot * 0.62));
  const y = (v: number) => pad.t + (1 - v / top) * (height - pad.t - pad.b);
  const every = Math.ceil(labels.length / Math.max(2, Math.floor(w / 70)));
  const sig = labels.join(',') + totals.join(',');
  return <div ref={ref} className="trend stacked" style={{ position: 'relative' }}>
    <svg width="100%" height={height} role="img" aria-label={`${label}: ${labels.length} periods`} onMouseLeave={() => setHover(null)}>
      {[0, top / 2, top].map((v, n) => <g key={n}><line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} className="grid-line" /><text x={pad.l - 8} y={y(v) + 3.5} textAnchor="end" className="axis">{fmt(v)}</text></g>)}
      {labels.map((l, i) => i % every === 0 && <text key={'l' + i} x={pad.l + slot * i + slot / 2} y={height - 8} textAnchor="middle" className="axis">{l}</text>)}
      <g key={sig} className="bars-in">
        {labels.map((_, i) => {
          const x = pad.l + slot * i + (slot - bw) / 2, av = a[i] ?? 0, bv = b[i] ?? 0;
          // 2px white gap between the two parts
          return <g key={i} onMouseEnter={() => setHover(i)}>
            <rect x={pad.l + slot * i} y={pad.t} width={slot} height={height - pad.t - pad.b} fill="transparent" />
            {av > 0 && <rect x={x} y={y(av)} width={bw} height={y(0) - y(av)} rx={Math.min(4, bw / 2)} fill={colours[0]} />}
            {bv > 0 && <rect x={x} y={y(av + bv)} width={bw} height={Math.max(0, y(av) - y(av + bv) - (av > 0 ? 2 : 0))} rx={Math.min(4, bw / 2)} fill={colours[1]} />}
          </g>;
        })}
      </g>
      {hover != null && <rect x={pad.l + slot * hover} y={pad.t} width={slot} height={height - pad.t - pad.b} className="bar-hover" />}
    </svg>
    {hover != null && <div className="chart-tip" style={{ left: Math.min(Math.max(0, pad.l + slot * hover - 60), w - 170) }}>
      <span className="tiny muted">{labels[hover]}</span>
      <span className="tip-row"><i style={{ background: colours[0] }} />{names[0]} <b className="num">{a[hover] == null ? '—' : fmt(a[hover]!)}</b></span>
      <span className="tip-row"><i style={{ background: colours[1] }} />{names[1]} <b className="num">{b[hover] == null ? '—' : fmt(b[hover]!)}</b></span>
    </div>}
  </div>;
}

// a few lines on one scale, for comparing (e.g. products); a legend names them, the hover shows each value
export function MultiLine({ labels, series, fmt, height = 240, label }: {
  labels: string[]; series: { name: string; colour: string; values: number[] }[]; fmt: (n: number) => string; height?: number; label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => { const ro = new ResizeObserver(e => setW(e[0].contentRect.width)); if (ref.current) ro.observe(ref.current); return () => ro.disconnect(); }, []);
  if (labels.length < 2 || !series.length) return null;
  const pad = { l: 44, r: 10, t: 12, b: 26 };
  const top = niceMax(Math.max(1, ...series.flatMap(s => s.values)) * 1.05);
  const x = (i: number) => pad.l + (i / (labels.length - 1)) * (w - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / top) * (height - pad.t - pad.b);
  const every = Math.ceil(labels.length / Math.max(2, Math.floor(w / 70)));
  const sig = series.map(s => s.name + s.values.join(',')).join('|');
  return <div ref={ref} className="trend" style={{ position: 'relative' }}>
    <svg width="100%" height={height} role="img" aria-label={`${label}: ${series.map(s => s.name).join(', ')}`} onMouseLeave={() => setHover(null)}
      onMouseMove={e => { const r = (e.currentTarget as SVGElement).getBoundingClientRect(); const i = Math.round(((e.clientX - r.left - pad.l) / (w - pad.l - pad.r)) * (labels.length - 1)); setHover(Math.max(0, Math.min(labels.length - 1, i))); }}>
      {[0, top / 2, top].map((v, n) => <g key={n}><line x1={pad.l} x2={w - pad.r} y1={y(v)} y2={y(v)} className="grid-line" />
        <text x={pad.l - 8} y={y(v) + 3.5} textAnchor="end" className="axis">{fmt(v)}</text></g>)}
      {labels.map((l, i) => i % every === 0 && <text key={i} x={x(i)} y={height - 7} textAnchor={i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle'} className="axis">{l}</text>)}
      <g key={sig}>{series.map(s => <path key={s.name} className="trend-line" d={linePath(s.values.map((v, i) => ({ label: labels[i], value: v })), x, y)} pathLength={1}
        fill="none" stroke={s.colour} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />)}</g>
      {hover != null && <g><line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={height - pad.b} className="crosshair" />
        {series.map(s => <circle key={s.name} cx={x(hover)} cy={y(s.values[hover])} r="4" fill={s.colour} stroke="#fff" strokeWidth="2" />)}</g>}
    </svg>
    {hover != null && <div className="chart-tip" style={{ left: Math.min(Math.max(0, x(hover) - 80), w - 190) }}>
      <span className="tiny muted">{labels[hover]}</span>
      {series.map(s => <span key={s.name} className="tip-row"><i style={{ background: s.colour }} />{s.name}<b className="num">{fmt(s.values[hover])}</b></span>)}</div>}
  </div>;
}
