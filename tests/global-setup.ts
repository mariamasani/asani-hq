// Builds the front end once, before the browser test files (screens*.test.ts) start side by side.
// Skipped when the run names only other test files, so a single unit test file stays quick.
import { execSync } from 'node:child_process';

export default function setup() {
  const named = process.argv.slice(2).filter(a => /\.test\.ts$|^tests\//.test(a));
  if (named.length && !named.some(a => a.includes('screens'))) return;
  execSync('npx vite build --logLevel error && node scripts/build-feed.mjs', { stdio: 'pipe' });
}
