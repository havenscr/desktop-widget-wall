// Curated Watch list tags (approved drawing D1): coloured icon dots after a row's line, the tick list in the row menu, the Edit tags
// sheet (the set on the left, the chosen tag on the right), tag chips, Group by Tag headers and the library rail in the tags' colours.
// Gallery states, fit variants with one measurement, its rule and deliberate breaks. All names are invented (`devMocks/watch.ts`:
// `wtags=set|full|newer`).

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&wlist=many&wlook=sky&wrows=shown';
const steps = (...s) => s.join(' >> ');
const GROW = steps('hover:.w-card', 'wait:1800', 'is:.w-modes');
// `hover:` in the fit check only adds a class: the card grows from a pointerover (`rest:`), as in watch-list-v2.
const FIT_GROW = 'rest:.w-card >> settle:body >> settle:body >> settle:body >> settle:body';
const row = (n) => `.w-list li:nth-child(${n}) .w-row`;
const TICKS = (n) => steps(`ctx:${row(n)}`, '.w-rowmenu .u-lib-tagrow');
const MENU = (n) => `ctx:${row(n)}`;
const SHEET = '.w-rowmenu .w-tickedit';
const state = (name, extra, expect, actions) => ({ screen: 'unwind', name: `watch tags: ${name}`, query: `${BASE}${extra}`, custom: true, ...(expect ? { expect } : {}), actions });

const states = [
  state('dots on rows, small view', '&wtags=set&wmode=small', ['62 saved'], steps(GROW, 'is:.w-dots')),
  state('dots on rows, large view', '&wtags=set&wmode=large', ['62 saved'], steps(GROW, 'is:.w-dots')),
  state('dots on rows, list view', '&wtags=set&wmode=list', ['62 saved'], steps(GROW, 'is:.w-dots')),
  state('row menu', '&wtags=set&wmode=small', ['Tags', 'Pin to the left'], steps(GROW, MENU(1), 'is:.w-rowmenu .u-lib-tagrow')),
  state('tick list', '&wtags=set&wmode=small', ['Synthwave', 'Long mix', 'Edit tags...'], steps(GROW, TICKS(1), 'is:.w-ticks')),
  state('tick list on the card at rest', '&wtags=set', ['Synthwave', 'Edit tags...'], steps(TICKS(1), 'is:.w-ticks')),
  // The real pointer rests on the list, as a person's does: with no pointer on it a row menu closes after 5 s.
  state('three tags ticked on a row with none', '&wmode=small', ['Synthwave', 'Edit tags...'], steps(GROW, TICKS(2), 'hover:.w-ticks', '.w-tick:nth-child(1)', '.w-tick:nth-child(5)', '.w-tick:nth-child(6)', 'is:.w-list li:nth-child(2) .w-dots .w-dot:nth-child(3)')),
  state('tick list, a full set', '&wtags=full&wmode=small', ['Synthwave', 'Edit tags...'], steps(GROW, TICKS(1), 'is:.w-ticks')),
  state('Edit tags sheet', '&wtags=set&wmode=small', ['Edit tags', 'New tag', 'Delete', 'Done'], steps(GROW, TICKS(1), SHEET, 'is:.w-tagedit')),
  state('Edit tags sheet, a full set with tags outside it', '&wtags=full&wmode=small', ['Not in the set', 'Done'], steps(GROW, TICKS(1), SHEET, 'is:.w-tagoutrow')),
  state('Edit tags sheet, a set from a newer version', '&wtags=newer&wmode=small', ['newer version', 'Done'], steps(GROW, TICKS(1), SHEET, 'is:.w-tagedit')),
  state('Edit tags sheet, removing a tag outside the set asks once more', '&wtags=full&wmode=small', ['Not in the set', '?'], steps(GROW, TICKS(1), SHEET, '.w-tagoutrow .w-lookreset', 'is:.w-tagoutrow .w-lookreset.armed')),
  state('a tag chip chosen', '&wtags=set&wmode=small&wchip=tag:synthwave', ['of 62'], steps(GROW, 'is:.w-chip.tagged.on')),
  state('grouped by tag', '&wtags=set&wmode=small&wgroup=tag', ['Synthwave', 'Long mix', 'Untagged'], steps(GROW, 'is:.w-ghead .w-dot')),
  state('sort menu with Edit tags', '&wtags=set&wmode=small', ['Group by', 'Edit tags...'], steps(GROW, '.w-sortchip', 'is:.w-sortedit')),
  state('library', '&wtags=set&wmode=small', ['LIBRARY', 'TAGS', 'Synthwave'], steps(GROW, '.w-openlib', 'wait:600', 'is:.lib-r .w-dot')),
  state('Edit tags sheet in the library', '&wtags=set&wmode=small', ['Edit tags', 'Done'], steps(GROW, '.w-openlib', 'wait:600', '.lib .w-sortchip', '.lib .w-sortedit', 'is:.w-tagedit')),
];

/**
 * In the page (self-contained), asked for by `tagcheck=rows|menu|ticks|sheet`. Rows: dots after the line's text, inside its box, three at most,
 * 22 px round, a "+N" when a tag is left out. Menu: every part of a row menu button on one line, inside the button. Ticks: the tick list inside the stage, beside the card, every row 44 px, names whole. Sheet: both
 * boxes inside the stage, every control 44 px each way, 23 icons and 8 colours, names whole. No text under 16 px in any of them.
 */
const measureTags = () => {
  const mode = new URLSearchParams(location.search).get('tagcheck');
  if (!mode) return null;
  const fails = [];
  const stage = document.querySelector('.stage');
  const s = stage ? stage.getBoundingClientRect() : { left: 0, top: 0, width: 2560, height: 720 };
  const scale = stage && stage.offsetWidth ? s.width / stage.offsetWidth : 1;
  const box = (e) => {
    const r = e.getBoundingClientRect();
    return { l: (r.left - s.left) / scale, t: (r.top - s.top) / scale, r: (r.right - s.left) / scale, b: (r.bottom - s.top) / scale, w: r.width / scale, h: r.height / scale };
  };
  const R = Math.round;
  const inStage = (what, b) => {
    if (b.l < -0.5 || b.t < -0.5 || b.r > 2560.5 || b.b > 720.5) fails.push(`${what} at ${R(b.l)},${R(b.t)} (${R(b.w)} by ${R(b.h)}) is outside the stage`);
  };
  const texts = (root) => {
    for (const e of root.querySelectorAll('*')) {
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const size = parseFloat(getComputedStyle(e).fontSize);
      if (size < 15.5) fails.push(`"${e.textContent.trim().slice(0, 30)}" is ${size} px text`);
    }
    for (const e of root.querySelectorAll('[data-cut]')) fails.push(`the name "${e.textContent}" is cut`);
  };
  let count = 0;
  if (mode === 'rows') {
    for (const d of document.querySelectorAll('.w-list .w-sub .w-dots')) {
      const b = box(d);
      if (!b.w) continue;
      count++;
      const line = d.closest('.w-sub');
      const text = box(line.querySelector('.w-subtext'));
      const l = box(line);
      if (b.r > l.r + 0.5) fails.push(`the dots of "${line.textContent}" run ${R(b.r - l.r)} px past their line`);
      if (text.r > b.l - 7.5) fails.push(`the dots of "${line.textContent}" are ${R(b.l - text.r)} px after the text (8)`);
      const t = line.querySelector('.w-subtext');
      if (t.scrollWidth > t.clientWidth + 1) fails.push(`the line "${t.textContent}" is cut beside its dots`);
      const dots = [...d.querySelectorAll('.w-dot')];
      if (!dots.length || dots.length > 3) fails.push(`a row shows ${dots.length} dots (one to three)`);
      for (const x of dots) { const q = box(x); if (Math.abs(q.w - 22) > 0.6 || Math.abs(q.h - 22) > 0.6) { fails.push(`a dot is ${R(q.w)} by ${R(q.h)} px (22)`); break; } }
    }
  } else if (mode === 'menu') {
    const menu = document.querySelector('.w-rowmenu');
    if (!menu || !menu.querySelector('.u-lib-tagrow')) return { mode, count, fails: ['the row menu is not open'] };
    inStage('the row menu', box(menu));
    for (const btn of menu.querySelectorAll('button')) {
      const b = box(btn);
      const kids = [...btn.children].map(box).filter((k) => k.w && k.h);
      if (!b.w || !kids.length) continue;
      count++;
      const name = btn.textContent.trim();
      // One line: some height crosses every part.
      if (Math.max(...kids.map((k) => k.t)) >= Math.min(...kids.map((k) => k.b))) fails.push(`the parts of the menu row "${name}" are on more than one line`);
      if (kids.some((k) => k.l < b.l - 0.5 || k.r > b.r + 0.5 || k.t < b.t - 0.5 || k.b > b.b + 0.5)) fails.push(`a part of the menu row "${name}" leaves its button`);
    }
  } else if (mode === 'ticks') {
    const menu = document.querySelector('.w-rowmenu.tags');
    if (!menu) return { mode, count, fails: ['the tick list is not open'] };
    inStage('the tick list', box(menu));
    const card = box(document.querySelector('.w-card'));
    if (box(menu).r > card.l - 7.5) fails.push(`the tick list ends at x ${R(box(menu).r)}, over the card at ${R(card.l)} (its row's dots must stay in view)`);
    const rows = [...menu.querySelectorAll('.w-tick, .w-tickedit')];
    count = rows.length;
    for (const x of rows) { const q = box(x); if (q.h < 43.5) { fails.push(`the row "${x.textContent}" is ${R(q.h)} px tall, under 44`); break; } }
    texts(menu);
  } else {
    const sheet = document.querySelector('.w-tagedit');
    if (!sheet) return { mode, count, fails: ['the Edit tags sheet is not open'] };
    const panes = [...sheet.querySelectorAll('.w-tagpane')];
    if (panes.length !== 2) fails.push(`the sheet has ${panes.length} boxes (2)`);
    panes.forEach((p, i) => inStage(i ? 'the chosen tag box' : 'the set box', box(p)));
    const controls = [...sheet.querySelectorAll('button, input')];
    count = controls.length;
    for (const c of controls) {
      const q = box(c);
      if (q.h < 43.5 || q.w < 43.5) fails.push(`a control (${c.getAttribute('aria-label') || c.textContent.trim()}) is ${R(q.w)} by ${R(q.h)} px, under 44`);
    }
    for (const p of panes) {
      const b = box(p);
      for (const c of p.querySelectorAll('button, input, .w-tagnote')) { const q = box(c); if (q.r > b.r - 2 || q.l < b.l + 2) { fails.push(`"${(c.getAttribute('aria-label') || c.textContent).trim()}" leaves its box`); break; } }
    }
    const icons = sheet.querySelectorAll('.w-lookicon').length, colors = sheet.querySelectorAll('.w-lookbg').length;
    if (icons !== 23 || colors !== 8) fails.push(`the sheet has ${icons} icons and ${colors} colours (23 and 8)`);
    texts(sheet);
  }
  return { mode, count, fails };
};

const rule = (variant, results, emit) => {
  const r = results.watchTagsD1;
  if (!r) return false;
  const fails = r.fails.slice();
  if (!r.count && !fails.length) fails.push('nothing was measured');
  for (const f of fails) emit(`  FAIL curated tags: ${f}`);
  if (fails.length) return true;
  emit({
    rows: `  ok   curated tags: the dots of ${r.count} rows follow their whole line 8 px on, inside it, 22 px round, three at most`,
    menu: `  ok   curated tags: every part of the row menu's ${r.count} rows is on one line, inside its button`,
    ticks: `  ok   curated tags: the tick list is inside the stage beside the card, its ${r.count} rows 44 px tall, every name whole, text 16 px or more`,
    sheet: `  ok   curated tags: both boxes of the sheet are inside the stage, its ${r.count} controls 44 px each way, 23 icons and 8 colours, every name whole`,
  }[r.mode]);
  return false;
};

const V = {
  small: 'Curated tags, dots in the small view',
  large: 'Curated tags, dots in the large view',
  menu: 'Curated tags, row menu',
  ticks: 'Curated tags, tick list on the first row',
  ticksRest: 'Curated tags, tick list on the card at rest',
  ticksFull: 'Curated tags, tick list with a full set',
  sheet: 'Curated tags, Edit tags sheet',
  sheetFull: 'Curated tags, Edit tags sheet with a full set',
  sheetLib: 'Curated tags, Edit tags sheet in the library',
  sheetNewer: 'Curated tags, Edit tags sheet with a set from a newer version',
  sheetAsk: 'Curated tags, Edit tags sheet asking before a tag outside the set goes',
};
const variant = (name, check, extra, click) => ({ name, q: `?${BASE}${extra}&tagcheck=${check}`, click, checks: ['.w-card'], late: true });

export default {
  name: 'watch-tags',
  gallery: { states },
  fit: {
    variants: [
      variant(V.small, 'rows', '&wtags=set&wmode=small', FIT_GROW),
      variant(V.large, 'rows', '&wtags=set&wmode=large', FIT_GROW),
      variant(V.menu, 'menu', '&wtags=set&wmode=small', steps(FIT_GROW, MENU(1))),
      variant(V.ticks, 'ticks', '&wtags=set&wmode=small', steps(FIT_GROW, TICKS(1))),
      variant(V.ticksRest, 'ticks', '&wtags=set', steps(TICKS(1), 'settle:body', 'settle:body')),
      variant(V.ticksFull, 'ticks', '&wtags=full&wmode=small', steps(FIT_GROW, TICKS(1))),
      variant(V.sheet, 'sheet', '&wtags=set&wmode=small', steps(FIT_GROW, TICKS(1), SHEET)),
      variant(V.sheetFull, 'sheet', '&wtags=full&wmode=small', steps(FIT_GROW, TICKS(1), SHEET)),
      variant(V.sheetNewer, 'sheet', '&wtags=newer&wmode=small', steps(FIT_GROW, TICKS(1), SHEET)),
      variant(V.sheetAsk, 'sheet', '&wtags=full&wmode=small', steps(FIT_GROW, TICKS(1), SHEET, '.w-tagoutrow .w-lookreset')),
      variant(V.sheetLib, 'sheet', '&wtags=set&wmode=small', steps(FIT_GROW, '.w-openlib', 'settle:body', '.lib .w-sortchip', '.lib .w-sortedit')),
    ],
    measurements: { watchTagsD1: measureTags },
    rules: { watchTagsD1: rule },
    breaks: {
      'tags-dots-past-line': { css: '.w-sub .w-dots { margin-left: 400px !important; }', expect: /^ *FAIL curated tags: the dots of ".*" run \d+ px past their line/m, appliesTo: (v) => v.name === V.small },
      'tags-dot-squashed': { css: '.w-dot { width: 14px !important; }', expect: /^ *FAIL curated tags: a dot is 14 by 22 px/m, appliesTo: (v) => v.name === V.large },
      'tags-menu-chevron-wraps': { css: '.w-rowmenu .u-lib-tagrow { grid-template-columns: 24px minmax(0, 1fr) !important; }', expect: /^ *FAIL curated tags: the parts of the menu row "Tags" are on more than one line/m, appliesTo: (v) => v.name === V.menu },
      'tags-ticks-over-card': { css: '.w-rowmenu.tags { left: 8px !important; }', expect: /^ *FAIL curated tags: the tick list ends at x \d+, over the card/m, appliesTo: (v) => v.name === V.ticks },
      'tags-tick-short': { css: '.w-rowmenu .w-tick { height: 30px !important; }', expect: /^ *FAIL curated tags: the row ".*" is 30 px tall, under 44/m, appliesTo: (v) => v.name === V.ticks },
      'tags-sheet-offstage': { css: '.w-tagedit { top: 500px !important; }', expect: /^ *FAIL curated tags: the (set|chosen tag) box at .* is outside the stage/m, appliesTo: (v) => v.name === V.sheet },
      'tags-grip-small': { css: '.w-taggrip { width: 24px !important; }', expect: /^ *FAIL curated tags: a control \(Move .*\) is 24 by 44 px, under 44/m, appliesTo: (v) => v.name === V.sheetFull },
    },
  },
};
