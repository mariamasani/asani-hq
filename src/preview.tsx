// Previews of Office files and text, made here on the device: nothing is sent to Microsoft, Google or anyone else.
// Loaded only when someone opens such an attachment (it brings in jszip and docx-preview).
//  - Word (.docx): docx-preview, shown in a locked-down frame (no scripts, nothing loaded from elsewhere).
//  - Excel (.xlsx): read straight from the file's XML: every sheet, as a table, with dates and percentages.
//  - PowerPoint (.pptx): each slide drawn from its XML: text boxes, pictures, fills and tables in place.
//  - Text and CSV: as they are (CSV as a table).
import { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';

export type PreviewKind = 'docx' | 'xlsx' | 'pptx' | 'text' | 'csv';

export function OfficePreview({ kind, data }: { kind: PreviewKind; data: ArrayBuffer }) {
  if (kind === 'docx') return <DocxView data={data} />;
  if (kind === 'xlsx') return <XlsxView data={data} />;
  if (kind === 'pptx') return <PptxView data={data} />;
  if (kind === 'csv') return <CsvView text={decode(data)} />;
  return <pre className="pv-text">{decode(data).slice(0, 400000)}</pre>;
}

const decode = (b: ArrayBuffer) => new TextDecoder('utf-8').decode(b);
const isZip = (b: ArrayBuffer) => { const u = new Uint8Array(b, 0, Math.min(4, b.byteLength)); return u[0] === 0x50 && u[1] === 0x4b; };
const xml = (s: string) => new DOMParser().parseFromString(s, 'application/xml');
// elements by local name, whatever their namespace prefix
const all = (n: any, name: string): Element[] => n ? Array.from((n as Element).getElementsByTagNameNS?.('*', name) ?? []) : [];
const one = (n: any, name: string): Element | null => all(n, name)[0] || null;
const kids = (n: Element | null, name?: string) => n ? Array.from(n.children).filter(c => !name || c.localName === name) : [];
const relId = (n: Element | null, name: string) => n?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', name) ?? n?.getAttribute('r:' + name) ?? null;

function useAsync<T>(fn: () => Promise<T>, deps: any[]) {
  const [s, set] = useState<{ v?: T; err?: string }>({});
  useEffect(() => { let live = true; set({}); fn().then(v => live && set({ v }), e => live && set({ err: e?.message || 'This file couldn’t be read.' })); return () => { live = false; }; }, deps);
  return s;
}
const Wait = () => <div className="pv-wait">Opening…</div>;
const Fail = ({ msg }: { msg: string }) => <div className="pv-fail">{msg}</div>;

async function readZip(data: ArrayBuffer) {
  if (!isZip(data)) throw new Error('This looks like an older Office file (.doc, .xls or .ppt), which can’t be previewed here. Save or share it to open it in Word, Excel or PowerPoint.');
  return JSZip.loadAsync(data);
}
async function rels(zip: JSZip, path: string) {
  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  const f = zip.file(dir + '_rels/' + path.slice(dir.length) + '.rels');
  const map = new Map<string, string>();
  if (!f) return map;
  for (const r of all(xml(await f.async('string')), 'Relationship')) {
    const t = r.getAttribute('Target') || '';
    if (r.getAttribute('TargetMode') === 'External') continue;
    map.set(r.getAttribute('Id') || '', t.startsWith('/') ? t.slice(1) : resolve(dir, t));
  }
  return map;
}
const resolve = (dir: string, t: string) => { const out = (dir + t).split('/'); const st: string[] = []; for (const p of out) { if (p === '..') st.pop(); else if (p !== '.') st.push(p); } return st.join('/'); };
// pictures only when their bytes say so (EMF/WMF and anything else are left out)
function pictureType(u: Uint8Array) {
  if (u[0] === 0x89 && u[1] === 0x50 && u[2] === 0x4e && u[3] === 0x47) return 'image/png';
  if (u[0] === 0xff && u[1] === 0xd8 && u[2] === 0xff) return 'image/jpeg';
  if (u[0] === 0x47 && u[1] === 0x49 && u[2] === 0x46) return 'image/gif';
  if (u[0] === 0x52 && u[1] === 0x49 && u[2] === 0x46 && u[3] === 0x46 && u[8] === 0x57 && u[9] === 0x45) return 'image/webp';
  return null;
}

// ── Word ──────────────────────────────────────────────────────────────────
function DocxView({ data }: { data: ArrayBuffer }) {
  const s = useAsync(async () => {
    await readZip(data);
    const { renderAsync } = await import('docx-preview');
    const body = document.createElement('div'), style = document.createElement('div');
    // on a phone the text runs at a readable size across the screen; on a wider screen it keeps its pages
    const narrow = window.innerWidth < 700;
    await renderAsync(data, body, style, { inWrapper: true, ignoreFonts: true, useBase64URL: true, renderAltChunks: false, renderComments: false, experimental: false, breakPages: !narrow, ignoreWidth: narrow, ignoreHeight: narrow });
    // links can't do anything in here, and nothing is loaded from other sites
    for (const a of Array.from(body.querySelectorAll('a'))) a.removeAttribute('href');
    const css = (narrow ? ".docx-wrapper>section.docx{padding:20px 18px!important;width:auto!important;min-height:0!important}" : "") + "html,body{margin:0;background:#eef0f3}.docx-wrapper{background:#eef0f3!important;padding:12px!important}.docx-wrapper>section.docx{box-shadow:0 1px 4px rgba(0,0,0,.15);margin:0 auto 12px!important}";
    return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">`
      + `<meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style>${style.innerHTML}</head><body>${body.innerHTML}</body></html>`;
  }, [data]);
  const frame = useRef<HTMLIFrameElement>(null);
  // a Word page is wider than a phone: shrink it to fit
  const fit = () => {
    const d = frame.current?.contentDocument; const page = d?.querySelector<HTMLElement>('section.docx');
    if (!d || !page) return;
    const room = frame.current!.clientWidth - 24, w = page.offsetWidth;
    if (w > room) { (d.querySelector('.docx-wrapper') as HTMLElement).style.zoom = String(room / w); }
  };
  if (s.err) return <Fail msg={s.err} />;
  if (!s.v) return <Wait />;
  return <iframe ref={frame} className="pv-frame" title="Document" sandbox="allow-same-origin" srcDoc={s.v} onLoad={fit} />;
}

// ── Excel ─────────────────────────────────────────────────────────────────
type Sheet = { name: string; rows: string[][] };
const MAX_ROWS = 1000, MAX_COLS = 60;
const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
const DATE_IDS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
export async function readXlsx(data: ArrayBuffer): Promise<Sheet[]> {
  const zip = await readZip(data);
  const wbPath = 'xl/workbook.xml';
  const wb = zip.file(wbPath); if (!wb) throw new Error('This spreadsheet couldn’t be read.');
  const wbx = xml(await wb.async('string')), wbRels = await rels(zip, wbPath);
  const shared: string[] = [];
  const sst = zip.file('xl/sharedStrings.xml');
  if (sst) for (const si of all(xml(await sst.async('string')), 'si')) shared.push(all(si, 't').filter(t => t.parentElement?.localName !== 'rPh').map(t => t.textContent || '').join(''));
  // which cells are dates or percentages, from the styles
  const fmt: { date: boolean; pct: number | null }[] = [];
  const st = zip.file('xl/styles.xml');
  if (st) {
    const sx = xml(await st.async('string'));
    const custom = new Map(all(sx, 'numFmt').map(n => [Number(n.getAttribute('numFmtId')), n.getAttribute('formatCode') || '']));
    for (const xf of kids(one(sx, 'cellXfs'), 'xf')) {
      const id = Number(xf.getAttribute('numFmtId') || 0), code = (custom.get(id) || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
      const pct = id === 9 ? 0 : id === 10 ? 2 : code.includes('%') ? (code.split('.')[1]?.match(/0/g)?.length ?? 0) : null;
      fmt.push({ date: DATE_IDS.has(id) || (!!code && /[dmy]/i.test(code) && !/^[#0,.\s]*$/.test(code)), pct });
    }
  }
  const sheets: Sheet[] = [];
  for (const sh of all(wbx, 'sheet')) {
    if (sh.getAttribute('state') === 'hidden' || sh.getAttribute('state') === 'veryHidden') continue;
    const path = wbRels.get(relId(sh, 'id') || '') || '';
    const f = zip.file(path); if (!f) continue;
    const sx = xml(await f.async('string'));
    const rows: string[][] = [];
    for (const row of all(sx, 'row')) {
      const r = Number(row.getAttribute('r') || rows.length + 1) - 1;
      if (r >= MAX_ROWS) break;
      const cells: string[] = [];
      for (const c of kids(row, 'c')) {
        const i = colIndex(c.getAttribute('r') || 'A1'); if (i >= MAX_COLS || i < 0) continue;
        const t = c.getAttribute('t'), v = one(c, 'v')?.textContent ?? '';
        const f2 = fmt[Number(c.getAttribute('s') || 0)];
        let out = '';
        if (t === 's') out = shared[Number(v)] ?? '';
        else if (t === 'inlineStr') out = all(c, 't').map(x => x.textContent || '').join('');
        else if (t === 'b') out = v === '1' ? 'TRUE' : 'FALSE';
        else if (t === 'str' || t === 'e') out = v;
        else if (v === '' && one(c, 'f')?.textContent) out = '=' + one(c, 'f')!.textContent;   // a formula saved without its result
        else if (v !== '') {
          const n = Number(v);
          if (f2?.date && n > 0 && n < 2958466) {
            const d = new Date(Math.round((n - 25569) * 86400000));
            out = n % 1 ? d.toLocaleString('en-GB', { timeZone: 'UTC', dateStyle: 'medium', timeStyle: 'short' }) : d.toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
          } else if (f2?.pct != null) out = (n * 100).toFixed(f2.pct) + '%';
          else out = Number.isFinite(n) ? n.toLocaleString('en-GB', { maximumFractionDigits: 10, useGrouping: false }) : v;
        }
        cells[i] = out;
      }
      rows[r] = cells;
    }
    // trim the empty edges
    // blank rows and cells are simply missing from the file: fill the gaps
    const filled = Array.from(rows, r => Array.from(r || [], x => x ?? ''));
    while (filled.length && !filled[filled.length - 1].some(Boolean)) filled.pop();
    const width = Math.max(0, ...filled.map(r => { let w = r.length; while (w && !r[w - 1]) w--; return w; }));
    sheets.push({ name: sh.getAttribute('name') || 'Sheet', rows: filled.map(r => Array.from({ length: width }, (_, i) => r[i] || '')) });
  }
  return sheets;
}
const colName = (i: number) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
function Table({ rows }: { rows: string[][] }) {
  if (!rows.length) return <p className="pv-empty">This sheet is empty.</p>;
  const w = Math.max(...rows.map(r => r.length));
  return <div className="pv-grid-wrap"><table className="pv-grid"><thead><tr><th />{Array.from({ length: w }, (_, i) => <th key={i}>{colName(i)}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={i}><th>{i + 1}</th>{Array.from({ length: w }, (_, j) => <td key={j} className={/^-?[\d.,]+%?$/.test(r[j] || '') ? 'num' : ''}>{r[j]}</td>)}</tr>)}</tbody></table></div>;
}
function XlsxView({ data }: { data: ArrayBuffer }) {
  const s = useAsync(() => readXlsx(data), [data]);
  const [on, setOn] = useState(0);
  if (s.err) return <Fail msg={s.err} />;
  if (!s.v) return <Wait />;
  if (!s.v.length) return <Fail msg="This spreadsheet has no sheets to show." />;
  return <div className="pv-sheet">
    <Table rows={s.v[Math.min(on, s.v.length - 1)].rows} />
    {s.v.length > 1 && <div className="pv-tabs" role="tablist">{s.v.map((sh, i) => <button key={i} role="tab" aria-selected={i === on} className={i === on ? 'on' : ''} onClick={() => setOn(i)}>{sh.name}</button>)}</div>}
    {s.v[on]?.rows.length >= MAX_ROWS && <p className="pv-note">Showing the first {MAX_ROWS} rows.</p>}
  </div>;
}

// ── CSV ───────────────────────────────────────────────────────────────────
export function parseCsv(text: string): string[][] {
  const sep = (text.split('\n')[0].match(/\t/g)?.length || 0) > (text.split('\n')[0].match(/,/g)?.length || 0) ? '\t' : ',';
  const rows: string[][] = []; let row: string[] = [], cell = '', q = false;
  for (let i = 0; i < text.length && rows.length < MAX_ROWS; i++) {
    const ch = text[i];
    if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') q = false; else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
function CsvView({ text }: { text: string }) {
  const rows = useMemo(() => parseCsv(text.replace(/^\uFEFF/, '')), [text]);
  return <div className="pv-sheet"><Table rows={rows} /></div>;
}

// ── PowerPoint ────────────────────────────────────────────────────────────
type Run = { text: string; size?: number; bold?: boolean; italic?: boolean; color?: string; underline?: boolean };
type Para = { runs: Run[]; align?: string; bullet?: boolean; level: number };
type Box = { x: number; y: number; w: number; h: number; fill?: string; line?: string; paras?: Para[]; img?: string; anchor?: string; table?: string[][]; rot?: number };
type Slide = { boxes: Box[]; bg?: string };
const EMU_PT = 12700;
const hex = (n: Element | null) => { const c = one(n, 'srgbClr')?.getAttribute('val'); return c && /^[0-9a-f]{6}$/i.test(c) ? '#' + c : undefined; };
function xfrm(n: Element | null) {
  const x = one(kids(n, 'spPr')[0] || kids(n, 'grpSpPr')[0] || kids(n, 'xfrm')[0] || null, 'xfrm') || (n && one(n, 'xfrm'));
  const off = one(x, 'off'), ext = one(x, 'ext');
  if (!off || !ext) return null;
  return { x: +off.getAttribute('x')!, y: +off.getAttribute('y')!, w: +ext.getAttribute('cx')!, h: +ext.getAttribute('cy')!, rot: +(x!.getAttribute('rot') || 0) / 60000 };
}
function paras(body: Element | null): Para[] {
  return kids(body, 'p').map(p => {
    const pPr = kids(p, 'pPr')[0] || null;
    const runs: Run[] = [];
    for (const r of kids(p)) {
      if (r.localName === 'br') { runs.push({ text: '\n' }); continue; }
      if (r.localName !== 'r' && r.localName !== 'fld') continue;
      const pr = kids(r, 'rPr')[0] || null;
      runs.push({ text: one(r, 't')?.textContent || '', size: pr?.getAttribute('sz') ? +pr.getAttribute('sz')! / 100 : undefined,
        bold: pr?.getAttribute('b') === '1', italic: pr?.getAttribute('i') === '1', underline: !!pr?.getAttribute('u') && pr.getAttribute('u') !== 'none', color: hex(kids(pr, 'solidFill')[0] || null) });
    }
    return { runs, align: ({ ctr: 'center', r: 'right', just: 'justify' } as any)[pPr?.getAttribute('algn') || ''] || undefined, bullet: !!one(pPr, 'buChar'), level: +(pPr?.getAttribute('lvl') || 0) };
  });
}
// placeholders often leave their place to the slide's layout (or the master): look it up there
async function placeholderSpots(zip: JSZip, path: string) {
  const spots = new Map<string, NonNullable<ReturnType<typeof xfrm>>>();
  const f = zip.file(path); if (!f) return spots;
  for (const sp of all(xml(await f.async('string')), 'sp')) {
    const ph = one(sp, 'ph'); const x = xfrm(sp); if (!ph || !x) continue;
    const type = ph.getAttribute('type') || 'body', idx = ph.getAttribute('idx');
    if (idx && !spots.has('i' + idx)) spots.set('i' + idx, x);
    if (!spots.has('t' + type)) spots.set('t' + type, x);
  }
  return spots;
}
export async function readPptx(data: ArrayBuffer): Promise<{ w: number; h: number; slides: Slide[]; urls: string[] }> {
  const zip = await readZip(data);
  const pres = zip.file('ppt/presentation.xml'); if (!pres) throw new Error('This presentation couldn’t be read.');
  const px = xml(await pres.async('string')), pRels = await rels(zip, 'ppt/presentation.xml');
  const size = one(px, 'sldSz'); const W = +(size?.getAttribute('cx') || 12192000), H = +(size?.getAttribute('cy') || 6858000);
  const slides: Slide[] = [];
  const urls: string[] = [];
  for (const id of all(px, 'sldId').slice(0, 200)) {
    const path = pRels.get(relId(id, 'id') || '') || ''; const f = zip.file(path); if (!f) continue;
    const sx = xml(await f.async('string')), sRels = await rels(zip, path);
    const layout = [...sRels.values()].find(t => t.includes('slideLayouts/'));
    const lSpots = layout ? await placeholderSpots(zip, layout) : new Map();
    const master = layout ? [...(await rels(zip, layout)).values()].find(t => t.includes('slideMasters/')) : undefined;
    const mSpots = master ? await placeholderSpots(zip, master) : new Map();
    const boxes: Box[] = [];
    const picture = async (rid: string | null) => {
      const t = rid && sRels.get(rid); const m = t && zip.file(t); if (!m) return undefined;
      const u = await m.async('uint8array'); const type = pictureType(u); if (!type) return undefined;
      const url = URL.createObjectURL(new Blob([u as BlobPart], { type })); urls.push(url); return url;
    };
    const walk = async (tree: Element | null, map: (b: ReturnType<typeof xfrm> & {}) => { x: number; y: number; w: number; h: number }) => {
      for (const n of kids(tree)) {
        let at = xfrm(n);
        if (!at && n.localName === 'sp') {
          const ph = one(n, 'ph');
          if (ph) { const key = ph.getAttribute('idx') ? 'i' + ph.getAttribute('idx') : 't' + (ph.getAttribute('type') || 'body'); const ty = 't' + (ph.getAttribute('type') || 'body');
            at = lSpots.get(key) || lSpots.get(ty) || mSpots.get(key) || mSpots.get(ty) || null; }
        }
        if (n.localName === 'grpSp') {
          const g = xfrm(n), ch = one(kids(n, 'grpSpPr')[0] || null, 'chOff'), ce = one(kids(n, 'grpSpPr')[0] || null, 'chExt');
          if (g && ch && ce) {
            const sx2 = g.w / (+ce.getAttribute('cx')! || 1), sy2 = g.h / (+ce.getAttribute('cy')! || 1), ox = +ch.getAttribute('x')!, oy = +ch.getAttribute('y')!;
            await walk(n, b => map({ ...b, x: g.x + (b.x - ox) * sx2, y: g.y + (b.y - oy) * sy2, w: b.w * sx2, h: b.h * sy2 }));
          } else await walk(n, map);
          continue;
        }
        if (!at) continue;
        const spot = { ...map(at), rot: at.rot };
        if (n.localName === 'sp') {
          const spPr = kids(n, 'spPr')[0] || null;
          const fill = kids(spPr, 'solidFill')[0] ? hex(kids(spPr, 'solidFill')[0]) : undefined;
          const ln = kids(spPr, 'ln')[0] || null; const line = ln && !one(ln, 'noFill') ? hex(kids(ln, 'solidFill')[0] || null) : undefined;
          const body = kids(n, 'txBody')[0] || null;
          const blip = one(kids(spPr, 'blipFill')[0] || null, 'blip');
          boxes.push({ ...spot, fill, line, paras: body ? paras(body) : undefined, anchor: one(body, 'bodyPr')?.getAttribute('anchor') || undefined, img: blip ? await picture(relId(blip, 'embed')) : undefined });
        } else if (n.localName === 'pic') {
          boxes.push({ ...spot, img: await picture(relId(one(n, 'blip'), 'embed')) });
        } else if (n.localName === 'graphicFrame') {
          const tbl = one(n, 'tbl');
          if (tbl) boxes.push({ ...spot, table: all(tbl, 'tr').map(tr => kids(tr, 'tc').map(tc => all(tc, 't').map(t => t.textContent).join(''))) });
        }
      }
    };
    await walk(one(sx, 'spTree'), b => b);
    const bg = hex(one(one(sx, 'bg'), 'solidFill'));
    slides.push({ boxes, bg });
  }
  return { w: W, h: H, slides, urls };
}
function SlideView({ s, w, h, width }: { s: Slide; w: number; h: number; width: number }) {
  const k = width / w; // px per EMU
  return <div className="pv-slide" style={{ width, height: h * k, background: s.bg || '#fff' }}>
    {s.boxes.map((b, i) => <div key={i} className="pv-box" style={{ left: b.x * k, top: b.y * k, width: b.w * k, height: b.h * k, background: b.fill, border: b.line ? `1px solid ${b.line}` : undefined,
      transform: b.rot ? `rotate(${b.rot}deg)` : undefined, justifyContent: b.anchor === 'ctr' ? 'center' : b.anchor === 'b' ? 'flex-end' : 'flex-start' }}>
      {b.img && <img src={b.img} alt="" />}
      {b.table && <table className="pv-slide-table" style={{ fontSize: 12 * EMU_PT * k }}><tbody>{b.table.map((r, j) => <tr key={j}>{r.map((c, m) => <td key={m}>{c}</td>)}</tr>)}</tbody></table>}
      {b.paras?.map((p, j) => <p key={j} style={{ textAlign: p.align as any, paddingLeft: p.level * 18 * EMU_PT * k }}>
        {p.bullet && p.runs.some(r => r.text.trim()) && '• '}
        {p.runs.map((r, m) => r.text === '\n' ? <br key={m} /> : <span key={m} style={{ fontSize: (r.size || 18) * EMU_PT * k, fontWeight: r.bold ? 700 : undefined, fontStyle: r.italic ? 'italic' : undefined, textDecoration: r.underline ? 'underline' : undefined, color: r.color }}>{r.text}</span>)}
        {!p.runs.length && <span style={{ fontSize: 18 * EMU_PT * k }}>{'\u00a0'}</span>}
      </p>)}
    </div>)}
  </div>;
}
function PptxView({ data }: { data: ArrayBuffer }) {
  const s = useAsync(() => readPptx(data), [data]);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setWidth(Math.min(el.clientWidth - 2, 1100))); ro.observe(el); return () => ro.disconnect(); }, [s.v]);
  useEffect(() => () => { for (const u of s.v?.urls || []) URL.revokeObjectURL(u); }, [s.v]);
  if (s.err) return <Fail msg={s.err} />;
  if (!s.v) return <Wait />;
  return <div className="pv-slides" ref={box}>{width > 0 && s.v.slides.map((sl, i) => <figure key={i}><SlideView s={sl} w={s.v!.w} h={s.v!.h} width={width} /><figcaption>{i + 1} / {s.v!.slides.length}</figcaption></figure>)}</div>;
}
