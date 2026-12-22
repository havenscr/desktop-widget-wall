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
  ".tb-chip[aria-pressed='true']:not([data-lane])",
  '.w-modecell.on',
  '.moods-pick.on',
  ".ask-tabs button[aria-pressed='true']",
  ".oa2-segb[aria-checked='true']",
  '.mu-places button.on',
  '.u-tab.on',
  ".rf-opt[aria-checked='true']",
];

/** Everything else that carries a picked or on state with colours of its own, by its class, and why it is not in the shared rule. */
const NOT_PICKED: Record<string, string[]> = {
  'one of many, but the colour is what the choice says': ['tb-addchip', 'mtk-quad', 'tagged', 'st-sw', 'ln-sw', 'w-lookicon', 'w-lookbg'],
  'a menu row that marks its pick with a tick or cyan text': ['tb-mi', 'st-ef', 'mu-sortmenu', 'w-pin-tile'],
  'page dots, and the rail with its own keys': ['deck-dot', 'rb'],
  'an office mood on a PC that may not change it: a ring only, as voted': ['u-mood'],
  "Watt's menu, in the sheep's own pixel look": ['wm-it', 'wm-sb'],
  'on or off by itself, not one of many': [
    'ml-switch', 'mtk-tick', 'mtk-brief-btn', 'wsc-follow', 'screens-off', 'st-tg', 'pm-btn', 'sp-heart', 'u-sync-switch', 'u-pin', 'u-sleep',
    'ln-switch', 'dg-ck', 'dg-mixtile', 'od-sw', 'yt-save', 'deck-auto', 'w-tick', 'tb-check', 'task-check', 'tb-subrow', 'sound-btn', 'meet-key', 'w-addpl',
  ],
  'a button whose panel, menu or filter is open or in use': ['w-gear', 'sp-dev', 'mu-sort', 'cap-tool', 'tb-find', 'tb-clp', 'at-date', 'w-tagrow'],
  'the row or tile that plays now or was started last': [
    'w-row', 'own-v', 'ws-item', 'wcp-item', 'wsp-item', 'sp-row', 'sp-track', 'sp-li', 'sp-qrow', 'yt-row', 'sound-chip', 'sound-tag',
  ],
  'a row or tile marked for the next key or action': ['cap-row', 'key-tile', 'bs-tile'],
  'a reading, not a control': ['pips', 'mood-dots', 'house-room', 'mc-cell', 'mc-temp', 'own-grip'],
};

const STATE_CLASS = 'on|sel|picked|lit|here|hot|in|active|selected|current';
const STATE = new RegExp(`\\.(${STATE_CLASS})(?![\\w-])|\\[aria-(checked|pressed|selected|current)(='(true|page)')?\\]|\\[data-on(='(true|1)')?\\]`);
const COLOURED = /(^|[;\s])(color|background(-color|-image)?|border(-(top|right|bottom|left|block|inline)(-(start|end))?)?(-color)?|box-shadow|outline(-color)?)\s*:/;
const classes = (s: string) => [...s.matchAll(/\.([\w-]+)/g)].map((m) => m[1]).filter((c) => !new RegExp(`^(${STATE_CLASS})$`).test(c));

/** The class a state belongs to: the item's own, or for a bare button.on the nearest one round it. */
const itemClasses = (parts: string[], i: number): string[] => {
  for (let j = i; j >= 0; j--) if (classes(parts[j]).length) return classes(parts[j]);
  return [];
};

/** The rules of a sheet that colour a picked or on state and are neither shared nor named; `used` collects the names met. */
function strays(css: string, used = new Set<string>()): string[] {
  const named = new Set(Object.values(NOT_PICKED).flat());
  const shared = new Set(picked[0].sels.flatMap((s) => { const parts = s.replace(/:(not|where)\(.*\)/g, '').split(/\s+/); return itemClasses(parts, parts.length - 1); }));
  const out: string[] = [];
  for (const r of rules(css)) {
    if (!COLOURED.test(r.body)) continue;
    for (const raw of r.sels.flatMap((x) => x.split(/,(?![^(]*\))/)).map((x) => x.trim())) {
      const parts = raw.replace(/:not\([^)]*\)/g, '').split(/\s*[>+~]\s*|\s+|(?=::)/);
      parts.forEach((part, i) => {
        if (!STATE.test(part)) return;
        const mine = itemClasses(parts, i);
        const why = mine.filter((c) => named.has(c));
        why.forEach((c) => used.add(c));
        // A part inside a shared item (its count, its dot) may take a colour; the item itself may not.
        const inside = i < parts.length - 1 && mine.some((c) => shared.has(c));
        if (why.length === 0 && !inside) out.push(raw);
      });
    }
  }
  return out;
}

describe('the picked look', () => {
  it('is one rule drawn from the tokens, with a ring of 1.5 px in all', () => {
    expect(picked).toHaveLength(4);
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

  it('every other picked or on state with its own colours is named, with its reason', () => {
    const used = new Set<string>();
    const stray = [...sheets.slice(0, -1), 'src/buddy/watt.css'].flatMap((p) => strays(read(p), used).map((s) => `${p}: ${s}`));
    expect(stray).toEqual([]);
    // A name whose rule is gone must leave the list, or it would hide the next one.
    expect(Object.values(NOT_PICKED).flat().filter((c) => !used.has(c))).toEqual([]);
  });

  it('that check catches a new switch, however its picked look is written', () => {
    for (const css of [
      '.made-up.on { background: red; }',
      '.made-up button.on { color: red; }',
      '.made-up-tab.on { border-bottom: 2px solid red; }',
      ".made-up-tab[aria-selected='true'] { border-bottom-color: red; }",
      '.made-up-tab.on { border-left: 3px solid red; }',
      '.made-up-tab.on { border-inline-start-color: red; }',
      '.x.hot { color: red; }',
      '.made-up[data-on] { background: red; }',
      ".made-up[data-on='true'] { box-shadow: none; }",
      // A named or shared item round it excuses nothing: the made up one is an item with a class of its own.
      '.tb-mi .made-up.on { color: red; }',
      '.u-tab .made-up.on { color: red; }',
    ]) expect(strays(css), css).toHaveLength(1);
    for (const css of ['.made-up { border-bottom: 2px solid red; }', '.made-up.on { border-radius: 4px; }', '.own-grip.hot { color: red; }', '.u-tab.on .count { color: red; }']) {
      expect(strays(css), css).toEqual([]);
    }
  });

  it('a picked item that is locked takes the quiet look, never the usable one', () => {
    const locked = picked[picked.length - 1];
    expect(locked.sels).toEqual(['.hs-pop-row.on.dis', '.st-look.on.dis', '.st-preset.on.dis', '.st-pt.on.dis', '.u-pal.picked.dis']);
    expect(locked.body).toContain('color: var(--dim)');
    expect(locked.body).toContain('box-shadow: none');
    // Every item of the shared rule that has a locked look of its own is in that list.
    const dis = sheets.slice(0, -1).flatMap((p) => rules(read(p)).flatMap((r) => r.sels)).filter((s) => /^\.[\w-]+\.dis$/.test(s)).map((s) => s.slice(0, -4));
    const both = picked[0].sels.filter((s) => dis.includes(s.replace(/\.(on|picked)$/, '')));
    expect(both.map((s) => `${s}.dis`).sort()).toEqual([...locked.sels].sort());
  });

  it('buttons of the narrow switches never lie over their neighbour', () => {
    for (const [file, sel] of [['src/styles/onair2.css', '.oa2-segb'], ['src/styles/shelf.css', '.rf-opt']]) {
      const all = rules(read(file)).filter((r) => r.sels.some((s) => s.startsWith(sel)));
      expect(all.length).toBeGreaterThan(2);
      for (const r of all) expect(r.body).not.toMatch(/margin[^;]*-\d/);
    }
  });

  it('a hover rule strong enough to beat the picked look leaves the picked item out', () => {
    // The shared rule is one class or attribute on the item; two states on a hover rule outrank it.
    for (const [file, sel] of [
      ['src/styles/home.css', '.sound-where .seg:hover:enabled:not(.on)'],
      ['src/styles/studio.css', '.st-preset:hover:not(.dis):not(.on)'],
      ['src/styles/studio.css', '.st-lk:hover:not(:disabled):not(.on)'],
      ['src/styles/studio.css', '.st-pt:hover:not(.dis):not(.on)'],
      ['src/styles/studio.css', '.st-look:hover:not(.dis):not(.on)'],
      ['src/styles/meet.css', '.meet-trow[data-pick]:hover:not([data-on])'],
    ]) {
      const all = rules(read(file)).flatMap((r) => r.sels);
      expect(all, sel).toContain(sel);
      expect(all, sel).not.toContain(sel.replace(/:not\((\.on|\[data-on\])\)$/, ''));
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

describe('small faults found in review', () => {
  const body = (file: string, sel: string) => rules(read(file)).filter((r) => r.sels.includes(sel)).map((r) => r.body).join(';');

  it('a stale Sound card stays solid and dims only what it holds', () => {
    expect(body('src/styles/home.css', '.sound.stale .sound-panel')).toBe('');
    expect(body('src/styles/home.css', '.sound.stale .sound-panel > *')).toBe('');
    expect(body('src/styles/home.css', '.sound.stale .sound-panel::after')).toContain('opacity: 1');
    // The veil must let a click through to a popup that is still allowed, such as the favorites.
    expect(body('src/styles/home.css', '.sound-panel::after')).toContain('pointer-events: none');
  });

  it('the Tools tab focus ring lies inside the tab, where the scrolling rail cannot cut it', () => {
    expect(body('src/styles/tools.css', '.tools-tab:focus-visible')).toMatch(/outline-offset: -\d/);
  });

  it('small text on the open sky takes --dim, and a warning keeps its colour', () => {
    for (const s of ['.next .next-asof:not(.t-amber)', '.centre-note .xs:not(.t-amber)', '.shelf-week .xs', '.tick-text s']) {
      expect(body('src/styles/work.css', s), s).toContain('color: var(--dim)');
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
