// Formatted notes: simple markdown in, React elements out (never raw HTML).
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RichText } from '../src/rich';

const html = (text: string) => renderToStaticMarkup(createElement(RichText, { text }));

describe('formatted notes', () => {
  it('bold, italic, bullet and numbered lists, paragraphs and line breaks', () => {
    expect(html('Agreed a **tinted** version, *softer* scent')).toBe('<div class="rich"><p>Agreed a <strong>tinted</strong> version, <em>softer</em> scent</p></div>');
    expect(html('Shades:\n- Rose\n- **Plum**\n\n1. Ask Ines\n2. Book photos')).toBe(
      '<div class="rich"><p>Shades:</p><ul><li>Rose</li><li><strong>Plum</strong></li></ul><ol><li>Ask Ines</li><li>Book photos</li></ol></div>');
    expect(html('line one\nline two\n\nnext')).toBe('<div class="rich"><p>line one<br/>line two</p><p>next</p></div>');
    expect(html('• dot bullets too')).toBe('<div class="rich"><ul><li>dot bullets too</li></ul></div>');
  });
  it('plain notes from before read exactly as written, and nothing becomes HTML', () => {
    expect(html('Too sticky, 2*3 shades, snake_case_name')).toBe('<div class="rich"><p>Too sticky, 2*3 shades, snake_case_name</p></div>');
    expect(html('<img src=x onerror=alert(1)> **<b>hi</b>**')).toBe('<div class="rich"><p>&lt;img src=x onerror=alert(1)&gt; <strong>&lt;b&gt;hi&lt;/b&gt;</strong></p></div>');
    expect(html('')).toBe('');
  });
});
