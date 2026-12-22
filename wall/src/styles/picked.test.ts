// @ts-ignore node's own file calls; the stylesheets are read as text.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => (readFileSync(p, 'utf8') as string).replace(/\/\*[\s\S]*?\*\//g, '');
type Rule = { sels: string[]; body: string };
const rules = (css: string): Rule[] =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: m[1].split(/,\s*\n/).map((s) => s.trim()), body: m[2] }));

const picked = rules(read('src/styles/picked.css'));
const main = readFileSync('src/main.tsx', 'utf8') as string;
const sheets = [...main.matchAll(/^import '\.\/((?:styles|ui)\/[\w-]+\.css)';/gm)].map((m) => `src/${m[1]}`);

/** Every switch and tab row the owner named; each must stay in the one shared rule. */
const NAMED = [
  ".tb-chip[aria-pressed='true']:not(.tb-addchip)",
  '.w-modecell.on',
  '.moods-pick.on',
  ".ask-tabs button[aria-pressed='true']",
  ".oa2-segb[aria-checked='true']",
  '.mu-places button.on',
  '.u-tab.on',
  ".rf-opt[aria-checked='true']",
];

describe('the picked look', () => {
  it('is one rule drawn from the tokens, with a ring of 1.5 px in all', () => {
    expect(picked).toHaveLength(2);
    const [all, bordered] = picked;
    for (const s of NAMED) expect(all.sels).toContain(s);
    expect(all.body).toContain('color: var(--pick-tx)');
    expect(all.body).toContain('background-color: var(--pick-fill)');
    expect(all.body).toContain('inset 0 0 0 1.5px var(--pick-line)');
    // An item's own 1 px border is the outer part of its ring, so half a pixel more makes the same 1.5.
    expect(bordered.body).toContain('border-color: var(--pick-line)');
    expect(bordered.body).toContain('inset 0 0 0 0.5px var(--pick-line)');
    for (const s of bordered.sels) expect(all.sels).toContain(s);
    const tokens = read('src/styles/tokens.css');
    expect(tokens).toContain('--pick-tx: var(--cyan);');
    expect(tokens).toContain('--pick-fill: rgba(53, 230, 234, 0.14);');
    expect(tokens).toContain('--pick-line: rgba(53, 230, 234, 0.6);');
  });

  it('loads after every other sheet, so it wins over the resting look', () => {
    expect(sheets.length).toBeGreaterThan(20);
    expect(sheets[sheets.length - 1]).toBe('src/styles/picked.css');
  });

  it('no other sheet gives a picked item a colour, fill or ring of its own', () => {
    const own: string[] = [];
    for (const p of sheets.slice(0, -1)) {
      for (const r of rules(read(p))) {
        for (const s of r.sels) {
          if (picked[0].sels.includes(s) && /(^|[;\s])(color|background(-color)?|border-color|box-shadow)\s*:/.test(r.body)) own.push(`${p}: ${s}`);
        }
      }
    }
    expect(own).toEqual([]);
  });

  it('a hover rule strong enough to beat the picked look leaves the picked item out', () => {
    // The shared rule is one class or attribute on the item; two states on a hover rule outrank it.
    for (const [file, sel] of [
      ['src/styles/home.css', '.sound-where .seg:hover:enabled:not(.on)'],
      ['src/styles/studio.css', '.st-preset:hover:not(.dis):not(.on)'],
      ['src/styles/studio.css', '.st-lk:hover:not(:disabled):not(.on)'],
      ['src/styles/studio.css', '.st-pt:hover:not(.dis):not(.on)'],
      ['src/styles/studio.css', '.st-look:hover:not(.dis):not(.on)'],
    ]) {
      const all = rules(read(file)).flatMap((r) => r.sels);
      expect(all, sel).toContain(sel);
      expect(all, sel).not.toContain(sel.replace(':not(.on)', ''));
    }
  });

  it('no box round a switch cuts the corners of its picked button', () => {
    const box = (file: string, sel: string) => rules(read(file)).find((r) => r.sels.includes(sel))?.body ?? '';
    for (const [file, sel] of [
      ['src/styles/onair2.css', '.oa2-seg'],
      ['src/styles/onair2.css', '.oa-tb-sw'],
      ['src/styles/shelf.css', '.rf-switch'],
      ['src/styles/ownlists.css', '.w-modes'],
      ['src/styles/ownlists.css', '.ws-seg'],
    ]) {
      expect(box(file, sel), sel).not.toBe('');
      expect(box(file, sel), sel).not.toMatch(/overflow\s*:\s*hidden/);
    }
  });
});

describe('the Work headline', () => {
  it('no other sheet lays out the class of its title, so a long one ends in an ellipsis', () => {
    const where = sheets.filter((p) => rules(read(p)).some((r) => r.sels.some((s) => /\.lanes-ask-title(?![\w-])/.test(s))));
    expect(where).toEqual(['src/styles/agents.css']);
    const body = rules(read('src/styles/agents.css')).find((r) => r.sels.includes('.lanes-ask-title'))?.body ?? '';
    expect(body).not.toMatch(/display\s*:/);
    expect(body).toMatch(/max-width\s*:/);
    expect(readFileSync('src/agents/Lanes.tsx', 'utf8')).toContain('className="lanes-ask-title ellipsis"');
  });
});
