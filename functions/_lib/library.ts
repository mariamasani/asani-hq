// Brand Library folders. A folder lives inside a category; a file's folder is stored on the file itself, and
// folders saved here are the ones made before anything was put in them. Removing a folder never removes a file:
// its files move back to the top of the category.
import { LIBRARY_CATEGORIES, cleanFolder, libraryItem } from '../../shared/collections';
import { getSetting, setSetting, now, type Env } from './core';

export type Folder = { category: string; name: string };
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

async function items(env: Env) {
  const { results } = await env.DB.prepare("SELECT id, data FROM records WHERE collection = 'library' AND archived = 0").all<{ id: string; data: string }>();
  return results.map(r => { const raw = JSON.parse(r.data); return { id: r.id, raw, d: libraryItem(raw) }; });
}
const saved = (env: Env) => getSetting<Folder[]>(env, 'library_folders', []);

export async function libraryFolders(env: Env) {
  const [list, all] = await Promise.all([saved(env), items(env)]);
  const out: (Folder & { count: number })[] = [];
  const add = (category: string, name: string) => { if (!out.some(f => f.category === category && same(f.name, name))) out.push({ category, name, count: 0 }); };
  for (const f of list) add(f.category, f.name);
  for (const { d } of all) if (d.type && d.folder) { add(d.type, d.folder); out.find(f => f.category === d.type && same(f.name, d.folder!))!.count++; }
  return out.sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
}

export function checkFolder(body: any): Folder | string {
  const category = String(body?.category || ''), name = cleanFolder(body?.name);
  if (!LIBRARY_CATEGORIES.includes(category)) return 'Choose a category for the folder.';
  if (!name) return 'Give the folder a name.';
  return { category, name };
}

export async function createFolder(env: Env, f: Folder) {
  const existing = await libraryFolders(env);
  if (existing.some(x => x.category === f.category && same(x.name, f.name))) return 'There’s already a folder with that name here.';
  await setSetting(env, 'library_folders', [...await saved(env), f]);
  return null;
}

// renames the folder and moves its files with it
export async function renameFolder(env: Env, f: Folder, to: string, by: string) {
  const name = cleanFolder(to);
  if (!name) return 'Give the folder a name.';
  const existing = await libraryFolders(env);
  if (!existing.some(x => x.category === f.category && same(x.name, f.name))) return 'That folder no longer exists.';
  if (!same(name, f.name) && existing.some(x => x.category === f.category && same(x.name, name))) return 'There’s already a folder with that name here.';
  await setSetting(env, 'library_folders', [...(await saved(env)).filter(x => !(x.category === f.category && same(x.name, f.name))), { category: f.category, name }]);
  await moveFiles(env, f, name, by);
  return null;
}

// takes the folder away; its files stay in the category, at the top
export async function removeFolder(env: Env, f: Folder, by: string) {
  await setSetting(env, 'library_folders', (await saved(env)).filter(x => !(x.category === f.category && same(x.name, f.name))));
  return moveFiles(env, f, null, by);
}

async function moveFiles(env: Env, f: Folder, to: string | null, by: string) {
  let n = 0;
  for (const { id, raw, d } of await items(env)) {
    if (d.type !== f.category || !d.folder || !same(d.folder, f.name)) continue;
    const next = { ...raw, type: d.type, folder: to };
    await env.DB.prepare('UPDATE records SET data = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(next), by, now(), id).run();
    n++;
  }
  return n;
}
