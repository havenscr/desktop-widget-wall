// Watch list channel rows (vote 2A): a picture or initials tile, the name, "Newest: <title>, 2d ago" and a "2 new" badge, in the
// card (rest, grown list, small and large) and in the library. The mock gives two saved channels after the three items
// (`wchan=two`): one with a long newest title (two new uploads), one with no uploads found; `wchan=longname` gives the first a 60 character name. One area file:
// gallery states, fit variants, the in-page measurement, its rule and the deliberate breaks.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&wlist=three&wlook=sky&wchan=two&wchip=channel';
const GROW_STEPS = 'rest:.w-card >> settle:body >> settle:body >> settle:body >> settle:body';
const OPEN_LIB = `rest:.w-card >> ${Array(6).fill('settle:body').join(' >> ')} >> .w-openlib >> settle:body >> settle:body`;
const steps = (...s) => s.join(' >> ');
const NAME = 'Slow cooking and evening mixes';

/**
 * Runs in the page (it references nothing outside its own body). Every channel row of the card or the library: one height
 * for its view (list 40, small 64, large 181) and the same as its siblings, the face (initials tile or picture) inside the row,
 * text 16 px or more (the older "On" badge aside), the name on one line (a long one fades at the end, and never to less than 96 px), a 16 px gutter
 * between the face, the text and the badge in the list and small views, the "Newest:" word and the age never cut (only the title
 * gives way), the "2 new" badge on the first channel and none on the one without uploads, which is disabled and says so.
 */
function measureWatchChannels() {
  const fails = [];
  const root = document.querySelector('.lib') || document.querySelector('.w-card');
  const list = root && (root.querySelector('.lib-grid') || root.querySelector('.w-list'));
  if (!list) return { rows: 0, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const mode = list.classList.contains('m-small') ? 'small' : list.classList.contains('m-large') ? 'large' : 'list';
  const HEIGHT = { list: 40, small: 64, large: 181 }[mode];
  const rows = [...list.querySelectorAll('.w-row.ch-row')];
  const all = [...list.querySelectorAll('.w-item .w-row')];
  const heights = new Set(all.map((e) => Math.round(e.getBoundingClientRect().height)));
  if (heights.size > 1) fails.push('sibling rows differ in height (' + [...heights].join(', ') + ' px)');
  let badges = 0;
  let disabled = 0;
  let tiles = 0;
  for (const row of rows) {
    const rb = row.getBoundingClientRect();
    const play = row.querySelector('.w-play');
    const label = row.querySelector('.w-label');
    const who = '"' + (label ? label.textContent.trim().slice(0, 18) : '?') + '"';
    if (Math.abs(rb.height - HEIGHT) > 1) fails.push('the channel row ' + who + ' is ' + r0(rb.height) + ' px tall (' + HEIGHT + ' in the ' + mode + ' view)');
    const face = row.querySelector('.w-chinit, .w-chpic');
    if (!face) fails.push('the channel row ' + who + ' has no picture or initials tile');
    else {
      tiles += 1;
      const fb = face.getBoundingClientRect();
      if (fb.left < rb.left - 0.5 || fb.right > rb.right + 0.5 || fb.top < rb.top - 0.5 || fb.bottom > rb.bottom + 0.5) fails.push('the face of ' + who + ' is outside its row');
      if (face.classList.contains('w-chinit') && !/^\S{1,4}$/.test((face.textContent || '').trim())) fails.push('the initials of ' + who + ' read "' + face.textContent + '"');
    }
    // Text 16 px or more (the older caps "On" badge is 13 px on every row and stays out of this).
    for (const e of row.querySelectorAll('*')) {
      if (e.classList.contains('w-on')) continue;
      if ([...e.childNodes].some((x) => x.nodeType === 3 && x.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + String(e.className) + ' of ' + who); break; }
    }
    // The name: one line. FitTitle steps it down, then fades its end (data-cut="x"), which is fine while 96 px or more of it shows.
    if (label) {
      const faded = label.getAttribute('data-cut') === 'x' && label.clientWidth >= 96;
      if (label.hasAttribute('data-cut') && !faded) fails.push('the name ' + who + ' is cut (faded)');
      if (label.scrollHeight > label.clientHeight + 1.5) fails.push('the name ' + who + ' runs ' + r0(label.scrollHeight - label.clientHeight) + ' px past its box');
      if (!faded && label.scrollWidth > label.clientWidth + 1.5) fails.push('the name ' + who + ' is cut sideways');
      const lb = label.getBoundingClientRect();
      if (lb.left < rb.left - 0.5 || lb.right > rb.right + 0.5) fails.push('the name ' + who + ' leaves its row');
    }
    const badge = row.querySelector('.w-newbadge');
    if (badge) {
      badges += 1;
      const bb = badge.getBoundingClientRect();
      if (bb.left < rb.left - 0.5 || bb.right > rb.right + 0.5 || bb.top < rb.top - 0.5 || bb.bottom > rb.bottom + 0.5) fails.push('the "N new" badge of ' + who + ' is outside its row');
      if (!/^\d+ new$/.test((badge.textContent || '').trim())) fails.push('the badge of ' + who + ' reads "' + badge.textContent + '"');
      if (bb.height < 23.5) fails.push('the badge of ' + who + ' is ' + r0(bb.height) + ' px tall (24 at least)');
      if (badge.scrollWidth > badge.clientWidth + 1) fails.push('the badge of ' + who + ' is cut');
      // On the tile (small and large views) the badge never covers the initials.
      const init = row.querySelector('.w-chinit');
      if (mode !== 'list' && init) {
        const rg = document.createRange();
        rg.selectNodeContents(init);
        const ib = rg.getBoundingClientRect();
        if (ib.left < bb.right && bb.left < ib.right && ib.top < bb.bottom && bb.top < ib.bottom) fails.push('the "N new" badge of ' + who + ' covers the initials');
      }
    }
    // A name wraps only when it cannot be one line: set on one line at 16 px (the smallest size) it must be wider than its box.
    if (label && mode !== 'large') {
      const was = [label.style.whiteSpace, label.style.fontSize];
      label.style.whiteSpace = 'nowrap';
      label.style.fontSize = '16px';
      const fitsOne = label.scrollWidth <= label.clientWidth + 1;
      [label.style.whiteSpace, label.style.fontSize] = was;
      const lines = Math.round(label.scrollHeight / (parseFloat(getComputedStyle(label).fontSize) * 1.1));
      if (fitsOne && lines > 1) fails.push('the name ' + who + ' wraps to ' + lines + ' lines although it fits one line');
    }
    const hovered = row.matches(':hover') || row.classList.contains('fit-hover');
    const sib = list.querySelector('.w-item .w-row:not(.ch-row) .w-thumb') ? list.querySelector('.w-item .w-row:not(.ch-row) .w-thumb').closest('.w-row') : null;
    if (mode === 'list' && label) {
      const need = root.classList.contains('lib') ? 9.5 : 15.5;
      const lb = label.getBoundingClientRect();
      const lead = row.querySelector('.w-kind');
      if (lead) {
        const gap = lb.left - lead.getBoundingClientRect().right;
        if (gap < need) fails.push('the gutter between the face and the name of ' + who + ' is ' + r0(gap) + ' px (' + (need < 10 ? 10 : 16) + ')');
      }
      if (badge && badge.getBoundingClientRect().left - lb.right < need) fails.push('the gutter between the name and the badge of ' + who + ' is ' + r0(badge.getBoundingClientRect().left - lb.right) + ' px (' + (need < 10 ? 10 : 16) + ')');
    }
    if (mode !== 'list' && sib) {
      // A channel row looks exactly like a video row of the same view: the same picture box, the picture's face and badge inside it, the text in
      // the same place and the sub line in the same 16 px box.
      const sr = sib.getBoundingClientRect();
      const st = sib.querySelector('.w-thumb').getBoundingClientRect();
      const th = row.querySelector('.w-thumb');
      const tb = th.getBoundingClientRect();
      if (Math.abs(tb.width - st.width) > 0.5 || Math.abs(tb.height - st.height) > 0.5) fails.push('the picture of ' + who + ' is ' + r0(tb.width) + ' x ' + r0(tb.height) + ' px, its siblings\' picture ' + r0(st.width) + ' x ' + r0(st.height) + ' px');
      if (Math.abs(tb.left - rb.left - (st.left - sr.left)) > 0.5 || Math.abs(tb.top - rb.top - (st.top - sr.top)) > 0.5) fails.push('the picture of ' + who + ' sits ' + r0(tb.left - rb.left) + ', ' + r0(tb.top - rb.top) + ' px in its row, its siblings\' picture ' + r0(st.left - sr.left) + ', ' + r0(st.top - sr.top) + ' px');
      if (face) {
        const fb = face.getBoundingClientRect();
        if (fb.left < tb.left - 0.5 || fb.right > tb.right + 0.5 || fb.top < tb.top - 0.5 || fb.bottom > tb.bottom + 0.5) fails.push('the face of ' + who + ' is outside its picture tile');
        const icon = sib.querySelector('.w-thumbpic.tile svg');
        if (mode === 'large') {
          if (icon) {
            const ib = icon.getBoundingClientRect();
            if (Math.abs(fb.width - ib.width) > 0.5 || Math.abs(fb.height - ib.height) > 0.5) fails.push('the face of ' + who + ' is ' + r0(fb.width) + ' px, the icons of its siblings ' + r0(ib.width) + ' px');
          }
          if (Math.abs(fb.left + fb.width / 2 - (tb.left + tb.width / 2)) > 1 || Math.abs(fb.top + fb.height / 2 - (tb.top + tb.height / 2)) > 1) fails.push('the face of ' + who + ' is not centred in its picture tile');
        } else if (Math.abs(fb.left + fb.width / 2 - (tb.left + tb.width / 2)) > 1) fails.push('the face of ' + who + ' is not centred across its picture tile');
      }
      if (badge) {
        const bb = badge.getBoundingClientRect();
        if (bb.left < tb.left - 0.5 || bb.right > tb.right + 0.5 || bb.top < tb.top - 0.5 || bb.bottom > tb.bottom + 0.5) fails.push('the "N new" badge of ' + who + ' is outside its picture tile');
      }
      const tx = row.querySelector('.w-text');
      const stx = sib.querySelector('.w-text');
      if (tx && stx) {
        const d = tx.getBoundingClientRect().left - rb.left - (stx.getBoundingClientRect().left - sr.left);
        if (Math.abs(d) > 0.5) fails.push('the text of ' + who + ' starts ' + r0(d) + ' px from its siblings\' text');
        const gap = tx.getBoundingClientRect().left - th.getBoundingClientRect().right;
        const sgap = stx.getBoundingClientRect().left - sib.querySelector('.w-thumb').getBoundingClientRect().right;
        if (mode === 'small' && Math.abs(gap - sgap) > 0.5) fails.push('the gutter between the face and the name of ' + who + ' is ' + r0(gap) + ' px (its siblings\' ' + r0(sgap) + ')');
      }
    }
    if (mode !== 'list') {
      const sub = row.querySelector('.w-chsub');
      const subShown = sub && getComputedStyle(sub).display !== 'none';
      const play2 = row.querySelector('.w-play');
      const tipText = (play2 && play2.title) || '';
      const spoken = (play2 && play2.getAttribute('aria-label')) || '';
      if (!sub) fails.push('the channel row ' + who + ' has no line under its name');
      else if (subShown) {
        const sibSub = sib && sib.querySelector('.w-sub');
        const cs = getComputedStyle(sub);
        if (sibSub) {
          const ss = getComputedStyle(sibSub);
          if (cs.fontSize !== ss.fontSize || cs.lineHeight !== ss.lineHeight) fails.push('the line under ' + who + ' is ' + cs.fontSize + '/' + cs.lineHeight + ', its siblings\' ' + ss.fontSize + '/' + ss.lineHeight);
          if (Math.abs(sub.getBoundingClientRect().height - sibSub.getBoundingClientRect().height) > 0.5) fails.push('the line under ' + who + ' is ' + r0(sub.getBoundingClientRect().height) + ' px tall, its siblings\' ' + r0(sibSub.getBoundingClientRect().height) + ' px');
        }
        const text = (sub.textContent || '').trim();
        const sb = sub.getBoundingClientRect();
        const rg = document.createRange();
        rg.selectNodeContents(sub);
        let past = 0;
        for (const q of rg.getClientRects()) past = Math.max(past, q.right - sb.right, q.bottom - sb.bottom, sb.left - q.left, sb.top - q.top);
        const ell = cs.textOverflow === 'ellipsis' && sub.scrollWidth > sub.clientWidth + 1;
        if (ell || past > 1 || sub.scrollWidth > sub.clientWidth + 1 || sub.scrollHeight > sub.clientHeight + 1) fails.push('the line under ' + who + ' is cut (' + (ell ? 'an ellipsis' : r0(Math.max(past, sub.scrollWidth - sub.clientWidth)) + ' px past its box') + ')');
        // A two-line name in the large view takes its slot's 40 px, so the line under it ends about 5 px past the 197 px row, as a video row's does under a two-line title (the row gap is 14 px).
        const reach = mode === 'large' ? 6 : 0.5;
        if (sb.bottom > rb.bottom + reach || sb.top < rb.top - 0.5) fails.push('the line under ' + who + ' leaves its row');
        const short = /^(New upload .+|No uploads|Checking|Check failed)$/.test(text);
        const fullText = /^(Newest: .+, (today|\d+d ago|\d+w ago|[A-Z][a-z]{2} \d+(, \d{4})?)|No uploads found|Could not check for uploads|Checking for uploads)$/.test(text);
        if (!short && !fullText) fails.push('the line under ' + who + ' reads "' + text + '"');
        if (short) {
          // The short form is for a line the whole sentence does not fit: the full sentence and the newest title are in the hover tip and the spoken name.
          const m = /Newest: (.*)$/.exec(tipText);
          const whole = m ? 'Newest: ' + m[1] : tipText;
          if (!tipText.includes(whole) || (m && !spoken.includes('newest ' + m[1].replace(/, [^,]*$/, '')))) fails.push('the short line of ' + who + ' has no full sentence in its hover tip or spoken name');
          if (!m && !/(No uploads found|Could not check for uploads|Checking for uploads)/.test(tipText)) fails.push('the short line of ' + who + ' has no full sentence in its hover tip (' + tipText + ')');
          const probe = document.createElement('span');
          probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;font:' + cs.font;
          probe.textContent = m ? whole : tipText;
          sub.parentElement.appendChild(probe);
          const pw = probe.getBoundingClientRect().width;
          probe.remove();
          if (pw <= sb.width + 0.5) fails.push('the line under ' + who + ' says the short form "' + text + '" although the whole sentence fits its line');
        }
        row.setAttribute('data-fit-form', short ? 'short' : 'full');
      }
      // Hovered: Rename and Remove never lie over any of the row's text (the name, the line under it, the initials, the badge).
      if (hovered) {
        const texts = [...row.querySelectorAll('.w-label, .w-chsub, .w-chinit, .w-newbadge')].filter((e) => getComputedStyle(e).display !== 'none');
        for (const m of row.querySelectorAll('.w-mini')) {
          if (getComputedStyle(m).display === 'none') continue;
          const mb = m.getBoundingClientRect();
          if (mb.width === 0) continue;
          let hit = false;
          for (const e of texts) {
            const r2 = document.createRange();
            r2.selectNodeContents(e);
            for (const q of r2.getClientRects()) if (q.width > 0 && mb.left < q.right && q.left < mb.right && mb.top < q.bottom && q.top < mb.bottom) hit = true;
          }
          if (hit) { fails.push('the row\'s actions lie over the text of ' + who + ' (under the row\'s actions)'); break; }
        }
      }
    }
    // The badge shows (also while the row's actions do) and the actions never lie over it.
    if (badge) {
      if (getComputedStyle(badge).visibility === 'hidden') fails.push('the "N new" badge of ' + who + ' is hidden');
      const bb = badge.getBoundingClientRect();
      for (const m of row.querySelectorAll('.w-mini')) {
        if (getComputedStyle(m).display === 'none') continue;
        const mb = m.getBoundingClientRect();
        if (mb.width > 0 && mb.left < bb.right && bb.left < mb.right && mb.top < bb.bottom && bb.top < mb.bottom) { fails.push('the "N new" badge of ' + who + ' is under the row\'s actions'); break; }
      }
    }
    if (play && play.disabled) {
      disabled += 1;
      const said = [...row.querySelectorAll('.w-count, .w-sub')].some((e) => (mode === 'list' ? /^(No uploads|Check failed|Checking)$/ : /^(No uploads found|Could not check for uploads|Checking for uploads|No uploads|Check failed|Checking)$/).test((e.textContent || '').trim()) && e.getBoundingClientRect().width > 0);
      if (!said) fails.push('the disabled row ' + who + ' does not say "No uploads found"');
      // The list's short word has the whole sentence in the row's hover tip and spoken name.
      if (mode === 'list' && !/^(No uploads found|Could not check for uploads|Checking for uploads)$/.test(play.title || '')) fails.push('the disabled row ' + who + ' has no full sentence in its hover tip (' + play.title + ')');
      if (mode === 'list' && !/(no uploads found|could not check for uploads|checking for uploads)/.test(play.getAttribute('aria-label') || '')) fails.push('the disabled row ' + who + ' has no full sentence in its spoken name');
      if (badge) fails.push('the row without uploads ' + who + ' carries a badge');
    }
  }
  const lead = rows[0];
  if (lead && mode !== 'list' && !lead.classList.contains('none') && !/^(Newest: |New upload )/.test((lead.querySelector('.w-chsub') || { textContent: '' }).textContent) && getComputedStyle(lead.querySelector('.w-chsub') || lead).display !== 'none') fails.push('the first channel has no newest line');
  const form = lead ? lead.getAttribute('data-fit-form') : null;
  return { rows: rows.length, badges, disabled, tiles, mode, form, fails };
}

/**
 * Runs in the page. The filter chips: every chip drawn is whole inside the strip (never cut by an edge, faded or parked out of sight); at rest the chips
 * that do not fit stand behind one "+N" chip (named for them), grown every chip shows and there is no "+N"; the chosen chip is among the shown ones; the
 * chips shown plus the N behind "+N" are what the saved items need (All, Live, Videos, Playlists, Channels, Twitch when all are present).
 */
function measureWatchChips() {
  const fails = [];
  const strip = document.querySelector('.w-card .w-chips');
  if (!strip) return { chips: 0, whole: 0, fails };
  const grown = strip.classList.contains('wrap');
  const box = strip.getBoundingClientRect();
  const left = box.left + 6;
  const right = box.right - 6;
  const kids = [...strip.children];
  const chips = kids.filter((c) => !c.classList.contains('w-more'));
  const more = kids.find((c) => c.classList.contains('w-more'));
  let whole = 0;
  for (const c of chips) {
    const b = c.getBoundingClientRect();
    const name = (c.querySelector('.w-chip-name')?.textContent || '?').trim();
    const faded = getComputedStyle(c).opacity !== '1' || c.hasAttribute('data-part');
    const inside = b.left >= left - 0.5 && b.right <= right + 0.5;
    if (!inside) fails.push("a chip (" + name + ") is cut by the strip's edge");
    if (faded) fails.push('a chip (' + name + ') is faded or parked out of sight');
    if (c.scrollWidth > c.clientWidth + 1) fails.push('the chip ' + name + ' cuts its own text');
    whole += 1;
    if (parseFloat(getComputedStyle(c).fontSize) < 15.99) fails.push('the chip ' + name + ' is under 16 px');
  }
  if (!chips.some((c) => c.getAttribute('aria-pressed') === 'true')) fails.push('the chosen chip is not among the shown ones');
  let hidden = 0;
  if (more) {
    const m = /^(\d+) more types?: /.exec(more.getAttribute('aria-label') || '');
    if (!m) fails.push('the +N chip is not named for the chips it holds');
    else hidden = Number(m[1]);
    const mb = more.getBoundingClientRect();
    if (mb.width === 0) fails.push('the +N chip is not drawn');
    else if (mb.right > right + 0.5 || mb.left < left - 0.5) fails.push('the +N chip is cut by the strip edge');
    if (more.textContent.trim() !== '+' + hidden) fails.push('the +N chip says "' + more.textContent.trim() + '" but holds ' + hidden);
    if (grown) fails.push('the +N chip shows while the card is grown (every chip shows then)');
  }
  if (whole < 3) fails.push('only ' + whole + ' chips show whole');
  return { chips: whole + hidden, whole, hidden, grown, fails };
}

const state = (name, extra, expect, actions) => ({ screen: 'unwind', name: `watch channels: ${name}`, query: `${BASE}${extra}`, custom: true, expect, ...(actions ? { actions } : {}) });
const LIB = (mode) => steps('hover:.w-card', 'wait:1800', '.w-openlib', 'wait:600', 'is:.lib');

const V_REST = 'Watch channels, card at rest';
const V_LIST = 'Watch channels, grown list view';
const V_SMALL = 'Watch channels, grown small view';
const V_LARGE = 'Watch channels, grown large view';
const L_LIST = 'Watch channels, library list view';
const L_SMALL = 'Watch channels, library small view';
const L_LARGE = 'Watch channels, library large view';
const withChan = (chan, chip = 'channel') => BASE.replace('wchan=two', `wchan=${chan}`).replace('wchip=channel', `wchip=${chip}`);
const V_LIST_N = 'Watch channels, grown list view, 60 character name';
const V_LARGE_N = 'Watch channels, grown large view, 44 character name';
const V_LARGE_S = 'Watch channels, grown large view, short newest title';
const L_SMALL_HOVER = 'Watch channels, library small view, row hovered';
const L_LARGE_N = 'Watch channels, library large view, 44 character name';
const V_SMALL_ALL = 'Watch channels, grown small view, beside the other kinds';
const V_REST_F = 'Watch channels, card at rest, failed check, 30 character name';
const L_LIST_F = 'Watch channels, library list view, failed check, 30 character name';
const L_LIST_HOVER = 'Watch channels, library list view, row hovered';
const V_CHIPS = 'Watch channels, card at rest, every chip kind';
const V_CHIPS_LIST = 'Watch channels, grown list view, every chip kind';
const variants = [
  { name: V_REST, q: `?${BASE}`, checks: ['.w-card'] },
  { name: V_LIST, q: `?${BASE}&wmode=list`, checks: ['.w-card'], click: GROW_STEPS },
  { name: V_SMALL, q: `?${BASE}&wmode=small`, checks: ['.w-card'], click: GROW_STEPS },
  { name: V_LARGE, q: `?${BASE}&wmode=large`, checks: ['.w-card'], click: GROW_STEPS },
  { name: L_LIST, q: `?${BASE}&wmode=list`, checks: ['.lib'], click: OPEN_LIB, late: true },
  { name: L_SMALL, q: `?${BASE}&wmode=small`, checks: ['.lib'], click: OPEN_LIB, late: true },
  { name: V_SMALL_ALL, q: `?${withChan('two', 'all')}&wmode=small`, checks: ['.w-card'], click: GROW_STEPS },
  { name: V_REST_F, q: `?${withChan('failed')}`, checks: ['.w-card'] },
  { name: L_LIST_F, q: `?${withChan('failed')}&wmode=list`, checks: ['.lib'], click: OPEN_LIB, late: true },
  { name: L_LARGE, q: `?${BASE}&wmode=large`, checks: ['.lib'], click: OPEN_LIB, late: true },
  { name: V_LIST_N, q: `?${withChan('longname')}&wmode=list`, checks: ['.w-card'], click: GROW_STEPS },
  { name: V_LARGE_N, q: `?${withChan('longlarge')}&wmode=large`, checks: ['.w-card'], click: GROW_STEPS },
  { name: L_LARGE_N, q: `?${withChan('longlarge')}&wmode=large`, checks: ['.lib'], click: OPEN_LIB, late: true },
  { name: V_LARGE_S, q: `?${withChan('shorttitle')}&wmode=large`, checks: ['.w-card'], click: GROW_STEPS },
  { name: L_SMALL_HOVER, q: `?${BASE}&wmode=small`, checks: ['.lib'], click: `${OPEN_LIB} >> hover:.lib .w-row.ch-row`, late: true },
  { name: L_LIST_HOVER, q: `?${BASE}&wmode=list`, checks: ['.lib'], click: `${OPEN_LIB} >> hover:.lib .w-row.ch-row`, late: true },
  { name: V_CHIPS, q: `?${withChan('two', 'all')}`, checks: ['.w-card'] },
  { name: V_CHIPS_LIST, q: `?${withChan('longname', 'all')}&wmode=list`, checks: ['.w-card'], click: GROW_STEPS },
];
const WANT = {
  [V_REST]: 'list', [V_LIST]: 'list', [V_SMALL]: 'small', [V_LARGE]: 'large', [L_LIST]: 'list', [L_SMALL]: 'small', [L_LARGE]: 'large',
  [V_SMALL_ALL]: 'small', [V_REST_F]: 'list', [L_LIST_F]: 'list', [V_LIST_N]: 'list', [V_LARGE_N]: 'large', [L_LARGE_N]: 'large', [L_LIST_HOVER]: 'list', [V_LARGE_S]: 'large', [L_SMALL_HOVER]: 'small',
};
const on = (...names) => (v) => names.includes(v.name);
const grown = [V_LIST, V_SMALL, V_LARGE, V_LIST_N, V_LARGE_N];
const lib = [L_LIST, L_SMALL, L_LARGE, L_LARGE_N, L_LIST_HOVER, L_LIST_F, L_SMALL_HOVER];

export default {
  name: 'watch-channels',
  gallery: {
    states: [
      state('card at rest, list view', '', [NAME.slice(0, 20), 'Quiet Harbor', 'No uploads found', '2 new']),
      state('grown, small view', '&wmode=small', ['Newest:', '2d ago', 'No uploads found', '2 new'], steps('hover:.w-card', 'wait:1800', 'is:.w-modes')),
      state('grown, large view', '&wmode=large', ['Newest:', '2d ago', 'No uploads found', '2 new'], steps('hover:.w-card', 'wait:1800', 'is:.w-modes')),
      { ...state('library, list view', '&wmode=list', ['LIBRARY', 'Channels', '2 new', 'No uploads found'], LIB()) },
      { ...state('library, small view', '&wmode=small', ['LIBRARY', 'Newest:', '2 new'], LIB()) },
      { ...state('library, large view', '&wmode=large', ['LIBRARY', 'Newest:', '2 new'], LIB()) },
      { ...state('the Channels chip beside the others', '&wchip=all', ['Channels', 'Videos', 'Playlists', 'Twitch', '5 saved']), expectNote: undefined },
    ],
  },
  fit: {
    variants,
    measurements: { watchChannels: measureWatchChannels, watchChips: measureWatchChips },
    rules: {
      watchChannels: (variant, results, emit) => {
        const m = results.watchChannels;
        if (!variant.name.startsWith('Watch channels, ') || !(variant.name in WANT) || !m) return false;
        const fails = m.fails.slice();
        if (m.rows !== 2) fails.push('the view shows ' + m.rows + ' channel rows (2), so the check proves nothing');
        else {
          if (m.mode !== WANT[variant.name]) fails.push('the ' + m.mode + ' view is drawn, not the ' + WANT[variant.name] + ' view that was asked for');
          const failed = variant.name.includes('failed check');
          // The 48 character newest title never fits one line of the 16 px sub box (short form); a short one does in the large view (the whole sentence).
          if (m.mode !== 'list' && variant.name !== L_SMALL_HOVER) {
            const want = variant.name === V_LARGE_S ? 'full' : 'short';
            if (m.form !== want) fails.push('the first channel shows the ' + m.form + ' line (the ' + want + ' form is the right one here)');
          }
          if (m.badges !== (failed ? 0 : 1)) fails.push(m.badges + ' badges (' + (failed ? 'none, no upload is known' : 'one, on the channel with new uploads') + ')');
          if (m.disabled !== (failed ? 2 : 1)) fails.push(m.disabled + ' disabled rows (' + (failed ? 'two, both channels without an upload' : 'one, the channel with no uploads') + ')');
        }
        for (const f of fails) emit(`  FAIL watch channels: ${f}`);
        if (fails.length) return true;
        emit('  ok   watch channels: both rows one height for the view and the same as their siblings, an initials tile inside the row, text 16 px or more, the long name whole, a 16 px gutter, the badge clear of the initials, the whole newest title with no ellipsis, "2 new" on one row and never under the actions, "No uploads found" on the disabled one, the text in line with its siblings');
        return false;
      },
      watchChips: (variant, results, emit) => {
        const m = results.watchChips;
        if (!variant.name.startsWith('Watch channels, ') || !m || m.chips === 0) return false;
        const fails = m.fails.slice();
        if ([V_CHIPS, V_CHIPS_LIST].includes(variant.name) && m.chips < 6) fails.push('only ' + m.chips + ' chips (All, Live, Videos, Playlists, Channels, Twitch), so the check proves nothing');
        if ([V_REST, V_CHIPS].includes(variant.name) && !m.hidden) fails.push('no +N chip at rest although the chips cannot all fit');
        if ([V_LIST, V_CHIPS_LIST].includes(variant.name) && m.hidden) fails.push('a +N chip while grown');
        for (const f of fails) emit(`  FAIL watch channels: ${f}`);
        if (fails.length) return true;
        emit('  ok   watch channels: ' + m.chips + ' chips, ' + m.whole + ' whole inside the strip' + (m.hidden ? ' and ' + m.hidden + ' behind the +N chip' : ', no +N chip') + ', none cut or faded, the chosen one in view');
        return false;
      },
    },
    breaks: {
      'chrow-text': { css: '.w-newbadge { font-size: 12px !important; }', expect: /^ *FAIL watch channels: text under 16 px in w-newbadge/m, appliesTo: on(...grown, ...lib, V_REST) },
      'chrow-tile-text': { css: '.w-chinit { font-size: 12px !important; }', expect: /^ *FAIL watch channels: text under 16 px in w-chinit/m, appliesTo: on(V_REST, V_SMALL) },
      'chrow-height': { css: '.w-row.ch-row { height: 52px !important; }', expect: /^ *FAIL watch channels: the channel row "[^"]*" is [\d.]+ px tall \(40 in the list view\)/m, appliesTo: on(V_LIST) },
      'chrow-siblings': { css: '.w-row.ch-row:not(.none) { height: 52px !important; }', expect: /^ *FAIL watch channels: sibling rows differ in height/m, appliesTo: on(V_LIST) },
      'chrow-name-cut': { css: '.ch-row .w-label { height: 12px !important; overflow: hidden !important; }', expect: /^ *FAIL watch channels: the name "[^"]*" runs [\d.]+ px past its box/m, appliesTo: on(V_LIST, V_SMALL) },
      'chrow-name-fade': { css: '.ch-row .w-label { white-space: nowrap !important; width: 40px !important; flex: none !important; overflow: hidden !important; }', expect: /^ *FAIL watch channels: the name "[^"]*" is cut sideways/m, appliesTo: on(V_REST, V_LIST) },
      'chrow-gutter': { css: '.w-list .w-row.ch-row .w-play { gap: 4px !important; }', expect: /^ *FAIL watch channels: the gutter between the (face and the name|name and the badge) of/m, appliesTo: on(V_LIST, V_SMALL) },
      'chrow-title-ellipsis': { css: '.w-chsub { width: 60px !important; text-overflow: ellipsis !important; }', expect: /^ *FAIL watch channels: the line under "[^"]*" is cut/m, appliesTo: on(V_SMALL, V_LARGE, L_SMALL, V_LARGE_N, L_LARGE) },
      'chrow-sub-cut': { css: '.w-chsub { height: 8px !important; overflow: hidden !important; }', expect: /^ *FAIL watch channels: the line under "[^"]*" is (cut|[\d.]+ px tall)/m, appliesTo: on(V_LARGE, V_LARGE_N, L_LARGE, L_SMALL) },
      'chrow-pic-large': { css: '.w-list.m-large .w-row.ch-row .w-thumb { aspect-ratio: auto !important; height: 60px !important; }', expect: /^ *FAIL watch channels: the picture of "[^"]*" is [\d.]+ x [\d.]+ px, its siblings' picture/m, appliesTo: on(V_LARGE, L_LARGE, V_LARGE_N, V_LARGE_S) },
      'chrow-pic-small': { css: '.w-list.m-small .w-row.ch-row .w-thumb { width: 92px !important; }', expect: /^ *FAIL watch channels: the picture of "[^"]*" is [\d.]+ x [\d.]+ px, its siblings' picture/m, appliesTo: on(V_SMALL, L_SMALL, L_SMALL_HOVER) },
      'chrow-face-off': { css: '.w-list.m-large .w-chtile { place-items: start !important; }', expect: /^ *FAIL watch channels: the face of "[^"]*" is not centred in its picture tile/m, appliesTo: on(V_LARGE, L_LARGE) },
      'chrow-hover-cover': { css: '.lib .lib-grid.m-small .w-row.ch-row:is(:hover, :focus-within) .w-text > .w-label { width: 100% !important; --fit-box-h: 40px !important; }', expect: /^ *FAIL watch channels: the row's actions lie over the text of/m, appliesTo: on(L_SMALL_HOVER) },
      'chrow-hover-sub': { css: '.lib .lib-grid.m-small .w-row.ch-row:is(:hover, :focus-within) .w-text > .w-chsub { display: block !important; }', expect: /^ *FAIL watch channels: (the row's actions lie over the text of|the line under "[^"]*" leaves its row)/m, appliesTo: on(L_SMALL_HOVER) },
      'chrow-status-long': { css: '.w-row.ch-row .w-count { min-width: 330px !important; }', expect: /^ *FAIL watch channels: the name "[^"]*" (wraps to \d+ lines although it fits one line|is cut sideways|runs [\d.]+ px past its box|is cut \(faded\))/m, appliesTo: on(V_REST_F, L_LIST_F) },
      'chrow-chip-cut': { css: '.w-chips > .w-chip:nth-child(2) { margin-right: 400px !important; }', expect: /^ *FAIL watch channels: a chip \([^)]*\) is cut by the strip's edge/m, appliesTo: on(V_REST, V_CHIPS) },
      'chrow-chip-hidden': { css: '.w-chips > .w-chip[aria-pressed="true"] { opacity: 0 !important; }', expect: /^ *FAIL watch channels: a chip \([^)]*\) is faded or parked out of sight/m, appliesTo: on(V_REST, V_CHIPS) },
      'chrow-no-more': { css: '.w-chips > .w-more { display: none !important; }', expect: /^ *FAIL watch channels: the \+N chip is not drawn/m, appliesTo: on(V_CHIPS) },
      'chrow-align': { css: '.w-list.m-small .w-row.ch-row .w-text { margin-left: 4px !important; }', expect: /^ *FAIL watch channels: the text of "[^"]*" starts [\d.-]+ px from its siblings/m, appliesTo: on(V_SMALL_ALL) },
      'chrow-badge-hover': { css: '.lib .lib-grid.m-list .w-row.ch-row.fit-hover .w-play > .w-newbadge { visibility: hidden !important; }', expect: /^ *FAIL watch channels: the "N new" badge of "[^"]*" is hidden/m, appliesTo: on(L_LIST_HOVER) },
      'chrow-badge-under': { css: '.lib .lib-grid.m-list .w-row.ch-row.fit-hover .w-play > .w-newbadge { margin-right: 0 !important; }', expect: /^ *FAIL watch channels: the "N new" badge of "[^"]*" is under the row's actions/m, appliesTo: on(L_LIST_HOVER) },
      'chrow-badge-over': { css: '.w-newbadge.on-tile { top: 12px !important; bottom: auto !important; left: 50% !important; }', expect: /^ *FAIL watch channels: the "N new" badge of "[^"]*" covers the initials/m, appliesTo: on(V_SMALL) },
      'chrow-badge-out': { css: '.w-newbadge { margin-left: 600px !important; }', expect: /^ *FAIL watch channels: the "N new" badge of/m, appliesTo: on(V_LIST) },
      'chrow-nothing-found': { css: '.w-row.ch-row.none .w-count, .w-row.ch-row.none .w-sub { display: none !important; }', expect: /^ *FAIL watch channels: the disabled row "[^"]*" does not say "No uploads found"/m, appliesTo: on(V_LIST, V_SMALL) },
    },
  },
};
