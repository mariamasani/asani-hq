// Brand Library: what kind of file a link is, so it gets the right icon, preview and actions.
export type FileKind = { label: string; tone: 'pink' | 'blue' | 'sage' | 'butter' | 'neutral'; image: boolean; video: boolean; uploaded: boolean; ext: string | null };

export function fileKind(link?: string | null): FileKind {
  const u = String(link || '');
  const uploaded = u.startsWith('/api/files/');
  const ext = (u.split('?')[0].match(/\.([a-z0-9]{2,5})$/i)?.[1] || '').toLowerCase() || null;
  const k = (label: string, tone: FileKind['tone'], image = false, video = false): FileKind => ({ label, tone, image, video, uploaded, ext });
  if (!u) return k('No file yet', 'neutral');
  if (/drive\.google\.com\/drive\/(u\/\d+\/)?folders\//.test(u)) return k('Drive folder', 'sage');
  if (/docs\.google\.com\/document/.test(u)) return k('Google Doc', 'blue');
  if (/docs\.google\.com\/spreadsheets/.test(u)) return k('Google Sheet', 'sage');
  if (/docs\.google\.com\/presentation/.test(u)) return k('Google Slides', 'butter');
  if (/figma\.com/.test(u)) return k('Figma', 'pink');
  if (/canva\.com/.test(u)) return k('Canva', 'blue');
  if (ext && ['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic', 'svg', 'avif'].includes(ext)) return k(ext === 'svg' ? 'SVG' : 'Image', 'pink', ext !== 'svg');
  if (ext && ['mp4', 'mov', 'webm', 'm4v'].includes(ext)) return k('Video', 'blue', false, true);
  if (ext === 'pdf') return k('PDF', 'pink');
  if (ext && ['ttf', 'otf', 'woff', 'woff2'].includes(ext)) return k('Font', 'butter');
  if (ext && ['zip', 'rar', '7z'].includes(ext)) return k('Zip', 'neutral');
  if (ext && ['ai', 'eps', 'psd', 'indd'].includes(ext)) return k(ext.toUpperCase(), 'butter');
  if (ext && ['doc', 'docx', 'pages', 'txt'].includes(ext)) return k('Document', 'blue');
  if (ext && ['xls', 'xlsx', 'csv', 'numbers'].includes(ext)) return k('Spreadsheet', 'sage');
  if (ext && ['ppt', 'pptx', 'key'].includes(ext)) return k('Presentation', 'butter');
  if (/drive\.google\.com\/(file|open)/.test(u)) return k('Drive file', 'sage');
  return k(uploaded ? (ext ? ext.toUpperCase() : 'File') : 'Link', 'neutral');
}

// categories read as titles: "Brand Strategy", "Colour Palette"
export const categoryLabel = (c?: string | null) => String(c || '').replace(/\b\w/g, m => m.toUpperCase());
