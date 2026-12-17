// The "Generate report" PDF: the Reporting tab's numbers on branded A4 pages, made in the browser.
// Only real figures go in; anything Instagram doesn't provide is printed as "Not available".
import { jsPDF } from 'jspdf';
import { logoSrc } from './lib';
import { optionLabel } from '../shared/collections';

// the PDF's built-in fonts only have Western European letters: Ṣ becomes S, emoji are dropped
export function pdfText(s: unknown) {
  return String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[−–—]/g, '-').replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\xA0-\xFF\n£€•…]/g, '').replace(/\s+/g, ' ').trim();
}
const nf = new Intl.NumberFormat('en-GB');
const n = (v: number | null | undefined) => (v == null ? '-' : nf.format(Math.round(v)));
const p = (v: number | null | undefined) => (v == null ? '-' : (v * 100).toFixed(1) + '%');
const d = (s?: string | null) => (s ? new Date(s.length <= 10 ? s + 'T12:00:00' : s).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '-');
export function changeText(now?: number | null, before?: number | null) {
  if (now == null || before == null || before === 0) return '';
  const c = (now - before) / Math.abs(before);
  return `${c >= 0 ? '+' : '-'}${Math.abs(c * 100).toFixed(0)}% vs previous period`;
}

function cssColour(name: string, fallback: string): [number, number, number] {
  const v = (typeof document !== 'undefined' ? getComputedStyle(document.documentElement).getPropertyValue('--' + name).trim() : '') || fallback;
  const m = v.match(/^#?([0-9a-f]{6})$/i);
  const hex = m ? m[1] : fallback.slice(1);
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

async function logoPng(): Promise<{ data: string; w: number; h: number } | null> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = logoSrc('main');
    await img.decode();
    const scale = 240 / Math.max(img.naturalWidth || 240, 1);
    const c = document.createElement('canvas');
    c.width = Math.round((img.naturalWidth || 240) * scale); c.height = Math.round((img.naturalHeight || 80) * scale);
    c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
    return { data: c.toDataURL('image/png'), w: c.width, h: c.height };
  } catch { return null; }
}

export async function reportPdf(r: any) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 44;
  const ink = cssColour('ink', '#23263A'), rule = cssColour('blush', '#F3C6D0'), pale = cssColour('powder-100', '#E9F7FC'), blush = cssColour('blush-100', '#F9E6EA');
  const soft: [number, number, number] = [120, 124, 138];
  let y = M;
  const na = (k: string) => r.unsupported?.includes(k);
  const val = (k: string) => (na(k) ? 'Not available' : n(r.totals[k]));
  const ensure = (h: number) => { if (y + h > H - 56) { doc.addPage(); y = M; } };
  const text = (s: string, x: number, yy: number, o: { size?: number; bold?: boolean; colour?: [number, number, number]; align?: 'left' | 'right' | 'center'; maxWidth?: number } = {}) => {
    doc.setFont('helvetica', o.bold ? 'bold' : 'normal'); doc.setFontSize(o.size || 10); doc.setTextColor(...(o.colour || ink));
    doc.text(pdfText(s), x, yy, { align: o.align || 'left', maxWidth: o.maxWidth });
  };
  const heading = (s: string) => { ensure(40); y += 8; text(s, M, y, { size: 13, bold: true }); y += 8; doc.setDrawColor(...rule); doc.setLineWidth(1); doc.line(M, y, M + 28, y); y += 16; };

  // header band
  doc.setFillColor(...pale); doc.rect(0, 0, W, 112, 'F');
  const logo = await logoPng();
  if (logo) { const h = 34, w = Math.min(160, (logo.w / logo.h) * h); doc.addImage(logo.data, 'PNG', M, 30, w, h); }
  text('Instagram report', W - M, 44, { size: 18, bold: true, align: 'right' });
  text(`${r.account?.username ? '@' + r.account.username + ' · ' : ''}${d(r.from)} - ${d(r.to)}`, W - M, 62, { size: 10, colour: soft, align: 'right' });
  text(`Compared with ${d(r.previous_from)} - ${d(r.previous_to)}`, W - M, 76, { size: 9, colour: soft, align: 'right' });
  y = 140;
  if (r.days_covered < r.days) { text(`History in Asani HQ covers ${r.days_covered} of the ${r.days} days in this period.`, M, y, { size: 9, colour: soft }); y += 18; }

  // headline figures, in soft rounded boxes
  const stats: [string, string, string][] = [
    ['Follower growth', r.followers?.change == null ? '-' : (r.followers.change >= 0 ? '+' : '-') + n(Math.abs(r.followers.change)), r.followers?.end != null ? `${n(r.followers.end)} followers` : ''],
    ['Accounts reached', val('reach'), na('reach') ? '' : changeText(r.totals.reach, r.previous.reach)],
    ['Views', val('views'), na('views') ? '' : changeText(r.totals.views, r.previous.views)],
    ['Engagement rate', p(r.engagement_rate), changeText(r.engagement_rate, r.previous_engagement_rate)],
    ['Likes', val('likes'), na('likes') ? '' : changeText(r.totals.likes, r.previous.likes)],
    ['Comments', val('comments'), na('comments') ? '' : changeText(r.totals.comments, r.previous.comments)],
    ['Shares', val('shares'), na('shares') ? '' : changeText(r.totals.shares, r.previous.shares)],
    ['Saves', val('saves'), na('saves') ? '' : changeText(r.totals.saves, r.previous.saves)],
  ];
  const bw = (W - M * 2 - 3 * 10) / 4, bh = 62;
  stats.forEach(([label, v, sub], i) => {
    const x = M + (i % 4) * (bw + 10), yy = y + Math.floor(i / 4) * (bh + 10);
    doc.setFillColor(...(i < 4 ? blush : pale)); doc.roundedRect(x, yy, bw, bh, 8, 8, 'F');
    text(label, x + 10, yy + 16, { size: 8, colour: soft });
    text(v, x + 10, yy + 36, { size: 15, bold: true });
    if (sub) text(sub, x + 10, yy + 51, { size: 7, colour: soft, maxWidth: bw - 16 });
  });
  y += bh * 2 + 24;
  text('Accounts reached is added up day by day. Engagement rate is interactions divided by accounts reached, averaged over the period\'s posts.', M, y, { size: 7.5, colour: soft, maxWidth: W - M * 2 });
  y += 14;

  const table = (head: string[], rows: string[][], widths: number[]) => {
    const x0 = M; const total = W - M * 2; const ws = widths.map(w => w * total);
    ensure(24 + Math.min(rows.length, 3) * 18);
    doc.setFillColor(...pale); doc.roundedRect(x0, y - 11, total, 18, 4, 4, 'F');
    let x = x0; head.forEach((h, i) => { text(h, i ? x + ws[i] - 6 : x + 6, y + 1, { size: 8, bold: true, colour: soft, align: i ? 'right' : 'left' }); x += ws[i]; });
    y += 18;
    for (const row of rows) {
      ensure(18);
      x = x0; row.forEach((c, i) => { text(c, i ? x + ws[i] - 6 : x + 6, y, { size: 9, align: i ? 'right' : 'left', maxWidth: ws[i] - 12 }); x += ws[i]; });
      doc.setDrawColor(236, 232, 226); doc.setLineWidth(.5); doc.line(x0, y + 6, x0 + total, y + 6);
      y += 18;
    }
    y += 6;
  };
  const best = (title: string, rows: any[]) => {
    heading(title);
    if (!rows?.length) { text('None in this period.', M, y, { size: 9, colour: soft }); y += 16; return; }
    table(['Post', 'Date', 'Format', 'Interactions', 'Reached', 'Engagement'],
      rows.map((x: any) => [x.title || (x.caption || '').split('\n')[0] || 'Instagram post', d(x.timestamp), optionLabel(x.format), n(x.interactions), n(x.insights?.reach), p(x.rate)]),
      [.4, .14, .12, .12, .11, .11]);
  };
  best('Best-performing posts', r.best_posts);
  best('Best-performing Reels', r.best_reels);
  const perf = (title: string, rows: any[], label: (s: string) => string) => {
    heading(title);
    if (!rows?.length) { text('Not available for this period.', M, y, { size: 9, colour: soft }); y += 16; return; }
    table([title.replace('By content ', 'Content '), 'Posts', 'Avg. interactions', 'Reached', 'Engagement'],
      rows.map((x: any) => [label(x.name), String(x.posts), n(x.avg_interactions), n(x.reach), p(x.rate)]), [.4, .12, .18, .15, .15]);
  };
  perf('By content format', r.formats, s => optionLabel(s));
  perf('By content pillar', r.pillars, s => s);

  heading('Audience');
  if (!r.audience?.available) { text('Not available: Instagram shares follower demographics for accounts with at least 100 followers.', M, y, { size: 9, colour: soft }); y += 16; }
  else {
    const share = (rows: any[] | null, k = 5, f = (s: string) => s) => { const t = (rows || []).reduce((s, x) => s + x.value, 0) || 1; return (rows || []).slice(0, k).map(x => `${f(x.label)} ${p(x.value / t)}`).join('   ·   ') || 'Not available'; };
    const country = (s: string) => { try { return new Intl.DisplayNames(['en-GB'], { type: 'region' }).of(s) || s; } catch { return s; } };
    for (const [label, line] of [['Age', share(r.audience.age, 6)], ['Gender', share(r.audience.gender, 3, s => ({ F: 'Women', M: 'Men', U: 'Not specified' } as any)[s] || s)], ['Top countries', share(r.audience.country, 5, country)]] as const) {
      ensure(30); text(label, M, y, { size: 8, bold: true, colour: soft }); y += 13; text(line, M, y, { size: 9.5, maxWidth: W - M * 2 }); y += 18;
    }
  }

  // footer on every page
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(...rule); doc.setLineWidth(.6); doc.line(M, H - 40, W - M, H - 40);
    text(`Asani HQ · made ${d(new Date().toISOString())} · figures from Instagram's official API; "Not available" means Instagram doesn't provide it`, M, H - 26, { size: 7, colour: soft });
    text(`${i} / ${pages}`, W - M, H - 26, { size: 7, colour: soft, align: 'right' });
  }
  const name = `asani-instagram-report-${r.from}-to-${r.to}.pdf`;
  doc.save(name);
  return name;
}
