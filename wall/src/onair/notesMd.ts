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

const SAFE = new Set(['http:', 'https:', 'mailto:']);

/** The link as it may be opened (http, https or mailto), else null. */
export function safeHref(raw: string): string | null {
  const u = raw.trim();
  if (!u || /[\s\u0000-\u001f]/.test(u)) return null;
  try {
    return SAFE.has(new URL(u).protocol) ? u : null;
  } catch {
    return null;
  }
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
      const j = s.indexOf('`', i + 1);
      if (j > i + 1) {
        flush();
        out.push({ t: 'code', v: s.slice(i + 1, j) });
        i = j + 1;
        continue;
      }
    } else if (ch === '[') {
      const m = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(s.slice(i));
      if (m) {
        flush();
        out.push({ t: 'a', c: parseInline(m[1]), href: safeHref(m[2]) });
        i += m[0].length;
        continue;
      }
    } else if (s.startsWith('**', i) || s.startsWith('~~', i)) {
      const mark = s.slice(i, i + 2);
      let j = s.indexOf(mark, i + 2);
      // A run of marks closes at its last pair: **a *b*** is bold around an italic.
      while (j > 0 && s[j + 2] === mark[0]) j += 1;
      if (j > i + 2) {
        flush();
        out.push({ t: mark === '**' ? 'b' : 's', c: parseInline(s.slice(i + 2, j)) });
        i = j + 2;
        continue;
      }
    } else if ((ch === '*' || ch === '_') && s[i + 1] !== ch && s[i + 1] !== ' ' && s[i + 1] !== undefined && (ch === '*' || i === 0 || /\W/.test(s[i - 1]))) {
      let j = s.indexOf(ch, i + 1);
      while (j > 0 && (s[j - 1] === ' ' || s[j + 1] === ch)) j = s.indexOf(ch, j + 1);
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
  if ((x = /^- \[[ xX]\] ?(.*)$/.exec(r))) return { indent, kind: 'check', content: x[1] };
  if ((x = /^- (.*)$/.exec(r))) return { indent, kind: 'bullet', content: x[1] };
  if ((x = /^\d+[.)] (.*)$/.exec(r))) return { indent, kind: 'number', content: x[1] };
  return { indent, kind: 'plain', content: r };
}

function build(l: Line, n: number): string {
  const p = { h2: '## ', h3: '### ', quote: '> ', check: '- [ ] ', bullet: '- ', number: `${n}. `, plain: '' }[l.kind];
  return l.indent + p + l.content;
}

/** Runs one line-edit over every line the selection touches, keeping the selection on the same words as far as lengths allow. */
function overLines(e: Edit, fn: (lines: Line[]) => Line[]): Edit {
  const { text } = e;
  const from = text.lastIndexOf('\n', e.start - 1) + 1;
  let to = text.indexOf('\n', e.end);
  if (to < 0) to = text.length;
  const old = text.slice(from, to).split('\n');
  const made = fn(old.map(splitLine)).map((l, i) => (l === null ? old[i] : build(l, 0)));
  return { text: text.slice(0, from) + made.join('\n') + text.slice(to), start: from, end: from + made.join('\n').length };
}

function setKind(e: Edit, kind: Kind): Edit {
  const { text } = e;
  const from = text.lastIndexOf('\n', e.start - 1) + 1;
  let to = text.indexOf('\n', e.end);
  if (to < 0) to = text.length;
  const old = text.slice(from, to).split('\n').map(splitLine);
  const live = old.filter((l) => l.content.trim() !== '' || old.length === 1);
  const off = live.length > 0 && live.every((l) => l.kind === kind);
  let n = 0;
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
  const strip = (s: string) =>
    s
      .replace(/\[([^\]]+)\]\([^)\s]*\)/g, '$1')
      .replace(/(\*\*|~~)(.+?)\1/g, '$2')
      .replace(/(^|[^*])\*([^*\s][^*]*)\*(?!\*)/g, '$1$2')
      .replace(/`([^`]+)`/g, '$1');
  return overLines(e, (lines) => lines.map((l) => ({ indent: '', kind: 'plain' as const, content: strip(l.content) })));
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
