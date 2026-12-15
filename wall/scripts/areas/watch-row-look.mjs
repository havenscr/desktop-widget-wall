// A saved playlist's own look (approved mockup C1): the pencil of a YouTube playlist or own playlist row opens a popover beside the
// row (name, 16 icons, 8 gradients, Reset to default, Done); the look replaces the cover on the row (small and large views), on its
// pin chip and on the library's rows. Gallery states, one fit variant with its measurement, rule and a deliberate break. All names and
// ids are invented (`devMocks/watch.ts`: `wown=lists` and `wplook`).

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&wown=lists&wrows=shown';
const FIT = '?hz=unwind&at=2026-11-11T22:30:00-08:00&clock=review&weather=ok&watch=mock&wown=lists&wrows=shown';
const steps = (...s) => s.join(' >> ');
const GROW = steps('hover:.w-card', 'wait:1800', 'is:.w-modes');
// Fit-check steps run 300 ms apart and `hover:` there only adds a class: the card grows from a pointerover (`rest:`), as in watch-list-v2.
const FIT_GROW = 'rest:.w-card >> settle:body >> settle:body >> settle:body >> settle:body';
const PENCIL = '.w-list li[data-key="playlist:PLmockPlaylist0001"] button.w-mini[aria-haspopup="dialog"]';
const OWN_PENCIL = '.w-list li[data-key^="own:"] button.w-mini[aria-haspopup="dialog"]';
const state = (name, extra, expect, actions) => ({ screen: 'unwind', name: `row look: ${name}`, query: `${BASE}${extra}`, custom: true, expect, ...(actions ? { actions } : {}) });

const states = [
  state('looked rows, small view, pin chip', '&wplook=pin&wpins=three&wmode=small', ['Weekend cooking', 'Friday wind down'], GROW),
  state('looked rows, large view', '&wplook=on&wmode=large', ['Weekend cooking'], GROW),
  state('popover on a looked YouTube playlist', '&wplook=pin&wpins=three&wmode=small', ['Icon', 'Colour', 'Reset to default', 'Done'], steps(GROW, PENCIL)),
  state('popover on an own playlist, Edit videos', '&wplook=on&wmode=small', ['Reset to default', 'Edit videos', 'Done'], steps(GROW, OWN_PENCIL)),
  state('popover on a playlist with no look yet', '&wmode=small', ['Icon', 'Colour', 'Done'], steps(GROW, PENCIL)),
  state('library rows with looks', '&wplook=on&wmode=small', ['LIBRARY', 'Weekend cooking'], steps(GROW, '.w-openlib', 'wait:600')),
];

/**
 * In the page (self-contained). With `lookcheck=pop` the open popover lies inside the 2560 by 720 stage, does not cover its row, has
 * 16 icons and 8 colours, every control in it is at least 44 px each way, and no text in it is under 16 px.
 */
const measureLook = () => {
  const mode = new URLSearchParams(location.search).get('lookcheck');
  if (!mode) return null;
  const fails = [];
  const pop = document.querySelector('.w-lookpop');
  if (!pop) return { mode, fails: ['the popover is not open'] };
  const stage = document.querySelector('.stage');
  const s = stage ? stage.getBoundingClientRect() : { left: 0, top: 0, width: 2560, height: 720 };
  const scale = stage && stage.offsetWidth ? s.width / stage.offsetWidth : 1;
  const box = (e) => {
    const r = e.getBoundingClientRect();
    return { l: (r.left - s.left) / scale, t: (r.top - s.top) / scale, r: (r.right - s.left) / scale, b: (r.bottom - s.top) / scale, w: r.width / scale, h: r.height / scale };
  };
  const p = box(pop);
  const at = (b) => `${Math.round(b.l)},${Math.round(b.t)}`;
  if (p.l < -0.5 || p.t < -0.5 || p.r > 2560.5 || p.b > 720.5) fails.push(`the popover at ${at(p)} (${Math.round(p.w)} by ${Math.round(p.h)}) is outside the stage`);
  const pen = document.querySelector('button.w-mini[aria-expanded="true"]');
  const row = pen && pen.closest('.w-row');
  if (row) {
    const r = box(row);
    if (r.l < p.r - 0.5 && r.r > p.l + 0.5 && r.t < p.b - 0.5 && r.b > p.t + 0.5) fails.push(`the popover at ${at(p)} covers its row at ${at(r)}`);
  } else fails.push('no row is marked as the popover\'s');
  const icons = pop.querySelectorAll('.w-lookicon').length;
  const bgs = pop.querySelectorAll('.w-lookbg').length;
  if (icons !== 16 || bgs !== 8) fails.push(`the popover has ${icons} icons and ${bgs} colours (16 and 8)`);
  for (const c of pop.querySelectorAll('button, input')) {
    const b = box(c);
    if (b.h < 43.5 || b.w < 43.5) fails.push(`a control (${c.getAttribute('aria-label') || c.textContent.trim()}) is ${Math.round(b.w)} by ${Math.round(b.h)} px, under 44`);
  }
  for (const e of pop.querySelectorAll('*')) {
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const size = parseFloat(getComputedStyle(e).fontSize);
    if (size < 15.5) fails.push(`"${e.textContent.trim().slice(0, 30)}" is ${size} px text`);
  }
  return { mode, fails };
};

const rule = (variant, results, emit) => {
  const r = results.rowlook;
  if (!r) return false;
  for (const f of r.fails) emit(`  FAIL row look: ${f}`);
  if (r.fails.length) return true;
  emit('  ok   row look: the popover is inside the stage beside its row, 16 icons and 8 colours, every control 44 px, text 16 px or more');
  return false;
};

const POP = 'Row look, popover on a looked playlist';
const POP_OWN = 'Row look, popover on an own playlist';

export default {
  name: 'watch-row-look',
  gallery: { states },
  fit: {
    variants: [
      { name: POP, q: `${FIT}&wplook=pin&wpins=three&wmode=small&lookcheck=pop`, click: steps(FIT_GROW, PENCIL), checks: ['.w-card'], late: true },
      { name: POP_OWN, q: `${FIT}&wplook=on&wmode=small&lookcheck=pop`, click: steps(FIT_GROW, OWN_PENCIL), checks: ['.w-card'], late: true },
    ],
    measurements: { rowlook: measureLook },
    rules: { rowlook: rule },
    breaks: {
      'rowlook-small-icon': { css: '.w-lookicon { height: 30px !important; }', expect: /^ *FAIL row look: a control \(.+\) is \d+ by 30 px, under 44/m, appliesTo: (v) => v.name === POP },
      'rowlook-offstage': { css: '.w-lookpop { top: 600px !important; }', expect: /^ *FAIL row look: the popover at [\d,]+ .* is outside the stage/m, appliesTo: (v) => v.name === POP },
    },
  },
};
