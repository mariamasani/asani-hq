// Products: statuses, the development pipeline, compliance, suppliers, the development log and the costing calculator.
// Records saved before the redesign keep what they stored; they read as the simpler statuses here.

// ── status ──
export const PRODUCT_STATUS = ['concept', 'development', 'sampling', 'ready to launch', 'live', 'discontinued'];
const LEGACY_STATUS: Record<string, string> = {
  'manufacturer discussions': 'development', 'samples requested': 'sampling', 'samples received': 'sampling', 'feedback + revisions': 'sampling',
  'sample approved': 'ready to launch', 'packaging approved': 'ready to launch', production: 'ready to launch', 'quality control': 'ready to launch', delivered: 'ready to launch',
};
export const productStatus = (s?: string | null) => (s && (PRODUCT_STATUS.includes(s) ? s : LEGACY_STATUS[s])) || 'concept';

// ── development pipeline ──
export const DEV_PIPELINE = ['in development', 'awaiting samples', 'reviewing samples', 'approved', 'complete'];
const LEGACY_DEV: Record<string, string> = {
  concept: 'in development', 'manufacturer discussions': 'in development', development: 'in development',
  'samples requested': 'awaiting samples', sampling: 'awaiting samples',
  'samples received': 'reviewing samples', 'feedback + revisions': 'reviewing samples',
  'sample approved': 'approved', 'packaging approved': 'approved',
  production: 'complete', 'quality control': 'complete', delivered: 'complete', 'ready to launch': 'complete', live: 'complete', discontinued: 'complete',
};
// the stage a product is at: its own, or what its (old) status implies
export const devStage = (p: { dev_stage?: string | null; status?: string | null }) =>
  (p.dev_stage && DEV_PIPELINE.includes(p.dev_stage) ? p.dev_stage : LEGACY_DEV[p.status || ''] || 'in development');

// moving along the pipeline nudges the status forward, never back, and never touches a live or discontinued product
export function statusForStage(stage: string, status?: string | null): string {
  const s = productStatus(status);
  if (s === 'live' || s === 'discontinued') return s;
  const rank = (x: string) => PRODUCT_STATUS.indexOf(x);
  const want = stage === 'in development' ? 'development' : stage === 'awaiting samples' || stage === 'reviewing samples' ? 'sampling'
    : stage === 'approved' ? 'sampling' : 'ready to launch';
  return rank(want) > rank(s) ? want : s;
}

export function normaliseProduct<T extends Record<string, any>>(d: T): T {
  if (!d) return d;
  return { ...d, status: productStatus(d.status), dev_stage: devStage(d) };
}

// ── development log: four kinds of entry, each with its own details, in one timeline per product ──
//   conversation      discussions, quotes, negotiations and updates with a manufacturer
//   sample requested  what was asked for, from whom, and which version
//   sample received   when it arrived, the version/reference, photos and files
//   sample review     the team's assessment of a received sample: four criteria, a verdict and the changes wanted
// Entries saved before (note, sample request, sample feedback) read as the nearest of these; their text is kept.
export const LOG_KINDS = ['conversation', 'sample requested', 'sample received', 'sample review'];
const LEGACY_LOG: Record<string, string> = { note: 'conversation', 'sample request': 'sample requested', 'sample feedback': 'sample review' };
export const logKind = (k?: string | null) => (k && (LOG_KINDS.includes(k) ? k : LEGACY_LOG[k])) || 'conversation';
export const REVIEW_CRITERIA = ['performance', 'texture', 'scent', 'appearance'] as const;
export const VERDICTS = ['approved', 'approved with changes', 'needs another round', 'rejected'];
export type LogFile = { id: string; name: string; url: string; mime?: string | null };
export type Criterion = { rating?: number | null; note?: string | null };
export type LogEntry = {
  id: string; kind: string; date: string; text: string; link?: string | null;
  maker?: string | null;          // the manufacturer (a supplier record)
  version?: string | null;        // the sample / formula version, e.g. "V2" or "Shade 3"
  quote?: string | null;          // conversation: a price, MOQ or terms worth keeping
  expected?: string | null;       // sample requested: when it's due
  reference?: string | null;      // sample received: the manufacturer's batch or sample reference
  files?: LogFile[] | null;       // sample received: photos and files
  sample?: string | null;         // sample review: the received entry it's about
  criteria?: Partial<Record<(typeof REVIEW_CRITERIA)[number], Criterion>> | null;
  verdict?: string | null; changes?: string | null;
};
const str = (v: unknown, n: number) => { const x = v == null ? '' : String(v).trim().slice(0, n); return x || null; };
const day = (v: unknown) => /^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null;
const safeLink = (v: unknown) => { const l = str(v, 1000); return l ? (/^https:\/\//i.test(l) || l.startsWith('/api/files/') ? l : 'https://' + l.replace(/^[a-z][\w+.-]*:(\/\/)?/i, '')) : null; };
export function cleanLog(v: unknown): LogEntry[] | null {
  if (!Array.isArray(v)) return null;
  const out: LogEntry[] = [];
  for (const x of v.slice(0, 500)) {
    if (!x || typeof x !== 'object') continue;
    const e = x as any, kind = logKind(e.kind);
    const files = Array.isArray(e.files) ? e.files.slice(0, 20).filter((f: any) => f && typeof f.url === 'string' && f.url.startsWith('/api/files/'))
      .map((f: any) => ({ id: String(f.id || '').slice(0, 60), name: String(f.name || 'File').slice(0, 200), url: f.url.slice(0, 600), mime: str(f.mime, 100) })) : [];
    const criteria: Record<string, Criterion> = {};
    if (kind === 'sample review' && e.criteria && typeof e.criteria === 'object') for (const k of REVIEW_CRITERIA) {
      const c = e.criteria[k]; if (!c || typeof c !== 'object') continue;
      const rating = Number(c.rating) >= 1 && Number(c.rating) <= 5 ? Math.round(Number(c.rating)) : null, note = str(c.note, 1000);
      if (rating || note) criteria[k] = { rating, note };
    }
    const entry: LogEntry = {
      id: String(e.id || Math.random().toString(36).slice(2, 10)).slice(0, 40), kind,
      date: day(e.date) || new Date().toISOString().slice(0, 10),
      text: String(e.text || '').trim().slice(0, 5000), link: safeLink(e.link),
      maker: str(e.maker, 60), version: str(e.version, 80),
      ...(kind === 'conversation' ? { quote: str(e.quote, 300) } : {}),
      ...(kind === 'sample requested' ? { expected: day(e.expected) } : {}),
      ...(kind === 'sample received' ? { reference: str(e.reference, 120), files: files.length ? files : null } : {}),
      ...(kind === 'sample review' ? { sample: str(e.sample, 40), criteria: Object.keys(criteria).length ? criteria : null, verdict: VERDICTS.includes(e.verdict) ? e.verdict : null, changes: str(e.changes, 3000) } : {}),
    };
    // nothing empty: each kind needs the one thing that makes it worth keeping
    const worth = kind === 'sample received' ? !!(entry.text || entry.version || entry.reference || entry.files)
      : kind === 'sample review' ? !!(entry.verdict || entry.text || entry.changes || entry.criteria) : !!entry.text;
    if (worth) out.push(entry);
  }
  return out.length ? out : null;
}
// in time order, oldest first (pass true for newest first); same-day entries keep the order they were added
export const sortLog = (log?: LogEntry[] | null, newest = false) =>
  (log || []).map((e, n) => ({ e, n })).sort((a, b) => (newest ? -1 : 1) * (a.e.date.localeCompare(b.e.date) || a.n - b.n)).map(x => x.e);
// the versions logged so far, in the order they first appear
export const logVersions = (log?: LogEntry[] | null) => [...new Set(sortLog(log).map(e => e.version).filter(Boolean) as string[])];
// what logging an entry means for the development stage: forward only, never back
export function stageAfterEntry(e: Pick<LogEntry, 'kind' | 'verdict'>, stage: string): string {
  const want = e.kind === 'sample requested' ? 'awaiting samples' : e.kind === 'sample received' ? 'reviewing samples'
    : e.kind === 'sample review' && e.verdict === 'approved' ? 'approved' : null;
  return want && DEV_PIPELINE.indexOf(want) > DEV_PIPELINE.indexOf(stage) ? want : stage;
}

// ── compliance ──
export const COMPLIANCE_CORE = ['CPSR', 'PIF', 'Product label approval', 'INCI list', 'Stability testing', 'Compatibility testing'];
export const COMPLIANCE_OTHER = ['SCPN record', 'Fragrance allergen declaration', 'Product specification', 'Microbiological testing', 'Packaging documentation',
  'Claims substantiation', 'Batch documentation', 'Adverse event record', 'Other'];
export const COMPLIANCE_TYPES = [...COMPLIANCE_CORE, ...COMPLIANCE_OTHER];
export const COMPLIANCE_STATUS = ['not started', 'in progress', 'complete', 'not applicable'];
const LEGACY_COMPLIANCE: Record<string, string> = { missing: 'not started', requested: 'in progress', 'in review': 'in progress', expired: 'in progress', 'in place': 'complete' };
export const complianceStatus = (s?: string | null) => (s && (COMPLIANCE_STATUS.includes(s) ? s : LEGACY_COMPLIANCE[s])) || 'not started';
export const normaliseCompliance = <T extends Record<string, any>>(d: T): T => (d ? { ...d, status: complianceStatus(d.status), name: d.name || (d.type && d.type !== 'Other' ? d.type : 'Untitled document') } : d);

// ── a product's documents, in the folders you make (a PIF is a folder of many documents) ──
// Folders are the product's own list plus any a document names; documents with no folder sit loose at the top.
export type DocFolder = { name: string | null; docs: any[] };
export function documentFolders(docs: any[], folders?: string[] | null): DocFolder[] {
  const byName = new Map<string, DocFolder>();
  for (const f of folders || []) if (f && !byName.has(f.toLowerCase())) byName.set(f.toLowerCase(), { name: f, docs: [] });
  const loose: any[] = [];
  for (const d of docs) {
    const f = String(d.folder || '').trim();
    if (!f) { loose.push(d); continue; }
    const k = f.toLowerCase();
    if (!byName.has(k)) byName.set(k, { name: f, docs: [] });
    byName.get(k)!.docs.push(d);
  }
  const sortDocs = (l: any[]) => l.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const named = [...byName.values()].sort((a, b) => a.name!.localeCompare(b.name!)).map(f => ({ ...f, docs: sortDocs(f.docs) }));
  return [...(loose.length ? [{ name: null, docs: sortDocs(loose) }] : []), ...named];
}

// ── suppliers ──
export const SUPPLIER_KINDS = ['manufacturer', 'packaging supplier', 'raw material supplier', 'other'];
const LEGACY_KIND: Record<string, string> = { formulator: 'manufacturer', packaging: 'packaging supplier', printing: 'packaging supplier', '3PL': 'other', compliance: 'other' };
export const supplierKind = (k?: string | null) => (k ? (SUPPLIER_KINDS.includes(k) ? k : LEGACY_KIND[k] || 'other') : null);
export const normaliseSupplier = <T extends Record<string, any>>(d: T): T => (d && d.kind ? { ...d, kind: supplierKind(d.kind) } : d);
// the products a supplier is linked to: as their manufacturer, or as one of their packaging / other suppliers
export const suppliesProduct = (p: any, supplierId: string) => p.manufacturer === supplierId || (Array.isArray(p.suppliers) && p.suppliers.includes(supplierId));

// ── launch ──
export function launchProgress(tasks: { status?: string }[]) {
  const done = tasks.filter(t => t.status === 'completed').length;
  return { done, total: tasks.length, progress: tasks.length ? done / tasks.length : null };
}

// ── costing calculator (the calculations are unchanged from the original page) ──
export const COSTING_BLANK = { manufacturing: 0, packaging: 0, freight: 0, duties: 0, fulfilment: 0, feePct: 1.5, feeFixed: 0.25, other: 0, retail: 0, wholesale: 0, vat: true, fixed: 0, unitsPerOrder: 1.3 };
export type CostInputs = typeof COSTING_BLANK;
export function costing(c: CostInputs) {
  const landed = c.manufacturing + c.packaging + c.freight + c.duties;
  const net = c.vat ? c.retail / 1.2 : c.retail;
  const fees = c.retail * c.feePct / 100 + c.feeFixed / Math.max(1, c.unitsPerOrder);
  const fulfil = c.fulfilment / Math.max(1, c.unitsPerOrder);
  const gross = net - landed;
  const contribution = gross - fees - fulfil - c.other;
  const wholesaleProfit = c.wholesale - landed;
  return { landed, net, fees, fulfil, gross, grossMargin: net ? gross / net : 0, contribution, contributionMargin: net ? contribution / net : 0,
    wholesaleProfit, wholesaleMargin: c.wholesale ? wholesaleProfit / c.wholesale : 0, breakEven: contribution > 0 ? Math.ceil(c.fixed / contribution) : null };
}
export function scenarioInputs(raw?: string | null): CostInputs {
  let parsed: any = {};
  try { parsed = JSON.parse(raw || '{}') || {}; } catch { parsed = {}; }
  const out: any = { ...COSTING_BLANK };
  for (const k of Object.keys(COSTING_BLANK) as (keyof CostInputs)[]) {
    if (!(k in parsed)) continue;
    out[k] = k === 'vat' ? !!parsed[k] : (isFinite(Number(parsed[k])) ? Number(parsed[k]) : (COSTING_BLANK as any)[k]);
  }
  return out;
}
// what "use on the product" writes: prices, the landed cost Finance uses for profitability, and which scenario it came from
export const pricesFrom = (c: CostInputs, scenarioId: string | null) =>
  ({ rrp: c.retail || null, wholesale: c.wholesale || null, unit_cost: Math.round(costing(c).landed * 100) / 100, costing: scenarioId });
