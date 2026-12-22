// @ts-ignore node's own file calls; this file runs in vitest only.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** Every stylesheet of the wall. `tokens.css` is the sheet itself, so it is read for its values and not checked. */
const FILES: string[] = (readdirSync('src', { recursive: true }) as string[]).map((f) => f.replace(/\\/g, '/')).filter((f) => f.endsWith('.css') && f !== 'styles/tokens.css').sort();
const TOKENS = readFileSync('src/styles/tokens.css', 'utf8') as string;

type Kind = 'corner' | 'text' | 'colour';
type Hit = { kind: Kind; file: string; selector: string; value: string };
type Exception = { kind: Kind; file: string; selector: RegExp; value?: RegExp; why: string };

/** The only plain numbers a stylesheet may hold. Each entry must still match something, so a dead one fails too. */
const EXCEPTIONS: Exception[] = [
  { kind: 'corner', file: 'ui/scrollbar.css', selector: /scrollbar/, why: 'the thumb is drawn inside a wide clear border, so its corner is 3 px of bar plus that border' },
  { kind: 'text', file: 'styles/home.css', selector: /\.sound-tag$/, value: /^10px$/, why: 'a two letter mark on a small chip; at 12 it covers the picture' },
  { kind: 'text', file: 'styles/ribbon.css', selector: /\.adbar$/, value: /^10\.5px$/, why: 'the all day bar is 12 px tall and cannot hold a taller letter' },
  { kind: 'text', file: 'styles/work.css', selector: /^\.centre-fill \.focus \.ring-num$/, value: /cqh/, why: 'the number in the big Focus ring follows the height of its box' },
  { kind: 'text', file: 'styles/onair.css', selector: /^\.oa-md-code$/, value: /^0\.9em$/, why: 'code inside a note follows the size of the words round it' },
  { kind: 'text', file: 'styles/work.css', selector: /^\.mc-none$/, value: /^0\.9em$/, why: 'the dash for no reading follows the size of the number it stands in for' },
  { kind: 'colour', file: 'buddy/watt.css', selector: /\.watt|\.wm-/, why: 'the sheep and his own things keep their own paint' },
  { kind: 'colour', file: 'styles/unwind.css', selector: /holo/, why: 'the hologram look of the Watch tab is scene art' },
];

/** Corners of 1 to 3 px round drawn things that are too thin for a step. Every selector is named, so a new card or button with such a corner fails. */
const DRAWN: { why: string; at: Record<string, string[]> }[] = [
  {
    why: 'a thin bar, track or fill with its ends rounded',
    at: {
      'styles/ribbon.css': ['.rib .agent-row .ac i', '.rib .agent-row .ac i.wait::after', '.rib .agent-row .x-rail', '.dd-bar', '.dd-bar i', '.at-band .at-track i'],
      'styles/studio.css': ['.st-track, .st-bar', '.st-tr', '.st-fi', '.st-hatch'],
      'styles/tasks.css': ['.tb-bar', '.cl-bar'],
      'styles/unwind-work.css': ['.rib-line', '.rib-line .rl-ev'],
      'styles/unwind.css': ['.w-bar::before', '.w-bar b', '.ln-track input::-webkit-slider-runnable-track', '.sp-seek', '.sp-seek i', '.sp-st-line', '.sp-st-line::after'],
      'styles/work.css': ['.focus-undo-line', '.tick-bar'],
    },
  },
  {
    why: 'a line, tick or handle 1 to 5 px wide',
    at: {
      'styles/agents.css': ['.rib .sg-line'],
      'styles/home.css': ['.nudge-tick'],
      'styles/onair2.css': ['.oa2-split-h > i'],
      'styles/ownlists.css': ['.own-line-drop'],
      'styles/ribbon.css': ['.at-prtick'],
      'styles/unwind.css': ['.ln-usual', '.sp-bars i'],
    },
  },
  {
    why: 'a small mark: a pip, bullet, legend square or stage block',
    at: {
      'styles/agents.css': ['.slot-meter .pips i', '.rib .sg'],
      'styles/meet-tasks.css': ['.mtk-quad-dots i'],
      'styles/meet.css': ['.meet-sec-bul > span::before', '.mb-bul-i::before'],
      'styles/ribbon.css': ['.rib .due i', '.rib .fo', '.at-cal-day i', '.at-legend i', '.at-sg', '.at-busy .sw'],
    },
  },
];
for (const g of DRAWN) for (const [file, names] of Object.entries(g.at)) for (const n of names) EXCEPTIONS.push({ kind: 'corner', file, selector: new RegExp(`^${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), value: /^[123]px$/, why: g.why });

const SIZE = /(?<![\w.#-])(\d*\.?\d+)(px|r?em|pt|cq\w+|vh|vw|%)(?![\w-])/gi;
const COLOUR = /#[0-9a-f]{3,8}\b|rgba?\([^()]*\)/gi;

const plain = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));

/** A colour as `r,g,b,a`, whichever way it is written, or null when it is not a plain colour. */
export function rgba(text: string): string | null {
  const t = text.trim().toLowerCase();
  const f = /^rgba?\(([^()]*)\)$/.exec(t);
  if (f) {
    // Commas, spaces and a slash all part the numbers; a percent stands for its share of 255, or of 1 in the last place.
    const parts = f[1].split(/[\s,/]+/).filter(Boolean);
    const n = parts.map((p, i) => (p.endsWith('%') ? (parseFloat(p) / 100) * (i < 3 ? 255 : 1) : Number(p)));
    if (n.length < 3 || n.length > 4 || n.some(Number.isNaN)) return null;
    return [...n.slice(0, 3).map(Math.round), +(n[3] ?? 1).toFixed(3)].join(',');
  }
  const h = /^#([0-9a-f]{3,8})$/.exec(t)?.[1];
  if (!h || h.length === 5 || h.length === 7) return null;
  const x = h.length < 6 ? [...h].map((c) => c + c).join('') : h;
  const n = [0, 2, 4, 6].map((i) => parseInt(x.slice(i, i + 2) || 'ff', 16));
  return [n[0], n[1], n[2], +(n[3] / 255).toFixed(3)].join(',');
}

/** Each colour token and what it stands for. The three families are guarded at every strength, not only at their steps. */
const NAMED = new Map<string, string>();
for (const m of plain(TOKENS).matchAll(/(--[\w-]+):\s*(#[0-9a-fA-F]{3,8}|rgba?\([^()]*\))\s*;/g)) {
  const c = rgba(m[2]);
  if (c && !NAMED.has(c)) NAMED.set(c, m[1]);
}
const FAMILIES = ['255,255,255,', '53,230,234,', '10,7,28,'];

function hits(file: string, css: string): Hit[] {
  const out: Hit[] = [];
  for (const rule of plain(css).matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const selector = rule[1].trim().replace(/\s+/g, ' ');
    for (const line of rule[2].split(';')) {
      const at = line.indexOf(':');
      if (at < 0) continue;
      const prop = line.slice(0, at).trim().toLowerCase();
      const value = line.slice(at + 1).replace('!important', '').trim();
      const add = (kind: Kind, v: string): void => void out.push({ kind, file, selector, value: v });
      if (/^border(-\w+)*-radius$/.test(prop)) {
        // One px is the border between an outer corner and its inner one.
        const own = value.replace(/calc\(\s*var\(--r-\d+\)\s+[-+]\s+1px\s*\)/gi, '');
        for (const s of own.matchAll(SIZE)) if (s[0] !== '50%') add('corner', s[0]);
      }
      if (prop === 'font-size' || prop === 'font' || prop === '--oa-note') {
        // In the shorthand the size comes first; what follows the slash is the line height.
        for (const s of value.replace(/\/\s*(?:[\d.]+\w*%?|var\([^)]*\))/g, '').matchAll(SIZE)) add('text', s[0]);
      }
      if (/^(-webkit-)?mask/.test(prop)) continue;
      for (const c of value.matchAll(COLOUR)) {
        const v = rgba(c[0]);
        // Solid white and the clear end of a fade are not shades.
        if (!v || v.endsWith(',0') || v === '255,255,255,1') continue;
        if (NAMED.has(v) || FAMILIES.some((f) => v.startsWith(f))) add('colour', c[0]);
      }
    }
  }
  return out;
}

const allowed = (h: Hit): Exception | undefined => EXCEPTIONS.find((e) => e.kind === h.kind && e.file === h.file && e.selector.test(h.selector) && (!e.value || e.value.test(h.value)));
const say = (h: Hit): string => `${h.file}: ${h.selector} writes ${h.value} (${h.kind}); take a step from tokens.css`;

describe('the shared sheet of corners, text sizes and colours', () => {
  const all = FILES.flatMap((f) => hits(f, readFileSync(`src/${f}`, 'utf8') as string));

  it('no stylesheet writes a corner, a text size or a shared colour as a plain number', () => {
    expect(FILES.length).toBeGreaterThan(20);
    expect(all.filter((h) => !allowed(h)).map(say)).toEqual([]);
  });

  it('every exception is still in use and says why', () => {
    for (const e of EXCEPTIONS) {
      expect(all.some((h) => allowed(h) === e), `${e.file} ${e.selector} ${e.kind}`).toBe(true);
      expect(e.why.length).toBeGreaterThan(20);
    }
  });

  it('the sheet stays short: eight corners and twelve text sizes, none under 1 px apart', () => {
    const px = (kind: string): number[] => [...TOKENS.matchAll(new RegExp(`^\\s*--${kind}-(\\d+): (\\d+)px;`, 'gm'))].map((m) => { expect(m[1]).toBe(m[2]); return Number(m[2]); });
    expect(px('r')).toEqual([6, 8, 10, 12, 14, 18, 22, 26]);
    expect(px('fs')).toEqual([12, 14, 16, 17, 18, 19, 20, 22, 24, 27, 30, 33]);
  });

  it.each([
    ['a corner', '.x { border-radius: 9px; }', '9px'],
    ['one corner of four', '.x { border-radius: var(--r-8) var(--r-8) 0 13px; }', '13px'],
    ['a corner named by side', '.x { border-top-left-radius: 5px; }', '5px'],
    ['a corner that is more than a border off its step', '.x { border-radius: calc(var(--r-10) - 3.5px); }', '3.5px'],
    ['a text size', '.x { font-size: 21px; }', '21px'],
    ['a text size in the shorthand', '.x { font: italic 600 15.5px/1.2 var(--body); }', '15.5px'],
    ['a text size in rem', '.x { font-size: 1.2rem !important; }', '1.2rem'],
    ['a shared colour', '.x { color: #35E6EA; }', '#35E6EA'],
    ['a shared colour written the other way', '.x { color: rgb(241, 236, 255); }', 'rgb(241, 236, 255)'],
    ['a white off the steps', '.x { background: linear-gradient(red, rgba(255,255,255,.11)); }', 'rgba(255,255,255,.11)'],
    ['a cyan off the steps', '.x { box-shadow: 0 0 4px rgba(53, 230, 234, 0.31); }', 'rgba(53, 230, 234, 0.31)'],
    ['a cyan with spaces, a slash and a percent', '.x { color: rgb(53 230 234 / 31%); }', 'rgb(53 230 234 / 31%)'],
    ['a shared colour in capitals', '.x { color: RGB(241, 236, 255); }', 'RGB(241, 236, 255)'],
    ['a white in percent channels', '.x { color: rgb(100% 100% 100% / 0.4); }', 'rgb(100% 100% 100% / 0.4)'],
    ['a text size in capitals', '.x { font-size: 21PX; }', '21PX'],
    ['a corner in capitals', '.x { BORDER-RADIUS: 9PX; }', '9PX'],
    ['a small corner on something new', '.new-card { border-radius: 3px; }', '3px'],
    ['a text size that follows its parent', '.x { font-size: 0.9em; }', '0.9em'],
    ['a rule inside a media query', '@media (min-width: 1px) { .y { color: red; } .x { border-radius: 9px } }', '9px'],
  ])('catches %s', (_what, css, value) => {
    expect(hits('made-up.css', css).map((h) => h.value)).toEqual([value]);
  });

  it('a small corner passes on the named bar only', () => {
    const css = (sel: string): Hit[] => hits('styles/tasks.css', `${sel} { border-radius: 2px; }`).filter((h) => !allowed(h));
    expect(css('.tb-bar')).toEqual([]);
    expect(css('.tb-bar-card')).toHaveLength(1);
  });

  it.each([
    ['steps, the pill, a circle and a square', '.x { border-radius: var(--r-8) var(--r-pill) 0 50%; font: 600 var(--fs-16)/20px var(--body); }'],
    ['a border of 1 px between two corners', '.x { border-radius: calc(var(--r-12) - 1px); }'],
    ['a comment', '/* .x { border-radius: 9px; color: #35e6ea; font-size: 21px } */ .y { color: var(--cyan); }'],
    ['a colour that is in no list, solid white, and the clear end of a fade', '.x { background: linear-gradient(#123456, #fff, rgba(255, 255, 255, 0)); }'],
    ['a mask', '.x { -webkit-mask-image: linear-gradient(rgba(255,255,255,0.5), #000); }'],
  ])('lets %s through', (_what, css) => {
    expect(hits('made-up.css', css)).toEqual([]);
  });
});
