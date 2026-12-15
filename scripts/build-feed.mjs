// Copies the Instagram feed preview (feed/app.html) and its settings page (feed/settings.html) into the
// build as /feed/ and /feed/settings, with Sortable inlined and the pages switched to live data.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, process.argv[2] || 'dist', 'feed');
const sortable = readFileSync(createRequire(import.meta.url).resolve('sortablejs/Sortable.min.js'), 'utf8').replace(/<\/script/gi, '<\\/script');

export function buildPage(html) {
  const page = html
    .replace('/*SORTABLE*/', () => sortable)
    .replace(/\/\*CONFIG\*\/\{[^}]*\}/, '/*CONFIG*/{"mode":"edit"}')
    .replace('__DEMOVIDEO__', '');
  if (page.includes('/*SORTABLE*/') || !page.includes('{"mode":"edit"}')) throw new Error('feed page placeholders not found');
  return page;
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'index.html'), buildPage(readFileSync(join(root, 'feed/app.html'), 'utf8')));
writeFileSync(join(out, 'settings.html'), buildPage(readFileSync(join(root, 'feed/settings.html'), 'utf8')));
console.log('feed preview → ' + out);
