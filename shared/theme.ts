// The colours a Super Admin can change in Settings > Brand. Each one is a CSS variable;
// the lighter and deeper shades used around the app are mixed from these in styles.css.
export interface ThemeColour { key: string; label: string; default: string; usedFor: string }

// Saved under a new name since the late-2026 palette, so the new colours apply even where older ones were saved.
// Saved under a new name with each new palette, so the new colours apply even where older ones were saved.
export const THEME_SETTING = 'theme_v3';

export const THEME_COLOURS: ThemeColour[] = [
  { key: 'powder', label: 'Blue', default: '#97C2CC', usedFor: 'Focus rings, progress bars, scheduled labels, chart fills and the soft light behind the page.' },
  { key: 'powder-100', label: 'Pale blue', default: '#E9F7FC', usedFor: 'Notices, hovered rows, the selected sub-page and pale blue tiles.' },
  { key: 'blush', label: 'Pink', default: '#F3C6D0', usedFor: 'Planned labels, pillar colours, chart fills and small details by page titles.' },
  { key: 'blush-100', label: 'Pale pink', default: '#F9E6EA', usedFor: 'The selected menu item and tab, avatars and pale pink tiles.' },
  { key: 'sage', label: 'Sage', default: '#CFE2D2', usedFor: 'Done and healthy states, and an occasional green accent.' },
  { key: 'butter', label: 'Butter yellow', default: '#F8E6A4', usedFor: 'Things to keep an eye on, estimates and an occasional warm accent.' },
  { key: 'cream', label: 'Warm cream', default: '#FBF5EA', usedFor: 'A warm brand tint, used sparingly.' },
  { key: 'gold', label: 'Brown', default: '#8D6851', usedFor: 'A brand colour kept for occasional details; no longer used for text.' },
  { key: 'ink', label: 'Text and buttons', default: '#23263A', usedFor: 'Headings, main text and main buttons: a deep charcoal navy. Secondary text is a softer neutral.' },
];

export const DEFAULT_THEME: Record<string, string> = Object.fromEntries(THEME_COLOURS.map(c => [c.key, c.default]));

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim());

// keep only known colours with valid hex values; anything else falls back to the default
export function cleanTheme(input: unknown): Record<string, string> {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return Object.fromEntries(THEME_COLOURS.map(c => [c.key, isHex(src[c.key]) ? (src[c.key] as string).trim().toUpperCase() : c.default]));
}
