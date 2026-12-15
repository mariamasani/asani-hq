// Brand typography: Montserrat for text, Bookmania for headings, Rafaella only for the biggest titles.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const html = readFileSync('index.html', 'utf8');
const files = (d: string): string[] => readdirSync(d).flatMap(f => statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]);
const tsx = files('src').filter(f => f.endsWith('.tsx')).map(f => [f, readFileSync(f, 'utf8')] as const);

// the declarations of the first rule whose selector list is exactly `selector`
function rule(selector: string) {
  const m = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(([, sel]) => sel.trim() === selector);
  if (!m) throw new Error(`No CSS rule for ${selector}`);
  return Object.fromEntries(m[2].split(';').map(d => d.split(':')).filter(p => p.length >= 2).map(([k, ...v]) => [k.trim(), v.join(':').trim()]));
}
const fontVar = (name: string) => css.match(new RegExp(`--${name}:\\s*([^;]+);`))?.[1].split(',').map(s => s.trim().replace(/"/g, ''));

describe('Adobe Fonts kit', () => {
  it('is loaded on every page from index.html', () => {
    expect(html).toContain('<link rel="stylesheet" href="https://use.typekit.net/nui5azi.css" />');
  });
  it('no longer points at font files that do not exist', () => {
    expect(css).not.toMatch(/\/fonts\/display/);
  });
});

describe('font roles', () => {
  it('body text is Montserrat', () => {
    expect(fontVar('font-ui')![0]).toBe('montserrat');
    expect(rule('body').font).toContain('var(--font-ui)');
  });
  it('headings are Bookmania', () => {
    expect(fontVar('font-display')![0]).toBe('bookmania');
    expect(rule('h1, h2, h3')['font-family']).toBe('var(--font-display)');
    expect(rule('.display')['font-family']).toBe('var(--font-display)');
    expect(rule('h1')['font-family']).toBeUndefined(); // page titles stay Bookmania
  });
  it('big titles are Rafaella, falling back to Bookmania', () => {
    expect(fontVar('font-title')!.slice(0, 2)).toEqual(['rafaella', 'bookmania']);
    expect(rule('.title-xl')['font-family']).toBe('var(--font-title)');
    expect(parseInt(rule('.title-xl')['font-size'])).toBeGreaterThanOrEqual(40);
  });
  it('Rafaella is used nowhere else', () => {
    expect(css.match(/rafaella/g)).toHaveLength(1); // only inside --font-title
    expect(css.match(/var\(--font-title\)/g)).toHaveLength(1); // only .title-xl
    for (const [f, src] of tsx) expect(src, f).not.toMatch(/rafaella|--font-title/i);
  });
  it('the Overview greeting is the big title, and other page titles are not', () => {
    const big = tsx.filter(([, src]) => src.includes('title-xl')).map(([f]) => f);
    expect(big).toEqual([join('src', 'pages', 'Overview.tsx')]);
    expect(readFileSync('src/pages/Overview.tsx', 'utf8')).toMatch(/<h1 className="title-xl">\{greeting\(\)\}/);
  });
  it('only uses weights the kit has, so nothing is faked bold', () => {
    // Bookmania in the kit: 400 and 600
    for (const sel of ['h1, h2, h3', '.display', '.title-xl', 'h2', 'h3']) {
      const w = rule(sel)['font-weight'];
      if (w) expect(['400', '600'], sel).toContain(w);
    }
  });
});
