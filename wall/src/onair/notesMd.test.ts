import { expect, it } from 'vitest';
import { applyTool, notesToText, parseInline, parseNotes, safeHref, spanText, textToLines, toolForKey, TOOLS } from './notesMd';

it('every block kind parses from its note', () => {
  const b = parseNotes(['## Open', '### Sub', 'Plain note', '- nested', '[ ] todo', '[x] done', '1. one', '2. two', '> said', '---']);
  expect(b.map((x) => x.k)).toEqual(['heading', 'heading', 'bullet', 'bullet', 'check', 'check', 'number', 'number', 'quote', 'rule']);
  expect(b[0]).toMatchObject({ level: 2 });
  expect(b[1]).toMatchObject({ level: 3 });
  expect(b[3]).toMatchObject({ depth: 1 });
  expect(b[4]).toMatchObject({ done: false });
  expect(b[5]).toMatchObject({ done: true });
  expect(b[7]).toMatchObject({ n: 2 });
});

it('a plain old note list is the same bullets, and a dash inside a note is kept', () => {
  const b = parseNotes(['Say hello', '-5 degrees outside', 'Use A - B']);
  expect(b.every((x) => x.k === 'bullet' && x.depth === 0)).toBe(true);
  expect(b.map((x) => (x.k === 'bullet' ? spanText(x.spans) : ''))).toEqual(['Say hello', '-5 degrees outside', 'Use A - B']);
});

it('nesting comes from the extra dashes, and numbering restarts after a break and counts within a level', () => {
  const b = parseNotes(['1. a', '- 1. a1', '- 2. a2', '2. b', 'break', '1. again']);
  expect(b.map((x) => (x.k === 'number' ? `${x.depth}:${x.n}` : x.k))).toEqual(['0:1', '1:1', '1:2', '0:2', 'bullet', '0:1']);
});

it('inline marks nest: bold, italic, strikethrough, code and a link', () => {
  const s = parseInline('a **bold *and italic*** ~~gone~~ `x*y` [site](https://example.com)');
  expect(s.map((x) => x.t)).toEqual(['text', 'b', 'text', 's', 'text', 'code', 'text', 'a']);
  expect(spanText(s)).toBe('a bold and italic gone x*y site');
  expect(s[1]).toMatchObject({ t: 'b' });
  expect(s[7]).toMatchObject({ t: 'a', href: 'https://example.com' });
});

it('an unclosed mark stays as the text it was', () => {
  expect(spanText(parseInline('2 * 3 and **open and `tick'))).toBe('2 * 3 and **open and `tick');
});

it('only http, https and mailto links are kept; others show their text with no link', () => {
  expect(safeHref('https://a.example/x')).toBe('https://a.example/x');
  expect(safeHref('http://a.example')).toBe('http://a.example');
  expect(safeHref('mailto:a@example.com')).toBe('mailto:a@example.com');
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,x', 'file:///etc/passwd', 'ftp://x', 'example.com', '//x.example', 'https://a b', '']) {
    expect(safeHref(bad), bad).toBeNull();
  }
  expect(parseInline('[click](javascript:alert)')).toEqual([{ t: 'a', c: [{ t: 'text', v: 'click' }], href: null }]);
  expect(parseInline('[click](javascript:alert(1))')[0]).toMatchObject({ t: 'a', href: null });
});

it('a note round trips through the editor text and back to the lines the app saves', () => {
  const notes = ['## Open', 'Say hello', '- nested', '[ ] todo', '- [x] nested done', '1. one', '> quote', '---'];
  const text = notesToText(notes);
  expect(text).toBe('## Open\n- Say hello\n  - nested\n- [ ] todo\n  - [x] nested done\n1. one\n> quote\n---');
  expect(textToLines(text).map((l) => l.slice(2))).toEqual(notes);
});

it('typed markdown becomes saved lines: indents nest, bullets and blanks are dropped, every line carries the file dash', () => {
  expect(textToLines('- a\n\n    - deep\n* \n-\nplain')).toEqual(['- a', '- - - deep', '- *', '- plain']);
});

it('every button wraps or toggles the selection', () => {
  const at = (text: string, a: number, b: number) => ({ text, start: a, end: b });
  expect(applyTool('bold', at('say hi now', 4, 6))).toEqual({ text: 'say **hi** now', start: 6, end: 8 });
  expect(applyTool('bold', at('say **hi** now', 6, 8)).text).toBe('say hi now');
  expect(applyTool('bold', at('say **hi** now', 4, 10)).text).toBe('say hi now');
  expect(applyTool('italic', at('a b', 2, 3)).text).toBe('a *b*');
  expect(applyTool('strike', at('a b', 2, 3)).text).toBe('a ~~b~~');
  expect(applyTool('code', at('a b', 2, 3)).text).toBe('a `b`');
  expect(applyTool('bold', at('', 0, 0))).toEqual({ text: '****', start: 2, end: 2 });
  const l = applyTool('link', at('see docs here', 4, 8));
  expect(l.text).toBe('see [docs](https://) here');
  expect(l.text.slice(l.start, l.end)).toBe('https://');
  expect(applyTool('h2', at('Title', 0, 0)).text).toBe('## Title');
  expect(applyTool('h2', at('## Title', 0, 0)).text).toBe('Title');
  expect(applyTool('h3', at('## Title', 0, 0)).text).toBe('### Title');
  expect(applyTool('quote', at('a\nb', 0, 3)).text).toBe('> a\n> b');
  expect(applyTool('bullet', at('a\nb', 0, 3)).text).toBe('- a\n- b');
  expect(applyTool('bullet', at('- a\n- b', 0, 7)).text).toBe('a\nb');
  expect(applyTool('number', at('a\nb\nc', 0, 5)).text).toBe('1. a\n2. b\n3. c');
  expect(applyTool('number', at('1. a\n2. b', 0, 9)).text).toBe('a\nb');
  expect(applyTool('check', at('a', 0, 0)).text).toBe('- [ ] a');
  expect(applyTool('check', at('- [ ] a', 0, 0)).text).toBe('a');
  expect(applyTool('indent', at('- a\n- b', 0, 7)).text).toBe('  - a\n  - b');
  expect(applyTool('outdent', at('  - a', 0, 0)).text).toBe('- a');
  expect(applyTool('outdent', at('- a', 0, 0)).text).toBe('- a');
  expect(applyTool('rule', at('a\nb', 0, 1)).text).toBe('a\n---\nb');
  expect(applyTool('clear', at('## **a** ~~b~~ `c` [d](https://x.example)', 0, 0)).text).toBe('a b c d');
});

it('there are fifteen buttons and each shortcut maps to one', () => {
  expect(TOOLS).toHaveLength(15);
  expect(new Set(TOOLS.map((t) => t.id)).size).toBe(15);
  expect(toolForKey({ code: 'KeyB', shiftKey: false, altKey: false })?.id).toBe('bold');
  expect(toolForKey({ code: 'KeyX', shiftKey: true, altKey: false })?.id).toBe('strike');
  expect(toolForKey({ code: 'KeyB', shiftKey: true, altKey: false })).toBeNull();
});
