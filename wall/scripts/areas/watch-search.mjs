import { measureWatchBox, watchBoxRule } from '../lib/watch-box.mjs';
// Search from the Watch card (approved mockup A): a words search in the paste box grows the card tall and shows the
// results as a two column grid or a list of rows, with a sort button and its menu. Gallery states for the grid, the list
// and the sort menu open (each ends with an is: check), and fit variants with one browser measurement, its rule and a
// deliberate break for each rule. The mock answers with videos only (wmix=nothing); the channel card and playlist tiles
// of a mixed answer are checked in watch-mixed-search.mjs. Everything this area needs lives here.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&youtube=in&wlist=three&wlook=sky&wmix=nothing';
const WORDS = 'type:.w-paste=synthwave night drive >> .w-add';
const GRID = '.ws-seg button:nth-child(1)';
const LIST = '.ws-seg button:nth-child(2)';
const SORT = '.mu-sort';
const MOST = '.mu-sortmenu button:nth-child(2)';
const steps = (...s) => s.join(' >> ');
// Fit variants click the list switch up to three times, 300 ms apart, and the selector stops matching once the list is
// on, so a click that fires before the results draw (a busy machine) is tried again and a later one does nothing.
const LISTX = steps(...Array(3).fill(`${LIST}:not(.on)`));
const state = (name, expect, actions) => ({ screen: 'unwind', name: `watch search: ${name}`, query: BASE, custom: true, expect, actions });

/**
 * Runs in the page (it references nothing outside its own body). The Watch card while a search shows: the tall card
 * (630 px), the header line (the words and the back button), the VIDEOS line (heading, sort, grid or list switch), the
 * results, and the foot line. Grid: two
 * columns with 100 px pictures; list: 56 px rows with an 80 by 45 picture and the views and lengths right aligned.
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
  const grid = !!ws.querySelector('.ws-grid');
  const list = !!ws.querySelector('.ws-list');
  const spread = (a) => (a.length ? Math.max(...a) - Math.min(...a) : 0);
  if (grid) {
    const lefts = new Set(items.map((e) => Math.round(e.getBoundingClientRect().left)));
    if (lefts.size !== 2) fails.push('the grid has ' + lefts.size + ' columns (2)');
    for (const t of ws.querySelectorAll('.ws-grid .ws-thumb')) { const b = t.getBoundingClientRect(); if (b.height < 99 || b.height > 101) { fails.push('a grid picture is ' + r0(b.height) + ' px tall (100)'); break; } }
    for (const t of ws.querySelectorAll('.ws-title')) { const b = t.getBoundingClientRect(); if (b.height > 21) { fails.push('a grid title is more than one line'); break; } }
    if (!ws.querySelector('.ws-dur')) fails.push('no duration badge on the pictures');
  }
  if (list) {
    for (const e of items) { const b = e.getBoundingClientRect(); if (Math.abs(b.height - 56) > 1.5) { fails.push('a list row is ' + r0(b.height) + ' px tall (56)'); break; } }
    for (const t of ws.querySelectorAll('.ws-list .ws-thumb')) { const b = t.getBoundingClientRect(); if (Math.abs(b.width - 80) > 1 || Math.abs(b.height - 45) > 1) { fails.push('a list picture is ' + r0(b.width) + ' by ' + r0(b.height) + ' (80 by 45)'); break; } }
    const rights = (sel) => items.map((e) => e.querySelector(sel)).filter((e) => e && e.textContent).map((e) => content(e).right);
    if (spread(rights('.ws-views')) > 1) fails.push('the views are not right aligned');
    if (spread(rights('.ws-len')) > 1) fails.push('the lengths are not right aligned');
    if (getComputedStyle(ws.querySelector('.ws-len')).fontVariantNumeric.indexOf('tabular-nums') < 0) fails.push('the lengths do not use tabular numbers');
    for (const e of items) { const v = e.querySelector('.ws-views'); const l = e.querySelector('.ws-len'); if (v && l && v.textContent && content(v).right > content(l).left - 1) { fails.push('the views run into the length'); break; } }
  }
  // The plus button's frame (shown on hover, focus and while its menu is open: forced here, its place never moves) keeps
  // 8 px clear of the length text, and the views and length texts are never cut.
  const force = document.createElement('style');
  force.textContent = '.ws-item > .ws-add { opacity: 1 !important; background: rgba(53, 230, 234, 0.2) !important; }';
  document.head.appendChild(force);
  for (const e of items) {
    const add = e.querySelector('.ws-add')?.getBoundingClientRect();
    if (!add || !add.width) continue;
    for (const sel of ['.ws-views', '.ws-len']) {
      const t = e.querySelector(sel);
      if (t && t.scrollWidth > t.clientWidth + 0.5) { fails.push('the ' + sel.slice(4) + ' text "' + t.textContent + '" is cut (' + t.scrollWidth + ' px in ' + t.clientWidth + ')'); break; }
    }
    const len = e.querySelector('.ws-len');
    if (len && len.textContent) { const gap = add.left - content(len).right; if (gap < 7.5) { fails.push('the length "' + len.textContent + '" is ' + r0(gap) + ' px from the plus button frame (8 at least)'); break; } }
    const dur = e.querySelector('.ws-dur');
    if (dur) { const d = dur.getBoundingClientRect(); const gap = Math.max(d.top - add.bottom, add.left - d.right); if (gap < 7.5) { fails.push('the badge "' + dur.textContent + '" is ' + r0(gap) + ' px from the plus button frame (8 at least)'); break; } }
  }
  force.remove();
  for (const sel of ['.ws-bar .ws-n', '.ws-bar .ws-back', '.ws-head .ws-h', '.ws-head .mu-sort', '.ws-head .ws-seg', '.ws-scroll', '.ws-foot']) if (!ws.querySelector(sel)) fails.push('the results hold no ' + sel);
  for (const [line, parts] of [['.ws-bar', ['.ws-n', '.ws-back']], ['.ws-head', ['.ws-h', '.mu-sort', '.ws-seg']]]) {
    const a = parts.map((s) => ws.querySelector(line + ' ' + s)?.getBoundingClientRect()).filter(Boolean);
    for (let i = 1; i < a.length; i += 1) if (a[i].left < a[i - 1].right - 0.5) { fails.push('the ' + (line === '.ws-bar' ? 'header' : 'VIDEOS') + ' line overlaps itself'); break; }
    if (a.length && a[a.length - 1].right > c.right - 10) fails.push('the ' + (line === '.ws-bar' ? 'header' : 'VIDEOS') + ' line reaches within 10 px of the card edge');
  }
  const sortText = ws.querySelector('.mu-sort')?.textContent || '';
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
    for (const t of btn.querySelectorAll('.ws-title, .ws-meta, .ws-views, .ws-len')) {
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
  const menu = ws.querySelector('.mu-sortmenu');
  if (menu) {
    const b = menu.getBoundingClientRect();
    if (b.left < c.left - 0.5 || b.right > c.right + 0.5 || b.top < c.top - 0.5 || b.bottom > c.bottom + 0.5) fails.push('the sort menu leaves the card');
    const opts = [...menu.querySelectorAll('[role="option"]')];
    if (opts.length !== 6) fails.push('the sort menu has ' + opts.length + ' choices (6)');
    if (opts.filter((o) => o.getAttribute('aria-selected') === 'true').length !== 1) fails.push('the sort menu does not mark the current order');
  }
  const sc = ws.querySelector('.ws-scroll')?.getBoundingClientRect();
  for (const e of ws.querySelectorAll('.ws-bar *, .ws-head *, .ws-foot *')) { const b = e.getBoundingClientRect(); if (b.width && (b.left < c.left - 0.5 || b.right > c.right + 0.5)) { fails.push(name(e) + ' sticks out of the card'); break; } }
  const field = card.querySelector('.w-field')?.getBoundingClientRect();
  // The box sits under the card head, above the results: they start below its foot.
  if (sc && field && sc.top < field.bottom - 0.5) fails.push('the results run into the search box');
  return { ws: true, grid, list, menu: !!menu, items: items.length, fails };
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
  return { menu: true, kind, probed, tiles: tiles.length, fails };
}

const Q = (extra = '') => `?${BASE}&wpaste=${encodeURIComponent('synthwave night drive')}${extra}`;
const variant = (name, click, extra = '') => ({ name: `Watch search, ${name}`, q: Q(extra), checks: ['.w-card'], click });
const menuVariant = (name, click, extra = '') => ({ name: `Watch search menu, ${name}`, q: Q(`&wpins=three${extra}`), checks: ['.w-card'], click });
const PLUSV = 'Watch search menu, plus open on a grid row';
const PLUSLV = 'Watch search menu, plus open on a list row';
const CHOOSEV = 'Watch search menu, right-click chooser open';
const RIGHTV = 'Watch search menu, right-click actions open';
const GRIDV = 'Watch search, grid';
const LISTV = 'Watch search, list';
const MENUV = 'Watch search, sort menu open';

export default {
  name: 'watch-search',
  gallery: {
    states: [
      state('grid', ['Results for', 'Sort: Best match', 'searches left today', 'Glass Harbor'], steps(WORDS, GRID, 'is:.ws-grid')),
      state('list', ['Results for', 'Sort: Best match', 'Glass Harbor', 'Mira Vale'], steps(WORDS, LIST, 'is:.ws-list')),
      state('sort menu open', ['Best match', 'Most viewed', 'Longest first', 'Shortest first', 'Channel, A to Z', 'Title, A to Z'], steps(WORDS, LIST, SORT, 'is:.mu-sortmenu')),
      { ...state('plus menu open on a row', ['Pin to the left', 'Pin 1', 'Pin 2', 'Pin 3', 'Save to Watch list', 'New playlist'], steps(WORDS, GRID, '.ws-item:nth-child(3) .ws-add', 'is:.w-pin-tiles')), query: `${BASE}&wpins=three` },
      { ...state('right-click chooser open on a row', ['Pin 1', 'Pin 2', 'Pin 3', 'in place of'], steps(WORDS, GRID, 'ctx:.ws-item:nth-child(3) .ws-play', '.u-lib-pinrow', 'is:.u-lib-chooser')), query: `${BASE}&wpins=three` },
      state('sorted by most viewed, list', ['Sort: Views'], steps(WORDS, LIST, SORT, MOST, 'is:.ws-list')),
    ],
  },
  fit: {
    variants: [
      variant('grid', GRID),
      variant('list', LISTX),
      variant('sort menu open', steps(LISTX, SORT)),
      variant('list, long lengths', LISTX, '&ytlen=long'),
      variant('grid, long lengths', GRID, '&ytlen=long'),
      menuVariant('plus open on a grid row', GRID + ' >> .ws-item:nth-child(3) .ws-add'),
      menuVariant('plus open on a list row', steps(LISTX, '.ws-item:nth-child(3) .ws-add')),
      menuVariant('right-click actions open', 'ctx:.ws-item:nth-child(3) .ws-play'),
      menuVariant('right-click chooser open', steps('ctx:.ws-item:nth-child(3) .ws-play', '.u-lib-pinrow')),
    ],
    measurements: { watchBoxResults: measureWatchBox, watchSearch: measureWatchSearch, searchMenu: measureSearchMenu },
    rules: {
      watchBoxResults: watchBoxRule('watchBoxResults', 'results', (v) => v.name === GRIDV),
      searchMenu: (variant, results, emit) => {
        const m = results.searchMenu;
        if (!variant.name.startsWith('Watch search menu, ') || !m) return false;
        const fails = (m.fails || []).slice();
        if (!m.menu) fails.push('no menu opened');
        else {
          if (variant.name === PLUSV || variant.name === PLUSLV) { if (m.kind !== 'plus') fails.push('the plus did not open its menu'); }
          else if (m.kind !== 'right-click') fails.push('the right-click did not open its menu');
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
          if (variant.name.startsWith(GRIDV) && !m.grid) fails.push('the grid view did not open');
          if (!variant.name.startsWith(GRIDV) && !m.list) fails.push('the list view did not open');
          if (variant.name === MENUV && !m.menu) fails.push('the sort menu did not open');
        }
        for (const f of fails) emit(`  FAIL watch search: ${f}`);
        if (fails.length) return true;
        emit('  ok   watch search: the card is 630 px tall; two grid columns with 100 px pictures or 56 px list rows with 80 by 45 pictures and aligned views and lengths; the header and VIDEOS lines, labels at least 10 px inside their buttons, the sort menu inside the card, text 16 px or more');
        return false;
      },
    },
    breaks: {
      'watchbox-moves-results': { css: '.w-card.own-tall > .w-field { margin-top: 14px !important; }', expect: /^ *FAIL watch box \(results\): the search box top is [\d.]+ px under the card top/m, appliesTo: (v) => v.name === GRIDV },
      'watchbox-results-gap': { css: '.ws-bar { margin-top: 2px !important; }', expect: /^ *FAIL watch box \(results\): the gap from the search box to the ws-bar is [\d.]+ px/m, appliesTo: (v) => v.name === GRIDV },
      'searchmenu-out': { css: '.w-pop { top: -500px !important; }', expect: /^ *FAIL watch search menu: the plus menu leaves the stage/m, appliesTo: (v) => v.name === PLUSV },
      'searchmenu-covered': { css: '.w-pop { z-index: -1 !important; } .ws-scroll, .ws-item { position: relative; z-index: 9; background: #000; }', expect: /^ *FAIL watch search menu: the topmost thing/m, appliesTo: (v) => v.name === PLUSV },
      'searchmenu-tile-label': { css: '.w-pin-tile span { width: 12px !important; overflow: hidden !important; display: block !important; }', expect: /^ *FAIL watch search menu: the label .* is cut/m, appliesTo: (v) => v.name === PLUSV },
      'watchsearch-card-height': { css: '.w-card.own-tall { height: 480px !important; }', expect: /^ *FAIL watch search: the card is [\d.]+ px tall/m, appliesTo: (v) => v.name === GRIDV },
      'watchsearch-one-column': { css: '.ws-grid { grid-template-columns: 1fr !important; }', expect: /^ *FAIL watch search: the grid has 1 columns/m, appliesTo: (v) => v.name === GRIDV },
      'watchsearch-row-height': { css: '.ws-list .ws-item { height: 44px !important; }', expect: /^ *FAIL watch search: a list row is /m, appliesTo: (v) => v.name === LISTV },
      'watchsearch-views-left': { css: '.ws-views { text-align: left !important; }', expect: /^ *FAIL watch search: the views are not right aligned/m, appliesTo: (v) => v.name === LISTV },
      'watchsearch-tight-label': { css: '.ws-back { padding: 0 3px !important; }', expect: /^ *FAIL watch search: the label of .* is [\d.]+ px from the button edge/m, appliesTo: (v) => v.name === GRIDV },
      'watchsearch-text-edge': { css: '.ws-grid .ws-title, .ws-grid .ws-meta { padding: 0 !important; }', expect: /^ *FAIL watch search: the text of a result is [\d.-]+ px from its button edge/m, appliesTo: (v) => v.name === GRIDV },
      'watchsearch-time-gap': { css: '.ws-list .ws-play { padding-right: 42px !important; } .ws-len { width: 66px !important; font-variant-numeric: normal !important; }', expect: /^ *FAIL watch search: the length ".*" is [\d.-]+ px from the plus button frame/m, appliesTo: (v) => v.name === 'Watch search, list, long lengths' },
      'watchsearch-head-overlap': { css: '.ws-head .ws-h { min-width: 300px !important; }', expect: /^ *FAIL watch search: the VIDEOS line (overlaps itself|reaches within 10 px of the card edge)/m, appliesTo: (v) => v.name === LISTV },
      'watchsearch-menu-out': { css: '.ws-menu { top: 560px !important; }', expect: /^ *FAIL watch search: the sort menu leaves the card/m, appliesTo: (v) => v.name === MENUV },
    },
  },
};
