// Products: one product with everything that belongs to it, and the suppliers directory.
// Nothing is copied: compliance documents, launch plans, Planner tasks, costing scenarios and suppliers stay records of their own.
import type { Env } from './core';
import { LAUNCH_STEPS } from './automations';
import { documentFolders, launchProgress, normaliseCompliance, normaliseProduct, normaliseSupplier, suppliesProduct } from '../../shared/products';

const out = (r: any) => ({ id: r.id, ...JSON.parse(r.data), _created_by: r.created_by, _updated_at: r.updated_at, _created_at: r.created_at });
const all = async (env: Env, col: string) => (await env.DB.prepare('SELECT * FROM records WHERE collection = ? AND archived = 0').bind(col).all<any>()).results.map(out);

// a launch plan with its Planner tasks and progress
function withTasks(launch: any, tasks: any[], canTasks: boolean) {
  // by due date; tasks due the same day keep the launch plan's order
  const step = (t: any) => { const i = LAUNCH_STEPS.findIndex(s => s.title === t.title); return i < 0 ? LAUNCH_STEPS.length : i; };
  const mine = tasks.filter(t => t.launch === launch.id)
    .sort((a, b) => String(a.due || '').localeCompare(String(b.due || '')) || step(a) - step(b) || String(a._created_at).localeCompare(String(b._created_at)));
  return { ...launch, progress: launchProgress(mine), tasks: canTasks ? mine.map(t => ({ id: t.id, title: t.title, due: t.due || null, status: t.status || 'not started' })) : [] };
}

export async function workspace(env: Env, id: string, canTasks: boolean) {
  const row = await env.DB.prepare("SELECT * FROM records WHERE id = ? AND collection = 'products' AND archived = 0").bind(id).first<any>();
  if (!row) return null;
  const product = normaliseProduct(out(row));
  const [suppliers, docs, launches, tasks, costings] = await Promise.all([all(env, 'manufacturers'), all(env, 'compliance'), all(env, 'launches'), canTasks ? all(env, 'tasks') : Promise.resolve([]), all(env, 'costings')]);
  const myDocs = docs.filter(d => d.product === id).map(normaliseCompliance);
  const myLaunches = launches.filter(l => l.product === id).sort((a, b) => String(a.target || '').localeCompare(String(b.target || ''))).map(l => withTasks(l, tasks, canTasks));
  const launch = myLaunches.find(l => l.status !== 'launched') || myLaunches[myLaunches.length - 1] || null;
  return {
    product,
    suppliers: suppliers.map(normaliseSupplier).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    documents: { count: myDocs.length, folders: documentFolders(myDocs, product.doc_folders) },
    launches: myLaunches,
    launch,
    // the date the product launches: its launch plan's target, else the date on the product
    launchDate: launch?.target || product.launch_date || null,
    costings: costings.filter(s => s.product === id).sort((a, b) => String(b._updated_at).localeCompare(String(a._updated_at))),
    canTasks,
  };
}

// the suppliers directory: each supplier and the products it's linked to
export async function suppliers(env: Env) {
  const [sups, products] = await Promise.all([all(env, 'manufacturers'), all(env, 'products')]);
  return sups.map(normaliseSupplier).sort((a, b) => String(a.name).localeCompare(String(b.name)))
    .map(s => ({ ...s, products: products.map(normaliseProduct).filter(p => suppliesProduct(p, s.id))
      .map(p => ({ id: p.id, name: p.name, image: p.image || null, status: p.status, role: p.manufacturer === s.id ? 'manufacturer' : 'supplier' })) }));
}
