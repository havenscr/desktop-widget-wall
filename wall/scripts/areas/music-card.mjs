// The music card's tall view (the pointer resting on the card opens it into the right third of the wall) and "Play on": its gallery
// states, fit variants, one browser measurement with its rule, and the deliberate breaks. Moved here from the two big
// review scripts; nothing is registered there for it.

import { askLayer } from '../lib/layer-ask.mjs';

/**
 * Runs in the page (it references nothing outside its own body). The tall view: 833 by 624 at wall 1707, 24, above the bottom
 * row, no text under 16 px, every control 32 px or more, nothing cut or out of the card, Play and Shuffle inside their column.
 * At rest (on a Listen state that asks for it): 800 by 462, the Play on chip at the right end of the top row, the chooser
 * inside the wall and the card. Transitions are switched off first, so the box measured is the one the card settles on.
 */
function measureTallMusic() {
  const fails = [];
  const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const st = document.createElement('style');
  st.textContent = '.sp-card { transition: none !important; } .sp-card *, .sp-card *::before { animation: none !important; }';
  document.head.appendChild(st);

  const cardEl = document.querySelector('.sp-card');
  const card = cardEl?.getBoundingClientRect();
  const tall = cardEl?.getAttribute('data-tall') === 'true';
  const layerUp = !!document.querySelector('.main[data-work-shown]');
  const layerAsked = /[?&]layer=up(&|$)/.test(location.search);
  if (layerUp && !layerAsked && !/[?&]layer=either(&|$)/.test(location.search)) fails.push('the work layer is up but this variant did not ask for it');
  if (!layerUp && layerAsked) fails.push('this variant asked for the work layer and it is not up');
  if (!card) return { card: false, tall: false, fails };
  const name = (e) => (e.className?.baseVal ?? e.className ?? e.tagName) || e.tagName;
  // No text under 16 px (the small "not set up" tag of today's switch aside).
  const small = [...cardEl.querySelectorAll('*')].filter((e) => !e.closest('.sp-off') && [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99);
  for (const e of small.slice(0, 3)) fails.push('listen: text under 16 px in ' + name(e) + ' "' + (e.textContent || '').trim().slice(0, 24) + '" (' + getComputedStyle(e).fontSize + ')');
  // A YouTube Music tile title is never cut: no ellipsis, no clipped width or height. Square covers (Saved, and the albums and
  // moods of Discover) keep their name on one line with dots, as drawn; the hover card has it whole.
  for (const e of [...cardEl.querySelectorAll('.yt-grid:not(.square) .yt-tile .sp-tname2')].slice(0, 40)) {
    const cs = getComputedStyle(e);
    if (cs.textOverflow === 'ellipsis' || e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1) fails.push('listen: YouTube tile title is cut "' + (e.textContent || '').trim().slice(0, 24) + '" (' + e.scrollWidth + ' of ' + e.clientWidth + ' wide)');
  }
  // Tiles in one row stay level: every count line in a row starts at the same height.
  const ytRows = new Map();
  for (const t of cardEl.querySelectorAll('.yt-tile')) {
    const c = t.querySelector('.yt-count');
    if (!c) continue;
    const k = Math.round(t.getBoundingClientRect().top);
    (ytRows.get(k) ?? ytRows.set(k, []).get(k)).push(c.getBoundingClientRect().top);
  }
  for (const [, tops] of ytRows) if (Math.max(...tops) - Math.min(...tops) > 1) { fails.push('listen: YouTube tile count lines in one row are not level (' + Math.round(Math.max(...tops) - Math.min(...tops)) + ' px apart)'); break; }
  if (tall) {
    // The tall view: the right third, 833 by 624 at wall 1707, 24, ending above the bottom row (the Hide screen control and the office lights slot).
    const near = (a, b) => Math.abs(a - b) <= 1.5;
    if (!near(card.left, 1707) || !near(card.top, 24) || !near(card.width, 833) || !near(card.height, 624)) fails.push('listen tall: the card is at x ' + Math.round(card.left) + ' to ' + Math.round(card.right) + ', y ' + Math.round(card.top) + ' to ' + Math.round(card.bottom) + ' (833 by 624 at 1707, 24)');
    if (layerUp) fails.push('listen tall: the work layer is shown while the card is tall (it stays down, so the card opens straight to 624)');
    if (card.bottom > 648.5) fails.push('listen tall: the card ends at y ' + Math.round(card.bottom) + ', into the bottom row (648 at most)');
    if (card.left < 0 || card.right > 2540.5 || card.top < 0 || card.bottom > 720) fails.push('listen tall: the card leaves the wall: x ' + Math.round(card.left) + ' to ' + Math.round(card.right) + ', y ' + Math.round(card.top) + ' to ' + Math.round(card.bottom));
    for (const [name, el] of [['Hide screen', document.querySelector('.so-layer')], ['the office lights slot', document.querySelector('[data-slot="office-lights"]')]]) {
      const r = el?.getBoundingClientRect();
      if (r && r.width > 0 && hit(card, r)) fails.push('listen tall: the card covers ' + name);
    }
    // Controls at least 32 px each way (the time bar's track is thin: its grab area, the ::before, is what counts). The 30 by 30 add
    // control of a library row is held to its own size by the library-add area.
    for (const e of cardEl.querySelectorAll('button:not(.yt-add), input, [role="slider"]')) {
      const r = e.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (e.getAttribute('role') === 'slider') {
        const pb = getComputedStyle(e, '::before');
        const grab = r.height - parseFloat(pb.top) - parseFloat(pb.bottom);
        if (!(grab >= 31.5)) fails.push('listen tall: the time bar grab area is ' + Math.round(grab) + ' px tall (32 at least)');
        continue;
      }
      if (r.width < 31.5 || r.height < 31.5) fails.push('listen tall: control ' + name(e) + ' "' + (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 20) + '" is ' + Math.round(r.width) + ' by ' + Math.round(r.height) + ' (32 at least)');
    }
    // Play and Shuffle of an opened list stay inside their 200 px column.
    const sh = cardEl.querySelector('.sp-shead');
    const shb = cardEl.querySelector('.sp-shbtns');
    if (sh && shb) {
      const colBox = sh.getBoundingClientRect();
      for (const b of shb.children) if (b.getBoundingClientRect().right > colBox.right + 0.5) fails.push('listen tall: ' + (b.textContent || '').trim() + ' runs past its column by ' + Math.round(b.getBoundingClientRect().right - colBox.right) + ' px');
    }
    // Nothing cut or sticking out in the header, the tab row, the player row, the opened list's head (the chooser hangs in the top row) and the lines under them.
    for (const root of cardEl.querySelectorAll('.sp-top, .sp-bar, .sp-player, .sp-shead, .sp-qhead, .sp-note')) {
      for (const e of [root, ...root.querySelectorAll('*')]) {
        const r = e.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || e.closest('svg') || e.tagName === 'svg') continue;
        if (r.left < card.left - 0.5 || r.right > card.right + 0.5 || r.top < card.top - 0.5 || r.bottom > card.bottom + 0.5) fails.push('listen tall: ' + name(e) + ' sticks out of the card');
        const cs = getComputedStyle(e);
        if ((cs.overflowX !== 'visible') && e.scrollWidth > e.clientWidth + 1 && cs.textOverflow !== 'ellipsis' && [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) fails.push('listen tall: text clipped in ' + name(e) + ' "' + (e.textContent || '').trim().slice(0, 24) + '" with no ellipsis');
      }
    }
  }
  // Card growth: nothing outside a scroll area lies past the card box, and no box that is not a scroll area holds more than it shows.
  // Cut words: text cut by an ellipsis must carry its full text in a title (the tooltip); never a clipped label with none.
  const nm = (e) => ((e.className?.baseVal ?? e.className) || e.tagName) + '';
  const grew = [];
  const cuts = [];
  const squeezed = [];
  const hiddenOnPurpose = (e) => {
    if (typeof e.checkVisibility === 'function' && !e.checkVisibility({ visibilityProperty: true })) return true;
    for (let p = e; p && p !== cardEl.parentElement; p = p.parentElement) {
      const c = getComputedStyle(p);
      const pr = p.getBoundingClientRect();
      if (c.display === 'none' || c.visibility === 'hidden') return true;
      if (/inset\((50|100)%/.test(c.clipPath) || (c.position === 'absolute' && c.clip !== 'auto' && /rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)/.test(c.clip))) return true;
      if (c.position === 'absolute' && pr.width <= 1.5 && pr.height <= 1.5 && c.overflow !== 'visible') return true;
    }
    return false;
  };
  const scrolls = (v) => v === 'auto' || v === 'scroll';
  for (const e of cardEl.querySelectorAll('*')) {
    const r = e.getBoundingClientRect();
    // A line of words flex-shrunk to 1.5 px or less is squeezed, not hidden: only a deliberately hidden box (display none,
    // visibility hidden, the sr-only clip patterns) may be that small.
    if ((r.width <= 1.5 || r.height <= 1.5) && !e.closest('svg') && !e.closest('.sp-devices') && [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && !hiddenOnPurpose(e)) squeezed.push(nm(e) + ' "' + (e.textContent || '').trim().slice(0, 28) + '" is squeezed to ' + Math.round(r.width * 10) / 10 + ' by ' + Math.round(r.height * 10) / 10 + ' px');
    if (r.width <= 1.5 || r.height <= 1.5 || e.closest('svg') || e.closest('.sp-devices')) continue;
    const cs = getComputedStyle(e);
    // A box inside a scroll area is skipped only along the axis that area scrolls.
    let scrollY = false, scrollX = false;
    for (let p = e.parentElement; p && p !== cardEl; p = p.parentElement) { const pc = getComputedStyle(p); if (scrolls(pc.overflowY)) scrollY = true; if (scrolls(pc.overflowX)) scrollX = true; }
    if (!scrollY && r.bottom > card.bottom + 0.5) grew.push(nm(e) + ' ends at y ' + Math.round(r.bottom) + ' past the card (' + Math.round(card.bottom) + ')');
    if (!scrollX && r.right > card.right + 0.5) grew.push(nm(e) + ' ends at x ' + Math.round(r.right) + ' past the card (' + Math.round(card.right) + ')');
    if (!scrolls(cs.overflowY) && cs.overflowY === 'hidden' && e.scrollHeight > e.clientHeight + 4 && e.clientHeight > 0 && !(cs.webkitLineClamp && cs.webkitLineClamp !== 'none')) grew.push(nm(e) + ' holds ' + e.scrollHeight + ' px in ' + e.clientHeight + ' px');
    e.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const full = (e.textContent || '').trim();
    const clamped = cs.webkitLineClamp && cs.webkitLineClamp !== 'none' && e.scrollHeight > e.clientHeight + 1;
    const direct = [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    const wide = cs.overflowX !== 'visible' && !scrolls(cs.overflowX) && (cs.textOverflow === 'ellipsis' || direct) && e.scrollWidth > e.clientWidth + 1;
    if (full && (wide || clamped)) {
      const tip = e.getAttribute('title') || '';
      if (!tip.includes(full)) cuts.push(nm(e) + ' "' + full.slice(0, 28) + '" is cut (' + (clamped ? 'a line clamp' : e.scrollWidth + ' px in ' + e.clientWidth + ' px') + ') with no full-text title');
    }
  }
  // The player row's title is cut while the time bar beside it keeps more than 40 px of room beyond its smallest width.
  const plt = cardEl.querySelector('.sp-pl-title');
  const seekEl = cardEl.querySelector('.sp-seek');
  if (plt && seekEl && [...plt.children].some((c) => c.scrollWidth > c.clientWidth + 1) && seekEl.getBoundingClientRect().width > 150) cuts.push('player title is cut while the time bar is ' + Math.round(seekEl.getBoundingClientRect().width) + ' px wide');
  for (const g of grew.slice(0, 4)) fails.push('listen: card growth: ' + g);
  for (const c of cuts.slice(0, 6)) fails.push('listen: ' + c);
  for (const q of squeezed.slice(0, 6)) fails.push('listen: ' + q);
  // Autoplay refused (ytplay=refused): the line and the Start it on Watch button are whole, not squeezed, 16 px or more. Tall they sit
  // in the foot (.yt-fask); at rest in the note over the card's foot (.yt-note.ask).
  if (/[?&]ytplay=refused(&|$)/.test(location.search)) {
    const ask = cardEl.querySelector('.yt-fask') || cardEl.querySelector('.yt-note.ask span');
    const go = cardEl.querySelector('.yt-startwatch') || cardEl.querySelector('.yt-note.ask button');
    if (!ask) fails.push('listen: autoplay refused but the line "YouTube did not start the sound." is not drawn');
    else {
      const ar = ask.getBoundingClientRect();
      if (ask.scrollWidth > ask.clientWidth + 1) fails.push('listen: the autoplay line is cut (' + ask.scrollWidth + ' px in ' + ask.clientWidth + ' px)');
      if (ar.width < ask.scrollWidth - 1 || ar.width < 30) fails.push('listen: the autoplay line is squeezed to ' + Math.round(ar.width) + ' px');
      { const lh = parseFloat(getComputedStyle(ask).lineHeight) || parseFloat(getComputedStyle(ask).fontSize) * 1.3; if (ar.height > lh * 1.5) fails.push('listen: the autoplay line wraps onto more than one line (' + Math.round(ar.height) + ' px tall)'); }
      if (parseFloat(getComputedStyle(ask).fontSize) < 15.99) fails.push('listen: the autoplay line is under 16 px (' + getComputedStyle(ask).fontSize + ')');
      if (ar.right > card.right + 0.5 || ar.left < card.left - 0.5) fails.push('listen: the autoplay line leaves the card');
    }
    if (!go) fails.push('listen: autoplay refused but the Start it on Watch button is not drawn');
    else {
      const gr = go.getBoundingClientRect();
      if (go.scrollWidth > go.clientWidth + 1) fails.push('listen: the Start it on Watch button text is cut (' + go.scrollWidth + ' px in ' + go.clientWidth + ' px)');
      if (gr.width < go.scrollWidth - 1 || gr.width < 30) fails.push('listen: the Start it on Watch button is squeezed to ' + Math.round(gr.width) + ' px');
      if (parseFloat(getComputedStyle(go).fontSize) < 15.99) fails.push('listen: the Start it on Watch button text is under 16 px (' + getComputedStyle(go).fontSize + ')');
      if (gr.right > card.right + 0.5 || gr.left < card.left - 0.5) fails.push('listen: the Start it on Watch button leaves the card');
    }
  }
  // No scroll area of the card scrolls sideways: only a vertical bar may show (a grid pushed past its scroller is the usual cause).
  // The mood chips are the one exception: their row scrolls on purpose, with a faded end.
  for (const e of cardEl.querySelectorAll('*')) {
    const cs = getComputedStyle(e);
    if ((cs.overflowY !== 'auto' && cs.overflowY !== 'scroll') || e.classList.contains('yt-chips')) continue;
    if (e.scrollWidth > e.clientWidth + 1) fails.push('listen: ' + ((e.className?.baseVal ?? e.className) || e.tagName) + ' scrolls sideways (content ' + e.scrollWidth + ' px in ' + e.clientWidth + ' px)');
  }
  // The hover and focus ring of a tile (2 px outline, 3 px offset: 5 px past its cover) of the first and the last column lies inside its scroll area, sideways.
  for (const grid of cardEl.querySelectorAll('.sp-scroll .sp-grid')) {
    const sc = grid.closest('.sp-scroll');
    const sr = sc.getBoundingClientRect();
    const lo = sr.left + sc.clientLeft, hi = lo + sc.clientWidth;
    const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
    const covers = [...grid.querySelectorAll('.sp-tilecover')];
    for (const [i, c] of covers.entries()) {
      if (i % cols !== 0 && i % cols !== cols - 1) continue;
      const r = c.getBoundingClientRect();
      if (r.width === 0) continue;
      if (r.left - 5 < lo - 0.5 || r.right + 5 > hi + 0.5) fails.push('listen: the hover ring of tile ' + (i + 1) + ' is cut by its scroll area (ring ' + Math.round(r.left - 5) + ' to ' + Math.round(r.right + 5) + ', area ' + Math.round(lo) + ' to ' + Math.round(hi) + ')');
    }
  }
  // The Library row fits the card (its tabs do not scroll), and the focus ring (3 px outline, 2 px offset: 5 px) of the first chip and the Library button lies inside .sp-body.
  const places = cardEl.querySelector('.mu-places');
  if (places && places.scrollWidth > places.clientWidth + 1) fails.push('listen: the Library row does not fit the card (tabs ' + places.scrollWidth + ' px in ' + places.clientWidth + ' px)');
  const body = cardEl.querySelector('.sp-body')?.getBoundingClientRect();
  const first = cardEl.querySelector('.mu-chiplist button')?.getBoundingClientRect();
  const leave = cardEl.querySelector('.mu-leave')?.getBoundingClientRect();
  if (body && first && first.left - 5 < body.left - 0.5) fails.push('listen: the focus ring of the first chip is cut at the left by ' + Math.round(body.left - (first.left - 5)) + ' px');
  if (body && leave && leave.right + 5 > body.right + 0.5) fails.push('listen: the focus ring of the Library button is cut at the right by ' + Math.round(leave.right + 5 - body.right) + ' px');
  // YouTube Music search shows its results region (the search ran on Enter).
  // At rest the card is today's 800 by 462 (YouTube Music's own height aside), with the Play on chip at the right end of the top row.
  if (card && !tall && !cardEl.classList.contains('yt') && (Math.abs(card.width - 800) > 1.5 || Math.abs(card.height - 462) > 1.5)) fails.push('listen: the resting card is ' + Math.round(card.width) + ' by ' + Math.round(card.height) + ' (800 by 462)');
  const chipEl = cardEl?.querySelector('.sp-dev');
  // The Play on button is the round 40 by 40 chip, wherever the card rests.
  if (chipEl) {
    const cr = chipEl.getBoundingClientRect();
    if (Math.abs(cr.width - 40) > 1 || Math.abs(cr.height - 40) > 1) fails.push('listen: the Play on button is ' + Math.round(cr.width) + ' by ' + Math.round(cr.height) + ', not the 40 by 40 round chip');
  }
  if (cardEl && cardEl.querySelector('.sp-grow')) fails.push('listen: the round button that opened the tall view is still there');
  const pop = cardEl?.querySelector('.sp-devices')?.getBoundingClientRect();
  if (pop && card && (pop.left < 0 || pop.top < 0 || pop.right > 2560 || pop.bottom > 720 || pop.left < card.left - 0.5 || pop.right > card.right + 0.5 || pop.bottom > card.bottom + 0.5 || pop.top < card.top - 0.5)) fails.push('listen: the Play on list is at x ' + Math.round(pop.left) + ' to ' + Math.round(pop.right) + ', y ' + Math.round(pop.top) + ' to ' + Math.round(pop.bottom) + ', outside the wall or the card');
  return { card: true, tall, dcard: !!cardEl.querySelector('[data-detail-card]'), fails, ytRegion: (cardEl.querySelector('[aria-label="Search results"]')?.getBoundingClientRect().width ?? 0) > 0 };
}

/**
 * Runs in the page (it references nothing outside its own body). The one header row of the card (both tabs): the service pair, the
 * tabs (or the open search field) and the search icon in one 45 px row with nothing over anything else; the content under it (the
 * scroll area) and the player row; on YouTube Music's Discover tab the nine mood chips on one line that scrolls under See all.
 */
function measureOneBar() {
  const cardEl = document.querySelector('.sp-card');
  const top = cardEl?.querySelector('.sp-top');
  if (!cardEl || !top) return { bar: false };
  const st = document.createElement('style');
  st.textContent = '.sp-card { transition: none !important; }';
  document.head.appendChild(st);
  const fails = [];
  const r1 = (n) => Math.round(n * 10) / 10;
  const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
  const card = cardEl.getBoundingClientRect();
  const tr = top.getBoundingClientRect();
  const parts = [...top.querySelectorAll('.sp-switch button, .mu-places, .sp-search, .sp-sbtn, .sp-dev')].map((e) => ({ n: String(e.className?.baseVal ?? e.className ?? e.tagName).split(' ')[0], r: e.getBoundingClientRect() })).filter((p) => p.r.width > 0 && p.r.height > 0);
  const mids = parts.map((p) => (p.r.top + p.r.bottom) / 2);
  const rows = new Set(mids.length && Math.max(...mids) - Math.min(...mids) > 4 ? [0, 1] : [0]);
  const out = parts.filter((p) => p.r.top < tr.top - 0.5 || p.r.bottom > tr.bottom + 0.5 || p.r.right > tr.right + 0.5 || p.r.left < tr.left - 0.5);
  if (rows.size > 1 || out.length || Math.abs(tr.height - 45) > 1.5) fails.push('one header row: the top row is ' + r1(tr.height) + ' px tall (45) with ' + rows.size + ' row(s) of controls' + (out.length ? ', ' + out[0].n + ' leaves it' : ''));
  const ov = [];
  parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => { if (hit(a.r, b.r) && !(a.n === 'sp-switch' && b.n === 'sp-switch')) ov.push(a.n + ' over ' + b.n); }));
  if (ov.length) fails.push('nothing overlaps: ' + ov[0] + ' in the header row');
  const scroller = cardEl.querySelector('.yt-scroll, .sp-scroll, .sp-main');
  const content = scroller ? scroller.getBoundingClientRect().height : 0;
  const player = cardEl.querySelector('.sp-player');
  const thin = !!player?.classList.contains('thin');
  const chipBox = cardEl.querySelector('.yt-moodrow .yt-chips')?.getBoundingClientRect();
  const shownOf = (b) => ({ left: b.left, top: b.top, right: Math.min(b.right, chipBox.right), bottom: b.bottom, width: b.width, height: b.height });
  const chips = [...cardEl.querySelectorAll('.yt-moodrow .yt-chip')].map((c) => ({ r: shownOf(c.getBoundingClientRect()), w: c.scrollWidth, cw: c.clientWidth, t: c.textContent }));
  const sc = scroller?.getBoundingClientRect();
  const see = cardEl.querySelector('.yt-moodrow .yt-seeall')?.getBoundingClientRect();
  const idleEl = player?.querySelector('.sp-pl-idle');
  const whereEl = player?.querySelector('.sp-pl-where');
  const pr = player?.getBoundingClientRect();
  const ir = idleEl?.getBoundingClientRect();
  const wr = whereEl?.getBoundingClientRect();
  const thinText = thin && ir && wr && pr ? { cut: idleEl.scrollWidth > idleEl.clientWidth + 1 || whereEl.scrollWidth > whereEl.clientWidth + 1, over: wr.left < ir.right - 0.5, out: wr.right > pr.right + 0.5 || ir.left < pr.left - 0.5 } : null;
  const hint = [...top.querySelectorAll('.sp-hint')].some((h) => h.getBoundingClientRect().width > 0);
  const moodOn = cardEl.querySelectorAll('.yt-moodrow .yt-chip[aria-pressed="true"]').length;
  return { bar: true, fails, thinText, hint, moodOn, back: [...top.querySelectorAll('.sp-sbtn[aria-label="Close playlist"]')].some((e) => e.getBoundingClientRect().width > 0), card: { w: card.width, h: card.height }, tall: cardEl.getAttribute('data-tall') === 'true', content, thin, playerH: player ? player.getBoundingClientRect().height : 0, fieldOpen: !!top.querySelector('.sp-search'), tabs: !!top.querySelector('.mu-places'), chips: chips.map((c) => ({ top: c.r.top, h: c.r.height, left: c.r.left, right: c.r.right, cut: c.w > c.cw + 1, t: c.t })), seeLeft: see ? see.left : null, seeRight: see ? see.right : null, scrollRight: sc ? sc.right : null, scrollLeft: sc ? sc.left : null, wrap: !!cardEl.querySelector('.yt-chips') && getComputedStyle(cardEl.querySelector('.yt-chips')).flexWrap !== 'nowrap' };
}

const at = '2026-11-11T10:24:00-08:00';
const night = '2026-11-11T22:30:00-08:00';
const fitQuery = (extra, when = at) => `?hz=unwind&at=${when}&long=1&agents=3${extra}`;
const tallVariant = (name, extra, click) => ({ name: `Listen, the tall view, ${name}`, q: fitQuery(extra), checks: ['.sp-card'], click });
const YT_SEARCH = 'Listen, the tall view, YouTube Music, search in groups';
const TALL_OPEN = 'Listen, the tall view open on Playlists';
const REST = 'Listen, the resting card with Play on';
const ONEBAR = 'Listen, one bar, ';
const REFUSED = '&youtube=in&ytlib=full&media=none&watch=mock&wtab=listen&ytplay=refused';
const REFUSED_TALL = 'Listen, the tall view, YouTube autoplay refused';
const REFUSED_REST = 'Listen, the resting card, YouTube autoplay refused';
const state = (name, query, expect, actions) => ({ screen: 'unwind', name, query, custom: true, expect, actions });
export default {
  name: 'music-card',
  gallery: {
    states: [
    state('one bar: YouTube Music, browsing', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&youtube=in&ytlib=full&ytplayed=12&wtab=listen', ['Played on the wall', 'See all', '!Library'], '.sp-switch button:nth-child(2) >> grow >> .mu-places button:nth-child(1)'),
    state('one bar: YouTube Music, search open', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&youtube=in&ytlib=full', ['!Played on the wall'], '.sp-switch button:nth-child(2) >> grow >> .sp-sbtn'),
    state('one bar: YouTube Music, playing', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&youtube=in&ytlib=full&ytplayed=12&watch=mock&wtab=listen&ytplay=on', ['Night Drive', 'See all'], '.sp-switch button:nth-child(2) >> grow >> .mu-places button:nth-child(1)'),
    state('one bar: YouTube Music, a search answer', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&youtube=in&ytlib=full', ['Night'], '.sp-switch button:nth-child(2) >> grow >> .sp-sbtn >> type:.sp-search input=night >> focus:.yt-search input >> key:.yt-search input=Enter'),
    state('one bar: Spotify, browsing', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&spotify=picture', ['!Library', 'Playlists'], 'grow'),
    state('one bar: Spotify, search open', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&spotify=picture', ['!Library'], 'grow >> .sp-sbtn'),
    state('tall music: opens after the pointer rests on it (the timing is proven in tall.test.tsx)', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo', ['!Which player the wall follows', 'Road Trip 1', 'Up next'], 'hover:.sp-card >> is:.sp-card.tall'),
    state('tall music: open on Playlists', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo', ['!Which player the wall follows', 'Up next', 'Road Trip 8'], 'grow'),
    state('tall music: a playlist opened', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo', ['Lantern Song 9', 'Shuffle', '58 songs', 'Playlists'], 'grow >> .sp-tile'),
    state('tall music: search in groups', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo', ['Songs', 'Albums', 'Playlists', 'Track 1', 'Album 1', 'Playlist 1'], 'grow >> .sp-sbtn >> type:.sp-search input=road'),
    state('tall music: Up next', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo', ['Playing now', 'Spotify sets the order. A click skips ahead to that song.', 'Lantern Song 2'], 'grow >> .mu-places button:nth-child(5)'),
    state('tall music: time bar dragged', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo', ['Lantern Song 1', '3:01', '!1:05'], 'grow >> drag:.sp-seek@2250,606'),
    state('tall music: Play on open', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo', ['Kitchen speaker', 'Phone', 'Computer, playing now', 'A phone or speaker shows here only while its Spotify is awake.'], 'grow >> .sp-dev'),
    state('tall music: Play on, music on a speaker', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&spotifyplay=speaker', ['Speaker, playing now', 'Play on'], 'grow >> .sp-dev'),
    state('tall music: Play on, nothing awake', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&spotify=nodevices&spotifyplay=none&media=none', ['Spotify is closed. The wall starts it.', 'This PC'], 'grow >> .sp-dev'),
    state('tall music: starting Spotify', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&spotify=starting', ['Starting Spotify in the background', 'plays when it is ready.'], 'grow >> .sp-tile >> .sp-shbtns .sp-btn.fill'),
    state('tall music: YouTube Music', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo', ['Open YouTube Music', '!Search Spotify'], '.sp-switch button:nth-child(2) >> grow'),
    state('music: YouTube details card, a long video title', 'hz=unwind&at=2026-11-11T10%3A24%3A00-08%3A00&clock=review&weather=ok&long=1&audio=demo&youtube=in&ytlib=long&ytsearch=night&ytcard=3', ['an extremely long name', 'Two hours of slow synth'], '.sp-switch button:nth-child(2)'),
    state('tall music: long names', 'hz=unwind&at=2026-11-11T10%3A24%3A00-08%3A00&clock=review&weather=ok&long=1&media=long&spotify=long', ['Road Trip 1, an extremely long name', 'Up next'], 'grow'),
    state('tall music: long names, a playlist opened', 'hz=unwind&at=2026-11-11T10%3A24%3A00-08%3A00&clock=review&weather=ok&long=1&media=long&spotify=long', ['240 songs', 'Lantern Song 9, an extremely long name'], 'grow >> .sp-tile'),
    state('tall music pictures: open on Playlists', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&spotify=picture', ['Road Trip 10', '!Which player the wall follows'], 'grow'),
    state('tall music pictures: a playlist opened', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&spotify=picture', ['Lantern Song 9', 'Shuffle', 'Playlists'], 'grow >> .sp-tile'),
    state('tall music pictures: search, chips and the All view', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&spotify=picture', ['Track 6', 'Album 3', 'Playlist 3', '3:00'], 'grow >> .sp-sbtn >> type:.sp-search input=night'),
    state('music pictures: search at rest, the All view', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&spotify=picture', ['Playlist 3', 'See all'], '.sp-sbtn >> type:.sp-search input=night'),
    state('tall music pictures: Up next', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&spotify=picture', ['Playing now', 'Lantern Song 2'], 'grow >> .mu-places button:nth-child(5)'),
    state('tall music pictures: Play on open', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&spotify=picture', ['Kitchen speaker', 'Phone'], 'grow >> .sp-dev'),
    state('tall music: Spotify not answering', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&spotify=down', 'Spotify is not answering right now.', 'grow'),
    state('tall music: nothing playing', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&media=none&spotifyplay=none', ['Nothing playing', 'Road Trip 1'], 'grow'),
    state('tall music: a playlist that is not his, tall', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&spotify=notyours', ["Spotify's public page does not list this playlist. It may be private.", 'Press Play or Shuffle', 'Shuffle', '!Retry'], 'grow >> .sp-tile'),
    state('tall music: a playlist that is not his, at rest', 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&spotify=notyours', ["Spotify's public page does not list this playlist. It may be private.", 'Shuffle', '!Retry', '!While it plays'], '.sp-tile'),
    ],
  },
  fit: {
    variants: askLayer([
    ...[
      ['YouTube Music, browsing, idle player', '&audio=demo&youtube=in&ytlib=full&ytplayed=12' + '&media=none&watch=mock&wtab=listen', '.sp-switch button:nth-child(2) >> grow >> .mu-places button:nth-child(1)', ],
      ['YouTube Music, browsing, playing', '&audio=demo&youtube=in&ytlib=full&ytplayed=12' + '&watch=mock&wtab=listen&ytplay=on', '.sp-switch button:nth-child(2) >> grow >> .mu-places button:nth-child(1)', ],
      ['YouTube Music, search open', '&audio=demo&youtube=in&ytlib=full&ytplayed=12' + '&media=none&watch=mock&wtab=listen', '.sp-switch button:nth-child(2) >> grow >> .sp-sbtn', ],
      ['Spotify, browsing, idle player', '&audio=demo&spotify=picture&media=none&spotifyplay=none', 'grow', ],
      ['Spotify, browsing, playing', '&audio=demo&spotify=picture', 'grow', ],
      ['YouTube Music, a mood open, idle player', '&audio=demo&youtube=in&ytlib=full&ytplayed=12' + '&media=none&watch=mock&wtab=listen', '.sp-switch button:nth-child(2) >> grow >> .mu-places button:nth-child(1) >> .yt-moodrow .yt-chip:nth-child(3)', ],
      ['Spotify, search open', '&audio=demo&spotify=picture&media=none&spotifyplay=none', 'grow >> .sp-sbtn', ],
    ].map(([n, extra, click]) => ({ name: ONEBAR + n, q: fitQuery(extra), checks: ['.sp-card'], click })),
    { name: ONEBAR + 'YouTube Music, a playlist opened at rest', q: fitQuery('&audio=demo&youtube=in&ytlib=full&ytplayed=12&media=none&watch=mock&wtab=listen&layer=up'), checks: ['.sp-card'], click: '.sp-switch button:nth-child(2) >> .mu-places button:nth-child(3) >> .yt-tile', listen: true },
    { name: ONEBAR + 'Spotify, a playlist opened at rest', q: fitQuery('&audio=demo&spotify=picture&media=none&layer=up'), checks: ['.sp-card'], click: '.sp-tile', listen: true },
    { name: ONEBAR + 'YouTube Music, resting card, Discover', q: fitQuery('&audio=demo&youtube=in&ytlib=full&ytplayed=12'), checks: ['.sp-card'], click: '.sp-switch button:nth-child(2) >> .mu-places button:nth-child(1)', listen: true },
    { name: TALL_OPEN, q: fitQuery('&audio=demo'), checks: ['.sp-card'], click: 'grow' },
    tallVariant('heavy library', '&spotify=heavy', 'grow'),
    tallVariant('a playlist opened', '&audio=demo', 'grow >> .sp-tile'),
    tallVariant('the songs of a 2000 song playlist', '&spotify=heavy', 'grow >> .sp-tile'),
    tallVariant('search in groups', '&audio=demo', 'grow >> .sp-sbtn >> type:.sp-search input=road'),
    // The chain starts at 2 s and each step takes 300 ms, so five or more steps end after the 3 s read: `late` reads at 5.5 s.
    { ...tallVariant('YouTube Music, search in groups', '&audio=demo&youtube=in', '.sp-switch button:nth-child(2) >> grow >> .sp-sbtn >> type:.sp-search input=road >> key:.yt-search input=Enter'), late: true },
    { ...tallVariant('YouTube Music, search, the Playlists chip', '&audio=demo&youtube=in', '.sp-switch button:nth-child(2) >> grow >> .sp-sbtn >> type:.sp-search input=road >> key:.yt-search input=Enter >> .mu-chip:nth-child(3)'), late: true },
    { name: 'Listen, the resting card, YouTube Music', q: fitQuery('&audio=demo&youtube=in'), checks: ['.sp-card'], click: '.sp-switch button:nth-child(2)', listen: true },
    { name: 'Listen, the resting card, YouTube Music, search', q: fitQuery('&audio=demo&youtube=in&layer=up'), checks: ['.sp-card'], click: '.sp-switch button:nth-child(2) >> .sp-sbtn >> type:.sp-search input=road >> key:.yt-search input=Enter', listen: true },
    { name: 'Listen, the resting card, YouTube Music, search, the Playlists chip', q: fitQuery('&audio=demo&youtube=in&layer=up'), checks: ['.sp-card'], click: '.sp-switch button:nth-child(2) >> .sp-sbtn >> type:.sp-search input=road >> key:.yt-search input=Enter >> .mu-chip:nth-child(3)', listen: true, late: true },
    tallVariant('Up next', '&audio=demo', 'grow >> .mu-places button:nth-child(5)'),
    tallVariant('Play on open', '&audio=demo', 'grow >> .sp-dev'),
    tallVariant('Play on, nothing awake', '&spotify=nodevices&spotifyplay=none&media=none', 'grow >> .sp-dev'),
    tallVariant('starting Spotify', '&spotify=starting', 'grow >> .sp-tile >> .sp-shbtns .sp-btn.fill'),
    tallVariant('YouTube Music chosen', '', '.sp-switch button:nth-child(2) >> grow'),
    tallVariant('long names', '&spotify=long&media=long', 'grow'),
    tallVariant('long names, a playlist opened', '&spotify=long&media=long', 'grow >> .sp-tile'),
    { name: 'Listen, the resting card, YouTube Music, details card, a long video title', q: fitQuery('&audio=demo&youtube=in&ytlib=long&ytsearch=night&ytcard=3'), checks: ['.sp-card', '.yt-lib'], click: '.sp-switch button:nth-child(2)', listen: true },
    tallVariant('nothing playing', '&media=none&spotifyplay=none', 'grow'),
    { name: REFUSED_TALL, q: fitQuery(REFUSED), checks: ['.sp-card'], click: '.sp-switch button:nth-child(2) >> grow >> .yt-tile' },
    { name: REFUSED_REST, q: fitQuery(REFUSED + '&layer=up'), checks: ['.sp-card'], click: '.sp-switch button:nth-child(2) >> .yt-tile', listen: true },
    tallVariant('Spotify not answering', '&spotify=down', 'grow'),
    tallVariant('signed out', '&spotify=signedout', 'grow'),
    { name: REST, q: fitQuery('&audio=demo'), checks: ['.sp-card'], listen: true },
    { name: 'Listen, the resting card, a search: chip row and the All view', q: fitQuery('&audio=demo&spotify=picture&layer=up'), checks: ['.sp-card'], click: '.sp-sbtn >> type:.sp-search input=night', listen: true },
    { name: 'Listen, the resting card, a search: the Albums chip', q: fitQuery('&audio=demo&spotify=picture&layer=up'), checks: ['.sp-card'], click: '.sp-sbtn >> type:.sp-search input=night >> .mu-chip:nth-child(3)', listen: true },
    tallVariant('a search: chip row and the All view', '&audio=demo&spotify=picture', 'grow >> .sp-sbtn >> type:.sp-search input=night'),
    tallVariant('a search: the Songs chip', '&audio=demo&spotify=picture', 'grow >> .sp-sbtn >> type:.sp-search input=night >> .mu-chip:nth-child(4)'),
    { name: 'Listen, the tall view, a playlist that is not his', q: fitQuery('&audio=demo&spotify=notyours'), checks: ['.sp-card'], click: 'grow >> .sp-tile' },
    { name: 'Listen, the resting card, a playlist that is not his', q: fitQuery('&audio=demo&spotify=notyours&layer=up'), checks: ['.sp-card'], click: '.sp-tile', listen: true },
    { name: 'Sky layers, Listen at night, the tall view open, the moon in open sky', q: fitQuery('&audio=demo', night), checks: ['.sp-card'], click: 'grow', sky: 'moon', moonAt: '760,352,44' },
    ]),
    measurements: { tallMusic: measureTallMusic, oneBar: measureOneBar },
    rules: {
      oneBar: (variant, results, emit) => {
        const m = results.oneBar;
        if (!variant.name.startsWith(ONEBAR) || !m || !m.bar) return false;
        const fails = [...m.fails];
        const n = variant.name;
        const b = { svc: /YouTube/.test(n) ? 'yt' : 'sp', inside: /opened at rest/.test(n), mood: /a mood open/.test(n), player: /idle player|search open/.test(n) ? 'idle' : /playing/.test(n) ? 'playing' : 'none', search: /search open/.test(n) };
        // The content under the header: 344 px of a 506 px card, more while the player is the thin line; a taller card gives it all the extra.
        if (m.tall) {
          const want = 344 + (m.card.h - 506) + (m.thin ? 25 : 0) - 3;
          if (m.content < want) fails.push('content room: the scroll area is ' + Math.round(m.content) + ' px tall (' + Math.round(want) + ' at least on a ' + Math.round(m.card.h) + ' px card)');
        }
        if (b.inside) b.player = 'none';
        if (b.player === 'idle' && !m.thin) fails.push('thin player: nothing plays but the player row is ' + Math.round(m.playerH) + ' px, not the 36 px line');
        if (b.player === 'idle' && m.thin && Math.abs(m.playerH - 36) > 1.5) fails.push('thin player: the idle line is ' + Math.round(m.playerH) + ' px (36)');
        if (b.player === 'playing' && (m.thin || m.playerH < 58)) fails.push('thin player: something plays but the player row is ' + Math.round(m.playerH) + ' px, not the full row');
        if (m.thinText && (m.thinText.cut || m.thinText.over || m.thinText.out)) fails.push('thin player: the idle texts ' + (m.thinText.over ? 'overlap' : m.thinText.out ? 'leave the player' : 'are cut') + ' at ' + Math.round(m.card.w) + ' px');
        if (b.inside && (m.tabs || m.fieldOpen || !m.back || m.hint)) fails.push('playlist at rest: the one-bar row has ' + (m.back ? 'a Back button' : 'no Back button') + (m.tabs ? ', the tabs' : '') + (m.fieldOpen ? ', a field' : '') + (m.hint ? ' and the player hint' : '') + ' (Back only, no hint)');
        if (b.mood && m.moodOn !== 1) fails.push('mood open: ' + m.moodOn + ' chips pressed (1)');
        if (b.mood && m.seeLeft === null) fails.push('mood open: See all is not beside the chips');
        if (b.mood && m.seeRight !== null && m.seeRight > m.scrollRight + 0.5) fails.push('mood open: See all ends at ' + Math.round(m.seeRight) + ', past the card edge at ' + Math.round(m.scrollRight));
        if (b.mood && m.chips.length === 9 && m.seeLeft !== null && m.chips[8].right > m.seeLeft + 0.5) fails.push('mood open: the chips end at ' + Math.round(m.chips[8].right) + ', past See all at ' + Math.round(m.seeLeft));
        if (b.search && (!m.fieldOpen || m.tabs)) fails.push('search: the field is ' + (m.fieldOpen ? 'open' : 'not open') + ' and the tabs ' + (m.tabs ? 'still show' : 'are gone') + ' (field open, tabs gone)');
        if (!b.search && !b.inside && b.svc && (m.fieldOpen || !m.tabs)) fails.push('search: the closed row shows ' + (m.tabs ? 'the tabs' : 'no tabs') + (m.fieldOpen ? ' and a field' : '') + ' (tabs, no field)');
        if (b.svc === 'yt' && !b.search && !b.inside) {
          const c = m.chips;
          if (c.length !== 9) fails.push('mood chips: ' + c.length + ' chips in the mood row (9)');
          else {
            if (new Set(c.map((x) => Math.round(x.top))).size > 1 || m.wrap) fails.push('mood chips: the nine chips wrap onto more than one line');
            if (c.some((x) => x.cut)) fails.push('mood chips: a chip is cut ("' + c.find((x) => x.cut).t + '")');
            const edge = m.seeLeft ?? m.scrollRight;
            if (c[8].right > (m.seeLeft ?? m.scrollRight) + 0.5 || c[0].left < m.scrollLeft - 0.5) fails.push('mood chips: the chips run past See all or the card edge (' + Math.round(c[8].right) + ' to ' + Math.round(edge) + ')');
            if (c.some((x, i) => i > 0 && x.left < c[i - 1].right - 0.5)) fails.push('mood chips: two chips overlap');
          }
        }
        for (const f of fails) emit(`  FAIL listen one bar: ${f}`);
        if (fails.length) return true;
        emit('  ok   listen one bar: one 45 px header row with nothing over anything, the content at least its measured room, the player thin when idle and full when playing, the nine mood chips on one line beside See all');
        return false;
      },
      tallMusic: (variant, results, emit) => {
        const m = results.tallMusic;
        if (!m || !m.card || !(m.tall || variant.listen === true)) return false;
        if (/details card/.test(variant.name) && !m.dcard) m.fails.push('listen: the details card did not open');
        if (variant.name === YT_SEARCH && !m.ytRegion) m.fails.push('listen: YouTube Music search shows no results region');
        for (const failure of m.fails) emit(`  FAIL ${failure}`);
        if (m.fails.length) return true;
        emit(m.tall
          ? '  ok   listen tall: the card is 833 by 624 at 1707, 24 above the bottom row, no text under 16 px, every control 32 px or more, nothing cut or out of the card, the Play on list inside the card'
          : '  ok   listen: the resting card is 800 by 462 with the Play on chip at the right end of the top row, the Play on list inside the card');
        return false;
      },
    },
    breaks: {
      'bar-row': { css: '.sp-sbtn { margin-top: 44px !important; }', expect: /^ *FAIL listen one bar: one header row: /m, appliesTo: (v) => v.name === ONEBAR + 'YouTube Music, browsing, idle player' || v.name === ONEBAR + 'Spotify, browsing, idle player' },
      'bar-overlap': { css: '.sp-top .sp-switch { margin-right: -70px !important; }', expect: /^ *FAIL listen one bar: nothing overlaps: /m, appliesTo: (v) => v.name === ONEBAR + 'YouTube Music, browsing, idle player' || v.name === ONEBAR + 'Spotify, browsing, idle player' },
      'bar-content': { css: '.sp-card.tall .yt-scroll, .sp-card.tall .sp-scroll, .sp-card.tall .sp-main { max-height: 200px !important; }', expect: /^ *FAIL listen one bar: content room: /m, appliesTo: (v) => v.name === ONEBAR + 'YouTube Music, browsing, idle player' || v.name === ONEBAR + 'Spotify, browsing, idle player' },
      'bar-thin': { css: '.sp-player.thin { height: 61px !important; }', expect: /^ *FAIL listen one bar: thin player: /m, appliesTo: (v) => v.name === ONEBAR + 'YouTube Music, browsing, idle player' || v.name === ONEBAR + 'Spotify, browsing, idle player' },
      'bar-chips': { css: '.yt-chips { flex-wrap: wrap !important; } .yt-chip { padding: 0 34px !important; }', expect: /^ *FAIL listen one bar: mood chips: /m, appliesTo: (v) => v.name === ONEBAR + 'YouTube Music, browsing, idle player' },
      'bar-mood': { css: '.yt-moodrow .yt-chips { margin-right: -220px !important; }', expect: /^ *FAIL listen one bar: mood open: (the chips end at|See all ends at) /m, appliesTo: (v) => v.name === ONEBAR + 'YouTube Music, a mood open, idle player' },
      'bar-thin-text': { css: '.sp-player.thin .sp-pl-idle { width: 900px !important; }', expect: /^ *FAIL listen one bar: thin player: the idle texts /m, appliesTo: (v) => v.name === ONEBAR + 'Spotify, browsing, idle player' },
      'bar-inside': { css: '.sp-top .sp-sbtn { display: none !important; }', expect: /^ *FAIL listen one bar: playlist at rest: /m, appliesTo: (v) => v.name === ONEBAR + 'YouTube Music, a playlist opened at rest' },
      'bar-inside-sp': { css: '.sp-top .sp-sbtn { display: none !important; }', expect: /^ *FAIL listen one bar: playlist at rest: /m, appliesTo: (v) => v.name === ONEBAR + 'Spotify, a playlist opened at rest' },
      'yt-row-level': { css: '.yt-tile .yt-count { margin-top: 0 !important; } .sp-tilebox:first-child .yt-tile .sp-tname2 { min-height: 80px !important; }', expect: /^ *FAIL listen: YouTube tile count lines in one row are not level/m, appliesTo: (v) => v.name === ONEBAR + 'YouTube Music, resting card, Discover' },
      'yt-title-cut': { css: '.yt-tile .sp-tname2 { white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }', expect: /^ *FAIL listen: YouTube tile title is cut/m, appliesTo: (v) => v.name === ONEBAR + 'YouTube Music, resting card, Discover' },
      'bar-search': { css: '.sp-top .sp-search { display: none !important; }', expect: /^ *FAIL listen one bar: search: /m, appliesTo: (v) => v.name === ONEBAR + 'YouTube Music, search open' || v.name === ONEBAR + 'Spotify, search open' },
      'tall-layer': { query: '&layer=up', expect: /^ *FAIL listen: this variant asked for the work layer and it is not up|^ *FAIL the work layer is up/m, appliesTo: (v) => v.name === TALL_OPEN },
      'tall-box': { css: '.sp-card.tall { left: 1523px !important; }', expect: /^ *FAIL listen tall: the card is at x /m, appliesTo: (v) => v.name === TALL_OPEN },
      'tall-foot': { css: '.sp-card.tall { height: 700px !important; }', expect: /^ *FAIL listen tall: the card ends at y \d+, into the bottom row/m, appliesTo: (v) => v.name === TALL_OPEN },
      'tall-small': { css: '.sp-card.tall .sp-tline { font-size: 14px !important; }', expect: /^ *FAIL listen: text under 16 px in /m, appliesTo: (v) => v.name === TALL_OPEN },
      'tall-ctl': { css: '.sp-card.tall .sp-pl-btn { width: 24px !important; height: 24px !important; }', expect: /^ *FAIL listen tall: control .* is \d+ by \d+ \(32 at least\)/m, appliesTo: (v) => v.name === TALL_OPEN },
      'tall-clip': { css: '.sp-card.tall .sp-pl-title { flex: 0 0 60px !important; } .sp-card.tall .sp-pl-title b { text-overflow: clip !important; }', expect: /^ *FAIL listen tall: text clipped in /m, appliesTo: (v) => v.name === TALL_OPEN },
      'tall-cut-room': { css: '.sp-pl-title { flex: 0 0 120px !important; max-width: none !important; } .sp-seek { flex: 1 1 0 !important; }', expect: /^ *FAIL listen: player title is cut while the time bar is \d+ px wide/m, appliesTo: (v) => v.name === 'Listen, the tall view, nothing playing' },
      'tall-cut-tip': { css: '.sp-tname2 { text-overflow: clip !important; }', expect: /^ *FAIL listen: sp-tname2 .* is cut .* with no full-text title/m, appliesTo: (v) => v.name === 'Listen, the tall view, long names' },
      'tall-out': { css: '.sp-card.tall .sp-hx { margin-right: -60px !important; }', expect: /^ *FAIL listen tall: .* sticks out of the card/m, appliesTo: (v) => v.name === TALL_OPEN },
      'tall-rest': { css: '.sp-card { width: 760px !important; }', expect: /^ *FAIL listen: the resting card is \d+ by \d+ \(800 by 462\)/m, appliesTo: (v) => v.name === REST },
      'listen-chip-wide': { css: '.sp-dev { width: 120px !important; }', expect: /^ *FAIL listen: the Play on button is \d+ by \d+, not the 40 by 40 round chip/m, appliesTo: (v) => v.name === REST },
      'tall-squeeze': { css: '.sp-card.tall .sp-pl-title b { display: block !important; width: 0 !important; overflow: hidden !important; }', expect: /^ *FAIL listen: .* is squeezed to /m, appliesTo: (v) => v.name === TALL_OPEN },
      'ask-collapse': { css: '.yt-fask { flex: 0 0 0 !important; width: 0 !important; padding: 0 !important; }', expect: /^ *FAIL listen: the autoplay line is (cut|squeezed)/m, appliesTo: (v) => v.name === REFUSED_TALL },
      'ask-wrap-rest': { css: '.yt-note.ask span { flex: 0 0 60px !important; width: 60px !important; }', expect: /^ *FAIL listen: the autoplay line (wraps|is cut|is squeezed)/m, appliesTo: (v) => v.name === REFUSED_REST },
      'ask-collapse-rest': { css: '.yt-note.ask span { flex: 0 0 0 !important; width: 0 !important; padding: 0 !important; }', expect: /^ *FAIL listen: the autoplay line is (cut|squeezed)/m, appliesTo: (v) => v.name === REFUSED_REST },
      'tall-pop': { css: '.sp-devices { right: -700px !important; }', expect: /^ *FAIL listen: the Play on list is at /m, appliesTo: (v) => v.name === 'Listen, the tall view, Play on open' },
      'tall-btns': { css: '.sp-shbtns .sp-btn { flex: none !important; padding: 0 34px !important; }', expect: /^ *FAIL listen tall: .* runs past its column by \d+ px/m, appliesTo: (v) => v.name === 'Listen, the tall view, a playlist opened' },
      // A moon forced into the open view is not drawn at all (the card claims its box), so the night check finds none.
      'tall-hscroll': { css: '.sp-scroll .mu-row { margin-right: -12px !important; }', expect: /^ *FAIL listen: sp-scroll scrolls sideways/m, appliesTo: (v) => v.name === 'Listen, the tall view, search in groups' },
      'tall-ring': { css: '.sp-card.tall .sp-scroll { padding-right: 0 !important; margin-right: 0 !important; }', expect: /^ *FAIL listen: the hover ring of tile \d+ is cut/m, appliesTo: (v) => v.name === 'Listen, the tall view, search in groups' },
      'chip-ring': { css: '.mu-chips { padding: 0 !important; }', expect: /^ *FAIL listen: the focus ring of the first chip is cut/m, appliesTo: (v) => v.name === 'Listen, the resting card, a search: chip row and the All view' },
      'lib-row': { css: '.mu-places button { padding: 0 40px !important; }', expect: /^ *FAIL listen: the Library row does not fit the card/m, appliesTo: (v) => v.name === REST },
      'yt-search-enter': { css: '[aria-label="Search results"] { display: none !important; }', expect: /^ *FAIL listen: YouTube Music search shows no results region/m, appliesTo: (v) => v.name === YT_SEARCH },
      'tall-moon': { query: '&skymoon=2200,300,44', expect: /^ *FAIL sky layers: no moon drawn at night/m, appliesTo: (v) => v.name === 'Sky layers, Listen at night, the tall view open, the moon in open sky' },
    },
  },
};
