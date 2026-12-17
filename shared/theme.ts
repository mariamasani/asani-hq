// The colours a Super Admin can change in Settings > Brand. Each one is a CSS variable;
// the lighter and deeper shades used around the app are mixed from these in styles.css.
export interface ThemeColour { key: string; label: string; default: string; usedFor: string }

// Saved under a new name since the late-2026 palette, so the new colours apply even where older ones were saved.
// Saved under a new name with each new palette, so the new colours apply even where older ones were saved.
export const THEME_SETTING = 'theme_v4';

export const THEME_COLOURS: ThemeColour[] = [
  { key: 'powder', label: 'Powder Blue', default: '#97C2CC', usedFor: 'Focus rings, progress bars, scheduled labels and chart fills.' },
  { key: 'powder-100', label: 'Baby Blue', default: '#E9F7FC', usedFor: 'Notices, hovered rows and pale blue tags.' },
  { key: 'blush', label: 'Petal Pink', default: '#F3C6D0', usedFor: 'The sidebar’s soft pink wash, planned labels, pillar colours, chart fills and small details by page titles.' },
  { key: 'blush-100', label: 'Blush', default: '#F9E6EA', usedFor: 'The sidebar, the selected tab, avatars and pale pink tags.' },
  { key: 'butter', label: 'Buttercream', default: '#FFF0C9', usedFor: 'Things to keep an eye on, estimates and an occasional warm tag.' },
  { key: 'sage', label: 'Soft Sage', default: '#C9DCCB', usedFor: 'Done and healthy states, and an occasional green accent.' },
  { key: 'ink', label: 'Text and buttons', default: '#23263A', usedFor: 'Headings, main text and main buttons: a deep charcoal navy. Secondary text is a softer neutral.' },
];

export const DEFAULT_THEME: Record<string, string> = Object.fromEntries(THEME_COLOURS.map(c => [c.key, c.default]));

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim());

// keep only known colours with valid hex values; anything else falls back to the default
export function cleanTheme(input: unknown): Record<string, string> {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return Object.fromEntries(THEME_COLOURS.map(c => [c.key, isHex(src[c.key]) ? (src[c.key] as string).trim().toUpperCase() : c.default]));
}
