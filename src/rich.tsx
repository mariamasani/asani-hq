// Notes with light formatting: **bold**, *italic*, bullet and numbered lists. Stored as plain text (simple markdown),
// so older notes read exactly as before; shown as React elements, never as HTML.
import { Fragment, useLayoutEffect, useRef, type ReactNode } from 'react';

// **bold** and *italic* (or _italic_) inside a line
function inline(s: string, key = ''): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])|(?<![\w_])_(?!\s)(.+?)(?<!\s)_(?![\w_])/g;
  let last = 0, m: RegExpExecArray | null, n = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    out.push(m[1] != null ? <strong key={key + n++}>{inline(m[1], key + n + 'b')}</strong> : <em key={key + n++}>{m[2] ?? m[3]}</em>);
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

const BULLET = /^\s*[-•*]\s+(.*)$/, NUMBER = /^\s*\d+[.)]\s+(.*)$/;
export function RichText({ text, className }: { text?: string | null; className?: string }) {
  if (!text) return null;
  const blocks: ReactNode[] = [];
  let para: string[] = [], list: { type: 'ul' | 'ol'; items: string[] } | null = null;
  const flushPara = () => { if (para.length) blocks.push(<p key={blocks.length}>{para.map((l, i) => <Fragment key={i}>{i > 0 && <br />}{inline(l, `${blocks.length}-${i}-`)}</Fragment>)}</p>); para = []; };
  const flushList = () => { if (list) { const L = list.type; blocks.push(<L key={blocks.length}>{list.items.map((t, i) => <li key={i}>{inline(t, `${blocks.length}-${i}-`)}</li>)}</L>); list = null; } };
  for (const line of text.split('\n')) {
    const b = BULLET.exec(line), o = !b && NUMBER.exec(line);
    if (b || o) {
      flushPara();
      const type = b ? 'ul' : 'ol';
      if (list && list.type !== type) flushList();
      list = list || { type, items: [] };
      list.items.push((b || o as RegExpExecArray)[1]);
    } else if (!line.trim()) { flushPara(); flushList(); }
    else { flushList(); para.push(line); }
  }
  flushPara(); flushList();
  return <div className={'rich' + (className ? ' ' + className : '')}>{blocks}</div>;
}

// a textarea with a small toolbar: Bold, Italic, Bullets, Numbers
export function RichArea({ value, onChange, placeholder, autoFocus, label, rows = 4, noFill }: { value: string; onChange: (v: string) => void; placeholder?: string; autoFocus?: boolean; label?: string; rows?: number; noFill?: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // the selection to put back once the new text is on screen: set straight after the render, so a key pressed
  // a moment later lands where the person expects (a frame later could overwrite what they just typed)
  const pending = useRef<{ text: string; a: number; b: number } | null>(null);
  useLayoutEffect(() => {
    const p = pending.current, t = ref.current;
    if (p && t && t.value === p.text) { pending.current = null; t.focus(); t.setSelectionRange(p.a, p.b); }
  }, [value]);
  const apply = (next: string, a: number, b: number) => { pending.current = { text: next, a, b }; onChange(next); };
  const wrap = (mark: string) => {
    const t = ref.current; if (!t) return;
    const [a, b] = [t.selectionStart, t.selectionEnd], sel = value.slice(a, b) || (mark === '**' ? 'bold' : 'italic');
    // already wrapped: take the marks off
    if (value.slice(a - mark.length, a) === mark && value.slice(b, b + mark.length) === mark)
      return apply(value.slice(0, a - mark.length) + value.slice(a, b) + value.slice(b + mark.length), a - mark.length, b - mark.length);
    apply(value.slice(0, a) + mark + sel + mark + value.slice(b), a + mark.length, a + mark.length + sel.length);
  };
  const listify = (kind: 'ul' | 'ol') => {
    const t = ref.current; if (!t) return;
    const a = value.lastIndexOf('\n', t.selectionStart - 1) + 1, endNl = value.indexOf('\n', t.selectionEnd), b = endNl < 0 ? value.length : endNl;
    const lines = value.slice(a, b).split('\n');
    const on = lines.every(l => (kind === 'ul' ? BULLET : NUMBER).test(l));
    const next = lines.map((l, i) => { const bare = l.replace(BULLET, '$1').replace(NUMBER, '$1'); return on ? bare : (kind === 'ul' ? '- ' : `${i + 1}. `) + bare; }).join('\n');
    apply(value.slice(0, a) + next + value.slice(b), a, a + next.length);
  };
  // Enter inside a list carries the list on; Enter on an empty item ends it
  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && (e.key === 'b' || e.key === 'i')) { e.preventDefault(); wrap(e.key === 'b' ? '**' : '*'); return; }
    if (e.key !== 'Enter' || e.shiftKey) return;
    const t = e.currentTarget, a = t.selectionStart, start = value.lastIndexOf('\n', a - 1) + 1, line = value.slice(start, a);
    const b = /^(\s*[-•*]\s+)(.*)$/.exec(line), o = /^(\s*)(\d+)([.)]\s+)(.*)$/.exec(line);
    if (!b && !o) return;
    e.preventDefault();
    if (!(b ? b[2] : o![4]).trim()) return apply(value.slice(0, start) + value.slice(a), start, start);
    const prefix = b ? b[1] : `${o![1]}${Number(o![2]) + 1}${o![3]}`;
    apply(value.slice(0, a) + '\n' + prefix + value.slice(t.selectionEnd), a + 1 + prefix.length, a + 1 + prefix.length);
  };
  const tool = (lab: ReactNode, title: string, run: () => void) => <button type="button" className="rich-tool" title={title} aria-label={title} onMouseDown={e => e.preventDefault()} onClick={run}>{lab}</button>;
  return <div className="rich-area">
    <div className="rich-bar" role="toolbar" aria-label={label ? `${label} formatting` : 'Formatting'}>
      {tool(<b>B</b>, 'Bold', () => wrap('**'))}{tool(<i>I</i>, 'Italic', () => wrap('*'))}
      {tool(<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="3" cy="4" r="1.2" fill="currentColor" /><circle cx="3" cy="8" r="1.2" fill="currentColor" /><circle cx="3" cy="12" r="1.2" fill="currentColor" /><path d="M6.5 4h7M6.5 8h7M6.5 12h7" stroke="currentColor" strokeWidth="1.3" /></svg>, 'Bulleted list', () => listify('ul'))}
      {tool(<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><text x="0.5" y="6" fontSize="5.5" fill="currentColor">1</text><text x="0.5" y="13" fontSize="5.5" fill="currentColor">2</text><path d="M6.5 4.5h7M6.5 11.5h7" stroke="currentColor" strokeWidth="1.3" /></svg>, 'Numbered list', () => listify('ol'))}
    </div>
    <textarea ref={ref} className="input" rows={rows} value={value} onChange={e => onChange(e.target.value)} onKeyDown={onKey} placeholder={placeholder} autoFocus={autoFocus} aria-label={label}
      {...(noFill ? { autoComplete: 'off', name: 'ib-body', 'data-1p-ignore': true, 'data-form-type': 'other' } : {})} />
  </div>;
}
