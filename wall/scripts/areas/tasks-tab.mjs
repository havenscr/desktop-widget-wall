// The Tasks place (screens/TasksPlace.tsx, tasks/board/): four quadrant lanes beside the left column (the Overdue and Due today count cards, Free today, Create a Task). The lanes must sit inside the top band
// (above the thin day line), be one height, 16 px apart and fill the width (the one lane the pointer rests on grows over the scene by the rows still hidden below it: to 588 px, less when less is hidden, not at all at the end of its rows); every text 16 px or larger; labels whole (never wrapped, never an ellipsis);
// every card one height (two lines, 66 px and its rule) with a list dot; a card's title is two lines at most and a longer one fades at the end of line two (a mask,
// never dots); a lane that holds more than fits scrolls under the wall's shared bar and fades at its foot only while more is below. The list menu narrows the
// lanes; a tap on a card opens the editor over the board, which saves, cancels and keeps a failed save open with its reason. The left column keeps its order and
// stays inside the band; the day line is a thin line that the short calendar covers on hover.
const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const fitQuery = (knobs) => `?hz=work&at=${at}&clock=review&weather=ok&screen=tasks${knobs ? '&' + knobs : ''}`;
const ALL = '.tb-chips .tb-chip:nth-child(3)';
const Q2_FIRST = '.tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main';
const checks = ['.tb', '.tb-lane'];
// A grown lane leaves the band on purpose; the area's own rule holds its box, so here only its texts and the resting lanes are asked for.
const GROWN = ['.tb-lane.grown', '.tb-lane:not(.grown)'];
const TYPE = (text) => 'type:.tb-addtext=' + text;
const LONG_TEXT = 'Draft the renewal letter for the long lease with every clause from the old contract kept, then send it to the landlord and the two co-signers for review before the end of the month';
const variant = (name, knobs, extra = {}) => ({ name: 'Tasks, ' + name, q: fitQuery(knobs), checks, ...extra });

// Runs in the page.
function measureTasks() {
  const fails = [];
  const want = new URLSearchParams(location.search).get('screen') === 'tasks';
  // Only the Tasks area's own pages are held to these rules (the rail's variant that shows Tasks has its own checks).
  if (!want) return [];
  const root = document.querySelector('.tasks-place');
  if (!root) return ['tasks: the place did not open'];
  // The Friday sweep (tasks/board/Sweep.tsx): the chip beside Find, and the one at a time card that takes the board's place.
  const sweepQ = new URLSearchParams(location.search);
  if (sweepQ.get('sweep') === 'on') {
    const out = [];
    const rr = (n) => Math.round(n * 10) / 10;
    const rib0 = document.querySelector('.rib');
    const floor0 = Math.min(510, rib0 ? rib0.getBoundingClientRect().top : 720);
    const sw = root.querySelector('.sw');
    if (!sw) {
      // The chip: in the control row, after Find, 44 px tall, its label and count whole on one line, nothing over the summary.
      const chip = root.querySelector('.tb-sweep');
      if (!chip) return ['tasks: the Friday sweep chip is missing'];
      const cb = chip.getBoundingClientRect();
      const find = root.querySelector('.tb-find');
      const sum = root.querySelector('.tb-sum');
      if (!/^Friday sweep \d+$/.test(chip.textContent.trim())) out.push('tasks: the sweep chip reads "' + chip.textContent.trim() + '", expected "Friday sweep" and a count');
      if (Math.abs(cb.height - 44) > 0.5) out.push('tasks: the sweep chip is ' + rr(cb.height) + ' px tall, expected 44');
      if (chip.scrollWidth > chip.clientWidth + 1 || cb.width < 120) out.push('tasks: the sweep chip label is cut off (' + rr(cb.width) + ' px wide)');
      if (find && cb.left < find.getBoundingClientRect().right - 0.5) out.push('tasks: the sweep chip is not after Find');
      if (sum && cb.right > sum.getBoundingClientRect().left + 0.5) out.push('tasks: the sweep chip runs into the summary');
      if (find && Math.abs(cb.top - find.getBoundingClientRect().top) > 0.5) out.push('tasks: the sweep chip and Find differ in top');
      return out;
    }
    const sb = sw.getBoundingClientRect();
    const board0 = root.querySelector('.tb').getBoundingClientRect();
    // Expanded, the sweep runs over the empty band and the ribbon to the wall's bottom edge (stage y 700), at least 180 px further down.
    const big = sw.classList.contains('big');
    if (big && (sb.bottom > 700.5 || sb.bottom < floor0 + 180 - 0.5)) out.push('tasks: the expanded sweep ends at y ' + rr(sb.bottom) + ', expected ' + rr(floor0 + 180) + ' to 700');
    if (big && !/^Shrink$/.test(sw.querySelector('.sw-expand-btn')?.textContent.trim() ?? '')) out.push('tasks: the expanded sweep has no Shrink button');
    if (!big && !/^Expand$/.test(sw.querySelector('.sw-expand-btn')?.textContent.trim() ?? '')) out.push('tasks: the sweep has no Expand button');
    if (sb.left < board0.left - 0.5 || sb.right > board0.right + 0.5 || sb.bottom > (big ? 700 : floor0) + 0.5 || sb.top < 19.5) out.push('tasks: the sweep leaves the board (x ' + rr(sb.left) + ' to ' + rr(sb.right) + ', y ' + rr(sb.top) + ' to ' + rr(sb.bottom) + ')');
    const side = sw.querySelector('.sw-side');
    const card = sw.querySelector('.sw-card');
    const up = sw.querySelector('.sw-up');
    if (!side || !card || !up) return ['tasks: the sweep is missing a panel'];
    const pb = [side, card, up].map((e) => e.getBoundingClientRect());
    for (const [i, b] of pb.entries()) if (b.right > sb.right + 0.5 || b.bottom > sb.bottom + 0.5) out.push('tasks: sweep panel ' + (i + 1) + ' sticks out of the sweep');
    if (Math.abs(pb[1].left - pb[0].right - 16) > 0.6 || Math.abs(pb[2].left - pb[1].right - 16) > 0.6) out.push('tasks: the sweep panels are not 16 px apart');
    if (Math.max(...pb.map((b) => b.height)) - Math.min(...pb.map((b) => b.height)) > 1) out.push('tasks: the sweep panels are not one height');
    // Every sweep text is 16 px or larger.
    const tiny = [];
    for (const el of sw.querySelectorAll('*')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (own && parseFloat(getComputedStyle(el).fontSize) < 16 - 0.01) tiny.push(el.className || el.tagName);
    }
    if (tiny.length) out.push('tasks: ' + tiny.length + ' sweep texts under 16 px (' + tiny.slice(0, 3).join(', ') + ')');
    // Labels whole: one line, nothing cut.
    for (const el of sw.querySelectorAll('.sw-title, .sw-sub, .sw-done-btn, .sw-expand-btn, .sw-skip, .sw-snz-cap, .sw-key-l, .sw-key-s, .sw-lane, .sw-tally dt, .sw-tally dd, .sw-facts span:not(.late) , .sw-facts .late')) {
      const b = el.getBoundingClientRect();
      if (b.width === 0) continue;
      if (el.scrollWidth > el.clientWidth + 1) { out.push('tasks: the sweep label "' + el.textContent.trim().slice(0, 30) + '" is cut off'); break; }
      const cs = getComputedStyle(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      if (range.getBoundingClientRect().height > (parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3) * 1.5 + 1) { out.push('tasks: the sweep label "' + el.textContent.trim().slice(0, 30) + '" wraps'); break; }
    }
    for (const el of sw.querySelectorAll('*')) if (getComputedStyle(el).textOverflow === 'ellipsis') { out.push('tasks: a sweep text takes an ellipsis'); break; }
    const prog = sw.querySelector('.sw-count');
    if (!prog || prog.getBoundingClientRect().width === 0 || !/^\d+ of \d+$/.test(prog.textContent.trim())) out.push('tasks: the sweep has no progress line like "3 of 8"');
    if (!card.classList.contains('sw-end')) {
      const name = card.querySelector('.sw-name');
      const keys = [...card.querySelectorAll('.sw-keys .sw-key')];
      if (keys.map((k) => k.querySelector('.sw-key-l').textContent.trim()).join(',') !== 'Keep,Next week,Move,Close') out.push('tasks: the sweep keys are not Keep, Next week, Move, Close');
      const kb = keys.map((k) => k.getBoundingClientRect());
      if (kb.length === 4) {
        if (Math.max(...kb.map((b) => b.top)) - Math.min(...kb.map((b) => b.top)) > 0.5 || Math.max(...kb.map((b) => b.height)) - Math.min(...kb.map((b) => b.height)) > 0.5) out.push('tasks: the sweep keys differ in top or height');
        if (kb.some((b) => b.height < 56 || b.width < 150)) out.push('tasks: a sweep key is under 150 by 56 px');
        for (const [i, k] of keys.entries()) if (k.scrollWidth > k.clientWidth + 1) { out.push('tasks: the sweep key ' + (i + 1) + ' is cut off'); break; }
        if (kb.some((b) => b.right > pb[1].right + 0.5 || b.left < pb[1].left - 0.5)) out.push('tasks: a sweep key leaves the card');
      }
      if (!name || name.scrollHeight > name.clientHeight + 1) out.push('tasks: the sweep title is cut');
      else {
        const nb = name.getBoundingClientRect();
        if (nb.right > pb[1].right + 0.5 || (kb[0] && nb.bottom > kb[0].top + 0.5)) out.push('tasks: the sweep title runs into the keys or out of the card');
      }
      // The snooze row (vote s-b): equal keys, 66 px tall, its outer edges within 2 px of the four keys', text 16 px or larger, the
      // "Or snooze to" caption above it and the four keys 16 px under it. Pick a day takes its place while it is open.
      const pickOpen = card.querySelector('.sw-date');
      const snz = [...card.querySelectorAll('.sw-snz-keys .sw-key')];
      if (pickOpen) {
        const db = pickOpen.getBoundingClientRect();
        if (!pickOpen.querySelector('input[type="date"]') || !pickOpen.querySelector('input[type="time"]')) out.push('tasks: Pick a day has no date and time');
        if (kb[0] && (db.bottom > kb[0].top + 0.5 || db.left < kb[0].left - 2 || db.right > kb[kb.length - 1].right + 2)) out.push('tasks: Pick a day runs into the keys or past their edges');
      } else if (snz.length < 2 || snz.length > 6) out.push('tasks: the sweep shows ' + snz.length + ' snooze keys, expected 2 to 6');
      else {
        const zb = snz.map((k) => k.getBoundingClientRect());
        if (Math.max(...zb.map((b) => b.width)) - Math.min(...zb.map((b) => b.width)) > 0.6) out.push('tasks: the snooze keys differ in width (' + zb.map((b) => rr(b.width)).join(', ') + ')');
        if (zb.some((b) => Math.abs(b.height - 66) > 0.6 || Math.abs(b.top - zb[0].top) > 0.5)) out.push('tasks: the snooze keys are not one row 66 px tall');
        if (kb.length === 4 && (Math.abs(zb[0].left - kb[0].left) > 2 || Math.abs(zb[zb.length - 1].right - kb[3].right) > 2)) out.push('tasks: the snooze row is not edge to edge with the keys (' + rr(zb[0].left) + ' to ' + rr(zb[zb.length - 1].right) + ' against ' + rr(kb[0].left) + ' to ' + rr(kb[3].right) + ')');
        // The mockup's 16 px margin plus the card's 10 px gap.
        if (kb[0] && Math.abs(kb[0].top - zb[0].bottom - 26) > 0.6) out.push('tasks: the snooze row is not 26 px above the keys');
        const small = [...card.querySelectorAll('.sw-snz-keys .sw-key-l, .sw-snz-keys .sw-key-s, .sw-snz-cap')].find((el) => parseFloat(getComputedStyle(el).fontSize) < 16 - 0.01);
        if (small) out.push('tasks: snooze row text "' + small.textContent.trim().slice(0, 20) + '" is under 16 px');
        const cap = card.querySelector('.sw-snz-cap');
        if (!cap || cap.textContent.trim() !== 'Or snooze to' || cap.getBoundingClientRect().bottom > zb[0].top + 0.5) out.push('tasks: the snooze row has no "Or snooze to" caption above it');
        if (snz[snz.length - 1].querySelector('.sw-key-l').textContent.trim() !== 'Pick a day') out.push('tasks: the last snooze key is not Pick a day');
        if (snz.some((k) => /Next Monday/.test(k.textContent))) out.push('tasks: the snooze row shows Next Monday');
      }
      // Skip for now: in the card's top right corner, clear of the title.
      const skipChip = card.querySelector('.sw-skip');
      if (!skipChip) out.push('tasks: the sweep card has no Skip for now');
      else {
        const kc = skipChip.getBoundingClientRect();
        if (kc.right > pb[1].right - 8 || kc.right < pb[1].right - 40 || kc.top < pb[1].top || kc.top > pb[1].top + 30) out.push('tasks: Skip for now is not in the card\'s top right corner');
        if (name) {
          const range = document.createRange();
          range.selectNodeContents(name);
          if ([...range.getClientRects()].some((r) => r.width > 0 && r.right > kc.left + 0.5 && r.left < kc.right - 0.5 && r.bottom > kc.top + 0.5 && r.top < kc.bottom - 0.5)) out.push('tasks: Skip for now runs into the title');
        }
      }
      const err = card.querySelector('.sw-err');
      const wantErr = sweepQ.get('sweepfail') === '1' && /\.sw-key\.(next|snz)/.test(sweepQ.get('click') || '');
      if (wantErr && !err) out.push('tasks: a failed sweep write shows no reason');
      if (!wantErr && err) out.push('tasks: the sweep shows a failure with no failed write');
      if (err) {
        const eb = err.getBoundingClientRect();
        const span = err.querySelector('span');
        if (!/^Could not/.test(span.textContent.trim())) out.push('tasks: the sweep failure does not say what could not be done');
        if (span.scrollHeight > span.clientHeight + 1 || span.scrollWidth > span.clientWidth + 1 || eb.right > pb[1].right + 0.5) out.push('tasks: the failed sweep reason is cut off');
        if ([...err.querySelectorAll('button')].map((b) => b.textContent.trim()).join(',') !== 'Try again,Skip') out.push('tasks: the failed sweep write offers no Try again and Skip');
        if (kb[0] && eb.bottom > kb[0].top + 0.5) out.push('tasks: the sweep failure runs into the keys');
      }
    } else {
      if (!card.querySelector('.sw-name') || !/^(Sweep done|Not everything saved)$/.test(card.querySelector('.sw-name').textContent.trim())) out.push('tasks: the done screen has no title');
      const rows = [...sw.querySelectorAll('.sw-tally > div')];
      if (rows.length < 4 || rows.some((r) => r.getBoundingClientRect().width === 0)) out.push('tasks: the sweep tally is missing');
      const back = card.querySelector('.sw-key');
      if (!back || back.getBoundingClientRect().height < 56) out.push('tasks: the done screen has no Back to the board key');
    }
    // Every key label sits inside its own key, with the key's padding to spare (the back key's long label once crossed its borders).
    for (const k of card.querySelectorAll('.sw-key')) {
      const kr = k.getBoundingClientRect();
      const bad = [...k.querySelectorAll('.sw-key-l, .sw-key-s')].find((l) => {
        const lr = l.getBoundingClientRect();
        return l.scrollWidth > l.clientWidth + 1 || lr.left < kr.left + 12 - 0.5 || lr.right > kr.right - 12 + 0.5;
      });
      if (bad) { out.push('tasks: the sweep key label "' + bad.textContent.trim().slice(0, 30) + '" does not fit inside its key'); break; }
    }
    return out;
  }
  const r1 = (n) => Math.round(n * 10) / 10;
  const rib = document.querySelector('.rib');
  const floor = Math.min(510, rib ? rib.getBoundingClientRect().top : 720);
  const board = root.querySelector('.tb');
  const lanes = [...root.querySelectorAll('.tb-lane')];
  if (lanes.length !== 4) return ['tasks: ' + lanes.length + ' lanes, expected 4'];
  const boxes = lanes.map((l) => l.getBoundingClientRect());
  const bb = board.getBoundingClientRect();
  // Inside the band, one height, 16 px gutters, the board filling the width.
  // The lane the pointer rests on, when rows are hidden below it, is the one grown lane; it has its own rules below.
  // After a good Save the saved card has keyboard focus in its new lane, so that lane grows by the same rules.
  const asks = new URLSearchParams(location.search).get('click') || '';
  const savedIn = /editfail=1/.test(location.search) ? undefined : (/mtk-quad\[data-q=(q\d)\][^>]*>> \.tb-ed-card \.mtk-btn-go\s*$/.exec(asks) || [])[1];
  const restOn = (/rest:\.tb-lane\[data-lane=(q\d)\]/.exec(asks) || [])[1] || savedIn;
  const grownAt = lanes.findIndex((l) => l.classList.contains('grown'));
  for (const [i, b] of boxes.entries()) {
    if (i === grownAt) continue;
    if (b.left < 124 - 0.5 || b.right > 2540 + 0.5 || b.top < 19.5 || b.bottom > floor + 0.5) fails.push('tasks: lane ' + (i + 1) + ' at x ' + r1(b.left) + ' to ' + r1(b.right) + ', y ' + r1(b.top) + ' to ' + r1(b.bottom) + ' is outside the band (y 20 to ' + r1(floor) + ')');
  }
  const heights = boxes.filter((_, i) => i !== grownAt).map((b) => b.height);
  if (lanes.filter((l) => l.classList.contains('grown')).length > 1) fails.push('tasks: more than one lane is grown');
  if (!restOn && grownAt >= 0 && !lanes[grownAt].contains(document.activeElement)) fails.push('tasks: a lane is grown with no pointer or keyboard focus on it');
  if (restOn) {
    const i = lanes.findIndex((l) => l.getAttribute('data-lane') === restOn);
    const list = lanes[i].querySelector('.tb-list');
    const last = list && list.lastElementChild;
    const rest = boxes[(i + 1) % 4].height;
    // What the lane at rest hides below its foot, at the scroll offset the list has.
    const hidden = last ? last.offsetTop + last.offsetHeight - list.scrollTop - (rest - lanes[i].offsetHeight + list.clientHeight) : 0;
    const b = boxes[i];
    // The rows stand where the asked scroll offset put them: growing moved none of them.
    const asked = Number((/scroll:[^>]*=(\d+)/.exec(new URLSearchParams(location.search).get('click') || '') || [])[1] || 0);
    const want = last ? Math.min(asked, Math.max(0, last.offsetTop + last.offsetHeight - (rest - lanes[i].offsetHeight + list.clientHeight))) : 0;
    // Focus may scroll the saved card into view, so only the pointer's lane is held to its offset.
    if (list && !savedIn && Math.abs(list.scrollTop - want) > 1.5) fails.push('tasks: the rows moved ' + r1(list.scrollTop - want) + ' px when the lane grew');
    if (hidden > 1.5) {
      const tall = rest + Math.min(158, hidden);
      if (grownAt !== i) fails.push('tasks: the lane with the pointer or the saved card hides rows below and did not grow');
      if (Math.abs(b.height - tall) > 1.5) fails.push('tasks: the grown lane is ' + r1(b.height) + ' px tall, expected ' + r1(tall));
      if (list.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom > 1.5) fails.push('tasks: the grown lane shows blank under its last row');
      if (Math.abs(b.top - boxes[(i + 1) % 4].top) > 0.5) fails.push('tasks: the grown lane moved its top edge');
      const thin = document.querySelector('.rib-line');
      if (thin && b.bottom > thin.getBoundingClientRect().top + 0.5) fails.push('tasks: the grown lane covers the thin day line');
      // The Hide screen button lies in front of the lane's last 4 px: its sign stays clear of the lane and its whole box still takes the click.
      const hide = document.querySelector('.screens-off');
      const sign = hide && hide.querySelector('svg');
      if (!sign) fails.push('tasks: the Hide screen button is missing');
      else {
        const hb = hide.getBoundingClientRect();
        const sb = sign.getBoundingClientRect();
        if (b.left < sb.right && sb.left < b.right && b.bottom > sb.top) fails.push('tasks: the grown lane covers the Hide screen button');
        const top = document.elementFromPoint((hb.left + hb.right) / 2, hb.top + 2);
        if (!top || !hide.contains(top)) fails.push('tasks: a click on the top of the Hide screen button lands on something else');
      }
      const cs = getComputedStyle(lanes[i]);
      const alpha = Number((/rgba\([^)]*, ([\d.]+)\)/.exec(cs.backgroundColor) || [])[1] ?? 1);
      if (alpha < 0.9) fails.push('tasks: the grown lane is see-through (' + alpha + '), so the skyline shows behind its text');
      // Its corners are the ones the lanes beside it have at rest, whatever step of the shared scale that is.
      const round = parseFloat(getComputedStyle(lanes[i === 0 ? 1 : 0]).borderTopLeftRadius);
      if (!(round > 0) || parseFloat(cs.borderTopLeftRadius) !== round || parseFloat(cs.borderBottomRightRadius) !== round || parseFloat(cs.borderTopWidth) !== 3) fails.push('tasks: the grown lane lost its round corners or its coloured top edge');
      // In front of the scene and Watt all the way to its foot, unless a menu lies over it.
      if (!/ctx:/.test(new URLSearchParams(location.search).get('click') || ''))
        for (const [x, y] of [[b.left + 24, b.bottom - 6], [(b.left + b.right) / 2, Math.min(560, b.bottom - 6)], [b.right - 24, b.bottom - 6]]) {
          const hit = document.elementFromPoint(x, y);
          if (!hit || hit.closest('.tb-lane') !== lanes[i]) { fails.push('tasks: something lies over the grown lane, or cuts it, at x ' + r1(x) + ', y ' + r1(y)); break; }
        }
      // A row menu asked for in this lane is open, is that row's own, and (the pointer has left by now) is what keeps the lane grown.
      const askedRow = (/ctx:([^>]+)/.exec(new URLSearchParams(location.search).get('click') || '') || [])[1];
      if (askedRow) {
        const menu = document.querySelector('.tm-menu:not(.tm-fly)');
        const mb = menu && menu.getBoundingClientRect();
        const main = document.querySelector(askedRow.trim());
        if (!mb || mb.width < 1 || mb.height < 1 || getComputedStyle(menu).visibility !== 'visible') fails.push('tasks: the row menu is not open over the grown lane');
        else if (!main || !lanes[i].contains(main) || menu.getAttribute('aria-label') !== (main.getAttribute('aria-label') || '').replace(/^Edit /, 'Actions for ')) fails.push('tasks: the open row menu is not the one of the row that asked for it');
      }
      for (let p = lanes[i].parentElement; p && !p.classList.contains('stage'); p = p.parentElement)
        if (getComputedStyle(p).overflowY !== 'visible' && p.getBoundingClientRect().bottom < b.bottom - 0.5) { fails.push('tasks: ' + (String(p.className).split(' ')[0] || p.tagName) + ' cuts the foot of the grown lane'); break; }
    } else if (grownAt >= 0 || Math.abs(b.height - rest) > 1) fails.push('tasks: a lane with no row hidden below grew');
  }
  if (Math.max(...heights) - Math.min(...heights) > 1) fails.push('tasks: the lanes are ' + heights.map(r1).join(', ') + ' px tall, not one height');
  for (let i = 1; i < boxes.length; i++) {
    const gap = boxes[i].left - boxes[i - 1].right;
    if (Math.abs(gap - 16) > 0.6) fails.push('tasks: ' + r1(gap) + ' px between lane ' + i + ' and lane ' + (i + 1) + ', expected 16');
  }
  if (Math.abs(boxes[0].left - bb.left) > 1 || Math.abs(boxes[3].right - bb.right) > 1) fails.push('tasks: the lanes run x ' + r1(boxes[0].left) + ' to ' + r1(boxes[3].right) + ' but the board is x ' + r1(bb.left) + ' to ' + r1(bb.right) + ', so it does not fill the width');
  if (bb.right < 2400) fails.push('tasks: the board ends at x ' + r1(bb.right) + ', short of the right edge');
  // The lanes start beside the clock wing, not under the clock.
  const clk = document.querySelector('.clk-date');
  if (clk && bb.left < clk.getBoundingClientRect().left + 100) fails.push('tasks: the board starts at x ' + r1(bb.left) + ', over the clock');
  // Every text is 16 px or larger.
  const small = [];
  for (const el of root.querySelectorAll('.tb *')) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && parseFloat(getComputedStyle(el).fontSize) < 16 - 0.01) small.push(el.className || el.tagName);
  }
  if (small.length) fails.push('tasks: ' + small.length + ' texts under 16 px (' + small.slice(0, 3).join(', ') + ')');
  // Labels whole: one line, nothing cut. (A row title may fade at the edge; it never takes an ellipsis. The add reason may take two lines; its own check below keeps it whole.)
  const labels = root.querySelectorAll('.tb-name, .tb-tot, .tb-due, .tb-est, .tb-chip, .tb-addchip, .tb-addgo, .tb-addx, .tb-sum:not(.tb-adderr), .tb-more-row, .tb-open, .tb-fact:not(.tb-listname), .tb-tag');
  for (const el of labels) {
    const b = el.getBoundingClientRect();
    if (b.width === 0) continue;
    const cs = getComputedStyle(el);
    const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.3;
    const pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    // A button has a fixed height, so a wrapped button label shows as text taller than its line, measured on its text.
    const range = document.createRange();
    range.selectNodeContents(el);
    const th = range.getBoundingClientRect().height;
    if (th > line * 1.5 + 1 || el.scrollWidth > el.clientWidth + 1) { fails.push('tasks: the label "' + el.textContent.trim() + '" wraps or is cut off'); break; }
  }
  for (const el of root.querySelectorAll('.tb-title')) {
    if (getComputedStyle(el).textOverflow === 'ellipsis') { fails.push('tasks: a row title takes an ellipsis'); break; }
  }
  // A closed row is at least 40 px tall (a long title wraps and the row grows).
  for (const li of root.querySelectorAll('.tb-row:not(.open)')) {
    const h = li.getBoundingClientRect().height;
    if (h > 0 && h < 40 - 0.5) { fails.push('tasks: a closed row is ' + r1(h) + ' px tall, expected at least 40'); break; }
  }
  // A card's title is two lines at most; one that runs past line two fades out (a mask, never dots), and one that fits is not faded.
  const sizes = new Set();
  for (const el of root.querySelectorAll('.tb-title')) {
    if (el.getBoundingClientRect().width === 0) continue;
    const cs = getComputedStyle(el);
    const lineH = parseFloat(cs.lineHeight) || 26;
    const masked = (cs.maskImage && cs.maskImage !== 'none') || (cs.webkitMaskImage && cs.webkitMaskImage !== 'none');
    const cutOff = el.scrollHeight > el.clientHeight + 1;
    {
      if (el.getBoundingClientRect().height > lineH * 2 + 1) { fails.push('tasks: the row title "' + el.textContent.trim().slice(0, 30) + '" runs to a third line'); break; }
      if (cutOff && !masked) { fails.push('tasks: the row title "' + el.textContent.trim().slice(0, 30) + '" is cut at line two with no fade'); break; }
      if (!cutOff && masked) { fails.push('tasks: the row title "' + el.textContent.trim().slice(0, 30) + '" fits two lines but fades'); break; }
      if (cutOff && masked) {
        // The fade ends on line two's last visible text: its end stop (read from the drawn mask; a percent or no stop is the box edge) is within 3 px of where line two's text ends.
        const box = el.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(el);
        let textEnd = 0;
        for (const rc of range.getClientRects()) if (rc.width > 0 && rc.top - box.top >= lineH - 4 && rc.top - box.top < lineH * 2 - 4) textEnd = Math.max(textEnd, rc.right - box.left);
        const mask = (cs.maskImage && cs.maskImage !== 'none' ? cs.maskImage : cs.webkitMaskImage) || '';
        const grads = mask.split(/(?=linear-gradient\()/).filter(Boolean);
        const last = (grads[grads.length - 1] || '').replace(/calc\([^()]*(\([^()]*\)[^()]*)*\)/g, 'CALC');
        const tail = /rgba\(0, 0, 0, 0\)\s*([\d.]+)px/.exec(last);
        const fadeEnd = tail ? parseFloat(tail[1]) : box.width;
        if (textEnd > 0 && Math.abs(fadeEnd - textEnd) > 3) { fails.push('tasks: the row title "' + el.textContent.trim().slice(0, 30) + '" fade ends at ' + r1(fadeEnd) + ' px but line two\'s last text ends at ' + r1(textEnd) + ' px'); break; }
      }
      sizes.add(cs.fontSize);
    }
  }
  if (sizes.size > 1) fails.push('tasks: closed-row titles use ' + sizes.size + ' sizes (' + [...sizes].join(', ') + '), expected one');
  const qs = new URLSearchParams(location.search);
  const qs0 = qs;
  const clicks = qs0.get('click') || '';
  // Rows stay inside their lane (the rows a scroll away are clipped by the list on purpose).
  for (const [i, lane] of lanes.entries()) {
    const list = lane.querySelector('.tb-list');
    const lb = boxes[i];
    if (list) {
      const sb = list.getBoundingClientRect();
      if (sb.bottom > lb.bottom + 0.5 || sb.right > lb.right + 0.5) fails.push('tasks: lane ' + (i + 1) + ' list sticks out of its lane');
      for (const li of list.children) {
        const b = li.getBoundingClientRect();
        if (b.top >= sb.top - 0.5 && b.bottom <= sb.bottom + 0.5 && b.right > lb.right + 0.5) { fails.push('tasks: a row in lane ' + (i + 1) + ' sticks out of its lane'); break; }
      }
    }
    // The foot fade: the list is masked only while it overflows and is not scrolled to its end; the wall's shared bar (no scrollbar rules of its own); no "plus N more" row.
    if (list) {
      const cs = getComputedStyle(list);
      const over = list.scrollHeight - list.clientHeight > 1;
      const end = !over || list.scrollHeight - list.scrollTop - list.clientHeight < 4;
      const masked = (cs.maskImage && cs.maskImage !== 'none') || (cs.webkitMaskImage && cs.webkitMaskImage !== 'none');
      if (over && !end && !masked) fails.push('tasks: lane ' + (i + 1) + ' has more rows below and no fade at its foot');
      if ((!over || end) && masked) fails.push('tasks: lane ' + (i + 1) + ' fades at its foot with nothing more below');
      if (cs.scrollbarWidth === 'thin') fails.push('tasks: lane ' + (i + 1) + ' sets its own scrollbar width');
      if (over && !/auto|scroll/.test(cs.overflowY)) fails.push('tasks: lane ' + (i + 1) + ' has more rows than fit and does not scroll');
    }
    if (lane.querySelector('.tb-more-row')) fails.push('tasks: lane ' + (i + 1) + ' still has a "plus N more" row');
  }
  const clickQ = qs.get('click') || '';
  // Cards (v4-a): every closed card is the same height (two 26 px lines, 7 px above and below, the 1 px rule), whatever it holds, and carries one list
  // dot between the check circle and the title (filled in the list's colour, a hollow ring for no list) that the check circle never covers.
  {
    const cards = [...root.querySelectorAll('.tb-lane .tb-row')].filter((li) => li.getBoundingClientRect().height > 0);
    const hs = [...new Set(cards.map((li) => r1(li.getBoundingClientRect().height)))];
    if (hs.length > 1) fails.push('tasks: the closed cards are not one height (' + hs.sort((a, b) => a - b).join(', ') + ' px)');
    else if (hs.length && Math.abs(hs[0] - 67) > 0.6) fails.push('tasks: a closed card is ' + hs[0] + ' px tall, expected 67 (two lines and the rule)');
    for (const li of cards) {
      if (li.classList.contains('pending')) continue;
      const dot = li.querySelector('.tb-main > .tb-ldot');
      const name = (li.querySelector('.tb-title')?.textContent || '').trim().slice(0, 30);
      if (!dot) { fails.push('tasks: the card "' + name + '" has no list dot'); break; }
      const db = dot.getBoundingClientRect();
      const tb = li.querySelector('.tb-title').getBoundingClientRect();
      const ck = li.querySelector('.tb-check')?.getBoundingClientRect();
      if (db.width < 10 || db.height < 10) { fails.push('tasks: the list dot of "' + name + '" is ' + r1(db.width) + ' by ' + r1(db.height) + ' px'); break; }
      if (db.right > tb.left + 0.5 || (ck && db.left < ck.right - 0.5)) { fails.push('tasks: the list dot of "' + name + '" is not between the check circle and the title'); break; }
      const cs = getComputedStyle(dot);
      const hollow = dot.classList.contains('none');
      const fill = cs.backgroundColor;
      if (hollow ? fill !== 'rgba(0, 0, 0, 0)' : fill === 'rgba(0, 0, 0, 0)') { fails.push('tasks: the list dot of "' + name + '" is ' + (hollow ? 'filled with no list' : 'not filled for its list')); break; }
      // A closed card clips below only: the dot hanging into the gap after the check circle is drawn whole.
      if (getComputedStyle(li.querySelector('.tb-main')).overflowX !== 'visible') { fails.push('tasks: the card clips sideways, so the dot of "' + name + '" is cut'); break; }
      const desc = (li.querySelector('.tb-main').getAttribute('aria-describedby') || '').split(' ').map((d) => document.getElementById(d)?.textContent || '').join(' ');
      if (!/List .+\.|No list\./.test(desc)) { fails.push('tasks: the card "' + name + '" does not name its list to a screen reader'); break; }
    }
  }
  // The list menu (v3-a): one "All lists" chip after Find opens a menu on the stage: All lists, then each list with its dot and its open task count, items
  // at least 40 px, names whole and 16 px or larger. A picked list narrows every lane: each card shown is in that list, the lane counts count the cards,
  // the chip reads the list name and the summary says "in" it.
  {
    const chip = root.querySelector('.tb-lists');
    const find = root.querySelector('.tb-find');
    if (!chip) fails.push('tasks: the list chip is missing');
    else {
      const cb = chip.getBoundingClientRect();
      if (find && cb.left < find.getBoundingClientRect().right - 0.5) fails.push('tasks: the list chip is not after Find');
      if (chip.scrollWidth > chip.clientWidth + 1) fails.push('tasks: the list chip label is cut off');
    }
    const lmenu = document.querySelector('.tb-list-menu, [role="menu"][aria-label="Show list"]');
    const menuRun = /\.tb-lists\s*$/.test(clickQ);
    if (menuRun && !lmenu) fails.push('tasks: the list chip did not open its menu');
    if (lmenu) {
      const mb = lmenu.getBoundingClientRect();
      if (mb.left < -0.5 || mb.right > innerWidth + 0.5 || mb.top < -0.5 || mb.bottom > innerHeight + 0.5) fails.push('tasks: the list menu leaves the screen');
      const items = [...lmenu.querySelectorAll('[role="menuitemradio"]')];
      if (!items.length || !/All lists/.test(items[0].textContent)) fails.push('tasks: the list menu does not start with All lists');
      for (const [k, it] of items.entries()) {
        const ib = it.getBoundingClientRect();
        if (ib.height < 39.5) { fails.push('tasks: a list menu item is ' + r1(ib.height) + ' px tall'); break; }
        if (k > 0 && !it.querySelector('.tb-ldot')) { fails.push('tasks: the list "' + it.textContent.trim() + '" has no dot in the menu'); break; }
        if (!/^\d+$/.test(it.querySelector('.tb-mi-count')?.textContent.trim() || '')) { fails.push('tasks: the list menu item "' + it.textContent.trim() + '" has no count'); break; }
        const nm = it.querySelector('.tb-mi-lname');
        if (!nm || nm.scrollWidth > nm.clientWidth + 1 || parseFloat(getComputedStyle(nm).fontSize) < 15.99) { fails.push('tasks: the list menu name "' + (nm?.textContent || '').trim() + '" is cut or small'); break; }
        // A wrapped name stays inside its item, and the item inside the menu (or the menu scrolls to it).
        const nb = nm.getBoundingClientRect();
        if (nb.top < ib.top - 0.5 || nb.bottom > ib.bottom + 0.5) { fails.push('tasks: the list menu name "' + nm.textContent.trim() + '" spills out of its item'); break; }
        // Two lines at most; one cut there fades at the end of line two (the card title's mask), and the item names it in full.
        const lh = parseFloat(getComputedStyle(nm).lineHeight);
        if (!(nb.height <= 2 * lh + 0.5)) { fails.push('tasks: the list menu name "' + nm.textContent.trim().slice(0, 24) + '" runs past two lines (' + r1(nb.height) + ' px)'); break; }
        if (nm.scrollHeight > nm.clientHeight + 1) {
          const mask = getComputedStyle(nm).maskImage || getComputedStyle(nm).webkitMaskImage || 'none';
          if (!nm.classList.contains('clip') || mask === 'none') { fails.push('tasks: the list menu name "' + nm.textContent.trim().slice(0, 24) + '" is cut with no fade'); break; }
          const full = nm.textContent.trim();
          if (it.getAttribute('title') !== full || !(it.getAttribute('aria-label') || '').startsWith(full)) { fails.push('tasks: the cut list menu name "' + full.slice(0, 24) + '" is not in its item title and name'); break; }
        }
      }
      if (lmenu.scrollHeight > lmenu.clientHeight + 1 && getComputedStyle(lmenu).overflowY === 'visible') fails.push('tasks: the list menu items spill past the menu');
      const tot = items[0] ? Number(items[0].querySelector('.tb-mi-count')?.textContent) : NaN;
      const shown = root.querySelectorAll('.tb-lane .tb-row').length;
      if (tot !== shown) fails.push('tasks: All lists counts ' + tot + ', the lanes show ' + shown);
    }
    const pickRun = /\.tb-mi-list:nth-child\(\d+\)\s*$/.test(clickQ);
    if (pickRun) {
      const name = chip?.querySelector('.tb-lists-name')?.textContent.trim() || '';
      if (!name || name === 'All lists') fails.push('tasks: after a pick the list chip still reads "' + name + '"');
      let total = 0;
      for (const lane of root.querySelectorAll('.tb-lane')) {
        const rows = [...lane.querySelectorAll('.tb-row')];
        total += rows.length;
        const off = rows.find((li) => (li.querySelector('.tb-ldot')?.getAttribute('data-list') || '') !== name);
        if (off) { fails.push('tasks: a card outside "' + name + '" is still shown (' + (off.querySelector('.tb-title')?.textContent || '').trim().slice(0, 30) + ')'); break; }
        const n = Number(lane.querySelector('.tb-tot b')?.textContent);
        if (n !== rows.length) { fails.push('tasks: lane ' + lane.getAttribute('data-lane') + ' counts ' + n + ' with ' + rows.length + ' cards shown'); break; }
      }
      if (!total) fails.push('tasks: the picked list "' + name + '" shows no card');
      const sum = root.querySelector('.tb-sum')?.textContent || '';
      if (!sum.includes(total + ' shown in ' + name)) fails.push('tasks: the summary reads "' + sum + '", expected "' + total + ' shown in ' + name + '"');
    }
  }
  // The editor over the board (v2-c, drawn 1.36 times Meet's editor): a tap on a card opens one dialog on a veil over the stage, 1034 px wide (1537 with a
  // checklist), inside the screen and the stage, focus in its title, with the task's title, tag chips showing their glyphs; Save writes and closes it (a quadrant change moves the card), Cancel closes it with nothing written, a failed save keeps it open
  // with the reason whole.
  {
    const dlg = document.querySelector('.tb-ed-card[role="dialog"]');
    // A right-click on a card opens its row menu, not the editor.
    const opened = /\.tb-main(\s*>>|\s*$)/.test(clickQ.replace(/ctx:[^>]*/g, ''));
    const saveRun = /mtk-btn-go\s*$/.test(clickQ);
    const cancelRun = /mtk-btn:not\(\.mtk-btn-go\)\s*$/.test(clickQ);
    const failRun = /editfail=1/.test(location.search);
    if (opened && !saveRun && !cancelRun && !dlg) fails.push('tasks: a tap on a card did not open the editor');
    if (opened && failRun && saveRun && !dlg) fails.push('tasks: a failed save closed the editor');
    if (opened && !failRun && (saveRun || cancelRun) && dlg) fails.push('tasks: the editor is still open after ' + (saveRun ? 'Save' : 'Cancel'));
    if (dlg) {
      const db = dlg.getBoundingClientRect();
      if (db.left < -0.5 || db.right > innerWidth + 0.5 || db.top < -0.5 || db.bottom > innerHeight + 0.5) fails.push('tasks: the editor leaves the screen (y ' + r1(db.top) + ' to ' + r1(db.bottom) + ')');
      const wantW = dlg.querySelector('.tb-ed-check') ? 1537 : 1034;
      if (Math.abs(db.width - wantW) > 1) fails.push('tasks: the editor is ' + r1(db.width) + ' px wide, expected ' + wantW);
      const veil = dlg.closest('.tb-ed-veil');
      const stage = document.querySelector('.stage');
      if (!veil || !stage) fails.push('tasks: the editor has no veil over the stage');
      else {
        const vb = veil.getBoundingClientRect();
        const sb = stage.getBoundingClientRect();
        // With or without a checklist the card fits the stage's 720 px height (a long title stays one line; a long checklist scrolls).
        if (db.top < sb.top - 0.5 || db.bottom > sb.bottom + 0.5) fails.push('tasks: the editor leaves the stage (y ' + r1(db.top - sb.top) + ' to ' + r1(db.bottom - sb.top) + ' of ' + r1(sb.height) + ')');
        if (Math.abs(vb.left - sb.left) > 1 || Math.abs(vb.right - sb.right) > 1 || Math.abs(vb.top - sb.top) > 1 || Math.abs(vb.bottom - sb.bottom) > 1) fails.push('tasks: the editor veil does not cover the stage');
      }
      // The board behind is inert while the editor is open (a tick or a tap there cannot lose the draft).
      const place = document.querySelector('.tasks-place');
      if (!place || !place.inert) fails.push('tasks: the board behind the editor is not inert');
      // The list hint (a task in a list: how to move it back to the default list) is whole, 16 px or larger, inside the card.
      const hint = dlg.querySelector('.mtk-ed-hint');
      if (hint) {
        const hb = hint.getBoundingClientRect();
        if (hint.scrollWidth > hint.clientWidth + 1 || hb.right > db.right + 0.5 || hb.bottom > db.bottom + 0.5 || parseFloat(getComputedStyle(hint).fontSize) < 15.99) fails.push('tasks: the editor list hint is cut, small or outside the editor');
      }
      // The editor fits without scrolling (b5 carries four tags, two rows of chips).
      const inner = dlg.querySelector('.mtk-card');
      if (inner && inner.scrollHeight > inner.clientHeight + 1) fails.push('tasks: the editor scrolls (' + inner.scrollHeight + ' px of fields in ' + inner.clientHeight + ')');
      // Tag chips show the tag's own glyph (19 px) in place of the dot; a tag with no icon keeps the dot.
      const chips = [...dlg.querySelectorAll('.mtk-tag')];
      for (const chip of chips) {
        const svg = chip.querySelector('.mtk-tag-ic svg');
        const dot = chip.querySelector(':scope > i');
        const sz = svg ? svg.getBoundingClientRect() : null;
        if (!dot && (!sz || Math.abs(sz.width - 19) > 0.5 || Math.abs(sz.height - 19) > 0.5)) { fails.push('tasks: the editor tag chip "' + chip.textContent.trim() + '" shows no 19 px glyph'); break; }
      }
      if (chips.length > 0 && !chips.some((c) => c.querySelector('.mtk-tag-ic svg'))) fails.push('tasks: no editor tag chip shows a glyph');
      // The checklist (a task with subtasks): a column right of the fields, its top and bottom level with theirs, label and hint whole inside the
      // card, ticks 30 px round marks (the board's 22 px times 1.36), a long list scrolling inside the column rather than growing the card.
      const check = dlg.querySelector('.tb-ed-check');
      if (check) {
        const list = check.querySelector('.tb-ed-subs');
        const head = check.querySelector('.tb-ed-check-head');
        const cb = check.getBoundingClientRect();
        const grid = dlg.querySelector('.mtk-ed-grid');
        const gb = grid ? grid.getBoundingClientRect() : null;
        if (cb.right > db.right + 0.5 || cb.bottom > db.bottom + 0.5 || !head || !list) fails.push('tasks: the editor checklist sticks out of the editor');
        else if (!gb || cb.left < gb.right + 0.5) fails.push('tasks: the editor checklist is not a column right of the fields');
        else if (Math.abs(cb.top - gb.top) > 1 || Math.abs(cb.bottom - gb.bottom) > 1) fails.push('tasks: the editor checklist is not as tall as the fields (' + r1(cb.height) + ' px against ' + r1(gb.height) + ')');
        else {
          const lb = list.getBoundingClientRect();
          const rows = list.querySelectorAll('.tb-subrow');
          if (rows.length === 0) fails.push('tasks: the editor checklist has no rows');
          if (list.scrollHeight > list.clientHeight + 1 && getComputedStyle(list).overflowY !== 'auto') fails.push('tasks: the editor checklist is cut and does not scroll');
          for (const row of rows) {
            const ck = row.querySelector('.ck').getBoundingClientRect();
            if (Math.abs(ck.width - 30) > 0.5 || row.scrollWidth > row.clientWidth + 1) { fails.push('tasks: an editor checklist row is cut or its tick is not 30 px'); break; }
          }
        }
      }
      const nameEl = dlg.querySelector('.mtk-ed-name');
      if (!nameEl || !nameEl.value.trim()) fails.push('tasks: the editor title is empty');
      if (!failRun && document.activeElement !== nameEl) fails.push('tasks: focus is not in the editor title');
      for (const el of dlg.querySelectorAll('button, .mtk-label, .mtk-ed-title')) {
        if (el.closest('.tb-ed-subs')) continue; // checklist rows scroll inside their own box (checked below)
        const b = el.getBoundingClientRect();
        if (b.width > 0 && (b.right > db.right + 0.5 || b.bottom > db.bottom + 0.5)) { fails.push('tasks: "' + el.textContent.trim().slice(0, 24) + '" sticks out of the editor'); break; }
      }
      if (failRun && saveRun) {
        const err = dlg.querySelector('.mtk-ed-error');
        if (!err || !/^Could not save: /.test(err.textContent)) fails.push('tasks: a failed save shows no reason');
        else if (err.scrollWidth > err.clientWidth + 1) fails.push('tasks: the failed save reason is cut off');
      }
    }
    if (saveRun && !failRun) {
      const lane = (/mtk-quad\[data-q=(q\d)\]/.exec(clickQ) || [])[1];
      const task = (/\.tb-row\[data-task=(\w+)\] \.tb-main/.exec(clickQ) || [])[1];
      const li = task && root.querySelector('.tb-row[data-task="' + task + '"]');
      if (lane && task && li?.closest('.tb-lane')?.getAttribute('data-lane') !== lane) fails.push('tasks: after Save the card is not in lane ' + lane);
    }
    if (cancelRun) {
      const task = (/\.tb-row\[data-task=(\w+)\] \.tb-main/.exec(clickQ) || [])[1];
      const li = task && root.querySelector('.tb-row[data-task="' + task + '"]');
      if (task && li?.closest('.tb-lane')?.getAttribute('data-lane') !== 'q2') fails.push('tasks: Cancel moved the card');
    }
  }
  // A closed row's right column (vote 1A): the due chip and estimate on its first line, the tag tile and marks (subtasks, notes, links, files) on a second line
  // under them, right aligned, all inside the column and the row. The title sits beside the column, never over it; nothing sits under the title. Every card is one fixed height (v4-a,
  // checked above). Nothing overlaps.
  for (const li of root.querySelectorAll('.tb-row:not(.open)')) {
    const rc = li.querySelector('.tb-rc');
    const titleEl = li.querySelector('.tb-title');
    if (!titleEl || li.getBoundingClientRect().height === 0) continue;
    const main = li.querySelector('.tb-main').getBoundingClientRect();
    const title = titleEl.getBoundingClientRect();
    const name = titleEl.textContent.trim().slice(0, 30);
    const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const rowB = li.getBoundingClientRect();
    if (!rc) continue;
    const col = rc.getBoundingClientRect();
    if (col.right > main.right + 0.5 || col.left < main.left - 0.5 || col.top < main.top - 0.5 || col.bottom > main.bottom + 0.5) { fails.push('tasks: the right column of "' + name + '" sticks out of the row'); break; }
    if (col.left < title.right - 0.5 && col.top < title.bottom - 0.5 && col.bottom > title.top + 0.5 && hit(col, title)) { fails.push('tasks: the right column overlaps the title "' + name + '"'); break; }
    if (title.width < 140) { fails.push('tasks: the right column leaves the title "' + name + '" only ' + r1(title.width) + ' px'); break; }
    const room = main.right - title.left;
    if (title.width < room * 0.55 - 1) { fails.push('tasks: the right column squeezes the title "' + name + '" to ' + r1(title.width) + ' px, under 55% of the row after the list dot (' + r1(room * 0.55) + ' px)'); break; }
    // Nothing sits under the title: every piece of the closed row's content is beside it or inside the column.
    for (const el of li.querySelectorAll('.tb-main .tb-due, .tb-main .tb-est, .tb-main .t-tag, .tb-main .tb-marks')) {
      const eb = el.getBoundingClientRect();
      if (eb.width === 0) continue;
      if (eb.top >= title.bottom - 0.5 && eb.left < title.right - 0.5) { fails.push('tasks: something sits under the title "' + name + '"'); break; }
      // The due chip and the estimate hang 1 px above and below the column on purpose (margin-block -1px); marks stay inside it.
      const hang = el.matches('.tb-due, .tb-est') ? 1.5 : 0.5;
      if (eb.left < col.left - 0.5 || eb.right > col.right + 0.5 || eb.top < col.top - hang || eb.bottom > col.bottom + hang) { fails.push('tasks: a mark or chip of "' + name + '" is outside its right column'); break; }
    }
    // Right aligned: the chips and the marks end at the column's right edge.
    for (const line of rc.querySelectorAll('.tb-rc-top, .tb-rc-marks')) {
      const lb = line.getBoundingClientRect();
      if (lb.width > 0 && Math.abs(lb.right - col.right) > 1) { fails.push('tasks: a line of the right column of "' + name + '" is not right aligned'); break; }
    }
    // One line each: the marks do not wrap.
    for (const marks of rc.querySelectorAll('.tb-marks, .tb-rc-marks')) {
      const mb = marks.getBoundingClientRect();
      if (mb.height > 32) { fails.push('tasks: the marks of "' + name + '" wrap onto ' + r1(mb.height) + ' px'); break; }
    }
    // With a chip or an estimate, the marks are the second line; without one they take the first.
    const top = rc.querySelector('.tb-rc-top');
    const mk = rc.querySelector('.tb-rc-marks');
    if (top && mk && mk.getBoundingClientRect().top < top.getBoundingClientRect().bottom - 0.5) fails.push('tasks: the marks of "' + name + '" are not under the due chip and estimate');
    if (!top && mk && Math.abs(mk.getBoundingClientRect().top - col.top) > 1) fails.push('tasks: the marks of "' + name + '" are not on the top line with no chip or estimate');
    // Nothing overlaps inside the column.
    const bits = [...rc.querySelectorAll('.tb-due, .tb-est, .t-tag, .tb-sub, .tb-mk')].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
    for (let i = 0; i < bits.length; i++) for (let j = i + 1; j < bits.length; j++) if (hit(bits[i], bits[j])) { fails.push('tasks: two marks or chips overlap on "' + name + '"'); i = bits.length; break; }
  }
  // The left column under the clock: the count cards, the time bar card (always there) and Create a Task, in that order, inside the
  // band, one 16 px or larger text size, each part whole; the Now lane is gone.
  if (root.querySelector('.tb-now, .tb-slot, .tb-nowchip, .tb-now-btn')) fails.push('tasks: a Now part is still on the page');
  const wing = root.querySelector('.wing');
  if (!wing) fails.push('tasks: the left column is missing');
  else {
    const wb = wing.getBoundingClientRect();
    const kids = [...wing.children].filter((e) => e.getBoundingClientRect().height > 0);
    const names = kids.map((e) => e.className.split(' ')[0]);
    const want = 'tp-tiles,tp-free,tb-addbar';
    if (names.join(',') !== want) fails.push('tasks: the left column runs ' + names.join(', ') + ', expected ' + want.replaceAll(',', ', '));
    const dateEl = document.querySelector('.clk-date');
    if (dateEl && wb.top + 172 < dateEl.getBoundingClientRect().bottom + 4 - 0.5) fails.push('tasks: the left column starts over the date line');
    for (const [i, el] of kids.entries()) {
      const b = el.getBoundingClientRect();
      if (b.left < wb.left - 0.5 || b.right > wb.right + 0.5 || b.bottom > floor + 0.5 || b.top < 19.5) fails.push('tasks: the left column part "' + names[i] + '" sticks out (x ' + r1(b.left) + ' to ' + r1(b.right) + ', y ' + r1(b.top) + ' to ' + r1(b.bottom) + ')');
      if (i > 0 && b.top < kids[i - 1].getBoundingClientRect().bottom - 0.5) fails.push('tasks: the left column part "' + names[i] + '" overlaps the one above');
    }
    if (wb.width < 380 || wb.width > 384) fails.push('tasks: the left column is ' + r1(wb.width) + ' px wide, expected 382');
    if (wb.right + 30 - 0.5 > bb.left + 0.5 || bb.left - wb.right > 31) fails.push('tasks: ' + r1(bb.left - wb.right) + ' px between the left column and the lanes, expected 30');
    const tilesEl = wing.querySelector('.tp-tiles');
    if (tilesEl && Math.abs(tilesEl.getBoundingClientRect().height - 56) > 1) fails.push('tasks: the count cards are ' + r1(tilesEl.getBoundingClientRect().height) + ' px tall, expected 56');
    for (const chip of wing.querySelectorAll('.tb-addlanes .tb-addchip')) {
      if (parseFloat(getComputedStyle(chip).borderTopWidth) !== 2) { fails.push('tasks: a lane chip has a ' + getComputedStyle(chip).borderTopWidth + ' border, expected 2px on every lane chip so picking one moves nothing'); break; }
    }
    for (const chip of wing.querySelectorAll('.tb-addlanes .tb-addchip[aria-pressed="false"]')) {
      const cs = getComputedStyle(chip);
      if (cs.outlineStyle === 'none' || parseFloat(cs.outlineWidth) < 1 || /rgba\(\d+, \d+, \d+, 0\)$/.test(cs.outlineColor)) { fails.push('tasks: an unpicked lane chip has no visible outline'); break; }
    }
    const tiny = [];
    for (const el of wing.querySelectorAll('*')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (own && el.getBoundingClientRect().width > 0 && parseFloat(getComputedStyle(el).fontSize) < 16 - 0.01) tiny.push(el.className || el.tagName);
    }
    if (tiny.length) fails.push('tasks: ' + tiny.length + ' left column texts under 16 px (' + tiny.slice(0, 3).join(', ') + ')');
    // Count cards: two, side by side, one height and one width, 16 px apart; each reads a number or a dash over a label that stays on one line.
    if (tilesEl) {
      const cards = [...tilesEl.querySelectorAll('.tp-tile')];
      if (cards.length !== 2) fails.push('tasks: ' + cards.length + ' count cards, expected 2');
      else {
        const [c1, c2] = cards.map((e) => e.getBoundingClientRect());
        if (Math.abs(c1.height - c2.height) > 0.5) fails.push('tasks: the count cards differ in height (' + r1(c1.height) + ' and ' + r1(c2.height) + ' px)');
        if (Math.abs(c1.width - c2.width) > 1) fails.push('tasks: the count cards differ in width (' + r1(c1.width) + ' and ' + r1(c2.width) + ' px)');
        if (Math.abs(c2.left - c1.right - 16) > 0.5) fails.push('tasks: ' + r1(c2.left - c1.right) + ' px between the count cards, expected 16');
        if (Math.abs(c1.top - c2.top) > 0.5) fails.push('tasks: the count cards do not sit side by side');
        for (const el of cards) {
          const label = el.querySelector('.tp-tile-l');
          const num = el.querySelector('.tp-tile-n');
          if (label.getBoundingClientRect().height > 24 || label.scrollWidth > label.clientWidth + 1 || label.getBoundingClientRect().right > el.getBoundingClientRect().right + 0.5) fails.push('tasks: the count card label "' + label.textContent.trim() + '" wraps or is cut off');
          if (num.scrollWidth > el.clientWidth + 1 || num.getBoundingClientRect().right > el.getBoundingClientRect().right - 0.5) fails.push('tasks: the count "' + num.textContent.trim() + '" is wider than its card');
          if (!/^(\d+|\u2013)$/.test(num.textContent.trim())) fails.push('tasks: a count card reads "' + num.textContent.trim() + '"');
          const nb = num.getBoundingClientRect();
          const lb = label.getBoundingClientRect();
          const eb = el.getBoundingClientRect();
          // Short card: the number and the label share one line, centred in the card, no empty space above.
          const mid = (r) => (r.top + r.bottom) / 2;
          // 12 px of room from the card's outer edge to the number on the left and to the label's last letter on the right, at the biggest counts too.
          const edge = Math.min(nb.left - eb.left, eb.right - lb.right);
          if (edge < 11.5) fails.push('tasks: the count card "' + label.textContent.trim() + '" keeps only ' + r1(edge) + ' px from its edge, expected 12');
          if (nb.right > lb.left + 1 || nb.top < eb.top - 0.5 || nb.bottom > eb.bottom + 0.5 || lb.top < eb.top - 0.5 || lb.bottom > eb.bottom + 0.5 || Math.abs(mid(nb) - mid(eb)) > 3 || Math.abs(mid(lb) - mid(eb)) > 4) fails.push('tasks: the count card "' + label.textContent.trim() + '" holds its number and label badly (number ' + r1(nb.left) + ' to ' + r1(nb.right) + ', y ' + r1(nb.top) + ' to ' + r1(nb.bottom) + ', label x ' + r1(lb.left) + ', y ' + r1(lb.top) + ' to ' + r1(lb.bottom) + ', card y ' + r1(eb.top) + ' to ' + r1(eb.bottom) + ')');
        }
      }
    }
    // The time bar card: its words are on one line (free time during the working day, "Day over" after it or while the calendar cannot be read),
    // the bar sits inside the card and is split by lane, and the facts line is one line with both counts.
    const fr = wing.querySelector('.tp-free');
    if (fr) {
      const fb = fr.getBoundingClientRect();
      const t = fr.querySelector('.tp-free-txt');
      const text = t.textContent.trim();
      const lateNow = /[?&]at=[^&]*T(1[7-9]|2\d)%3A/.test(location.search);
      const noCal = !lateNow && /meet=(signedout|failing|off)/.test(location.search);
      const dayOverNow = lateNow || noCal;
      const wantWords = lateNow ? /^Day over, \S+( \S+)? on the board$/ : noCal ? /^Calendar not read, \S+( \S+)? on the board$/ : /^\S+( \S+)? free, \S+( \S+)? on the board$/;
      if (!wantWords.test(text)) fails.push('tasks: the time bar card reads "' + text + '", expected ' + (lateNow ? '"Day over, ... on the board"' : noCal ? '"Calendar not read, ... on the board"' : '"... free, ... on the board"'));
      if (t.getBoundingClientRect().height < 10) fails.push('tasks: the time bar card line is missing, the card reads "' + text + '" but shows no words');
      if (t.scrollWidth > t.clientWidth + 1 || t.getBoundingClientRect().height > 24) fails.push('tasks: the time bar card line wraps or is cut off');
      const bar = fr.querySelector('.tp-free-bar');
      const bb2 = bar.getBoundingClientRect();
      if (bb2.left < fb.left - 0.5 || bb2.right > fb.right + 0.5 || bb2.top < fb.top - 0.5 || bb2.bottom > fb.bottom + 0.5) fails.push('tasks: the time bar sticks out of its card');
      const segs = [...bar.querySelectorAll('i')].filter((e) => e.getBoundingClientRect().width > 0);
      const onBoard = text.split(', ').pop().replace(' on the board', '');
      if (onBoard !== '0m' && segs.length === 0) fails.push('tasks: the time bar shows no lane colours for "' + onBoard + '" on the board');
      if (segs.some((e) => e.getBoundingClientRect().right > bb2.right + 0.5)) fails.push('tasks: a lane colour runs past the end of the time bar');
      if (dayOverNow && onBoard !== '0m') {
        const used = segs.reduce((a, e) => a + e.getBoundingClientRect().width, 0);
        if (used < bb2.width * 0.9) fails.push('tasks: after the day the lane colours fill only ' + r1(used) + ' of ' + r1(bb2.width) + ' px of the time bar');
      }
      const facts = fr.querySelector('.tp-free-facts');
      // The facts stay whole even while Create a Task shows a reason: the reason sits inside the add box, so nothing above it gives way.
      const ft = facts.textContent.trim();
      const shown = [...facts.children].filter((c) => c.getBoundingClientRect().width > 0).length;
      if (shown !== 2 || !/^(\d+|\u2013) due tomorrow(\d+|\u2013) with no estimate$/.test(ft)) fails.push('tasks: the facts line reads "' + ft + '"' + (wing.querySelector('.tb-adderr') ? ' while a reason shows' : ''));
      const fkb = facts.getBoundingClientRect();
      if (facts.scrollWidth > facts.clientWidth + 1 || fkb.height > 24 || [...facts.children].some((c) => c.getBoundingClientRect().height > 24 || c.getBoundingClientRect().right > fb.right - 14 + 0.5)) fails.push('tasks: the facts line wraps or is cut off');
      if (fkb.bottom > fb.bottom - 4 + 0.5 || t.getBoundingClientRect().top < fb.top + 4 - 0.5) fails.push('tasks: the time bar card is too short for its words, bar and facts');
      if (Math.abs(fb.height - 92) > 1) fails.push('tasks: the time bar card is ' + r1(fb.height) + ' px tall, expected 92 (a reason in the add box must not change it)');
    }
  }
  // A ticked row inside its undo window ("Done." and the struck title, Undo) uses the board row's own title size, weight and line height, Undo
  // the board's button size, and never grows past the row it replaced (40 px for one line, 66 px for the two line title).
  const tickRow = document.querySelector('.tb-row.pending');
  if (tickRow) {
    const ref = document.querySelector('.tb-row:not(.pending):not(.open) .tb-title');
    const txt = tickRow.querySelector('.tick-text');
    const rb = tickRow.getBoundingClientRect();
    if (!ref || !txt) fails.push('tasks: no row title or ticked text to compare');
    else {
      const a = getComputedStyle(ref);
      const b = getComputedStyle(txt);
      for (const prop of ['fontSize', 'fontWeight', 'lineHeight', 'fontFamily']) {
        if (a[prop] !== b[prop]) fails.push('tasks: the ticked row text has ' + prop + ' ' + b[prop] + ', a normal row title has ' + a[prop]);
      }
      const s = tickRow.querySelector('.tick-text s');
      if (s && getComputedStyle(s).fontSize !== a.fontSize) fails.push('tasks: the struck title is ' + getComputedStyle(s).fontSize + ', a normal row title is ' + a.fontSize);
      // The row it replaced. A twin (same task copied under id + "b", `board=twin`) is an untouched row with the same marks and chips: the ticked row is exactly its height.
      // Without a twin: every card is the fixed two line height (66 px plus its 1 px rule), so the ticked row is that height too.
      const th = txt.getBoundingClientRect().height;
      const twin = document.querySelector('.tb-row[data-task="' + tickRow.getAttribute('data-task') + 'b"]');
      if (twin) {
        const tb = twin.getBoundingClientRect().height;
        if (Math.abs(rb.height - tb) > 0.5) fails.push('tasks: the ticked row is ' + r1(rb.height) + ' px tall, the same row untouched is ' + r1(tb) + ' px (rows below would jump)');
      } else {
        const card = [...document.querySelectorAll('.tb-row:not(.pending)')].find((li) => li.getBoundingClientRect().height > 0);
        const want = card ? card.getBoundingClientRect().height : 67;
        if (Math.abs(rb.height - want) > 0.5) fails.push('tasks: the ticked row is ' + r1(rb.height) + ' px tall, the row it replaced is ' + r1(want) + ' px');
      }
      const mk = getComputedStyle(txt).maskImage;
      if (txt.scrollHeight > txt.clientHeight + 1 && (!mk || mk === 'none')) fails.push('tasks: a ticked title over two lines is cut with no fade');
      if (txt.getBoundingClientRect().height > 52.5) fails.push('tasks: the ticked row text runs past two lines (' + r1(txt.getBoundingClientRect().height) + ' px)');
    }
    const act = tickRow.querySelector('.tick-act');
    if (act) {
      const ab = act.getBoundingClientRect();
      if (parseFloat(getComputedStyle(act).fontSize) > 18.01) fails.push('tasks: Undo is ' + getComputedStyle(act).fontSize + ', the board buttons are 18 px or less');
      if (ab.height > 36.5) fails.push('tasks: Undo is ' + r1(ab.height) + ' px tall');
      if (ab.right > rb.right + 0.5 || ab.left < rb.left - 0.5) fails.push('tasks: Undo sticks out of its row');
    }
  }
  // The day line: a thin line at rest (no full ribbon, no agents row), and with the pointer at the bottom edge the short calendar covers the foot, below every lane and every control in use.
  const line = document.querySelector('.rib-line');
  if (!line) fails.push('tasks: the thin day line is missing');
  if (document.querySelector('.main > .rib')) fails.push('tasks: the full ribbon is on the Tasks tab');
  const layerEl = document.querySelector('.t-day .u-work');
  if (!layerEl) fails.push('tasks: the short calendar layer is missing');
  else {
    const shownLayer = layerEl.hasAttribute('data-shown');
    const lb2 = layerEl.getBoundingClientRect();
    const wantUp = /rest:\.t-day/.test(clicks);
    if (wantUp && !shownLayer) fails.push('tasks: the pointer at the bottom edge did not bring the short calendar up');
    if (!wantUp && shownLayer) fails.push('tasks: the short calendar is up at rest');
    if (shownLayer) {
      const top2 = lb2.top;
      if (lb2.height > 110) fails.push('tasks: the short calendar is ' + r1(lb2.height) + ' px tall, expected about 104');
      for (const [i, b] of boxes.entries()) if (b.bottom > top2 + 0.5) fails.push('tasks: the short calendar covers lane ' + (i + 1));
      if (!layerEl.querySelector('.rib')) fails.push('tasks: the short calendar shows no ribbon');
      if (getComputedStyle(layerEl).visibility === 'hidden' || parseFloat(getComputedStyle(layerEl).opacity) < 0.5) fails.push('tasks: the short calendar is up but not visible');
      if (!layerEl.querySelector('.t-cover')) fails.push('tasks: the short calendar has no Open Work cover');
      if (line && parseFloat(getComputedStyle(line).opacity) > 0.05) fails.push('tasks: the thin line shows through the short calendar');
    } else if (lb2.top < 720 - 2 - 0.5 && getComputedStyle(layerEl).visibility !== 'hidden') fails.push('tasks: the short calendar is on screen at rest');
  }
  // The control row: Today, Week, All chips and Find, the summary at the right.
  const chips = [...root.querySelectorAll('.tb-chips .tb-chip')].map((c) => c.textContent.trim());
  // With the add bar open the bar stands where the chips are.
  if (chips.join(',') !== 'Today,Week,All') fails.push('tasks: the view chips read "' + chips.join(',') + '", expected Today,Week,All');
  if (!root.querySelector('.tb-find')) fails.push('tasks: Find is missing');
  // Create a Task: the always-open box in the left column. Every control is whole and inside the box, none over another, the field is 16 px or more
  // and wide enough to type in, and a reason (if any) is whole and inside the box.
  const bar = root.querySelector('.tb-addbar');
  if (!bar) fails.push('tasks: the Create a Task box is missing');
  else {
    const field = bar.querySelector('.tb-addtext');
    const barB = bar.getBoundingClientRect();
    if (!field) fails.push('tasks: the add box has no text field');
    else {
      if (parseFloat(getComputedStyle(field).fontSize) < 16 - 0.01) fails.push('tasks: the add field text is under 16 px');
      if (field.getBoundingClientRect().width < 160 - 0.5) fails.push('tasks: the add field is ' + r1(field.getBoundingClientRect().width) + ' px wide, under 160');
    }
    if (root.querySelector('.tb-ctl .tb-addbar, .tb-ctl .tb-add')) fails.push('tasks: Add is still in the top row');
    const ctl = [...bar.querySelectorAll('button, input')].filter((e) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== 'hidden');
    ctl.forEach((e, i) => {
      const b = e.getBoundingClientRect();
      if (b.right > barB.right + 0.5 || b.left < barB.left - 0.5 || b.bottom > barB.bottom + 0.5 || b.top < barB.top - 0.5) fails.push('tasks: an add box control sits outside the box (x ' + r1(b.left) + ' to ' + r1(b.right) + ')');
      if (e.tagName === 'BUTTON' && e.scrollWidth > e.clientWidth + 1) fails.push('tasks: the add box control "' + e.textContent.trim() + '" is cut off');
      for (const o of ctl.slice(i + 1)) {
        const c = o.getBoundingClientRect();
        if (b.left < c.right - 0.5 && c.left < b.right - 0.5 && b.top < c.bottom - 0.5 && c.top < b.bottom - 0.5) fails.push('tasks: two add box controls overlap ("' + (e.textContent.trim() || 'field') + '" and "' + (o.textContent.trim() || 'field') + '")');
      }
    });
    const err = root.querySelector('.tb-adderr');
    if (barB.height > 142 || barB.height < 134) fails.push('tasks: the add box is ' + r1(barB.height) + ' px tall, expected about 138' + (err ? ' with a reason showing' : ''));
    // Chips are not crowded: 34 px tall, 6 px between neighbours in a row, and the field is 38 px tall.
    for (const grp of bar.querySelectorAll('.tb-addgroup')) {
      const cs = [...grp.children].map((e) => e.getBoundingClientRect());
      for (let i = 1; i < cs.length; i++) if (cs[i].left - cs[i - 1].right < 5.5) { fails.push('tasks: add box chips are ' + r1(cs[i].left - cs[i - 1].right) + ' px apart, expected 6'); break; }
    }
    for (const chip of bar.querySelectorAll('.tb-chip')) {
      if (chip.getBoundingClientRect().height < 33.5) { fails.push('tasks: an add box chip is ' + r1(chip.getBoundingClientRect().height) + ' px tall, expected 34'); break; }
    }
    if (field && field.getBoundingClientRect().height < 37.5) fails.push('tasks: the add field is ' + r1(field.getBoundingClientRect().height) + ' px tall, expected 38');
    if (err) {
      // The reason is one short line in a button over the due chips only; the lane chips and Add stay in view and take the pointer; the due chips are out of the tab order.
      const eb = err.getBoundingClientRect();
      const txt = err.querySelector('span');
      if (err.tagName !== 'BUTTON') fails.push('tasks: the add reason is not a button');
      if (eb.height > 36 || (txt && txt.scrollWidth > txt.clientWidth + 1) || err.scrollWidth > err.clientWidth + 1 || eb.right > barB.right + 0.5 || eb.bottom > barB.bottom + 0.5) fails.push('tasks: the add reason is cut off or sticks out of the box');
      const days = bar.querySelector('.tb-adddays');
      const db = days.getBoundingClientRect();
      if (eb.left < db.left - 1 || eb.right > db.right + 1 || eb.top < db.top - 2 || eb.bottom > db.bottom + 2) fails.push('tasks: the add reason is not over the due chips only');
      if ([...days.querySelectorAll('button')].some((b) => getComputedStyle(b).visibility !== 'hidden')) fails.push('tasks: a due chip is still in the tab order under the reason');
      for (const b of [...bar.querySelectorAll('.tb-addlanes .tb-addchip'), bar.querySelector('.tb-addgo')]) {
        const r = b.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (getComputedStyle(b).visibility === 'hidden') { fails.push('tasks: a lane chip or Add is hidden while a reason shows'); break; }
        if (!top || !b.contains(top)) { fails.push('tasks: "' + b.textContent.trim() + '" cannot be pressed while a reason shows'); break; }
        if (r.left < eb.right && eb.left < r.right && r.top < eb.bottom && eb.top < r.bottom) { fails.push('tasks: the add reason covers "' + b.textContent.trim() + '"'); break; }
      }
    }
  }
  const sum = root.querySelector('.tb-sum');
  if (!sum || !/\d+ shown( in .+)?, /.test(sum.textContent)) fails.push('tasks: the summary line is missing');
  return fails;
}

export default {
  name: 'tasks-tab',
  fit: {
    variants: [
      variant('Today, typical', ''),
      variant('All, typical', '', { click: ALL }),
      variant('Week, long titles', 'board=long', { click: '.tb-chips .tb-chip:nth-child(2)' }),
      variant('All, long titles', 'board=long', { click: ALL }),
      variant('Today, empty lanes', 'board=empty'),
      variant('Today, zero counts', 'board=none'),
      variant('All, a ticked row inside its undo window (short title)', '', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b23] .tb-check' }),
      variant('All, a ticked row with marks under its title keeps its height', 'board=twin', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row[data-task=bx2] .tb-check' }),
      variant('All, a ticked row inside its undo window (long title)', 'board=long', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(1) .tb-check' }),
      variant('All, a lane overflows', 'board=many', { click: ALL }),
      variant('All, every mark, long titles', 'board=long', { click: ALL }),
      variant('All, row shapes with marks', 'board=rows', { click: ALL }),
      variant('All, every mark', '', { click: ALL }),
      variant('All, the widest right column in a lane', 'board=widest', { click: ALL }),
      variant('All, one huge row in a short lane', 'board=tall', { click: ALL }),
      variant('Today, big counts (128 and 128)', 'board=big'),
      variant('Today, day over (18:00)', '', { q: fitQuery('').replace(at, encodeURIComponent('2026-11-11T18:00:00-08:00')) }),
      variant('Today, day over, big counts', 'board=big', { q: fitQuery('board=big').replace(at, encodeURIComponent('2026-11-11T18:00:00-08:00')) }),
      variant('Today, calendar cannot be read', 'meet=signedout'),
      variant('Today, calendar cannot be read, zero counts', 'meet=signedout&board=none'),
      variant('All, big counts (128 and 128)', 'board=big', { click: ALL }),
      variant('Today, the short calendar up', '', { click: 'rest:.t-day >> settle:.main' }),
      variant('All, the short calendar up', 'board=many', { click: ALL + ' >> rest:.t-day >> settle:.main' }),
      variant('All, pointer on Important, grown', 'board=many', { click: ALL + ' >> rest:.tb-lane[data-lane=q3] >> settle:.main', checks: GROWN, viewportOnly: true, late: true }),
      variant('All, pointer on Neither, grown', 'board=many', { click: ALL + ' >> rest:.tb-lane[data-lane=q4] >> settle:.main', checks: GROWN, viewportOnly: true, late: true }),
      variant('All, pointer on Important, grown, Watt behind it', 'board=many&wattspot=1700', { click: ALL + ' >> rest:.tb-lane[data-lane=q3] >> settle:.main', checks: GROWN, viewportOnly: true, late: true }),
      variant('All, pointer on a grown lane scrolled part way', 'board=many', { click: ALL + ' >> scroll:.tb-lane[data-lane=q3] .tb-list=200 >> rest:.tb-lane[data-lane=q3] >> settle:.main', checks: GROWN, viewportOnly: true, late: true }),
      variant('All, pointer on a lane scrolled to its end', 'board=many', { click: ALL + ' >> scroll:.tb-lane[data-lane=q3] .tb-list=99999 >> rest:.tb-lane[data-lane=q3] >> settle:.main', viewportOnly: true, late: true }),
      variant('All, one row too many, pointer on it', 'board=onemore', { click: ALL + ' >> rest:.tb-lane[data-lane=q3] >> settle:.main', checks: GROWN, viewportOnly: true, late: true }),
      variant('All, a grown lane held by its row menu after the pointer left', 'board=many', { click: ALL + ' >> rest:.tb-lane[data-lane=q3] >> settle:.main >> settle:.main >> settle:.main >> ctx:.tb-lane[data-lane=q3] .tb-row:nth-child(4) .tb-main >> leave:.tb-lane[data-lane=q3]', checks: GROWN, viewportOnly: true, late: true }),
      variant('All, pointer on a lane whose rows fit', 'board=many', { click: ALL + ' >> rest:.tb-lane[data-lane=q1] >> settle:.main', late: true }),
      variant('All, a lane overflows, scrolled part way', 'board=many', { click: ALL + ' >> scroll:.tb-lane[data-lane=q3] .tb-list=200' }),
      variant('All, a lane overflows, scrolled to its end', 'board=many', { click: ALL + ' >> scroll:.tb-lane[data-lane=q3] .tb-list=99999' }),
      variant('Add box, a long typed title', '', { click: TYPE(LONG_TEXT) }),
      variant('Add box, All', '', { click: ALL }),
      variant('Add box, a failed add shows its reason', 'addfail=1', { click: TYPE(LONG_TEXT) + ' >> .tb-addgo' }),
      variant('Add box, a timed out add shows its two line reason', 'addfail=2', { click: TYPE(LONG_TEXT) + ' >> .tb-addgo' }),
      variant('Add box, an empty add shows its reason', '', { click: '.tb-addgo' }),
      variant('Lists, the menu open', '', { click: ALL + ' >> .tb-lists' }),
      variant('Lists, the menu open, a long list name', 'long=1', { click: ALL + ' >> .tb-lists' }),
      variant('Lists, one list picked', '', { click: ALL + ' >> .tb-lists >> .tb-mi-list:nth-child(2)' }),
      variant('Lists, one list picked, many tasks', 'board=many', { click: ALL + ' >> .tb-lists >> .tb-mi-list:nth-child(3)' }),
      variant('Editor, open on a card', '', { click: ALL + ' >> ' + Q2_FIRST }),
      variant('Editor, a 10-item checklist', 'subs=10', { click: ALL + ' >> ' + Q2_FIRST }),
      variant('Editor, open on a long title', 'board=long', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(1) .tb-main' }),
      // The saved card takes focus in its new lane, which has more rows than fit and so grows: read once it has grown, not on the way.
      variant('Editor, Save moves the card', '', { checks: GROWN, viewportOnly: true, late: true, click: ALL + ' >> settle:.main >> ' + Q2_FIRST + ' >> .tb-ed-card .mtk-quad[data-q=q4] >> .tb-ed-card .mtk-btn-go' }),
      variant('Editor, Cancel writes nothing', '', { click: ALL + ' >> ' + Q2_FIRST + ' >> .tb-ed-card .mtk-quad[data-q=q4] >> .tb-ed-card .mtk-btn:not(.mtk-btn-go)' }),
      variant('Editor, a failed save stays open with its reason', 'editfail=1', { click: ALL + ' >> ' + Q2_FIRST + ' >> type:.tb-ed-card .mtk-ed-name=' + LONG_TEXT.slice(0, 120) + ' >> .tb-ed-card .mtk-btn-go' }),
      variant('Sweep, the Friday chip beside Find', 'sweep=on'),
      variant('Sweep, the card', 'sweep=on', { click: '.tb-sweep', checks: ['.tb'] }),
      variant('Sweep, the card, a long title', 'sweep=on&board=long', { click: '.tb-sweep', checks: ['.tb'] }),
      variant('Sweep, the done screen', 'sweep=on&sweepn=2', { click: '.tb-sweep >> .sw-key.keep >> .sw-cap >> .sw-key.keep', checks: ['.tb'] }),
      variant('Sweep, a failed write', 'sweep=on&sweepn=1&sweepfail=1', { click: '.tb-sweep >> .sw-key.next >> .sw-cap >> .sw-endkeys .sw-key', checks: ['.tb'] }),
      variant('Sweep, the card, Pick a day open', 'sweep=on', { click: '.tb-sweep >> .sw-key.pick', checks: ['.tb'] }),
      variant('Sweep, the card after Skip for now', 'sweep=on', { click: '.tb-sweep >> .sw-skip', checks: ['.tb'] }),
      variant('Sweep, a failed snooze', 'sweep=on&sweepn=1&sweepfail=1', { click: '.tb-sweep >> .sw-key.snz >> .sw-cap >> .sw-endkeys .sw-key', checks: ['.tb'] }),
      // Expanded, the board column runs past the top band on purpose (the sweep's own rule measures how far), so the shared check holds it
      // to the viewport only.
      variant('Sweep, expanded', 'sweep=on', { click: '.tb-sweep >> .sw-expand-btn', checks: ['.tb'], viewportOnly: true }),
      variant('Sweep, the back step after a failed write', 'sweep=on&sweepn=1&sweepfail=1', { click: '.tb-sweep >> .sw-key.next >> .sw-err button:nth-child(2)', checks: ['.tb'] }),
    ],
    measurements: { tasksTab: measureTasks },
    rules: {
      tasksTab: (v, results, emit) => {
        if (!v.name.startsWith('Tasks, ')) return false;
        if (results.tasksTab.measurementError) emit('  FAIL ' + results.tasksTab.measurementError);
        else for (const f of results.tasksTab) emit('  FAIL ' + f);
        if (!results.tasksTab.length) emit('  ok   tasks: four equal lanes inside the band, 16 px apart, filling the width; texts 16 px or more; labels whole; cards one height with a list dot; list menu and editor');
        return results.tasksTab.length > 0;
      },
    },
    breaks: {
      'tasktab-grow-short': { css: '.tb-lane.grown { height: 520px !important; }', expect: /^ *FAIL tasks: the grown lane is 520 px tall, expected 588/m, appliesTo: (v) => v.name === 'Tasks, All, pointer on Important, grown' },
      'tasktab-save-grow-short': { css: '.tb-lane.grown { height: 520px !important; }', expect: /^ *FAIL tasks: the grown lane is 520 px tall, expected 588/m, appliesTo: (v) => v.name === 'Tasks, Editor, Save moves the card' },
      'tasktab-grow-over-line': { css: '.tb-lane.grown { height: 640px !important; }', expect: /^ *FAIL tasks: the grown lane covers the thin day line/m, appliesTo: (v) => v.name === 'Tasks, All, pointer on Important, grown' },
      'tasktab-grow-under-hide': { css: '.so-layer { z-index: -1 !important; }', expect: /^ *FAIL tasks: a click on the top of the Hide screen button lands on something else/m, appliesTo: (v) => v.name === 'Tasks, All, pointer on Neither, grown' },
      'tasktab-grow-over-hide': { css: '.tb-lane.grown { height: 610px !important; }', expect: /^ *FAIL tasks: the grown lane covers the Hide screen button/m, appliesTo: (v) => v.name === 'Tasks, All, pointer on Neither, grown' },
      'tasktab-grow-see-through': { css: '.tb-lane.grown { background-color: rgba(10, 7, 28, 0.5) !important; }', expect: /^ *FAIL tasks: the grown lane is see-through/m, appliesTo: (v) => v.name === 'Tasks, All, pointer on Important, grown' },
      'tasktab-grow-cut': { css: '.tb-lanes { overflow: hidden !important; }', expect: /^ *FAIL tasks: (something lies over the grown lane, or cuts it|tb-lanes cuts)/m, appliesTo: (v) => v.name === 'Tasks, All, pointer on Important, grown' },
      'tasktab-grow-corners': { css: '.tb-lane.grown { border-radius: 0 !important; }', expect: /^ *FAIL tasks: the grown lane lost its round corners/m, appliesTo: (v) => v.name === 'Tasks, All, pointer on Neither, grown' },
      'tasktab-grow-no-menu': { css: '.tm-menu { display: none !important; }', expect: /^ *FAIL tasks: the row menu is not open over the grown lane/m, appliesTo: (v) => v.name === 'Tasks, All, a grown lane held by its row menu after the pointer left' },
'tasktab-grow-at-end': { css: '.tb-lane[data-lane=q3] { height: 588px !important; }', expect: /^ *FAIL tasks: (a lane with no row hidden below grew|the rows moved)/m, appliesTo: (v) => v.name === 'Tasks, All, pointer on a lane scrolled to its end' },
      'tasktab-grow-blank': { css: '.tb-lane.grown { height: 588px !important; }', expect: /^ *FAIL tasks: the grown lane shows blank under its last row/m, appliesTo: (v) => v.name === 'Tasks, All, one row too many, pointer on it' },
      'tasktab-grow-moves-others': { css: '.tb-lanes { grid-template-rows: auto !important; } .tb-lane { height: auto !important; min-height: 588px !important; }', expect: /^ *FAIL tasks: lane \d at x .* is outside the band/m, appliesTo: (v) => v.name === 'Tasks, All, pointer on Important, grown' },
      'tasktab-card-heights-differ': {
        css: '.tb-row[data-task=b5] .tb-main { height: 90px !important; }',
        expect: /^ *FAIL tasks: the closed cards are not one height/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-card-not-two-lines': {
        css: '.tb-row:not(.open) .tb-main { height: 52px !important; }',
        expect: /^ *FAIL tasks: a closed card is .* px tall, expected 67/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-dot-gone': {
        css: '.tb-main > .tb-ldot { width: 0 !important; height: 0 !important; }',
        expect: /^ *FAIL tasks: the list dot of .* is 0 by 0 px/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-dot-clipped': {
        css: '.tb-row:not(.open) .tb-main { overflow-x: hidden !important; }',
        expect: /^ *FAIL tasks: the card clips sideways/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-list-menu-short-items': {
        css: '.tb-mi.tb-mi-list { min-height: 0 !important; height: 30px !important; }',
        expect: /^ *FAIL tasks: a list menu item is .* px tall/m,
        appliesTo: (v) => v.name === 'Tasks, Lists, the menu open',
      },
      'tasktab-list-menu-name-unclamped': {
        css: '.tb-mi-lname { max-height: none !important; }',
        expect: /^ *FAIL tasks: the list menu name .* runs past two lines/m,
        appliesTo: (v) => v.name === 'Tasks, Lists, the menu open, a long list name',
      },
      'tasktab-list-menu-name-no-fade': {
        css: '.tb-mi-lname.clip { -webkit-mask-image: none !important; mask-image: none !important; }',
        expect: /^ *FAIL tasks: the list menu name .* is cut with no fade/m,
        appliesTo: (v) => v.name === 'Tasks, Lists, the menu open, a long list name',
      },
      'tasktab-list-menu-name-spills': {
        // The long name is two 22 px lines (44 px); its item held to 40 px cannot contain it.
        css: '.tb-mi.tb-mi-list[data-list^="Quarterly"] { height: 40px !important; min-height: 0 !important; }',
        expect: /^ *FAIL tasks: the list menu name .* spills out of its item/m,
        appliesTo: (v) => v.name === 'Tasks, Lists, the menu open, a long list name',
      },
      'tasktab-editor-checklist-uncapped': {
        // Without size containment and the list's zero flex basis, the ten rows set the row height instead of the fields.
        css: '.tb-ed-check { contain: none !important; } .tb-ed-subs { flex: none !important; }',
        expect: /^ *FAIL tasks: the editor (leaves the stage|scrolls|checklist (sticks out of the editor|is not as tall as the fields))/m,
        appliesTo: (v) => v.name === 'Tasks, Editor, a 10-item checklist',
      },
      'tasktab-editor-checklist-under': {
        css: '.tb-ed-wide .mtk-editor { display: flex !important; }',
        expect: /^ *FAIL tasks: the editor (checklist is not a column right of the fields|leaves the stage)/m,
        appliesTo: (v) => v.name === 'Tasks, Editor, a 10-item checklist',
      },
      'tasktab-editor-taller-than-stage': {
        css: '.tb-ed-card { max-height: none !important; } .tb-ed-card .mtk-quad { height: 160px !important; }',
        expect: /^ *FAIL tasks: the editor leaves the stage/m,
        appliesTo: (v) => v.name === 'Tasks, Editor, open on a card',
      },
      'tasktab-editor-tag-dot': {
        css: '.tb-ed-card .mtk-tag-ic svg { width: 7px !important; height: 7px !important; }',
        expect: /^ *FAIL tasks: the editor tag chip .* shows no 19 px glyph/m,
        appliesTo: (v) => v.name === 'Tasks, Editor, open on a card',
      },
      'tasktab-editor-hint-small': {
        css: '.tb-ed-card .mtk-ed-hint { font-size: 12px !important; }',
        expect: /^ *FAIL tasks: the editor list hint is cut, small or outside the editor/m,
        appliesTo: (v) => v.name === 'Tasks, Editor, open on a card',
      },
      'tasktab-editor-wide': {
        css: '.tb-ed-card { width: 900px !important; }',
        expect: /^ *FAIL tasks: the editor is .* px wide, expected 1034/m,
        appliesTo: (v) => v.name === 'Tasks, Editor, open on a card',
      },
      'tasktab-fade-missing': {
        css: '.tb-list { -webkit-mask-image: none !important; mask-image: none !important; }',
        expect: /^ *FAIL tasks: lane .* has more rows below and no fade at its foot/m,
        appliesTo: (v) => v.name === 'Tasks, All, a lane overflows, scrolled part way',
      },
      'tasktab-fade-always': {
        css: '.tb-list { -webkit-mask-image: linear-gradient(#000 80%, transparent) !important; mask-image: linear-gradient(#000 80%, transparent) !important; }',
        expect: /^ *FAIL tasks: lane .* fades at its foot with nothing more below/m,
        appliesTo: (v) => v.name === 'Tasks, All, a lane overflows, scrolled to its end',
      },
      'tasktab-own-scrollbar': {
        css: '.tb-list { scrollbar-width: thin !important; }',
        expect: /^ *FAIL tasks: lane .* sets its own scrollbar width/m,
        appliesTo: (v) => v.name === 'Tasks, All, a lane overflows',
      },
      'tasktab-lane-wont-scroll': {
        css: '.tb-list { overflow-y: hidden !important; }',
        expect: /^ *FAIL tasks: lane .* does not scroll/m,
        appliesTo: (v) => v.name === 'Tasks, All, a lane overflows',
      },
      'tasktab-title-third-line': {
        css: '.tb-title.clamp { max-height: none !important; }',
        expect: /^ *FAIL tasks: the row title .* runs to a third line/m,
        appliesTo: (v) => v.name === 'Tasks, All, long titles',
      },
      'tasktab-title-no-fade': {
        css: '.tb-title.clamp.clip { -webkit-mask-image: none !important; mask-image: none !important; }',
        expect: /^ *FAIL tasks: the row title .* is cut at line two with no fade/m,
        appliesTo: (v) => v.name === 'Tasks, All, long titles',
      },
      'tasktab-fade-box-edge': {
        css: '.tb-title.clamp.clip { -webkit-mask-image: linear-gradient(#000, #000), linear-gradient(to right, #000 calc(100% - 96px), transparent) !important; mask-image: linear-gradient(#000, #000), linear-gradient(to right, #000 calc(100% - 96px), transparent) !important; }',
        expect: /^ *FAIL tasks: the row title .* fade ends at .* but line two's last text ends at/m,
        appliesTo: (v) => v.name === 'Tasks, All, row shapes with marks',
      },
      'tasktab-title-under-share': {
        css: '.tb-title { min-width: 0 !important; flex: none !important; width: 180px !important; }',
        expect: /^ *FAIL tasks: the right column squeezes the title .* under 55% of the row/m,
        appliesTo: (v) => v.name === 'Tasks, All, the widest right column in a lane',
      },
      'tasktab-title-fades-when-it-fits': {
        css: '.tb-title { -webkit-mask-image: linear-gradient(to right, #000 80%, transparent) !important; mask-image: linear-gradient(to right, #000 80%, transparent) !important; }',
        expect: /^ *FAIL tasks: the row title .* fits two lines but fades/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-col-order': {
        css: '.tasks-place > .wing > .tp-tiles { order: 5 !important; }',
        expect: /^ *FAIL tasks: the left column part .* overlaps the one above/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-col-wide': {
        css: '.tasks-place.zones { grid-template-columns: 470px minmax(0, 1fr) !important; }',
        expect: /^ *FAIL tasks: the left column is .* px wide, expected 382/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-col-overflows': {
        css: '.tp-tiles { flex: none !important; min-height: 420px !important; }',
        expect: /^ *FAIL tasks: the left column part .* sticks out/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-col-small-text': {
        css: '.tb-addchip { font-size: 12px !important; }',
        expect: /^ *FAIL tasks: .* left column texts under 16 px/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-ticked-padding': {
        css: '.tb-row.pending { min-height: 0 !important; max-height: none !important; } .tb-row .tick-wait { padding: 7px 0 !important; }',
        expect: /^ *FAIL tasks: the ticked (one line )?row is .* px tall/m,
        appliesTo: (v) => v.name === 'Tasks, All, a ticked row inside its undo window (short title)',
      },
      'tasktab-ticked-height-not-kept': {
        css: '.tb-row.pending { min-height: 0 !important; max-height: none !important; }',
        expect: /^ *FAIL tasks: the ticked row is .* px tall, the same row untouched is/m,
        appliesTo: (v) => v.name === 'Tasks, All, a ticked row with marks under its title keeps its height',
      },
      'tasktab-ticked-no-fade': {
        css: '.tb-row .tick-text.clip { -webkit-mask-image: none !important; mask-image: none !important; }',
        expect: /^ *FAIL tasks: a ticked title over two lines is cut with no fade/m,
        appliesTo: (v) => v.name === 'Tasks, All, a ticked row inside its undo window (long title)',
      },
      'tasktab-lane-chip-no-outline': {
        css: '.tb-addlanes .tb-addchip[aria-pressed="false"] { outline: none !important; }',
        expect: /^ *FAIL tasks: an unpicked lane chip has no visible outline/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-lane-chip-border': {
        css: '.tb-addlanes .tb-addchip { border-width: 1px !important; }',
        expect: /^ *FAIL tasks: a lane chip has a 1px border/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-ticked-text-big': {
        css: '.tb-row .tick-wait { font: 400 22px/1.2 var(--body) !important; } .tb-row .tick-text { font: 400 22px/1.2 var(--body) !important; }',
        expect: /^ *FAIL tasks: the ticked row text has fontSize/m,
        appliesTo: (v) => v.name === 'Tasks, All, a ticked row inside its undo window (short title)',
      },
      'tasktab-tiles-height': {
        css: '.tp-tile[data-kind="today"] { align-self: start !important; height: 60px !important; }',
        expect: /^ *FAIL tasks: the count cards differ in height/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-tiles-gutter': {
        css: '.tp-tiles { gap: 40px !important; }',
        expect: /^ *FAIL tasks: .* px between the count cards, expected 16/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-tiles-label-wraps': {
        css: '.tp-tile-l { white-space: normal !important; width: 40px !important; display: block !important; }',
        expect: /^ *FAIL tasks: the count card label ".*" wraps or is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-tiles-big-count-spills': {
        css: '.tp-tile-n { font-size: 120px !important; }',
        expect: /^ *FAIL tasks: the count ".*" is wider than its card/m,
        appliesTo: (v) => v.name === 'Tasks, Today, big counts (128 and 128)',
      },
      'tasktab-card-tall': {
        css: '.tp-tile { height: 90px !important; }',
        expect: /^ *FAIL tasks: the count cards are .* px tall, expected 56/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-card-stacked': {
        css: '.tp-tile { flex-direction: column !important; align-items: flex-start !important; justify-content: flex-start !important; gap: 0 !important; }',
        expect: /^ *FAIL tasks: the count card ".*" holds its number and label badly/m,
        appliesTo: (v) => v.name === 'Tasks, Today, big counts (128 and 128)',
      },
      'tasktab-timebar-gone': {
        css: '.tp-free { display: none !important; }',
        expect: /^ *FAIL tasks: the left column runs tp-tiles, tb-addbar, expected/m,
        appliesTo: (v) => v.name === 'Tasks, Today, day over (18:00)' || v.name === 'Tasks, Today, calendar cannot be read',
      },
      'tasktab-timebar-words-wrap': {
        css: '.tp-free-txt { white-space: normal !important; display: block !important; width: 70px !important; }',
        expect: /^ *FAIL tasks: the time bar card line wraps or is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Today, day over, big counts' || v.name === 'Tasks, Today, typical',
      },
      'tasktab-timebar-words-missing': {
        css: '.tp-free-txt { display: none !important; }',
        expect: /^ *FAIL tasks: the time bar card line is missing/m,
        appliesTo: (v) => v.name === 'Tasks, Today, calendar cannot be read, zero counts',
      },
      'tasktab-timebar-no-lanes': {
        css: '.tp-free-bar > i { display: none !important; }',
        expect: /^ *FAIL tasks: the time bar shows no lane colours/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-timebar-day-over-short-bar': {
        css: '.tp-free-bar > i { width: 10px !important; }',
        expect: /^ *FAIL tasks: after the day the lane colours fill only/m,
        appliesTo: (v) => v.name === 'Tasks, Today, day over (18:00)',
      },
      'tasktab-timebar-gaps-add': {
        css: '.tp-free-bar { gap: 6px !important; }',
        expect: /^ *FAIL tasks: a lane colour runs past the end of the time bar/m,
        appliesTo: (v) => v.name === 'Tasks, Today, day over (18:00)',
      },
      'tasktab-facts-hidden-by-reason': {
        css: '.tp-free-facts { display: none !important; }',
        expect: /^ *FAIL tasks: the facts line reads .* while a reason shows/m,
        appliesTo: (v) => v.name === 'Tasks, Add box, an empty add shows its reason',
      },
      'tasktab-reason-hides-lanes': {
        css: '.tb-addbar:has(.tb-adderr) .tb-addlanes { visibility: hidden !important; }',
        expect: /^ *FAIL tasks: a lane chip or Add is hidden while a reason shows/m,
        appliesTo: (v) => v.name === 'Tasks, Add box, an empty add shows its reason',
      },
      'tasktab-reason-too-long': {
        css: '.tb-adderr > span { font-size: 26px !important; }',
        expect: /^ *FAIL tasks: the add reason is cut off or sticks out of the box/m,
        appliesTo: (v) => v.name === 'Tasks, Add box, a failed add shows its reason',
      },
      'tasktab-tiles-edge': {
        css: '.tp-tile { padding: 0 2px !important; }',
        expect: /^ *FAIL tasks: the count card ".*" keeps only .* px from its edge/m,
        appliesTo: (v) => v.name === 'Tasks, Today, big counts (128 and 128)',
      },
      'tasktab-facts-wrap': {
        css: '.tp-free-facts { flex-wrap: wrap !important; width: 90px !important; white-space: normal !important; }',
        expect: /^ *FAIL tasks: the facts line wraps or is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Today, zero counts' || v.name === 'Tasks, Today, day over, big counts',
      },
      'tasktab-facts-text': {
        css: '.tp-free-facts span:nth-child(2) { display: none !important; }',
        expect: /^ *FAIL tasks: the facts line reads/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-add-box-short': {
        css: '.tb-addtext { height: 20px !important; }',
        expect: /^ *FAIL tasks: the add box is .* px tall, expected about 138/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-add-chips-crowded': {
        css: '.tb-addgroup { gap: 0 !important; }',
        expect: /^ *FAIL tasks: add box chips are .* px apart, expected 6/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-add-small-field': {
        css: '.tb-addtext { font-size: 13px !important; }',
        expect: /^ *FAIL tasks: the add field text is under 16 px/m,
        appliesTo: (v) => v.name === 'Tasks, Add box, a long typed title',
      },
      'tasktab-add-overflow': {
        css: '.tb-addrow { gap: 200px !important; } .tb-addrow > * { flex: none !important; }',
        expect: /^ *FAIL tasks: (an add box control sits outside the box|two add box controls overlap)/m,
        appliesTo: (v) => v.name === 'Tasks, Add box, All',
      },
      'tasktab-add-box-tall': {
        css: '.tb-addbar { gap: 60px !important; }',
        expect: /^ *FAIL tasks: the add box is .* px tall/m,
        appliesTo: (v) => v.name === 'Tasks, Add box, a long typed title',
      },
      'tasktab-add-chip-wraps': {
        css: '.tb-addchip { white-space: normal !important; width: 40px !important; flex: none !important; }',
        expect: /^ *FAIL tasks: the label ".*" wraps or is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Add box, All',
      },
      'tasktab-add-reason-cut': {
        css: '.tb-adderr { min-width: 0 !important; width: 60px !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: the add reason is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Add box, a failed add shows its reason',
      },
      'tasktab-sliver-up-at-rest': {
        css: '.t-day .u-work.slide { transform: none !important; visibility: visible !important; opacity: 1 !important; }',
        expect: /^ *FAIL tasks: the short calendar is on screen at rest/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-sliver-covers-lane': {
        css: '.t-day .u-work.slide[data-shown] { height: 420px !important; }',
        expect: /^ *FAIL tasks: the short calendar (covers lane|is .* px tall)/m,
        appliesTo: (v) => v.name === 'Tasks, Today, the short calendar up',
      },
      'tasktab-sliver-wont-slide': {
        css: '.t-day .u-work.slide[data-shown] { visibility: hidden !important; opacity: 0 !important; }',
        expect: /^ *FAIL tasks: the short calendar is up but not visible/m,
        appliesTo: (v) => v.name === 'Tasks, Today, the short calendar up',
      },
      'tasktab-lane-height': {
        css: '.tb-lane[data-lane="q2"] { align-self: start !important; height: 300px !important; }',
        expect: /^ *FAIL tasks: the lanes are .* px tall, not one height/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
      },
      'tasktab-title-squeezed': {
        css: '.tb-title { flex: none !important; width: 90px !important; min-width: 0 !important; }',
        expect: /^ *FAIL tasks: the right column leaves the title .* only/m,
        appliesTo: (v) => v.name === 'Tasks, All, long titles',
      },
      'tasktab-gutter': {
        css: '.tb-lanes { gap: 40px !important; }',
        expect: /^ *FAIL tasks: .* px between lane /m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-width': {
        css: '.tb-lanes { width: 1200px !important; }',
        expect: /^ *FAIL tasks: .*(does not fill the width|sticks out)/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-small-header': {
        css: '.tb-name { font-size: 12px !important; }',
        expect: /^ *FAIL tasks: .* texts under 16 px/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-small-title': {
        css: '.tb-title { font-size: 13px !important; }',
        expect: /^ *FAIL tasks: .* texts under 16 px/m,
        appliesTo: (v) => v.name === 'Tasks, All, long titles',
      },
      'tasktab-label-wraps': {
        css: '.tb-tot { white-space: normal !important; width: 30px !important; }',
        expect: /^ *FAIL tasks: the label .* wraps or is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-ellipsis': {
        css: '.tb-title { text-overflow: ellipsis !important; }',
        expect: /^ *FAIL tasks: a row title takes an ellipsis/m,
        appliesTo: (v) => v.name === 'Tasks, All, long titles',
      },
      'tasktab-row-height': {
        css: '.tb-line { min-height: 0 !important; } .tb-check { height: 20px !important; } .tb-main { padding: 0 !important; } .tb-title { line-height: 20px !important; }',
        expect: /^ *FAIL tasks: (a closed row is .* px tall|the row title .* runs to a third line)/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-title-sizes': {
        css: '.tb-row:nth-child(odd) .tb-title { font-size: 22px !important; }',
        expect: /^ *FAIL tasks: closed-row titles use \d+ sizes/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-marks-over-title': {
        css: '.tb-main { position: relative; } .tb-rc-marks { position: absolute !important; left: 60px !important; top: 6px !important; }',
        expect: /^ *FAIL tasks: (the right column overlaps the title|something sits under the title|a mark or chip of .* is outside its right column)/m,
        appliesTo: (v) => v.name === 'Tasks, All, every mark',
      },
      'tasktab-marks-under-title': {
        css: '.tb-main { flex-wrap: wrap !important; } .tb-title { flex: 1 1 100% !important; }',
        expect: /^ *FAIL tasks: (something sits under the title|the right column of .* sticks out of the row)/m,
        appliesTo: (v) => v.name === 'Tasks, All, row shapes with marks',
      },
      'tasktab-marks-wrap': {
        css: '.tb-rc-marks { flex-wrap: wrap !important; width: 30px !important; } .tb-marks { flex-wrap: wrap !important; white-space: normal !important; }',
        expect: /^ *FAIL tasks: .*(wrap|sticks? out|outside its right column|overlap)/m,
        appliesTo: (v) => v.name === 'Tasks, All, row shapes with marks',
      },
      'tasktab-marks-left': {
        css: '.tb-rc { align-items: flex-start !important; }',
        expect: /^ *FAIL tasks: a line of the right column of .* is not right aligned/m,
        appliesTo: (v) => v.name === 'Tasks, All, row shapes with marks',
      },
      'tasktab-sweep-chip-wraps': {
        css: '.tb-sweep { white-space: normal !important; width: 70px !important; height: 44px !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: (the sweep chip|the label "Friday sweep)/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the Friday chip beside Find',
      },
      'tasktab-sweep-text-small': {
        css: '.sw-key-s, .sw-tally dt { font-size: 12px !important; }',
        expect: /^ *FAIL tasks: \d+ sweep texts under 16 px/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the card',
      },
      'tasktab-sweep-keys-cut': {
        css: '.sw-keys { grid-template-columns: repeat(4, 60px) !important; }',
        expect: /^ *FAIL tasks: (a sweep key is under|the sweep key \d is cut off)/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the card',
      },
      'tasktab-sweep-endkey-narrow': {
        css: '.sw-endkeys { grid-template-columns: 280px !important; }',
        expect: /^ *FAIL tasks: the sweep key label .* does not fit inside its key/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the back step after a failed write',
      },
      'tasktab-sweep-endkey-narrow-done': {
        css: '.sw-endkeys { grid-template-columns: 120px !important; }',
        expect: /^ *FAIL tasks: the sweep key label .* does not fit inside its key/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the done screen',
      },
      'tasktab-sweep-title-cut': {
        css: '.sw-name { max-height: 24px !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: the sweep title is cut/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the card, a long title',
      },
      'tasktab-sweep-leaves-board': {
        css: '.sw-body { width: 2300px !important; grid-template-columns: 288px minmax(0, 1fr) 380px !important; }',
        expect: /^ *FAIL tasks: (the sweep leaves the board|sweep panel \d sticks out)/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the card',
      },
      'tasktab-sweep-no-progress': {
        css: '.sw-count { display: none !important; }',
        expect: /^ *FAIL tasks: the sweep has no progress line/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the card',
      },
      'tasktab-sweep-done-no-tally': {
        css: '.sw-tally { display: none !important; }',
        expect: /^ *FAIL tasks: the sweep tally is missing/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the done screen',
      },
      'tasktab-sweep-snooze-uneven': {
        css: '.sw-snz-keys { grid-template-columns: 2fr repeat(5, 1fr) !important; }',
        expect: /^ *FAIL tasks: the snooze keys differ in width/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the card',
      },
      'tasktab-sweep-snooze-inset': {
        css: '.sw-snz-keys { margin: 0 40px !important; }',
        expect: /^ *FAIL tasks: the snooze row is not edge to edge with the keys/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the card',
      },
      'tasktab-sweep-snooze-small': {
        css: '.sw-snz-keys .sw-key-s { font-size: 13px !important; }',
        expect: /^ *FAIL tasks: (snooze row text|\d+ sweep texts under 16 px)/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the card',
      },
      'tasktab-sweep-snooze-short': {
        css: '.sw-key.snz { height: 50px !important; }',
        expect: /^ *FAIL tasks: the snooze keys are not one row 66 px tall/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the card',
      },
      'tasktab-sweep-expand-short': {
        css: '.tasks-place.sweep-big > .tb { margin-bottom: 0 !important; }',
        expect: /^ *FAIL tasks: the expanded sweep ends at/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, expanded',
      },
      'tasktab-sweep-skip-over-title': {
        css: '.sw-name { padding-right: 0 !important; } .sw-skip { top: 44px !important; right: auto !important; left: 120px !important; }',
        expect: /^ *FAIL tasks: Skip for now runs into the title/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, the card, a long title',
      },
      'tasktab-sweep-reason-cut': {
        css: '.sw-err span { max-width: 60px !important; max-height: 16px !important; overflow: hidden !important; flex: none !important; }',
        expect: /^ *FAIL tasks: the failed sweep reason is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, a failed write',
      },
    },
  },
};
