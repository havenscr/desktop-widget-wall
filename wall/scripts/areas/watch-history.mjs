import { measureWatchBox, watchBoxRule } from '../lib/watch-box.mjs';
// The Watch card's "Recently played" panel (approved mockup B): clicking the empty search box shows the play history in
// the card, on its Played tab (the Searched tab has its own area, `watch-search-history.mjs`). Gallery states for the panel, its empty state and the hover buttons; fit variants (list of 34, empty, long
// titles, hover) with one browser measurement, its rule (labels and titles are never cut, text 16 px or more, the 16 px
// gutter, the hover buttons clear of the time left) and a deliberate break for each rule. Everything this area needs lives here.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&youtube=in&wlist=three&wlook=sky';
const OPEN = '.w-paste';
const ROW1 = '.wh-item:nth-child(1)';
const steps = (...s) => s.join(' >> ');
const state = (name, expect, actions, hist = '34') => ({ screen: 'unwind', name: `watch history: ${name}`, query: `${BASE}&whist=${hist}`, custom: true, expect, actions });

/**
 * Runs in the page (it references nothing outside its own body). The Watch card while "Recently played" shows: the header line
 * (the Played | Searched switch on Played with its count, the way back), rows with an 80 by 45 picture, a title and a "channel, time" line that
 * wrap and are never cut, the time left or Live or Watched on the right, and the hover buttons (Replay, Save) clear of that text.
 * Text 16 px or more; buttons 32 px each way; a 16 px gutter at the card's edges; the list stays below the search box.
 */
function measureWatchHistory() {
  const fails = [];
  const card = document.querySelector('.w-card');
  const wh = card && card.querySelector('.wh');
  if (!card || !wh) return { wh: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName);
  const c = card.getBoundingClientRect();
  const content = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
  const items = [...wh.querySelectorAll('.wh-item')];
  const bar = wh.querySelector('.wh-bar');
  // The header is the Played | Searched switch (approved mockup B of the search history) and the way back.
  for (const sel of ['.wh-tabs', '#wh-tab-played', '#wh-tab-searched', '.ws-back']) if (!wh.querySelector(sel)) fails.push('the header holds no ' + sel);
  if (!/^Played \d+$/.test(((wh.querySelector('#wh-tab-played') || {}).textContent || '').replace(/\s+/g, ' ').trim()) || wh.querySelector('#wh-tab-played')?.getAttribute('aria-selected') !== 'true') fails.push('the header does not open on "Played" with its count');
  if (bar) {
    const a = ['#wh-tab-played', '#wh-tab-searched', '.ws-back'].map((s) => wh.querySelector(s)?.getBoundingClientRect()).filter(Boolean);
    for (let i = 1; i < a.length; i += 1) if (a[i].left < a[i - 1].right - 0.5) { fails.push('the header line overlaps itself'); break; }
    if (a.length && a[0].left - c.left < 15.5) fails.push('the header starts ' + r0(a[0].left - c.left) + ' px from the card edge (16 gutter)');
    if (a.length && c.right - a[a.length - 1].right < 15.5) fails.push('the header ends ' + r0(c.right - a[a.length - 1].right) + ' px from the card edge (16 gutter)');
  }
  // Nothing is cut: no ellipsis, no clipped width, no clipped height; every label and title is in the page in full.
  for (const e of wh.querySelectorAll('.wh-tab, .ws-back, .wh-title, .wh-meta, .wh-right, .wh-empty *')) {
    if (!(e.textContent || '').trim()) continue;
    const cs = getComputedStyle(e);
    const cut = cs.textOverflow === 'ellipsis' || e.scrollWidth > e.clientWidth + 1 || (cs.display !== 'inline' && e.scrollHeight > e.clientHeight + 1);
    if (cut) { fails.push('a ' + name(e).split(' ')[0] + ' is cut: "' + (e.textContent || '').trim().slice(0, 30) + '"'); break; }
  }
  const rows = [...wh.querySelectorAll('button.wh-play')];
  for (const e of rows) {
    const t = e.querySelector('.wh-thumb')?.getBoundingClientRect();
    if (t && (Math.abs(t.width - 80) > 1 || Math.abs(t.height - 45) > 1)) { fails.push('a row picture is ' + r0(t.width) + ' by ' + r0(t.height) + ' (80 by 45)'); break; }
  }
  for (const e of items) { const b = e.getBoundingClientRect(); if (b.height < 55.5) { fails.push('a row is ' + r0(b.height) + ' px tall (56 at least)'); break; } }
  const rights = rows.map((e) => e.querySelector('.wh-right')).filter((e) => e && e.textContent).map((e) => content(e).right);
  if (rights.length && Math.max(...rights) - Math.min(...rights) > 1) fails.push('the times left are not right aligned');
  const lefts = rows.map((e) => Math.round(e.querySelector('.wh-text').getBoundingClientRect().left));
  if (new Set(lefts).size > 1) fails.push('the row texts do not start at one edge');
  for (const e of rows) {
    const b = e.getBoundingClientRect();
    if (b.left - c.left < 15.5) { fails.push('a row starts ' + r0(b.left - c.left) + ' px from the card edge (16 gutter)'); break; }
  }
  // The hover buttons take the place of the time left (it fades out): shown, 32 px or more, inside the row, inside the time column, clear of the title and the line under it.
  const shown = items.filter((e) => parseFloat(getComputedStyle(e.querySelector('.wh-acts')).opacity) > 0.9);
  for (const e of shown) {
    const right = e.querySelector('.wh-right');
    const btns = [...e.querySelectorAll('.wh-act')];
    if (btns.length !== 2) fails.push('a row has ' + btns.length + ' hover buttons (2)');
    for (const b of btns) { const r = b.getBoundingClientRect(); if (r.width < 31.5 || r.height < 31.5) { fails.push('a hover button is ' + r0(r.width) + ' by ' + r0(r.height) + ' (32 at least)'); break; } }
    if (right && right.textContent && parseFloat(getComputedStyle(right).opacity) > 0.1) fails.push('the time left "' + right.textContent + '" shows under the hover buttons');
    const row = e.getBoundingClientRect();
    for (const b of btns) { const r = b.getBoundingClientRect(); if (r.right > row.right + 0.5 || r.top < row.top - 0.5 || r.bottom > row.bottom + 0.5) { fails.push('a hover button leaves its row'); break; } }
    if (btns.length) {
      const left = btns[0].getBoundingClientRect().left;
      for (const t of e.querySelectorAll('.wh-title, .wh-meta')) if (content(t).right > left - 7.5) { fails.push('the hover buttons cover the ' + name(t) + ' text'); break; }
    }
  }
  // Titles: two lines at the most at 18 px, stepping down to 16 px; only at 16 px a third line, never a cut.
  let three = 0;
  for (const e of rows) {
    const t = e.querySelector('.wh-title');
    const fs = parseFloat(getComputedStyle(t).fontSize);
    const lines = Math.round(t.getBoundingClientRect().height / (fs * 1.25));
    if (fs < 15.99) { fails.push('a title is ' + r0(fs) + ' px (16 at least)'); break; }
    if (lines > 3) { fails.push('a title runs to ' + lines + ' lines'); break; }
    if (lines > 2 && fs > 16.01) { fails.push('a title runs to ' + lines + ' lines at ' + r0(fs) + ' px (2 lines, or 3 only at 16 px)'); break; }
    if (lines > 2) three += 1;
    if (lines === 1 && e.getBoundingClientRect().height > 60.5) { fails.push('a row with a one-line title is ' + r0(e.getBoundingClientRect().height) + ' px tall (60 at most)'); break; }
  }
  // The line under the title: the time never breaks across lines, and a short line is one line.
  for (const m of wh.querySelectorAll('.wh-meta')) {
    const when = m.querySelector('.wh-when');
    if (when && when.getClientRects().length > 1) { fails.push('the time "' + when.textContent + '" breaks across lines'); break; }
    if ((m.textContent || '').length <= 40 && m.getBoundingClientRect().height > 21) { fails.push('the line "' + (m.textContent || '').slice(0, 30) + '" wraps'); break; }
  }
  for (const e of card.querySelectorAll('*')) {
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + name(e)); break; }
  }
  for (const e of wh.querySelectorAll('button')) {
    if (e.classList.contains('wh-play')) continue;
    const b = e.getBoundingClientRect();
    if (b.width && (b.width < 31.5 || b.height < 31.5)) fails.push('control ' + name(e) + ' is ' + r0(b.width) + ' by ' + r0(b.height) + ' (32 at least)');
  }
  const sc = wh.querySelector('.wh-scroll');
  const field = card.querySelector('.w-field')?.getBoundingClientRect();
  // The box sits under the card head, above the history: the list starts below its foot.
  if (sc && field && sc.getBoundingClientRect().top < field.bottom - 0.5) fails.push('the history runs into the search box');
  if (items.length > 6 && sc && sc.scrollHeight <= sc.clientHeight + 1) fails.push('more than 6 rows but the list does not scroll');
  for (const e of wh.querySelectorAll('.wh-bar *')) { const b = e.getBoundingClientRect(); if (b.width && (b.left < c.left - 0.5 || b.right > c.right + 0.5)) { fails.push(name(e) + ' sticks out of the card'); break; } }
  return { wh: true, three, rows: rows.length, empty: !!wh.querySelector('.wh-empty'), shown: shown.length, live: !!wh.querySelector('.wh-badge.live'), list: !!wh.querySelector('.wh-list'), fails };
}

const variant = (name, hist, click) => ({ name: `Watch history, ${name}`, q: `?${BASE}&whist=${hist}`, checks: ['.w-card'], click });
const LISTV = 'Watch history, list of 34';
const EMPTYV = 'Watch history, empty';
const LONGV = 'Watch history, long titles';
const HOVERV = 'Watch history, hover on a row';

export default {
  name: 'watch-history',
  gallery: {
    states: [
      state('34 played', ['Played', '34', 'Searched', '← Watch list', 'Glass Harbor', 'Mira Vale', '2:38 left', 'Live', 'Watched', 'Stopped on song 4 of 24'], steps(OPEN, 'is:.wh-list')),
      state('empty', ['Played', 'Nothing played yet', 'Videos you play on the wall show here for 30 days'], steps(OPEN, 'is:.wh-empty'), '0'),
      state('hover on a row', ['Glass Harbor', '2:38 left'], steps(OPEN, `hover:${ROW1}`, 'is:.wh-acts')),
      state('long titles', ['A very long title about harbour lights'], steps(OPEN, 'is:.wh-list'), 'long'),
    ],
  },
  fit: {
    variants: [
      variant('list of 34', '34', OPEN),
      variant('empty', '0', OPEN),
      variant('long titles', 'long', OPEN),
      variant('hover on a row', '34', steps(OPEN, `hover:${ROW1}`)),
    ],
    measurements: { watchBoxHistory: measureWatchBox, watchHistory: measureWatchHistory },
    rules: {
      watchBoxHistory: watchBoxRule('watchBoxHistory', 'history', (v) => v.name === LISTV),
      watchHistory: (variant, results, emit) => {
        const m = results.watchHistory;
        if (!variant.name.startsWith('Watch history, ') || !m) return false;
        const fails = m.fails.slice();
        if (!m.wh) fails.push('no history panel was drawn (the click never opened it)');
        else {
          if (variant.name === EMPTYV && (!m.empty || m.rows)) fails.push('the empty state did not show alone');
          if (variant.name !== EMPTYV && (!m.list || m.rows < 5)) fails.push('the rows did not show (' + m.rows + ')');
          if (variant.name === LISTV && m.rows !== 34) fails.push(m.rows + ' rows (34)');
          if (variant.name === LISTV && !m.live) fails.push('the live stream has no red LIVE badge');
          if (variant.name === HOVERV && m.shown !== 1) fails.push(m.shown + ' rows show their buttons (1)');
        }
        for (const f of fails) emit(`  FAIL watch history: ${f}`);
        if (fails.length) return true;
        emit('  ok   watch history (' + m.three + ' titles on three lines): header, 80 by 45 pictures, titles and lines in full (none cut), times right aligned, a 16 px gutter, hover buttons 32 px in the time column (the time left fades), titles two lines or three at 16 px, one-line times, text 16 px or more, the list below the search box');
        return false;
      },
    },
    breaks: {
      'watchbox-moves-history': { css: '.w-card.own-tall > .w-field { margin-top: 14px !important; }', expect: /^ *FAIL watch box \(history\): the search box top is [\d.]+ px under the card top/m, appliesTo: (v) => v.name === LISTV },
      'watchbox-history-gap': { css: '.wh-bar { margin-top: 2px !important; }', expect: /^ *FAIL watch box \(history\): the gap from the search box to the wh-bar is [\d.]+ px/m, appliesTo: (v) => v.name === LISTV },
      'watchhistory-title-cut': { css: '.wh-title { white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }', expect: /^ *FAIL watch history: a wh-title is cut/m, appliesTo: (v) => v.name === LONGV },
      'watchhistory-label-cut': { css: '.wh-tab { width: 40px !important; overflow: hidden !important; }', expect: /^ *FAIL watch history: a wh-tab is cut/m, appliesTo: (v) => v.name === LISTV },
      'watchhistory-small-text': { css: '.wh-meta { font-size: 13px !important; }', expect: /^ *FAIL watch history: text under 16 px/m, appliesTo: (v) => v.name === LISTV },
      'watchhistory-buttons-cover-text': { css: '.wh-item.fit-hover .wh-right { opacity: 1 !important; }', expect: /^ *FAIL watch history: the time left ".*" shows under the hover buttons/m, appliesTo: (v) => v.name === HOVERV },
      'watchhistory-title-lines': { css: '.wh-title { font-size: 26px !important; }', expect: /^ *FAIL watch history: a title runs to \d+ lines at 26 px/m, appliesTo: (v) => v.name === LONGV },
      'watchhistory-meta-wrap': { css: '.wh-meta { display: block !important; max-width: 120px !important; }', expect: /^ *FAIL watch history: the line ".*" wraps/m, appliesTo: (v) => v.name === LISTV },
      'watchhistory-row-tall': { css: '.wh-play { min-height: 90px !important; }', expect: /^ *FAIL watch history: a row with a one-line title is/m, appliesTo: (v) => v.name === LISTV },
      'watchhistory-gutter': { css: '.wh-bar { margin-left: -12px !important; }', expect: /^ *FAIL watch history: the header starts/m, appliesTo: (v) => v.name === LISTV },
      'watchhistory-picture': { css: '.wh-thumb { width: 60px !important; }', expect: /^ *FAIL watch history: a row picture is/m, appliesTo: (v) => v.name === LISTV },
      'watchhistory-times-left': { css: '.wh-right { text-align: left !important; flex: 1 !important; }', expect: /^ *FAIL watch history: the times left are not right aligned/m, appliesTo: (v) => v.name === LISTV },
    },
  },
};
