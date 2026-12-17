// The found playlist menu (approved mockup p-a): the plus of a playlist tile in the mixed search results, or of a tile on a
// channel page's Playlists tab, opens a menu in the Watch card with Save to Watch list, Pin under the clock and Open in
// Firefox. Fit variants for each tile, Save done (its check), all three pins taken (the place chooser), a full Watch list
// (pinned only, with its status line), and the channel page's first and last tiles; one browser measurement, its rule and a
// deliberate break for each check. Everything this area needs lives here.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&youtube=in&wlook=sky';
const Q = (extra = '') => `?${BASE}${extra.includes('wlist=') ? '' : '&wlist=three'}&wpaste=${encodeURIComponent('lofi beats')}&wchanpage=ok${extra}`;
const TILE1 = 'Watch playlist menu, first tile';
const TILE2 = 'Watch playlist menu, second tile';
const SAVED = 'Watch playlist menu, saved';
const CHOOSER = 'Watch playlist menu, all three pins taken';
const FULL = 'Watch playlist menu, full Watch list';
const PAGE1 = 'Watch playlist menu, channel page first row';
const PAGELAST = 'Watch playlist menu, channel page last row';
/** What each variant must show: the menu, Save's check, the place chooser's tiles, an error line. */
const WANT = {
  [TILE1]: {},
  [TILE2]: {},
  [SAVED]: { saved: true },
  [CHOOSER]: { tiles: 3 },
  [FULL]: { notice: true, pinned: true },
  [PAGE1]: { page: true },
  [PAGELAST]: { page: true },
};
// The results draw a few hundred milliseconds after the page is up, and fit-check has no wait step: each click step is
// repeated (steps run 300 ms apart) with a selector that stops matching once it has worked, so a late first try is made up
// for and a later one does nothing.
const x3 = (step) => [step, step, step].join(' >> ');
const steps = (...s) => s.join(' >> ');
const variant = (name, extra, click) => ({ name, q: Q(extra), checks: ['.w-card'], click });
const OPEN1 = x3('.wsp-item:not(.ytm-item):nth-child(1) .wsp-add[aria-expanded="false"]');
const OPEN2 = x3('.wsp-item:not(.ytm-item):nth-child(2) .wsp-add[aria-expanded="false"]');
const SAVE = x3('.wpm > .wpm-row:nth-child(1):not(.has)');
const PIN = x3('.wpm > .wpm-row:nth-child(2):not(.has):not([aria-expanded])');
// The channel page needs the results, then the page, then the playlists read: each round tries every step, each guarded so it
// works once (the page opens once, the tab is chosen once, the plus opens the menu once), and the page variants are read at
// 5.5 s (`late`) so the last round has run.
const rounds = (n, ...s) => Array.from({ length: n }, () => s.join(' >> ')).join(' >> ');
const OPENPAGE = 'body:not(:has(.wcp)) .wsc-open';
const LISTSTAB = '#wcp-tab-playlists[aria-selected="false"]';

/**
 * Runs in the page (it references nothing outside its own body). The Watch card with a found playlist menu open: the
 * menu inside the card and the 2560 by 720 stage, clear of the plus that opened it (below it or above it), with the focus
 * on its first row (the first pin tile while the chooser shows); every row and tile 32 px each way and topmost at its
 * centre; no text clipped and none under 16 px; no button inside a button; every plus 32 px each way inside its tile or row.
 */
function measureMenu() {
  const fails = [];
  const card = document.querySelector('.w-card');
  if (!card) return { card: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName).split(' ')[0];
  const inside = (b, o) => b.left >= o.left - 0.5 && b.right <= o.right + 0.5 && b.top >= o.top - 0.5 && b.bottom <= o.bottom + 0.5;
  const meet = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const c = card.getBoundingClientRect();
  const page = !!card.querySelector('.wcp');
  for (const add of card.querySelectorAll('.wsp-add, .wcp-add')) {
    const b = add.getBoundingClientRect();
    if (b.width < 31.5 || b.height < 31.5) fails.push('the plus ' + (add.classList.contains('wcp-add') ? 'wcp-add' : 'wsp-add') + ' is ' + r0(b.width) + ' by ' + r0(b.height));
    const item = add.closest('li');
    if (item && !inside(b, item.getBoundingClientRect())) fails.push('a plus leaves its ' + (page ? 'row' : 'tile'));
    if (add.parentElement && add.parentElement.closest('button')) fails.push('a plus is inside a button');
  }
  const menu = document.querySelector('.wpm');
  if (!menu) return { card: true, page, menu: false, fails };
  const m = menu.getBoundingClientRect();
  if (!inside(m, c)) fails.push('the menu leaves the card (' + [m.left - c.left, m.top - c.top, m.right - c.left, m.bottom - c.top].map(Math.round).join(', ') + ' in a ' + Math.round(c.width) + ' by ' + Math.round(c.height) + ' card)');
  if (m.left < -0.5 || m.top < -0.5 || m.right > 2560.5 || m.bottom > 720.5) fails.push('the menu leaves the stage');
  const anchor = card.querySelector('.wsp-add[aria-expanded="true"], .wcp-add[aria-expanded="true"]');
  if (!anchor) fails.push('no plus is marked open');
  else if (meet(anchor.getBoundingClientRect(), m)) fails.push('the menu covers the plus that opened it');
  const items = [...menu.querySelectorAll('[role="menuitem"]')];
  const tiles = items.filter((e) => e.classList.contains('w-pin-tile'));
  for (const e of items) {
    const b = e.getBoundingClientRect();
    if (b.width < 31.5 || b.height < 31.5) fails.push('menu item ' + name(e) + ' is ' + r0(b.width) + ' by ' + r0(b.height));
    if (!inside(b, m)) fails.push('menu item ' + name(e) + ' leaves the menu');
    if (e.querySelector('button')) fails.push('a button inside menu item ' + name(e));
    const hit = document.elementFromPoint(Math.round((b.left + b.right) / 2), Math.round((b.top + b.bottom) / 2));
    if (!hit || !e.contains(hit)) fails.push('the topmost thing at the centre of ' + name(e) + ' is ' + (hit ? name(hit) : 'nothing'));
    for (const t of e.querySelectorAll('.wpm-text > *')) {
      const tb = t.getBoundingClientRect();
      if (t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 1 || !inside(tb, b)) fails.push('the text "' + (t.textContent || '').slice(0, 24) + '" is clipped or leaves its row');
    }
  }
  for (const t of menu.querySelectorAll('*')) {
    if (!t.childNodes.length || ![...t.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const size = parseFloat(getComputedStyle(t).fontSize);
    if (size < 15.95) fails.push('text under 16 px in ' + name(t) + ' (' + size + ')');
  }
  const active = document.activeElement;
  const first = tiles.length ? tiles[0] : items[0];
  if (active !== first) fails.push('the focus is on ' + (active ? name(active) : 'nothing') + ', not the ' + (tiles.length ? 'first pin tile' : 'first row'));
  // Save's check counts only when it is drawn (a check that takes no room is not seen).
  const check = menu.querySelector('.wpm-row:nth-child(1).has .w-pop-check');
  const saved = !!check && check.getBoundingClientRect().width > 0;
  const errEl = menu.querySelector('.w-err');
  const noteEl = menu.querySelector('.wpm-note');
  for (const [el, what] of [[errEl, 'error'], [noteEl, 'status']]) {
    if (!el) continue;
    const eb = el.getBoundingClientRect();
    if (!inside(eb, m) || el.scrollHeight > el.clientHeight + 1) fails.push('the ' + what + ' line is cut');
  }
  if (noteEl && noteEl.getAttribute('role') !== 'status') fails.push('the status line is not role=status');
  const pinCheck = menu.querySelector('.wpm-row:nth-of-type(2).has .w-pop-check');
  const pinned = !!pinCheck && pinCheck.getBoundingClientRect().width > 0;
  return { card: true, page, menu: true, rows: items.length - tiles.length, tiles: tiles.length, saved, pinned, error: errEl ? errEl.textContent : '', notice: noteEl ? noteEl.textContent : '', size: [Math.round(m.width), Math.round(m.height)], fails };
}

export default {
  name: 'watch-playlist-menu',
  fit: {
    variants: [
      variant(TILE1, '', OPEN1),
      variant(TILE2, '', OPEN2),
      variant(SAVED, '', steps(OPEN1, SAVE)),
      variant(CHOOSER, '&wpins=three', steps(OPEN1, PIN)),
      variant(FULL, '&wlist=full&wpins=none', steps(OPEN1, PIN)),
      variant(PAGE1, '&late=1', rounds(5, OPENPAGE, LISTSTAB, 'body:not(:has(.wpm)) .wcp-item:nth-child(1) .wcp-add')),
      // The scroll goes to the foot (a second scroll to the same place moves nothing, so it never closes the open menu).
      variant(PAGELAST, '&late=1', rounds(4, OPENPAGE, LISTSTAB, 'scroll:.wcp-scroll=2000', 'body:not(:has(.wpm)) .wcp-item:last-child .wcp-add')),
    ],
    measurements: { playlistMenu: measureMenu },
    rules: {
      playlistMenu: (variant, results, emit) => {
        const want = WANT[variant.name];
        const m = results.playlistMenu;
        if (!want || !m) return false;
        const fails = (m.fails || []).slice();
        if (!m.card) fails.push('no Watch card');
        else if (!m.menu) fails.push('the menu did not open');
        else {
          if (m.rows !== 3) fails.push(m.rows + ' rows (3: Save, Pin, Open)');
          if (want.page && !m.page) fails.push('the channel page is not open');
          if (!want.page && m.page) fails.push('the channel page opened on the results');
          if (want.saved && !m.saved) fails.push('Save shows no check after saving');
          if (!want.saved && m.saved) fails.push('Save shows a check before saving');
          if ((want.tiles || 0) !== m.tiles) fails.push(m.tiles + ' pin tiles show (' + (want.tiles || 0) + ')');
          if (want.notice && !/Pinned only/.test(m.notice)) fails.push('no "Pinned only" status after pinning with a full list (' + (m.notice || 'none') + ')');
          if (!want.notice && m.notice) fails.push('a status line: ' + m.notice);
          if (want.pinned && !m.pinned) fails.push('Pin shows no check after pinning');
          if (m.error) fails.push('an error line: ' + m.error);
        }
        for (const f of fails) emit(`  FAIL watch playlist menu: ${f}`);
        if (fails.length) return true;
        emit(`  ok   watch playlist menu: ${m.size[0]} by ${m.size[1]} inside the card and the stage, clear of its plus, focus on its first ${m.tiles ? 'pin tile' : 'row'}; ${m.rows} rows${m.tiles ? ' and ' + m.tiles + ' pin tiles' : ''} 32 px or more and topmost, no text cut or under 16 px${m.saved ? ', Save checked' : ''}${m.pinned ? ', Pin checked' : ''}${m.notice ? ', the status line whole' : ''}`);
        return false;
      },
    },
    breaks: {
      'plmenu-out-card': { css: '.wpm { margin-left: 200px !important; }', expect: /^ *FAIL watch playlist menu: the menu leaves the card/m, appliesTo: (v) => v.name === TILE2 },
      'plmenu-page-out': { css: '.wpm { margin-top: 420px !important; }', expect: /^ *FAIL watch playlist menu: the menu leaves the (card|stage)/m, appliesTo: (v) => v.name === PAGE1 },
      'plmenu-covers-plus': { css: '.wpm { margin-top: -40px !important; }', expect: /^ *FAIL watch playlist menu: the menu covers the plus/m, appliesTo: (v) => v.name === TILE1 },
      'plmenu-small-text': { css: '.wpm-text span { font-size: 13px !important; }', expect: /^ *FAIL watch playlist menu: text under 16 px/m, appliesTo: (v) => v.name === TILE1 },
      'plmenu-small-row': { css: '.wpm-row { min-height: 0 !important; height: 24px !important; padding: 0 !important; overflow: hidden !important; }', expect: /^ *FAIL watch playlist menu: menu item wpm-row is [\d.]+ by [\d.]+/m, appliesTo: (v) => v.name === SAVED },
      'plmenu-clipped': { css: '.wpm-text span { white-space: nowrap !important; overflow: hidden !important; }', expect: /^ *FAIL watch playlist menu: the text ".*" is clipped/m, appliesTo: (v) => v.name === TILE1 },
      'plmenu-tiles-out': { css: '.wpm-tiles { translate: 400px 0 !important; }', expect: /^ *FAIL watch playlist menu: menu item w-pin-tile leaves the menu/m, appliesTo: (v) => v.name === CHOOSER },
      'plmenu-no-check': { css: '.wpm .w-pop-check { display: none !important; }', expect: /^ *FAIL watch playlist menu: Save shows no check/m, appliesTo: (v) => v.name === SAVED },
      'plmenu-note-cut': { css: '.wpm-note { height: 12px !important; overflow: hidden !important; }', expect: /^ *FAIL watch playlist menu: the status line is cut/m, appliesTo: (v) => v.name === FULL },
      'plmenu-no-pin-check': { css: '.wpm-row:nth-of-type(2) .w-pop-check { display: none !important; }', expect: /^ *FAIL watch playlist menu: Pin shows no check/m, appliesTo: (v) => v.name === FULL },
      'plmenu-small-plus': { css: '.wcp-add { width: 24px !important; height: 24px !important; }', expect: /^ *FAIL watch playlist menu: the plus wcp-add is [\d.]+ by [\d.]+/m, appliesTo: (v) => v.name === PAGELAST },
      'plmenu-covered': { css: '.wpm::after { content: ""; position: absolute; inset: 0; }', expect: /^ *FAIL watch playlist menu: the topmost thing at the centre of/m, appliesTo: (v) => v.name === TILE2 },
    },
  },
};
