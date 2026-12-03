// Watch list channel rows (vote 2A): a picture or initials tile, the name, "Newest: <title>, 2d ago" and a "2 new" badge, in the
// card (rest, grown list, small and large) and in the library. The mock gives two saved channels after the three items
// (`wchan=two`): one with a long name and a long newest title (two new uploads), one with no uploads found. One area file:
// gallery states, fit variants, the in-page measurement, its rule and the deliberate breaks.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&wlist=three&wlook=sky&wchan=two&wchip=channel';
const GROW_STEPS = 'rest:.w-card >> settle:body >> settle:body >> settle:body >> settle:body';
const OPEN_LIB = `rest:.w-card >> ${Array(6).fill('settle:body').join(' >> ')} >> .w-openlib >> settle:body >> settle:body`;
const steps = (...s) => s.join(' >> ');
const NAME = 'Slow cooking and evening mixes';

/**
 * Runs in the page (it references nothing outside its own body). Every channel row of the card or the library: one height
 * for its view (list 40, small 64, large 197) and the same as its siblings, the face (initials tile or picture) inside the row,
 * text 16 px or more (the older "On" badge aside), the name whole (never cut sideways or down, never faded), a 16 px gutter
 * between the face, the text and the badge in the list and small views, the "Newest:" word and the age never cut (only the title
 * gives way), the "2 new" badge on the first channel and none on the one without uploads, which is disabled and says so.
 */
function measureWatchChannels() {
  const fails = [];
  const root = document.querySelector('.lib') || document.querySelector('.w-card');
  const list = root && (root.querySelector('.lib-grid') || root.querySelector('.w-list'));
  if (!list) return { rows: 0, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const mode = list.classList.contains('m-small') ? 'small' : list.classList.contains('m-large') ? 'large' : 'list';
  const HEIGHT = { list: 40, small: 64, large: 197 }[mode];
  const rows = [...list.querySelectorAll('.w-row.ch-row')];
  const all = [...list.querySelectorAll('.w-item .w-row')];
  const heights = new Set(all.map((e) => Math.round(e.getBoundingClientRect().height)));
  if (heights.size > 1) fails.push('sibling rows differ in height (' + [...heights].join(', ') + ' px)');
  let badges = 0;
  let disabled = 0;
  let tiles = 0;
  for (const row of rows) {
    const rb = row.getBoundingClientRect();
    const play = row.querySelector('.w-play');
    const label = row.querySelector('.w-label');
    const who = '"' + (label ? label.textContent.trim().slice(0, 18) : '?') + '"';
    if (Math.abs(rb.height - HEIGHT) > 1) fails.push('the channel row ' + who + ' is ' + r0(rb.height) + ' px tall (' + HEIGHT + ' in the ' + mode + ' view)');
    const face = row.querySelector('.w-chinit, .w-chpic');
    if (!face) fails.push('the channel row ' + who + ' has no picture or initials tile');
    else {
      tiles += 1;
      const fb = face.getBoundingClientRect();
      if (fb.left < rb.left - 0.5 || fb.right > rb.right + 0.5 || fb.top < rb.top - 0.5 || fb.bottom > rb.bottom + 0.5) fails.push('the face of ' + who + ' is outside its row');
      if (face.classList.contains('w-chinit') && !/^\S{1,4}$/.test((face.textContent || '').trim())) fails.push('the initials of ' + who + ' read "' + face.textContent + '"');
    }
    // Text 16 px or more (the older caps "On" badge is 13 px on every row and stays out of this).
    for (const e of row.querySelectorAll('*')) {
      if (e.classList.contains('w-on')) continue;
      if ([...e.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + String(e.className) + ' of ' + who); break; }
    }
    // The name: whole. FitTitle steps it down and marks a cut with data-cut; neither a cut nor a sideways run is allowed here.
    if (label) {
      if (label.hasAttribute('data-cut')) fails.push('the name ' + who + ' is cut (faded)');
      if (label.scrollHeight > label.clientHeight + 1.5) fails.push('the name ' + who + ' runs ' + r0(label.scrollHeight - label.clientHeight) + ' px past its box');
      if (label.scrollWidth > label.clientWidth + 1.5) fails.push('the name ' + who + ' is cut sideways');
      const lb = label.getBoundingClientRect();
      if (lb.left < rb.left - 0.5 || lb.right > rb.right + 0.5) fails.push('the name ' + who + ' leaves its row');
    }
    const badge = row.querySelector('.w-newbadge');
    if (badge) {
      badges += 1;
      const bb = badge.getBoundingClientRect();
      if (bb.left < rb.left - 0.5 || bb.right > rb.right + 0.5 || bb.top < rb.top - 0.5 || bb.bottom > rb.bottom + 0.5) fails.push('the "N new" badge of ' + who + ' is outside its row');
      if (!/^\d+ new$/.test((badge.textContent || '').trim())) fails.push('the badge of ' + who + ' reads "' + badge.textContent + '"');
      if (bb.height < 23.5) fails.push('the badge of ' + who + ' is ' + r0(bb.height) + ' px tall (24 at least)');
      if (badge.scrollWidth > badge.clientWidth + 1) fails.push('the badge of ' + who + ' is cut');
      // On the tile (small and large views) the badge never covers the initials.
      const init = row.querySelector('.w-chinit');
      if (mode !== 'list' && init) {
        const rg = document.createRange();
        rg.selectNodeContents(init);
        const ib = rg.getBoundingClientRect();
        if (ib.left < bb.right && bb.left < ib.right && ib.top < bb.bottom && bb.top < ib.bottom) fails.push('the "N new" badge of ' + who + ' covers the initials');
      }
    }
    if (mode !== 'large' && label) {
      const lb = label.getBoundingClientRect();
      const lead = row.querySelector('.w-kind');
      if (lead) {
        const gap = (mode === 'small' ? (row.querySelector('.w-text') || label).getBoundingClientRect().left : lb.left) - lead.getBoundingClientRect().right;
        if (gap < 15.5) fails.push('the gutter between the face and the name of ' + who + ' is ' + r0(gap) + ' px (16)');
      }
      if (mode === 'list' && badge && badge.getBoundingClientRect().left - lb.right < 15.5) fails.push('the gutter between the name and the badge of ' + who + ' is ' + r0(badge.getBoundingClientRect().left - lb.right) + ' px (16)');
    }
    if (mode !== 'list') {
      const sub = row.querySelector('.w-chsub');
      const k = row.querySelector('.w-chsub-k');
      const a = row.querySelector('.w-chsub-a');
      const t = row.querySelector('.w-chsub-t');
      if (sub && k && a && t) {
        const sb = (row.querySelector('.w-sub') || sub).getBoundingClientRect();
        for (const [nm, e] of [['"Newest:"', k], ['the age', a]]) {
          const b = e.getBoundingClientRect();
          if (e.scrollWidth > e.clientWidth + 1 || b.right > sb.right + 0.5 || b.left < sb.left - 0.5) { fails.push(nm + ' of ' + who + ' is cut or leaves the line'); break; }
        }
        if (t.getBoundingClientRect().width < 40) fails.push('the newest title of ' + who + ' has only ' + r0(t.getBoundingClientRect().width) + ' px left');
        if (!/^, (today|\d+d ago|\d+w ago|[A-Z][a-z]{2} \d+(, \d{4})?)$/.test((a.textContent || '').trim())) fails.push('the age of ' + who + ' reads "' + a.textContent + '"');
      }
    }
    if (play && play.disabled) {
      disabled += 1;
      const said = [...row.querySelectorAll('.w-count, .w-sub')].some((e) => /No uploads found/.test(e.textContent || '') && e.getBoundingClientRect().width > 0);
      if (!said) fails.push('the disabled row ' + who + ' does not say "No uploads found"');
      if (badge) fails.push('the row without uploads ' + who + ' carries a badge');
    }
  }
  const lead = rows[0];
  if (lead && !(lead.textContent || '').includes('Newest') && mode !== 'list') fails.push('the first channel has no "Newest:" line');
  return { rows: rows.length, badges, disabled, tiles, mode, fails };
}

const state = (name, extra, expect, actions) => ({ screen: 'unwind', name: `watch channels: ${name}`, query: `${BASE}${extra}`, custom: true, expect, ...(actions ? { actions } : {}) });
const LIB = (mode) => steps('hover:.w-card', 'wait:1800', '.w-openlib', 'wait:600', 'is:.lib');

const V_REST = 'Watch channels, card at rest';
const V_LIST = 'Watch channels, grown list view';
const V_SMALL = 'Watch channels, grown small view';
const V_LARGE = 'Watch channels, grown large view';
const L_LIST = 'Watch channels, library list view';
const L_SMALL = 'Watch channels, library small view';
const L_LARGE = 'Watch channels, library large view';
const variants = [
  { name: V_REST, q: `?${BASE}`, checks: ['.w-card'] },
  { name: V_LIST, q: `?${BASE}&wmode=list`, checks: ['.w-card'], click: GROW_STEPS },
  { name: V_SMALL, q: `?${BASE}&wmode=small`, checks: ['.w-card'], click: GROW_STEPS },
  { name: V_LARGE, q: `?${BASE}&wmode=large`, checks: ['.w-card'], click: GROW_STEPS },
  { name: L_LIST, q: `?${BASE}&wmode=list`, checks: ['.lib'], click: OPEN_LIB, late: true },
  { name: L_SMALL, q: `?${BASE}&wmode=small`, checks: ['.lib'], click: OPEN_LIB, late: true },
  { name: L_LARGE, q: `?${BASE}&wmode=large`, checks: ['.lib'], click: OPEN_LIB, late: true },
];
const WANT = { [V_REST]: 'list', [V_LIST]: 'list', [V_SMALL]: 'small', [V_LARGE]: 'large', [L_LIST]: 'list', [L_SMALL]: 'small', [L_LARGE]: 'large' };
const on = (...names) => (v) => names.includes(v.name);
const grown = [V_LIST, V_SMALL, V_LARGE];
const lib = [L_LIST, L_SMALL, L_LARGE];

export default {
  name: 'watch-channels',
  gallery: {
    states: [
      state('card at rest, list view', '', [NAME.slice(0, 20), 'Quiet Harbor', 'No uploads found', '2 new']),
      state('grown, small view', '&wmode=small', ['Newest:', '2d ago', 'No uploads found', '2 new'], steps('hover:.w-card', 'wait:1800', 'is:.w-modes')),
      state('grown, large view', '&wmode=large', ['Newest:', '2d ago', 'No uploads found', '2 new'], steps('hover:.w-card', 'wait:1800', 'is:.w-modes')),
      { ...state('library, list view', '&wmode=list', ['LIBRARY', 'Channels', '2 new', 'No uploads found'], LIB()) },
      { ...state('library, small view', '&wmode=small', ['LIBRARY', 'Newest:', '2 new'], LIB()) },
      { ...state('library, large view', '&wmode=large', ['LIBRARY', 'Newest:', '2 new'], LIB()) },
      { ...state('the Channels chip beside the others', '&wchip=all', ['Channels', 'Videos', 'Playlists', 'Twitch', '5 saved']), expectNote: undefined },
    ],
  },
  fit: {
    variants,
    measurements: { watchChannels: measureWatchChannels },
    rules: {
      watchChannels: (variant, results, emit) => {
        const m = results.watchChannels;
        if (!variant.name.startsWith('Watch channels, ') || !m) return false;
        const fails = m.fails.slice();
        if (m.rows !== 2) fails.push('the view shows ' + m.rows + ' channel rows (2), so the check proves nothing');
        else {
          if (m.mode !== WANT[variant.name]) fails.push('the ' + m.mode + ' view is drawn, not the ' + WANT[variant.name] + ' view that was asked for');
          if (m.badges !== 1) fails.push(m.badges + ' badges (one, on the channel with new uploads)');
          if (m.disabled !== 1) fails.push(m.disabled + ' disabled rows (one, the channel with no uploads)');
        }
        for (const f of fails) emit(`  FAIL watch channels: ${f}`);
        if (fails.length) return true;
        emit('  ok   watch channels: both rows one height for the view and the same as their siblings, an initials tile inside the row, text 16 px or more, the long name whole, a 16 px gutter, the badge clear of the initials, "Newest:" and the age never cut, "2 new" on one row, "No uploads found" on the disabled one');
        return false;
      },
    },
    breaks: {
      'chrow-text': { css: '.w-newbadge { font-size: 12px !important; }', expect: /^ *FAIL watch channels: text under 16 px in w-newbadge/m, appliesTo: on(...grown, ...lib, V_REST) },
      'chrow-tile-text': { css: '.w-chinit { font-size: 12px !important; }', expect: /^ *FAIL watch channels: text under 16 px in w-chinit/m, appliesTo: on(V_REST, V_SMALL) },
      'chrow-height': { css: '.w-row.ch-row { height: 52px !important; }', expect: /^ *FAIL watch channels: the channel row "[^"]*" is [\d.]+ px tall \(40 in the list view\)/m, appliesTo: on(V_LIST) },
      'chrow-siblings': { css: '.w-row.ch-row:not(.none) { height: 52px !important; }', expect: /^ *FAIL watch channels: sibling rows differ in height/m, appliesTo: on(V_LIST) },
      'chrow-name-cut': { css: '.ch-row .w-label { height: 12px !important; overflow: hidden !important; }', expect: /^ *FAIL watch channels: the name "[^"]*" runs [\d.]+ px past its box/m, appliesTo: on(V_LIST, V_SMALL) },
      'chrow-name-fade': { css: '.ch-row .w-label { white-space: nowrap !important; width: 40px !important; flex: none !important; overflow: hidden !important; }', expect: /^ *FAIL watch channels: the name "[^"]*" is cut sideways/m, appliesTo: on(V_REST, V_LIST) },
      'chrow-gutter': { css: '.w-list .w-row.ch-row .w-play { gap: 4px !important; }', expect: /^ *FAIL watch channels: the gutter between the (face and the name|name and the badge) of/m, appliesTo: on(V_LIST, V_SMALL) },
      'chrow-age': { css: '.w-chsub-a { max-width: 4px !important; overflow: hidden !important; }', expect: /^ *FAIL watch channels: the age of "[^"]*" is cut or leaves the line/m, appliesTo: on(V_SMALL, V_LARGE, L_SMALL) },
      'chrow-badge-over': { css: '.w-newbadge.on-tile { top: 12px !important; bottom: auto !important; left: 50% !important; }', expect: /^ *FAIL watch channels: the "N new" badge of "[^"]*" covers the initials/m, appliesTo: on(V_SMALL, L_SMALL) },
      'chrow-badge-out': { css: '.w-newbadge { margin-left: 600px !important; }', expect: /^ *FAIL watch channels: the "N new" badge of/m, appliesTo: on(V_LIST) },
      'chrow-nothing-found': { css: '.w-row.ch-row.none .w-count, .w-row.ch-row.none .w-sub { display: none !important; }', expect: /^ *FAIL watch channels: the disabled row "[^"]*" does not say "No uploads found"/m, appliesTo: on(V_LIST, V_SMALL) },
    },
  },
};
