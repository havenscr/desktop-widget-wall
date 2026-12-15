// A saved YouTube Music list keeps its own cover: the row (small and large views), the library and the pin draw the square cover the
// search showed, whole and centred, the sides filled by a dark, blurred copy of it; a look goes before it and Reset to default brings it
// back. Gallery states, two fit variants with their measurement, rule and deliberate breaks. All names and ids are invented
// (`devMocks/watch.ts`: `wkeep`).

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&wown=lists&wrows=shown&youtube=in';
const FIT = '?hz=unwind&at=2026-11-11T22:30:00-08:00&clock=review&weather=ok&watch=mock&wown=lists&wrows=shown&youtube=in&wkeep=on';
const steps = (...s) => s.join(' >> ');
const GROW = steps('hover:.w-card', 'wait:1800', 'is:.w-modes');
const FIT_GROW = 'rest:.w-card >> settle:body >> settle:body >> settle:body >> settle:body';
const PENCIL = '.w-list li[data-key^="playlist:RDCLAK5uy_"] button.w-mini[aria-haspopup="dialog"]';
const NAME = 'Electronic Euphoria';
const state = (name, extra, expect, actions) => ({ screen: 'unwind', name: `list cover: ${name}`, query: `${BASE}${extra}`, custom: true, expect, ...(actions ? { actions } : {}) });

const states = [
  state('row, small view', '&wkeep=on&wmode=small', [NAME, 'Weekend cooking'], GROW),
  state('row, large view', '&wkeep=on&wmode=large', [NAME], GROW),
  state('library', '&wkeep=on&wmode=small', ['LIBRARY', NAME], steps(GROW, '.w-openlib', 'wait:600')),
  state('pin', '&wkeep=pin&wpins=three&wmode=small', [NAME], 'wait:600'),
  state('look set, small view', '&wkeep=look&wmode=small', [NAME], GROW),
  state('look reset, the cover is back', '&wkeep=look&wmode=small', [NAME], steps(GROW, PENCIL, 'wait:300', '.w-lookreset', 'wait:300')),
  state('cover that does not load, the mosaic', '&wkeep=broken&wmode=small', [NAME], steps(GROW, 'wait:800')),
];

/**
 * In the page (self-contained). With `covercheck=1`: the picture as drawn (from its natural size and object-fit) is square, lies whole
 * inside the row's 16:9 box and is centred in it, its filled copy reaches both sides, and the row is as tall as an ordinary playlist's.
 */
const measureCover = () => {
  if (!new URLSearchParams(location.search).get('covercheck')) return null;
  const fails = [];
  const row = document.querySelector('.w-list li[data-key^="playlist:RDCLAK5uy_"]');
  const other = document.querySelector('.w-list li[data-key="playlist:PLmockPlaylist0001"]');
  const art = row && row.querySelector('.w-sqart');
  const fill = row && row.querySelector('.w-sqfill');
  const thumb = row && row.querySelector('.w-thumb');
  if (!art || !fill || !thumb || !other) return { fails: ['the cover or the ordinary playlist row is not on the page'] };
  const box = thumb.getBoundingClientRect();
  const r = art.getBoundingClientRect();
  if (!art.naturalWidth) return { fails: ['the cover did not load'] };
  const fit = getComputedStyle(art).objectFit;
  const pick = fit === 'contain' ? Math.min : fit === 'cover' ? Math.max : null;
  const k = pick ? pick(r.width / art.naturalWidth, r.height / art.naturalHeight) : 0;
  const w = pick ? art.naturalWidth * k : r.width;
  const h = pick ? art.naturalHeight * k : r.height;
  const left = r.left + (r.width - w) / 2;
  const top = r.top + (r.height - h) / 2;
  const n = (v) => Math.round(v);
  if (left < box.left - 0.5 || top < box.top - 0.5 || left + w > box.right + 0.5 || top + h > box.bottom + 0.5) fails.push(`the cover is cropped: drawn ${n(w)} by ${n(h)} in a box of ${n(box.width)} by ${n(box.height)}`);
  if (Math.abs(w - h) > 1) fails.push(`the cover is drawn ${n(w)} by ${n(h)}, not square`);
  if (Math.abs(left + w / 2 - (box.left + box.width / 2)) > 1) fails.push('the cover is not centred');
  const f = fill.getBoundingClientRect();
  if (f.left > box.left + 0.5 || f.right < box.right - 0.5 || getComputedStyle(fill).objectFit !== 'cover') fails.push('the sides are not filled');
  const a = row.getBoundingClientRect().height;
  const b = other.getBoundingClientRect().height;
  if (Math.abs(a - b) > 0.5) fails.push(`the row is ${n(a)} px tall, an ordinary playlist's ${n(b)}`);
  return { fails };
};

const rule = (variant, results, emit) => {
  const r = results.listcover;
  if (!r) return false;
  for (const f of r.fails) emit(`  FAIL list cover: ${f}`);
  if (r.fails.length) return true;
  emit('  ok   list cover: the whole square cover shows, centred, the sides filled, the row as tall as the others');
  return false;
};

const SMALL = 'List cover, small view';
const LARGE = 'List cover, large view';

export default {
  name: 'watch-list-cover',
  gallery: { states },
  fit: {
    variants: [
      { name: SMALL, q: `${FIT}&wmode=small&covercheck=1`, click: FIT_GROW, checks: ['.w-card'], late: true },
      { name: LARGE, q: `${FIT}&wmode=large&covercheck=1`, click: FIT_GROW, checks: ['.w-card'], late: true },
    ],
    measurements: { listcover: measureCover },
    rules: { listcover: rule },
    breaks: {
      'listcover-cropped': { css: '.w-sqcover .w-sqart { object-fit: cover !important; }', expect: /^ *FAIL list cover: the cover is cropped: drawn \d+ by \d+/m, appliesTo: (v) => v.name === SMALL || v.name === LARGE },
      'listcover-tall-row': { css: '.w-list li[data-key^="playlist:RDCLAK5uy_"] { padding-bottom: 20px !important; }', expect: /^ *FAIL list cover: the row is \d+ px tall/m, appliesTo: (v) => v.name === SMALL },
    },
  },
};
