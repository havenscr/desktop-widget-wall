// The Watch card's search box, which sits right under the card head in every view (rest, grown, the Played and
// Searched history, search results): 40 px tall (a list row), its top at one place, 8 px clear of the head's buttons
// and of the next row, nothing over it. At rest the list shows four whole rows and the card's foot is at least as far
// from its edge as the head's buttons are from its top. Shared by the Watch fit-check areas, which each register
// `measureWatchBox` under their own key and a rule from `watchBoxRule`.
//
// A fit-check page holds one state, so the box's place is pinned rather than compared across pages: its top is
// BOX_TOP px under the card's top within 0.5 px in every state, so any two states differ by 1 px at most.

/** The box's top, px under the card's outer top: the head's buttons end 43.5 px down, then the 8 px gap. */
export const BOX_TOP = 51.5;
/** The box's height, a list row's. */
export const BOX_H = 40;
/** The card's row gap: head to box and box to the next row. */
export const ROW_GAP = 8;
/** Four whole 40 px rows. */
export const FOUR_ROWS = 160;

/** Runs in the page (it is serialised, so it holds no outside names). */
export function measureWatchBox() {
  const card = document.querySelector('.w-card');
  const field = card && card.querySelector(':scope > .w-field');
  if (!card || !field) return { box: false };
  const c = card.getBoundingClientRect();
  const f = field.getBoundingClientRect();
  const seen = (e) => {
    const r = e.getBoundingClientRect();
    const st = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.position !== 'absolute' && st.position !== 'fixed';
  };
  // The head's box is its 32 px buttons' row in every view (the history and results show its title alone, the same box).
  const headEl = card.querySelector(':scope > .u-card-head');
  const parts = headEl ? [headEl, ...[...headEl.children].filter(seen)].map((e) => e.getBoundingClientRect()) : [];
  const headTop = parts.length ? Math.min(...parts.map((r) => r.top)) : NaN;
  const headBottom = parts.length ? Math.max(...parts.map((r) => r.bottom)) : NaN;
  // The next row: the next shown child of the card, or, for the history and results panels (which start flush under
  // the box), the panel's first shown row.
  let next = field.nextElementSibling;
  while (next && !seen(next)) next = next.nextElementSibling;
  if (next && next.classList.contains('ws')) {
    let first = next.firstElementChild;
    while (first && !seen(first)) first = first.nextElementSibling;
    if (first) next = first;
  }
  const sizes = [...field.querySelectorAll('.w-paste, .w-add')].map((e) => Math.round(e.getBoundingClientRect().height * 10) / 10);
  // Anything else in the card drawn over the box (menus and tooltips aside, which open over everything on purpose).
  const over = [];
  for (const e of card.querySelectorAll(':scope > *')) {
    if (e === field || !seen(e)) continue;
    const r = e.getBoundingClientRect();
    if (r.left < f.right - 0.5 && r.right > f.left + 0.5 && r.top < f.bottom - 0.5 && r.bottom > f.top + 0.5) over.push(String(e.className || e.tagName).split(' ')[0]);
  }
  const resting = !card.matches('.empty, .grown, .own-tall, .closing');
  const cs = getComputedStyle(card);
  const list = resting ? card.querySelector(':scope > .w-list') : null;
  return {
    box: true,
    resting,
    top: f.top - c.top,
    height: f.height,
    parts: sizes,
    above: f.top - headBottom,
    below: next ? next.getBoundingClientRect().top - f.bottom : null,
    next: next ? String(next.className || next.tagName).split(' ')[0] : null,
    over,
    headTop: headTop - c.top,
    foot: parseFloat(cs.borderBottomWidth) + parseFloat(cs.paddingBottom),
    rows: list ? list.clientHeight : null,
  };
}

const r1 = (n) => Math.round(n * 10) / 10;

/** The failures for one page's box; `state` names it in the lines (rest, history, results). */
export function watchBoxFails(m, state) {
  if (!m || !m.box) return ['watch box (' + state + '): no search box in the card'];
  const fails = [];
  const who = 'watch box (' + state + '): ';
  if (Math.abs(m.height - BOX_H) > 0.5 || m.parts.some((h) => Math.abs(h - BOX_H) > 0.5)) fails.push(who + 'the search box is ' + r1(m.height) + ' px tall, its parts ' + m.parts.join(' and ') + ' (' + BOX_H + ')');
  if (Math.abs(m.top - BOX_TOP) > 0.5) fails.push(who + 'the search box top is ' + r1(m.top) + ' px under the card top (' + BOX_TOP + ', within 0.5, so it moves 1 px at most between views)');
  if (!(m.above >= ROW_GAP - 0.5 && m.above <= ROW_GAP + 0.5)) fails.push(who + (m.above < 0 ? 'the head\'s buttons overlap the search box by ' + r1(-m.above) + ' px' : 'the gap from the head\'s buttons to the search box is ' + r1(m.above) + ' px (' + ROW_GAP + ')'));
  if (m.below === null) fails.push(who + 'nothing under the search box');
  else if (!(m.below >= ROW_GAP - 0.5 && m.below <= ROW_GAP + 0.5)) fails.push(who + (m.below < 0 ? 'the ' + m.next + ' overlaps the search box by ' + r1(-m.below) + ' px' : 'the gap from the search box to the ' + m.next + ' is ' + r1(m.below) + ' px (' + ROW_GAP + ')'));
  if (m.over.length) fails.push(who + m.over.join(', ') + ' drawn over the search box');
  if (m.resting) {
    if (m.foot < m.headTop - 0.5) fails.push(who + 'the bottom padding is ' + r1(m.foot) + ' px from the card edge, under the head\'s ' + r1(m.headTop) + ' px at the top');
    if (m.rows === null || m.rows < FOUR_ROWS - 0.5) fails.push(who + 'the list shows ' + (m.rows === null ? 'no rows' : r1(m.rows) + ' px') + ', not four whole rows (' + FOUR_ROWS + ')');
  }
  return fails;
}

/** A fit-check rule for the box measured under `key`, on the variants `applies` picks; `state` names the view. */
export function watchBoxRule(key, state, applies) {
  return (variant, results, emit) => {
    if (!applies(variant)) return false;
    const m = results[key];
    const fails = watchBoxFails(m, state);
    for (const f of fails) emit('  FAIL ' + f);
    if (fails.length) return true;
    emit('  ok   watch box (' + state + '): ' + BOX_H + ' px tall, its top ' + r1(m.top) + ' px under the card top (' + BOX_TOP + '), ' + r1(m.above) + ' px under the head\'s buttons and ' + r1(m.below) + ' px over the ' + m.next + ', nothing over it' + (m.resting ? ', four whole rows (' + r1(m.rows) + ' px), the bottom padding ' + r1(m.foot) + ' px against the head\'s ' + r1(m.headTop) + ' px' : ''));
    return false;
  };
}
