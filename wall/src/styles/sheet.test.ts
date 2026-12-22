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
  { kind: 'text', file: 'styles/work.css', selector: /./, value: /cqh/, why: 'the big clock follows the height of its box' },
  { kind: 'colour', file: 'buddy/watt.css', selector: /\.watt|\.wm-/, why: 'the sheep and his own things keep their own paint' },
  { kind: 'colour', file: 'styles/unwind.css', selector: /holo/, why: 'the hologram look of the Watch tab is scene art' },
];

/** Corners of 1 to 3 px round the ends of drawn bars and ticks; they are not card or button corners. */
const DRAWN = /^[123]px$/;
const SIZE = /(?<![\w.#-])(\d*\.?\d+)(px|r?em|pt|cq\w+|vh|vw|%)(?![\w-])/g;

const plain = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));

/** A colour as `r,g,b,a`, whichever way it is written, or null when it is not a plain colour. */
export function rgba(text: string): string | null {
  const t = text.toLowerCase().replace(/\s+/g, '');
  const f = /^rgba?\((\d+)[, ](\d+)[, ](\d+)(?:[,/]([\d.]+)(%?))?\)$/.exec(t);
  if (f) return [f[1], f[2], f[3], f[4] === undefined ? 1 : Number(f[4]) / (f[5] ? 100 : 1)].join(',');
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
        const own = value.replace(/calc\(var\(--r-\d+\) [-+] 1px\)/g, '');
        for (const s of own.matchAll(SIZE)) if (!DRAWN.test(s[0]) && s[0] !== '50%') add('corner', s[0]);
      }
      if (prop === 'font-size' || prop === 'font' || prop === '--oa-note') {
        // In the shorthand the size comes first; what follows the slash is the line height.
        for (const s of value.replace(/\/\s*(?:[\d.]+\w*%?|var\([^)]*\))/g, '').matchAll(SIZE)) if (s[0] !== '0.9em') add('text', s[0]);
      }
      if (/^(-webkit-)?mask/.test(prop)) continue;
      for (const c of value.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)/g)) {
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
    ['a rule inside a media query', '@media (min-width: 1px) { .y { color: red; } .x { border-radius: 9px } }', '9px'],
  ])('catches %s', (_what, css, value) => {
    expect(hits('made-up.css', css).map((h) => h.value)).toEqual([value]);
  });

  it.each([
    ['steps, the pill, a circle and a square', '.x { border-radius: var(--r-8) var(--r-pill) 0 50%; font: 600 var(--fs-16)/20px var(--body); }'],
    ['a border of 1 px between two corners', '.x { border-radius: calc(var(--r-12) - 1px); }'],
    ['the round end of a drawn bar', '.x { border-radius: 2px 2px 0 0; }'],
    ['a comment', '/* .x { border-radius: 9px; color: #35e6ea; font-size: 21px } */ .y { color: var(--cyan); }'],
    ['a colour that is in no list, solid white, and the clear end of a fade', '.x { background: linear-gradient(#123456, #fff, rgba(255, 255, 255, 0)); }'],
    ['a mask', '.x { -webkit-mask-image: linear-gradient(rgba(255,255,255,0.5), #000); }'],
  ])('lets %s through', (_what, css) => {
    expect(hits('made-up.css', css)).toEqual([]);
  });
});
