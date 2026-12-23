// Page titles, sidebar sub-pages, Overview spacing and how option names are shown.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SECTIONS, COLLECTIONS, optionLabel } from '../shared/collections';
import { SUBPAGES, firstPage, redirectFor, sectionOf, settingsPages, subPage } from '../src/nav';

const src = (f: string) => readFileSync(f, 'utf8');
const css = src('src/styles.css');
const PAGES: Record<string, string> = { marketing: 'Marketing', commerce: 'Commerce', products: 'Products', planner: 'Planner', finance: 'Finance' };

describe('page titles', () => {
  for (const s of SECTIONS.filter(s => PAGES[s.key])) {
    it(`${s.label} has no landing page; each page inside is titled with its own name`, () => {
      const page = src(`src/pages/${PAGES[s.key]}.tsx`);
      expect(page).not.toContain('SectionOverview');
      expect(page).toContain('if (!sub) return null;');
      expect(page).toContain('<PageHead title={sub.label} />');
      expect(page).not.toMatch(/<Tabs\b/);
    });
  }
  it('Settings is titled "Settings" and keeps its pages as tabs in the page', () => {
    const page = src('src/pages/Settings.tsx');
    expect(page).toContain('<PageHead title="Settings" />');
    expect(page).toContain('<Tabs value={tab} onChange={setTab} items={pages} />');
    expect(src('src/main.tsx')).not.toMatch(/<SubNav section="settings"/);
  });
});

describe('section pages and addresses', () => {
  it('every section lists its pages, and each page is handled', () => {
    for (const [key, file] of Object.entries(PAGES)) {
      expect(SUBPAGES[key]?.length, key).toBeGreaterThan(1);
      expect(src(`src/pages/${file}.tsx`)).toContain(`useSub('${key}')`);
      for (const p of SUBPAGES[key]) {
        expect(src(`src/pages/${file}.tsx`), `${key}/${p.key}`).toContain(`tab === '${p.key}'`);
        expect(p.about, `${key}/${p.key} has a line for the overview`).toBeTruthy();
      }
    }
  });
  it('the section landing pages are gone', () => {
    expect(src('src/ui.tsx')).not.toContain('SectionOverview');
    expect(css).not.toContain('.section-overview');
  });
  it('a bare section address opens its first page', () => {
    expect(firstPage('marketing')).toBe('/marketing/content');
    expect(firstPage('planner')).toBe('/planner/calendar');
    expect(firstPage('finance')).toBe('/finance/overview');
    for (const k of Object.keys(PAGES)) expect(redirectFor(k, undefined, null)).toBe(`/${k}/${SUBPAGES[k][0].key}`);
  });
  it('knows which section a path is in', () => {
    expect(sectionOf('/planner/tasks')).toBe('planner');
    expect(sectionOf('/marketing/campaigns/abc/touchpoints')).toBe('marketing');
    expect(sectionOf('/')).toBeNull();
    expect(sectionOf('/settings')).toBeNull();
  });
  it('the sidebar opens and closes a section’s menu instead of going to a page', () => {
    const main = src('src/main.tsx');
    expect(main).toContain("aria-expanded={openSec === s.key}");
    expect(main).toContain('e.preventDefault(); clickSection(s.key);');
    expect(main).toContain('setOpenSec(o => o === key ? null : key)');
    expect(main).toContain('{openSec === s.key && <SubNav');
  });
  it('unknown pages have no match', () => {
    expect(subPage('marketing', undefined)).toBeNull();
    expect(subPage('marketing', 'nonsense')).toBeNull();
    expect(subPage('commerce', 'inventory')?.label).toBe('Inventory');
  });
  it('old ?tab= links and the old Instagram grid go to the new addresses', () => {
    expect(redirectFor('commerce', undefined, 'inventory')).toBe('/commerce/inventory');
    // Today now lives inside the Planner calendar
    expect(redirectFor('planner', 'today', null)).toBe('/planner/calendar');
    expect(redirectFor('marketing', undefined, 'grid')).toBe('/marketing/content?tab=calendar');
    expect(redirectFor('marketing', 'grid', null)).toBe('/marketing/content?tab=calendar');
    expect(redirectFor('marketing', 'ideas', null)).toBe('/marketing/content?tab=ideas');
    expect(redirectFor('marketing', undefined, 'ideas')).toBe('/marketing/content?tab=ideas');
    expect(redirectFor('marketing', 'content', 'calendar')).toBeNull();
    expect(redirectFor('marketing', 'nonsense', null)).toBe('/marketing/content');
    expect(redirectFor('marketing', undefined, 'nonsense')).toBe('/marketing/content');
    expect(redirectFor('marketing', 'content', null)).toBeNull();
    expect(redirectFor('marketing', undefined, null)).toBe('/marketing/content');
  });
  it('links inside the app use the new addresses', () => {
    expect(src('src/home-widgets.tsx')).toContain("to: '/commerce/inventory'");   // Home's Stock watch
    expect(src('functions/api/[[route]].ts')).not.toContain("'/commerce?tab=");
  });
  it('Settings shows only what the person may open', () => {
    expect(settingsPages({ manageUsers: false, superAdmin: false }).map(p => p.key)).toEqual(['profile']);
    expect(settingsPages({ manageUsers: true, superAdmin: false }).map(p => p.key)).not.toContain('brand');
    expect(settingsPages({ manageUsers: true, superAdmin: true }).map(p => p.key)).toContain('brand');
  });
  it('the sidebar shows the open section’s pages and can fold away to icons', () => {
    const main = src('src/main.tsx');
    expect(main).toContain('useEffect(() => setOpenSec(here), [loc.pathname]);');
    expect(main).toMatch(/\{openSec === s\.key && <SubNav section=\{s\.key\} pages=\{SUBPAGES\[s\.key\]\} \/>\}/);
    expect(main).toContain("'shell' + (collapsed ? ' collapsed' : '')");
    expect(css).toMatch(/\.shell\.collapsed \{ grid-template-columns: 68px 1fr; \}/);
    expect(css).toMatch(/\.shell\.collapsed \.brand span, \.shell\.collapsed \.nav \.lbl, \.shell\.collapsed \.subnav \{ display: none; \}/);
  });
});

describe('Overview header spacing', () => {
  const px = (sel: string, prop: string) => Number(css.match(new RegExp(sel.replace(/\./g, '\\.') + ' \\{[^}]*' + prop + ':\\s*(?:0 0 )?(\\d+)px'))?.[1]);
  it('leaves clear space between the date, the greeting and the summary', () => {
    expect(src('src/pages/Overview.tsx')).toContain('className="page-head hero home-hero home-head"');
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

describe('brand colours', () => {
  const v = (name: string) => css.match(new RegExp(`--${name}: ([^;]+);`))?.[1].trim();
  it('uses the six brand hex codes', () => {
    expect(v('powder')).toBe('#97C2CC');      // powder blue
    expect(v('powder-100')).toBe('#E9F7FC');  // baby blue
    expect(v('blush')).toBe('#F3C6D0');       // petal pink
    expect(v('blush-100')).toBe('#F9E6EA');   // blush
    expect(v('butter')).toBe('#FFF0C9');      // buttercream
    expect(v('sage')).toBe('#C9DCCB');        // soft sage
  });
  it('no gold or brown left anywhere in the app', () => {
    expect(v('gold')).toBeUndefined();
    expect(v('cream')).toBeUndefined();
    const files = ['src/styles.css', 'src/report.ts', 'src/ui.tsx', 'src/main.tsx', 'src/report-pdf.ts', 'src/pages/Overview.tsx', 'src/pages/StudioOverview.tsx',
      'src/pages/EmailSms.tsx', 'src/pages/Reporting.tsx', 'src/pages/Settings.tsx', 'src/pages/Products.tsx', 'src/pages/Campaigns.tsx', 'functions/_lib/feed.ts'];
    for (const f of files) {
      // the Planner's own cream (its brief asks for it) is the one exception, and only as --pl-cream
      const s = src(f).replace(/--pl-cream: #FBF5EA;/, '');
      expect(s, f).not.toMatch(/var\(--(gold|cream|brown)\b/);
      expect(s, f).not.toMatch(/#(B8862F|8D6851|8A6D14|F8E6A4|FBF5EA|FDF6DC|c98b6b|b9a48f|7d6b5d|E4DFD8)\b/i);
    }
  });
  it('the page is pure white, text is charcoal navy, and the pastels highlight', () => {
    expect(v('bg')).toBe('#FFFFFF');
    expect(v('ink')).toBe('#23263A');
    expect(css).toContain('--ink-3: color-mix(in srgb, var(--ink) 66%, #fff);');
    expect(css).not.toMatch(/--ink-[23]: color-mix\(in srgb, var\(--ink\) [0-9]+%, var\(--gold\)\)/);   // no brown text
  });
  it('glass tiles: translucent white with a soft blur', () => {
    expect(v('glass')).toBe('rgba(255, 255, 255, .72)');
    expect(v('blur')).toBe('blur(18px) saturate(160%)');
  });
});

describe('the app’s name', () => {
  it('is Aṣani HQ wherever a person sees it: the browser tab, the home-screen app and its icon label', () => {
    const html = src('index.html'), manifest = JSON.parse(src('public/manifest.webmanifest'));
    expect(html.match(/<title>([^<]*)<\/title>/)?.[1]).toBe('Aṣani HQ');
    expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Aṣani HQ" />');
    expect(manifest.name).toBe('Aṣani HQ'); expect(manifest.short_name).toBe('Aṣani HQ');
    // the old name never shows: only Cloudflare's internal project names keep it
    for (const f of ['index.html', 'public/manifest.webmanifest']) expect(src(f).toLowerCase(), f).not.toContain('house');
  });
});
