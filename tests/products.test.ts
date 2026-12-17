// Products: statuses, the development pipeline and log, compliance checklists, suppliers, launches and the costing calculator.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COLLECTION_MAP } from '../shared/collections';
import {
  COMPLIANCE_CORE, COSTING_BLANK, DEV_PIPELINE, PRODUCT_STATUS, cleanLog, complianceChecklist, complianceStatus, costing, devStage, launchProgress,
  pricesFrom, productStatus, scenarioInputs, sortLog, statusForStage, supplierKind, suppliesProduct,
} from '../shared/products';
import { LAUNCH_STEPS } from '../functions/_lib/automations';
import type { Env } from '../functions/_lib/core';
import { call, makeUser, startEnv } from './helpers';

describe('product statuses and the pipeline', () => {
  it('has the six statuses, and older statuses read as the nearest one', () => {
    expect(PRODUCT_STATUS).toEqual(['concept', 'development', 'sampling', 'ready to launch', 'live', 'discontinued']);
    expect(COLLECTION_MAP.products.fields.find(f => f.key === 'status')!.options).toEqual(PRODUCT_STATUS);
    expect(productStatus('manufacturer discussions')).toBe('development');
    expect(productStatus('samples received')).toBe('sampling');
    expect(productStatus('feedback + revisions')).toBe('sampling');
    expect(productStatus('production')).toBe('ready to launch');
    expect(productStatus('delivered')).toBe('ready to launch');
    expect(productStatus('live')).toBe('live');
    expect(productStatus(null)).toBe('concept');
    expect(productStatus('nonsense')).toBe('concept');
  });

  it('places every product in one of five stages, from its own stage or its old status', () => {
    expect(DEV_PIPELINE).toEqual(['in development', 'awaiting samples', 'reviewing samples', 'approved', 'complete']);
    expect(devStage({ status: 'samples requested' })).toBe('awaiting samples');
    expect(devStage({ status: 'samples received' })).toBe('reviewing samples');
    expect(devStage({ status: 'sample approved' })).toBe('approved');
    expect(devStage({ status: 'concept' })).toBe('in development');
    expect(devStage({ status: 'live' })).toBe('complete');
    expect(devStage({ status: 'sampling', dev_stage: 'approved' })).toBe('approved');
    expect(devStage({ status: 'sampling', dev_stage: 'bogus' })).toBe('awaiting samples');
  });

  it('moving along the pipeline nudges the status forward, never back, and leaves live products alone', () => {
    expect(statusForStage('awaiting samples', 'concept')).toBe('sampling');
    expect(statusForStage('complete', 'sampling')).toBe('ready to launch');
    expect(statusForStage('in development', 'ready to launch')).toBe('ready to launch');
    expect(statusForStage('in development', 'concept')).toBe('development');
    expect(statusForStage('awaiting samples', 'live')).toBe('live');
    expect(statusForStage('complete', 'discontinued')).toBe('discontinued');
  });

  it('keeps a tidy development log: known kinds, dates, safe links, nothing empty', () => {
    const log = cleanLog([
      { id: 'a', kind: 'sample feedback', date: '2026-03-02', text: ' Too sticky ', link: 'drive.google.com/file/d/x' },
      { kind: 'gossip', date: 'soon', text: 'Called Lumi' },
      { kind: 'note', text: '   ' }, 'junk', null,
      { id: 'b', kind: 'conversation', date: '2026-01-10', text: 'Quote received', link: 'javascript:alert(1)' },
    ])!;
    expect(log).toHaveLength(3);
    expect(log[0]).toEqual({ id: 'a', kind: 'sample feedback', date: '2026-03-02', text: 'Too sticky', link: 'https://drive.google.com/file/d/x' });
    expect(log[1].kind).toBe('note');
    expect(log[1].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(log[2].link).toBe('https://alert(1)'); // never a javascript: link
    expect(cleanLog([])).toBeNull();
    expect(cleanLog('nope')).toBeNull();
    expect(sortLog(log).map(e => e.id)[0]).toBe(log[1].id); // newest first: today's undated entry
  });
});

describe('compliance', () => {
  it('reads older statuses as Not started, In progress or Complete', () => {
    expect(complianceStatus('missing')).toBe('not started');
    expect(complianceStatus('requested')).toBe('in progress');
    expect(complianceStatus('in review')).toBe('in progress');
    expect(complianceStatus('in place')).toBe('complete');
    expect(complianceStatus('not applicable')).toBe('not applicable');
    expect(complianceStatus(undefined)).toBe('not started');
  });

  it('a checklist shows the six core documents even before they exist, plus any others, with review dates', () => {
    const docs = [
      { id: 'd1', type: 'CPSR', status: 'in place', review: '2026-01-05' },
      { id: 'd2', type: 'INCI list', status: 'complete' },
      { id: 'd3', type: 'Stability testing', status: 'not applicable' },
      { id: 'd4', type: 'Other', name: 'Vegan certificate', status: 'requested', review: '2026-02-20' },
    ];
    const c = complianceChecklist(docs, '2026-02-01');
    expect(c.items.map(i => i.label)).toEqual([...COMPLIANCE_CORE, 'Vegan certificate']);
    expect(c.items[0]).toMatchObject({ status: 'complete', overdue: true, core: true });
    expect(c.items.find(i => i.label === 'Vegan certificate')).toMatchObject({ status: 'in progress', soon: true, overdue: false, core: false });
    expect(c.items.find(i => i.type === 'PIF')).toMatchObject({ status: 'not started', doc: null });
    expect(c).toMatchObject({ done: 2, total: 6 }); // stability isn't applicable, so it doesn't count
    expect(c.progress).toBeCloseTo(2 / 6);
  });
});

describe('suppliers', () => {
  it('has four types; older types map across', () => {
    expect(COLLECTION_MAP.manufacturers.fields.find(f => f.key === 'kind')!.options).toEqual(['manufacturer', 'packaging supplier', 'raw material supplier', 'other']);
    expect(supplierKind('formulator')).toBe('manufacturer');
    expect(supplierKind('printing')).toBe('packaging supplier');
    expect(supplierKind('3PL')).toBe('other');
    expect(supplierKind(null)).toBeNull();
  });
  it('a supplier is linked to a product as its manufacturer or one of its suppliers', () => {
    expect(suppliesProduct({ manufacturer: 's1' }, 's1')).toBe(true);
    expect(suppliesProduct({ manufacturer: 's2', suppliers: ['s1'] }, 's1')).toBe(true);
    expect(suppliesProduct({ manufacturer: 's2' }, 's1')).toBe(false);
  });
});

describe('launch tasks and costing', () => {
  it('a launch plan creates the eight tasks plus launch day, dated backwards', () => {
    expect(LAUNCH_STEPS.map(s => s.title)).toEqual(['Finalise formulation', 'Approve packaging', 'Product photography', 'Website product listing',
      'Gifting and PR', 'Email campaign', 'SMS campaign', 'Social media content', 'Launch day']);
    expect(LAUNCH_STEPS.every((s, i) => i === 0 || s.offset >= LAUNCH_STEPS[i - 1].offset)).toBe(true);
    expect(LAUNCH_STEPS.at(-1)!.offset).toBe(0);
    expect(launchProgress([{ status: 'completed' }, { status: 'not started' }])).toEqual({ done: 1, total: 2, progress: .5 });
    expect(launchProgress([]).progress).toBeNull();
  });

  it('the calculator gives the same figures as before', () => {
    const c = { ...COSTING_BLANK, manufacturing: 4, packaging: 1.2, freight: .4, duties: .2, fulfilment: 3.5, unitsPerOrder: 1.3, retail: 34, wholesale: 15, fixed: 2400, other: 1 };
    const r = costing(c);
    expect(r.landed).toBeCloseTo(5.8);
    expect(r.net).toBeCloseTo(28.3333);
    expect(r.gross).toBeCloseTo(22.5333);
    expect(r.grossMargin).toBeCloseTo(.7953, 3);
    expect(r.fees).toBeCloseTo(34 * .015 + .25 / 1.3);
    expect(r.contribution).toBeCloseTo(22.5333 - (0.51 + .25 / 1.3) - 3.5 / 1.3 - 1, 3);
    expect(r.wholesaleProfit).toBeCloseTo(9.2);
    expect(r.wholesaleMargin).toBeCloseTo(9.2 / 15);
    expect(r.breakEven).toBe(Math.ceil(2400 / r.contribution));
    expect(costing({ ...c, vat: false }).net).toBe(34);
    expect(costing({ ...c, retail: 5 }).breakEven).toBeNull();
  });

  it('reads saved scenarios safely and applies one to a product with its landed cost and id', () => {
    expect(scenarioInputs('{"manufacturing":"3.5","vat":false,"evil":1}')).toEqual({ ...COSTING_BLANK, manufacturing: 3.5, vat: false });
    expect(scenarioInputs('not json')).toEqual(COSTING_BLANK);
    expect(pricesFrom({ ...COSTING_BLANK, manufacturing: 4.333, packaging: 1, retail: 30, wholesale: 0 }, 'cost_1'))
      .toEqual({ rrp: 30, wholesale: null, unit_cost: 5.33, costing: 'cost_1' });
  });
});

describe('products API', () => {
  let env: Env, dispose: () => Promise<void>, admin: { id: string; cookie: string };
  const j = (body: any) => ({ headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const post = async (col: string, body: any) => (await (await call(env, `/records/${col}`, { method: 'POST', cookie: admin.cookie, ...j(body) })).json()) as any;
  const patch = (col: string, id: string, body: any) => call(env, `/records/${col}/${id}`, { method: 'PATCH', cookie: admin.cookie, ...j(body) });
  const get = async (path: string, cookie = admin.cookie) => (await call(env, path, { cookie })).json() as Promise<any>;
  const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString().slice(0, 10);
  beforeAll(async () => { ({ env, dispose } = await startEnv()); admin = await makeUser(env, 'super_admin'); }, 60_000);
  afterAll(async () => { await dispose?.(); });

  it('old records keep what they stored, and read as the new statuses and types', async () => {
    await env.DB.prepare("INSERT INTO records (id, collection, data, created_by, updated_by) VALUES ('prod_old', 'products', ?, ?, ?), ('sup_old', 'manufacturers', ?, ?, ?), ('doc_old', 'compliance', ?, ?, ?)")
      .bind(JSON.stringify({ name: 'Old Balm', status: 'samples received', rrp: 20 }), admin.id, admin.id,
        JSON.stringify({ name: 'Old Lab', kind: 'formulator' }), admin.id, admin.id,
        JSON.stringify({ type: 'CPSR', product: 'prod_old', status: 'in place' }), admin.id, admin.id).run();
    expect(await get('/records/products/prod_old')).toMatchObject({ status: 'sampling', dev_stage: 'reviewing samples', rrp: 20 });
    expect(await get('/records/manufacturers/sup_old')).toMatchObject({ kind: 'manufacturer' });
    expect(await get('/records/compliance/doc_old')).toMatchObject({ status: 'complete' });
    const raw = JSON.parse((await env.DB.prepare("SELECT data FROM records WHERE id = 'prod_old'").first<{ data: string }>())!.data);
    expect(raw.status).toBe('samples received'); // nothing rewritten until it's edited
  });

  it('a product page brings together the product, suppliers, compliance, launch and costing scenarios', async () => {
    const maker = await post('manufacturers', { name: 'Lumi Labs', kind: 'manufacturer', moq: '1,000' });
    const boxes = await post('manufacturers', { name: 'Box Co', kind: 'packaging' });
    expect(boxes.kind).toBe('packaging supplier');
    const p = await post('products', { name: 'Good Gloss', category: 'Lips', status: 'concept', manufacturer: maker.id, suppliers: [boxes.id] });
    await post('compliance', { product: p.id, type: 'CPSR', status: 'complete' });
    await post('compliance', { product: p.id, type: 'PIF', status: 'missing' });
    const s = await post('costings', { name: 'Gloss at £18', product: p.id, inputs: JSON.stringify({ ...COSTING_BLANK, manufacturing: 3, retail: 18 }) });
    expect((await patch('products', p.id, { ...pricesFrom(scenarioInputs(s.inputs), s.id) })).status).toBe(200);

    const w = await get(`/products/${p.id}/workspace`);
    expect(w.product).toMatchObject({ name: 'Good Gloss', status: 'concept', dev_stage: 'in development', costing: s.id, rrp: 18, unit_cost: 3 });
    expect(w.compliance).toMatchObject({ done: 1, total: 6 });
    expect(w.compliance.items.find((i: any) => i.type === 'PIF').status).toBe('not started');
    expect(w.costings.map((x: any) => x.id)).toEqual([s.id]);
    expect(w.launch).toBeNull();
    expect(w.suppliers.map((x: any) => x.name)).toEqual(expect.arrayContaining(['Box Co', 'Lumi Labs']));
    expect((await call(env, '/products/nope/workspace', { cookie: admin.cookie })).status).toBe(404);

    // the supplier directory shows who supplies what
    const sups = await get('/products/suppliers');
    expect(sups.find((x: any) => x.id === maker.id).products).toEqual([expect.objectContaining({ id: p.id, role: 'manufacturer' })]);
    expect(sups.find((x: any) => x.id === boxes.id).products).toEqual([expect.objectContaining({ id: p.id, role: 'supplier' })]);
  });

  it('the development log and stage are saved on the product; the pipeline shows the latest entry', async () => {
    const p = await post('products', { name: 'Body Oil', status: 'development' });
    expect((await patch('products', p.id, { dev_stage: 'awaiting samples', status: statusForStage('awaiting samples', 'development'),
      dev_log: [{ id: 'x1', kind: 'sample request', date: '2026-02-01', text: 'Asked for 3 shades' }, { id: 'x2', kind: 'sample feedback', date: '2026-02-12', text: 'Shade 2 is the one' }] })).status).toBe(200);
    expect((await patch('products', p.id, { dev_stage: 'flying' })).status).toBe(200);
    const row = (await get('/products/pipeline')).find((x: any) => x.id === p.id);
    expect(row).toMatchObject({ dev_stage: 'awaiting samples', status: 'sampling', samples: 1, feedback: 1, latest: { text: 'Shade 2 is the one' } });
    // live products leave the pipeline
    await patch('products', p.id, { status: 'live' });
    expect((await get('/products/pipeline')).some((x: any) => x.id === p.id)).toBe(false);
  });

  it('the compliance overview gives each product its progress and lists reviews coming up', async () => {
    const p = await post('products', { name: 'Lip Mask', status: 'sampling' });
    await post('compliance', { product: p.id, type: 'INCI list', status: 'complete', review: day(20) });
    await post('compliance', { product: p.id, type: 'CPSR', status: 'in progress', review: day(-3) });
    const o = await get('/products/compliance');
    const row = o.rows.find((r: any) => r.id === p.id);
    expect(row).toMatchObject({ done: 1, total: 6 });
    expect(row.items.filter((i: any) => i.core).map((i: any) => i.status)).toEqual(['in progress', 'not started', 'not started', 'complete', 'not started', 'not started']);
    const mine = o.reviews.filter((r: any) => r.product === p.id);
    expect(mine.map((r: any) => [r.type, r.overdue])).toEqual([['CPSR', true], ['INCI list', false]]);
  });

  it('planning a launch adds the tasks to the Planner; moving the date moves them', async () => {
    const p = await post('products', { name: 'Glow Drops', status: 'ready to launch' });
    const target = day(120);
    const l = await post('launches', { name: 'Glow Drops launch', product: p.id, target, status: 'planning' });
    let w = await get(`/products/${p.id}/workspace`);
    expect(w.launch.id).toBe(l.id);
    expect(w.launchDate).toBe(target);
    expect(w.launch.tasks.map((t: any) => t.title)).toEqual(LAUNCH_STEPS.map(s => s.title));
    const due = (title: string) => String(w.launch.tasks.find((t: any) => t.title === title).due).slice(0, 10);
    expect(due('Launch day')).toBe(target);
    expect(due('Finalise formulation')).toBe(new Date(Date.parse(target) - 90 * 86400000).toISOString().slice(0, 10));
    // tick one off, then move the launch a week later
    await patch('tasks', w.launch.tasks[0].id, { status: 'completed' });
    await patch('launches', l.id, { target: day(127) });
    w = await get(`/products/${p.id}/workspace`);
    expect(due('Launch day')).toBe(day(127));
    expect(due('Email campaign')).toBe(new Date(Date.parse(day(127)) - 10 * 86400000).toISOString().slice(0, 10));
    expect(w.launch.progress).toMatchObject({ done: 1, total: 9 });
    const ls = await get('/products/launches');
    expect(ls.find((x: any) => x.id === l.id)).toMatchObject({ productName: 'Glow Drops', next: { title: 'Approve packaging' } });
  });

  it('the generic product form leaves the product page’s own fields alone', async () => {
    const p = await post('products', { name: 'Tint', formulation: 'Shea base', dev_log: [{ kind: 'note', text: 'hello', date: '2026-01-01' }] });
    // the drawer sends every visible field, never the hidden ones
    const visible = COLLECTION_MAP.products.fields.filter(f => !f.system && !f.hidden).map(f => f.key);
    expect(visible).not.toContain('dev_log');
    expect(visible).not.toContain('formulation');
    await patch('products', p.id, Object.fromEntries(visible.map(k => [k, k === 'name' ? 'Tint' : null])));
    expect(await get(`/records/products/${p.id}`)).toMatchObject({ formulation: 'Shea base', dev_log: [expect.objectContaining({ text: 'hello' })] });
  });

  it('only people who can see Products get these pages', async () => {
    const r = await call(env, '/products/pipeline', {});
    expect(r.status).toBe(401);
  });
});
