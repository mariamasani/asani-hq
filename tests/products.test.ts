// Products: statuses, the development stage and log, document folders, categories, suppliers, launches and the costing calculator.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { COLLECTION_MAP } from '../shared/collections';
import {
  COSTING_BLANK, DEV_PIPELINE, PRODUCT_STATUS, cleanLog, complianceStatus, documentFolders, costing, devStage, launchProgress,
  logVersions, pricesFrom, productStatus, scenarioInputs, sortLog, stageAfterEntry, statusForStage, supplierKind, suppliesProduct,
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

  it('keeps a tidy development log: four kinds, each with its own details, dates, safe links, nothing empty', () => {
    const log = cleanLog([
      { id: 'a', kind: 'sample review', date: '2026-03-02', text: ' Too sticky ', link: 'drive.google.com/file/d/x', sample: 'r1', version: 'V2', verdict: 'approved with changes',
        criteria: { texture: { rating: 2, note: 'tacky' }, scent: { rating: 9 }, colour: { rating: 3 }, appearance: { note: '  ' } }, changes: 'Less wax', quote: 'not for reviews' },
      { kind: 'gossip', date: 'soon', text: 'Called Lumi', maker: 'sup1', quote: '£2.10/unit', expected: '2026-04-01' },
      { kind: 'note', text: '   ' }, 'junk', null,
      { id: 'b', kind: 'conversation', date: '2026-01-10', text: 'Quote received', link: 'javascript:alert(1)' },
      { id: 'c', kind: 'sample received', date: '2026-02-20', version: 'V2', reference: 'B-114', files: [{ id: 'f1', name: 'jar.jpg', url: '/api/files/f1/jar.jpg', mime: 'image/jpeg' }, { id: 'f2', name: 'evil', url: 'https://evil.test/x' }] },
      { id: 'd', kind: 'sample received', date: '2026-02-21' },                     // nothing about it: dropped
      { id: 'e', kind: 'sample review', date: '2026-02-22', verdict: 'maybe' },        // no verdict, notes or changes: dropped
      { id: 'f', kind: 'sample request', date: '2026-02-01', text: 'Three shades', version: 'V2', expected: '2026-02-15' },   // the old name
    ])!;
    expect(log.map(e => e.id)).toEqual(['a', log[1].id, 'b', 'c', 'f']);
    expect(log[0]).toEqual({ id: 'a', kind: 'sample review', date: '2026-03-02', text: 'Too sticky', link: 'https://drive.google.com/file/d/x', maker: null, version: 'V2',
      sample: 'r1', criteria: { texture: { rating: 2, note: 'tacky' } }, verdict: 'approved with changes', changes: 'Less wax' });
    expect(log[1]).toMatchObject({ kind: 'conversation', maker: 'sup1', quote: '£2.10/unit' });   // unknown kinds read as a conversation
    expect(log[1]).not.toHaveProperty('expected');                                                   // only a request has an expected date
    expect(log[1].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(log[2].link).toBe('https://alert(1)'); // never a javascript: link
    // an out-of-range score, an unknown criterion and a blank note are dropped
    expect(log[3]).toMatchObject({ kind: 'sample received', reference: 'B-114', files: [{ id: 'f1', name: 'jar.jpg', url: '/api/files/f1/jar.jpg', mime: 'image/jpeg' }] });
    expect(log[4]).toMatchObject({ kind: 'sample requested', text: 'Three shades', version: 'V2', expected: '2026-02-15' });
    expect(cleanLog([{ kind: 'sample feedback', text: 'Shade 2' }, { kind: 'note', text: 'hi' }])!.map(e => e.kind)).toEqual(['sample review', 'conversation']);
    expect(cleanLog([])).toBeNull();
    expect(cleanLog('nope')).toBeNull();
    // in time order, oldest first; newest first on request
    expect(sortLog(log).map(e => e.id).slice(0, 4)).toEqual(['b', 'f', 'c', 'a']);
    expect(sortLog(log, true)[0].id).toBe(log[1].id);   // today's undated entry
    expect(logVersions(log)).toEqual(['V2']);
  });

  it('logging a sample moves the development stage forward, never back', () => {
    expect(stageAfterEntry({ kind: 'sample requested' }, 'in development')).toBe('awaiting samples');
    expect(stageAfterEntry({ kind: 'sample received' }, 'awaiting samples')).toBe('reviewing samples');
    expect(stageAfterEntry({ kind: 'sample review', verdict: 'approved' }, 'reviewing samples')).toBe('approved');
    expect(stageAfterEntry({ kind: 'sample review', verdict: 'needs another round' }, 'reviewing samples')).toBe('reviewing samples');
    expect(stageAfterEntry({ kind: 'sample requested' }, 'approved')).toBe('approved');
    expect(stageAfterEntry({ kind: 'conversation' }, 'in development')).toBe('in development');
  });;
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

  it('documents sit in the folders you make, with loose ones first; no set template', () => {
    const docs = [{ id: 'a', name: 'Stability report', folder: 'Testing' }, { id: 'b', name: 'Toxicologist CV', folder: 'pif' }, { id: 'c', name: 'Artwork v3' },
      { id: 'd', name: 'Batch records', folder: 'PIF' }];
    const f = documentFolders(docs, ['PIF', 'Labels']);
    expect(f.map(x => [x.name, x.docs.map(d => d.id)])).toEqual([[null, ['c']], ['Labels', []], ['PIF', ['d', 'b']], ['Testing', ['a']]]);
    expect(documentFolders([], null)).toEqual([]);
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
    await post('compliance', { product: p.id, name: 'Safety assessment', folder: 'CPSR', status: 'complete' });
    await post('compliance', { product: p.id, type: 'PIF', status: 'missing' });   // saved before folders: named after its kind
    const s = await post('costings', { name: 'Gloss at £18', product: p.id, inputs: JSON.stringify({ ...COSTING_BLANK, manufacturing: 3, retail: 18 }) });
    expect((await patch('products', p.id, { ...pricesFrom(scenarioInputs(s.inputs), s.id) })).status).toBe(200);

    const w = await get(`/products/${p.id}/workspace`);
    expect(w.product).toMatchObject({ name: 'Good Gloss', status: 'concept', dev_stage: 'in development', costing: s.id, rrp: 18, unit_cost: 3 });
    expect(w.documents.count).toBe(2);
    expect(w.documents.folders.map((f: any) => [f.name, f.docs.map((d: any) => d.name)])).toEqual([[null, ['PIF']], ['CPSR', ['Safety assessment']]]);
    expect(w.documents.folders[0].docs[0].status).toBe('not started');
    expect(w.costings.map((x: any) => x.id)).toEqual([s.id]);
    expect(w.launch).toBeNull();
    expect(w.suppliers.map((x: any) => x.name)).toEqual(expect.arrayContaining(['Box Co', 'Lumi Labs']));
    expect((await call(env, '/products/nope/workspace', { cookie: admin.cookie })).status).toBe(404);

    // the supplier directory shows who supplies what
    const sups = await get('/products/suppliers');
    expect(sups.find((x: any) => x.id === maker.id).products).toEqual([expect.objectContaining({ id: p.id, role: 'manufacturer' })]);
    expect(sups.find((x: any) => x.id === boxes.id).products).toEqual([expect.objectContaining({ id: p.id, role: 'supplier' })]);
  });

  it('the development log and stage are saved on the product', async () => {
    const p = await post('products', { name: 'Body Oil', status: 'development' });
    expect((await patch('products', p.id, { dev_stage: 'awaiting samples', status: statusForStage('awaiting samples', 'development'),
      dev_log: [{ id: 'x1', kind: 'sample request', date: '2026-02-01', text: 'Asked for 3 shades' }, { id: 'x2', kind: 'sample feedback', date: '2026-02-12', text: 'Shade 2 is the one' }] })).status).toBe(200);
    expect((await patch('products', p.id, { dev_stage: 'flying' })).status).toBe(200);
    expect(await get(`/records/products/${p.id}`)).toMatchObject({ dev_stage: 'awaiting samples', status: 'sampling', dev_log: [expect.objectContaining({ id: 'x1' }), expect.objectContaining({ id: 'x2' })] });
  });

  it('folders and documents: add, rename by moving, remove a document without losing it from the record history', async () => {
    const p = await post('products', { name: 'Lip Mask', status: 'sampling' });
    expect((await (await patch('products', p.id, { doc_folders: ['PIF', ' pif ', 'Testing  results', ''] })).json() as any).doc_folders).toEqual(['PIF', 'Testing results']);   // the first spelling wins
    const d1 = await post('compliance', { product: p.id, name: 'Toxicologist report', folder: '  pif ', status: 'complete', drive: 'drive.google.com/file/d/x' });
    expect(d1).toMatchObject({ folder: 'pif', drive: 'https://drive.google.com/file/d/x' });
    const d2 = await post('compliance', { product: p.id, name: 'Old artwork' });
    let w = await get(`/products/${p.id}/workspace`);
    expect(w.documents.folders.map((f: any) => [f.name, f.docs.length])).toEqual([[null, 1], ['PIF', 1], ['Testing results', 0]]);
    expect((await call(env, `/records/compliance/${d2.id}`, { method: 'DELETE', cookie: admin.cookie })).status).toBe(200);
    w = await get(`/products/${p.id}/workspace`);
    expect(w.documents.count).toBe(1);
    expect((await env.DB.prepare('SELECT archived FROM records WHERE id = ?').bind(d2.id).first<any>()).archived).toBe(1);   // kept, just archived
  });

  it('product categories are an editable list; renaming one renames it on the products', async () => {
    const p = await post('products', { name: 'Mist One', category: 'mist' });
    const items = [{ from: 'Mist', name: 'Face mist', colour: '#E6D5EE' }, { from: null, name: 'Lip care', colour: '#F3C6D0' }];
    const r = await call(env, '/marketing/lists/product_categories', { method: 'PUT', cookie: admin.cookie, ...j({ items }) });
    expect(r.status).toBe(200);
    expect((await get(`/records/products/${p.id}`)).category).toBe('Face mist');
    expect((await get('/me')).lists.product_categories.map((x: any) => x.name)).toEqual(['Face mist', 'Lip care']);
    expect(COLLECTION_MAP.products.fields.find(f => f.key === 'category')).toMatchObject({ type: 'list', list: 'product_categories' });
    // someone who can't edit Products can't change it
    const viewer = await makeUser(env, 'viewer');
    expect((await call(env, '/marketing/lists/product_categories', { method: 'PUT', cookie: viewer.cookie, ...j({ items }) })).status).toBe(403);
  });

  it('suppliers no longer show manufacturing costs; what was saved is kept', async () => {
    expect(COLLECTION_MAP.manufacturers.fields.find(f => f.key === 'costs')!.hidden).toBe(true);
    const s = await post('manufacturers', { name: 'Old Quote Ltd', costs: '£2.10/unit' });
    expect((await get(`/records/manufacturers/${s.id}`)).costs).toBe('£2.10/unit');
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
    expect((await call(env, '/products/suppliers', {})).status).toBe(401);
    for (const gone of ['pipeline', 'compliance', 'launches']) expect((await call(env, `/products/${gone}`, { cookie: admin.cookie })).status).toBe(404);
  });
});
