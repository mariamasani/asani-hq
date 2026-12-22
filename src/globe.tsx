import { useEffect, useRef } from 'react';
import { LAND_DOTS } from '../shared/globe-data';

// The Home globe, drawn on a canvas: a softly lit sphere that turns slowly, pearl and blush by day and midnight blue at
// night (with faint stars and glowing continents). Pink markers show where real Shopify orders went; today's pulse gently.
// Hovering a marker shows the country, its orders and revenue.
export type GlobePlace = { country: string; lat: number; lng: number; ordersToday: number; revenueToday: number; ordersWeek: number; revenueWeek: number };
export type GlobeMode = 'day' | 'night';
export const globeMode = (d = new Date()): GlobeMode => { const h = d.getHours(); return h >= 7 && h < 19 ? 'day' : 'night'; };

const RAD = Math.PI / 180;
const TILT = -18 * RAD;
const SPIN = 2 * RAD;            // degrees a second: a full turn every three minutes
const PULSE = 4200;
const LIGHT = (() => { const v = [-0.55, 0.5, 0.67]; const l = Math.hypot(...v); return v.map(x => x / l); })();   // upper left, in front
const land = (() => { const out: { la: number; lo: number }[] = []; for (let i = 0; i < LAND_DOTS.length; i += 2) out.push({ la: LAND_DOTS[i] / 10 * RAD, lo: LAND_DOTS[i + 1] / 10 * RAD }); return out; })();
// a fixed scatter of stars for the night sky (decoration, not data)
const stars = (() => { let s = 7; const r = () => (s = (s * 16807) % 2147483647) / 2147483647; return Array.from({ length: 90 }, () => ({ x: r(), y: r(), size: 0.4 + r() * 0.9, tw: r() * Math.PI * 2 })); })();
const reduced = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const THEME = {
  day: { bg: ['#FFFDFC', '#FBF3F4'], sphere: ['#FFFFFF', '#F8EBEE', '#EBCBD5', '#D9A9B9'], land: [150, 92, 112], landLo: 0.14, landHi: 0.62, rim: 'rgba(255,255,255,0.85)', halo: 'rgba(232, 178, 196, 0.28)', haloOut: 'rgba(232, 178, 196, 0)', ping: [201, 63, 104] },
  // dusk rather than black: plum and rose, so the pink stays at night
  night: { bg: ['#4A2C4E', '#6B3F62'], sphere: ['#D79AB5', '#A86A8E', '#7A4A6E', '#56324F'], land: [255, 214, 226], landLo: 0.3, landHi: 0.95, rim: 'rgba(255, 200, 220, 0.45)', halo: 'rgba(240, 150, 190, 0.30)', haloOut: 'rgba(240, 150, 190, 0)', ping: [255, 150, 186] },

};

// fit: the globe fills a small square (Home on a phone), centred, on the card's own background
export function Globe({ places, label, mode, onHover, fit }: { places: GlobePlace[]; label: string; mode: GlobeMode; onHover?: (p: GlobePlace | null, x: number, y: number) => void; fit?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const data = useRef(places); data.current = places;
  const theme = useRef(mode); theme.current = mode;
  const shown = useRef<{ p: GlobePlace; x: number; y: number }[]>([]);
  const hovering = useRef(false);
  const hoverCb = useRef(onHover); hoverCb.current = onHover;
  const redraw = useRef<(() => void) | null>(null);
  const fitted = useRef(!!fit); fitted.current = !!fit;

  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const ctx = cv.getContext('2d'); if (!ctx) return;
    let raf = 0, w = 0, h = 0, dpr = 1, rot = -20 * RAD, last = performance.now();
    const still = reduced();
    const size = () => { const r = cv.getBoundingClientRect(); dpr = Math.min(2, window.devicePixelRatio || 1); w = r.width; h = r.height; cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); };
    size();
    const ro = new ResizeObserver(() => { size(); if (still) draw(performance.now()); }); ro.observe(cv);

    const draw = (t: number) => {
      const T = THEME[theme.current];
      const dt = Math.min(100, t - last); last = t;
      if (!still && !hovering.current) rot += SPIN * dt / 1000;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // the card's own background, so day and night each have their own sky
      const small = fitted.current;
      if (small) ctx.clearRect(0, 0, w, h);
      else { const bg = ctx.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, T.bg[0]); bg.addColorStop(1, T.bg[1]); ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
      if (theme.current === 'night' && !small) for (const s of stars) {
        const a = 0.25 + 0.35 * (still ? 0.5 : 0.5 + 0.5 * Math.sin(t / 1400 + s.tw));
        ctx.fillStyle = `rgba(255, 236, 244, ${a})`; ctx.fillRect(s.x * w, s.y * h * 0.75, s.size, s.size);
      }
      const R = Math.min(w, h) * (small ? 0.37 : 0.3), cx = w / 2, cy = small ? h / 2 : h * 0.4;

      const halo = ctx.createRadialGradient(cx, cy, R * 0.95, cx, cy, R * 1.35);
      halo.addColorStop(0, T.halo); halo.addColorStop(1, T.haloOut);
      ctx.fillStyle = halo; ctx.beginPath(); ctx.arc(cx, cy, R * 1.35, 0, Math.PI * 2); ctx.fill();

      // the sphere, lit from the upper left
      const body = ctx.createRadialGradient(cx - R * 0.42, cy - R * 0.45, R * 0.05, cx, cy, R * 1.02);
      body.addColorStop(0, T.sphere[0]); body.addColorStop(0.4, T.sphere[1]); body.addColorStop(0.82, T.sphere[2]); body.addColorStop(1, T.sphere[3]);
      ctx.fillStyle = body; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();

      const sinT = Math.sin(TILT), cosT = Math.cos(TILT);
      const project = (la: number, lo: number) => {
        const d = lo - rot, cl = Math.cos(la);
        const x = cl * Math.sin(d), y = sinT * cl * Math.cos(d) + cosT * Math.sin(la), z = cosT * cl * Math.cos(d) - sinT * Math.sin(la);
        return { x, y, z, sx: cx + x * R, sy: cy - y * R };
      };
      // continents: fine dots, shaded by the light (by day) or glowing softly (by night)
      const [lr, lg, lb] = T.land, night = theme.current === 'night';
      for (const p of land) {
        const q = project(p.la, p.lo); if (q.z <= 0) continue;
        const lit = Math.max(0, q.x * LIGHT[0] + q.y * LIGHT[1] + q.z * LIGHT[2]);
        const a = night ? T.landLo + (T.landHi - T.landLo) * Math.pow(q.z, 0.8) : T.landLo + (T.landHi - T.landLo) * (0.35 + 0.65 * lit) * Math.min(1, q.z * 2.2);
        ctx.fillStyle = `rgba(${lr}, ${lg}, ${lb}, ${a})`;
        const s = (night ? 1.05 : 1.15) * (0.55 + 0.45 * q.z);
        ctx.fillRect(q.sx - s / 2, q.sy - s / 2, s, s);
      }
      // a soft shadow on the far side, and a fine rim of light
      const shade = ctx.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.6, cx, cy, R);
      shade.addColorStop(0, night ? 'rgba(30, 12, 34, 0)' : 'rgba(120, 60, 80, 0)'); shade.addColorStop(1, night ? 'rgba(30, 12, 34, 0.40)' : 'rgba(120, 60, 80, 0.10)');
      ctx.fillStyle = shade; ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = T.rim; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, cy, R - 0.5, 0, Math.PI * 2); ctx.stroke();

      // orders: a marker per country; today's pulse
      const [pr, pg, pb] = T.ping;
      const vis: typeof shown.current = [];
      data.current.forEach((p, i) => {
        const q = project(p.lat * RAD, p.lng * RAD); if (q.z <= 0.08) return;
        vis.push({ p, x: q.sx, y: q.sy });
        const fade = Math.min(1, q.z * 1.8);
        if (p.ordersToday) {
          const ph = still ? 0.4 : ((t + i * 1300) % PULSE) / PULSE;
          ctx.strokeStyle = `rgba(${pr}, ${pg}, ${pb}, ${(1 - ph) * 0.55 * fade})`; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.arc(q.sx, q.sy, 2.5 + ph * 12, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.save(); ctx.shadowColor = `rgba(${pr}, ${pg}, ${pb}, 0.8)`; ctx.shadowBlur = p.ordersToday ? 8 : 4;
        ctx.fillStyle = `rgba(${pr}, ${pg}, ${pb}, ${(p.ordersToday ? 0.95 : 0.55) * fade})`;
        ctx.beginPath(); ctx.arc(q.sx, q.sy, p.ordersToday ? 2.6 : 1.8, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      });
      shown.current = vis;
      if (!still) raf = requestAnimationFrame(draw);
    };
    const move = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      let best: { p: GlobePlace; x: number; y: number } | null = null, bd = 14;
      for (const m of shown.current) { const d = Math.hypot(m.x - x, m.y - y); if (d < bd) { bd = d; best = m; } }
      hovering.current = !!best;
      cv.style.cursor = best ? 'pointer' : '';
      hoverCb.current?.(best?.p || null, best?.x || 0, best?.y || 0);
      if (still) draw(performance.now());
    };
    const leave = () => { hovering.current = false; hoverCb.current?.(null, 0, 0); };
    cv.addEventListener('pointermove', move); cv.addEventListener('pointerleave', leave);
    redraw.current = still ? () => draw(performance.now()) : null;
    if (still) draw(performance.now()); else raf = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); cv.removeEventListener('pointermove', move); cv.removeEventListener('pointerleave', leave); };
  }, []);
  // with motion off nothing redraws by itself, so redraw when the data or day/night changes
  useEffect(() => { redraw.current?.(); }, [mode, places]);

  return <canvas ref={ref} className="globe-canvas" role="img" aria-label={label} />;
}
