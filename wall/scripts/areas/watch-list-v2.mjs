import { measureWatchBox, watchBoxRule } from '../lib/watch-box.mjs';
// The Watch list card at rest, version 2 (approved mockups A-rest and A-typed): a chip row under the head (filter chips
// that scroll sideways and fade at the right edge, then the 108 px sort chip), the count line ("62 saved", "7 of 62"
// while narrowed) and four whole 40 px rows. Gallery states for the rest, words typed, a tag chip chosen and the sort
// menu open; fit variants with one browser measurement, its rule and a deliberate break for each rule. Later pieces of
// the Watch list v2 work append their states and rules to this file.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&wlist=many&wlook=sky';
const steps = (...s) => s.join(' >> ');
const state = (name, expect, actions) => ({ screen: 'unwind', name: `watch list v2: ${name}`, query: BASE, custom: true, expect, actions });
const gstate = (name, mode, expect) => ({ screen: 'unwind', name: `watch list v2: ${name}`, query: `${BASE}&wmode=${mode}`, custom: true, expect, actions: steps('hover:.w-card', 'wait:1800', 'is:.w-modes') });
const ggstate = (name, mode, group, expect, more = '') => ({ screen: 'unwind', name: `watch list v2: ${name}`, query: `${BASE}&wmode=${mode}&wgroup=${group}`, custom: true, expect, actions: steps('hover:.w-card', 'wait:1800', 'is:.w-ghead', ...(more ? [more] : [])) });
const TAG_CHIP = '.w-chips .w-chip:nth-child(6)';
const VIDEOS = '.w-chips .w-chip:nth-child(3)';
const SORT = '.w-sortchip';
const ROW = '.w-list li:nth-child(1) .w-row';
const TAG_ITEM = '.w-rowmenu button:nth-child(3)';

/**
 * Runs in the page (it references nothing outside its own body). The card at rest: the search box under the head, the chip row
 * 99.5 px under the top of the card and 32 px tall, the sort chip 108 px wide, the list from 139.5 with whole 40 px rows,
 * everything inside the card's 22 px side padding, every control at least 32 px tall, text 16 px or more, the labels at
 * least 10 px inside their buttons, the sort menu inside the card with seven choices and one marked.
 */
function measureWatchListV2() {
  const fails = [];
  const card = document.querySelector('.w-card');
  // The chip row is the same at rest and grown (a click on the sort chip focuses the card and may grow it).
  const row = card && card.querySelector('.w-chiprow');
  if (!card || !row) return { row: false, fails };
  const grownRow = false;
  const r0 = (n) => Math.round(n * 10) / 10;
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName);
  const c = card.getBoundingClientRect();
  const rr = row.getBoundingClientRect();
  const content = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
  if (Math.abs(rr.top - c.top - 99.5) > 1.5) fails.push('the chip row is ' + r0(rr.top - c.top) + ' px under the card top (99.5)');
  // Grown, every chip shows and they wrap: each extra line adds 42 px (a 32 px chip and the 10 px gap) to the row and moves the list down.
  const lineTops = (r) => new Set([...r.querySelectorAll('.w-chips > .w-chip')].map((e) => Math.round(e.getBoundingClientRect().top))).size;
  const extra = row.classList.contains('wrap') ? 42 * (lineTops(row) - 1) : 0;
  if (Math.abs(rr.height - 32 - extra) > 1) fails.push('the chip row is ' + r0(rr.height) + ' px tall (' + (32 + extra) + ')');
  if (!row.classList.contains('wrap') && row.querySelector('.w-chips').scrollWidth > row.querySelector('.w-chips').clientWidth + 1) fails.push('chips run past the strip at rest (a chip is cut; the rest belong behind the +N chip)');
  const sort = row.querySelector('.w-sortchip');
  const chips = [...row.querySelectorAll('.w-chip')];
  if (!sort) fails.push('no sort chip');
  if (!grownRow && chips.length < 4) fails.push('only ' + chips.length + ' chips (All, Live, Videos, Playlists at least)');
  if (sort) {
    const s = sort.getBoundingClientRect();
    if (Math.abs(s.width - (grownRow ? 100 : 108)) > 1) fails.push('the sort chip is ' + r0(s.width) + ' px wide (' + (grownRow ? 100 : 108) + ')');
    if (s.right > c.right - 22 + 1) fails.push('the sort chip reaches past the card padding');
    const scroller = grownRow ? null : row.querySelector('.w-chips').getBoundingClientRect();
    // The scroller has 6 px of room each side (for focus rings) and the same negative margin: its box is 6 px wider than the chips it shows.
    if (scroller && scroller.right - 6 > s.left - 0.5) fails.push('the chips run into the sort chip');
    if (scroller && scroller.left + 6 < c.left + 22 - 1) fails.push('the chips start left of the card padding');
  }
  const list = card.querySelector('.w-list');
  const field = card.querySelector('.w-field');
  if (list) {
    const l = list.getBoundingClientRect();
    if (Math.abs(l.top - c.top - 139.5 - extra) > 2) fails.push('the list starts ' + r0(l.top - c.top) + ' px under the card top (' + (139.5 + extra) + ')');
    if (field && l.top < field.getBoundingClientRect().bottom - 0.5) fails.push('the list runs into the search box');
    const rows = [...list.querySelectorAll('.w-row')];
    for (const li of rows) { const b = li.getBoundingClientRect(); if (Math.abs(b.height - 40) > 1.5) { fails.push('a row is ' + r0(b.height) + ' px tall (40)'); break; } }
    if (list.clientHeight < 159) fails.push('the list shows less than four whole rows (' + r0(list.clientHeight) + ' px)');
  } else fails.push('no list');
  const n = card.querySelector('.u-card-head .u-xs');
  if (!n || !/^(\d+ saved|\d+ of \d+)$/.test(n.textContent || '')) fails.push('the count line reads "' + (n ? n.textContent : '') + '" (62 saved, or 7 of 62)');
  for (const e of row.querySelectorAll('button')) {
    const b = e.getBoundingClientRect();
    if (b.width === 0) continue;
    if (b.height < 31.5) fails.push('control ' + name(e) + ' is ' + r0(b.height) + ' px tall (32 at least)');
  }
  for (const e of row.querySelectorAll('.w-chip, .w-sortchip')) {
    const b = e.getBoundingClientRect(); const t = content(e);
    if (b.width === 0 || t.width === 0) continue;
    const scroll = grownRow ? { right: Infinity } : row.querySelector('.w-chips').getBoundingClientRect();
    if (b.right > scroll.right - 6 + 0.5 && e.classList.contains('w-chip')) continue;
    if (t.left - b.left < 9.5 || b.right - t.right < 9.5) { fails.push('the label of ' + name(e) + ' is ' + r0(Math.min(t.left - b.left, b.right - t.right)) + ' px from the button edge (10 at least)'); break; }
  }
  for (const e of card.querySelectorAll('*')) {
    // The playing badge (w-on) is the older 13 px caps badge, not part of the tag pieces.
    if (!e.classList.contains('w-on') && [...e.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + name(e)); break; }
  }
  if (!grownRow && !row.classList.contains('wrap')) {
    // At rest every chip is whole inside the strip (never cut, faded or parked out of sight) and the ones that do not fit stand behind one "+N" chip.
    const box = row.querySelector('.w-chips');
    const sb = box.getBoundingClientRect();
    const more = row.querySelector('.w-more');
    const mb = more && more.getBoundingClientRect();
    for (const e of box.children) {
      const b = e.getBoundingClientRect();
      if (b.width === 0) continue;
      const label = e.getAttribute('aria-label') || name(e);
      if (b.right > sb.right - 6 + 0.5 || b.left < sb.left + 6 - 0.5) { fails.push('the chip "' + label + '" is cut by the strip edge'); break; }
      if (getComputedStyle(e).opacity !== '1') { fails.push('the chip "' + label + '" is faded'); break; }
    }
    if (box.querySelector('[data-part]')) fails.push('a chip is parked out of sight (data-part)');
    if (document.querySelector('.w-card.grown') === null && !more) fails.push('no +N chip although the chips run past the strip');
    if (more && (!mb || mb.width === 0)) fails.push('the +N chip is not drawn');
    if (more && !/^\d+ more types?: /.test(more.getAttribute('aria-label') || '')) fails.push('the +N chip is not named for the chips it holds ("' + more.getAttribute('aria-label') + '")');
  }
  const menu = card.querySelector('.w-sortmenu');
  if (menu) {
    const b = menu.getBoundingClientRect();
    if (b.left < c.left - 0.5 || b.right > c.right + 0.5 || b.top < c.top - 0.5 || b.bottom > c.bottom + 0.5) fails.push('the sort menu leaves the card');
    const opts = [...menu.querySelectorAll('[role="option"], [role="menuitemradio"]')];
    const orders = [...menu.querySelectorAll('[role="option"], [role="group"]:first-child [role="menuitemradio"]')];
    const groups = [...menu.querySelectorAll('.w-sortgroup [role="menuitemradio"]')];
    if (orders.length !== 7) fails.push('the sort menu has ' + orders.length + ' orders (7)');
    if (groups.length !== 4) fails.push('the sort menu has ' + groups.length + ' Group by choices (4: None, Type, Tag, Playlist)');
    if (menu.querySelector('[aria-selected]')) fails.push('the sort menu marks a choice aria-selected (two radio groups use aria-checked)');
    if (orders.filter((o) => o.getAttribute('aria-checked') === 'true').length !== 1) fails.push('the sort menu does not mark the current order');
    if (groups.filter((o) => o.getAttribute('aria-checked') === 'true').length !== 1) fails.push('the sort menu does not mark the current grouping');
    if (card.getBoundingClientRect().right - b.right < 15.5 || b.left - card.getBoundingClientRect().left < 15.5) fails.push('the sort menu is closer than 16 px to the card edge');
    for (const o of opts) { const ob = o.getBoundingClientRect(); if (ob.height < 31.5) { fails.push('a sort choice is ' + r0(ob.height) + ' px tall (32 at least)'); break; } }
  }
  return { row: true, menu: !!menu, narrowed: /^\d+ of \d+$/.test((n && n.textContent) || ''), fails };
}

/**
 * Runs in the page. The tag pieces: the row menu with its three items (each 32 px or more), the tag field row (40 px,
 * inside the card padding, its pills and field inside the box), a row with pills (the pills inside the row, the
 * buttons after them still inside it, every label the same lines and width as with the tags hidden, no pill text cut below 6 characters unless it is the count pill), and no text under 16 px anywhere in the card or the menu.
 */
function measureWatchTags() {
  const fails = [];
  const card = document.querySelector('.w-card');
  if (!card) return { card: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName);
  const c = card.getBoundingClientRect();
  const menu = document.querySelector('.w-rowmenu');
  const box = card.querySelector('.w-tagbox');
  const pills = [...card.querySelectorAll('.w-list .w-tags')];
  if (menu) {
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    // Edit link, Open on YouTube, Tag as... and Pin to the left (a video row).
    if (items.length !== 4) fails.push('the row menu has ' + items.length + ' items (4)');
    if (!items.some((i) => (i.textContent || '').trim() === 'Pin to the left')) fails.push('the row menu has no "Pin to the left" item');
    if (!items.some((i) => (i.textContent || '').trim() === 'Tag as...')) fails.push('the row menu has no "Tag as..." item');
    for (const i of items) { const b = i.getBoundingClientRect(); if (b.height < 31.5) { fails.push('a menu item is ' + r0(b.height) + ' px tall (32 at least)'); break; } }
  }
  if (box) {
    const row = box.closest('.w-row').getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (Math.abs(row.height - 40) > 1.5) fails.push('the tag field row is ' + r0(row.height) + ' px tall (40)');
    if (b.left < c.left + 22 - 1 || b.right > c.right - 22 + 1) fails.push('the tag field runs outside the card padding');
    // A pill the box cuts at an edge is see-through (still in the tree), never drawn half; the ones cut at the left are counted by a +N mark inside the box.
    const edge = box.getBoundingClientRect();
    const l0 = edge.left + box.clientLeft, r1 = l0 + box.clientWidth;
    for (const t of box.querySelectorAll('.w-tagon')) {
      const q = t.getBoundingClientRect();
      if ((q.left < l0 - 0.5 || q.right > r1 + 0.5) && getComputedStyle(t).opacity !== '0') { fails.push('the tag pill "' + t.textContent + '" is drawn partly cut at the edge of the tag field'); break; }
    }
    const cutPills = [...box.querySelectorAll('.w-tagon.cut')];
    const more = box.parentElement.querySelector('.w-tagmore');
    if (box.classList.contains('w-tagbox') && cutPills.length) {
      const leftCut = cutPills.filter((t) => t.getBoundingClientRect().right <= r1 + 0.5).length;
      if (leftCut && (!more || more.textContent !== '+' + leftCut)) fails.push('the ' + leftCut + ' tag(s) cut at the left have no "+' + leftCut + '" mark');
    }
    if (more) {
      const q = more.getBoundingClientRect();
      if (q.left < l0 || q.right > r1) fails.push('the +N mark leaves the tag field');
      if (parseFloat(getComputedStyle(more).fontSize) < 15.99) fails.push('the +N mark is under 16 px');
      if (more.scrollWidth > more.clientWidth + 1) fails.push('the +N mark does not fit its width');
    }
    const input = box.querySelector('input').getBoundingClientRect();
    if (input.width < 79) fails.push('the tag field input is ' + r0(input.width) + ' px wide (80 at least)');
    for (const e of box.closest('.w-tagfield').querySelectorAll('button')) { const q = e.getBoundingClientRect(); if (q.width && q.height < 19.5) { fails.push('control ' + name(e) + ' is ' + r0(q.height) + ' px tall (20 at least)'); break; } }
    for (const e of card.querySelectorAll('.w-suggest-tag')) { const q = e.getBoundingClientRect(); if (q.right > c.right - 22 + 1) { fails.push('a suggestion runs outside the card padding'); break; } }
  }
  for (const group of pills) {
    const row = group.closest('.w-row').getBoundingClientRect();
    const g = group.getBoundingClientRect();
    // A row whose tags gave way entirely (nothing drawn) has nothing to place.
    if (g.width === 0) continue;
    const play = group.closest('.w-play').getBoundingClientRect();
    if (g.left < row.left - 0.5 || g.right > row.right + 0.5) fails.push('the tag pills leave the row');
    if (g.right > play.right + 0.5) fails.push('the tag pills run past the label button into the actions');
    for (const b of group.closest('.w-row').querySelectorAll('.w-mini')) {
      const q = b.getBoundingClientRect();
      if (q.width === 0) continue;
      if (q.right > row.right + 0.5) { fails.push('an action button is pushed out of the row'); break; }
      if (q.left < g.right - 0.5) { fails.push('an action button overlaps the tag pills'); break; }
    }
    if ([...group.querySelectorAll('.tag')].filter((t) => t.getBoundingClientRect().width > 0).length > 2) fails.push('a row shows more than two tag pills');
  }
  // The label is what it is on a row with no tags: same lines, width, height and size with the tags hidden (one class toggled in this page).
  const labelState = (l) => {
    const rg = document.createRange();
    rg.selectNodeContents(l);
    const tops = new Set([...rg.getClientRects()].map((q) => Math.round(q.top)));
    const b = l.getBoundingClientRect();
    return { lines: tops.size, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10, size: getComputedStyle(l).fontSize, cut: l.getAttribute('data-cut') || '' };
  };
  const labels = [...card.querySelectorAll('.w-list .w-row .w-label')];
  const withTags = labels.map(labelState);
  card.classList.add('no-tags-probe');
  const without = labels.map(labelState);
  card.classList.remove('no-tags-probe');
  for (let i = 0; i < labels.length; i++) {
    const a = withTags[i], z = without[i];
    if (a.lines !== z.lines || Math.abs(a.w - z.w) > 0.5 || Math.abs(a.h - z.h) > 0.5 || a.size !== z.size || a.cut !== z.cut) {
      fails.push('the label "' + labels[i].textContent.slice(0, 24) + '" is ' + a.lines + ' line(s), ' + a.w + ' px wide at ' + a.size + ' with tags, and ' + z.lines + ' line(s), ' + z.w + ' px wide at ' + z.size + ' without');
      break;
    }
  }
  // A pill is never cut: it shows whole at its natural width or gives way to fewer pills, the count or none.
  for (const t of card.querySelectorAll('.w-list .w-tags .tag')) {
    const q = t.getBoundingClientRect();
    if (q.width === 0) continue;
    if (t.scrollWidth > t.clientWidth + 1) { fails.push('the tag "' + t.textContent + '" is cut to ' + r0(q.width) + ' px (' + t.scrollWidth + ' px whole)'); break; }
  }
  const ends = [...card.querySelectorAll('.w-list .w-row:not(.editing) > .w-mini:last-child')].map((b) => b.getBoundingClientRect().right);
  if (ends.length > 1 && Math.max(...ends) - Math.min(...ends) > 0.5) fails.push('the action buttons do not end at the same place in every row');
  for (const e of [...card.querySelectorAll('*'), ...(menu ? menu.querySelectorAll('*') : [])]) {
    // The playing badge (w-on) is the older 13 px caps badge, not part of the tag pieces.
    if (!e.classList.contains('w-on') && [...e.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + name(e)); break; }
  }
  return { card: true, menu: !!menu, box: !!box, pills: pills.length, cutPills: box ? box.querySelectorAll('.w-tagon.cut').length : 0, more: box ? !!box.parentElement.querySelector('.w-tagmore') : false, fails };
}

/**
 * Runs in the page. The card grown (630 px): it reaches down over the timeline, so nothing outside the card may paint
 * over the search box, Save or the list's foot (the element at each corner and the centre is inside the card), the box and
 * Save keep a solid fill no opacity fades, and the timeline labels under the card's foot are hidden by its solid foot.
 */
function measureWatchGrown() {
  const fails = [];
  const card = document.querySelector('.w-card');
  if (!card) return { card: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const closing = card.classList.contains('closing');
  const grown = card.classList.contains('grown') && Math.abs(card.getBoundingClientRect().height - 630) < 2;
  // The opacity an element is drawn at: its own times every ancestor's, up to the card (a fade lets what lies beneath through).
  const opacityOf = (e) => { let o = 1; for (let n = e; n && n !== card.parentElement; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity); return o; };
  const targets = [['the search box', card.querySelector('.w-paste')], ['Save', card.querySelector('.w-add')]];
  for (const [what, el] of targets) {
    if (!el) { fails.push('no ' + what); continue; }
    const b = el.getBoundingClientRect();
    const pts = [[b.left + 3, b.top + 3], [b.right - 3, b.top + 3], [b.left + 3, b.bottom - 3], [b.right - 3, b.bottom - 3], [b.left + b.width / 2, b.top + b.height / 2]];
    for (const [x, y] of pts) {
      const e = document.elementFromPoint(x, y);
      if (!e || !card.contains(e)) { fails.push('something outside the card paints over ' + what + ' at ' + r0(x) + ', ' + r0(y) + ' (' + (e ? String((e.className && e.className.baseVal) || e.className || e.tagName) : 'nothing') + ')'); break; }
    }
    // The fill is the card's own colour, solid, and nothing fades it: not its alpha, not its opacity or an ancestor's.
    const bg = getComputedStyle(el).backgroundColor;
    const alpha = Math.round(opacityOf(el) * 100) / 100;
    if (bg !== 'rgb(10, 7, 28)') fails.push(what + ' has the fill ' + bg + ', not the solid card colour rgb(10, 7, 28)');
    if (alpha < 0.95) fails.push(what + ' is faded to ' + Math.round(alpha * 100) + '% (opacity of it and what holds it, 95 at least)');
  }
  // The timeline's labels lie under the card's foot (the part it grows over, below its resting 312 px). Each one
  // is under the card (the topmost thing at its centre is inside it) and inside the solid foot: the card's last
  // background layer ends on the solid card colour at calc(100% - N px), and nothing fades the card.
  const c = card.getBoundingClientRect();
  const solid = /rgb\(10, 7, 28\) calc\(100% - ([\d.]+)px\)\)\s*$/.exec(getComputedStyle(card).backgroundImage);
  const solidTop = solid ? c.bottom - parseFloat(solid[1]) : Infinity;
  const cardAlpha = Math.round(opacityOf(card) * 100) / 100;
  const shown = (t) => { for (let n = t; n; n = n.parentElement) { const cs = getComputedStyle(n); if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) < 0.05) return false; } return true; };
  let under = 0;
  for (const t of document.querySelectorAll('body *')) {
    if (card.contains(t) || t.contains(card) || ![...t.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const q = t.getBoundingClientRect();
    if (!q.width || q.left >= c.right || q.right <= c.left || q.bottom <= c.top + 312 || q.top >= c.bottom || !shown(t)) continue;
    under += 1;
    const label = (t.textContent || '').trim().slice(0, 20);
    const x = (Math.max(q.left, c.left) + Math.min(q.right, c.right)) / 2;
    const y = (Math.max(q.top, c.top) + Math.min(q.bottom, c.bottom)) / 2;
    const e = document.elementFromPoint(x, y);
    if (!e || !card.contains(e)) { fails.push('something outside the card paints over the label "' + label + '" at ' + r0(x) + ', ' + r0(y)); break; }
    if (q.top < solidTop - 0.5) { fails.push('"' + label + '" shows through the card at ' + r0(q.top - c.top) + ' px under its top (' + (solid ? 'its fill is solid only from ' + r0(solidTop - c.top) : 'its fill is never solid') + ')'); break; }
    if (cardAlpha < 0.95) { fails.push('"' + label + '" shows through the card, faded to ' + Math.round(cardAlpha * 100) + '%'); break; }
  }
  const list = card.querySelector('.w-list');
  // The search box sits under the head, so the part over the timeline is the list's foot: nothing outside the card
  // paints over it either (its corners and centre, 3 px inside the list's lower edge).
  if (list) {
    const l = list.getBoundingClientRect();
    for (const [x, y] of [[l.left + 3, l.bottom - 3], [l.right - 3, l.bottom - 3], [l.left + l.width / 2, l.bottom - 3]]) {
      const e = document.elementFromPoint(x, y);
      if (!e || !card.contains(e)) { fails.push('something outside the card paints over the list foot at ' + r0(x) + ', ' + r0(y) + ' (' + (e ? String((e.className && e.className.baseVal) || e.className || e.tagName) : 'nothing') + ')'); break; }
    }
  }
  // The grown list runs down to the card's foot: no empty band under it.
  if (list) {
    const gap = card.getBoundingClientRect().bottom - parseFloat(getComputedStyle(card).paddingBottom) - list.getBoundingClientRect().bottom;
    if (gap > 60) fails.push('the list ends ' + r0(gap) + ' px above the card foot (an empty band, 60 at most)');
  }
  return { card: true, grown, closing, under, fails };
}

/**
 * Runs in the page. The grown card in one of its three views: the switch (122 x 32, three 40 px cells, one pressed and
 * it the view shown), the header's labels each on one line, the rows all one height in a view (list 40, small 64, large
 * 197), the pictures at their size (96 x 54 small, 229 x 129 large) and whole inside the list's sides, the two large
 * tiles across inside the card padding, every label inside the card padding, titles whole (no data-cut) and the lines
 * under them not overflowing in the small and large views, tag pills clear of the title and inside the picture in the
 * large view, a glyph tile for what has no picture, and no text under 16 px.
 */
/**
 * Runs in the page. A row's menu (right-click on row 1 or row 4, at rest and grown): inside the card, clear of the head,
 * at least 8 px off the search box, and never over its own row.
 */
function measureWatchRowMenu() {
  const fails = [];
  const card = document.querySelector('.w-card');
  const menu = document.querySelector('.w-rowmenu');
  if (!card || !menu) return { menu: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const R = (e) => e.getBoundingClientRect();
  const c = R(card);
  const m = R(menu);
  const label = (menu.getAttribute('aria-label') || '').replace(/^Options for /, '');
  const row = [...card.querySelectorAll('.w-list .w-row')].find((r) => (r.textContent || '').includes(label));
  const field = card.querySelector(':scope > .w-field');
  const head = card.querySelector(':scope > .u-card-head');
  const over = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
  const at = (n) => r0(n - c.top);
  if (m.left < c.left - 0.5 || m.right > c.right + 0.5 || m.top < c.top - 0.5 || m.bottom > c.bottom + 0.5) fails.push('the row menu at ' + at(m.top) + ' to ' + at(m.bottom) + ' leaves the card (0 to ' + r0(c.height) + ')');
  if (head && over(m, R(head))) fails.push('the row menu covers the card head');
  if (field) {
    const f = R(field);
    if (over(m, f)) fails.push('the row menu covers the search box (' + at(f.top) + ' to ' + at(f.bottom) + ')');
    else if (m.top < f.bottom + 7.5 && m.bottom > f.top) fails.push('the row menu is ' + r0(m.top - f.bottom) + ' px under the search box (8)');
  }
  if (!row) fails.push('no row for "' + label + '"');
  else if (over(m, R(row))) fails.push('the row menu covers its own row (' + at(R(row).top) + ' to ' + at(R(row).bottom) + ')');
  // The places to pin it: fully on the stage, inside the card's column, three places with their names cut by an ellipsis only.
  const chooser = menu.classList.contains('u-lib-chooser');
  if (chooser) {
    const st = R(document.querySelector('.stage') || document.body);
    if (m.left < st.left - 0.5 || m.right > st.right + 0.5 || m.top < st.top - 0.5 || m.bottom > st.bottom + 0.5) fails.push('the places menu leaves the stage');
    if (m.left < c.left - 0.5 || m.right > c.right + 0.5) fails.push('the places menu at ' + r0(m.left - c.left) + ' to ' + r0(m.right - c.left) + ' leaves the card column (0 to ' + r0(c.width) + ')');
    const places = [...menu.querySelectorAll('[role="menuitem"]')];
    if (places.length !== 3) fails.push('the places menu has ' + places.length + ' places (3)');
    for (const b of places) {
      const name = b.querySelector('span:last-child');
      if (!name || R(name).right > R(b).right + 0.5) { fails.push('a place name leaves its row'); break; }
      if (name.scrollWidth > name.clientWidth + 0.5 && getComputedStyle(name).textOverflow !== 'ellipsis') { fails.push('a place name is cut without an ellipsis'); break; }
    }
  }
  return { menu: true, chooser, top: at(m.top), bottom: at(m.bottom), row: row ? [at(R(row).top), at(R(row).bottom)] : null, fails };
}

function measureWatchModes() {
  const fails = [];
  const card = document.querySelector('.w-card');
  const list = card && card.querySelector('.w-list');
  if (!card || !list) return { card: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName);
  // The one place the sizes of each view are written in this check: the row's height and the picture's size.
  const ROWS = { list: 40, small: 64, large: 197 };
  const PICS = { small: [96, 54], large: [229, 129] };
  const c = card.getBoundingClientRect();
  const l = list.getBoundingClientRect();
  const mode = list.classList.contains('m-small') ? 'small' : list.classList.contains('m-large') ? 'large' : 'list';
  const grown = card.classList.contains('grown') && Math.abs(c.height - 630) < 2;
  const sw = card.querySelector('.w-modes');
  if (!sw) fails.push('no view switch in the grown card');
  else {
    const b = sw.getBoundingClientRect();
    if (Math.abs(b.width - 122) > 1 || Math.abs(b.height - 32) > 1) fails.push('the view switch is ' + r0(b.width) + ' x ' + r0(b.height) + ' px (122 x 32)');
    const cells = [...sw.querySelectorAll('button')];
    if (cells.length !== 3) fails.push('the view switch has ' + cells.length + ' cells (3)');
    for (const e of cells) { const q = e.getBoundingClientRect(); if (Math.abs(q.width - 40) > 0.5) { fails.push('a switch cell is ' + r0(q.width) + ' px wide (40)'); break; } }
    const on = cells.filter((e) => e.getAttribute('aria-pressed') === 'true');
    if (on.length !== 1 || cells.indexOf(on[0]) !== ['list', 'small', 'large'].indexOf(mode)) fails.push('the pressed switch cell is not the view shown (' + mode + ')');
    for (const e of cells) if (!e.getAttribute('aria-label')) { fails.push('a switch cell has no name'); break; }
    if (b.left < c.left + 22 - 1 || b.right > c.right - 22 + 1) fails.push('the view switch leaves the card padding');
    const t = on[0] ? getComputedStyle(on[0]).backgroundColor : '';
    if (t !== 'rgb(31, 211, 200)') fails.push('the pressed switch cell is ' + t + ', not teal rgb(31, 211, 200)');
  }
  // The header's labels each stay on one line (the lines a text fills are the distinct tops of its client rects).
  for (const e of card.querySelectorAll('.u-card-head .u-k, .u-card-head .u-xs')) {
    const rg = document.createRange();
    rg.selectNodeContents(e);
    const n = new Set([...rg.getClientRects()].map((q) => Math.round(q.top))).size;
    if (n > 1) { fails.push('the header label "' + e.textContent.trim() + '" is on ' + n + ' lines (1)'); break; }
  }
  const rows = [...list.querySelectorAll('.w-item .w-row')];
  const want = ROWS[mode];
  for (const e of rows) { const h = e.getBoundingClientRect().height; if (Math.abs(h - want) > 1) { fails.push('a row is ' + r0(h) + ' px tall (' + want + ' in the ' + mode + ' view)'); break; } }
  const heights = new Set(rows.map((e) => Math.round(e.getBoundingClientRect().height)));
  if (heights.size > 1) fails.push('rows of one view differ in height (' + [...heights].join(', ') + ' px)');
  const pics = [...list.querySelectorAll('.w-thumbpic')];
  let tiles = 0, imgs = 0;
  if (mode === 'list' && pics.length) fails.push('the list view draws pictures');
  if (mode !== 'list' && !pics.length) fails.push('no pictures in the ' + mode + ' view');
  const size = PICS[mode] || PICS.large;
  for (const p of pics) {
    const q = p.getBoundingClientRect();
    if (Math.abs(q.width - size[0]) > 2.5 || Math.abs(q.height - size[1]) > 2.5) { fails.push('a picture is ' + r0(q.width) + ' x ' + r0(q.height) + ' px (' + size.join(' x ') + ')'); break; }
  }
  const box = (e) => { const r = e.getBoundingClientRect(); return r; };
  for (const p of pics) if (p.classList.contains('tile')) tiles++; else imgs++;
  for (const p of pics) { const q = box(p); if (q.left < l.left - 0.5 || q.right > l.right + 0.5) { fails.push('a picture is cut at the side of the list'); break; } }
  for (const p of pics) { const q = box(p); if (q.left < c.left + 22 - 1 || q.right > c.right - 22 + 1) { fails.push('a picture leaves the card padding'); break; } }
  for (const e of list.querySelectorAll('.w-label, .w-sub, .w-len')) {
    const q = e.getBoundingClientRect();
    if (q.width === 0) continue;
    if (q.right > c.right - 22 + 1 || q.left < c.left + 22 - 1) { fails.push('a label (' + name(e) + ') leaves the card padding'); break; }
    const row = e.closest('.w-row').getBoundingClientRect();
    if (q.right > row.right + 0.5) { fails.push('a label (' + name(e) + ') runs past its row'); break; }
  }
  if (mode !== 'list') {
    // Titles whole: none cut (FitTitle's data-cut), and no line under a title wider than its box.
    const cut = list.querySelectorAll('.w-label[data-cut]');
    if (cut.length) fails.push('the title "' + cut[0].textContent.trim() + '" is cut (' + cut.length + ' title(s) with data-cut)');
    for (const e of list.querySelectorAll('.w-sub')) if (e.scrollWidth > e.clientWidth + 1) { fails.push('the line "' + e.textContent.trim() + '" runs past its box (' + e.scrollWidth + ' > ' + e.clientWidth + ' px)'); break; }
  }
  let pills = 0;
  if (mode === 'large') {
    // Tag pills lie over the picture's bottom left corner: inside the picture, clear of the title and the line.
    for (const t of list.querySelectorAll('.w-tags:not([data-mode="none"])')) {
      const q = t.getBoundingClientRect();
      if (!q.width) continue;
      pills++;
      for (const tg of t.querySelectorAll('.tag')) if (tg.getBoundingClientRect().width && tg.scrollWidth > tg.clientWidth + 1) { fails.push('the tag "' + tg.textContent + '" is cut to ' + r0(tg.getBoundingClientRect().width) + ' px (' + tg.scrollWidth + ' px whole)'); break; }
      const play = t.closest('.w-play');
      const th = play.querySelector('.w-thumb').getBoundingClientRect();
      if (q.left < th.left - 0.5 || q.right > th.right + 0.5 || q.top < th.top - 0.5 || q.bottom > th.bottom + 0.5) { fails.push('a tag pill leaves the picture'); break; }
      const hit = [...play.querySelectorAll('.w-label, .w-sub')].find((e) => { const b = e.getBoundingClientRect(); return q.left < b.right && q.right > b.left && q.top < b.bottom && q.bottom > b.top; });
      if (hit) { fails.push('a tag pill overlaps the title or its line (' + name(hit) + ')'); break; }
    }
  }
  if (mode === 'large') {
    const cols = new Set(rows.map((e) => Math.round(e.getBoundingClientRect().left)));
    if (cols.size !== 2) fails.push('the large view has ' + cols.size + ' columns of tiles (2)');
    for (const e of rows) { const q = e.getBoundingClientRect(); if (Math.abs(q.width - PICS.large[0]) > 2.5) { fails.push('a tile is ' + r0(q.width) + ' px wide (' + PICS.large[0] + ')'); break; } }
  }
  for (const e of card.querySelectorAll('*')) {
    // The playing badge (w-on) is the older 13 px caps badge.
    if (!e.classList.contains('w-on') && [...e.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + name(e)); break; }
  }
  return { card: true, grown, mode, sizes: { ROWS, PICS }, rows: rows.length, pics: pics.length, imgs, tiles, pills, fails };
}

/**
 * Playlist covers (the grown card's large and small views): a 2 x 2 mosaic of four equal cells with a 2 px gap that
 * sit inside their picture and are cropped, not stretched; a single picture or the glyph tile for a list of fewer than
 * four videos; the "N videos" badge (large view only) whole on one line, 16 px or more, inside the picture; every
 * cover box of one view the same size. Returns counts so the rule can see the check had something to look at.
 */
function measureWatchCovers() {
  const fails = [];
  const card = document.querySelector('.w-card');
  const list = card && card.querySelector('.w-list');
  if (!card || !list) return { card: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const mode = list.classList.contains('m-small') ? 'small' : list.classList.contains('m-large') ? 'large' : 'list';
  const mosaics = [...list.querySelectorAll('.w-mosaic')];
  const badges = [...list.querySelectorAll('.w-cbadge')];
  const singles = [...list.querySelectorAll('img.w-thumbpic')].length;
  const tiles = [...list.querySelectorAll('.w-thumbpic.tile')].length;
  for (const m of mosaics) {
    const cells = [...m.querySelectorAll('.w-cell')];
    if (cells.length !== 4) { fails.push('a mosaic has ' + cells.length + ' cells (4)'); break; }
    const mb = m.getBoundingClientRect();
    const q = cells.map((e) => e.getBoundingClientRect());
    const w = q.map((b) => b.width), h = q.map((b) => b.height);
    if (Math.max(...w) - Math.min(...w) > 1 || Math.max(...h) - Math.min(...h) > 1) { fails.push('mosaic cells differ in size (' + w.map(r0).join(', ') + ' wide, ' + h.map(r0).join(', ') + ' tall)'); break; }
    const gx = q[1].left - q[0].right, gy = q[2].top - q[0].bottom;
    if (Math.abs(gx - 2) > 0.6 || Math.abs(gy - 2) > 0.6) { fails.push('the mosaic gap is ' + r0(gx) + ' x ' + r0(gy) + ' px (2)'); break; }
    if (q.some((b) => b.left < mb.left - 0.5 || b.right > mb.right + 0.5 || b.top < mb.top - 0.5 || b.bottom > mb.bottom + 0.5)) { fails.push('a mosaic cell leaves its picture'); break; }
    if (cells.some((e) => getComputedStyle(e).objectFit !== 'cover')) { fails.push('a mosaic cell is not cropped to fit (object-fit is ' + getComputedStyle(cells[0]).objectFit + ', cover wanted)'); break; }
  }
  for (const e of list.querySelectorAll('img.w-thumbpic')) if (getComputedStyle(e).objectFit !== 'cover') { fails.push('a cover picture is not cropped to fit (object-fit is ' + getComputedStyle(e).objectFit + ', cover wanted)'); break; }
  for (const b of badges) {
    const pic = b.parentElement.querySelector('.w-thumbpic');
    const q = b.getBoundingClientRect();
    const t = b.textContent.trim();
    if (!pic) { fails.push('the badge "' + t + '" has no picture'); break; }
    const pb = pic.getBoundingClientRect();
    if (q.left < pb.left - 0.5 || q.right > pb.right + 0.5 || q.top < pb.top - 0.5 || q.bottom > pb.bottom + 0.5) { fails.push('a badge ("' + t + '") leaves the picture'); break; }
    if (b.scrollWidth > b.clientWidth + 1) { fails.push('the badge "' + t + '" is cut (' + b.scrollWidth + ' > ' + b.clientWidth + ' px)'); break; }
    if (q.height > 26) { fails.push('the badge "' + t + '" is on ' + Math.round(q.height / 22) + ' lines (1)'); break; }
    if (q.height < 21 || q.height > 24) { fails.push('the badge "' + t + '" is ' + r0(q.height) + ' px tall (22 line plus 2 padding, 23 to 24 in all)'); break; }
    if (parseFloat(getComputedStyle(b).fontSize) < 15.99) { fails.push('text under 16 px in the badge "' + t + '"'); break; }
  }
  if (mode === 'small' && badges.length) fails.push('the small view draws ' + badges.length + ' badge(s) (none: its line says the count)');
  // The playing row's ring is the picture's own shadow, outside its box: nothing between the picture and its row may clip it.
  let ring = 0;
  for (const pic of list.querySelectorAll('.w-row.on .w-thumbpic')) {
    ring++;
    const sh = getComputedStyle(pic).boxShadow;
    if (!/\b3px\b/.test(sh)) { fails.push('the playing cover has no 3 px ring (box-shadow is "' + sh + '")'); break; }
    let clip = null;
    for (let e = pic.parentElement; e && e !== list && !clip; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible' || cs.clipPath !== 'none' || /paint|strict|content/.test(cs.contain)) clip = e;
    }
    if (clip) { fails.push('the playing ring is clipped by ' + String((clip.className && clip.className.baseVal) || clip.className || clip.tagName)); break; }
  }
  const boxes = [...list.querySelectorAll('.w-thumb')].map((e) => e.getBoundingClientRect());
  if (boxes.length) {
    const w = boxes.map((b) => b.width), h = boxes.map((b) => b.height);
    if (Math.max(...w) - Math.min(...w) > 1.5 || Math.max(...h) - Math.min(...h) > 1.5) fails.push('cover tiles differ in size (' + [...new Set(w.map(Math.round))].join(', ') + ' wide, ' + [...new Set(h.map(Math.round))].join(', ') + ' tall)');
  }
  return { card: true, mode, ring, mosaics: mosaics.length, singles, tiles, badges: badges.length, fails };
}

/**
 * Runs in the page. The library, the wide view over the right of the wall: the panel 1220 x 630 at (1319, 20) inside the stage,
 * the header controls where the mockup puts them (filter 500 x 44 at 262, sort 140 wide at 778, the view switch at 934, the
 * close button 44 x 44 at 1154, all 14 px under the top), the rail 220 px wide with 40 px rows, the body in three 296 px columns
 * of 40 px rows (list) or four 222 px tiles of one height (large), pictures inside their boxes, titles and rail names whole, a
 * picked playlist with its title and "n videos, h min in all", the foot line inside the panel and no text under 16 px.
 */
function measureWatchLibrary() {
  const fails = [];
  const panel = document.querySelector('.lib');
  if (!panel) return { lib: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName);
  const stage = (document.querySelector('.stage') || document.body).getBoundingClientRect();
  const p = panel.getBoundingClientRect();
  const bl = panel.clientLeft, bt = panel.clientTop;
  const at = (e) => { const b = e.getBoundingClientRect(); return { l: r0(b.left - p.left - bl), t: r0(b.top - p.top - bt), w: r0(b.width), h: r0(b.height), r: r0(b.right - p.left - bl), b: r0(b.bottom - p.top - bt) }; };
  if (Math.abs(p.left - stage.left - 1319) > 1.5 || Math.abs(p.top - stage.top - 20) > 1.5 || Math.abs(p.width - 1220) > 1.5 || Math.abs(p.height - 630) > 1.5) fails.push('the library is ' + r0(p.width) + ' x ' + r0(p.height) + ' at (' + r0(p.left - stage.left) + ', ' + r0(p.top - stage.top) + ') (1220 x 630 at 1319, 20)');
  if (p.right > stage.right + 0.5 || p.bottom > stage.bottom + 0.5) fails.push('the library leaves the stage');
  const box = (sel, l, t, w, h, label) => {
    const e = panel.querySelector(sel);
    if (!e) { fails.push('no ' + label); return; }
    const a = at(e);
    if (Math.abs(a.l - l) > 1.5 || Math.abs(a.t - t) > 1.5 || Math.abs(a.w - w) > 1.5 || (h && Math.abs(a.h - h) > 1.5)) fails.push('the ' + label + ' is ' + a.w + ' x ' + a.h + ' at (' + a.l + ', ' + a.t + ') (' + w + ' x ' + (h || a.h) + ' at ' + l + ', ' + t + ')');
  };
  box('.lib-field', 262, 14, 500, 44, 'filter field');
  box('.lib-sort .w-sortchip', 778, 14, 140, 44, 'sort button');
  box('.lib-close', 1154, 14, 44, 44, 'close button');
  box('.lib-rail', 22, 74, 220, 0, 'rail');
  const sw = panel.querySelector('.lib-mode .w-modes');
  if (!sw) fails.push('no view switch');
  else { const a = at(sw); if (Math.abs(a.l - 934) > 1.5 || Math.abs(a.w - 122) > 1.5 || Math.abs(a.h - 32) > 1.5) fails.push('the view switch is ' + a.w + ' x ' + a.h + ' at ' + a.l + ' (122 x 32 at 934)'); }
  const rail = panel.querySelector('.lib-rail');
  if (rail) {
    for (const b of rail.querySelectorAll('.lib-r')) { const h = b.getBoundingClientRect().height; if (Math.abs(h - 40) > 1) { fails.push('a rail row is ' + r0(h) + ' px tall (40)'); break; } }
    // A name over 44 letters cannot fit two 16 px lines in the 40 px row; it fades out and the row's tooltip carries the whole name (FitTitle), so only shorter names are held to it.
    for (const n of rail.querySelectorAll('.lib-rname')) { if (n.textContent.length <= 44 && (n.hasAttribute('data-cut') || n.scrollWidth > n.clientWidth + 1)) { fails.push('the rail name "' + n.textContent + '" is cut'); break; } }
    for (const l of rail.querySelectorAll('.lib-rlab')) if (l.scrollWidth > l.clientWidth + 1) fails.push('the rail label "' + l.textContent + '" is cut');
  }
  const grid = panel.querySelector('.lib-grid');
  const mode = grid ? (grid.classList.contains('m-large') ? 'large' : grid.classList.contains('m-small') ? 'small' : 'list') : '';
  const titled = !!panel.querySelector('.lib-ptitle');
  let rows = 0, cols = 0, imgs = 0, pills = 0, titleH = 0, wheel = 0, hovered = 0;
  if (!grid) fails.push('no body');
  else {
    const g = at(grid);
    if (g.b > 630 - 14 + 0.5 || g.r > 1220 - 22 + 0.5) fails.push('the body runs past the panel (' + g.r + ', ' + g.b + ')');
    if (Math.abs(g.l - 262) > 1.5 || Math.abs(g.w - 936) > 1.5) fails.push('the body is ' + g.w + ' px wide at ' + g.l + ' (936 at 262)');
    const items = [...grid.querySelectorAll(':scope > li .w-row')];
    rows = items.length;
    const gb = grid.getBoundingClientRect();
    const seen = items.filter((e) => { const b = e.getBoundingClientRect(); return b.left >= gb.left - 1 && b.right <= gb.right + 1 && b.top >= gb.top - 1 && b.bottom <= gb.bottom + 1; });
    const want = { list: 40, small: 64, large: 197 }[mode];
    for (const e of items) { const h = e.getBoundingClientRect().height; if (Math.abs(h - want) > 1.5) { fails.push('a row is ' + r0(h) + ' px tall (' + want + ' in the ' + mode + ' view)'); break; } }
    const lefts = [...new Set(seen.map((e) => Math.round(e.getBoundingClientRect().left)))].sort((a, b) => a - b);
    cols = lefts.length;
    if (mode === 'large') {
      if (cols !== 4 && rows >= 4) fails.push('the large view has ' + cols + ' columns (4)');
      for (const e of items) { const w = e.getBoundingClientRect().width; if (Math.abs(w - 222) > 1.5) { fails.push('a tile is ' + r0(w) + ' px wide (222)'); break; } }
      const hs = new Set(items.map((e) => Math.round(e.getBoundingClientRect().height)));
      if (hs.size > 1) fails.push('tiles differ in height (' + [...hs].join(', ') + ')');
    } else {
      if (cols !== 3 && rows >= 3 * (mode === 'list' ? 12 : 8)) fails.push('the ' + mode + ' view has ' + cols + ' columns in view (3)');
      for (const e of items) { const w = e.getBoundingClientRect().width; if (Math.abs(w - 296) > 1.5) { fails.push('a column is ' + r0(w) + ' px wide (296)'); break; } }
      if (lefts.length > 1 && Math.abs(lefts[1] - lefts[0] - 320) > 1.5) fails.push('the columns are ' + (lefts[1] - lefts[0]) + ' px apart (320)');
      const perCol = { list: titled ? 12 : 13, small: 8 }[mode];
      const col0 = seen.filter((e) => Math.round(e.getBoundingClientRect().left) === lefts[0]).length;
      if (rows > perCol && col0 !== perCol) fails.push('a column holds ' + col0 + ' rows (' + perCol + ')');
    }
    for (const pic of grid.querySelectorAll('.w-thumbpic')) {
      imgs++;
      const a = pic.getBoundingClientRect(), b = pic.parentElement.getBoundingClientRect();
      if (a.left < b.left - 0.5 || a.right > b.right + 0.5 || a.top < b.top - 0.5 || a.bottom > b.bottom + 0.5) { fails.push('a picture leaves its box'); break; }
    }
    for (const t of seen.flatMap((e) => [...e.querySelectorAll('.w-label')])) {
      if (t.hasAttribute('data-cut')) { fails.push('the title "' + t.textContent + '" is cut'); break; }
    }
    for (const t of seen.flatMap((e) => [...e.querySelectorAll('.w-sub')])) {
      if (t.scrollWidth > t.clientWidth + 1) { fails.push('the line "' + t.textContent + '" runs past its box'); break; }
    }
    pills = grid.querySelectorAll('.w-tags .tag').length;
    // A row under the pointer shows its actions over its end: its title stays whole (no third line cut, no fade) and ends before the first action.
    for (const row of grid.querySelectorAll('.w-row.fit-hover, .w-row:hover')) {
      hovered++;
      const lab = row.querySelector('.w-label');
      if (!lab) continue;
      if (lab.scrollHeight > lab.clientHeight + 1 || lab.scrollWidth > lab.clientWidth + 1 || lab.hasAttribute('data-cut')) { fails.push('the hovered row title "' + lab.textContent + '" is cut (' + lab.scrollHeight + ' > ' + lab.clientHeight + ' px)'); break; }
      const text = document.createRange(); text.selectNodeContents(lab);
      const shown = [...row.querySelectorAll(':scope > .w-mini')].filter((b) => b.getBoundingClientRect().width > 0);
      const edge = Math.min(...shown.map((b) => b.getBoundingClientRect().left));
      if (shown.length && text.getBoundingClientRect().right > edge - 4) { fails.push('the hovered row title "' + lab.textContent + '" runs under its actions (ends at ' + r0(text.getBoundingClientRect().right) + ', the actions start at ' + r0(edge) + ')'); break; }
    }
  }
  const foot = panel.querySelector('.lib-foot');
  if (foot) { const a = at(foot); if (a.b > 630 - 4 || a.r > 1220 - 22) fails.push('the foot line leaves the panel'); }
  let line = '';
  if (titled) {
    const t = panel.querySelector('.lib-ptitle'), s = panel.querySelector('.lib-psub');
    line = s && s.getBoundingClientRect().width > 0 ? s.textContent : '';
    if (!s || !/^\d+ videos?(, (\d+ h )?(\d+ min|\d+ h|\d+ s) in all)?$/.test(line)) fails.push('the playlist line reads "' + line + '" (14 videos, 13 h 4 min in all)');
    if (t && s && t.getBoundingClientRect().right > s.getBoundingClientRect().left - 8) fails.push('the playlist title runs into its line');
    if (t && s && at(s).r > 1220 - 22 + 0.5) fails.push('the playlist line leaves the panel');
    if (t && (t.getBoundingClientRect().height > 38 || t.scrollHeight > t.clientHeight + 1)) fails.push('the playlist title is on more than two lines or cut (' + r0(t.getBoundingClientRect().height) + ' px)');
    if (t && grid && t.getBoundingClientRect().bottom > grid.getBoundingClientRect().top + 0.5) fails.push('the playlist title runs into the body');
    titleH = t ? r0(t.getBoundingClientRect().height) : 0;
  }
  for (const e of panel.querySelectorAll('*')) {
    if ([...e.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim()) && !e.classList.contains('w-on') && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + name(e)); break; }
  }
  for (const b of panel.querySelectorAll('button')) {
    const r = b.getBoundingClientRect();
    if (r.width === 0) continue;
    if (!b.matches('.w-tags *, .w-modecell') && r.height < 31.5) { fails.push('control ' + name(b) + ' is ' + r0(r.height) + ' px tall (32 at least)'); break; }
  }
  // A real wheel step: one wheel event of 100 px moves the column flow by exactly one column (320 px), not back to the same column.
  if (grid && mode !== 'large' && grid.scrollWidth > grid.clientWidth + 400) {
    const before = grid.scrollLeft;
    grid.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
    wheel = grid.scrollLeft - before;
    if (Math.abs(wheel - 320) > 1.5) fails.push('one wheel step moved the columns by ' + r0(wheel) + ' px (320)');
    grid.scrollLeft = before;
  }
  return { lib: true, foot: !!foot, mode, titled, rows, cols, imgs, pills, line, titleH, wheel, hovered, fails };
}

/**
 * Runs in the page. The head and the chip row are the same at rest and grown (one header, always): the x (left and
 * right, rounded) of every control in the head and the chip row, the count and the title. The rule holds both states
 * to the same list, so a control that moves, appears or goes when the card grows fails.
 */
function measureWatchHead() {
  const card = document.querySelector('.w-card');
  const head = card && card.querySelector('.u-card-head');
  if (!card || !head) return { head: false, xs: '' };
  const x = (e) => { const b = e.getBoundingClientRect(); return Math.round(b.left) + '-' + Math.round(b.right); };
  const parts = [];
  const k = head.querySelector('.u-k'); if (k) parts.push('title ' + x(k));
  const n = head.querySelector('.u-xs'); if (n) parts.push('count ' + x(n));
  for (const e of head.querySelectorAll('button')) parts.push((e.getAttribute('aria-label') || e.className) + ' ' + x(e));
  for (const e of card.querySelectorAll('.w-chiprow button')) if (/^(All|Live|Videos), |^Sort/.test(e.getAttribute('aria-label') || '')) parts.push((e.getAttribute('aria-label') || e.className) + ' ' + x(e));
  return { head: true, xs: parts.join(' | ') };
}

const HEAD_XS = 'title 2023-2154 | count 2213-2295 | New playlist 2307-2339 | List 2352-2392 | Small pictures 2392-2432 | Large pictures 2432-2472 | Open the library 2485-2517 | All, 62 2023-2095 | Live, 1 2105-2175 | Videos, 47 2185-2291 | Sort: Newest saved. No grouping. Change the order or the grouping 2409-2517';
const REST = 'Watch list v2, rest';
const GROWN = 'Watch grown, card grown over the timeline';
const CLOSING = 'Watch grown, card closing after the pointer left';
const M_LIST = 'Watch modes, list grown';
const M_SMALL = 'Watch modes, small grown';
const M_LARGE = 'Watch modes, large grown';
const M_LARGE_TAGS = 'Watch modes, large grown, two long tags on every row';
const GROW_STEPS = 'rest:.w-card >> settle:body >> settle:body >> settle:body >> settle:body';
const TAGS_MANY = 'Watch tags, seven tags in the field';
const CHIP = 'Watch list v2, a chip chosen';
const TYPED = 'Watch list v2, words typed';
const MENU = 'Watch list v2, sort menu open';
const TAGS_MENU = 'Watch tags, row menu with Tag as';
const RM_1_REST = 'Watch row menu, row 1 at rest';
const RM_4_REST = 'Watch row menu, row 4 at rest';
const RM_1_GROWN = 'Watch row menu, row 1 grown';
const RM_4_GROWN = 'Watch row menu, row 4 grown';
// Rows 2 and 3 of the resting card have room for the menu neither above nor below: the card grows for it.
const RM_2_REST = 'Watch row menu, row 2 at rest (the card grows for it)';
const RM_3_REST = 'Watch row menu, row 3 at rest (the card grows for it)';
// "Pin to the left" from the lowest row of the resting card: the three places replace the actions (a taller box), placed again.
const RM_4_PIN = 'Watch row menu, row 4 at rest, the places to pin it open';
const RM_ALL = [RM_1_REST, RM_4_REST, RM_1_GROWN, RM_4_GROWN, RM_2_REST, RM_3_REST, RM_4_PIN];
const nthRow = (n) => `.w-list li:nth-child(${n}) .w-row`;
const TAGS_FIELD = 'Watch tags, tag field open';
const TAGS_ROWS = 'Watch tags, row with two tags';
const TAGS_LONG_LIST = 'Watch tags, two long tags on a playlist row with a count';
const TAGS_LONG_ON = 'Watch tags, two long tags on the playing row';
const TAGS_LONG_OWN = 'Watch tags, two long tags on an own playlist row with a count';
const isLong = (v) => v.name === TAGS_LONG_LIST || v.name === TAGS_LONG_ON || v.name === TAGS_LONG_OWN;
const LONG_BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&wlook=sky&wtags=long';

/**
 * Runs in the page. The grown card grouped: the same chip row as at rest (99.5 under the card top, 32 tall) with the sort chip
 * naming the grouping in its label, inside the card padding, the view switch clear of the plus button and inside the padding, every group header one 32 px line
 * with its name whole and 16 px between its parts, headers inside the list, the rows of one view one height, and no text
 * under 16 px.
 */
function measureWatchGroups() {
  const fails = [];
  const card = document.querySelector('.w-card');
  const list = card && card.querySelector('.w-list');
  const row = card && card.querySelector('.w-chiprow');
  if (!card || !list) return { card: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName);
  const c = card.getBoundingClientRect();
  const l = list.getBoundingClientRect();
  const grown = card.classList.contains('grown') && Math.abs(c.height - 630) < 2;
  let pressed = '';
  let pillSeen = false;
  const gone = card.querySelector('.w-grouprow, .w-gseg, .w-pillrow');
  if (gone) fails.push('the grown card draws the old group row or filter pill row (' + name(gone) + '); the chip row is the same grown');
  if (!row) fails.push('no chip row in the grown card');
  else {
    const rr = row.getBoundingClientRect();
    if (Math.abs(rr.top - c.top - 99.5) > 1.5) fails.push('the chip row is ' + r0(rr.top - c.top) + ' px under the card top (99.5)');
    const lines = new Set([...row.querySelectorAll('.w-chips > .w-chip')].map((e) => Math.round(e.getBoundingClientRect().top))).size;
    const extra = row.classList.contains('wrap') ? 42 * (lines - 1) : 0;
    if (Math.abs(rr.height - 32 - extra) > 1) fails.push('the chip row is ' + r0(rr.height) + ' px tall (' + (32 + extra) + ')');
    const sort = row.querySelector('.w-sortchip');
    if (!sort) fails.push('no sort chip in the chip row');
    else {
      const q = sort.getBoundingClientRect();
      if (q.right > c.right - 22 + 1 || q.left < c.left + 22 - 1) fails.push('the sort chip leaves the card padding');
      if (q.height < 31.5) fails.push('the sort chip is ' + r0(q.height) + ' px tall (32 at least)');
      const g = /grouped by (\w+)/i.exec(sort.getAttribute('aria-label') || '');
      if (g) pressed = g[1][0].toUpperCase() + g[1].slice(1);
    }
    const chips = [...row.querySelectorAll('.w-chip')];
    if (chips.length < 4) fails.push('the grown chip row has ' + chips.length + ' chips (All, Live, Videos, Playlists at least)');
    const on = chips.find((e) => e.getAttribute('aria-pressed') === 'true' && !/^All,/.test(e.getAttribute('aria-label') || ''));
    pillSeen = !!on;
  }
  const sw = card.querySelector('.w-modes');
  const plus = card.querySelector('.u-card-head .w-new');
  if (sw) {
    const q = sw.getBoundingClientRect();
    if (q.right > c.right - 22 + 1) fails.push('the view switch leaves the card padding');
    if (plus) { const p = plus.getBoundingClientRect(); if (q.left < p.right + 8 - 0.5) fails.push('the view switch is ' + r0(q.left - p.right) + ' px from the plus button (8 at least)'); }
  } else fails.push('no view switch');
  const heads = [...list.querySelectorAll('.w-ghead')];
  for (const h of heads) {
    const q = h.getBoundingClientRect();
    if (Math.abs(q.height - 32) > 1) { fails.push('a group header is ' + r0(q.height) + ' px tall (32)'); break; }
  }
  for (const h of heads) {
    // Each part's lines are the distinct tops of its client rects (the name is 18 px and the count 16 px, so their tops differ by design).
    let most = 0;
    for (const part of h.querySelectorAll('.w-gname, .w-gn')) {
      const rg = document.createRange();
      rg.selectNodeContents(part);
      most = Math.max(most, new Set([...rg.getClientRects()].map((q) => Math.round(q.top))).size);
    }
    if (most > 1) { fails.push('the header "' + h.getAttribute('aria-label') + '" is on ' + most + ' lines (1)'); break; }
  }
  for (const h of heads) {
    const n = h.querySelector('.w-gname');
    if (n.scrollWidth > n.clientWidth + 1) { fails.push('the header name "' + n.textContent + '" is cut (' + n.scrollWidth + ' > ' + n.clientWidth + ' px)'); break; }
  }
  for (const h of heads) {
    const ch = h.querySelector('.w-gchev').getBoundingClientRect();
    const nm = h.querySelector('.w-gname').getBoundingClientRect();
    const ct = h.querySelector('.w-gn').getBoundingClientRect();
    const gap = Math.min(nm.left - ch.right, ct.left - nm.right);
    if (gap < 15.5) { fails.push('the header "' + h.getAttribute('aria-label') + '" has ' + r0(gap) + ' px between its parts (16)'); break; }
  }
  for (const h of heads) {
    const q = h.getBoundingClientRect();
    if (q.left < l.left - 0.5 || q.right > l.right + 0.5 || q.right > c.right - 22 + 1) { fails.push('a group header leaves the list'); break; }
  }
  const rows = [...list.querySelectorAll('.w-item .w-row')];
  const heights = new Set(rows.map((e) => Math.round(e.getBoundingClientRect().height)));
  if (heights.size > 1) fails.push('rows of one view differ in height (' + [...heights].join(', ') + ' px)');
  for (const e of rows) { const q = e.getBoundingClientRect(); if (q.left < c.left + 22 - 1 || q.right > c.right - 22 + 1) { fails.push('a row leaves the card padding'); break; } }
  if (card.querySelector('.w-field') && l.top < card.querySelector('.w-field').getBoundingClientRect().bottom - 0.5) fails.push('the list runs into the search box');
  for (const e of card.querySelectorAll('*')) {
    if (!e.classList.contains('w-on') && [...e.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + name(e)); break; }
  }
  const folded = heads.filter((h) => h.getAttribute('aria-expanded') === 'false').length;
  const bad = heads.filter((h) => !h.hasAttribute('aria-expanded')).length;
  if (bad) fails.push(bad + ' group header(s) do not say whether they are open (aria-expanded)');
  return { card: true, grown, pressed, pill: pillSeen, states: heads.map((h) => h.getAttribute('aria-expanded') + ':' + h.getAttribute('aria-label')).join(' | '), heads: heads.length, folded, rows: rows.length, mode: list.classList.contains('m-large') ? 'large' : list.classList.contains('m-small') ? 'small' : 'list', fails };
}

const G_TYPE_LIST = 'Watch groups, type, list view';
const G_TYPE_LARGE = 'Watch groups, type, large view';
const G_TAG_LIST = 'Watch groups, tag, list view, first group folded';
const G_TAG_LARGE = 'Watch groups, tag, large view';
const G_PL_LIST = 'Watch groups, playlist, list view';
const G_PL_LARGE = 'Watch groups, playlist, large view';
const G_CHIP = 'Watch groups, type, list view, Live chosen at rest';
const G_CHIP_LONG = 'Watch groups, type, list view, the longest tag chosen at rest';
const isChipVar = (v) => v.name === G_CHIP || v.name === G_CHIP_LONG;
const WANT_GROUP = { [G_CHIP]: 'Type', [G_CHIP_LONG]: 'Type', [G_TYPE_LIST]: 'Type', [G_TYPE_LARGE]: 'Type', [G_TAG_LIST]: 'Tag', [G_TAG_LARGE]: 'Tag', [G_PL_LIST]: 'Playlist', [G_PL_LARGE]: 'Playlist' };
const gvar = (name, mode, group, click = GROW_STEPS) => ({ name, q: `?${BASE}&wmode=${mode}&wgroup=${group}`, checks: ['.w-card'], click });
const chipVar = () => ({ ...gvar(G_CHIP, 'list', 'type'), q: `?${BASE}&wmode=list&wgroup=type&wchip=live` });
const chipLongVar = () => ({ ...gvar(G_CHIP_LONG, 'list', 'type'), q: `?${LONG_BASE}&wlist=many&wmode=list&wgroup=type&wchip=tag:weekend%20slow%20cooking%20sho` });
const COVER_BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&wcover=1&youtube=in&wlook=sky';
const C_LARGE = 'Watch covers, large grown, own and YouTube playlists';
const C_PLAY = 'Watch covers, large grown, a playing playlist';
const C_SMALL = 'Watch covers, small grown, own and YouTube playlists';
const cvar = (name, mode, more = '') => ({ name, q: `?${COVER_BASE}&wmode=${mode}${more}`, checks: ['.w-card'], click: GROW_STEPS });
const cstate = (name, mode, expect) => ({ screen: 'unwind', name: `watch list v2: ${name}`, query: `${COVER_BASE}&wmode=${mode}`, custom: true, expect, actions: steps('hover:.w-card', 'wait:1800', 'is:.w-modes') });
const OPEN_LIB = `rest:.w-card >> ${Array(6).fill('settle:body').join(' >> ')} >> .w-openlib >> settle:body >> settle:body`;
const L_LIST = 'Watch library, list view';
const L_LARGE = 'Watch library, large view';
const L_SMALL = 'Watch library, small view';
const L_PL = 'Watch library, a playlist picked, large view';
const L_PL_LIST = 'Watch library, a playlist picked, list view';
const L_FULL = 'Watch library, 200 saved, list view, more columns than fit';
const L_LONG = 'Watch library, long tags and a long playlist name, list view';
const L_LONG_PL = 'Watch library, the long playlist picked, large view';
const L_HOVER = 'Watch library, the long playlist row hovered, list view';
const L_LONG_PL_MAX = 'Watch library, the longest playlist title picked, large view';
const LIB_Q = `${BASE}&wlist=many&wgroup=playlist`;
const PICK_OWN = '.lib-r[data-rail^="own:"]';
const WANT_LIB = { [L_FULL]: 'list', [L_LIST]: 'list', [L_LARGE]: 'large', [L_SMALL]: 'small', [L_PL]: 'large', [L_PL_LIST]: 'list', [L_LONG]: 'list', [L_HOVER]: 'list', [L_LONG_PL]: 'large', [L_LONG_PL_MAX]: 'large' };
const isLibPl = (v) => v.name === L_PL || v.name === L_PL_LIST || v.name === L_LONG_PL || v.name === L_LONG_PL_MAX;
const libVar = (name, q, click) => ({ name, q: `?${q}`, checks: ['.lib'], click, late: true });
const WANT_MODE = { [M_LIST]: 'list', [M_SMALL]: 'small', [M_LARGE]: 'large', [M_LARGE_TAGS]: 'large' };
const variant = (name, click) => ({ name, q: `?${BASE}`, checks: ['.w-card'], click });

export default {
  name: 'watch-list-v2',
  gallery: {
    states: [
      gstate('grown, list view', 'list', ['62 saved']),
      gstate('grown, small view', 'small', ['62 saved']),
      gstate('grown, large view', 'large', ['62 saved']),
      { ...gstate('grown, large view with tags', 'large', ['62 saved']), query: `${BASE}&wmode=large&wtags=long` },
      ggstate('grown, grouped by type, list view', 'list', 'type', ['Live', 'Videos', 'Playlists', 'Twitch', 'Type', 'Tag', 'Playlist']),
      ggstate('grown, grouped by type, large view', 'large', 'type', ['Live', 'Videos', 'Playlists', 'Twitch']),
      ggstate('grown, grouped by tag, one group folded', 'list', 'tag', ['#lofi', 'Untagged'], '.w-gli:nth-child(1) .w-ghead'),
      ggstate('grown, grouped by tag, large view', 'large', 'tag', ['#lofi', 'Untagged']),
      { ...ggstate('grown, grouped by playlist, list view', 'list', 'playlist', ['Friday wind down', 'Slow mornings', 'Not in a playlist']), query: `${BASE}&wlist=many&wmode=list&wgroup=playlist` },
      { ...ggstate('grown, grouped by playlist, large view', 'large', 'playlist', ['Friday wind down', 'Slow mornings', 'Not in a playlist']), query: `${BASE}&wlist=many&wmode=large&wgroup=playlist` },
      { ...ggstate('grown, grouped by type, Live chosen at rest', 'list', 'type', ['Live']), query: `${BASE}&wmode=list&wgroup=type&wchip=live` },
      { ...ggstate('grown, grouped by type, longest tag chosen at rest', 'list', 'type', ['weekend slow cooking sho']), query: `${LONG_BASE}&wlist=many&wmode=list&wgroup=type&wchip=tag:weekend%20slow%20cooking%20sho` },
      cstate('covers, large view', 'large', ['Friday wind down', '12 videos', 'Weekend cooking', 'Empty shelf']),
      cstate('covers, small view', 'small', ['Friday wind down', 'Weekend cooking', 'Empty shelf']),
      { ...state('library, list view', ['LIBRARY', 'Recently played', 'Never played', 'TYPE', 'TAGS', 'PLAYLISTS'], steps('hover:.w-card', 'wait:1800', '.w-openlib', 'wait:600', 'is:.lib')), query: `${LIB_Q}&wmode=list` },
      { ...state('library, list view, a playlist picked', ['LIBRARY', 'in all'], steps('hover:.w-card', 'wait:1800', '.w-openlib', 'wait:600', PICK_OWN, 'wait:300', 'is:.lib-ptitle')), query: `${LIB_Q}&wmode=list` },
      { ...state('library, large view, a playlist picked', ['LIBRARY', 'in all'], steps('hover:.w-card', 'wait:1800', '.w-openlib', 'wait:600', PICK_OWN, 'wait:300', 'is:.lib-ptitle')), query: `${LIB_Q}&wmode=large` },
      { ...state('library, small view', ['LIBRARY'], steps('hover:.w-card', 'wait:1800', '.w-openlib', 'wait:600', 'is:.lib')), query: `${LIB_Q}&wmode=small` },
      state('rest', ['62 saved', 'All', 'Videos', 'Playlists', 'Saved'], 'is:.w-chiprow'),
      state('typed lo', ['of 62'], steps('type:.w-paste=lo', 'is:.w-chiprow')),
      state('chip #tag', ['of 62'], steps(TAG_CHIP, 'is:.w-chip.on')),
      state('row menu with Tag as', ['Edit link', 'Open on YouTube', 'Tag as...'], steps(`ctx:${ROW}`, 'is:.w-rowmenu')),
      { ...state('tag field open', undefined, steps(`ctx:${ROW}`, TAG_ITEM, 'is:.w-tagbox')), expect: undefined, expectNote: 'the tag field is an input: its pills, placeholder and tick have no page text beyond the suggestions' },
      state('row with two tags', ['of 62'], steps('type:.w-paste=focus music', 'is:.w-tags .tag:nth-child(2)')),
      state('sort menu open', ['Newest saved', 'Last played', 'Most played', 'Name, A to Z', 'Longest first', 'Most viewed'], steps(SORT, 'is:.w-sortmenu')),
    ],
  },
  fit: {
    variants: [
      libVar(L_LIST, `${LIB_Q}&wmode=list`, OPEN_LIB),
      libVar(L_FULL, `${BASE.replace('wlist=many', 'wlist=full')}&wmode=list`, OPEN_LIB),
      libVar(L_LARGE, `${LIB_Q}&wmode=large`, OPEN_LIB),
      libVar(L_SMALL, `${LIB_Q}&wmode=small`, OPEN_LIB),
      libVar(L_PL, `${LIB_Q}&wmode=large`, `${OPEN_LIB} >> ${PICK_OWN}`),
      libVar(L_PL_LIST, `${LIB_Q}&wmode=list`, `${OPEN_LIB} >> ${PICK_OWN}`),
      libVar(L_HOVER, `${BASE}&wmode=list`, `${OPEN_LIB} >> hover:.lib .lib-grid .w-row:has(.w-play[aria-label^="Saved for the weekend"])`),
      libVar(L_LONG, `${LONG_BASE}&wlist=many&wgroup=playlist&wmode=list`, OPEN_LIB),
      libVar(L_LONG_PL_MAX, `${LONG_BASE}&wlist=many&wgroup=playlist&wlongpl=1&wmode=large`, `${OPEN_LIB} >> .lib-r[data-rail="own:sundaycook01"]`),
      libVar(L_LONG_PL, `${LONG_BASE}&wlist=many&wgroup=playlist&wmode=large`, `${OPEN_LIB} >> .lib-r[data-rail="own:sundaycook01"]`),
      { name: CLOSING, q: `?${BASE}`, late: true, checks: ['.w-card'], click: `rest:.w-card >> ${Array(8).fill('settle:body').join(' >> ')} >> leave:.w-card` },
      { name: GROWN, q: `?${BASE}`, checks: ['.w-card'], click: 'rest:.w-card >> settle:body >> settle:body >> settle:body >> settle:body' },
      // With "Pin to the left" the menu (four rows and a line) fits beside no row of the resting card: the card grows for
      // every row's menu. Headless draws few frames, so the grow the menu starts may still be on its way when the boxes
      // are read: it is settled (ended at once) a step after the right-click, as the grown states are.
      variant(RM_1_REST, `ctx:${nthRow(1)} >> settle:body`),
      variant(RM_4_REST, `ctx:${nthRow(4)} >> settle:body`),
      variant(RM_2_REST, `ctx:${nthRow(2)} >> settle:body`),
      variant(RM_3_REST, `ctx:${nthRow(3)} >> settle:body`),
      variant(RM_4_PIN, `ctx:${nthRow(4)} >> .w-rowmenu .u-lib-pinrow >> settle:body`),
      // Read late (5.5 s): the right-click is the sixth step (3.5 s), after the usual 3 s reading.
      { ...variant(RM_1_GROWN, `${GROW_STEPS} >> ctx:${nthRow(1)}`), q: `?${BASE}&late=1` },
      { ...variant(RM_4_GROWN, `${GROW_STEPS} >> ctx:${nthRow(4)}`), q: `?${BASE}&late=1` },
      { name: TAGS_MANY, q: `?${BASE}`, checks: ['.w-card'], click: `ctx:${ROW} >> ${TAG_ITEM} >> type:.w-tagin=t2,t3,t4,t5,t6,t7,t8,t9t9t9` },
      { name: M_LIST, q: `?${BASE}&wmode=list`, checks: ['.w-card'], click: GROW_STEPS },
      { name: M_SMALL, q: `?${BASE}&wmode=small`, checks: ['.w-card'], click: GROW_STEPS },
      { name: M_LARGE, q: `?${BASE}&wmode=large`, checks: ['.w-card'], click: GROW_STEPS },
      { name: M_LARGE_TAGS, q: `?${LONG_BASE}&wlist=many&wmode=large`, checks: ['.w-card'], click: GROW_STEPS },
      gvar(G_TYPE_LIST, 'list', 'type'),
      gvar(G_TYPE_LARGE, 'large', 'type'),
      { ...gvar(G_TAG_LIST, 'list', 'tag', 'rest:.w-card >> settle:body >> settle:body >> settle:body >> settle:body >> .w-gli:nth-child(1) .w-ghead'), late: true },
      gvar(G_TAG_LARGE, 'large', 'tag'),
      gvar(G_PL_LIST, 'list', 'playlist'),
      gvar(G_PL_LARGE, 'large', 'playlist'),
      chipVar(),
      chipLongVar(),
      cvar(C_LARGE, 'large'),
      cvar(C_PLAY, 'large', '&wplay=1'),
      cvar(C_SMALL, 'small'),
      variant(REST), variant(CHIP, VIDEOS), variant(TYPED, 'type:.w-paste=lo'), variant(MENU, `${SORT} >> settle:body >> settle:body`), variant(TAGS_MENU, `ctx:${ROW} >> settle:body`), variant(TAGS_FIELD, `ctx:${ROW} >> ${TAG_ITEM}`), variant(TAGS_ROWS, 'type:.w-paste=focus music'),
      { name: TAGS_LONG_LIST, q: `?${LONG_BASE}&wlist=many`, checks: ['.w-card'] },
      { name: TAGS_LONG_ON, q: `?${LONG_BASE}&wlist=many&wplay=3`, checks: ['.w-card'] },
      { name: TAGS_LONG_OWN, q: `?${LONG_BASE}&wown=lists`, checks: ['.w-card'] },
    ],
    measurements: { watchBoxRest: measureWatchBox, watchHead: measureWatchHead, watchListV2: measureWatchListV2, watchTags: measureWatchTags, watchGrown: measureWatchGrown, watchRowMenu: measureWatchRowMenu, watchModes: measureWatchModes, watchGroups: measureWatchGroups, watchCovers: measureWatchCovers, watchLibrary: measureWatchLibrary },
    rules: {
      watchBoxRest: watchBoxRule('watchBoxRest', 'rest', (v) => v.name === REST),
      watchHead: (variant, results, emit) => {
        const m = results.watchHead;
        if ((variant.name !== REST && variant.name !== GROWN) || !m) return false;
        if (!m.head) { emit('  FAIL watch head: no card head was drawn'); return true; }
        if (m.xs !== HEAD_XS) { emit('  FAIL watch head: the head and chip row controls differ from the rest positions: ' + m.xs + ' (want ' + HEAD_XS + ')'); return true; }
        emit('  ok   watch head: title, count, plus, view switch cells, open library and the chip row sit at the same x at rest and grown (' + m.xs + ')');
        return false;
      },
      watchListV2: (variant, results, emit) => {
        const m = results.watchListV2;
        if (!variant.name.startsWith('Watch list v2, ') || !m) return false;
        const fails = m.fails.slice();
        if (!m.row) fails.push('no chip row was drawn');
        else {
          if (variant.name === MENU && !m.menu) fails.push('the sort menu did not open');
          if ((variant.name === CHIP || variant.name === TYPED) && !m.narrowed) fails.push('the count line does not say "n of total" while narrowed');
        }
        for (const f of fails) emit(`  FAIL watch list v2: ${f}`);
        if (fails.length) return true;
        emit('  ok   watch list v2: chip row 99.5 px under the card top and 32 px tall, 108 px sort chip, the chips that fit whole and a +N chip for the rest, list from 139.5 with whole 40 px rows below the field, controls 32 px or more, labels 10 px inside their buttons, text 16 px or more, the sort menu inside the card');
        return false;
      },
      watchRowMenu: (variant, results, emit) => {
        const m = results.watchRowMenu;
        if (!RM_ALL.includes(variant.name) || !m) return false;
        const fails = m.fails.slice();
        if (!m.menu) fails.push('the row menu did not open');
        if (variant.name === RM_4_PIN && m.menu && !m.chooser) fails.push('the places to pin it did not open');
        for (const f of fails) emit(`  FAIL watch row menu: ${f}`);
        if (fails.length) return true;
        emit(`  ok   watch row menu: ${m.top} to ${m.bottom} beside its row ${m.row.join(' to ')}, inside the card, clear of the head, 8 px or more off the search box, never over its own row`);
        return false;
      },
      watchGrown: (variant, results, emit) => {
        const m = results.watchGrown;
        if ((variant.name !== GROWN && variant.name !== CLOSING) || !m) return false;
        const fails = m.fails.slice();
        if (!m.card) fails.push('no card was drawn');
        else if (variant.name === CLOSING) {
          if (!m.closing || m.grown) fails.push('the card is not in its closing state (closing, no longer grown)');
        } else if (!m.grown) fails.push('the card did not grow to 630 px');
        else if (!m.under) fails.push('no timeline label lies under the card\'s foot, so the check proves nothing');
        for (const f of fails) emit(`  FAIL watch grown: ${f}`);
        if (fails.length) return true;
        emit('  ok   watch grown: the card at 630 px (and again while it closes), nothing outside it over the search box or Save at their corners and centre or over the list foot, the box and Save filled solid rgb(10, 7, 28) that no opacity fades, the timeline labels under the foot hidden by its solid fill, no empty band under the list');
        return false;
      },
      watchModes: (variant, results, emit) => {
        const m = results.watchModes;
        if (!variant.name.startsWith('Watch modes, ') || !m) return false;
        const fails = m.fails.slice();
        if (!m.card) fails.push('no card was drawn');
        else {
          if (!m.grown) fails.push('the card did not grow to 630 px');
          if (m.mode !== WANT_MODE[variant.name]) fails.push('the card draws the ' + m.mode + ' view, not the ' + WANT_MODE[variant.name] + ' view that was asked for');
          if ((variant.name === M_LARGE || variant.name === M_LARGE_TAGS) && !m.pills) fails.push('no tag pill shows in the large view, so the pill check proves nothing');
          if (m.rows < 4) fails.push('only ' + m.rows + ' rows were drawn');
          if (variant.name !== M_LIST && (!m.imgs || !m.tiles)) fails.push('the view shows ' + m.imgs + ' pictures and ' + m.tiles + ' glyph tiles (at least one of each, so the check proves something)');
        }
        for (const f of fails) emit(`  FAIL watch modes: ${f}`);
        if (fails.length) return true;
        const { ROWS, PICS } = m.sizes;
        emit(`  ok   watch modes: the 122 x 32 switch with three 40 px cells and the view shown pressed in teal, rows of one height (${ROWS.list} list, ${ROWS.small} small, ${ROWS.large} large), the header labels on one line, titles whole and the lines under them inside their boxes, tag pills whole and over the picture corner clear of the title, pictures ${PICS.small.join(' x ')} or ${PICS.large.join(' x ')} whole inside the list sides and the card padding, a glyph tile where there is no picture, two ${PICS.large[0]} px tiles across, labels inside the card padding, text 16 px or more`);
        return false;
      },
      watchGroups: (variant, results, emit) => {
        const m = results.watchGroups;
        if (!variant.name.startsWith('Watch groups, ') || !m) return false;
        const fails = m.fails.slice();
        if (!m.card) fails.push('no card was drawn');
        else {
          if (!m.grown) fails.push('the card did not grow to 630 px');
          if (m.pressed !== WANT_GROUP[variant.name]) fails.push('the sort chip says grouped by "' + m.pressed + '", not "' + WANT_GROUP[variant.name] + '" that was asked for');
          if (m.heads < (isChipVar(variant) ? 1 : 2)) fails.push('only ' + m.heads + ' group header(s) were drawn, so the header checks prove nothing');
          if (variant.name === G_PL_LIST || variant.name === G_PL_LARGE) for (const want of ['Friday wind down', 'Slow mornings', 'Sunday slow cooking and baking sessions', 'Not in a playlist']) if (!m.states.includes(want + ', ')) fails.push('no "' + want + '" group header in the Playlist grouping');
          if (isChipVar(variant) && !m.pill) fails.push('no chip other than All is pressed, so the chip check proves nothing');
          if (!isChipVar(variant) && m.pill) fails.push('a chip other than All is pressed though none was chosen');
          if (m.mode !== (variant.name.includes('large') ? 'large' : 'list')) fails.push('the card draws the ' + m.mode + ' view');
          if (variant.name === G_TAG_LIST && m.folded !== 1) fails.push(m.folded + ' group(s) folded after pressing the first header (1): ' + m.states);
          if (variant.name !== G_TAG_LIST && m.folded) fails.push(m.folded + ' group(s) folded that nobody folded');
          if (m.rows < (isChipVar(variant) ? 1 : 4)) fails.push('only ' + m.rows + ' rows were drawn');
        }
        for (const f of fails) emit(`  FAIL watch groups: ${f}`);
        if (fails.length) return true;
        emit('  ok   watch groups: the chip row 99.5 px under the card top and 32 px tall as at rest, the sort chip naming the grouping and inside the card padding, the view switch inside the padding and clear of the plus button, every header one 32 px line with its name whole and 16 px between its parts, headers and rows inside the list, rows of one view one height, a chip chosen at rest still pressed in the same chip row, no group row or pill row, text 16 px or more');
        return false;
      },
      watchCovers: (variant, results, emit) => {
        const m = results.watchCovers;
        if (!variant.name.startsWith('Watch covers, ') || !m) return false;
        const fails = m.fails.slice();
        const large = variant.name !== C_SMALL;
        if (!m.card) fails.push('no card was drawn');
        else {
          if (variant.name === C_PLAY && !m.ring) fails.push('no playing cover was found, so the ring check proves nothing');
          if (m.mode !== (large ? 'large' : 'small')) fails.push('the card draws the ' + m.mode + ' view');
          if (m.mosaics < 5) fails.push('only ' + m.mosaics + ' mosaics were drawn (5: own lists of 12, 5 and 4, two YouTube playlists), so the mosaic checks prove too little');
          if (m.singles < 2) fails.push('only ' + m.singles + ' single covers were drawn (the lists of 3 and 1 videos)');
          if (m.tiles < 1) fails.push('no glyph tile was drawn (the empty list)');
          if (large && m.badges < 7) fails.push('only ' + m.badges + ' badges were drawn (7), so the badge checks prove too little');
        }
        for (const f of fails) emit(`  FAIL watch covers: ${f}`);
        if (fails.length) return true;
        emit('  ok   watch covers: every mosaic four equal cells with a 2 px gap, inside its picture and cropped to fit, one picture or the glyph tile under four videos, the "N videos" badge whole on one line at 16 px or more inside the picture (large view only), every cover box of one size, the playing ring on a cover not clipped by anything around the picture');
        return false;
      },
      watchLibrary: (variant, results, emit) => {
        const m = results.watchLibrary;
        if (!variant.name.startsWith('Watch library, ') || !m) return false;
        const fails = m.fails.slice();
        if (!m.lib) fails.push('no library panel was drawn');
        else {
          if (m.mode !== WANT_LIB[variant.name]) fails.push('the library draws the ' + m.mode + ' view, not the ' + WANT_LIB[variant.name] + ' view that was asked for');
          if (m.titled !== isLibPl(variant)) fails.push(isLibPl(variant) ? 'no playlist title shows though a playlist was picked' : 'a playlist title shows though none was picked');
          if (m.rows < (variant.name === L_LONG_PL || variant.name === L_LONG_PL_MAX ? 2 : 4)) fails.push('only ' + m.rows + ' rows were drawn');
          if (m.mode !== 'list' && !m.imgs) fails.push('no picture was drawn, so the picture check proves nothing');
          if (variant.name === L_FULL && Math.abs(m.wheel - 320) > 1.5 && !m.fails.some((f) => f.startsWith('one wheel step'))) fails.push('no wheel step was measured, so the wheel check proves nothing');
          if (variant.name === L_FULL && !m.foot) fails.push('no foot line shows with more rows than the columns hold, so the foot check proves nothing');
          if (variant.name === L_HOVER && !m.hovered) fails.push('no row is under the pointer, so the hovered title check proves nothing');
          if (variant.name === L_LONG && !m.pills) fails.push('no tag pill shows on the long-tag rows, so the pill check proves nothing');
        }
        for (const f of fails) emit(`  FAIL watch library: ${f}`);
        if (fails.length) return true;
        emit(`  ok   watch library: the panel 1220 x 630 at 1319, 20 inside the stage, the filter 500 x 44, the sort 140 x 44, the view switch 122 x 32 and the close button 44 x 44 where the mockup puts them, the 220 px rail with 40 px rows and whole names, the ${m.mode} view in ${m.mode === 'large' ? 'four 222 px tiles of one height' : 'three 296 px columns 24 px apart'}, pictures inside their boxes, titles and lines whole${m.titled ? `, the playlist title and its line "${m.line}"` : ''}, the foot line inside the panel, text 16 px or more`);
        return false;
      },
      watchTags: (variant, results, emit) => {
        const m = results.watchTags;
        if (!variant.name.startsWith('Watch tags, ') || !m) return false;
        const fails = m.fails.slice();
        if (!m.card) fails.push('no card was drawn');
        else {
          if (variant.name === TAGS_MENU && !m.menu) fails.push('the row menu did not open');
          if (variant.name === TAGS_FIELD && !m.box) fails.push('the tag field did not open');
          if (variant.name === TAGS_MANY && !m.cutPills) fails.push('no tag pill is cut in the seven-tag field, so the cut check proves nothing');
          if (variant.name === TAGS_MANY && !m.more) fails.push('the seven-tag field has cut pills but shows no +N mark');
          if ((variant.name === TAGS_ROWS || isLong(variant)) && m.pills < 1) fails.push('no row showed tag pills');
        }
        for (const f of fails) emit(`  FAIL watch tags: ${f}`);
        if (fails.length) return true;
        emit('  ok   watch tags: the row menu with three items of 32 px or more, the tag field row 40 px inside the card padding, tag pills inside the row with the actions after them, every label as on a row with no tags, no pill cut, the actions ending in one place, no row over two pills, text 16 px or more');
        return false;
      },
    },
    breaks: {
      'watchbox-tall': { css: '.w-card > .w-field .w-paste, .w-card > .w-field .w-add { height: 44px !important; }', expect: /^ *FAIL watch box \(rest\): the search box is [\d.]+ px tall/m, appliesTo: (v) => v.name === REST },
      'watchbox-head-gap': { css: '.w-card > .w-field { margin-top: 4px !important; }', expect: /^ *FAIL watch box \(rest\): the gap from the head's buttons to the search box is [\d.]+ px/m, appliesTo: (v) => v.name === REST },
      'watchbox-row-gap': { css: '.w-card > .w-chiprow { margin-top: 2px !important; }', expect: /^ *FAIL watch box \(rest\): the gap from the search box to the w-chiprow is [\d.]+ px/m, appliesTo: (v) => v.name === REST },
      'watchbox-overlap': { css: '.w-card > .w-chiprow { margin-top: -12px !important; }', expect: /^ *FAIL watch box \(rest\): the w-chiprow overlaps the search box by [\d.]+ px/m, appliesTo: (v) => v.name === REST },
      'watchbox-foot': { css: '.w-card:not(.empty, .grown, .own-tall) { padding-bottom: 4px !important; }', expect: /^ *FAIL watch box \(rest\): the bottom padding is [\d.]+ px from the card edge/m, appliesTo: (v) => v.name === REST },
      'watchbox-rows': { css: '.w-card .w-chiprow + .w-list { flex-basis: 150px !important; }', expect: /^ *FAIL watch box \(rest\): the list shows [\d.]+ px, not four whole rows/m, appliesTo: (v) => v.name === REST },
      'watchhead-new-moves': { css: '.w-card.grown .w-new { margin-right: 40px !important; }', expect: /^ *FAIL watch head: the head and chip row controls differ/m, appliesTo: (v) => v.name === GROWN },
      'watchlistv2-row-height': { css: '.w-chiprow { height: 20px !important; }', expect: /^ *FAIL watch list v2: the chip row is [\d.]+ px tall/m, appliesTo: (v) => v.name === REST },
      'watchlistv2-list-top': { css: '.w-chiprow { margin-top: 30px !important; }', expect: /^ *FAIL watch list v2: the chip row is [\d.]+ px under the card top/m, appliesTo: (v) => v.name === REST },
      'watchlistv2-sort-width': { css: '.w-sortwrap { width: 80px !important; }', expect: /^ *FAIL watch list v2: the sort chip is [\d.]+ px wide/m, appliesTo: (v) => v.name === REST },
      'watchlistv2-chip-height': { css: '.w-chip { height: 24px !important; }', expect: /^ *FAIL watch list v2: control .* is [\d.]+ px tall/m, appliesTo: (v) => v.name === REST },
      'watchlistv2-small-text': { css: '.w-chip-n { font-size: 13px !important; }', expect: /^ *FAIL watch list v2: text under 16 px/m, appliesTo: (v) => v.name === REST },
      'watchlistv2-tight-label': { css: '.w-chip { padding: 0 3px !important; }', expect: /^ *FAIL watch list v2: the label of .* px from the button edge/m, appliesTo: (v) => v.name === REST },
      'watchlistv2-no-more': { css: '.w-more { display: none !important; }', expect: /^ *FAIL watch list v2: (no \+N chip|the \+N chip is not drawn)/m, appliesTo: (v) => v.name === REST },
      'watchlistv2-chip-cut': { css: '.w-chips > .w-chip:nth-child(2) { margin-right: 300px !important; }', expect: /^ *FAIL watch list v2: the chip ".*" is cut by the strip edge/m, appliesTo: (v) => v.name === REST },
      'watchlistv2-menu-out': { css: '.w-sortmenu { right: -300px !important; }', expect: /^ *FAIL watch list v2: the sort menu leaves the card/m, appliesTo: (v) => v.name === MENU },
      'watchlistv2-row-tall': { css: '.w-card .w-row { height: 52px !important; }', expect: /^ *FAIL watch list v2: a row is [\d.]+ px tall/m, appliesTo: (v) => v.name === CHIP },
      'watchtags-pills-push-actions': { css: '.w-tags { display: flex !important; right: -60px !important; }', expect: /^ *FAIL watch tags: the tag pills run past the label button/m, appliesTo: (v) => v.name === TAGS_ROWS },
      'watchtags-long-label-squeezed': { css: '.w-tags { position: static !important; display: flex !important; transform: none !important; }', expect: /^ *FAIL watch tags: the label ".*" is \d+ line/m, appliesTo: isLong },
      'watchtags-long-actions-pushed': { css: '.w-tags { display: flex !important; position: static !important; transform: none !important; flex: none !important; } .w-tags .tag, .w-tags .cnt { display: inline-block !important; max-width: none !important; } .w-row .w-label { flex: none !important; width: 100px !important; }', expect: /^ *FAIL watch tags: the tag pills run past the label button/m, appliesTo: (v) => v.name === TAGS_LONG_ON },
      'watchtags-pill-cut-short': { css: '.w-tags .tag { max-width: 40px !important; } .w-tags .cnt { display: none !important; }', expect: /^ *FAIL watch tags: the tag ".*" is cut to [\d.]+ px/m, appliesTo: isLong },
      'watchtags-small-text': { css: '.tag { font-size: 12px !important; }', expect: /^ *FAIL watch tags: text under 16 px/m, appliesTo: (v) => v.name === TAGS_ROWS },
      'watchgrown-ribbon-over-field': { css: '.w-card.grown { z-index: 0 !important; } .u-work { z-index: 40 !important; pointer-events: auto !important; }', expect: /^ *FAIL watch grown: something outside the card paints over/m, appliesTo: (v) => v.name === GROWN },
      'watchgrown-label-through-foot': { css: '.w-card.grown, .w-card.closing { background: rgba(10, 7, 28, 0.72) !important; }', expect: /^ *FAIL watch grown: ".*" shows through the card/m, appliesTo: (v) => v.name === GROWN || v.name === CLOSING },
      'watchgrown-foot-short': { css: '.w-card.grown { --w-solid-foot: 10px !important; }', expect: /^ *FAIL watch grown: ".*" shows through the card at [\d.]+ px under its top \(its fill is solid only from/m, appliesTo: (v) => v.name === GROWN },
      'watchgrown-field-fill': { css: '.w-card.grown .w-paste { background: rgba(255, 255, 255, 0.06) !important; }', expect: /^ *FAIL watch grown: the search box has the fill/m, appliesTo: (v) => v.name === GROWN || v.name === CLOSING },
      'watchgrown-save-faded': { css: '.w-card.grown .w-add:disabled, .w-card.closing .w-add:disabled { opacity: 0.45 !important; }', expect: /^ *FAIL watch grown: Save is faded to \d+%/m, appliesTo: (v) => v.name === GROWN || v.name === CLOSING },
      'rowmenu-over-box': { css: '.w-rowmenu { margin-top: -120px !important; }', expect: /^ *FAIL watch row menu: the row menu covers the search box/m, appliesTo: (v) => v.name === RM_4_REST },
      'rowmenu-near-box': { css: '.w-rowmenu { margin-top: -102px !important; }', expect: /^ *FAIL watch row menu: the row menu is [\d.]+ px under the search box \(8\)/m, appliesTo: (v) => v.name === RM_4_REST },
      'rowmenu-over-row': { css: '.w-rowmenu { margin-top: -40px !important; }', expect: /^ *FAIL watch row menu: the row menu covers its own row/m, appliesTo: (v) => v.name === RM_1_REST || v.name === RM_1_GROWN },
      'rowmenu-mid-no-grow': { css: '.w-card.grown { height: 312px !important; }', expect: /^ *FAIL watch row menu: the row menu at [\d.]+ to [\d.]+ leaves the card/m, appliesTo: (v) => v.name === RM_2_REST || v.name === RM_3_REST },
      'rowmenu-mid-over-box': { css: '.w-rowmenu { margin-top: -320px !important; }', expect: /^ *FAIL watch row menu: the row menu covers the (search box|card head)/m, appliesTo: (v) => v.name === RM_2_REST || v.name === RM_3_REST },
      'rowmenu-out': { css: '.w-rowmenu { margin-top: 150px !important; }', expect: /^ *FAIL watch row menu: the row menu at [\d.]+ to [\d.]+ leaves the card/m, appliesTo: (v) => v.name === RM_1_REST },
      'watchgrown-band': { css: '.w-card.grown .w-chiprow + .w-list { flex: 0 0 250px !important; max-height: 250px !important; }', expect: /^ *FAIL watch grown: the list ends [\d.]+ px above the card foot/m, appliesTo: (v) => v.name === GROWN },
      'watchmodes-switch-narrow': { css: '.w-modecell { width: 30px !important; }', expect: /^ *FAIL watch modes: a switch cell is [\d.]+ px wide/m, appliesTo: (v) => v.name === M_SMALL },
      'watchmodes-switch-not-teal': { css: '.w-modecell.on { background: #888 !important; }', expect: /^ *FAIL watch modes: the pressed switch cell is .* not teal/m, appliesTo: (v) => v.name === M_LIST },
      'watchmodes-row-height': { css: '.w-list.m-small .w-row, .w-list.m-small .w-play { height: 76px !important; }', expect: /^ *FAIL watch modes: a row is [\d.]+ px tall \(64 in the small view\)/m, appliesTo: (v) => v.name === M_SMALL },
      'watchmodes-rows-uneven': { css: '.w-list.m-large > li:nth-child(5) .w-row { height: 150px !important; }', expect: /^ *FAIL watch modes: (rows of one view differ in height|a row is [\d.]+ px tall)/m, appliesTo: (v) => v.name === M_LARGE },
      'watchmodes-small-picture': { css: '.w-list.m-small .w-thumb { width: 80px !important; }', expect: /^ *FAIL watch modes: a picture is [\d.]+ x [\d.]+ px/m, appliesTo: (v) => v.name === M_SMALL },
      'watchmodes-picture-cut': { css: '.w-list.m-large .w-thumb { width: 600px !important; max-width: none !important; }', expect: /^ *FAIL watch modes: a picture is cut at the side of the list/m, appliesTo: (v) => v.name === M_LARGE },
      'watchmodes-label-out': { css: '.w-list.m-small .w-label { width: 700px !important; }', expect: /^ *FAIL watch modes: a label \(.*\) (leaves the card padding|runs past its row)/m, appliesTo: (v) => v.name === M_SMALL },
      'watchmodes-small-text': { css: '.w-sub { font-size: 13px !important; }', expect: /^ *FAIL watch modes: text under 16 px/m, appliesTo: (v) => v.name === M_LARGE },
      'watchmodes-one-column': { css: '.w-list.m-large { grid-template-columns: minmax(0, 1fr) !important; }', expect: /^ *FAIL watch modes: the large view has \d+ columns/m, appliesTo: (v) => v.name === M_LARGE },
      'watchmodes-wrong-mode': { query: '&wmode=large', expect: /^ *FAIL watch modes: the card draws the large view, not the small view/m, appliesTo: (v) => v.name === M_SMALL },
      'watchmodes-header-wrap': { css: '.w-card .u-card-head .u-k { white-space: normal !important; max-width: 50px !important; }', expect: /^ *FAIL watch modes: the header label ".*" is on \d+ lines/m, appliesTo: (v) => v.name === M_LIST },
      'watchmodes-title-cut': { css: '.w-list.m-small .w-text { flex: none !important; width: 40px !important; }', expect: /^ *FAIL watch modes: the title ".*" is cut/m, appliesTo: (v) => v.name === M_SMALL },
      'watchmodes-sub-overflow': { css: '.w-list.m-large .w-sub { max-width: 30px !important; text-overflow: clip !important; }', expect: /^ *FAIL watch modes: the line ".*" runs past its box/m, appliesTo: (v) => v.name === M_LARGE },
      'watchmodes-pill-clamped': { css: '.w-list.m-large .w-tags .tag { max-width: 40px !important; }', expect: /^ *FAIL watch modes: the tag ".*" is cut to [\d.]+ px/m, appliesTo: (v) => v.name === M_LARGE_TAGS },
      'watchmodes-pill-on-title': { css: '.w-list.m-large .w-tags { top: 142px !important; }', expect: /^ *FAIL watch modes: a tag pill (leaves the picture|overlaps the title)/m, appliesTo: (v) => v.name === M_LARGE_TAGS },
      'watchgroups-row-low': { css: '.w-chiprow { margin-top: 30px !important; }', expect: /^ *FAIL watch groups: the chip row is [\d.]+ px under the card top/m, appliesTo: (v) => v.name === G_TYPE_LIST },
      'watchgroups-sort-out': { css: '.w-chiprow .w-sortwrap { margin-right: -60px !important; }', expect: /^ *FAIL watch groups: the sort chip leaves the card padding/m, appliesTo: (v) => v.name === G_TAG_LARGE },
      'watchgroups-switch-on-plus': { css: '.w-card .u-card-head .w-modes { margin-left: -60px !important; }', expect: /^ *FAIL watch groups: the view switch is [\d.-]+ px from the plus button/m, appliesTo: (v) => v.name === G_PL_LIST },
      'watchgroups-header-wraps': { css: '.w-ghead { white-space: normal !important; } .w-gname { flex: none !important; width: 40px !important; max-width: 40px !important; }', expect: /^ *FAIL watch groups: the header ".*" is on \d+ lines/m, appliesTo: (v) => v.name === G_PL_LIST },
      'watchgroups-name-cut': { css: '.w-gname { max-width: 30px !important; overflow: hidden !important; text-overflow: ellipsis !important; }', expect: /^ *FAIL watch groups: the header name ".*" is cut/m, appliesTo: (v) => v.name === G_TYPE_LARGE },
      'watchgroups-header-tall': { css: '.w-ghead { height: 52px !important; }', expect: /^ *FAIL watch groups: a group header is [\d.]+ px tall/m, appliesTo: (v) => v.name === G_TAG_LIST },
      'watchgroups-header-tight': { css: '.w-ghead { gap: 2px !important; }', expect: /^ *FAIL watch groups: the header ".*" has [\d.-]+ px between its parts/m, appliesTo: (v) => v.name === G_PL_LARGE },
      'watchgroups-count-small': { css: '.w-gn { font-size: 13px !important; }', expect: /^ *FAIL watch groups: text under 16 px/m, appliesTo: (v) => v.name === G_TYPE_LIST },
      'watchgroups-row-uneven': { css: '.w-list .w-item .w-row { height: 90px !important; } .w-list .w-item:nth-of-type(odd) .w-row { height: 40px !important; }', expect: /^ *FAIL watch groups: rows of one view differ in height/m, appliesTo: (v) => v.name === G_PL_LIST },
      'watchgroups-header-out': { css: '.w-gli { margin-right: -80px !important; }', expect: /^ *FAIL watch groups: a group header leaves the list/m, appliesTo: (v) => v.name === G_TYPE_LIST },
      'watchgroups-wrong-group': { query: '&wgroup=tag', expect: /^ *FAIL watch groups: the sort chip says grouped by "Tag", not "Type" that was asked for/m, appliesTo: (v) => v.name === G_TYPE_LIST },
      'watchcovers-gap-wide': { css: '.w-mosaic { gap: 8px !important; }', expect: /^ *FAIL watch covers: the mosaic gap is/m, appliesTo: (v) => v.name === C_LARGE },
      'watchcovers-gap-wide-small': { css: '.w-mosaic { gap: 6px !important; }', expect: /^ *FAIL watch covers: the mosaic gap is/m, appliesTo: (v) => v.name === C_SMALL },
      'watchcovers-cells-uneven': { css: '.w-mosaic { grid-template-columns: 1fr 2fr !important; }', expect: /^ *FAIL watch covers: mosaic cells differ in size/m, appliesTo: (v) => v.name === C_LARGE },
      'watchcovers-cell-out': { css: '.w-mosaic .w-cell:nth-child(4) { transform: translateX(40px) !important; }', expect: /^ *FAIL watch covers: a mosaic cell leaves its picture/m, appliesTo: (v) => v.name === C_LARGE },
      'watchcovers-stretched': { css: '.w-mosaic .w-cell, img.w-thumbpic { object-fit: fill !important; }', expect: /^ *FAIL watch covers: (a mosaic cell|a cover picture) is not cropped to fit/m, appliesTo: (v) => v.name === C_LARGE },
      'watchcovers-badge-out': { css: '.w-cbadge { right: -40px !important; }', expect: /^ *FAIL watch covers: a badge \(".*"\) leaves the picture/m, appliesTo: (v) => v.name === C_LARGE },
      'watchcovers-badge-wraps': { css: '.w-cbadge { white-space: normal !important; width: 50px !important; }', expect: /^ *FAIL watch covers: the badge ".*" is on \d+ lines/m, appliesTo: (v) => v.name === C_LARGE },
      'watchcovers-badge-cut': { css: '.w-cbadge { max-width: 40px !important; overflow: hidden !important; white-space: nowrap !important; text-overflow: clip !important; }', expect: /^ *FAIL watch covers: the badge ".*" is cut/m, appliesTo: (v) => v.name === C_LARGE },
      'watchcovers-badge-small-text': { css: '.w-cbadge { font-size: 13px !important; }', expect: /^ *FAIL watch covers: text under 16 px in the badge/m, appliesTo: (v) => v.name === C_LARGE },
      'watchcovers-ring-clipped': { css: '.w-thumb { overflow: hidden !important; }', expect: /^ *FAIL watch covers: the playing ring is clipped by/m, appliesTo: (v) => v.name === C_PLAY },
      'watchcovers-badge-flat': { css: '.w-cbadge { line-height: 10px !important; padding: 0 6px !important; }', expect: /^ *FAIL watch covers: the badge ".*" is [\d.]+ px tall/m, appliesTo: (v) => v.name === C_LARGE },
      'watchcovers-tiles-uneven': { css: '.w-list.m-large > li:nth-child(3) .w-thumb { aspect-ratio: auto !important; height: 90px !important; }', expect: /^ *FAIL watch covers: cover tiles differ in size/m, appliesTo: (v) => v.name === C_LARGE },
      'watchcovers-tiles-uneven-small': { css: '.w-list.m-small > li:nth-child(2) .w-thumb { height: 40px !important; }', expect: /^ *FAIL watch covers: cover tiles differ in size/m, appliesTo: (v) => v.name === C_SMALL },
      'watchlib-box-moved': { css: '.lib { left: 1200px !important; }', expect: /^ *FAIL watch library: the library is [\d.]+ x [\d.]+ at/m, appliesTo: (v) => v.name === L_LIST },
      'watchlib-filter-narrow': { css: '.lib-field { width: 420px !important; }', expect: /^ *FAIL watch library: the filter field is/m, appliesTo: (v) => v.name === L_LIST },
      'watchlib-sort-small': { css: '.lib-sort .w-sortchip { height: 32px !important; }', expect: /^ *FAIL watch library: the sort button is/m, appliesTo: (v) => v.name === L_LARGE },
      'watchlib-close-small': { css: '.lib-close { width: 30px !important; height: 30px !important; }', expect: /^ *FAIL watch library: the close button is/m, appliesTo: (v) => v.name === L_LIST },
      'watchlib-switch-moved': { css: '.lib-mode { left: 980px !important; }', expect: /^ *FAIL watch library: the view switch is/m, appliesTo: (v) => v.name === L_LIST },
      'watchlib-rail-narrow': { css: '.lib-rail { width: 180px !important; }', expect: /^ *FAIL watch library: the rail is/m, appliesTo: (v) => v.name === L_LIST },
      'watchlib-rail-row-tall': { css: '.lib-r { height: 52px !important; }', expect: /^ *FAIL watch library: a rail row is [\d.]+ px tall/m, appliesTo: (v) => v.name === L_LARGE },
      'watchlib-rail-name-cut': { css: '.lib-rname { flex: none !important; width: 30px !important; }', expect: /^ *FAIL watch library: the rail name ".*" is cut/m, appliesTo: (v) => v.name === L_LONG },
      'watchlib-column-narrow': { css: '.lib .lib-grid.m-list { grid-auto-columns: 260px !important; }', expect: /^ *FAIL watch library: (a column is [\d.]+ px wide|the columns are)/m, appliesTo: (v) => v.name === L_LIST },
      'watchlib-row-tall': { css: '.lib .lib-grid.m-small .w-row, .lib .lib-grid.m-small .w-play { height: 76px !important; }', expect: /^ *FAIL watch library: a row is [\d.]+ px tall \(64 in the small view\)/m, appliesTo: (v) => v.name === L_SMALL },
      'watchlib-three-tiles': { css: '.lib .lib-grid.m-large { grid-template-columns: repeat(3, 222px) !important; }', expect: /^ *FAIL watch library: the large view has \d+ columns/m, appliesTo: (v) => v.name === L_LARGE },
      'watchlib-tiles-uneven': { css: '.lib .lib-grid.m-large > li:nth-child(5) .w-row { height: 150px !important; }', expect: /^ *FAIL watch library: (tiles differ in height|a row is [\d.]+ px tall)/m, appliesTo: (v) => v.name === L_LARGE },
      'watchlib-picture-out': { css: '.lib .lib-grid.m-large .w-thumbpic { width: 300px !important; max-width: none !important; }', expect: /^ *FAIL watch library: a picture leaves its box/m, appliesTo: (v) => v.name === L_LARGE },
      'watchlib-small-text': { css: '.lib-rn { font-size: 12px !important; }', expect: /^ *FAIL watch library: text under 16 px/m, appliesTo: (v) => v.name === L_LIST },
      'watchlib-body-tall': { css: '.lib .lib-grid { height: 700px !important; }', expect: /^ *FAIL watch library: the body runs past the panel/m, appliesTo: (v) => v.name === L_LARGE },
      'watchlib-title-hidden': { css: '.lib-psub { display: none !important; }', expect: /^ *FAIL watch library: the playlist line reads ""/m, appliesTo: (v) => v.name === L_PL },
      'watchlib-title-wraps': { css: '.lib-ptitle { width: 60px !important; flex: none !important; }', expect: /^ *FAIL watch library: the playlist title (is on more than two lines|runs into its line)/m, appliesTo: (v) => v.name === L_LONG_PL_MAX },
      'watchlib-wheel-stride': { css: '.lib .lib-grid.m-list { column-gap: 40px !important; }', expect: /^ *FAIL watch library: one wheel step moved the columns by/m, appliesTo: (v) => v.name === L_FULL },
      'watchlib-title-cut': { css: '.lib .lib-grid.m-list .w-label { flex: none !important; width: 40px !important; }', expect: /^ *FAIL watch library: the title ".*" is cut/m, appliesTo: (v) => v.name === L_LONG },
      'watchlib-hover-title-under': { css: '.lib .lib-grid.m-list .w-row:is(.fit-hover, :hover, :focus-within) .w-play > .w-label:last-child { padding-right: 0 !important; --fit-box-h: 40px !important; }', expect: /^ *FAIL watch library: the hovered row title ".*" (is cut|runs under its actions)/m, appliesTo: (v) => v.name === L_HOVER },
      'watchlib-sub-overflow': { css: '.lib .lib-grid.m-large .w-sub { max-width: 30px !important; text-overflow: clip !important; }', expect: /^ *FAIL watch library: the line ".*" runs past its box/m, appliesTo: (v) => v.name === L_LARGE },
      'watchlib-wrong-mode': { query: '&wmode=large', expect: /^ *FAIL watch library: the library draws the large view, not the list view/m, appliesTo: (v) => v.name === L_LIST },
      'watchlib-foot-out': { css: '.lib-foot { top: 640px !important; }', expect: /^ *FAIL watch library: the foot line leaves the panel/m, appliesTo: (v) => v.name === L_FULL },
      'watchtags-half-chip': { css: '.w-tagbox .w-tagon.cut { opacity: 1 !important; }', expect: /^ *FAIL watch tags: the tag pill ".*" is drawn partly cut/m, appliesTo: (v) => v.name === TAGS_MANY },
      'watchtags-field-wide': { css: '.w-tagbox { margin-right: -200px !important; }', expect: /^ *FAIL watch tags: the tag field runs outside the card padding/m, appliesTo: (v) => v.name === TAGS_FIELD },
      'watchtags-menu-short': { css: '.w-rowmenu [role="menuitem"] { height: 20px !important; min-height: 0 !important; padding: 0 !important; }', expect: /^ *FAIL watch tags: a menu item is [\d.]+ px tall/m, appliesTo: (v) => v.name === TAGS_MENU },
    },
  },
};
