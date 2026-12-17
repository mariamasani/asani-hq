// Finance: a simple overview (Shopify revenue, logged expenses, estimated profit) and expenses with receipts stored on them.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COLLECTION_MAP } from '../shared/collections';
import { SUBPAGES, subPage } from '../src/nav';
import type { Env } from '../functions/_lib/core';
import { PNG, call, makeUser, startEnv, upload } from './helpers';
import { mockShopify } from './shopify-mock';

const ym = new Date().toISOString().slice(0, 7);
const prev = (() => { const d = new Date(ym + '-15T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();
const j = (body: any) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('Finance', () => {
  let env: Env, dispose: () => Promise<void>, admin: { id: string; cookie: string }, viewer: { id: string; cookie: string };
  const make = async (body: any) => { const r = await call(env, '/records/expenses', { method: 'POST', cookie: admin.cookie, ...j(body) }); return { status: r.status, body: await r.json() as any }; };
  const file = async (bytes: Uint8Array, name: string, type: string) => (await (await call(env, '/files', { method: 'POST', body: upload(bytes, name, type), cookie: admin.cookie })).json() as any).id;
  beforeAll(async () => {
    ({ env, dispose } = await startEnv());
    admin = await makeUser(env, 'super_admin');
    viewer = await makeUser(env, 'viewer');
  });
  afterAll(async () => { await dispose(); });

  it('has Overview and Expenses only; old Budgets links open the overview', () => {
    expect(SUBPAGES.finance.map(p => p.key)).toEqual(['overview', 'expenses']);
    expect(subPage('finance', 'budgets')?.key).toBe('overview');
  });

  it('an expense has a name, amount, date, category, supplier, optional campaign, notes and a stored receipt', () => {
    const keys = COLLECTION_MAP.expenses.fields.filter(f => !f.hidden).map(f => f.key);
    for (const k of ['name', 'amount', 'date', 'category', 'supplier', 'campaign', 'notes', 'attachment']) expect(keys).toContain(k);
    expect(COLLECTION_MAP.expenses.fields.find(f => f.key === 'attachment')).toMatchObject({ type: 'file', accept: 'application/pdf,image/jpeg,image/png' });
  });

  it('stores a PDF, JPG or PNG receipt on an expense, refuses other files, and lets it be replaced, downloaded and the expense edited', async () => {
    const pdf = await file(new TextEncoder().encode('%PDF-1.4 receipt'), 'invoice.pdf', 'application/pdf');
    const e = await make({ name: 'Jars', amount: 120, date: `${ym}-03`, category: 'packaging', supplier: 'Jar & Co', notes: 'First run', attachment: pdf });
    expect(e.status).toBe(200);
    expect(e.body).toMatchObject({ attachment: pdf, supplier: 'Jar & Co' });
    // previewed inline, downloaded as an attachment
    expect((await call(env, `/files/${pdf}`, { cookie: admin.cookie })).headers.get('content-disposition')).toMatch(/^inline/);
    expect((await call(env, `/files/${pdf}?download=1`, { cookie: admin.cookie })).headers.get('content-disposition')).toMatch(/^attachment; filename="invoice.pdf"/);
    // another kind of file is refused, on create and on edit
    const txt = await file(new TextEncoder().encode('hello'), 'notes.txt', 'text/plain');
    expect((await make({ name: 'Bad', amount: 1, date: `${ym}-03`, attachment: txt })).status).toBe(400);
    const bad = await call(env, `/records/expenses/${e.body.id}`, { method: 'PATCH', cookie: admin.cookie, ...j({ attachment: txt }) });
    expect(bad.status).toBe(400);
    expect((await bad.json() as any).error).toMatch(/PDF, JPG or PNG/);
    // replaced with a photo of the receipt, and edited
    const png = await file(PNG(), 'receipt.png', 'image/png');
    const r = await call(env, `/records/expenses/${e.body.id}`, { method: 'PATCH', cookie: admin.cookie, ...j({ attachment: png, amount: 125.5, name: 'Jars (100)' }) });
    expect(await r.json()).toMatchObject({ attachment: png, amount: 125.5, name: 'Jars (100)' });
    // and removed
    const off = await call(env, `/records/expenses/${e.body.id}`, { method: 'PATCH', cookie: admin.cookie, ...j({ attachment: null }) });
    expect((await off.json() as any).attachment).toBeUndefined();
    await call(env, `/records/expenses/${e.body.id}`, { method: 'PATCH', cookie: admin.cookie, ...j({ attachment: png }) });
  });

  it('the overview without Shopify: logged expenses, categories, six months and recent expenses; no budgets', async () => {
    await make({ name: 'Photographer', amount: 300, date: `${ym}-08`, category: 'photography', supplier: 'Studio K' });
    await make({ name: 'Old ads', amount: 50, date: `${prev}-10`, category: 'advertising' });
    const d = await (await call(env, `/finance?month=${ym}`, { cookie: admin.cookie })).json() as any;
    expect(d.spent).toBe(425.5);
    expect(d.expenseCount).toBe(2);
    expect(d.byCategory).toEqual({ packaging: 125.5, photography: 300 });
    expect(d.trend).toHaveLength(6);
    expect(d.trend.slice(-2)).toEqual([{ month: prev, revenue: null, spent: 50 }, { month: ym, revenue: null, spent: 425.5 }]);
    expect(d.recent.map((e: any) => e.name)).toEqual(['Photographer', 'Jars (100)', 'Old ads']);
    expect(d.recent[1].attachment).toBeTruthy();
    expect(d.revenue).toEqual({ connected: false });
    expect(d.profit).toBeNull();
    for (const k of ['budgets', 'campaignBudgets', 'launchBudgets']) expect(d).not.toHaveProperty(k);
  });

  describe('with Shopify connected', () => {
    let shop: ReturnType<typeof mockShopify>;
    beforeAll(async () => {
      shop = mockShopify({ products: [], orders: [
        { id: 'gid://shopify/Order/1', name: '#1', createdAt: `${ym}-02T12:00:00Z`, total: 60, lines: [{ title: 'Body oil', sku: 'OIL', qty: 2, price: 30 }] },
        { id: 'gid://shopify/Order/2', name: '#2', createdAt: `${ym}-04T12:00:00Z`, total: 20, lines: [{ title: 'Mist', qty: 1, price: 20 }] },
        { id: 'gid://shopify/Order/3', name: '#3', createdAt: `${prev}-12T12:00:00Z`, total: 90, lines: [{ title: 'Body oil', sku: 'OIL', qty: 3, price: 30 }] },
      ] });
      await call(env, '/admin/integrations/shopify/keys', { method: 'PUT', cookie: admin.cookie, ...j({ values: { SHOPIFY_STORE_DOMAIN: 'asani-test.myshopify.com', SHOPIFY_ADMIN_TOKEN: 'shpat_test_123456' } }) });
      await call(env, '/records/products', { method: 'POST', cookie: admin.cookie, ...j({ name: 'Body oil', sku: 'OIL', unit_cost: 8 }) });
    });
    afterAll(() => shop.restore());

    it('revenue from Shopify, gross profit after product costs, net profit after logged expenses, and revenue by month', async () => {
      const d = await (await call(env, `/finance?month=${ym}`, { cookie: admin.cookie })).json() as any;
      expect(d.revenue).toMatchObject({ connected: true, revenue: 80, orders: 2 });
      expect(d.profit).toMatchObject({ cogs: 16, grossProfit: 64, netProfit: 64 - 425.5 });
      expect(d.profit.costCoverage).toBeCloseTo(2 / 3);
      expect(d.profit.lines.find((l: any) => l.title === 'Mist')).toMatchObject({ unitCost: null, gross: null });
      expect(d.trend.slice(-2).map((t: any) => t.revenue)).toEqual([90, 80]);
    });
  });
});
