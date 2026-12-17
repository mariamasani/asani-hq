import { useEffect, useRef } from 'react';
import { LAND_DOTS } from '../shared/globe-data';

// The Home globe: a slowly turning blush-pink globe drawn on a canvas. Each real Shopify order from today pulses softly
// where it was sent; orders from earlier this week rest as small cherry dots. With no orders, it simply turns and breathes.
export type GlobePoint = { lat: number; lng: number; at: string; today: boolean };

const RAD = Math.PI / 180;
const TILT = -16 * RAD;          // a little of the northern hemisphere towards us
const SPIN = 2.4 * RAD;          // degrees a second: one turn every two and a half minutes
const PULSE = 3600;              // ms per ping
const land = (() => { const out: { la: number; lo: number }[] = []; for (let i = 0; i < LAND_DOTS.length; i += 2) out.push({ la: LAND_DOTS[i] / 10 * RAD, lo: LAND_DOTS[i + 1] / 10 * RAD }); return out; })();
const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function Globe({ points, label }: { points: GlobePoint[]; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pts = useRef(points);
  const born = useRef(new Map<string, number>());   // when each order first appeared here, so a new one arrives with a brighter burst
  useEffect(() => {
    const now = performance.now(), first = born.current.size === 0;
    for (const p of points) { const k = `${p.at}|${p.lat}|${p.lng}`; if (!born.current.has(k)) born.current.set(k, first ? -1 : now); }
    pts.current = points;
  }, [points]);

  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const ctx = cv.getContext('2d'); if (!ctx) return;
    let raf = 0, w = 0, h = 0, dpr = 1;
    const size = () => { const r = cv.getBoundingClientRect(); dpr = Math.min(2, window.devicePixelRatio || 1); w = r.width; h = r.height; cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); };
    size();
    const ro = new ResizeObserver(() => { size(); if (still) draw(performance.now()); }); ro.observe(cv);
    const still = reduced();
    const start = performance.now();
    // start with the UK a little left of centre, turning east
    const lng0 = -25 * RAD;

    const draw = (t: number) => {
      const el = (t - start) / 1000;
      const rot = lng0 + (still ? 0 : el * SPIN);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const R = Math.min(w, h) * 0.335, cx = w * 0.57, cy = h * 0.45;
      const breathe = still ? 0 : Math.sin(el * 0.8) * 0.5 + 0.5;

      // a soft halo around the globe
      const halo = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.55);
      halo.addColorStop(0, `rgba(240, 170, 190, ${0.32 + breathe * 0.08})`); halo.addColorStop(1, 'rgba(240, 170, 190, 0)');
      ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, R * 1.55, 0, Math.PI * 2); ctx.fill();

      // the sphere: pearl light top left, blush, a deeper rose at the edge
      const body = ctx.createRadialGradient(cx - R * 0.38, cy - R * 0.42, R * 0.08, cx, cy, R);
      body.addColorStop(0, '#FFFFFF'); body.addColorStop(0.35, '#FBE6EC'); body.addColorStop(0.8, '#F1C3D0'); body.addColorStop(1, '#E6A3B7');
      ctx.fillStyle = body; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();

      // land, as a fine dot matrix that fades towards the edge
      const sinT = Math.sin(TILT), cosT = Math.cos(TILT);
      const project = (la: number, lo: number) => {
        const d = lo - rot, cl = Math.cos(la);
        const z = cosT * cl * Math.cos(d) - sinT * Math.sin(la);   // towards us
        const x = cl * Math.sin(d), y = sinT * cl * Math.cos(d) + cosT * Math.sin(la);
        return { x: cx + x * R, y: cy - y * R, z };
      };
      for (const p of land) {
        const q = project(p.la, p.lo); if (q.z <= 0.02) continue;
        ctx.fillStyle = `rgba(176, 72, 108, ${0.16 + q.z * 0.5})`;
        const s = 0.7 + q.z * 0.85;
        ctx.beginPath(); ctx.arc(q.x, q.y, s, 0, Math.PI * 2); ctx.fill();
      }

      // a slow sheen that sweeps across, so the idle globe still feels alive
      if (!still) {
        const sx = cx + Math.sin(el * 0.35) * R * 0.9;
        const sheen = ctx.createRadialGradient(sx, cy - R * 0.3, 0, sx, cy - R * 0.3, R * 0.9);
        sheen.addColorStop(0, 'rgba(255,255,255,0.22)'); sheen.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip(); ctx.fillStyle = sheen; ctx.fillRect(cx - R, cy - R, R * 2, R * 2); ctx.restore();
      }
      // a fine rim
      ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, R - 0.5, 0, Math.PI * 2); ctx.stroke();

      // orders: today's pulse, earlier ones rest as small dots
      const list = pts.current;
      list.forEach((p, i) => {
        const q = project(p.lat * RAD, p.lng * RAD); if (q.z <= 0.05) return;
        const fade = Math.min(1, q.z * 1.6);
        if (!p.today) { ctx.fillStyle = `rgba(190, 40, 86, ${0.45 * fade})`; ctx.beginPath(); ctx.arc(q.x, q.y, 1.8, 0, Math.PI * 2); ctx.fill(); return; }
        const b = born.current.get(`${p.at}|${p.lat}|${p.lng}`) ?? -1;
        const fresh = b > 0 && t - b < 8000;
        const phase = still ? 0.35 : (((t + i * 997) % PULSE) / PULSE);
        const ring = (fresh ? 26 : 16) * phase;
        ctx.strokeStyle = `rgba(214, 69, 111, ${(1 - phase) * 0.75 * fade})`; ctx.lineWidth = fresh ? 1.8 : 1.3;
        ctx.beginPath(); ctx.arc(q.x, q.y, 2 + ring, 0, Math.PI * 2); ctx.stroke();
        ctx.save(); ctx.shadowColor = 'rgba(214, 69, 111, 0.9)'; ctx.shadowBlur = fresh ? 16 : 10;
        ctx.fillStyle = `rgba(206, 46, 94, ${0.95 * fade})`; ctx.beginPath(); ctx.arc(q.x, q.y, fresh ? 3.4 : 2.6, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      });
      if (!still) raf = requestAnimationFrame(draw);
    };
    if (still) draw(performance.now()); else raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, []);

  return <canvas ref={ref} className="globe-canvas" role="img" aria-label={label} />;
}
