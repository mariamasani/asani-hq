// The colours a Super Admin can change in Settings > Brand. Each one is a CSS variable;
// the lighter and deeper shades used around the app are mixed from these in styles.css.
export interface ThemeColour { key: string; label: string; default: string; usedFor: string }

export const THEME_COLOURS: ThemeColour[] = [
  { key: 'cream', label: 'Background', default: '#FBF5EA', usedFor: 'The page behind everything. Glass panels let it show through.' },
  { key: 'blush', label: 'Blush', default: '#F3C6D0', usedFor: 'The soft glow behind the page, the sign-in artwork and card highlights.' },
  { key: 'blush-100', label: 'Light blush', default: '#F9E6EA', usedFor: 'The selected menu item, the switch on segmented buttons and avatars.' },
  { key: 'gold', label: 'Gold', default: '#C6A266', usedFor: 'Highlights: the selected tab, today in the calendar, notification counts and links.' },
  { key: 'powder', label: 'Powder blue', default: '#9BBFE2', usedFor: 'The blue glow behind the page, focus rings, progress bars and card highlights.' },
  { key: 'powder-100', label: 'Light blue', default: '#E5EFFA', usedFor: 'Notices, hovered rows and places you can drop things.' },
  { key: 'ink', label: 'Text and buttons', default: '#2B3245', usedFor: 'Main text, main buttons and selected chips. Lighter text is mixed from it.' },
];

export const DEFAULT_THEME: Record<string, string> = Object.fromEntries(THEME_COLOURS.map(c => [c.key, c.default]));

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim());

// keep only known colours with valid hex values; anything else falls back to the default
export function cleanTheme(input: unknown): Record<string, string> {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  return Object.fromEntries(THEME_COLOURS.map(c => [c.key, isHex(src[c.key]) ? (src[c.key] as string).trim().toUpperCase() : c.default]));
}
