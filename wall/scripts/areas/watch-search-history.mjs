import { measureWatchBox, watchBoxRule } from '../lib/watch-box.mjs';
// The Watch card's Searched tab (approved mockup B, "Played and Searched tabs"): the empty search box opens the history
// panel, whose bar is a Played | Searched switch. Gallery states for the tab, its typing state, long searches and the empty
// state; fit variants with one browser measurement, its rule (searches wrap in full and never spill or get cut, text 16 px
// or more, controls 32 px, the 16 px gutter, the list and its foot below the search box) and a deliberate break for each rule.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&youtube=in&wlist=three&wlook=sky&whist=34';
const OPEN = '.w-paste';
const TAB = '#wh-tab-searched';
const steps = (...s) => s.join(' >> ');
const state = (name, expect, actions, kind = '7') => ({ screen: 'unwind', name: `watch searches: ${name}`, query: `${BASE}&wsearch=${kind}`, custom: true, expect, actions });

/**
 * Runs in the page (it references nothing outside its own body). The Watch card while the Searched tab shows: the tab switch
 * and the way back on one line inside the card, rows (icon tile, the words, "when · results", remove and search again), and
 * the foot line or the Enter hint. Nothing spills out of its row or the card, no search is cut, text 16 px or more, every
 * control 32 px each way, a 16 px gutter, and the list and its foot stay below the search box.
 */
function measureWatchSearches() {
  const fails = [];
  const card = document.querySelector('.w-card');
  const wh = card && card.querySelector('.wh');
  if (!card || !wh) return { wh: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName);
  const c = card.getBoundingClientRect();
  const tabs = [...wh.querySelectorAll('[role="tab"]')];
  const on = tabs.find((t) => t.getAttribute('aria-selected') === 'true');
  if (tabs.length !== 2) fails.push(tabs.length + ' tabs (2)');
  if (!on || !/^Searched/.test(on.textContent || '')) fails.push('the Searched tab is not the one selected');
  const bar = [wh.querySelector('.wh-tabs'), wh.querySelector('.ws-back')].filter(Boolean).map((e) => e.getBoundingClientRect());
  if (bar.length === 2 && bar[1].left < bar[0].right - 0.5) fails.push('the tabs and the Watch list button overlap');
  if (bar.length === 2 && Math.abs(bar[0].top + bar[0].height / 2 - (bar[1].top + bar[1].height / 2)) > 1) fails.push('the tabs and the Watch list button are not on one line');
  if (bar.length && bar[0].left - c.left < 15.5) fails.push('the tabs start ' + r0(bar[0].left - c.left) + ' px from the card edge (16 gutter)');
  for (const e of wh.querySelectorAll('.wh-bar *, .whs-item, .whs-item *, .whs-foot, .whs-foot *, .whs-hint')) {
    const b = e.getBoundingClientRect();
    if (b.width && (b.left < c.left + 15.5 || b.right > c.right - 15.5)) { fails.push('a ' + name(e).split(' ')[0] + ' leaves the 16 px gutter (' + r0(b.left - c.left) + ', ' + r0(c.right - b.right) + ')'); break; }
  }
  const items = [...wh.querySelectorAll('.whs-item')];
  for (const li of items) {
    const row = li.getBoundingClientRect();
    for (const e of li.querySelectorAll('*')) {
      const b = e.getBoundingClientRect();
      if (b.width && (b.left < row.left - 0.5 || b.right > row.right + 0.5 || b.top < row.top - 0.5 || b.bottom > row.bottom + 0.5)) { fails.push('a ' + name(e).split(' ')[0] + ' spills out of its row'); break; }
    }
    // The text itself (not its box, which a flex column holds to the row's width): it ends clear of the buttons.
    const words = li.querySelector('.whs-words');
    const acts = li.querySelector('.whs-act');
    if (words && acts) {
      const r = document.createRange();
      r.selectNodeContents(words);
      if (r.getBoundingClientRect().right > acts.getBoundingClientRect().left - 7.5) { fails.push('a search runs under its buttons'); break; }
    }
    if (row.height < 53.5) { fails.push('a row is ' + r0(row.height) + ' px tall (54 at least)'); break; }
  }
  // Nothing is cut: no ellipsis, no clipped width or height; every search is in the page in full.
  for (const e of wh.querySelectorAll('.wh-tab, .ws-back, .whs-words, .whs-meta, .whs-foot span, .whs-clear, .whs-hint, .wh-empty *')) {
    if (!(e.textContent || '').trim()) continue;
    const cs = getComputedStyle(e);
    if (cs.textOverflow === 'ellipsis' || e.scrollWidth > e.clientWidth + 1 || (cs.display !== 'inline' && e.scrollHeight > e.clientHeight + 1)) { fails.push('a ' + name(e).split(' ')[0] + ' is cut: "' + (e.textContent || '').trim().slice(0, 30) + '"'); break; }
  }
  for (const e of card.querySelectorAll('.wh *')) {
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + name(e)); break; }
  }
  for (const e of wh.querySelectorAll('button:not(.whs-play)')) {
    const b = e.getBoundingClientRect();
    if (b.width && (b.width < 31.5 || b.height < 31.5)) { fails.push('control ' + name(e) + ' is ' + r0(b.width) + ' by ' + r0(b.height) + ' (32 at least)'); break; }
  }
  const field = card.querySelector('.w-field')?.getBoundingClientRect();
  for (const s of ['.whs-scroll', '.whs-foot', '.whs-hint']) {
    const e = wh.querySelector(s);
    if (e && field && e.getBoundingClientRect().top < field.bottom - 0.5) fails.push('the ' + s.slice(1) + ' runs into the search box');
  }
  const lit = [...wh.querySelectorAll('.whs-words b')].map((b) => b.textContent);
  return { wh: true, rows: items.length, lit, hint: (wh.querySelector('.whs-hint') || {}).textContent || '', foot: !!wh.querySelector('.whs-foot'), empty: !!wh.querySelector('.wh-empty'), fails };
}

const variant = (name, kind, click) => ({ name: `Watch searches, ${name}`, q: `?${BASE}&wsearch=${kind}`, checks: ['.w-card'], click });
const LISTV = 'Watch searches, seven';
const LONGV = 'Watch searches, long searches';
const TYPEV = 'Watch searches, typing';
const EMPTYV = 'Watch searches, empty';

export default {
  name: 'watch-search-history',
  gallery: {
    states: [
      state('seven searched', ['Played', 'Searched', '← Watch list', 'lofi beats to study', '18 results', 'Last 30 days, newest first', 'Clear search history'], steps(OPEN, TAB, 'is:.whs-list')),
      state('typing lo', ['lofi beats to study', 'lofi hip hop radio', 'to search YouTube for'], steps(OPEN, TAB, 'type:.w-paste=lo', 'is:.whs-hint')),
      state('long searches', ['a very long search about harbour lights', 'Clear search history'], steps(OPEN, TAB, 'is:.whs-list'), 'long'),
      state('empty', ['No searches yet', 'Searches you run show here for 30 days'], steps(OPEN, TAB, 'is:.wh-empty'), '0'),
    ],
  },
  fit: {
    variants: [variant('seven', '7', steps(OPEN, TAB)), variant('long searches', 'long', steps(OPEN, TAB)), variant('typing', '7', steps(OPEN, TAB, 'type:.w-paste=lo')), variant('empty', '0', steps(OPEN, TAB))],
    measurements: { watchBoxSearched: measureWatchBox, watchSearches: measureWatchSearches },
    rules: {
      watchBoxSearched: watchBoxRule('watchBoxSearched', 'searched', (v) => v.name === LISTV),
      watchSearches: (variant, results, emit) => {
        const m = results.watchSearches;
        if (!variant.name.startsWith('Watch searches, ') || !m) return false;
        const fails = m.fails.slice();
        if (!m.wh) fails.push('no history panel was drawn (the click never opened it)');
        else {
          if (variant.name === LISTV && (m.rows !== 7 || !m.foot)) fails.push(m.rows + ' rows and ' + (m.foot ? 'a' : 'no') + ' foot line (7 rows and the foot line)');
          if (variant.name === LONGV && m.rows !== 5) fails.push(m.rows + ' rows (5)');
          if (variant.name === TYPEV && (m.rows !== 2 || m.lit.join() !== 'lo,lo' || !/search YouTube for/.test(m.hint))) fails.push('typing "lo" shows ' + m.rows + ' rows, lit "' + m.lit.join() + '", hint "' + m.hint + '" (2 rows, both lit, the Enter hint)');
          if (variant.name === EMPTYV && (!m.empty || m.rows)) fails.push('the empty state did not show alone');
        }
        for (const f of fails) emit(`  FAIL watch searches: ${f}`);
        if (fails.length) return true;
        emit('  ok   watch searches (' + m.rows + ' rows): tabs and the way back on one line, searches in full (none cut, none spill), the 16 px gutter, rows 54 px, controls 32 px, text 16 px or more, the list and its foot below the search box');
        return false;
      },
    },
    breaks: {
      'watchbox-moves-searched': { css: '.w-card.own-tall > .w-field { margin-top: 14px !important; }', expect: /^ *FAIL watch box \(searched\): the search box top is [\d.]+ px under the card top/m, appliesTo: (v) => v.name === LISTV },
      'watchsearches-cut': { css: '.whs-words { white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }', expect: /^ *FAIL watch searches: a whs-words is cut/m, appliesTo: (v) => v.name === LONGV },
      'watchsearches-spill': { css: '.whs-words { white-space: nowrap !important; overflow-wrap: normal !important; }', expect: /^ *FAIL watch searches: a search runs under its buttons/m, appliesTo: (v) => v.name === LONGV },
      'watchsearches-small-text': { css: '.whs-meta { font-size: 14px !important; }', expect: /^ *FAIL watch searches: text under 16 px/m, appliesTo: (v) => v.name === LISTV },
      'watchsearches-small-control': { css: '.whs-act { width: 24px !important; height: 24px !important; }', expect: /^ *FAIL watch searches: control whs-act/m, appliesTo: (v) => v.name === LISTV },
      'watchsearches-gutter': { css: '.wh-bar { margin-left: -12px !important; }', expect: /^ *FAIL watch searches: the tabs start/m, appliesTo: (v) => v.name === LISTV },
      'watchsearches-into-field': { css: '.w-card .ws { margin-top: -80px !important; }', expect: /^ *FAIL watch searches: the (whs-scroll|whs-foot) runs into the search box/m, appliesTo: (v) => v.name === LONGV },
    },
  },
};
