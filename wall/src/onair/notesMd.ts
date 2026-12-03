/**
 * The notes' markdown: a small subset, one block per note line. The run-of-show file keeps one note
 * per line, so a block is never more than a line: headings (## and ###), bullets, numbered steps,
 * checkboxes, quotes and a divider, with bold, italic, strikethrough, inline code and links inside a
 * line. A plain old note is a bullet, so an unformatted file reads as the same bullets it always did.
 *
 * Stored form of a note (what the file keeps after its own `- `): the line itself, with one more
 * `- ` in front for each level of nesting. Nothing here builds HTML: the view makes React elements
 * from the parsed tree, and a link is kept only when it is http, https or mailto.
 */

export type Span =
  | { t: 'text'; v: string }
  | { t: 'code'; v: string }
  | { t: 'b' | 'i' | 's'; c: Span[] }
  | { t: 'a'; c: Span[]; href: string | null };

export type Block =
  | { k: 'bullet'; depth: number; spans: Span[] }
  | { k: 'number'; depth: number; n: number; spans: Span[] }
  | { k: 'check'; depth: number; done: boolean; spans: Span[] }
  | { k: 'quote'; spans: Span[] }
  | { k: 'heading'; level: 2 | 3; spans: Span[] }
  | { k: 'rule' };

const SAFE_PREFIX = /^(?:https?:\/\/|mailto:)./i;

/** The link as it may be opened (http://, https:// or mailto: with something after it, the same test the app's open command makes), else null. */
export function safeHref(raw: string): string | null {
  const u = raw.trim();
  if (!u || u.length > 2000 || /[\s\u0000-\u001f]/.test(u)) return null;
  return SAFE_PREFIX.test(u) ? u : null;
}

/** The index just past the code span that opens at `i` (a backtick), or -1 when it never closes. */
function codeEnd(s: string, i: number): number {
  const j = s.indexOf('`', i + 1);
  return j > i + 1 ? j + 1 : -1;
}

/** The index of the mark that closes a span opened before `from`, skipping code spans and whole bold pairs; -1 when none. */
function findClose(s: string, from: number, mark: string): number {
  let k = from;
  while (k < s.length) {
    const c = s[k];
    if (c === '`') {
      const e = codeEnd(s, k);
      k = e > 0 ? e : k + 1;
      continue;
    }
    if (mark === '**' || mark === '~~') {
      if (s.startsWith(mark, k) && k > from) {
        let j = k;
        // A run of marks closes at its last pair: **a *b*** is bold around an italic.
        while (mark === '**' && s[j + 2] === '*') j += 1;
        return j;
      }
    } else if (c === '*' && s.startsWith('**', k)) {
      // Italic around a bold pair: step over the pair.
      const close = findClose(s, k + 2, '**');
      k = close > 0 ? close + 2 : k + 2;
      continue;
    } else if (c === mark && s[k + 1] !== mark && s[k - 1] !== ' ' && k > from && (mark === '*' || !/\w/.test(s[k + 1] ?? ' '))) {
      return k;
    }
    k += 1;
  }
  return -1;
}

/** A link at `i` as [label](url), the url allowed balanced parentheses: its length and parts, or null. */
function linkAt(s: string, i: number): { len: number; label: string; url: string } | null {
  const close = s.indexOf(']', i + 1);
  if (close < i + 2 || s[close + 1] !== '(') return null;
  let depth = 0;
  for (let k = close + 2; k < s.length; k++) {
    const c = s[k];
    if (/\s/.test(c)) return null;
    if (c === '(') depth += 1;
    else if (c === ')') {
      if (depth === 0) return k === close + 2 ? null : { len: k + 1 - i, label: s.slice(i + 1, close), url: s.slice(close + 2, k) };
      depth -= 1;
    }
  }
  return null;
}

/** A line's inline markdown as spans. An unclosed marker stays as the text it was. */
export function parseInline(s: string): Span[] {
  const out: Span[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf });
    buf = '';
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '`') {
      const e = codeEnd(s, i);
      if (e > 0) {
        flush();
        out.push({ t: 'code', v: s.slice(i + 1, e - 1) });
        i = e;
        continue;
      }
    } else if (ch === '[') {
      const m = linkAt(s, i);
      if (m) {
        flush();
        out.push({ t: 'a', c: parseInline(m.label), href: safeHref(m.url) });
        i += m.len;
        continue;
      }
    } else if (s.startsWith('**', i) || s.startsWith('~~', i)) {
      const mark = s.slice(i, i + 2);
      const j = findClose(s, i + 2, mark);
      if (j > i + 2) {
        flush();
        out.push({ t: mark === '**' ? 'b' : 's', c: parseInline(s.slice(i + 2, j)) });
        i = j + 2;
        continue;
      }
    } else if ((ch === '*' || ch === '_') && s[i + 1] !== ch && s[i + 1] !== ' ' && s[i + 1] !== undefined && (ch === '*' || i === 0 || /\W/.test(s[i - 1]))) {
      const j = findClose(s, i + 1, ch);
      if (j > i + 1) {
        flush();
        out.push({ t: 'i', c: parseInline(s.slice(i + 1, j)) });
        i = j + 1;
        continue;
      }
    }
    buf += ch;
    i += 1;
  }
  flush();
  return out;
}

/** The text of spans with every marker gone (for a label or a test). */
export function spanText(spans: Span[]): string {
  return spans.map((x) => (x.t === 'text' || x.t === 'code' ? x.v : spanText(x.c))).join('');
}


function parseBody(body: string, n: number): Block {
  let rest = body;
  let depth = 0;
  while (rest.startsWith('- ')) {
    rest = rest.slice(2);
    depth += 1;
  }
  let m: RegExpExecArray | null;
  if (/^-{3,}$/.test(rest.trim())) return { k: 'rule' };
  if ((m = /^(#{1,6}) +(.*)$/.exec(rest))) return { k: 'heading', level: m[1].length >= 3 ? 3 : 2, spans: parseInline(m[2]) };
  if ((m = /^> ?(.*)$/.exec(rest))) return { k: 'quote', spans: parseInline(m[1]) };
  if ((m = /^\[([ xX])\] +(.*)$/.exec(rest))) return { k: 'check', depth, done: m[1] !== ' ', spans: parseInline(m[2]) };
  if ((m = /^(\d+)[.)] +(.*)$/.exec(rest))) return { k: 'number', depth, n, spans: parseInline(m[2]) };
  return { k: 'bullet', depth, spans: parseInline(rest) };
}

/** Every stored note as a block, numbered steps counting 1, 2, 3 within a run at the same depth. */
export function parseNotes(notes: string[]): Block[] {
  const out: Block[] = [];
  const count: number[] = [];
  for (const body of notes) {
    const b = parseBody(body, 1);
    if (b.k === 'number') {
      count.length = b.depth + 1;
      count[b.depth] = (count[b.depth] ?? 0) + 1;
      b.n = count[b.depth];
    } else if (b.k === 'bullet' || b.k === 'check') {
      count.length = Math.min(count.length, b.depth);
    } else {
      count.length = 0;
    }
    out.push(b);
  }
  return out;
}

/** Stored notes as the editor's markdown: one line each, two spaces per level, bullets and checkboxes with their `- `. */
export function notesToText(notes: string[]): string {
  return notes
    .map((body) => {
      let rest = body;
      let depth = 0;
      while (rest.startsWith('- ')) {
        rest = rest.slice(2);
        depth += 1;
      }
      const plain = !/^(#{1,6} |> |\d+[.)] )/.test(rest) && !/^-{3,}$/.test(rest.trim());
      return `${'  '.repeat(depth)}${plain ? '- ' : ''}${rest}`;
    })
    .join('\n');
}

/**
 * The editor's markdown as the lines the app saves: one per note, each led by the file's own `- `
 * (which the save strips once) so a nested or bulleted body is never mistaken for it. Blank lines go.
 */
export function textToLines(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\t/g, '  ');
    const spaces = /^ */.exec(line)![0].length;
    let rest = line.trim();
    if (rest === '-') continue;
    if (rest.startsWith('- ')) rest = rest.slice(2).trim();
    if (!rest) continue;
    out.push(`- ${'- '.repeat(Math.floor(spaces / 2))}${rest}`);
  }
  return out;
}

// Section: the button row's edits (pure: text and selection in, text and selection out)

export interface Edit {
  text: string;
  start: number;
  end: number;
}

export type ToolId =
  | 'bold' | 'italic' | 'strike' | 'h2' | 'h3' | 'quote' | 'bullet' | 'number' | 'check' | 'outdent' | 'indent' | 'link' | 'code' | 'rule' | 'clear';

export interface Tool {
  id: ToolId;
  label: string;
  /** The key that runs it, matched on the physical key (e.code) with Ctrl or Command held. */
  key?: { code: string; shift?: boolean; alt?: boolean };
  keyText?: string;
}

/** The fifteen buttons in the task app's order; the first six stay on the row at half width. */
export const TOOLS: readonly Tool[] = [
  { id: 'bold', label: 'Bold', key: { code: 'KeyB' }, keyText: 'Ctrl+B' },
  { id: 'italic', label: 'Italic', key: { code: 'KeyI' }, keyText: 'Ctrl+I' },
  { id: 'strike', label: 'Strikethrough', key: { code: 'KeyX', shift: true }, keyText: 'Ctrl+Shift+X' },
  { id: 'h2', label: 'Heading', key: { code: 'Digit2', alt: true }, keyText: 'Ctrl+Alt+2' },
  { id: 'h3', label: 'Subheading', key: { code: 'Digit3', alt: true }, keyText: 'Ctrl+Alt+3' },
  { id: 'quote', label: 'Quote', key: { code: 'Quote', shift: true }, keyText: "Ctrl+Shift+'" },
  { id: 'bullet', label: 'Bullet list', key: { code: 'Digit8', shift: true }, keyText: 'Ctrl+Shift+8' },
  { id: 'number', label: 'Numbered steps', key: { code: 'Digit7', shift: true }, keyText: 'Ctrl+Shift+7' },
  { id: 'check', label: 'Checkbox', key: { code: 'Digit9', shift: true }, keyText: 'Ctrl+Shift+9' },
  { id: 'outdent', label: 'Outdent', key: { code: 'BracketLeft' }, keyText: 'Ctrl+[' },
  { id: 'indent', label: 'Indent', key: { code: 'BracketRight' }, keyText: 'Ctrl+]' },
  { id: 'link', label: 'Link', key: { code: 'KeyK' }, keyText: 'Ctrl+K' },
  { id: 'code', label: 'Code', key: { code: 'KeyE' }, keyText: 'Ctrl+E' },
  { id: 'rule', label: 'Divider' },
  { id: 'clear', label: 'Clear formatting', key: { code: 'Backslash' }, keyText: 'Ctrl+\\' },
];

/** The tool a keydown means, or null. */
export function toolForKey(e: { code: string; shiftKey: boolean; altKey: boolean }): Tool | null {
  return TOOLS.find((t) => t.key && t.key.code === e.code && !!t.key.shift === e.shiftKey && !!t.key.alt === e.altKey) ?? null;
}

const MARK: Partial<Record<ToolId, string>> = { bold: '**', italic: '*', strike: '~~', code: '`' };

function wrap(e: Edit, mark: string): Edit {
  const { text, start, end } = e;
  const sel = text.slice(start, end);
  const m = mark.length;
  // Marks just outside the selection: take them off.
  if (start >= m && text.slice(start - m, start) === mark && text.slice(end, end + m) === mark && (mark !== '*' || (text[start - 2] !== '*' && text[end + 1] !== '*'))) {
    return { text: text.slice(0, start - m) + sel + text.slice(end + m), start: start - m, end: end - m };
  }
  // Marks inside the selection: take them off.
  if (sel.length >= 2 * m && sel.startsWith(mark) && sel.endsWith(mark) && (mark !== '*' || (!sel.startsWith('**') && !sel.endsWith('**')))) {
    const inner = sel.slice(m, sel.length - m);
    return { text: text.slice(0, start) + inner + text.slice(end), start, end: start + inner.length };
  }
  return { text: text.slice(0, start) + mark + sel + mark + text.slice(end), start: start + m, end: end + m };
}

function link(e: Edit): Edit {
  const { text, start, end } = e;
  const sel = text.slice(start, end) || 'link';
  const url = 'https://';
  const next = `${text.slice(0, start)}[${sel}](${url})${text.slice(end)}`;
  const at = start + sel.length + 3;
  return { text: next, start: at, end: at + url.length };
}

type Kind = 'h2' | 'h3' | 'quote' | 'check' | 'bullet' | 'number' | 'plain';
interface Line {
  indent: string;
  kind: Kind;
  content: string;
  /** A check's state and a numbered step's number, kept when the line is only moved. */
  done?: boolean;
  n?: number;
}

/** A line split into its indent, its block marker and its content. */
export function splitLine(line: string): Line {
  const m = /^( *)(.*)$/.exec(line)!;
  const indent = m[1];
  const r = m[2];
  let x: RegExpExecArray | null;
  if ((x = /^### ?(.*)$/.exec(r))) return { indent, kind: 'h3', content: x[1] };
  if ((x = /^#{1,2} ?(.*)$/.exec(r))) return { indent, kind: 'h2', content: x[1] };
  if ((x = /^#{4,6} ?(.*)$/.exec(r))) return { indent, kind: 'h3', content: x[1] };
  if ((x = /^> ?(.*)$/.exec(r))) return { indent, kind: 'quote', content: x[1] };
  if ((x = /^- \[([ xX])\] ?(.*)$/.exec(r))) return { indent, kind: 'check', content: x[2], done: x[1] !== ' ' };
  if ((x = /^- (.*)$/.exec(r))) return { indent, kind: 'bullet', content: x[1] };
  if ((x = /^(\d+)[.)] (.*)$/.exec(r))) return { indent, kind: 'number', content: x[2], n: Number(x[1]) };
  return { indent, kind: 'plain', content: r };
}

function build(l: Line, n: number): string {
  const p = { h2: '## ', h3: '### ', quote: '> ', check: l.done ? '- [x] ' : '- [ ] ', bullet: '- ', number: `${n}. `, plain: '' }[l.kind];
  return l.indent + p + l.content;
}

/** Runs one line-edit over every line the selection touches, keeping the selection on the same words as far as lengths allow. */
function overLines(e: Edit, fn: (lines: Line[]) => Line[]): Edit {
  const { text } = e;
  const from = text.lastIndexOf('\n', e.start - 1) + 1;
  let to = text.indexOf('\n', e.end);
  if (to < 0) to = text.length;
  const old = text.slice(from, to).split('\n');
  const made = fn(old.map(splitLine)).map((l, i) => (l === null ? old[i] : build(l, l.n ?? 1)));
  return { text: text.slice(0, from) + made.join('\n') + text.slice(to), start: from, end: from + made.join('\n').length };
}

function setKind(e: Edit, kind: Kind): Edit {
  const { text } = e;
  const from = text.lastIndexOf('\n', e.start - 1) + 1;
  let to = text.indexOf('\n', e.end);
  if (to < 0) to = text.length;
  const old = text.slice(from, to).split('\n').map(splitLine);
  // Numbering continues from the numbered line just above the selection, at the same indent.
  const above = from > 0 ? splitLine(text.slice(text.lastIndexOf('\n', from - 2) + 1, from - 1)) : null;
  const first = old.find((l) => l.content.trim() !== '' || old.length === 1);
  let n = above && above.kind === 'number' && first && above.indent === first.indent ? (above.n ?? 0) : 0;
  const live = old.filter((l) => l.content.trim() !== '' || old.length === 1);
  const off = live.length > 0 && live.every((l) => l.kind === kind);
  const made = old.map((l) => {
    if (l.content.trim() === '' && old.length > 1) return build(l, 0);
    const target: Kind = off ? 'plain' : kind;
    n += 1;
    return build({ ...l, kind: target }, n);
  });
  const joined = made.join('\n');
  return { text: text.slice(0, from) + joined + text.slice(to), start: from, end: from + joined.length };
}

function shift(e: Edit, by: 1 | -1): Edit {
  return overLines(e, (lines) =>
    lines.map((l) => ({ ...l, indent: by > 0 ? l.indent + '  ' : l.indent.slice(Math.min(2, l.indent.length)) })),
  );
}

/** Strips every inline mark and block marker from the selected lines. */
function clear(e: Edit): Edit {
  // The parser knows every mark it accepts (**, ~~, *, _, code, links), so what it keeps as text is what stays.
  return overLines(e, (lines) => lines.map((l) => ({ indent: '', kind: 'plain' as const, content: spanText(parseInline(l.content)) })));
}

function rule(e: Edit): Edit {
  const { text } = e;
  let at = text.indexOf('\n', e.end);
  if (at < 0) at = text.length;
  const next = `${text.slice(0, at)}\n---${text.slice(at)}`;
  return { text: next, start: at + 4, end: at + 4 };
}

/** What a button does to the text and the selection. */
export function applyTool(id: ToolId, e: Edit): Edit {
  const mark = MARK[id];
  if (mark) return wrap(e, mark);
  switch (id) {
    case 'link':
      return link(e);
    case 'h2':
    case 'h3':
    case 'quote':
    case 'bullet':
    case 'number':
      return setKind(e, id);
    case 'check':
      return setKind(e, 'check');
    case 'indent':
      return shift(e, 1);
    case 'outdent':
      return shift(e, -1);
    case 'rule':
      return rule(e);
    case 'clear':
      return clear(e);
    default:
      return e;
  }
}
