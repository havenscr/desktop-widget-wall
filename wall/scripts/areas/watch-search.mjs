import { measureWatchBox, watchBoxRule } from '../lib/watch-box.mjs';
// Search from the Watch card (approved mockup A): a words search in the paste box grows the card tall and shows the
// results in large or small pictures, on the narrow or the wide panel, with the sort, the size switch and the wide button in
// the card head. Gallery states for each and the sort menu open (each ends with an is: check), and fit variants with one browser measurement, its rule and a
// deliberate break for each rule. The mock answers with videos only (wmix=nothing); the channel card and playlist tiles
// of a mixed answer are checked in watch-mixed-search.mjs. Everything this area needs lives here.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&youtube=in&wlist=three&wlook=sky&wmix=nothing';
const WORDS = 'type:.w-paste=synthwave night drive >> .w-add';
const LARGE = '.ws-seg button:nth-child(1)';
const SMALL = '.ws-seg button:nth-child(2)';
const WIDE = '.ws-wide:not(.on)';
const SORT = '.mu-sort';
const MOST = '.mu-sortmenu button:nth-child(2)';
const steps = (...s) => s.join(' >> ');
// Fit variants click a switch up to three times, 300 ms apart, and the selector stops matching once it is on, so a click
// that fires before the results draw (a busy machine) is tried again and a later one does nothing.
const SMALLX = steps(...Array(3).fill(`${SMALL}:not(.on)`));
const WIDEX = steps(...Array(3).fill(WIDE));
const state = (name, expect, actions) => ({ screen: 'unwind', name: `watch search: ${name}`, query: BASE, custom: true, expect, actions });

/**
 * Runs in the page (it references nothing outside its own body). The Watch card while a search shows: the tall card
 * (630 px tall, 540 wide or 833 on the wide panel), its head (title, sort, picture size, wide button), the header line (the
 * words and the back button), the results, and the foot line. Whole 16:9 pictures: large two across (three wide), small three
 * across (five wide). The controls stay outside the scroll, so they are in view however far it goes.
 * Text 16 px or more; buttons 32 px each way; the label of every button at least 10 px inside its edge; the sort menu
 * and everything else inside the card.
 */
function measureWatchSearch() {
  const fails = [];
  const card = document.querySelector('.w-card');
  const ws = card && card.querySelector('.ws');
  if (!card || !ws) return { ws: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName);
  const c = card.getBoundingClientRect();
  if (Math.abs(c.height - 630) > 1.5) fails.push('the card is ' + r0(c.height) + ' px tall (630)');
  const content = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
  const items = [...ws.querySelectorAll('.ws-item')];
  const small = !!ws.querySelector('.ws-grid.small');
  const large = !!ws.querySelector('.ws-grid.large');
  const wide = card.classList.contains('wide');
  const width = wide ? 833 : 540;
  if (Math.abs(c.width - width) > 1.5) fails.push('the card is ' + r0(c.width) + ' px wide (' + width + ')');
  if (Math.abs(c.right - 2540) > 1.5) fails.push('the card ends at ' + r0(c.right) + ' (2540)');
  if (large || small) {
    const cols = wide ? (small ? 5 : 3) : small ? 3 : 2;
    const lefts = new Set(items.map((e) => Math.round(e.getBoundingClientRect().left)));
    if (lefts.size !== cols) fails.push('the ' + (small ? 'small' : 'large') + ' pictures have ' + lefts.size + ' columns (' + cols + ')');
    for (const t of ws.querySelectorAll('.ws-grid .ws-thumb')) { const b = t.getBoundingClientRect(); if (Math.abs(b.height - (b.width * 9) / 16) > 1) { fails.push('a picture is ' + r0(b.width) + ' by ' + r0(b.height) + ' (16:9)'); break; } }
    for (const t of ws.querySelectorAll('.ws-title')) { const b = t.getBoundingClientRect(); if (b.height > 21) { fails.push('a title is more than one line'); break; } }
    const bare = items.filter((e) => { const b = e.querySelector('.ws-thumb')?.getBoundingClientRect(); return !b || b.width < 1 || b.height < 1; }).length;
    if (!items.length || bare) fails.push(bare + ' of ' + items.length + ' videos have no picture');
    if (!ws.querySelector('.ws-dur')) fails.push('no duration badge on the pictures');
  }
  // The plus button's frame (shown on hover, focus and while its menu is open: forced here, its place never moves) keeps
  // 8 px clear of the length badge.
  const force = document.createElement('style');
  force.textContent = '.ws-item > .ws-add { opacity: 1 !important; background: rgba(53, 230, 234, 0.2) !important; }';
  document.head.appendChild(force);
  for (const e of items) {
    const add = e.querySelector('.ws-add')?.getBoundingClientRect();
    if (!add || !add.width) continue;
    const dur = e.querySelector('.ws-dur');
    if (dur) { const d = dur.getBoundingClientRect(); const gap = Math.max(d.top - add.bottom, add.left - d.right); if (gap < 7.5) { fails.push('the badge "' + dur.textContent + '" is ' + r0(gap) + ' px from the plus button frame (8 at least)'); break; } }
  }
  force.remove();
  for (const sel of ['.ws-bar .ws-n', '.ws-bar .ws-back', '.ws-head .ws-h', '.ws-scroll', '.ws-foot']) if (!ws.querySelector(sel)) fails.push('the results hold no ' + sel);
  for (const sel of ['.mu-sort', '.ws-seg', '.ws-wide']) if (!card.querySelector(':scope > .u-card-head ' + sel)) fails.push('the card head holds no ' + sel);
  // Each control shows and is the topmost thing at its own centre.
  for (const e of card.querySelectorAll('.ws-tools button:not(.mu-sortmenu *)')) {
    const b = e.getBoundingClientRect(); const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    if (getComputedStyle(e).visibility !== 'visible' || !hit || !e.contains(hit)) { fails.push('the control "' + (e.getAttribute('aria-label') || '') + '" is hidden or covered'); break; }
  }
  if (ws.querySelector('.ws-scroll :is(.mu-sort, .ws-seg, .ws-wide)')) fails.push('a control scrolls away with the results');
  for (const [line, parts] of [['.ws-bar', ['.ws-n', '.ws-back']], ['.u-card-head', ['.u-k', '.mu-sort', '.ws-seg', '.ws-wide']]]) {
    const a = parts.map((s) => card.querySelector(line + ' ' + s)?.getBoundingClientRect()).filter(Boolean);
    for (let i = 1; i < a.length; i += 1) if (a[i].left < a[i - 1].right - 0.5) { fails.push('the ' + (line === '.ws-bar' ? 'results' : 'head') + ' line overlaps itself'); break; }
    if (a.length && a[a.length - 1].right > c.right - 10) fails.push('the ' + (line === '.ws-bar' ? 'results' : 'head') + ' line reaches within 10 px of the card edge');
  }
  const sortText = card.querySelector('.mu-sort')?.textContent || '';
  if (!/^Sort: /.test(sortText)) fails.push('the sort button reads "' + sortText + '" (Sort: <name>)');
  const foot = ws.querySelector('.ws-foot');
  if (foot && !/searches? left today/.test(foot.textContent || '')) fails.push('the foot has no searches-left line');
  for (const e of card.querySelectorAll('button, input')) {
    const b = e.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) continue;
    if (e.classList.contains('ws-add')) continue;
    if (b.width < 31.5 || b.height < 31.5) fails.push('control ' + name(e) + ' is ' + r0(b.width) + ' by ' + r0(b.height) + ' (32 at least)');
  }
  // The text of a result sits at least 10 px inside its clickable button.
  for (const btn of ws.querySelectorAll('button.ws-play')) {
    const b = btn.getBoundingClientRect();
    let worst = 999;
    for (const t of btn.querySelectorAll('.ws-title, .ws-meta')) {
      if (!t.textContent) continue;
      // A long text is cut by its box (an ellipsis), so what shows ends at the box's edge.
      const r = content(t); const box = t.getBoundingClientRect(); const cs = getComputedStyle(t);
      worst = Math.min(worst, Math.max(r.left, box.left + parseFloat(cs.paddingLeft)) - b.left, b.right - Math.min(r.right, box.right - parseFloat(cs.paddingRight)));
    }
    if (worst < 9.5) { fails.push('the text of a result is ' + r0(worst) + ' px from its button edge (10 at least)'); break; }
  }
  for (const e of card.querySelectorAll('.mu-sort, .mu-sortmenu button, .ws-back, .w-add')) {
    const b = e.getBoundingClientRect(); const t = content(e);
    if (b.width === 0 || t.width === 0) continue;
    if (t.left - b.left < 9.5 || b.right - t.right < 9.5) { fails.push('the label of ' + name(e) + ' "' + (e.textContent || '').trim().slice(0, 16) + '" is ' + r0(Math.min(t.left - b.left, b.right - t.right)) + ' px from the button edge (10 at least)'); break; }
  }
  for (const e of card.querySelectorAll('*')) {
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + name(e)); break; }
  }
  const menu = card.querySelector('.mu-sortmenu');
  if (menu) {
    const b = menu.getBoundingClientRect();
    if (b.left < c.left - 0.5 || b.right > c.right + 0.5 || b.top < c.top - 0.5 || b.bottom > c.bottom + 0.5) fails.push('the sort menu leaves the card');
    const opts = [...menu.querySelectorAll('[role="option"]')];
    if (opts.length !== 6) fails.push('the sort menu has ' + opts.length + ' choices (6)');
    if (opts.filter((o) => o.getAttribute('aria-selected') === 'true').length !== 1) fails.push('the sort menu does not mark the current order');
  }
  const sc = ws.querySelector('.ws-scroll')?.getBoundingClientRect();
  for (const e of card.querySelectorAll('.u-card-head *, .ws-bar *, .ws-head *, .ws-foot *')) { const b = e.getBoundingClientRect(); if (b.width && (b.left < c.left - 0.5 || b.right > c.right + 0.5)) { fails.push(name(e) + ' sticks out of the card'); break; } }
  const field = card.querySelector('.w-field')?.getBoundingClientRect();
  // The box sits under the card head, above the results: they start below its foot.
  if (sc && field && sc.top < field.bottom - 0.5) fails.push('the results run into the search box');
  return { ws: true, large, small, wide, menu: !!menu, items: items.length, fails };
}


/**
 * Runs in the page (it references nothing outside its own body). The open menu of a search row, the plus menu (`.w-pop`) or the
 * right-click menu (`.u-lib-menu`): it lies inside the 2560 by 720 stage, no fixed label is cut, all text is 16 px or more, and
 * the topmost thing at the centre of every tile and row that shows is inside the menu (nothing paints over it).
 */
function measureSearchMenu() {
  const fails = [];
  const menu = document.querySelector('.u-lib-menu') || document.querySelector('.w-pop');
  if (!menu) return { menu: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const kind = menu.classList.contains('u-lib-menu') ? 'right-click' : 'plus';
  const stage = (document.querySelector('.stage') || document.documentElement).getBoundingClientRect();
  const b = menu.getBoundingClientRect();
  if (b.left < stage.left - 0.5 || b.right > stage.right + 0.5 || b.top < stage.top - 0.5 || b.bottom > stage.bottom + 0.5) fails.push('the ' + kind + ' menu leaves the stage (' + r0(b.left) + ',' + r0(b.top) + ' to ' + r0(b.right) + ',' + r0(b.bottom) + ')');
  for (const e of menu.querySelectorAll('*')) {
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + String(e.className || e.tagName)); break; }
  }
  const fixed = [...menu.querySelectorAll('.w-pin-tile span, .w-pop-k, .u-lib-chooser-label, .u-lib-menu button[role="menuitem"] > span')].concat([...menu.querySelectorAll('.w-pop-row > span')].filter((e) => /^(Save to Watch list|New playlist)$/.test(e.textContent || '')));
  for (const e of fixed) {
    if (e.scrollWidth > e.clientWidth + 1 || e.getBoundingClientRect().right > b.right + 0.5) { fails.push('the label "' + (e.textContent || '').trim().slice(0, 24) + '" is cut'); break; }
  }
  const tiles = [...menu.querySelectorAll('.w-pin-tile')];
  if (kind === 'plus') {
    if (tiles.length !== 3) fails.push('the plus menu has ' + tiles.length + ' pin tiles (3)');
    for (const t of tiles) { const tb = t.getBoundingClientRect(); if (Math.abs(tb.height - 76) > 1.5) { fails.push('a pin tile is ' + r0(tb.height) + ' px tall (76)'); break; } }
    const lefts = new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().top)));
    if (lefts.size > 1) fails.push('the pin tiles are not on one row');
  }
  const scroller = menu.querySelector('.w-pop-rows');
  const sc = scroller ? scroller.getBoundingClientRect() : null;
  let probed = 0;
  for (const e of menu.querySelectorAll('[role="menuitem"]')) {
    const eb = e.getBoundingClientRect();
    if (eb.width === 0 || eb.height === 0) continue;
    const x = eb.left + eb.width / 2; const y = eb.top + eb.height / 2;
    // A row scrolled out of the list is not on show.
    if (sc && e.closest('.w-pop-rows') && (y < sc.top || y > sc.bottom)) continue;
    probed += 1;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !menu.contains(hit)) { fails.push('the topmost thing at the centre of "' + (e.textContent || '').trim().slice(0, 20) + '" is ' + (hit ? String(hit.className || hit.tagName) : 'nothing') + ', not the menu'); break; }
  }
  return { menu: true, kind, probed, tiles: tiles.length, small: !!document.querySelector('.ws-grid.small'), fails };
}

const Q = (extra = '') => `?${BASE}&wpaste=${encodeURIComponent('synthwave night drive')}${extra}`;
const variant = (name, click, extra = '') => ({ name: `Watch search, ${name}`, q: Q(extra), checks: ['.w-card'], click });
const menuVariant = (name, click, extra = '') => ({ name: `Watch search menu, ${name}`, q: Q(`&wpins=three${extra}`), checks: ['.w-card'], click });
const PLUSV = 'Watch search menu, plus open on a large picture';
const PLUSLV = 'Watch search menu, plus open on a small picture';
const CHOOSEV = 'Watch search menu, right-click chooser open';
const RIGHTV = 'Watch search menu, right-click actions open';
const LARGEV = 'Watch search, large';
const SMALLV = 'Watch search, small';
const WIDEV = 'Watch search, wide large';
const WIDESMALLV = 'Watch search, wide small';
const MENUV = 'Watch search, sort menu open';

export default {
  name: 'watch-search',
  gallery: {
    states: [
      state('large pictures', ['Results for', 'Sort: Best match', 'searches left today', 'Glass Harbor'], steps(WORDS, LARGE, 'is:.ws-grid.large')),
      state('small pictures', ['Results for', 'Sort: Best match', 'Glass Harbor', 'Mira Vale'], steps(WORDS, SMALL, 'is:.ws-grid.small')),
      { ...state('wide, large pictures', ['Results for', 'Playlists', 'Glass Harbor'], steps(WORDS, WIDE, 'is:.w-card.wide')), query: BASE.replace('&wmix=nothing', '&wmix=nochannel') },
      { ...state('wide, small pictures', ['Results for', 'Playlists', 'Glass Harbor'], steps(WORDS, WIDE, SMALL, 'is:.w-card.wide .ws-grid.small')), query: BASE.replace('&wmix=nothing', '&wmix=nochannel') },
      state('wide, no playlists', ['Results for', 'Glass Harbor'], steps(WORDS, WIDE, 'is:.w-card.wide .ws-shelves.solo')),
      state('sort menu open', ['Best match', 'Most viewed', 'Longest first', 'Shortest first', 'Channel, A to Z', 'Title, A to Z'], steps(WORDS, SMALL, SORT, 'is:.mu-sortmenu')),
      { ...state('plus menu open on a row', ['Pin to the left', 'Pin 1', 'Pin 2', 'Pin 3', 'Save to Watch list', 'New playlist'], steps(WORDS, LARGE, '.ws-item:nth-child(3) .ws-add', 'is:.w-pin-tiles')), query: `${BASE}&wpins=three` },
      { ...state('right-click chooser open on a row', ['Pin 1', 'Pin 2', 'Pin 3', 'in place of'], steps(WORDS, LARGE, 'ctx:.ws-item:nth-child(3) .ws-play', '.u-lib-pinrow', 'is:.u-lib-chooser')), query: `${BASE}&wpins=three` },
      state('sorted by most viewed, small', ['Sort: Views'], steps(WORDS, SMALL, SORT, MOST, 'is:.ws-grid.small')),
    ],
  },
  fit: {
    variants: [
      variant('large', LARGE),
      variant('small', SMALLX),
      variant('wide large', WIDEX),
      variant('wide small', steps(WIDEX, SMALLX)),
      variant('sort menu open', steps(SMALLX, SORT)),
      variant('small, long lengths', SMALLX, '&ytlen=long'),
      variant('wide small, long lengths', steps(WIDEX, SMALLX), '&ytlen=long'),
      menuVariant('plus open on a large picture', LARGE + ' >> .ws-item:nth-child(3) .ws-add'),
      menuVariant('plus open on a small picture', steps(SMALLX, '.ws-item:nth-child(3) .ws-add')),
      menuVariant('right-click actions open', 'ctx:.ws-item:nth-child(3) .ws-play'),
      menuVariant('right-click chooser open', steps('ctx:.ws-item:nth-child(3) .ws-play', '.u-lib-pinrow')),
    ],
    measurements: { watchBoxResults: measureWatchBox, watchSearch: measureWatchSearch, searchMenu: measureSearchMenu },
    rules: {
      watchBoxResults: watchBoxRule('watchBoxResults', 'results', (v) => v.name === LARGEV),
      searchMenu: (variant, results, emit) => {
        const m = results.searchMenu;
        if (!variant.name.startsWith('Watch search menu, ') || !m) return false;
        const fails = (m.fails || []).slice();
        if (!m.menu) fails.push('no menu opened');
        else {
          if (variant.name === PLUSV || variant.name === PLUSLV) { if (m.kind !== 'plus') fails.push('the plus did not open its menu'); }
          else if (m.kind !== 'right-click') fails.push('the right-click did not open its menu');
          if (m.small !== (variant.name === PLUSLV)) fails.push('the menu opened over ' + (m.small ? 'small' : 'large') + ' pictures');
          if (!m.probed) fails.push('no tile or row could be probed');
        }
        for (const f of fails) emit(`  FAIL watch search menu: ${f}`);
        if (fails.length) return true;
        emit(`  ok   watch search menu: ${m.kind} menu inside the stage, labels not cut, text 16 px or more, the topmost thing at the centre of each of ${m.probed} tiles and rows is the menu`);
        return false;
      },
      watchSearch: (variant, results, emit) => {
        const m = results.watchSearch;
        if (!variant.name.startsWith('Watch search, ') || !m) return false;
        const fails = m.fails.slice();
        if (!m.ws) fails.push('no search results were drawn (the read never finished)');
        else {
          const small = variant.name === MENUV || variant.name.includes('small');
          if (small ? !m.small : !m.large) fails.push('the ' + (small ? 'small' : 'large') + ' pictures did not open');
          if (variant.name.includes('wide') !== m.wide) fails.push(m.wide ? 'the wide panel opened by itself' : 'the wide panel did not open');
          if (variant.name === MENUV && !m.menu) fails.push('the sort menu did not open');
        }
        for (const f of fails) emit(`  FAIL watch search: ${f}`);
        if (fails.length) return true;
        emit(`  ok   watch search: the card is 630 px tall and ${m.wide ? 833 : 540} wide; whole 16:9 ${m.small ? 'small' : 'large'} pictures in their columns; the sort, size switch and wide button in the card head, labels at least 10 px inside their buttons, the sort menu inside the card, text 16 px or more`);
        return false;
      },
    },
    breaks: {
      'watchbox-moves-results': { css: '.w-card.own-tall > .w-field { margin-top: 14px !important; }', expect: /^ *FAIL watch box \(results\): the search box top is [\d.]+ px under the card top/m, appliesTo: (v) => v.name === LARGEV },
      'watchbox-results-gap': { css: '.ws-bar { margin-top: 2px !important; }', expect: /^ *FAIL watch box \(results\): the gap from the search box to the ws-bar is [\d.]+ px/m, appliesTo: (v) => v.name === LARGEV },
      'searchmenu-out': { css: '.w-pop { top: -500px !important; }', expect: /^ *FAIL watch search menu: the plus menu leaves the stage/m, appliesTo: (v) => v.name === PLUSV },
      'searchmenu-covered': { css: '.w-pop { z-index: -1 !important; } .ws-scroll, .ws-item { position: relative; z-index: 9; background: #000; }', expect: /^ *FAIL watch search menu: the topmost thing/m, appliesTo: (v) => v.name === PLUSV },
      'searchmenu-tile-label': { css: '.w-pin-tile span { width: 12px !important; overflow: hidden !important; display: block !important; }', expect: /^ *FAIL watch search menu: the label .* is cut/m, appliesTo: (v) => v.name === PLUSV },
      'watchsearch-card-height': { css: '.w-card.own-tall { height: 480px !important; }', expect: /^ *FAIL watch search: the card is [\d.]+ px tall/m, appliesTo: (v) => v.name === LARGEV },
      'watchsearch-one-column': { css: '.ws-grid { grid-template-columns: 1fr !important; }', expect: /^ *FAIL watch search: the large pictures have 1 columns/m, appliesTo: (v) => v.name === LARGEV },
      'watchsearch-small-columns': { css: '.ws-grid.small { --ws-cols: 2 !important; }', expect: /^ *FAIL watch search: the small pictures have 2 columns/m, appliesTo: (v) => v.name === SMALLV || v.name === WIDESMALLV },
      'watchsearch-cropped': { css: '.ws-grid .ws-thumb { aspect-ratio: auto !important; height: 100px !important; }', expect: /^ *FAIL watch search: a picture is [\d.]+ by [\d.]+ \(16:9\)/m, appliesTo: (v) => v.name === LARGEV },
      'watchsearch-no-pictures': { css: '.ws-grid .ws-thumb { display: none !important; }', expect: /^ *FAIL watch search: \d+ of \d+ videos have no picture/m, appliesTo: (v) => v.name === SMALLV },
      'watchsearch-hidden-tools': { css: '.ws-tools { visibility: hidden !important; }', expect: /^ *FAIL watch search: the control ".*" is hidden or covered/m, appliesTo: (v) => v.name === LARGEV },
      'watchsearch-not-wide': { css: '.w-card.wide { width: 700px !important; }', expect: /^ *FAIL watch search: the card is [\d.]+ px wide \(833\)/m, appliesTo: (v) => v.name === WIDEV },
      'watchsearch-wide-shift': { css: '.w-card.wide { margin-left: -200px !important; }', expect: /^ *FAIL watch search: the card ends at [\d.]+ \(2540\)/m, appliesTo: (v) => v.name === WIDEV },
      'watchsearch-tight-label': { css: '.ws-back { padding: 0 3px !important; }', expect: /^ *FAIL watch search: the label of .* is [\d.]+ px from the button edge/m, appliesTo: (v) => v.name === LARGEV },
      'watchsearch-text-edge': { css: '.ws-grid .ws-title, .ws-grid .ws-meta { padding: 0 !important; }', expect: /^ *FAIL watch search: the text of a result is [\d.-]+ px from its button edge/m, appliesTo: (v) => v.name === LARGEV },
      'watchsearch-time-gap': { css: '.ws-dur { bottom: auto !important; top: 30px !important; }', expect: /^ *FAIL watch search: the badge ".*" is [\d.-]+ px from the plus button frame/m, appliesTo: (v) => v.name === 'Watch search, small, long lengths' },
      'watchsearch-head-overlap': { css: '.w-card .u-card-head .u-k { min-width: 400px !important; }', expect: /^ *FAIL watch search: the head line (overlaps itself|reaches within 10 px of the card edge)/m, appliesTo: (v) => v.name === SMALLV },
      'watchsearch-menu-out': { css: '.ws-menu { top: 560px !important; }', expect: /^ *FAIL watch search: the sort menu leaves the card/m, appliesTo: (v) => v.name === MENUV },
    },
  },
};
