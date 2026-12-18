// The songs page inside the Watch card (approved drawings 1B and 2A): the card 833 px wide and 630 tall with its right edge where the
// list's is, the way back, the cover, the name and count, Play, Shuffle and Pin, Refresh and Open in YouTube, and the rows; and the
// chevrons that open it, on the rows in the three views, in the Library, on the results and beside the now-playing name. Gallery
// states, fit variants, two browser measurements with their rules, and a deliberate break for each rule. Everything this area needs
// lives here. The states come from `?wsongs=` (src/bridge/devMocks/watch.ts).

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&wlook=sky';
const IN = `${BASE}&youtube=in`;
const ROWS = `${IN}&wrows=shown&wown=lists&wplay=2&wpins=three&wkeep=on`;
const SEARCH = `${IN}&wlist=three&wpaste=${encodeURIComponent('lofi beats')}&wchanpage=ok`;
const steps = (...s) => s.join(' >> ');
// Listen's YouTube side with Discover up, and its first album.
const LISTEN = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&youtube=in&ytlib=full&ytdisc=ok';
const SWITCH = '.sp-switch button:nth-child(2)';
const DISCOVER = '.mu-places button:nth-child(1)';
const COVER = 'section[aria-label="New albums and singles"] .sp-tilebox:nth-child(1) .yt-tile';
const GROW = steps('rest:.w-card', ...Array(6).fill('settle:body'));
const name = (s) => `Watch songs page, ${s}`;

/** What each page variant must show: how many rows, a square or a wide cover, the YouTube buttons, a state line, a playing row. */
const PAGES = {
  [name('a YouTube Music list that plays')]: { q: `${IN}&wlist=three&wsongs=on&ytmusic=full`, rows: 50, square: true, yt: true, on: true },
  [name('a YouTube playlist')]: { q: `${IN}&wlist=three&wsongs=yt`, rows: 41, yt: true },
  [name('one song')]: { q: `${IN}&wlist=three&wsongs=one`, rows: 1, yt: true },
  [name('two hundred songs')]: { q: `${IN}&wlist=three&wsongs=many`, rows: 50, yt: true },
  [name('long names')]: { q: `${IN}&wlist=three&wsongs=lost&ytlib=long`, rows: 50, square: true, yt: true, on: true, lost: true },
  [name('no songs')]: { q: `${IN}&wlist=three&wsongs=yt&ytlib=empty`, rows: 0, yt: true, says: 'No videos in this playlist.' },
  [name('signed out')]: { q: `${BASE}&youtube=out&wlist=three&wsongs=yt`, rows: 0, yt: true, says: 'state' },
  [name('a playlist that is gone')]: { q: `${IN}&wlist=three&wsongs=yt&ytlib=gone`, rows: 0, yt: true, says: 'state' },
  [name('a playlist made on the wall')]: { q: `${IN}&wown=lists&wsongs=own`, rows: 12, yt: false },
  [name('a playlist made on the wall, shuffle on')]: { q: `${IN}&wown=lists&wsongs=own`, click: '.w-songspage .yt-shuffle', rows: 12, yt: false, line: '12 videos · Shuffle is on' },
  [name('an album pressed on Discover, at rest')]: { q: LISTEN, click: steps(SWITCH, DISCOVER, COVER), rows: 41, square: true, yt: true },
  [name('an album pressed on Discover, tall')]: { q: LISTEN, click: steps(SWITCH, 'grow', DISCOVER, COVER), rows: 41, square: true, yt: true },
};
/** Where the chevrons are, and how many at least. */
const CHEVRONS = {
  [name('chevrons at rest')]: { q: ROWS, at: '.w-card .w-row', n: 3 },
  [name('chevrons in the list view')]: { q: `${ROWS}&wmode=list`, click: GROW, at: '.w-card .w-row', n: 4 },
  [name('chevrons in the small view')]: { q: `${ROWS}&wmode=small`, click: GROW, at: '.w-card .w-row', n: 4 },
  [name('chevrons in the large view')]: { q: `${ROWS}&wmode=large`, click: GROW, at: '.w-card .w-row', n: 2 },
  [name('chevrons on the results')]: { q: SEARCH, at: '.wsp-item', n: 3 },
  [name('chevrons on a channel page')]: { q: SEARCH, click: '.wsc-open >> .wsc-open >> .wsc-open >> #wcp-tab-playlists', at: '.wcp-item', n: 3 },
};

/** Runs in the page (it references nothing outside its own body): the card and everything on the songs page. */
function measureSongs() {
  const card = document.querySelector('.w-card');
  const page = document.querySelector('.w-songspage');
  if (!card || !page) return { page: false, fails: [] };
  const fails = [];
  const r0 = (n) => Math.round(n * 10) / 10;
  const cls = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName).split(' ').slice(0, 3).join('.');
  const c = card.getBoundingClientRect();
  if (Math.abs(c.width - 833) > 1) fails.push('the card is ' + r0(c.width) + ' px wide (833)');
  if (Math.abs(c.height - 630) > 1.5) fails.push('the card is ' + r0(c.height) + ' px tall (630)');
  if (Math.abs(c.right - 2540) > 1) fails.push('the card ends at x ' + r0(c.right) + ' (2540)');
  if (Math.abs(c.top - 20) > 1) fails.push('the card starts at y ' + r0(c.top) + ' (20)');
  const inside = (b, o) => b.left >= o.left - 0.5 && b.right <= o.right + 0.5 && b.top >= o.top - 0.5 && b.bottom <= o.bottom + 0.5;
  for (const sel of ['.sp-back', '.yt-songthumb', '.sp-name', '.sp-line', '.yt-playall', '.yt-shuffle', '.yt-pin', '.yt-refresh', '.yt-openyt', '.yt-rowscroll']) {
    const e = page.querySelector(sel);
    if (e && !inside(e.getBoundingClientRect(), c)) fails.push(sel.slice(1) + ' leaves the card');
  }
  for (const e of page.querySelectorAll('button')) {
    if (e.getAttribute('aria-hidden') === 'true') continue;
    const b = e.getBoundingClientRect();
    if (b.width < 39.5 || b.height < 39.5) { fails.push('control ' + cls(e) + ' is ' + r0(b.width) + ' by ' + r0(b.height) + ' (40 at least)'); break; }
  }
  for (const e of page.querySelectorAll('*')) {
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + cls(e)); break; }
  }
  const line = page.querySelector('.sp-line');
  if (line && line.scrollWidth > line.clientWidth + 1) fails.push('the count line is cut');
  // The cover, and its picture inside it.
  const cover = page.querySelector('.yt-songthumb');
  const k = cover ? cover.getBoundingClientRect() : null;
  for (const e of cover ? cover.querySelectorAll('.w-thumbpic, img') : []) {
    if (!inside(e.getBoundingClientRect(), k)) { fails.push('a picture leaves the cover'); break; }
  }
  // The rows: inside the scroll, each cell clear of the next, the length never cut.
  const sc = page.querySelector('.yt-rowscroll').getBoundingClientRect();
  const rows = [...page.querySelectorAll('.yt-row')];
  for (const row of rows) {
    const b = row.getBoundingClientRect();
    if (b.left < sc.left - 0.5 || b.right > sc.right + 0.5) { fails.push('a row sticks out of the scroll'); break; }
    const cells = ['.yt-n', '.yt-title', '.yt-chan', '.yt-len'].map((s) => row.querySelector(s));
    const len = cells[3];
    if (len.scrollWidth > len.clientWidth + 1 && getComputedStyle(len).overflow !== 'visible') { fails.push('a length is cut'); break; }
    if (cells[1].getBoundingClientRect().width < 120) { fails.push('a title is ' + r0(cells[1].getBoundingClientRect().width) + ' px wide (120 at least)'); break; }
    let over = false;
    for (let i = 0; i < 3; i += 1) {
      const x = document.createRange();
      x.selectNodeContents(cells[i + 1]);
      if (cells[i].getBoundingClientRect().right > x.getBoundingClientRect().left + 0.5) over = true;
    }
    if (over) { fails.push('the words of a row run into each other'); break; }
  }
  const work = document.querySelector('.u-work');
  if (work && getComputedStyle(work).visibility !== 'hidden') {
    const b = work.getBoundingClientRect();
    if (b.width && b.right > c.left && b.bottom > c.top) fails.push('the work layer shows under the card');
  }
  return {
    page: true, fails, rows: rows.length,
    square: !!k && Math.abs(k.width - 248) < 1 && Math.abs(k.height - 248) < 1,
    wide: !!k && Math.abs(k.width - 248) < 1 && Math.abs(k.height - 140) < 1,
    yt: !!page.querySelector('.yt-refresh') && !!page.querySelector('.yt-openyt') && !!page.querySelector('.yt-pin'),
    openWorks: !page.querySelector('.yt-openyt') || !page.querySelector('.yt-openyt').disabled,
    on: page.querySelectorAll('.yt-row.on .sp-bars, .yt-row.on .yt-n svg, .yt-row.on .yt-n > *').length > 0,
    lost: !!page.querySelector('.yt-row.lost'),
    line: line ? line.textContent : '',
    text: page.querySelector('.yt-rowscroll').textContent.slice(0, 300),
  };
}

/** Runs in the page: every chevron on screen is 40 px, clear of the other buttons of its row, and drawn inside it. */
function measureChevrons() {
  const fails = [];
  const r0 = (n) => Math.round(n * 10) / 10;
  let n = 0;
  for (const e of document.querySelectorAll('.w-songsbtn')) {
    const b = e.getBoundingClientRect();
    if (b.width === 0) continue;
    n += 1;
    const host = e.parentElement;
    const label = e.getAttribute('aria-label') || '';
    if (!label.startsWith('Songs in ')) fails.push('a chevron is named "' + label + '"');
    if (b.width < 39.5 || b.height < 39.5) fails.push('a chevron is ' + r0(b.width) + ' by ' + r0(b.height) + ' (40 at least)');
    const h = host.getBoundingClientRect();
    if (b.left < h.left - 0.5 || b.right > h.right + 0.5 || b.top < h.top - 0.5 || b.bottom > h.bottom + 0.5) fails.push('a chevron leaves its row');
    for (const o of host.querySelectorAll('.w-mini, .ws-add')) {
      const k = o.getBoundingClientRect();
      if (k.width && Math.min(k.right, b.right) - Math.max(k.left, b.left) > 0.5 && Math.min(k.bottom, b.bottom) - Math.max(k.top, b.top) > 0.5) fails.push('a chevron covers the ' + String(o.className).split(' ')[0]);
    }
    const label2 = host.querySelector('.w-label, .wcp-title');
    if (label2 && label2.getBoundingClientRect().width < 80) fails.push('a name beside a chevron is ' + r0(label2.getBoundingClientRect().width) + ' px wide (80 at least)');
    const name2 = host.querySelector('.w-play .w-label, .wcp-title');
    if (name2 && getComputedStyle(e).position !== 'absolute') {
      const k = name2.getBoundingClientRect();
      if (k.right > b.left + 0.5) fails.push('a chevron covers a name');
    }
  }
  return { n, fails: [...new Set(fails)] };
}

const only = (...names) => (v) => names.some((n) => v.name === name(n));
const FAIL = 'FAIL watch songs page: ';
const brk = (css, words, ...names) => ({ css, expect: new RegExp(`^ *${FAIL}${words}`, 'm'), appliesTo: only(...names) });
const state = (title, q, expect, actions) => ({ screen: 'unwind', name: `watch songs page: ${title}`, query: q, custom: true, expect, ...(actions ? { actions } : {}) });

export default {
  name: 'watch-songs-page',
  gallery: {
    states: [
      state('a YouTube Music list that plays', `${IN}&wlist=three&wsongs=on&ytmusic=full`, ['Electronic Euphoria', 'Shuffle', 'Afterglow Avenue']),
      state('a YouTube playlist', `${IN}&wlist=three&wsongs=yt`, ['Night Drive', '41 videos', 'Only on YouTube']),
      state('a playlist made on the wall', `${IN}&wown=lists&wsongs=own`, ['Friday wind down', '12 videos']),
      state('one song', `${IN}&wlist=three&wsongs=one`, ['One good song', '1 video']),
      state('two hundred songs', `${IN}&wlist=three&wsongs=many`, ['Two hundred songs', '50+ videos']),
      state('a pressed song the player does not have, long names', `${IN}&wlist=three&wsongs=lost&ytlib=long`, ['Not in the player']),
      state('no songs', `${IN}&wlist=three&wsongs=yt&ytlib=empty`, ['No videos in this playlist.']),
      state('a click on bare page closes the page', `${IN}&wlist=three&wsongs=on&ytmusic=full`, ['Watch list', '!Afterglow Avenue'], steps('wait:600', 'bare', 'wait:600')),
      state('an album pressed on Discover', LISTEN, ['Southern Soul', 'Album', 'Watch list', 'Shuffle'], steps(SWITCH, DISCOVER, COVER, 'wait:900')),
      state('signed out', `${BASE}&youtube=out&wlist=three&wsongs=yt`, ['Night Drive']),
      state('chevrons, small view', `${ROWS}&wmode=small`, ['Electronic Euphoria', 'Friday wind down'], steps('hover:.w-card', 'wait:1800')),
      state('chevrons, large view', `${ROWS}&wmode=large`, ['Electronic Euphoria', 'Friday wind down'], steps('hover:.w-card', 'wait:1800')),
    ],
  },
  fit: {
    variants: [
      ...Object.entries(PAGES).map(([n, w]) => ({ name: n, q: `?${w.q}`, checks: ['.w-card'], late: true, ...(w.click ? { click: w.click } : {}) })),
      ...Object.entries(CHEVRONS).map(([n, w]) => ({ name: n, q: `?${w.q}`, checks: ['.w-card'], late: true, ...(w.click ? { click: w.click } : {}) })),
    ],
    measurements: { songsPage: measureSongs, songsChevrons: measureChevrons },
    rules: {
      songsPage: (variant, results, emit) => {
        const want = PAGES[variant.name];
        const m = results.songsPage;
        if (!want || !m) return false;
        const fails = (m.fails || []).slice();
        if (!m.page) fails.push('the page did not open');
        else {
          if (m.rows !== want.rows) fails.push(`${m.rows} rows (${want.rows})`);
          if (want.square ? !m.square : !m.wide) fails.push(`the cover is not ${want.square ? '248 by 248' : '248 by 140'}`);
          if (m.yt !== want.yt) fails.push(want.yt ? 'Refresh, Open in YouTube or Pin is missing' : 'YouTube buttons on a playlist made on the wall');
          if (!m.openWorks) fails.push('Open in YouTube is switched off');
          if (want.line && m.line !== want.line) fails.push(`the count line reads "${m.line}"`);
          if (want.on && !m.on) fails.push('no row is marked as playing');
          if (want.lost && !m.lost) fails.push('no row says the player does not have it');
          if (want.says && (want.says === 'state' ? !m.text.trim() : !m.text.includes(want.says))) fails.push('the rows say nothing');
        }
        for (const f of fails) emit(`  ${FAIL}${f}`);
        if (fails.length) return true;
        emit(`  ok   watch songs page: the card is 833 by 630 with its right edge at 2540, ${m.rows} rows, controls 40 px or more, text 16 px or more`);
        return false;
      },
      songsChevrons: (variant, results, emit) => {
        const want = CHEVRONS[variant.name];
        const m = results.songsChevrons;
        if (!want || !m) return false;
        const fails = (m.fails || []).slice();
        if (m.n < want.n) fails.push(`${m.n} chevrons (${want.n} at least)`);
        for (const f of fails) emit(`  ${FAIL}${f}`);
        if (fails.length) return true;
        emit(`  ok   watch songs page: ${m.n} chevrons, each 40 px, inside its row and clear of the name and the other buttons`);
        return false;
      },
    },
    breaks: {
      'songspage-narrow': brk('.w-card.songs { width: 700px !important; margin-left: -160px !important; }', 'the card is 700 px wide', 'a YouTube playlist'),
      'songspage-short': brk('.w-card.songs { height: 480px !important; }', 'the card is 480 px tall', 'one song'),
      'songspage-right-edge': brk('.w-card.songs { margin-left: -333px !important; }', 'the card ends at x 2500', 'a YouTube playlist'),
      'songspage-top': brk('.w-card.songs { margin-top: 30px !important; }', 'the card starts at y 50', 'a YouTube playlist'),
      'songspage-control-out': brk('.yt-refreshrow { margin-top: 400px !important; }', 'yt-refresh leaves the card', 'a YouTube playlist'),
      'songspage-small-control': brk('.w-songspage .sp-back { width: 30px !important; height: 30px !important; }', 'control sp-back is 30 by 30', 'one song'),
      'songspage-small-text': brk('.w-songspage .yt-chan { font-size: 13px !important; }', 'text under 16 px in yt-chan', 'two hundred songs'),
      'songspage-cover': brk('.w-songspage .yt-songthumb { width: 120px !important; height: 120px !important; }', 'the cover is not 248 by 248', 'a YouTube Music list that plays'),
      'songspage-cover-spill': brk('.w-songcover { position: static !important; }', 'a picture leaves the cover', 'a YouTube playlist'),
      'songspage-row-out': brk('.w-songspage .yt-row { width: 700px !important; }', 'a row sticks out of the scroll', 'two hundred songs'),
      'songspage-title-narrow': brk('.w-songspage .yt-title { max-width: 60px !important; }', 'a title is 60 px wide', 'long names'),
      'songspage-line-cut': brk('.w-songspage .sp-line { max-width: 90px !important; }', 'the count line is cut', 'a playlist made on the wall, shuffle on'),
      'songspage-button-gone': brk('.w-songspage .yt-openyt { display: none !important; }', 'control .*yt-openyt is 0 by 0', 'no songs'),
      'songspage-chevron-small': brk('.w-songsbtn { width: 30px !important; }', 'a chevron is 30 by 40', 'chevrons at rest', 'chevrons on the results'),
      'songspage-chevron-over-pencil': brk('.w-list.m-large .w-row > .w-songsbtn { right: 42px !important; }', 'a chevron covers the w-mini', 'chevrons in the large view'),
      'songspage-chevron-over-plus': brk('.wcp-songs { right: 4px !important; }', 'a chevron covers the ws-add', 'chevrons on a channel page'),
      'songspage-chevron-gone': brk('.w-songsbtn { display: none !important; }', '0 chevrons', 'chevrons in the small view', 'chevrons in the list view'),
    },
  },
};
