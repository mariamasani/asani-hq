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

// ── development log: notes, manufacturer conversations, sample requests and sample feedback, each with an optional link ──
export const LOG_KINDS = ['note', 'conversation', 'sample request', 'sample feedback'];
export type LogEntry = { id: string; kind: string; date: string; text: string; link?: string | null };
export function cleanLog(v: unknown): LogEntry[] | null {
  if (!Array.isArray(v)) return null;
  const out: LogEntry[] = [];
  for (const x of v.slice(0, 500)) {
    if (!x || typeof x !== 'object') continue;
    const e = x as any;
    const text = String(e.text || '').trim().slice(0, 5000);
    if (!text) continue;
    const link = e.link ? String(e.link).trim().slice(0, 1000) : null;
    out.push({
      id: String(e.id || Math.random().toString(36).slice(2, 10)).slice(0, 40),
      kind: LOG_KINDS.includes(e.kind) ? e.kind : 'note',
      date: /^\d{4}-\d{2}-\d{2}/.test(String(e.date || '')) ? String(e.date).slice(0, 10) : new Date().toISOString().slice(0, 10),
      text,
      link: link ? (/^https:\/\//i.test(link) || link.startsWith('/api/files/') ? link : 'https://' + link.replace(/^[a-z][\w+.-]*:(\/\/)?/i, '')) : null,
    });
  }
  return out.length ? out : null;
}
// newest first
export const sortLog = (log?: LogEntry[] | null) => [...(log || [])].sort((a, b) => b.date.localeCompare(a.date) || 0);

// ── compliance ──
export const COMPLIANCE_CORE = ['CPSR', 'PIF', 'Product label approval', 'INCI list', 'Stability testing', 'Compatibility testing'];
export const COMPLIANCE_OTHER = ['SCPN record', 'Fragrance allergen declaration', 'Product specification', 'Microbiological testing', 'Packaging documentation',
  'Claims substantiation', 'Batch documentation', 'Adverse event record', 'Other'];
export const COMPLIANCE_TYPES = [...COMPLIANCE_CORE, ...COMPLIANCE_OTHER];
export const COMPLIANCE_STATUS = ['not started', 'in progress', 'complete', 'not applicable'];
const LEGACY_COMPLIANCE: Record<string, string> = { missing: 'not started', requested: 'in progress', 'in review': 'in progress', expired: 'in progress', 'in place': 'complete' };
export const complianceStatus = (s?: string | null) => (s && (COMPLIANCE_STATUS.includes(s) ? s : LEGACY_COMPLIANCE[s])) || 'not started';
export const normaliseCompliance = <T extends Record<string, any>>(d: T): T => (d ? { ...d, status: complianceStatus(d.status) } : d);

export type ComplianceItem = { type: string; label: string; doc: any | null; status: string; review: string | null; overdue: boolean; soon: boolean; core: boolean };
// a product's checklist: the six core documents (shown even before they're started) and any others it has
export function complianceChecklist(docs: any[], today = new Date().toISOString().slice(0, 10)): { items: ComplianceItem[]; done: number; total: number; progress: number | null } {
  const soon = new Date(Date.parse(today) + 60 * 86400000).toISOString().slice(0, 10);
  const item = (type: string, doc: any | null, core: boolean): ComplianceItem => {
    const status = complianceStatus(doc?.status);
    const review = doc?.review || null;
    return { type, label: type === 'Other' && doc?.name ? doc.name : type, doc, status, review, core,
      overdue: !!review && status !== 'not applicable' && review < today, soon: !!review && status !== 'not applicable' && review >= today && review <= soon };
  };
  const items = [...COMPLIANCE_CORE.map(t => item(t, docs.find(d => d.type === t) || null, true)),
    ...docs.filter(d => !COMPLIANCE_CORE.includes(d.type)).map(d => item(d.type, d, false))];
  const relevant = items.filter(i => i.status !== 'not applicable');
  const done = relevant.filter(i => i.status === 'complete').length;
  return { items, done, total: relevant.length, progress: relevant.length ? done / relevant.length : null };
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
