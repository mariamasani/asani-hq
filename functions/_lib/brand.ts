// Brand logo that super admins can replace from Settings > Brand, without a code change.
// The uploaded file lives in R2; app_settings.brand points at it. With nothing uploaded,
// the logo URL falls back to the file that ships in public/brand/.

export const LOGO_SLOTS = {
  main: { label: 'Main logo', default: '/brand/logo-gold.png' },
  light: { label: 'Sign-in page logo', default: '/brand/logo-white.png' },
  favicon: { label: 'Favicon', default: '/favicon.png' },
} as const;
export type LogoSlot = keyof typeof LOGO_SLOTS;
export const isLogoSlot = (s: string): s is LogoSlot => Object.prototype.hasOwnProperty.call(LOGO_SLOTS, s);

export const MAX_LOGO_BYTES = 2_000_000;

export interface LogoRecord { file: string; name: string; mime: string; size: number; updated_at: string; updated_by: string }
export type BrandSettings = Partial<Record<LogoSlot, LogoRecord>>;

// Check the file's own bytes, not the name or the browser's claim. SVG is refused on purpose:
// it can carry script, and the logo is served from our own origin.
export function sniffImage(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  const b = bytes;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}

export function validateLogo(bytes: Uint8Array): { ok: true; mime: string } | { ok: false; error: string } {
  if (!bytes.length) return { ok: false, error: 'That file is empty.' };
  if (bytes.length > MAX_LOGO_BYTES) return { ok: false, error: 'The logo must be under 2 MB.' };
  const mime = sniffImage(bytes);
  if (!mime) return { ok: false, error: 'The logo must be a PNG, JPG or WebP image.' };
  return { ok: true, mime };
}
