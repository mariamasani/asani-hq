// Commerce › the rules behind the Sales, Product Performance and Inventory pages. Every figure comes from
// Shopify; these only arrange what it returned.

export type LiveOrder = { id: string; name: string; createdAt: string; total: number; currency?: string; customer: string; financial?: string; fulfilment?: string;
  items: number; firstItem: string | null; image: string | null; link: string };

export const SALES_RANGES = [
  { key: 'today', label: 'Today' }, { key: 'this_week', label: 'This week' }, { key: 'this_month', label: 'This month' }, { key: 'last_month', label: 'Last month' },
  { key: 'last_30_days', label: 'Last 30 days' }, { key: 'last_90_days', label: 'Last 90 days' }, { key: 'last_12_months', label: 'Last 12 months' }, { key: 'custom', label: 'Custom' },
] as const;
export type SalesRange = typeof SALES_RANGES[number]['key'];

export const VIEW_LABEL: Record<string, string> = { hour: 'Hourly', day: 'Daily', week: 'Weekly', month: 'Monthly' };
// the chart view to show: the one asked for if the period has it, else the period's own
export const pickView = (views: Record<string, unknown> | undefined, want: string, fallback: string) => (views && views[want] ? want : views && views[fallback] ? fallback : Object.keys(views || {})[0] || fallback);

// a period that runs up to now gains new orders as they arrive; a finished one doesn't
export function rangeIsLive(range: string, to?: string) {
  if (range === 'custom') return !!to && to >= new Date(Date.now() - 864e5).toISOString().slice(0, 10) && to <= new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  return !['yesterday', 'last_week', 'last_month'].includes(range);
}

// the feed after a check: newest first, nothing twice, and which orders are new since the last look
export function mergeLive(current: LiveOrder[], incoming: LiveOrder[], max = 10) {
  const have = new Set(current.map(o => o.id));
  const fresh = incoming.filter(o => !have.has(o.id)).map(o => o.id);
  const byId = new Map([...current, ...incoming].map(o => [o.id, o]));
  for (const o of incoming) byId.set(o.id, o);   // statuses change: keep Shopify's latest
  const list = [...byId.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, max);
  return { list, fresh: fresh.filter(id => list.some(o => o.id === id)) };
}

// gross sales down to net: the bars share one scale, so discounts and refunds read as what they take away
export function breakdown(c: { grossSales: number; discounts: number; refunds: number; netSales: number }) {
  const top = Math.max(c.grossSales, c.netSales, 0) || 1;
  return [
    { key: 'gross', label: 'Gross sales', value: c.grossSales, width: c.grossSales / top, kind: 'base' as const },
    { key: 'discounts', label: 'Discounts', value: -c.discounts, width: c.discounts / top, kind: 'minus' as const },
    { key: 'refunds', label: 'Refunds', value: -c.refunds, width: c.refunds / top, kind: 'minus' as const },
    { key: 'net', label: 'Net sales', value: c.netSales, width: Math.max(0, c.netSales) / top, kind: 'total' as const },
  ];
}

// "Paid", "Unfulfilled": Shopify's status names, read as words
export const statusWord = (s?: string | null) => s ? s.toLowerCase().replace(/_/g, ' ').replace(/^\w/, m => m.toUpperCase()) : '';

// Inventory: every variant as a row, the ones that need attention first, then by how soon they run out
export type StockRow = { key: string; productId: string; title: string; variant: string | null; sku: string | null; image: string | null; link: string;
  stock: number; reorderPoint: number; sold30: number; daysLeft: number | null; runsOut: string | null; state: 'out' | 'reorder' | 'ok' };
export function stockRows(products: any[]): StockRow[] {
  const order = { out: 0, reorder: 1, ok: 2 } as const;
  return products.flatMap((p: any) => p.variants.map((v: any, i: number) => ({
    key: `${p.id}:${i}`, productId: p.id, title: p.title, variant: p.variants.length > 1 || (v.title && v.title !== 'Default Title') ? v.title : null, sku: v.sku || null,
    image: p.image || null, link: p.link, stock: v.stock, reorderPoint: v.reorderPoint, sold30: v.sold30, daysLeft: v.daysLeft, runsOut: v.runsOut, state: v.state,
  }))).sort((a: StockRow, b: StockRow) => order[a.state] - order[b.state] || (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || a.title.localeCompare(b.title));
}
// how much of the lead time the stock covers, for the little bar: 1 is "covers it", capped
export const cover = (daysLeft: number | null, leadDays: number) => daysLeft == null ? null : Math.max(0, Math.min(1, daysLeft / Math.max(1, leadDays * 2)));
