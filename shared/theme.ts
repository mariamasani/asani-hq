// The colours a Super Admin can change in Settings > Brand. Each one is a CSS variable;
// the lighter and deeper shades used around the app are mixed from these in styles.css.
export interface ThemeColour { key: string; label: string; default: string; usedFor: string }

// Saved under a new name since the late-2026 palette, so the new colours apply even where older ones were saved.
export const THEME_SETTING = 'theme_v2';

export const THEME_COLOURS: ThemeColour[] = [
  { key: 'cream', label: 'Warm cream', default: '#FBF5EA', usedFor: 'Warm fills and highlights. The page itself is an almost-white mixed from it, so the app never looks beige.' },
  { key: 'blush', label: 'Soft pink', default: '#F3C6D0', usedFor: 'Planned labels, pillar colours, chart fills and the sign-in artwork.' },
  { key: 'blush-100', label: 'Pale pink', default: '#F9E6EA', usedFor: 'The selected menu item, today in the calendar, avatars and soft highlight cards.' },
  { key: 'gold', label: 'Brown', default: '#8D6851', usedFor: 'Secondary text, icons, links, notification counts and small accents.' },
  { key: 'powder', label: 'Soft blue', default: '#97C2CC', usedFor: 'Focus rings, progress bars, scheduled labels and chart fills.' },
  { key: 'powder-100', label: 'Pale blue', default: '#E9F7FC', usedFor: 'Notices, hovered rows, places you can drop things and soft highlight cards.' },
  { key: 'ink', label: 'Text and buttons', default: '#4A362B', usedFor: 'Main text, headings and main buttons: a deep shade of the brown, so small text stays easy to read.' },
];

export const DEFAULT_THEME: Record<string, string> = Object.fromEntries(THEME_COLOURS.map(c => [c.key, c.default]));

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim());

// keep only known colours with valid hex values; anything else falls back to the default
export function cleanTheme(input: unknown): Record<string, string> {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return Object.fromEntries(THEME_COLOURS.map(c => [c.key, isHex(src[c.key]) ? (src[c.key] as string).trim().toUpperCase() : c.default]));
}
