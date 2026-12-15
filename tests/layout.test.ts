// Page titles, sidebar sub-pages, Overview spacing and how option names are shown.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SECTIONS, COLLECTIONS, optionLabel } from '../shared/collections';
import { SUBPAGES, currentTab, settingsPages } from '../src/nav';

const src = (f: string) => readFileSync(f, 'utf8');
const css = src('src/styles.css');
const PAGES: Record<string, string> = { marketing: 'Marketing', commerce: 'Commerce', products: 'Products', planner: 'Planner', finance: 'Finance' };

describe('page titles', () => {
  for (const s of SECTIONS.filter(s => PAGES[s.key])) {
    it(`${s.label} is titled just "${s.label}", with no tagline or tab bar`, () => {
      const page = src(`src/pages/${PAGES[s.key]}.tsx`);
      expect(page).toContain(`<PageHead title="${s.label}" />`);
      expect(page).not.toMatch(/<Tabs\b/);
      expect(page).not.toMatch(/className="eyebrow">/.source.replace('>', '>' + s.label)); // no repeated label above the title
    });
  }
  it('Settings is titled "Settings"', () => {
    expect(src('src/pages/Settings.tsx')).toContain('<PageHead title="Settings" />');
  });
});

describe('sidebar sub-pages', () => {
  it('every section with sub-pages lists them, each page uses its own list', () => {
    for (const [key, file] of Object.entries(PAGES)) {
      expect(SUBPAGES[key]?.length, key).toBeGreaterThan(1);
      expect(src(`src/pages/${file}.tsx`)).toContain(`useTab('${key}')`);
      // every sub-page key is handled by the page
      for (const p of SUBPAGES[key]) expect(src(`src/pages/${file}.tsx`), `${key}/${p.key}`).toContain(`tab === '${p.key}'`);
    }
  });
  it('opens the first sub-page when none is chosen, and ignores unknown ones', () => {
    expect(currentTab('marketing', null)).toBe('content');
    expect(currentTab('marketing', 'nonsense')).toBe('content');
    expect(currentTab('commerce', 'inventory')).toBe('inventory');
  });
  it('old links to the Instagram grid open the combined Social content page', () => {
    expect(SUBPAGES.marketing.map(p => p.key)).not.toContain('grid');
    expect(currentTab('marketing', 'grid')).toBe('content');
  });
  it('Settings shows only what the person may open', () => {
    expect(settingsPages({ manageUsers: false, superAdmin: false }).map(p => p.key)).toEqual(['profile']);
    expect(settingsPages({ manageUsers: true, superAdmin: false }).map(p => p.key)).not.toContain('brand');
    expect(settingsPages({ manageUsers: true, superAdmin: true }).map(p => p.key)).toContain('brand');
  });
  it('the sidebar renders the open section’s sub-pages', () => {
    const main = src('src/main.tsx');
    expect(main).toMatch(/loc\.pathname\.startsWith\(s\.path\) && <SubNav section=\{s\.key\} pages=\{SUBPAGES\[s\.key\]/);
    expect(main).toMatch(/<SubNav section="settings" pages=\{settingsPages\(me\.perms\)\}/);
    expect(css).toMatch(/\.subnav a\.on \{/);
  });
});

describe('Overview header spacing', () => {
  const px = (sel: string, prop: string) => Number(css.match(new RegExp(sel.replace(/\./g, '\\.') + ' \\{[^}]*' + prop + ':\\s*(?:0 0 )?(\\d+)px'))?.[1]);
  it('leaves clear space between the date, the greeting and the summary', () => {
    expect(src('src/pages/Overview.tsx')).toContain('className="page-head hero"');
    expect(px('.page-head.hero .eyebrow', 'margin-bottom')).toBeGreaterThanOrEqual(16);
    expect(px('.page-head.hero h1', 'margin')).toBeGreaterThanOrEqual(12);
  });
});

describe('option names', () => {
  it('brand names keep their own spelling', () => {
    expect(['instagram', 'tiktok', 'youtube', 'pinterest'].map(optionLabel)).toEqual(['Instagram', 'TikTok', 'YouTube', 'Pinterest']);
  });
  it('acronyms are upper case and everything starts with a capital', () => {
    expect(optionLabel('ugc idea')).toBe('UGC idea');
    expect(optionLabel('influencer + pr')).toBe('Influencer + PR');
    expect(optionLabel('sms')).toBe('SMS');
    expect(optionLabel('behind the scenes')).toBe('Behind the scenes');
    expect(optionLabel('creative assets')).toBe('Creative assets');
    expect(optionLabel('')).toBe('');
  });
  it('every option in every form starts with a capital letter when shown', () => {
    for (const c of COLLECTIONS) for (const f of c.fields) for (const o of f.options || [])
      expect(optionLabel(o)[0], `${c.key}.${f.key}: ${o}`).toMatch(/[A-Z0-9]/);
  });
  it('forms, filters, boards and badges all use the proper names', () => {
    const records = src('src/records.tsx');
    expect(records.match(/optionLabel\(/g)!.length).toBeGreaterThanOrEqual(5);
    expect(records).not.toMatch(/>\{o\}<\/button>/);
    expect(src('src/ui.tsx')).toMatch(/Status = [^\n]*optionLabel\(v\)/);
  });
});
