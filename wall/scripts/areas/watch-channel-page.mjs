// The channel page inside the Watch card (approved mockup c-page): opened from the chevron on the mixed search channel
// card, from a video's channel name or from the now-playing line, it shows one head row (Back, the channel's face, name and counts, Follow),
// the Uploads and Playlists tabs, and the open tab's picture tiles, two in a row, in the card's scrolling column. Fit variants for
// both tabs, a very long channel name, the reads still out, no playlists, a busy first read, opened from a video name, opened from the now-playing
// line over an empty list with the pointer away, and the results with the name buttons in grid and list; one
// browser measurement, its rule and a deliberate break for each check. Everything this area needs lives here.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&youtube=in&wlist=three&wlook=sky';
const Q = (extra = '') => `?${BASE}&wpaste=${encodeURIComponent('lofi beats')}${extra.includes('wchanpage=') ? '' : '&wchanpage=ok'}${extra}`;
const UPLOADS = 'Watch channel page, uploads';
const LISTS = 'Watch channel page, playlists';
const SLOW = 'Watch channel page, reads still out';
const NOLISTS = 'Watch channel page, no playlists';
const FROMNAME = 'Watch channel page, from a video name';
const BUSY = 'Watch channel page, a busy first feed read';
const NOWPLAYING = 'Watch channel page, from the now-playing line over an empty list';
const NAMESSMALL = 'Watch channel page, the results in small pictures with channel names';
const LONGNAME = 'Watch channel page, a very long channel name';
const NAMES = 'Watch channel page, the results with channel names';
const SMALL = 'Watch channel page, uploads in the small view';
const ROWS = 'Watch channel page, uploads in the list view';
const LISTROWS = 'Watch channel page, playlists in the list view';
const LISTSMALL = 'Watch channel page, playlists in the small view';
const READING = 'Watch channel page, another order while the rest is read';
/** What each variant must show: the page or the results, the open tab, tiles or a state line, where Back goes, names that must be cut. */
const WANT = {
  [UPLOADS]: { page: true, tab: 'uploads', rows: true, back: true },
  [LISTS]: { page: true, tab: 'playlists', rows: true, back: true },
  [SLOW]: { page: true, tab: 'uploads', rows: false, back: true },
  [NOLISTS]: { page: true, tab: 'playlists', rows: false, back: true },
  [FROMNAME]: { page: true, tab: 'uploads', rows: true, back: true },
  [LONGNAME]: { page: true, tab: 'uploads', rows: true, back: true, cut: true },
  [NAMES]: { page: false, names: true },
  [SMALL]: { page: true, tab: 'uploads', rows: true, back: true, view: 'small' },
  [ROWS]: { page: true, tab: 'uploads', rows: true, back: true, view: 'list' },
  [LISTROWS]: { page: true, tab: 'playlists', rows: true, back: true, view: 'list' },
  [LISTSMALL]: { page: true, tab: 'playlists', rows: true, back: true, view: 'small' },
  [READING]: { page: true, tab: 'uploads', rows: true, back: true, line: 'Reading 48 of 340' },
  [BUSY]: { page: true, tab: 'uploads', rows: true, back: true, busy: true },
  [NOWPLAYING]: { page: true, tab: 'uploads', rows: true, back: false },
  [NAMESSMALL]: { page: false, names: true, small: true },
};
// The mixed search draws a few hundred milliseconds after the page is up, and fit-check has no wait step: a click step is
// repeated (steps run 300 ms apart), so the first one that finds its button opens the page and the rest find none.
const variant = (name, extra = '', click) => ({ name, q: Q(extra), checks: ['.w-card'], ...(click ? { click } : {}) });
const x3 = (step) => [step, step, step].join(' >> ');
// A video plays (its channel reported), then the saved list is emptied: no search, so the page opens over the empty list.
// The pointer never enters the card (fit-check moves none), and the click stops matching once the page is open.
const nowPlayingVariant = { name: NOWPLAYING, q: `?${BASE}&wplay=0&wmeta=title&wchanpage=emptylist&wctl=rest`, checks: ['.w-card'], click: x3('body:not(:has(.wcp)) .w-by-link') };

/**
 * Runs in the page (it references nothing outside its own body). The Watch card with the channel page open: the tall
 * card (630 px); the head and tabs inside the card and not clipped (the names may end in an ellipsis); the head one row,
 * Back first and Follow last, whole; four whole tiles in view, two in a row and lined up, each picture 128 px high and
 * filled, each chip and cover button inside its picture and clear of the others; the scroll column inside the card with every tile inside it; every button 32 px each way; no button
 * inside a button; all text 16 px or more. The view switch and the expand button stand where the list has them, the order at the
 * end of the tabs row. In the list and small views: rows of one height in one column, the name before what ends the row. On the results: every channel name button inside its own cell and clear of
 * the play button's title.
 */
function measurePage() {
  const fails = [];
  const card = document.querySelector('.w-card');
  if (!card) return { card: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName).split(' ')[0];
  const c = card.getBoundingClientRect();
  if (Math.abs(c.height - 630) > 1.5) fails.push('the card is ' + r0(c.height) + ' px tall (630)');
  const inside = (b, o) => b.left >= o.left - 0.5 && b.right <= o.right + 0.5 && b.top >= o.top - 0.5 && b.bottom <= o.bottom + 0.5;
  const page = card.querySelector('.wcp');
  const root = page || card.querySelector('.ws');
  if (!root) return { card: true, page: false, fails: fails.concat('neither the page nor the results were drawn') };
  let tab = '';
  let rows = 0;
  let back = '';
  let whole = 0;
  let chips = 0;
  let cutName = false;
  let cutTitle = false;
  let view = '';
  let line = '';
  if (page) {
    const l = page.querySelector('.wcp-list');
    view = l ? (l.className.match(/m-(\w+)/) || [])[1] || '' : '';
    line = page.querySelector('.wcp-line')?.textContent || '';
    // The list's own places, from the card's right edge: the switch 189 px in, the expand button 55, both 11.5 px down (measured on the list).
    for (const [sel, left] of [['.w-modes', 189], ['.w-openlib', 55]]) {
      const e = card.querySelector('.u-card-head ' + sel);
      if (!e) { fails.push('the card head has no ' + sel.slice(1)); continue; }
      const b = e.getBoundingClientRect();
      if (Math.abs(c.right - b.left - left) > 1 || Math.abs(b.top - c.top - 11.5) > 1) fails.push('the ' + sel.slice(1) + ' is not where the list has it (' + r0(c.right - b.left) + ', ' + r0(b.top - c.top) + ')');
    }
    const chipEl = page.querySelector('.w-sortchip');
    const bar = page.querySelector('.wcp-bar');
    if (chipEl && bar && Math.abs(chipEl.getBoundingClientRect().right - bar.getBoundingClientRect().right) > 1) fails.push('the order is not at the end of the tabs row');
    if (!!chipEl !== !!page.querySelector('#wcp-tab-uploads[aria-selected="true"]')) fails.push('the order shows on the wrong tab');
    for (const sel of ['.wcp-head', '.wcp-tabs', '.wcp-scroll']) {
      const e = page.querySelector(sel);
      if (!e) { fails.push('the page has no ' + sel.slice(5)); continue; }
      const b = e.getBoundingClientRect();
      if (!inside(b, c)) fails.push('the ' + sel.slice(5) + ' leaves the card (' + r0(b.top - c.top) + ' to ' + r0(b.bottom - c.top) + ' in ' + r0(c.height) + ')');
    }
    for (const sel of ['.wcp-tab', '.wcp-follow', '.wcp-chip']) {
      for (const e of page.querySelectorAll(sel)) {
        if (e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) { fails.push('the ' + name(e) + ' text is clipped (' + e.scrollWidth + ' in ' + e.clientWidth + ')'); break; }
      }
    }
    const over = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    // The head: Back, face, name and counts, Follow, left to right on one row (their middles within 2 px), one line each.
    const head = page.querySelector('.wcp-head');
    const parts = head ? ['.wcp-back', '.w-chpic, .w-chinit', '.wcp-who', '.wcp-follow'].map((q) => head.querySelector(q)) : [];
    if (parts.length === 0 || parts.some((e) => !e)) fails.push('the head misses Back, the face, the name or Follow');
    else {
      const h = head.getBoundingClientRect();
      const bs = parts.map((e) => e.getBoundingClientRect());
      const mid = h.top + h.height / 2;
      if (h.height > 50 || bs.some((b) => Math.abs(b.top + b.height / 2 - mid) > 2)) fails.push('the head is not one row (' + r0(h.height) + ' px high)');
      for (let i = 1; i < bs.length; i++) if (bs[i].left < bs[i - 1].right + 4) { fails.push('the head parts touch (' + name(parts[i]) + ')'); break; }
      if (bs[3].right > h.right + 0.5 || bs[3].right < h.right - 1.5) fails.push('Follow is not at the right end of the head');
      if (Math.abs(bs[1].width - 48) > 1 || Math.abs(bs[1].height - 48) > 1) fails.push('the face is ' + r0(bs[1].width) + ' by ' + r0(bs[1].height) + ' (48 by 48)');
      if (bs[0].width < 39.5 || bs[0].height < 39.5) fails.push('Back is ' + r0(bs[0].width) + ' by ' + r0(bs[0].height) + ' (40 at least)');
      const n = head.querySelector('.wcp-name');
      if (n && n.getBoundingClientRect().height > 26) fails.push('the channel name wraps');
      cutName = !!n && n.scrollWidth > n.clientWidth + 1;
    }
    const sc = page.querySelector('.wcp-scroll');
    const tiles = [...page.querySelectorAll('.wcp-item')];
    if (sc) {
      const s = sc.getBoundingClientRect();
      const boxes = tiles.map((e) => e.getBoundingClientRect());
      for (const b of boxes) {
        if (b.left < s.left - 0.5 || b.right > s.right + 0.5) { fails.push('a tile sticks out of the scroll (' + r0(b.left - s.left) + ' to ' + r0(b.right - s.left) + ' in ' + r0(s.width) + ')'); break; }
      }
      whole = boxes.filter((b) => b.top >= s.top - 0.5 && b.bottom <= Math.min(s.bottom, c.bottom) + 0.5).length;
      // The line over the videos takes its own height, so the second row then ends under the edge.
      if (tiles.length >= 4 && whole < (line ? 2 : 4)) fails.push(whole + ' whole tiles in view (' + (line ? 2 : 4) + ' at least)');
      for (let i = 0; view === 'large' && i + 1 < tiles.length; i += 2) {
        const pair = (q) => [tiles[i], tiles[i + 1]].map((t) => t.querySelector(q)).filter(Boolean).map((e) => e.getBoundingClientRect().top);
        if (Math.abs(boxes[i].top - boxes[i + 1].top) > 0.5 || (([a, b]) => b !== undefined && Math.abs(a - b) > 0.5)(pair('.wcp-title'))) { fails.push('the tiles of a row do not line up'); break; }
      }
    }
    for (const e of view === 'large' ? [] : tiles) {
      const b = e.getBoundingClientRect();
      const tall = view === 'small' ? 66 : 40;
      if (Math.abs(b.height - tall) > 1) { fails.push('a row is ' + r0(b.height) + ' px tall (' + tall + ')'); break; }
      const t = e.querySelector('.wcp-title').getBoundingClientRect();
      if (t.height > 22) { fails.push('a row name takes two lines'); break; }
      const ends = [...e.querySelectorAll('.wcp-len, .wcp-songs, .wcp-add')].map((x) => x.getBoundingClientRect());
      if (view === 'list') ends.push(...[...e.querySelectorAll('.wcp-meta')].map((x) => x.getBoundingClientRect()));
      if (ends.length === 0) { fails.push('a row has nothing at its end'); break; }
      if (ends.some((k) => !inside(k, b) || over(k, t)) || ends.some((k, i) => ends.some((o, j) => j > i && over(k, o)))) { fails.push('the parts of a row cover each other'); break; }
      if (ends.some((k) => Math.abs(k.top + k.height / 2 - b.top - b.height / 2) > 1.5)) { fails.push('the end of a row is not in its middle'); break; }
    }
    for (const e of view === 'large' ? tiles : []) {
      const pic = e.querySelector('.wcp-thumb');
      const title = e.querySelector('.wcp-title');
      if (!pic || !title) { fails.push('a tile misses its picture or its name'); break; }
      const b = pic.getBoundingClientRect();
      if (Math.abs(b.width - e.getBoundingClientRect().width) > 1 || Math.abs(b.height - 128) > 1) { fails.push('a tile picture is ' + r0(b.width) + ' by ' + r0(b.height) + ' (the tile by 128)'); break; }
      const img = pic.querySelector('img');
      if (img && getComputedStyle(img).objectFit !== 'cover') { fails.push('a tile picture is stretched'); break; }
      const t = title.getBoundingClientRect();
      if (t.height > 41) { fails.push('a tile name takes more than two lines (' + r0(t.height) + ' px)'); break; }
      cutTitle = cutTitle || title.scrollHeight > title.clientHeight + 1;
      const meta = e.querySelector('.wcp-meta');
      if (meta) {
        // The name's own lines, not its box: a box kept taller than a short name would leave a hole above the age.
        const words = document.createRange();
        words.selectNodeContents(title);
        const gap = meta.getBoundingClientRect().top - Math.min(words.getBoundingClientRect().bottom, t.bottom);
        if (gap > 8) { fails.push('the age floats ' + r0(gap) + ' px below its name'); break; }
      }
      const chip = e.querySelector('.wcp-chip');
      if (chip) {
        chips += 1;
        const k = chip.getBoundingClientRect();
        if (!inside(k, b) || b.right - k.right > 10 || b.bottom - k.bottom > 10) { fails.push('a chip is not in the lower right corner of its picture'); break; }
      }
      const tools = [...e.querySelectorAll('.wcp-songs, .wcp-add')];
      const on = tools.map((x) => x.getBoundingClientRect());
      if (on.some((k) => !inside(k, b))) { fails.push('a tile button leaves its picture'); break; }
      if (on.some((k) => (chip && over(k, chip.getBoundingClientRect())) || over(k, t)) || (on.length === 2 && over(on[0], on[1]))) { fails.push('a tile button covers the chip, the name or the other button'); break; }
    }
    const on = page.querySelector('.wcp-tab[aria-selected="true"]');
    tab = on ? on.id.replace('wcp-tab-', '') : '';
    rows = page.querySelectorAll('.wcp-item').length;
    const res = page.querySelector('.wcp-back');
    back = (res && res.getBoundingClientRect().width > 0 && res.getAttribute('aria-label')) || '';
  }
  let names = 0;
  if (!page) {
    for (const ch of root.querySelectorAll('.ws-ch')) {
      names += 1;
      const cell = ch.closest('.ws-item');
      if (!cell) { fails.push('a channel name button sits outside a cell'); break; }
      const b = ch.getBoundingClientRect();
      // Its 32 px hit area may reach into the gap below the cell, never into the next row (1 px clear at least).
      const k = cell.getBoundingClientRect();
      const grid = cell.parentElement;
      const below = grid ? parseFloat(getComputedStyle(grid).rowGap) || 0 : 0;
      if (b.left < k.left - 0.5 || b.right > k.right + 0.5 || b.top < k.top - 0.5 || b.bottom > k.bottom + below - 0.5) { fails.push('a channel name button leaves its cell (' + r0(b.bottom - k.bottom) + ' px below, ' + r0(below) + ' of gap)'); break; }
      // The button's text sits on the line of the hidden copy it covers (top within 1.5 px).
      const meta = cell.querySelector('.ws-meta');
      if (meta) {
        const off = b.top + (parseFloat(getComputedStyle(ch).paddingTop) || 0) - meta.getBoundingClientRect().top;
        if (Math.abs(off) > 1.5) { fails.push('a channel name is ' + r0(off) + ' px off its line'); break; }
      }
      const title = cell.querySelector('.ws-title');
      if (title) {
        const t = title.getBoundingClientRect();
        const over = Math.min(t.right, b.right) - Math.max(t.left, b.left) > 0.5 && Math.min(t.bottom, b.bottom) - Math.max(t.top, b.top) > 0.5;
        if (over) { fails.push('a channel name button covers the video title'); break; }
      }
    }
  }
  for (const e of root.querySelectorAll('button')) {
    const b = e.getBoundingClientRect();
    if (b.width === 0 || b.height === 0 || getComputedStyle(e).opacity === '0') continue;
    if (b.width < 31.5 || b.height < 31.5) { fails.push('control ' + name(e) + ' is ' + r0(b.width) + ' by ' + r0(b.height) + ' (32 at least)'); break; }
  }
  if (root.querySelector('button button')) fails.push('a button sits inside a button');
  for (const e of root.querySelectorAll('*')) {
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + name(e)); break; }
  }
  return { card: true, page: !!page, view, line, tab, rows, back, whole, chips, cutName, cutTitle, names, small: !!document.querySelector('.ws-grid.small'), busy: window.__wchanpageBusy || 0, fails };
}

export default {
  name: 'watch-channel-page',
  fit: {
    variants: [
      variant(UPLOADS, '', '.wsc-open >> .wsc-open >> .wsc-open'),
      variant(LISTS, '', '.wsc-open >> .wsc-open >> .wsc-open >> #wcp-tab-playlists'),
      variant(SLOW, '&wchanpage=slow', '.wsc-open'),
      variant(NOLISTS, '&wchanpage=noplaylists', '.wsc-open >> .wsc-open >> .wsc-open >> #wcp-tab-playlists'),
      variant(FROMNAME, '', '.ws-ch >> .ws-ch >> .ws-ch'),
      variant(LONGNAME, '&wchanpage=longname', x3('.wsc-open')),
      variant(NAMES),
      variant(SMALL, '', x3('.wsc-open') + ' >> .w-modecell:nth-child(2)'),
      variant(ROWS, '', x3('.wsc-open') + ' >> .w-modecell:nth-child(1)'),
      // `late` again: the fifth step comes after the usual moment of measuring.
      variant(LISTROWS, '&late=1', x3('.wsc-open') + ' >> #wcp-tab-playlists >> .w-modecell:nth-child(1)'),
      variant(LISTSMALL, '&late=1', x3('.wsc-open') + ' >> #wcp-tab-playlists >> .w-modecell:nth-child(2)'),
      variant(READING, '&wchanpage=reading&late=1', x3('.wsc-open') + ' >> .wcp .w-sortchip >> .w-sortcol [role="option"]:nth-child(2)'),
      // Measured at 5.5 s (`late`): the retry goes 1.5 s after the page's first read.
      variant(BUSY, '&wchanpage=busy&late=1', x3('.wsc-open')),
      nowPlayingVariant,
      variant(NAMESSMALL, '', x3('.ws-seg button:nth-child(2)')),
    ],
    measurements: { channelPage: measurePage },
    rules: {
      channelPage: (variant, results, emit) => {
        const want = WANT[variant.name];
        const m = results.channelPage;
        if (!want || !m) return false;
        const fails = (m.fails || []).slice();
        if (!m.card) fails.push('no Watch card');
        else if (want.page) {
          if (!m.page) fails.push('the channel page did not open');
          else {
            if (m.tab !== want.tab) fails.push('the ' + want.tab + ' tab is not open (' + (m.tab || 'none') + ')');
            if (want.rows && m.rows === 0) fails.push('no tiles on the ' + want.tab + ' tab');
            if (!want.rows && m.rows > 0) fails.push(m.rows + ' tiles show where none should');
            const to = want.back ? 'Back to the search results' : 'Back to the watch list. The video keeps playing.';
            if (m.back !== to) fails.push('Back says "' + m.back + '" (' + to + ')');
            if (want.rows && m.view !== (want.view || 'large')) fails.push('the view is ' + m.view + ' (' + (want.view || 'large') + ')');
            if ((want.line || '') !== m.line) fails.push('the line over the videos says "' + m.line + '" (' + (want.line || 'nothing') + ')');
            if (want.rows && !want.view && m.chips === 0) fails.push('no chip on any picture');
            if (want.cut && !(m.cutName && m.cutTitle)) fails.push('the long names are not cut, so the state proves nothing');
            if (want.busy && !m.busy) fails.push('the first feed read was not answered busy, so the retry never ran');
          }
        } else {
          if (m.page) fails.push('the page opened on the results');
          if (want.names && m.names === 0) fails.push('no channel name buttons on the results');
          if (want.names && m.small !== !!want.small) fails.push('the ' + (want.small ? 'small' : 'large') + ' pictures did not open');
        }
        for (const f of fails) emit(`  FAIL watch channel page: ${f}`);
        if (fails.length) return true;
        emit(m.page
          ? `  ok   watch channel page: the card is 630 px tall; the head is one row, the ${m.tab} tab shows ${m.rows} tiles (${m.whole} whole, ${m.chips} with a chip) inside the scroll; buttons 32 px or more, no nested buttons, text 16 px or more`
          : `  ok   watch channel page: ${m.names} channel name buttons each inside its cell, on its line and clear of the title; buttons 32 px or more, no nested buttons, text 16 px or more`);
        return false;
      },
    },
    breaks: {
      'chanpage-card-height': { css: '.w-card.own-tall { height: 480px !important; }', expect: /^ *FAIL watch channel page: the card is [\d.]+ px tall/m, appliesTo: (v) => v.name === UPLOADS },
      'chanpage-tabs-out': { css: '.wcp-tabs { margin-left: 600px !important; }', expect: /^ *FAIL watch channel page: the tabs leaves the card/m, appliesTo: (v) => v.name === LISTS },
      'chanpage-row-out': { css: '.wcp-item { width: 700px !important; }', expect: /^ *FAIL watch channel page: a tile sticks out of the scroll/m, appliesTo: (v) => v.name === FROMNAME },
      'chanpage-thumb': { css: '.wcp-thumb { width: 80px !important; }', expect: /^ *FAIL watch channel page: a tile picture is/m, appliesTo: (v) => v.name === LISTS },
      'chanpage-four-whole': { css: '.wcp-scroll { margin-top: 60px !important; }', expect: /^ *FAIL watch channel page: 2 whole tiles in view/m, appliesTo: (v) => v.name === UPLOADS },
      'chanpage-age-floats': { css: '.wcp-title { height: 40px !important; }', expect: /^ *FAIL watch channel page: the age floats [\d.]+ px below its name/m, appliesTo: (v) => v.name === UPLOADS },
      'chanpage-not-lined-up': { css: '.wcp-list { align-items: end !important; }', expect: /^ *FAIL watch channel page: the tiles of a row do not line up/m, appliesTo: (v) => v.name === LONGNAME },
      'chanpage-head-wraps': { css: '.wcp-head { flex-wrap: wrap !important; } .wcp-who { flex: 1 0 100% !important; }', expect: /^ *FAIL watch channel page: the head is not one row/m, appliesTo: (v) => v.name === LONGNAME },
      'chanpage-name-pushes-follow': { css: '.wcp-who { flex: none !important; }', expect: /^ *FAIL watch channel page: Follow is not at the right end of the head/m, appliesTo: (v) => v.name === LONGNAME },
      'chanpage-chip-out': { css: '.wcp-chip { bottom: -26px !important; }', expect: /^ *FAIL watch channel page: a chip is not in the lower right corner of its picture/m, appliesTo: (v) => v.name === UPLOADS },
      'chanpage-button-over-chip': { css: '.wcp-add { top: 90px !important; }', expect: /^ *FAIL watch channel page: a tile button covers the chip/m, appliesTo: (v) => v.name === LISTS },
      'chanpage-small-tab': { css: '.wcp-tab { height: 24px !important; min-height: 0 !important; padding-top: 0 !important; padding-bottom: 0 !important; }', expect: /^ *FAIL watch channel page: control wcp-tab is [\d.]+ by [\d.]+/m, appliesTo: (v) => v.name === SLOW },
      'chanpage-small-text': { css: '.wcp-meta { font-size: 12px !important; }', expect: /^ *FAIL watch channel page: text under 16 px in wcp-meta/m, appliesTo: (v) => v.name === UPLOADS },
      'chanpage-no-back': { css: '.wcp-back { width: 0 !important; overflow: hidden !important; border: 0 !important; padding: 0 !important; }', expect: /^ *FAIL watch channel page: Back says ""/m, appliesTo: (v) => v.name === NOLISTS },
      'chanpage-name-out': { css: '.ws-ch { bottom: -40px !important; }', expect: /^ *FAIL watch channel page: a channel name button leaves its cell/m, appliesTo: (v) => v.name === NAMES },
      'chanpage-name-over-title': { css: '.ws-ch { bottom: auto !important; top: 100px !important; }', expect: /^ *FAIL watch channel page: a channel name (button covers the video title|button leaves its cell|is [\d.-]+ px off its line)/m, appliesTo: (v) => v.name === NAMES },
      'chanpage-nowplaying-short': { css: '.w-card { height: 312px !important; }', expect: /^ *FAIL watch channel page: the card is [\d.]+ px tall/m, appliesTo: (v) => v.name === NOWPLAYING },
      'chanpage-smallpics-name-off': { css: '.ws-grid.small .ws-ch { bottom: 2px !important; }', expect: /^ *FAIL watch channel page: a channel name (is [\d.-]+ px off its line|button leaves its cell)/m, appliesTo: (v) => v.name === NAMESSMALL },
      'chanpage-switch-moved': { css: '.w-card .u-card-head .w-modes { margin-left: 0 !important; margin-right: 60px !important; }', expect: /^ *FAIL watch channel page: the w-modes is not where the list has it/m, appliesTo: (v) => v.name === UPLOADS },
      'chanpage-order-moved': { css: '.wcp-tabs { flex: none !important; }', expect: /^ *FAIL watch channel page: the order is not at the end of the tabs row/m, appliesTo: (v) => v.name === UPLOADS },
      'chanpage-row-tall': { css: '.wcp-list.m-small .wcp-play { height: 90px !important; }', expect: /^ *FAIL watch channel page: a row is [\d.]+ px tall/m, appliesTo: (v) => v.name === SMALL },
      'chanpage-row-covered': { css: '.wcp-list.lists .wcp-play { padding-right: 10px !important; }', expect: /^ *FAIL watch channel page: the parts of a row cover each other/m, appliesTo: (v) => v.name === LISTROWS },
      'chanpage-row-end-off': { css: '.wcp-list.lists .wcp-add { top: 4px !important; }', expect: /^ *FAIL watch channel page: the end of a row is not in its middle/m, appliesTo: (v) => v.name === LISTSMALL },
      'chanpage-small-name': { css: '.ws-ch { padding: 0 !important; min-height: 0 !important; height: 20px !important; }', expect: /^ *FAIL watch channel page: control ws-ch is [\d.]+ by [\d.]+/m, appliesTo: (v) => v.name === NAMES },
    },
  },
};
