// The Library's one search box (approved pictures "one big panel"): typed words narrow the saved items, a row under them asks YouTube,
// and the results stand in one list that scrolls down: SAVED, then ON YOUTUBE with its sections. The empty box offers the history under it.
// Gallery states for the panel's search and history; fit variants with one browser measurement each for the search and the
// history, their rules, and a deliberate break for each check. Everything this area needs lives here.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&youtube=in&wlook=sky&wlist=many&whist=34&wsearch=7';
const steps = (...s) => s.join(' >> ');
const OPEN = '.w-openlib';
const LIST = '.lib-mode button:nth-child(1)';
const SMALL = '.lib-mode button:nth-child(2)';
const LARGE = '.lib-mode button:nth-child(3)';
const TYPE = 'type:.lib-filter=synthwave';
const NONE = 'type:.lib-filter=zebra crossing';
const ASK = '.lib-ask';
/** A step that waits for the one before it: pressed again until it took. */
const thrice = (s) => steps(s, s, s);
const PLAYED = '#wh-tab-played';

const state = (name, expect, actions, extra = '') => ({ screen: 'unwind', name: `watch library: ${name}`, query: BASE + extra, custom: true, expect, actions });
const variant = (name, click, extra = '') => ({ name: `Library search, ${name}`, q: `?${BASE}${extra}`, checks: ['.lib'], click, still: true, late: true });
const hist = (name, click, extra = '') => ({ name: `Library history, ${name}`, q: `?${BASE}${extra}`, checks: ['.lib'], click, still: true, late: true });

/** What each variant must show: the view, the sections in order, the saved rows, and how many rows YouTube gave. */
const ALL = ['Saved', 'On YouTube', 'Playlists', 'YouTube Music', 'Channel'];
const PILLS = ['12 videos', '4 playlists', '4 YouTube Music', '1 channel'];
const WANT = {
  'typed, large': { mode: 'large', secs: [], saved: 6, found: 0, ask: true, pills: [] },
  'typed, list': { mode: 'list', secs: [], saved: 6, found: 0, ask: true, pills: [] },
  'typed, no match': { mode: 'large', secs: [], saved: 0, found: 0, ask: true, pills: [] },
  large: { mode: 'large', secs: ALL, saved: 4, found: 20, pills: PILLS },
  small: { mode: 'small', secs: ALL, saved: 4, found: 20, pills: PILLS },
  list: { mode: 'list', secs: ALL, saved: 4, found: 20, pills: PILLS },
  'all saved': { mode: 'large', secs: ALL, saved: 6, found: 20, pills: PILLS },
  'nothing saved matches': { mode: 'large', secs: ALL.slice(1), saved: 0, found: 20, pills: PILLS },
  'videos only': { mode: 'large', secs: ['Saved', 'On YouTube', 'YouTube Music'], saved: 4, found: 16, pills: ['12 videos', '4 YouTube Music'] },
  'from the card': { mode: 'large', secs: ALL, saved: 4, found: 20, pills: PILLS },
  'one playing': { mode: 'large', secs: ALL, saved: 4, found: 20, pills: PILLS, on: 1 },
  'sort menu open': { mode: 'large', secs: ALL, saved: 4, found: 20, pills: PILLS, menu: true },
  'scrolled, large': { mode: 'large', secs: ALL, saved: 4, found: 20, pills: PILLS, moved: true },
  'scrolled, small': { mode: 'small', secs: ALL, saved: 4, found: 20, pills: PILLS, moved: true },
  'scrolled to the end': { mode: 'large', secs: ALL, saved: 4, found: 20, pills: PILLS, moved: true },
};

/**
 * Runs in the page (it references nothing outside its own body). The Library while words are typed or searched: the panel's size and its head on
 * one line; one list with no sideways scroll, four equal tiles or two rows across, none over another; every text 16 px or more, every button 32 px
 * each way (the picture size switch counts as one, 34 px tall as in the card), nothing past the list's edges; a row's texts clear of its buttons; at rest no row is cut by the top edge, and the foot fades
 * only over what goes on below; the ring of what plays is drawn inside its tile.
 */
function measureLibrarySearch() {
  const fails = [];
  const lib = document.querySelector('.lib');
  const grid = lib && lib.querySelector('.lib-grid');
  if (!lib || !grid) return { lib: false, fails };
  // Headless --dump-dom draws too few frames for a scroll to end by itself: the end is told to the app, and its own slide to the row's top is taken at once.
  const slide = Element.prototype.scrollTo;
  Element.prototype.scrollTo = function (to) { this.scrollTop = to.top; };
  for (const type of ['scroll', 'scrollend']) grid?.dispatchEvent(new Event(type));
  Element.prototype.scrollTo = slide;
  const r0 = (n) => Math.round(n * 10) / 10;
  const box = (e) => e.getBoundingClientRect();
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName).split(' ')[0];
  const words = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
  const p = box(lib);
  if (Math.abs(p.width - 1220) > 1.5 || Math.abs(p.height - 630) > 1.5) fails.push('the panel is ' + r0(p.width) + ' by ' + r0(p.height) + ' (1220 by 630)');
  const head = ['.lib-title', '.lib-field', '.lib-sort', '.lib-mode', '.lib-count', '.lib-close'].map((s) => lib.querySelector(s)).filter(Boolean).map(box);
  if (head.length !== 6) fails.push('the head has ' + head.length + ' parts (6)');
  for (let i = 1; i < head.length; i += 1) if (head[i].left < head[i - 1].right - 0.5) { fails.push('the head line overlaps itself'); break; }
  const g = box(grid);
  if (g.right > p.right - 15.5 || g.bottom > p.bottom - 0.5) fails.push('the list leaves the panel');
  if (grid.scrollWidth > grid.clientWidth + 1) fails.push('the list scrolls sideways (' + grid.scrollWidth + ' px in ' + grid.clientWidth + ')');
  const mode = ['large', 'small', 'list'].find((m) => grid.classList.contains('m-' + m)) || '';
  const lis = [...grid.children].map((e) => ({ e, b: box(e) })).filter((x) => x.b.height > 0);
  const rows = lis.filter((x) => x.e.classList.contains('w-item'));
  const cols = new Set(rows.map((x) => Math.round(x.b.left))).size;
  const wantCols = mode === 'large' ? 4 : 2;
  if (rows.length && cols !== wantCols) fails.push('the rows stand in ' + cols + ' columns (' + wantCols + ')');
  const tall = rows.map((x) => x.b.height);
  if (rows.length && Math.max(...tall) - Math.min(...tall) > 1) fails.push('the rows are ' + r0(Math.min(...tall)) + ' to ' + r0(Math.max(...tall)) + ' px tall (all the same)');
  over: for (let i = 0; i < lis.length; i += 1) {
    for (let j = i + 1; j < lis.length; j += 1) {
      const a = lis[i].b; const b = lis[j].b;
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1) { fails.push('a ' + name(lis[i].e) + ' lies over a ' + name(lis[j].e)); break over; }
    }
  }
  for (const x of lis) for (const e of [x.e, ...x.e.querySelectorAll('*')]) {
    const b = box(e);
    if (b.width && !e.closest('.mu-sortmenu') && (b.left < g.left - 0.5 || b.right > g.right + 0.5) && !e.closest('.rn, .w-label')) { fails.push('a ' + name(e) + ' sticks out of the list'); break; }
  }
  for (const e of lib.querySelectorAll('*')) {
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + name(e)); break; }
  }
  for (const e of lib.querySelectorAll('button, input')) {
    const b = box(e);
    if (b.width && !e.matches('.w-modecell') && (b.width < 31.5 || b.height < 31.5)) { fails.push('control ' + name(e) + ' is ' + r0(b.width) + ' by ' + r0(b.height) + ' (32 at least)'); break; }
  }
  // A found row in the two row views: its texts end before its buttons; its channel button lies on no other text and no button.
  for (const x of rows.filter((y) => y.e.classList.contains('lib-found'))) {
    const acts = [...x.e.querySelectorAll('.w-mini, .w-songsbtn')].map(box).filter((b) => b.width);
    const by = x.e.querySelector('.lib-by');
    const texts = mode === 'large' ? [] : [...x.e.querySelectorAll('.w-count')].map(words);
    if (by) texts.push(box(by));
    if (acts.length === 0) { fails.push('a found row shows no button to save it'); break; }
    if (texts.some((t) => acts.some((a) => Math.min(t.right, a.right) - Math.max(t.left, a.left) > 0.5 && Math.min(t.bottom, a.bottom) - Math.max(t.top, a.top) > 0.5))) { fails.push('a found row\'s text runs under its buttons'); break; }
  }
  // The words of the "Search YouTube" row and the pills keep 10 px to their edges.
  for (const e of lib.querySelectorAll('.lib-pill, .lib-all, .lib-yt .mu-sort')) {
    const b = box(e); const t = words(e);
    if (t.left - b.left < 9.5 || b.right - t.right < 9.5) { fails.push('the label of ' + name(e) + ' is ' + r0(Math.min(t.left - b.left, b.right - t.right)) + ' px from its edge (10 at least)'); break; }
  }
  // At rest: the top edge cuts nothing, and what goes on under the foot fades.
  const cut = lis.find((x) => x.b.top < g.top - 1.5 && x.b.bottom > g.top + 1.5);
  if (cut) fails.push('a ' + name(cut.e) + ' is cut by the top edge (' + r0(cut.b.top - g.top) + ' px)');
  const more = grid.scrollHeight - grid.scrollTop - grid.clientHeight > 2;
  const mask = getComputedStyle(grid).maskImage || getComputedStyle(grid).webkitMaskImage || 'none';
  if (more !== (mask !== 'none')) fails.push(more ? 'the list goes on below and its foot does not fade' : 'the foot fades with nothing below');
  // The ring of what plays: drawn over the picture inside its box, and no other shadow or outline of the row outside it.
  const on = [...grid.querySelectorAll('.w-row.on')];
  if (mode === 'large' && on.some((row) => !/\binset\b/.test(getComputedStyle(row.querySelector('.w-thumb'), '::after').boxShadow))) fails.push('the playing ring is not drawn inside its picture');
  for (const row of on) for (const e of [row, ...row.querySelectorAll('.w-play, .w-thumb, .w-thumbpic')]) {
    const cs = getComputedStyle(e);
    const parts = cs.boxShadow === 'none' ? [] : cs.boxShadow.split(/,(?![^(]*\))/);
    if (parts.some((s) => !/inset/.test(s)) || (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 && parseFloat(cs.outlineOffset) > -parseFloat(cs.outlineWidth) + 0.1)) fails.push('the playing ring is drawn outside its ' + (e.matches('.w-thumbpic') ? 'w-thumbpic' : name(e)));
  }
  const menu = lib.querySelector('.mu-sortmenu');
  if (menu) {
    const b = box(menu);
    if (b.top < g.top - 0.5 || b.bottom > p.bottom + 0.5 || b.right > p.right + 0.5) fails.push('the sort menu leaves the panel');
    const o = menu.querySelectorAll('[role="option"]');
    const last = o.length ? box(o[o.length - 1]) : null;
    const hit = last && document.elementFromPoint(last.left + last.width / 2, last.top + last.height / 2);
    if (!hit || !menu.contains(hit)) fails.push('the sort menu is covered or cut');
  }
  return {
    lib: true, mode, cols, menu: !!menu, on: on.length, at: Math.round(grid.scrollTop), more,
    secs: [...grid.querySelectorAll('.lib-h')].filter((h) => box(h).height > 0).map((h) => h.textContent.trim()),
    pills: [...grid.querySelectorAll('.lib-pill')].map((h) => h.textContent.trim()),
    saved: rows.filter((x) => !x.e.classList.contains('lib-found')).length,
    found: rows.filter((x) => x.e.classList.contains('lib-found')).length,
    ask: !!grid.querySelector('.lib-ask'),
    wide: !!document.querySelector('.ws-wide, .w-card.wide'),
    fails,
  };
}

/**
 * Runs in the page (it references nothing outside its own body). The history under the Library's box: as wide as the box and right under it, inside the
 * panel, over everything there, with its two tabs and no way back to the card's list; text 16 px or more, controls 32 px; and no row cut by its top edge.
 */
function measureLibraryHistory() {
  const fails = [];
  const lib = document.querySelector('.lib');
  const h = lib && lib.querySelector('.lib-hist');
  if (!lib) return { lib: false, fails };
  if (!h) return { lib: true, open: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const box = (e) => e.getBoundingClientRect();
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName).split(' ')[0];
  // Headless --dump-dom draws too few frames for a scroll to end by itself: the end is told to the app, and its own slide to the row's top is taken at once.
  const slide = Element.prototype.scrollTo;
  Element.prototype.scrollTo = function (to) { this.scrollTop = to.top; };
  for (const type of ['scroll', 'scrollend']) h.querySelector('.wh-scroll, .ws-scroll')?.dispatchEvent(new Event(type));
  Element.prototype.scrollTo = slide;
  const b = box(h); const p = box(lib); const f = box(lib.querySelector('.lib-field'));
  if (Math.abs(b.left - f.left) > 1.5 || Math.abs(b.width - f.width) > 1.5) fails.push('the history is ' + r0(b.width) + ' px wide from ' + r0(b.left - f.left) + ' (the box is ' + r0(f.width) + ')');
  // While the box has something to say (an offer, an error), that line stands between the two.
  const line = lib.querySelector('.lib-slip');
  const over = line ? box(line) : f;
  if (line && (over.top < f.bottom - 0.5 || over.top > f.bottom + 12)) fails.push('the line under the box starts ' + r0(over.top - f.bottom) + ' px under it (0 to 12)');
  if (b.top < over.bottom - 0.5 || b.top > over.bottom + 12) fails.push('the history starts ' + r0(b.top - over.bottom) + ' px under the ' + (line ? 'line' : 'box') + ' (0 to 12)');
  if (b.bottom > p.bottom - 10) fails.push('the history leaves the panel');
  for (const [x, y] of [[0.1, 0.1], [0.9, 0.5], [0.5, 0.95]]) {
    const hit = document.elementFromPoint(b.left + b.width * x, b.top + b.height * y);
    if (!hit || !h.contains(hit)) { fails.push('something lies over the history'); break; }
  }
  if (h.querySelector('.ws-back')) fails.push('the history shows the way back to the card\'s list');
  const tabs = [...h.querySelectorAll('[role="tab"]')];
  if (tabs.length !== 2) fails.push(tabs.length + ' tabs (2)');
  for (const e of h.querySelectorAll('*')) {
    const c = box(e);
    if (c.width && (c.left < b.left - 0.5 || c.right > b.right + 0.5)) { fails.push('a ' + name(e) + ' sticks out of the history'); break; }
  }
  for (const e of h.querySelectorAll('*')) {
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + name(e)); break; }
  }
  for (const e of h.querySelectorAll('button')) {
    const c = box(e);
    if (c.width && (c.width < 31.5 || c.height < 31.5)) { fails.push('control ' + name(e) + ' is ' + r0(c.width) + ' by ' + r0(c.height) + ' (32 at least)'); break; }
  }
  const sc = h.querySelector('.wh-scroll, .ws-scroll');
  if (sc) {
    const s = box(sc);
    if ([...sc.querySelectorAll('.wh-item, .whs-item')].some((e) => box(e).top < s.top - 1.5 && box(e).bottom > s.top + 1.5)) fails.push('a row is cut by the top edge of the history');
  }
  const on = tabs.find((t) => t.getAttribute('aria-selected') === 'true');
  return { lib: true, open: true, line: line ? line.textContent.trim() : '', tab: on ? on.textContent.replace(/\d+/g, '').trim() : '', rows: h.querySelectorAll('.wh-item, .whs-item').length, fails };
}

const HWANT = { 'opened': { tab: 'Searched', rows: 7 }, 'played': { tab: 'Played', rows: 10 }, 'played, scrolled': { tab: 'Played', rows: 10 }, 'typing': { tab: 'Searched', rows: 1 }, 'under an offer': { tab: 'Searched', rows: 7, line: 'Save the playlist too' }, 'shut at first': null };
const is = (...names) => (v) => names.some((n) => v.name === `Library search, ${n}`);
const his = (...names) => (v) => names.some((n) => v.name === `Library history, ${n}`);
const say = (text) => new RegExp(`^ *FAIL library search: ${text}`, 'm');
const hsay = (text) => new RegExp(`^ *FAIL library history: ${text}`, 'm');

export default {
  name: 'watch-library-search',
  gallery: {
    states: [
      state('typing narrows the list', ['6 of', 'Search YouTube for', 'Synthwave set 8'], steps(OPEN, LARGE, TYPE, 'wait:800', 'is:.lib-ask')),
      state('nothing in the list matches', ['Nothing in the library matches those words.', 'Search YouTube for'], steps(OPEN, LARGE, NONE, 'wait:800', 'is:.lib-ask')),
      state('results, large pictures', ['6 match', 'Show all 6', '12 videos', 'left today', 'Best match', 'Glass Harbor'], steps(OPEN, LARGE, TYPE, 'wait:500', ASK, 'wait:800', 'is:.lib-found')),
      state('results, small pictures', ['6 match', '12 videos', 'Glass Harbor'], steps(OPEN, SMALL, TYPE, 'wait:500', ASK, 'wait:800', 'is:.m-small .lib-found')),
      state('results, list', ['6 match', '12 videos', 'Glass Harbor'], steps(OPEN, LIST, TYPE, 'wait:500', ASK, 'wait:800', 'is:.m-list .lib-found')),
      state('results, all saved', ['Show fewer', 'Synthwave set 56'], steps(OPEN, LARGE, TYPE, 'wait:500', ASK, 'wait:500', '.lib-all', 'wait:800', 'is:.lib-found')),
      state('results, a channel page', ['Mira Vale', 'Uploads'], steps(OPEN, LARGE, TYPE, 'wait:500', ASK, 'wait:500', '.lib-by', 'wait:800', 'is:.lib .wcp-item')),
      state('results, a playlist\'s songs', ['Rainy window lofi', 'Shuffle'], steps(OPEN, LARGE, TYPE, 'wait:500', ASK, 'wait:500', '.lib-found .w-songsbtn', 'wait:800', 'is:.lib .w-songspage')),
      state('searching', ['6 match', 'Searching YouTube'], steps(OPEN, LARGE, TYPE, 'wait:500', ASK, 'wait:800', 'is:.lib-say'), '&ytlib=slow'),
      state('nothing found', ['Nothing found. Try other words.'], steps(OPEN, LARGE, 'type:.lib-filter=nothing', 'wait:500', ASK, 'wait:800', 'is:.lib-say'), '&ytm=empty'),
      state('no searches left', ['Searches are used up until midnight Pacific.', '0 left today'], steps(OPEN, LARGE, TYPE, 'wait:500', ASK, 'wait:800', 'is:.yt-state'), '&ytlib=spent'),
      state('signed out', ['6 match', '12 videos'], steps(OPEN, LARGE, TYPE, 'wait:500', ASK, 'wait:800', 'is:.lib-found'), '&youtube=out'),
      state('YouTube not set up', ['6 match', 'Open Tools'], steps(OPEN, LARGE, TYPE, 'wait:500', ASK, 'wait:800', 'is:.yt-state'), '&youtube=off&ytlib=unset'),
      state('sign in again', ['6 match', 'Open Tools'], steps(OPEN, LARGE, TYPE, 'wait:500', ASK, 'wait:800', 'is:.yt-state'), '&youtube=again&ytlib=again'),
      state('history, Searched', ['Played', 'Searched', 'Clear search history'], steps(OPEN, LARGE, '.lib-filter', 'wait:800', 'is:.lib-hist')),
      state('history, Played', ['Played', 'Searched', 'Glass Harbor'], steps(OPEN, LARGE, '.lib-filter', 'wait:500', PLAYED, 'wait:800', 'is:.lib-hist .wh-item')),
    ],
  },
  fit: {
    variants: [
      variant('typed, large', steps(OPEN, LARGE, TYPE)),
      variant('typed, list', steps(OPEN, LIST, TYPE)),
      variant('typed, no match', steps(OPEN, LARGE, NONE)),
      variant('large', steps(OPEN, LARGE, TYPE, ASK)),
      variant('small', steps(OPEN, SMALL, TYPE, ASK)),
      variant('list', steps(OPEN, LIST, TYPE, ASK)),
      variant('all saved', steps(OPEN, LARGE, TYPE, ASK, thrice('.lib-all[aria-expanded="false"]'))),
      variant('nothing saved matches', steps(OPEN, LARGE, NONE, ASK)),
      variant('videos only', steps(OPEN, LARGE, TYPE, ASK), '&wmix=nothing'),
      variant('from the card', steps('.ws-tools .w-openlib', '.ws-tools .w-openlib[aria-expanded="false"]', LARGE), '&wpaste=synthwave'),
      variant('one playing', steps(OPEN, LARGE, TYPE, ASK, thrice('.lib-yt + .lib-found .w-row:not(.on) .w-play'))),
      variant('sort menu open', steps(OPEN, LARGE, TYPE, ASK, thrice('.lib-yt .mu-sort[aria-expanded="false"]'))),
      variant('scrolled, large', steps(OPEN, LARGE, TYPE, ASK, thrice('scroll:.lib-grid=311'))),
      variant('scrolled, small', steps(OPEN, SMALL, TYPE, ASK, thrice('scroll:.lib-grid=95'))),
      variant('scrolled to the end', steps(OPEN, LARGE, TYPE, ASK, thrice('scroll:.lib-grid=9000'))),
      hist('shut at first', steps(OPEN, LARGE)),
      hist('opened', steps(OPEN, LARGE, '.lib-filter')),
      hist('played', steps(OPEN, LARGE, '.lib-filter', PLAYED)),
      hist('played, scrolled', steps(OPEN, LARGE, '.lib-filter', PLAYED, 'scroll:.lib-hist .wh-scroll=77')),
      hist('under an offer', steps(OPEN, LARGE, 'type:.lib-filter=https://www.youtube.com/watch?v=Fitcheck001&list=PLfitcheckplaylist01', 'submit:.lib-field', '.lib-filter')),
      hist('typing', steps(OPEN, LARGE, '.lib-filter', 'type:.lib-filter=sy')),
    ],
    measurements: { librarySearch: measureLibrarySearch, libraryHistory: measureLibraryHistory },
    rules: {
      librarySearch: (variant, results, emit) => {
        const m = results.librarySearch;
        const want = WANT[variant.name.replace('Library search, ', '')];
        if (!want || !m) return false;
        const fails = m.fails.slice();
        if (!m.lib) fails.push('the Library did not open');
        else {
          if (m.mode !== want.mode) fails.push('the ' + want.mode + ' view did not open');
          if (m.secs.join() !== want.secs.join()) fails.push('the sections are ' + (m.secs.join(', ') || 'none') + ' (' + (want.secs.join(', ') || 'none') + ')');
          if (m.pills.join() !== want.pills.join()) fails.push('the pills are ' + (m.pills.join(', ') || 'none') + ' (' + (want.pills.join(', ') || 'none') + ')');
          if (m.saved !== want.saved) fails.push(m.saved + ' saved rows (' + want.saved + ')');
          if (m.found !== want.found) fails.push(m.found + ' found rows (' + want.found + ')');
          if (m.ask !== !!want.ask) fails.push(m.ask ? 'the row that asks YouTube shows over results' : 'no row asks YouTube for the words');
          if (want.on && m.on !== want.on) fails.push(m.on + ' rows play (' + want.on + ')');
          if (want.menu && !m.menu) fails.push('the sort menu did not open');
          if (want.moved && !m.at) fails.push('the list did not scroll');
          if (m.wide) fails.push('the card still has a wide panel');
        }
        for (const f of fails) emit(`  FAIL library search: ${f}`);
        if (fails.length) return true;
        emit(`  ok   library search: ${m.saved} saved and ${m.found} found rows in ${m.cols} columns, all as tall as each other, none over another, no sideways scroll, no row cut at the top (scrolled ${m.at} px), text 16 px or more, controls 32 px or more`);
        return false;
      },
      libraryHistory: (variant, results, emit) => {
        const m = results.libraryHistory;
        const key = variant.name.replace('Library history, ', '');
        if (!(key in HWANT) || !variant.name.startsWith('Library history, ') || !m) return false;
        const want = HWANT[key];
        const fails = m.fails.slice();
        if (!m.lib) fails.push('the Library did not open');
        else if (!want) { if (m.open) fails.push('the history opened by itself'); }
        else if (!m.open) fails.push('the history did not open');
        else {
          if (want.line ? !m.line.includes(want.line) : m.line) fails.push('the line under the box says ' + (m.line || 'nothing'));
          if (m.tab !== want.tab) fails.push('the history shows ' + m.tab + ' (' + want.tab + ')');
          if (key === 'typing' || key === 'opened' || want.line ? m.rows !== want.rows : m.rows < want.rows) fails.push(m.rows + ' rows (' + want.rows + ')');
        }
        for (const f of fails) emit(`  FAIL library history: ${f}`);
        if (fails.length) return true;
        emit(want ? `  ok   library history: ${m.tab}, ${m.rows} rows, right under the box and as wide, inside the panel and over all else, no row cut at its top` : '  ok   library history: shut until the box is pressed');
        return false;
      },
    },
    breaks: {
      'libsearch-panel': { css: '.lib { width: 1100px !important; }', expect: say('the panel is'), appliesTo: is('large') },
      'libsearch-head': { css: '.lib-field { width: 700px !important; }', expect: say('the head line overlaps itself'), appliesTo: is('large') },
      'libsearch-sideways': { css: '.lib .lib-grid.stack.m-list { grid-template-columns: repeat(2, 600px) !important; }', expect: say('the list scrolls sideways'), appliesTo: is('list') },
      'libsearch-columns': { css: '.lib .lib-grid.m-large { grid-template-columns: repeat(3, 222px) !important; }', expect: say('the rows stand in 3 columns'), appliesTo: is('large') },
      'libsearch-uneven': { css: '.lib-found { padding-bottom: 12px !important; }', expect: say('the rows are .* px tall'), appliesTo: is('large') },
      'libsearch-over': { css: '.lib-sec { margin-bottom: -20px !important; }', expect: say('a \\S+ lies over a'), appliesTo: is('small') },
      'libsearch-out': { css: '.lib-chan { width: 1000px !important; }', expect: say('a \\S+ sticks out of the list'), appliesTo: is('large') },
      'libsearch-small-text': { css: '.lib-hn { font-size: 14px !important; }', expect: say('text under 16 px in lib-hn'), appliesTo: is('large') },
      'libsearch-small-control': { css: '.lib-pill { height: 26px !important; }', expect: say('control lib-pill is'), appliesTo: is('large') },
      'libsearch-under-buttons': { css: '.lib .lib-by { right: 10px !important; }', expect: say('a found row\'s text runs under its buttons'), appliesTo: is('list') },
      'libsearch-no-save': { css: '.lib-found .w-row > :is(.w-mini, .w-songsbtn) { display: none !important; }', expect: say('a found row shows no button to save it'), appliesTo: is('small') },
      'libsearch-tight-pill': { css: '.lib-pill { padding: 0 3px !important; }', expect: say('the label of lib-pill is'), appliesTo: is('large') },
      'libsearch-cut': { css: '.lib .lib-grid { overflow-y: hidden !important; }', expect: say('a \\S+ is cut by the top edge'), appliesTo: is('scrolled, large') },
      'libsearch-no-fade': { css: '.lib .lib-grid { -webkit-mask-image: none !important; mask-image: none !important; }', expect: say('the list goes on below'), appliesTo: is('large') },
      'libsearch-false-fade': { css: '.lib .lib-grid { -webkit-mask-image: linear-gradient(#000, transparent) !important; mask-image: linear-gradient(#000, transparent) !important; }', expect: say('the foot fades with nothing below'), appliesTo: is('typed, list') },
      'libsearch-ring-not-inside': { css: '.lib-grid .w-row.on .w-thumb::after { box-shadow: 0 0 0 3px cyan !important; }', expect: say('the playing ring is not drawn inside'), appliesTo: is('one playing') },
      'libsearch-ring-out': { css: '.lib-grid .w-row.on .w-thumb { box-shadow: 0 0 0 2px cyan !important; }', expect: say('the playing ring is drawn outside'), appliesTo: is('one playing') },
      'libsearch-ring-old': { css: '.lib-grid .w-row.on .w-thumbpic { box-shadow: 0 0 0 3px cyan !important; }', expect: say('the playing ring is drawn outside its w-thumbpic'), appliesTo: is('one playing') },
      'libsearch-menu-out': { css: '.lib-yt .mu-sortmenu { clip-path: inset(0 0 60% 0) !important; }', expect: say('the sort menu is covered or cut'), appliesTo: is('sort menu open') },
      'libsearch-no-section': { css: '[data-sec="ytm"] { display: none !important; }', expect: say('the sections are'), appliesTo: is('large') },
      'libhist-width': { css: '.lib-hist { width: 420px !important; }', expect: hsay('the history is'), appliesTo: his('opened') },
      'libhist-gap': { css: '.lib-hist { top: 44px !important; }', expect: hsay('the history starts'), appliesTo: his('opened') },
      'libhist-long': { css: '.lib-drop { height: 600px !important; }', expect: hsay('the history leaves the panel'), appliesTo: his('opened') },
      'libhist-covered': { css: '.lib-drop { z-index: 0 !important; } .lib-grid { z-index: 9 !important; }', expect: hsay('something lies over the history'), appliesTo: his('opened') },
      'libhist-over-line': { css: '.lib-slip { position: absolute !important; top: 0; left: 0; right: 0; }', expect: hsay('the history starts \\S+ px under the line'), appliesTo: his('under an offer') },
      'libhist-small-text': { css: '.whs-meta { font-size: 14px !important; }', expect: hsay('text under 16 px'), appliesTo: his('opened') },
      'libhist-small-control': { css: '.whs-act { width: 24px !important; height: 24px !important; }', expect: hsay('control whs-act'), appliesTo: his('opened') },
      'libhist-out': { css: '.whs-item { width: 520px !important; }', expect: hsay('a \\S+ sticks out of the history'), appliesTo: his('opened') },
      'libhist-cut': { css: '.lib-hist .wh-scroll { overflow-y: hidden !important; }', expect: hsay('a row is cut by the top edge'), appliesTo: his('played, scrolled') },
    },
  },
};
