// The Tasks place (screens/TasksPlace.tsx, tasks/board/): four quadrant lanes beside the left column (the Overdue and Due today count cards, Free today, Create a Task). The lanes must sit inside the top band
// (above the thin day line), be one height, 16 px apart and fill the width; every text 16 px or larger; labels whole (never wrapped, never an ellipsis);
// rows at least 40 px tall; a closed row's title is two lines at most and a longer one fades at the end of line two (a mask, never dots), an open row shows it whole;
// a lane that holds more than fits scrolls under the wall's shared bar and fades at its foot only while more is below; only one row open, and an open row shows every
// tag and "Open in AE Tasks". The left column keeps its order and stays inside the band; the day line is a thin line that the short calendar covers on hover.
const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const fitQuery = (knobs) => `?hz=work&at=${at}&clock=review&weather=ok&screen=tasks${knobs ? '&' + knobs : ''}`;
const ALL = '.tb-chips .tb-chip:nth-child(3)';
const Q2_FIRST = '.tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main';
const checks = ['.tb', '.tb-lane'];
const TYPE = (text) => 'type:.tb-addtext=' + text;
const MOVE = '.tb-row.open .tb-move-btn';
const PICK = (lane) => '.tb-menu .tb-mi[data-lane=' + lane + ']';
const DUE = '.tb-row.open .tb-due-btn';
const EST = '.tb-row.open .tb-est-btn';
const TAGS = '.tb-row.open .tb-tags-btn';
const SUBS = '.tb-row.open .tb-subs li:nth-child(1) .tb-subrow';
// b1 starts with its first subtask ticked (the mock's sub [1, 3]); its tick variants press the first one that is not.
const SUBS_B1 = '.tb-row.open .tb-subs li:nth-child(2) .tb-subrow';
const TPICK = (n) => '.tb-tags-menu .tb-mi:nth-child(' + n + ')';
const EPICK = (c) => '.tb-est-menu .tb-mi[data-est="' + c + '"]';
const DPICK = (c) => '.tb-due-menu .tb-mi[data-due=' + c + ']';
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
    if (sb.left < board0.left - 0.5 || sb.right > board0.right + 0.5 || sb.bottom > floor0 + 0.5 || sb.top < 19.5) out.push('tasks: the sweep leaves the board (x ' + rr(sb.left) + ' to ' + rr(sb.right) + ', y ' + rr(sb.top) + ' to ' + rr(sb.bottom) + ')');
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
    for (const el of sw.querySelectorAll('.sw-title, .sw-sub, .sw-done-btn, .sw-key-l, .sw-key-s, .sw-lane, .sw-tally dt, .sw-tally dd, .sw-facts span:not(.late) , .sw-facts .late')) {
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
      const keys = [...card.querySelectorAll('.sw-key')];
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
      const err = card.querySelector('.sw-err');
      const wantErr = sweepQ.get('sweepfail') === '1' && (sweepQ.get('click') || '').includes('.sw-key.next');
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
  for (const [i, b] of boxes.entries()) {
    if (b.left < 124 - 0.5 || b.right > 2540 + 0.5 || b.top < 19.5 || b.bottom > floor + 0.5) fails.push('tasks: lane ' + (i + 1) + ' at x ' + r1(b.left) + ' to ' + r1(b.right) + ', y ' + r1(b.top) + ' to ' + r1(b.bottom) + ' is outside the band (y 20 to ' + r1(floor) + ')');
  }
  const heights = boxes.map((b) => b.height);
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
  // A closed row's title is two lines at most; one that runs past line two fades out (a mask, never dots), and one that fits is not faded. An open row shows its title whole.
  const sizes = new Set();
  for (const el of root.querySelectorAll('.tb-title')) {
    if (el.getBoundingClientRect().width === 0) continue;
    const cs = getComputedStyle(el);
    const open = !!el.closest('.tb-row.open');
    const lineH = parseFloat(cs.lineHeight) || 26;
    const masked = (cs.maskImage && cs.maskImage !== 'none') || (cs.webkitMaskImage && cs.webkitMaskImage !== 'none');
    const cutOff = el.scrollHeight > el.clientHeight + 1;
    if (open) {
      if (cutOff || masked) { fails.push('tasks: the open row title "' + el.textContent.trim().slice(0, 30) + '" is not whole'); break; }
    } else {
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
  // The open row after a failed or timed out change lies whole inside its lane's visible window, its buttons too (not only inside the row's own box).
  const openWhole = (what) => {
    const li = root.querySelector('.tb-row.open');
    const list = li && li.closest('.tb-list');
    if (!li || !list) return;
    const lw = list.getBoundingClientRect();
    const lb = li.getBoundingClientRect();
    const boxes = [li, ...li.querySelectorAll('button, .tb-dueerr, .tb-moveerr, [class*=err]')];
    for (const el of boxes) {
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      // A row taller than the whole window cannot lie inside it: its foot (the buttons) must, and the list scrolls to the rest.
      const tall = lb.height > lw.height + 1;
      if ((!tall && b.top < lw.top - 0.5) || (!(tall && el === li) && b.bottom > lw.bottom + 0.5) || b.top > lw.bottom) { fails.push('tasks: after ' + what + ' the open row is cut by the lane window (' + (el === li ? 'row' : el.className || el.tagName) + ' y ' + r1(b.top) + ' to ' + r1(b.bottom) + ', window y ' + r1(lw.top) + ' to ' + r1(lw.bottom) + ')'); return; }
    }
  };
  // The Move menu (drawn on the stage, outside the lanes): four radio items, one checked and not selectable (none for an unrated row), on the screen,
  // clear of the timeline, whole labels 16 px or larger, items at least 40 px tall. A row mid-move says Moving; a failed move says why, whole.
  const clickQ = new URLSearchParams(location.search).get('click') || '';
  // The Due menu has its own checks below; the Move checks look only at the Move menu.
  const dueRun = clickQ.includes('tb-due-btn');
  const estRun = clickQ.includes('tb-est-btn');
  const tagRun = clickQ.includes('tb-tags-btn');
  const menu = dueRun || estRun || tagRun ? null : document.querySelector('.tb-menu');
  const picked = clickQ.includes('.tb-mi[data-lane');
  if (clickQ.includes('tb-move-btn') && !picked && !menu) fails.push('tasks: the Move button did not open the menu');
  if (menu) {
    const mb = menu.getBoundingClientRect();
    const st = document.querySelector('.stage');
    const sb = st ? st.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: 2560 };
    const sc = sb.width / 2560 || 1;
    if (mb.width === 0 || mb.height === 0) fails.push('tasks: the Move menu is not drawn');
    if (mb.left < sb.left - 0.5 || mb.right > sb.right + 0.5 || mb.top < sb.top - 0.5 || mb.bottom > sb.bottom + 0.5) fails.push('tasks: the Move menu leaves the screen (x ' + r1((mb.left - sb.left) / sc) + ' to ' + r1((mb.right - sb.left) / sc) + ', y ' + r1((mb.top - sb.top) / sc) + ' to ' + r1((mb.bottom - sb.top) / sc) + ')');
    if (rib && mb.bottom > rib.getBoundingClientRect().top + 0.5) fails.push('tasks: the Move menu covers the timeline');
    const mis = [...menu.querySelectorAll('[role=menuitemradio]')];
    if (mis.length !== 4) fails.push('tasks: the Move menu has ' + mis.length + ' items, expected 4');
    const checked = mis.filter((b) => b.getAttribute('aria-checked') === 'true');
    const openRowEl = root.querySelector('.tb-row.open');
    const unrated = openRowEl && openRowEl.getAttribute('data-task') === 'b26';
    if (checked.length !== (unrated ? 0 : 1)) fails.push('tasks: ' + checked.length + ' Move items are checked, expected ' + (unrated ? 0 : 1));
    if (checked.some((b) => b.getAttribute('aria-disabled') !== 'true')) fails.push('tasks: the checked Move item can be selected');
    for (const b of mis) {
      const r = b.getBoundingClientRect();
      if (r.height / sc < 39.5) { fails.push('tasks: a Move item is ' + r1(r.height / sc) + ' px tall, under 40'); break; }
      if (parseFloat(getComputedStyle(b).fontSize) < 16 - 0.01) { fails.push('tasks: a Move item is under 16 px'); break; }
      const range = document.createRange();
      range.selectNodeContents(b);
      if (range.getBoundingClientRect().height > parseFloat(getComputedStyle(b).fontSize) * 1.6 || b.scrollWidth > b.clientWidth + 1) { fails.push('tasks: the Move item "' + b.textContent.trim() + '" wraps or is cut off'); break; }
    }
    const trig = root.querySelector('.tb-row.open .tb-move-btn');
    if (trig && trig.getAttribute('aria-expanded') !== 'true') fails.push('tasks: the Move button does not say its menu is open');
  }
  if (picked && /movefail=wait/.test(location.search)) {
    const li = root.querySelector('.tb-row.open');
    const mv = li && li.querySelector('.tb-move-btn');
    if (!li || !mv || mv.textContent.trim() !== 'Moving' || mv.getBoundingClientRect().height === 0) fails.push('tasks: a row mid-move does not say Moving');
    else {
      const want = (/data-lane=(q\d)\]\s*$/.exec(clickQ) || [])[1];
      if (want && li.closest('.tb-lane').getAttribute('data-lane') !== want) fails.push('tasks: the row mid-move is in ' + li.closest('.tb-lane').getAttribute('data-lane') + ', expected ' + want);
      const rb = li.getBoundingClientRect();
      const b = mv.getBoundingClientRect();
      if (b.right > rb.right + 0.5 || mv.scrollWidth > mv.clientWidth + 1) fails.push('tasks: Moving sticks out of its row');
      if (mv.getAttribute('aria-disabled') !== 'true') fails.push('tasks: the Move button is live while the row is moving');
      const openBtn = li.querySelector('.tb-open:not(.tb-move-btn)');
      if (openBtn && getComputedStyle(mv).color !== getComputedStyle(openBtn).color) fails.push('tasks: the Moving label is faded');
    }
  }
  if (picked && /movefail=[12]/.test(location.search)) {
    const li = root.querySelector('.tb-row.open');
    const er = li && li.querySelector('.tb-moveerr');
    if (!li || !er || er.getBoundingClientRect().height === 0) fails.push('tasks: a failed move says no reason');
    else {
      const rb = li.getBoundingClientRect();
      const b = er.getBoundingClientRect();
      if (b.right > rb.right + 0.5 || er.scrollWidth > er.clientWidth + 1 || er.scrollHeight > er.clientHeight + 1) fails.push('tasks: the failed move reason is cut off or sticks out of its row');
      { const home = (clickQ.match(/data-lane=(q\d)\] \.tb-row/) || [])[1] || 'q2'; if (li.closest('.tb-lane').getAttribute('data-lane') !== home) fails.push('tasks: a failed move left the row in ' + li.closest('.tb-lane').getAttribute('data-lane') + ', not back in ' + home); }
      if (!/Could not move: /.test(er.textContent)) fails.push('tasks: the failed move reason reads "' + er.textContent.trim() + '"');
    }
    openWhole('a failed move');
  }
  // The Due menu and the date grid (drawn on the stage like the Move menu): on the screen, clear of the timeline, items 40 px tall and 16 px or larger,
  // days of the grid 16 px or larger and at least 36 px tall; a row mid-write says Setting; a failed change says why, whole.
  if (dueRun) {
    const dm = document.querySelector('.tb-due-menu');
    const dpicked = clickQ.includes('.tb-mi[data-due=') && !clickQ.endsWith('data-due=pick');
    if (!dm && !dpicked) fails.push('tasks: the Due button did not open the menu');
    if (dm) {
      const mb = dm.getBoundingClientRect();
      const st = document.querySelector('.stage');
      const sb = st ? st.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: 2560 };
      const sc = sb.width / 2560 || 1;
      if (mb.width === 0 || mb.height === 0) fails.push('tasks: the Due menu is not drawn');
      if (mb.left < sb.left - 0.5 || mb.right > sb.right + 0.5 || mb.top < sb.top - 0.5 || mb.bottom > sb.bottom + 0.5) fails.push('tasks: the Due menu leaves the screen (x ' + r1((mb.left - sb.left) / sc) + ' to ' + r1((mb.right - sb.left) / sc) + ', y ' + r1((mb.top - sb.top) / sc) + ' to ' + r1((mb.bottom - sb.top) / sc) + ')');
      if (rib && mb.bottom > rib.getBoundingClientRect().top + 0.5) fails.push('tasks: the Due menu covers the timeline');
      const trig = root.querySelector('.tb-row.open .tb-due-btn');
      if (trig) {
        const tb = trig.getBoundingClientRect();
        const hitT = mb.left < tb.right && tb.left < mb.right && mb.top < tb.bottom && tb.top < mb.bottom;
        if (hitT) fails.push('tasks: the Due menu covers its own button');
        if (trig.getAttribute('aria-expanded') !== 'true') fails.push('tasks: the Due button does not say its menu is open');
      }
      const mis = [...dm.querySelectorAll('[role=menuitem]')];
      if (dm.classList.contains('tb-cal')) {
        const cells = [...dm.querySelectorAll('[data-day]')];
        if (cells.length < 28) fails.push('tasks: the date grid shows ' + cells.length + ' days');
        for (const c of cells) {
          const r = c.getBoundingClientRect();
          if (parseFloat(getComputedStyle(c).fontSize) < 16 - 0.01) { fails.push('tasks: a date grid day is under 16 px'); break; }
          if (r.height / sc < 35.5 || r.width / sc < 35.5) { fails.push('tasks: a date grid day is ' + r1(r.width / sc) + ' by ' + r1(r.height / sc) + ' px, under 36'); break; }
          if (r.right > mb.right + 0.5 || r.left < mb.left - 0.5) { fails.push('tasks: a date grid day sticks out of the popup'); break; }
        }
        if (!dm.querySelector('[data-day][tabindex="0"]')) fails.push('tasks: the date grid has no day to focus');
      } else {
        const hasDue = !!root.querySelector('.tb-row.open .tb-fact:not(.tb-listname)') && !/No due date/.test(root.querySelector('.tb-row.open .tb-facts')?.textContent || '');
        const want = hasDue ? 5 : 4;
        if (mis.length !== want) fails.push('tasks: the Due menu has ' + mis.length + ' items, expected ' + want);
        for (const b of mis) {
          const r = b.getBoundingClientRect();
          if (r.height / sc < 39.5) { fails.push('tasks: a Due item is ' + r1(r.height / sc) + ' px tall, under 40'); break; }
          if (parseFloat(getComputedStyle(b).fontSize) < 16 - 0.01) { fails.push('tasks: a Due item is under 16 px'); break; }
          const range = document.createRange();
          range.selectNodeContents(b);
          if (range.getBoundingClientRect().height > parseFloat(getComputedStyle(b).fontSize) * 1.6 || b.scrollWidth > b.clientWidth + 1) { fails.push('tasks: the Due item "' + b.textContent.trim() + '" wraps or is cut off'); break; }
        }
      }
    }
    if (/duefail=wait/.test(location.search) && dpicked) {
      const li = root.querySelector('.tb-row.open');
      const db = li && li.querySelector('.tb-due-btn');
      if (!li || !db || db.textContent.trim() !== 'Setting' || db.getBoundingClientRect().height === 0) fails.push('tasks: a row mid-write does not say Setting');
      else {
        const rb = li.getBoundingClientRect();
        const b = db.getBoundingClientRect();
        if (b.right > rb.right + 0.5 || db.scrollWidth > db.clientWidth + 1) fails.push('tasks: Setting sticks out of its row');
        if (db.getAttribute('aria-disabled') !== 'true') fails.push('tasks: the Due button is live while the row is being written');
        const openBtn = li.querySelector('.tb-open:not(.tb-move-btn):not(.tb-due-btn):not(.tb-now-btn)');
        if (openBtn && getComputedStyle(db).color !== getComputedStyle(openBtn).color) fails.push('tasks: the Setting label is faded');
      }
    }
    if (/duefail=[12]/.test(location.search) && dpicked) {
      const li = root.querySelector('.tb-row.open');
      const er = li && li.querySelector('.tb-dueerr');
      if (!li || !er || er.getBoundingClientRect().height === 0) fails.push('tasks: a failed due change says no reason');
      else {
        const rb = li.getBoundingClientRect();
        const b = er.getBoundingClientRect();
        if (b.right > rb.right + 0.5 || er.scrollWidth > er.clientWidth + 1 || er.scrollHeight > er.clientHeight + 1) fails.push('tasks: the failed due reason is cut off or sticks out of its row');
        if (!/Could not set the due date: /.test(er.textContent)) fails.push('tasks: the failed due reason reads "' + er.textContent.trim() + '"');
      }
      openWhole('a failed due change');
    }
    // Every Due button of the open row is 40 px or more tall and inside the row.
    const li0 = root.querySelector('.tb-row.open');
    const db0 = li0 && li0.querySelector('.tb-due-btn');
    if (db0) {
      const b = db0.getBoundingClientRect();
      if (b.height > 0 && b.height < 39.5) fails.push('tasks: the Due button is ' + r1(b.height) + ' px tall, under 40');
      if (b.right > li0.getBoundingClientRect().right + 0.5) fails.push('tasks: the Due button sticks out of its row');
    }
  }
  // The Estimate menu (drawn on the stage like the others): on the screen, clear of the timeline and of its own button, items 40 px tall and 16 px or larger,
  // whole labels; a row mid-write dims its chip and says Setting estimate to a screen reader; a failed change says why, whole, and the open row stays whole in its lane.
  if (estRun) {
    const em = document.querySelector('.tb-est-menu');
    const epicked = clickQ.includes('.tb-mi[data-est=');
    if (!em && !epicked) fails.push('tasks: the Estimate button did not open the menu');
    if (em) {
      const mb = em.getBoundingClientRect();
      const st = document.querySelector('.stage');
      const sb = st ? st.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: 2560 };
      const sc = sb.width / 2560 || 1;
      if (mb.width === 0 || mb.height === 0) fails.push('tasks: the Estimate menu is not drawn');
      if (mb.left < sb.left - 0.5 || mb.right > sb.right + 0.5 || mb.top < sb.top - 0.5 || mb.bottom > sb.bottom + 0.5) fails.push('tasks: the Estimate menu leaves the screen (x ' + r1((mb.left - sb.left) / sc) + ' to ' + r1((mb.right - sb.left) / sc) + ', y ' + r1((mb.top - sb.top) / sc) + ' to ' + r1((mb.bottom - sb.top) / sc) + ')');
      if (rib && mb.bottom > rib.getBoundingClientRect().top + 0.5) fails.push('tasks: the Estimate menu covers the timeline');
      const trig = root.querySelector('.tb-row.open .tb-est-btn');
      if (trig) {
        const tb = trig.getBoundingClientRect();
        if (mb.left < tb.right && tb.left < mb.right && mb.top < tb.bottom && tb.top < mb.bottom) fails.push('tasks: the Estimate menu covers its own button');
        if (trig.getAttribute('aria-expanded') !== 'true') fails.push('tasks: the Estimate button does not say its menu is open');
      }
      const mis = [...em.querySelectorAll('[role^=menuitem]')];
      const checked = mis.filter((b) => b.getAttribute('aria-checked') === 'true').length;
      const hasEst = !!root.querySelector('.tb-row.open .tb-est-btn[data-has-est]');
      if (mis.length !== (hasEst ? 5 : 4)) fails.push('tasks: the Estimate menu has ' + mis.length + ' items, expected ' + (hasEst ? 5 : 4));
      if (checked !== (hasEst ? 1 : 0)) fails.push('tasks: the Estimate menu marks ' + checked + ' sizes as current, expected ' + (hasEst ? 1 : 0));
      for (const b of mis) {
        const r = b.getBoundingClientRect();
        if (r.height / sc < 39.5) { fails.push('tasks: an Estimate item is ' + r1(r.height / sc) + ' px tall, under 40'); break; }
        if (parseFloat(getComputedStyle(b).fontSize) < 16 - 0.01) { fails.push('tasks: an Estimate item is under 16 px'); break; }
        const range = document.createRange();
        range.selectNodeContents(b);
        if (range.getBoundingClientRect().height > parseFloat(getComputedStyle(b).fontSize) * 1.6 || b.scrollWidth > b.clientWidth + 1) { fails.push('tasks: the Estimate item "' + b.textContent.trim() + '" wraps or is cut off'); break; }
      }
    }
    if (/estfail=wait/.test(location.search) && epicked) {
      const li = root.querySelector('.tb-row.open');
      const eb = li && li.querySelector('.tb-est-btn');
      if (!li || !eb || eb.getAttribute('aria-label') !== 'Setting estimate' || eb.getBoundingClientRect().height === 0) fails.push('tasks: a row mid-write does not say it is setting the estimate');
      else {
        if (eb.getBoundingClientRect().right > li.getBoundingClientRect().right + 0.5 || eb.scrollWidth > eb.clientWidth + 1) fails.push('tasks: the estimate chip sticks out of its row');
        if (eb.getAttribute('aria-disabled') !== 'true') fails.push('tasks: the Estimate button is live while the row is being written');
      }
      openWhole('a row mid estimate write');
    }
    if (/estfail=[12]/.test(location.search) && epicked) {
      const li = root.querySelector('.tb-row.open');
      const er = li && li.querySelector('.tb-esterr');
      if (!li || !er || er.getBoundingClientRect().height === 0) fails.push('tasks: a failed estimate change says no reason');
      else {
        if (er.getBoundingClientRect().right > li.getBoundingClientRect().right + 0.5 || er.scrollWidth > er.clientWidth + 1 || er.scrollHeight > er.clientHeight + 1) fails.push('tasks: the failed estimate reason is cut off or sticks out of its row');
        if (!/Could not set the estimate: /.test(er.textContent)) fails.push('tasks: the failed estimate reason reads "' + er.textContent.trim() + '"');
      }
      openWhole('a failed estimate change');
    }
    const li0 = root.querySelector('.tb-row.open');
    const eb0 = li0 && li0.querySelector('.tb-est-btn');
    if (eb0) {
      const b = eb0.getBoundingClientRect();
      if (b.height > 0 && b.height < 39.5) fails.push('tasks: the Estimate button is ' + r1(b.height) + ' px tall, under 40');
      if (b.right > li0.getBoundingClientRect().right + 0.5) fails.push('tasks: the Estimate button sticks out of its row');
    }
  }
  // The Tags menu (drawn on the stage like the others): on the screen, clear of the timeline and of its own button, tall as seven rows at most, items 40 px tall and
  // 16 px or larger, every name whole; a tick for each tag the row carries; a row mid-write says Setting and keeps its menu; a failed change says why, whole, and
  // the open row stays whole in its lane.
  if (tagRun) {
    const tm = document.querySelector('.tb-tags-menu');
    const tpicked = clickQ.includes('.tb-tags-menu .tb-mi');
    if (!tm) fails.push('tasks: the Tags button did not open the menu');
    if (tm) {
      const mb = tm.getBoundingClientRect();
      const st = document.querySelector('.stage');
      const sb = st ? st.getBoundingClientRect() : { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: 2560 };
      const sc = sb.width / 2560 || 1;
      if (mb.width === 0 || mb.height === 0) fails.push('tasks: the Tags menu is not drawn');
      if (mb.left < sb.left - 0.5 || mb.right > sb.right + 0.5 || mb.top < sb.top - 0.5 || mb.bottom > sb.bottom + 0.5) fails.push('tasks: the Tags menu leaves the screen (x ' + r1((mb.left - sb.left) / sc) + ' to ' + r1((mb.right - sb.left) / sc) + ', y ' + r1((mb.top - sb.top) / sc) + ' to ' + r1((mb.bottom - sb.top) / sc) + ')');
      if (rib && mb.bottom > rib.getBoundingClientRect().top + 0.5) fails.push('tasks: the Tags menu covers the timeline');
      const trig = root.querySelector('.tb-row.open .tb-tags-btn');
      if (trig) {
        const tb = trig.getBoundingClientRect();
        if (mb.left < tb.right && tb.left < mb.right && mb.top < tb.bottom && tb.top < mb.bottom) fails.push('tasks: the Tags menu covers its own button');
        if (trig.getAttribute('aria-expanded') !== 'true') fails.push('tasks: the Tags button does not say its menu is open');
      }
      const mis = [...tm.querySelectorAll('[role=menuitemcheckbox]')];
      if (mis.length === 0) fails.push('tasks: the Tags menu lists no tags');
      const ticks = mis.filter((b) => b.getAttribute('aria-checked') === 'true').length;
      const rowTags = root.querySelectorAll('.tb-row.open .tb-tags .tb-tag').length;
      if (ticks !== rowTags) fails.push('tasks: the Tags menu ticks ' + ticks + ' tags, the row shows ' + rowTags);
      for (const b of mis) {
        const r = b.getBoundingClientRect();
        if (r.height / sc < 39.5) { fails.push('tasks: a Tags item is ' + r1(r.height / sc) + ' px tall, under 40'); break; }
        if (parseFloat(getComputedStyle(b).fontSize) < 16 - 0.01) { fails.push('tasks: a Tags item is under 16 px'); break; }
        const range = document.createRange();
        range.selectNodeContents(b);
        if (range.getBoundingClientRect().height > parseFloat(getComputedStyle(b).fontSize) * 1.6 || b.scrollWidth > b.clientWidth + 1) { fails.push('tasks: the Tags item "' + b.textContent.trim() + '" wraps or is cut off'); break; }
      }
      if (mb.height / sc > 360) fails.push('tasks: the Tags menu is ' + r1(mb.height / sc) + ' px tall, over seven rows');
    }
    const li = root.querySelector('.tb-row.open');
    if (/tagfail=wait/.test(location.search) && tpicked) {
      const tb = li && li.querySelector('.tb-tags-btn');
      if (!li || !tb || !/Setting/.test(tb.textContent) || tb.getBoundingClientRect().height === 0) fails.push('tasks: a row mid-write does not say Setting on its Tags button');
      else if (tb.getAttribute('aria-disabled') !== 'true') fails.push('tasks: the Tags button is live while the row is being written');
      openWhole('a row mid tag write');
    }
    if (/tagfail=[12]/.test(location.search) && tpicked) {
      const er = li && li.querySelector('.tb-tagerr');
      if (!li || !er || er.getBoundingClientRect().height === 0) fails.push('tasks: a failed tag change says no reason');
      else {
        if (er.getBoundingClientRect().right > li.getBoundingClientRect().right + 0.5 || er.scrollWidth > er.clientWidth + 1 || er.scrollHeight > er.clientHeight + 1) fails.push('tasks: the failed tag reason is cut off or sticks out of its row');
        if (!/Could not set the tags: /.test(er.textContent)) fails.push('tasks: the failed tag reason reads "' + er.textContent.trim() + '"');
      }
      openWhole('a failed tag change');
    }
    const tb0 = li && li.querySelector('.tb-tags-btn');
    if (tb0) {
      const b = tb0.getBoundingClientRect();
      if (b.height > 0 && b.height < 39.5) fails.push('tasks: the Tags button is ' + r1(b.height) + ' px tall, under 40');
      if (b.right > li.getBoundingClientRect().right + 0.5) fails.push('tasks: the Tags button sticks out of its row');
    }
  }
  // The buttons of an open row's action lines: every button on one line has the same top (within 0.5 px), and the lines are 8 px apart.
  {
    const bar = root.querySelector('.tb-row.open .tb-acts');
    if (bar) {
      const bs = [...bar.querySelectorAll('button')].map((b) => b.getBoundingClientRect()).filter((b) => b.height > 0);
      const lines = [];
      for (const b of bs) {
        const line = lines.find((l) => Math.min(l.bottom, b.bottom) - Math.max(l.top, b.top) > b.height / 2);
        if (line) line.items.push(b);
        else lines.push({ top: b.top, bottom: b.bottom, items: [b] });
      }
      for (const l of lines) {
        const tops = l.items.map((b) => b.top);
        if (Math.max(...tops) - Math.min(...tops) > 0.5) { fails.push('tasks: the buttons on one action line differ in top by ' + r1(Math.max(...tops) - Math.min(...tops)) + ' px'); break; }
      }
      lines.sort((a, b) => a.top - b.top);
      for (let i = 1; i < lines.length; i++) {
        const gap = lines[i].top - lines[i - 1].bottom;
        if (Math.abs(gap - 8) > 0.6) { fails.push('tasks: ' + r1(gap) + ' px between action lines, expected 8'); break; }
      }
    }
  }
  // The subtasks of an open row: one checkbox row each (role checkbox, 40 px tall at least), text 16 px or larger and whole, the tick clear of the text, the list inside the
  // row and its lane, in order after the buttons; the ticked count agrees with the row's "x of y subtasks done"; a tick shows at once, a row mid-write is off, a failed tick says why.
  {
    const li = root.querySelector('.tb-row.open');
    const subs = li && li.querySelector('.tb-subs');
    if (li && subs) {
      const lb = li.getBoundingClientRect();
      const lane = li.closest('.tb-lane').getBoundingClientRect();
      const sb = subs.getBoundingClientRect();
      if (sb.left < lb.left - 0.5 || sb.right > lb.right + 0.5 || sb.left < lane.left - 0.5 || sb.right > lane.right + 0.5) fails.push('tasks: the subtask list leaves the lane (x ' + r1(sb.left) + ' to ' + r1(sb.right) + ', lane x ' + r1(lane.left) + ' to ' + r1(lane.right) + ')');
      const rows = [...subs.querySelectorAll('.tb-subrow')];
      const bad = { small: 0, short: 0, overlap: 0, cut: 0, role: 0 };
      for (const b of rows) {
        const r = b.getBoundingClientRect();
        const t = b.querySelector('.tb-subtitle');
        const ck = b.querySelector('.ck');
        if (r.height < 39.5) bad.short++;
        if (b.getAttribute('role') !== 'checkbox' || !b.hasAttribute('aria-checked')) bad.role++;
        if (!t || !ck) continue;
        if (parseFloat(getComputedStyle(t).fontSize) < 16 - 0.01) bad.small++;
        const tb = t.getBoundingClientRect();
        const cb = ck.getBoundingClientRect();
        if (cb.right > tb.left + 0.5 && cb.left < tb.right && cb.bottom > tb.top && cb.top < tb.bottom) bad.overlap++;
        if (t.scrollWidth > t.clientWidth + 1 || tb.right > r.right + 0.5) bad.cut++;
      }
      if (bad.small) fails.push('tasks: ' + bad.small + ' subtask titles are under 16 px');
      if (bad.short) fails.push('tasks: ' + bad.short + ' subtask rows are under 40 px tall');
      if (bad.overlap) fails.push('tasks: ' + bad.overlap + ' subtask ticks overlap their text');
      if (bad.cut) fails.push('tasks: ' + bad.cut + ' subtask titles are cut off or stick out of their row');
      if (bad.role) fails.push('tasks: ' + bad.role + ' subtask rows are not checkboxes');
      const heads = [...li.querySelectorAll('.tb-acts button')];
      const lastHead = heads.length ? heads[heads.length - 1] : null;
      if (lastHead && !(lastHead.compareDocumentPosition(subs) & Node.DOCUMENT_POSITION_FOLLOWING)) fails.push('tasks: the subtask list comes before the action buttons in the tab order');
      const ticked = rows.filter((b) => b.getAttribute('aria-checked') === 'true').length;
      const fact = [...li.querySelectorAll('.tb-fact')].map((e) => e.textContent).find((x) => /subtasks done/.test(x));
      const m = fact && /^(\d+) of (\d+) subtasks done/.exec(fact.trim());
      if (!m || Number(m[1]) !== ticked || Number(m[2]) !== rows.length) fails.push('tasks: the row says "' + (fact || 'nothing') + '" but ' + ticked + ' of ' + rows.length + ' subtasks are ticked');
      const subRun = clickQ.includes('tb-subrow');
      // The row the click pressed: the nth-child of its selector (b1's first subtask starts ticked, so its variants press the second).
      const pressed = /li:nth-child\((\d+)\) \.tb-subrow/.exec(clickQ);
      const first = rows[pressed ? Number(pressed[1]) - 1 : 0];
      const was = new URLSearchParams(location.search).get('subs');
      if (subRun && first) {
        const fail = /subfail=[12]/.test(location.search);
        if (/subfail=wait/.test(location.search)) {
          if (first.getAttribute('aria-disabled') !== 'true') fails.push('tasks: a subtask mid-write is still live');
          if (first.getAttribute('aria-checked') !== 'true') fails.push('tasks: a subtask mid-write does not show its tick');
        } else if (fail) {
          if (first.getAttribute('aria-checked') === 'true') fails.push('tasks: a failed subtask tick did not flip back');
          const er = li.querySelector('.tb-suberr');
          if (!er || er.getBoundingClientRect().height === 0) fails.push('tasks: a failed subtask tick says no reason');
          else {
            if (er.getBoundingClientRect().right > lb.right + 0.5 || er.scrollWidth > er.clientWidth + 1 || er.scrollHeight > er.clientHeight + 1) fails.push('tasks: the failed subtask reason is cut off or sticks out of its row');
            if (!/Could not save the tick: /.test(er.textContent)) fails.push('tasks: the failed subtask reason reads "' + er.textContent.trim() + '"');
          }
        } else if (first.getAttribute('aria-checked') !== 'true' && !was) fails.push('tasks: a good subtask tick is not shown');
      }
    } else if (li && clickQ.includes('tb-subrow')) fails.push('tasks: the open row lists no subtasks');
  }
  // A moved row is open in its new lane and shown whole: no part of it below or above the lane's visible box.
  if (picked && qs0.get('board') === 'many' && /data-lane=q4\]\s*$/.test(clickQ) && !/movefail=/.test(location.search)) {
    const li = root.querySelector('.tb-row.open');
    const lst = li && li.closest('.tb-list');
    if (!li || !lst || li.closest('.tb-lane').getAttribute('data-lane') !== 'q4') fails.push('tasks: the moved row is not open in Neither');
    else {
      const rb = li.getBoundingClientRect();
      const lb = lst.getBoundingClientRect();
      // A row taller than its lane (its subtasks make it so) is in place when it starts at the top of the lane.
      if (rb.height > lb.height + 1 ? Math.abs(rb.top - lb.top) > 1 : rb.top < lb.top - 1 || rb.bottom > lb.bottom + 1) fails.push('tasks: the moved open row is not whole in its lane (row y ' + r1(rb.top) + ' to ' + r1(rb.bottom) + ', lane list y ' + r1(lb.top) + ' to ' + r1(lb.bottom) + ')');
    }
  }
  if (picked && !/movefail=/.test(location.search)) {
    const li = root.querySelector('.tb-row.open');
    if (!li || li.closest('.tb-lane').getAttribute('data-lane') !== ((/data-lane=(q\d)\]\s*$/.exec(clickQ) || [])[1] || 'q3')) fails.push('tasks: after a good move the open row is not in the new lane');
    else if (li.querySelector('.tb-move-btn')?.textContent.trim() === 'Moving') fails.push('tasks: a good move still says Moving');
  }
  // Rows that open: at most one, showing every tag by name and the Open in AE Tasks button.
  const open = [...root.querySelectorAll('.tb-main[aria-expanded="true"]')];
  if (open.length > 1) fails.push('tasks: ' + open.length + ' rows are open at once');
  if ((qs.get('click') || '').includes('.tb-main') && open.length !== 1) fails.push('tasks: the tapped row did not open');
  for (const m of open) {
    const li = m.closest('.tb-row');
    const btn = li.querySelector('.tb-open');
    if (!btn || btn.getBoundingClientRect().height === 0 || !/Open in AE Tasks/.test(btn.textContent)) fails.push('tasks: the open row has no "Open in AE Tasks" action');
    else if (btn.getBoundingClientRect().height < 39.5) fails.push('tasks: "Open in AE Tasks" is under 40 px tall');
    const lb = li.closest('.tb-lane').getBoundingClientRect();
    const b = li.getBoundingClientRect();
    const list = li.parentElement.getBoundingClientRect();
    if (b.bottom > Math.max(list.bottom, lb.bottom) + 0.5 && !(b.height > list.height + 0.5 && li.parentElement.scrollHeight > li.parentElement.clientHeight + 1)) fails.push('tasks: the open row runs past its lane');
    if (b.height > 0 && li.querySelector('.tb-title-open') && li.querySelector('.tb-title-open').getBoundingClientRect().height > 2 * 26 + 12) fails.push('tasks: the open title takes more than two lines');
  }
  // A list name wraps inside the open row, even a 60 character one with no break in it.
  for (const m of open) {
    const li = m.closest('.tb-row');
    const nm = li.querySelector('.tb-listname');
    if (!nm || nm.getBoundingClientRect().height === 0) continue;
    const nb = nm.getBoundingClientRect();
    const rb = li.getBoundingClientRect();
    if (nb.right > rb.right + 0.5 || nm.scrollWidth > nm.clientWidth + 1) fails.push('tasks: the open row list name "' + nm.textContent.trim().slice(0, 24) + '" sticks out of its row');
  }
  // A closed row's right column (vote 1A): the due chip and estimate on its first line, the tag tile and marks (subtasks, notes, links, files) on a second line
  // under them, right aligned, all inside the column and the row. The title sits beside the column, never over it; nothing sits under the title. Row height is natural (vote 2B):
  // as tall as the title or the column, never taller. Nothing overlaps.
  for (const li of root.querySelectorAll('.tb-row:not(.open)')) {
    const rc = li.querySelector('.tb-rc');
    const titleEl = li.querySelector('.tb-title');
    if (!titleEl || li.getBoundingClientRect().height === 0) continue;
    const main = li.querySelector('.tb-main').getBoundingClientRect();
    const title = titleEl.getBoundingClientRect();
    const name = titleEl.textContent.trim().slice(0, 30);
    const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const rowB = li.getBoundingClientRect();
    if (!rc) {
      if (rowB.height > title.height + 14 + 1 + 14.5 && title.height <= 52) fails.push('tasks: the row "' + name + '" is ' + r1(rowB.height) + ' px tall with nothing but its title');
      continue;
    }
    const col = rc.getBoundingClientRect();
    if (col.right > main.right + 0.5 || col.left < main.left - 0.5 || col.top < main.top - 0.5 || col.bottom > main.bottom + 0.5) { fails.push('tasks: the right column of "' + name + '" sticks out of the row'); break; }
    if (col.left < title.right - 0.5 && col.top < title.bottom - 0.5 && col.bottom > title.top + 0.5 && hit(col, title)) { fails.push('tasks: the right column overlaps the title "' + name + '"'); break; }
    if (title.width < 140) { fails.push('tasks: the right column leaves the title "' + name + '" only ' + r1(title.width) + ' px'); break; }
    if (title.width < main.width * 0.55 - 1) { fails.push('tasks: the right column squeezes the title "' + name + '" to ' + r1(title.width) + ' px, under 55% of the row (' + r1(main.width * 0.55) + ' px)'); break; }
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
    // Natural height: the row is the taller of the title and the column, plus the row's padding and rule; never more.
    if (title.height <= 26.5 && !mk && top) {
      const plain = [...root.querySelectorAll('.tb-row:not(.open)')].filter((p) => !p.querySelector('.tb-rc') && p.querySelector('.tb-title') && p.getBoundingClientRect().height > 0 && p.querySelector('.tb-title').getBoundingClientRect().height <= 26.5).map((p) => p.getBoundingClientRect().height);
      const plainH = plain.length ? Math.min(...plain) : title.height + 15;
      if (Math.abs(rowB.height - plainH) > 0.5) fails.push('tasks: the one line row "' + name + '" with a chip is ' + r1(rowB.height) + ' px tall, a plain one line row is ' + r1(plainH));
    }
    const natural = Math.max(title.height, col.height) + 14 + 1;
    if (rowB.height > natural + 1) fails.push('tasks: the row "' + name + '" is ' + r1(rowB.height) + ' px tall, natural is ' + r1(natural));
  }
  // An open row with marks lists every fact in words: list name, subtasks, notes, links, files, comments, ages.
  for (const m of open) {
    const li = m.closest('.tb-row');
    if (li.getAttribute('data-task') === 'bx1' || li.getAttribute('data-task') === 'bx2') {
      const d = li.querySelector('.tb-detail');
      const text = d && d.getBoundingClientRect().height > 0 ? d.textContent : '';
      for (const need of [/2 of 5 subtasks done/, /Has notes/, /3 links/, /1 file/, /2 comments/, /Added .*, updated /]) {
        if (!need.test(text)) fails.push('tasks: the open row detail is missing ' + need);
      }
      if (!li.querySelector('.tb-listname')) fails.push('tasks: the open row has no list name');
    }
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
      // Without a twin: an untouched closed row with a one line title and no marks is 40 px plus its 1 px rule; a two line title is its text plus 14 px plus the rule.
      const th = txt.getBoundingClientRect().height;
      const twin = document.querySelector('.tb-row[data-task="' + tickRow.getAttribute('data-task') + 'b"]');
      if (twin) {
        const tb = twin.getBoundingClientRect().height;
        if (Math.abs(rb.height - tb) > 0.5) fails.push('tasks: the ticked row is ' + r1(rb.height) + ' px tall, the same row untouched is ' + r1(tb) + ' px (rows below would jump)');
      } else {
        const want = Math.max(40, th + 14) + 1;
        if (Math.abs(rb.height - want) > 0.5) fails.push('tasks: the ticked row is ' + r1(rb.height) + ' px tall, the row it replaced is ' + r1(want) + ' px');
        if (th <= 26.5) {
          const plain = [...document.querySelectorAll('.tb-row:not(.pending):not(.open)')].find((li) => li.querySelector('.tb-title').getBoundingClientRect().height <= 26.5 && li.querySelector('.tb-main').getBoundingClientRect().height <= 40.5);
          if (!plain) fails.push('tasks: no untouched one line row to measure the ticked row against');
          else if (Math.abs(plain.getBoundingClientRect().height - rb.height) > 0.5) fails.push('tasks: the ticked one line row is ' + r1(rb.height) + ' px tall, an untouched one line row is ' + r1(plain.getBoundingClientRect().height) + ' px');
        }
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
  if (!sum || !/\d+ shown, /.test(sum.textContent)) fails.push('tasks: the summary line is missing');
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
      variant('All, the every-mark row open', '', { click: ALL + ' >> .tb-row[data-task=bx2] .tb-main' }),
      variant('All, the long every-mark row open', '', { click: ALL + ' >> .tb-row[data-task=bx1] .tb-main' }),
      variant('All, one huge row in a short lane', 'board=tall', { click: ALL }),
      variant('All, huge row open', 'board=tall', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(1) .tb-main' }),
      variant('All, a row open below the huge row', 'board=tall', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(2) .tb-main' }),
      variant('All, the 60 character list name row open', '', { click: ALL + ' >> .tb-row[data-task=b13] .tb-main' }),
      variant('All, a row open', '', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(2) .tb-main' }),
      variant('Today, big counts (128 and 128)', 'board=big'),
      variant('Today, day over (18:00)', '', { q: fitQuery('').replace(at, encodeURIComponent('2026-11-11T18:00:00-08:00')) }),
      variant('Today, day over, big counts', 'board=big', { q: fitQuery('board=big').replace(at, encodeURIComponent('2026-11-11T18:00:00-08:00')) }),
      variant('Today, calendar cannot be read', 'meet=signedout'),
      variant('Today, calendar cannot be read, zero counts', 'meet=signedout&board=none'),
      variant('All, big counts (128 and 128)', 'board=big', { click: ALL }),
      variant('Today, the short calendar up', '', { click: 'rest:.t-day >> settle:.main' }),
      variant('All, the short calendar up', 'board=many', { click: ALL + ' >> rest:.t-day >> settle:.main' }),
      variant('All, a lane overflows, scrolled part way', 'board=many', { click: ALL + ' >> scroll:.tb-lane[data-lane=q3] .tb-list=200' }),
      variant('All, a lane overflows, scrolled to its end', 'board=many', { click: ALL + ' >> scroll:.tb-lane[data-lane=q3] .tb-list=99999' }),
      variant('All, long titles, one row open', 'board=long', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(1) .tb-main' }),
      variant('Add box, a long typed title', '', { click: TYPE(LONG_TEXT) }),
      variant('Add box, All', '', { click: ALL }),
      variant('Add box, a failed add shows its reason', 'addfail=1', { click: TYPE(LONG_TEXT) + ' >> .tb-addgo' }),
      variant('Add box, a timed out add shows its two line reason', 'addfail=2', { click: TYPE(LONG_TEXT) + ' >> .tb-addgo' }),
      variant('Add box, an empty add shows its reason', '', { click: '.tb-addgo' }),
      variant('Estimate, the 60 character list name row, a failed change opens whole', 'estfail=1', { click: ALL + ' >> .tb-row[data-task=b13] .tb-main >> ' + EST + ' >> ' + EPICK('45') }),
      variant('Due, the 60 character list name row, a failed change opens whole', 'duefail=1', { click: ALL + ' >> .tb-row[data-task=b13] .tb-main >> ' + DUE + ' >> ' + DPICK('tomorrow') }),
      variant('Move menu open, a row in Urgent + Important', '', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row[data-task=b1] .tb-main >> ' + MOVE }),
      variant('Move menu open, a row in Urgent', '', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + MOVE }),
      variant('Move menu open, a row in Important', '', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row[data-task=b10] .tb-main >> ' + MOVE }),
      variant('Move menu open, a row in Neither (the rightmost lane)', '', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main >> ' + MOVE }),
      variant('Move menu open, an unrated row', '', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b26] .tb-main >> ' + MOVE }),
      variant('Move menu open, a row low in a full lane', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(3) .tb-main >> ' + MOVE }),
      variant('Move, a row mid-move', 'movefail=wait', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + MOVE + ' >> ' + PICK('q3') }),
      variant('Move, a row mid-move into the rightmost lane', 'movefail=wait', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row[data-task=b1] .tb-main >> ' + MOVE + ' >> ' + PICK('q4') }),
      variant('Move, a failed move', 'movefail=1', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + MOVE + ' >> ' + PICK('q3') }),
      variant('Move, a failed move into Neither', 'movefail=1', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + MOVE + ' >> ' + PICK('q4') }),
      variant('Move, a timed out move', 'movefail=2', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + MOVE + ' >> ' + PICK('q1') }),
      variant('Move, the first Urgent + Important row into a full Neither lane', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row:nth-child(1) .tb-main >> ' + MOVE + ' >> ' + PICK('q4') }),
      variant('Move, the first Urgent + Important row into a Neither lane that fit whole before the move', 'board=many', { click: '.tb-lane[data-lane=q1] .tb-row:nth-child(1) .tb-main >> ' + MOVE + ' >> ' + PICK('q4') }),
      variant('Move, a row after a good move', '', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + MOVE + ' >> ' + PICK('q3') }),
      variant('Due menu open, a row in Urgent + Important', '', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row[data-task=b1] .tb-main >> ' + DUE }),
      variant('Due menu open, a row in Urgent', '', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + DUE }),
      variant('Due menu open, a row in Important', '', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row[data-task=b10] .tb-main >> ' + DUE }),
      variant('Due menu open, a row in Neither (the rightmost lane)', '', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main >> ' + DUE }),
      variant('Due menu open, a row low in a full lane', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(3) .tb-main >> ' + DUE }),
      variant('Due date grid open, a row in Urgent + Important', '', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row[data-task=b1] .tb-main >> ' + DUE + ' >> ' + DPICK('pick') }),
      variant('Due date grid open, a row in Important', '', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row[data-task=b10] .tb-main >> ' + DUE + ' >> ' + DPICK('pick') }),
      variant('Due date grid open, a row in Neither (the rightmost lane)', '', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main >> ' + DUE + ' >> ' + DPICK('pick') }),
      variant('Due date grid open, a row low in a full lane', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(3) .tb-main >> ' + DUE + ' >> ' + DPICK('pick') }),
      variant('Due, a row mid-write', 'duefail=wait', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + DUE + ' >> ' + DPICK('tomorrow') }),
      variant('Due, a failed change', 'duefail=1', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + DUE + ' >> ' + DPICK('tomorrow') }),
      variant('Due, a timed out change in the rightmost lane', 'duefail=2', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main >> ' + DUE + ' >> ' + DPICK('tomorrow') }),
      variant('Move, a failed move on the last row of a full lane', 'board=many&movefail=1', { click: ALL + ' >> ' + '.tb-lane[data-lane=q1] .tb-row:last-child .tb-main' + ' >> ' + MOVE + ' >> ' + PICK('q4') }),
      variant('Move, a timed out move on the last row of a full lane', 'board=many&movefail=2', { click: ALL + ' >> ' + '.tb-lane[data-lane=q1] .tb-row:last-child .tb-main' + ' >> ' + MOVE + ' >> ' + PICK('q4') }),
      variant('Due, a failed change on the last row of a full lane', 'board=many&duefail=1', { click: ALL + ' >> ' + '.tb-lane[data-lane=q1] .tb-row:last-child .tb-main' + ' >> ' + DUE + ' >> ' + DPICK('tomorrow') }),
      variant('Due, a timed out change on the last row of a full lane', 'board=many&duefail=2', { click: ALL + ' >> ' + '.tb-lane[data-lane=q1] .tb-row:last-child .tb-main' + ' >> ' + DUE + ' >> ' + DPICK('tomorrow') }),
      variant('Estimate menu open, a row in Urgent + Important', '', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row[data-task=b1] .tb-main >> ' + EST }),
      variant('Estimate menu open, a row in Urgent', '', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + EST }),
      variant('Estimate menu open, a row in Important', '', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row[data-task=b10] .tb-main >> ' + EST }),
      variant('Estimate menu open, a row in Neither (the rightmost lane)', '', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main >> ' + EST }),
      variant('Estimate menu open, a row low in a full lane', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(3) .tb-main >> ' + EST }),
      variant('Estimate menu open, the last row of a full lane', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row:last-child .tb-main >> ' + EST }),
      variant('Estimate, a row mid-write', 'estfail=wait', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + EST + ' >> ' + EPICK('45') }),
      variant('Estimate, a failed change', 'estfail=1', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + EST + ' >> ' + EPICK('45') }),
      variant('Estimate, a timed out change in the rightmost lane', 'estfail=2', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main >> ' + EST + ' >> ' + EPICK('45') }),
      variant('Estimate, a failed change on the last row of a full lane', 'board=many&estfail=1', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row:last-child .tb-main >> ' + EST + ' >> ' + EPICK('45') }),
      variant('Estimate, a row after a good change', '', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + EST + ' >> ' + EPICK('45') }),
      variant('Tags menu open, a row in Urgent + Important', '', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row[data-task=b1] .tb-main >> ' + TAGS }),
      variant('Tags menu open, a row with five tags in Urgent', '', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b7] .tb-main >> ' + TAGS }),
      variant('Tags menu open, a row with no tags in Important', '', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row[data-task=b11] .tb-main >> ' + TAGS }),
      variant('Tags menu open, a long tag list that scrolls, in the rightmost (narrow) lane', 'tagsmany=1', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main >> ' + TAGS }),
      variant('Tags menu open, the last row of a full lane (the lane foot)', 'board=many&tagsmany=1', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row:last-child .tb-main >> ' + TAGS }),
      variant('Tags menu open, a row low in a full lane', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(3) .tb-main >> ' + TAGS }),
      variant('Tags, a row after a good tick', '', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + TAGS + ' >> ' + TPICK(7) }),
      variant('Tags, the alias is stored under its canonical name', 'tagalias=1', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b8] .tb-main >> ' + TAGS + ' >> .tb-tags-menu .tb-mi[data-tag="biz dev"]' }),
      variant('Tags, a row mid-write', 'tagfail=wait', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + TAGS + ' >> ' + TPICK(7) }),
      variant('Tags, a failed change', 'tagfail=1', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + TAGS + ' >> ' + TPICK(7) }),
      variant('Tags, a timed out change in the rightmost lane', 'tagfail=2', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main >> ' + TAGS + ' >> ' + TPICK(7) }),
      variant('Tags, a failed change on the last row of a full lane', 'board=many&tagfail=1', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row:last-child .tb-main >> ' + TAGS + ' >> ' + TPICK(7) }),
      variant('Subtasks, one subtask on the last row of a full lane', 'board=many&subs=1', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row:last-child .tb-main' }),
      variant('Subtasks, six long subtasks on the last row of a full lane', 'board=many&subs=6', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row:last-child .tb-main' }),
      variant('Subtasks, twelve long subtasks on the last row of a full lane', 'board=many&subs=12', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row:last-child .tb-main' }),
      variant('Subtasks, one subtask in the narrow lane', 'subs=1', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main' }),
      variant('Subtasks, six long subtasks in the narrow lane', 'subs=6', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main' }),
      variant('Subtasks, twelve long subtasks in the narrow lane', 'subs=12', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main' }),
      variant('Subtasks, a row with the stored subtasks', '', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row[data-task=b1] .tb-main' }),
      variant('Subtasks, a tick shows at once', '', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row[data-task=b1] .tb-main >> ' + SUBS_B1 }),
      variant('Subtasks, a tick mid-write', 'subfail=wait', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row[data-task=b1] .tb-main >> ' + SUBS_B1 }),
      variant('Subtasks, a failed tick', 'subfail=1', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row[data-task=b1] .tb-main >> ' + SUBS_B1 }),
      variant('Subtasks, a timed out tick in the narrow lane', 'subfail=2&subs=1', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main >> ' + SUBS }),
      variant('All, a row open in the overflowing lane', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(3) .tb-main' }),
      variant('Sweep, the Friday chip beside Find', 'sweep=on'),
      variant('Sweep, the card', 'sweep=on', { click: '.tb-sweep', checks: ['.tb'] }),
      variant('Sweep, the card, a long title', 'sweep=on&board=long', { click: '.tb-sweep', checks: ['.tb'] }),
      variant('Sweep, the done screen', 'sweep=on&sweepn=2', { click: '.tb-sweep >> .sw-key.keep >> .sw-cap >> .sw-key.keep', checks: ['.tb'] }),
      variant('Sweep, a failed write', 'sweep=on&sweepn=1&sweepfail=1', { click: '.tb-sweep >> .sw-key.next >> .sw-cap >> .sw-endkeys .sw-key', checks: ['.tb'] }),
      variant('Sweep, the back step after a failed write', 'sweep=on&sweepn=1&sweepfail=1', { click: '.tb-sweep >> .sw-key.next >> .sw-err button:nth-child(2)', checks: ['.tb'] }),
    ],
    measurements: { tasksTab: measureTasks },
    rules: {
      tasksTab: (v, results, emit) => {
        if (!v.name.startsWith('Tasks, ')) return false;
        if (results.tasksTab.measurementError) emit('  FAIL ' + results.tasksTab.measurementError);
        else for (const f of results.tasksTab) emit('  FAIL ' + f);
        if (!results.tasksTab.length) emit('  ok   tasks: four equal lanes inside the band, 16 px apart, filling the width; texts 16 px or more; labels whole; "plus N more" true; one row open at most');
        return results.tasksTab.length > 0;
      },
    },
    breaks: {
      'tasktab-chip-row-taller': {
        css: '.tb-rc-top > .tb-due, .tb-rc-top > .tb-est { margin-block: 0 !important; }',
        expect: /^ *FAIL tasks: the one line row .* with a chip is .* px tall, a plain one line row is/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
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
      'tasktab-open-title-clamped': {
        css: '.tb-title { max-height: 26px !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: the open row title .* is not whole/m,
        appliesTo: (v) => v.name === 'Tasks, All, the long every-mark row open',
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
      'tasktab-open-whole-after-error': {
        css: '.tb-lane[data-lane="q3"] .tb-list { max-height: 180px !important; }',
        expect: /^ *FAIL tasks: after a failed (estimate|due) change the open row is cut by the lane window/m,
        appliesTo: (v) => /the 60 character list name row, a failed change opens whole/.test(v.name),
      },
      'tasktab-open-row-cut': {
        css: '.tb-lane[data-lane="q2"] .tb-list { max-height: 200px !important; }',
        expect: /^ *FAIL tasks: after a failed due change the open row is cut by the lane window/m,
        appliesTo: (v) => v.name === 'Tasks, Due, a failed change',
      },
      'tasktab-estimate-open-row-cut': {
        css: '.tb-lane[data-lane="q2"] .tb-list { max-height: 200px !important; }',
        expect: /^ *FAIL tasks: after a failed estimate change the open row is cut by the lane window/m,
        appliesTo: (v) => v.name === 'Tasks, Estimate, a failed change',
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
        expect: /^ *FAIL tasks: a closed row is .* px tall, expected at least 40/m,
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
        expect: /^ *FAIL tasks: something sits under the title/m,
        appliesTo: (v) => v.name === 'Tasks, All, row shapes with marks',
      },
      'tasktab-marks-wrap': {
        css: '.tb-rc-marks { flex-wrap: wrap !important; width: 30px !important; } .tb-marks { flex-wrap: wrap !important; white-space: normal !important; }',
        expect: /^ *FAIL tasks: .*(wrap|stick out|outside its right column|overlap)/m,
        appliesTo: (v) => v.name === 'Tasks, All, row shapes with marks',
      },
      'tasktab-marks-left': {
        css: '.tb-rc { align-items: flex-start !important; }',
        expect: /^ *FAIL tasks: a line of the right column of .* is not right aligned/m,
        appliesTo: (v) => v.name === 'Tasks, All, row shapes with marks',
      },
      'tasktab-row-stretched': {
        css: '.tb-row:not(.open) .tb-main { min-height: 120px !important; }',
        expect: /^ *FAIL tasks: the row .* px tall, natural is/m,
        appliesTo: (v) => v.name === 'Tasks, All, row shapes with marks',
      },
      'tasktab-detail-gone': {
        css: '.tb-detail { display: none !important; }',
        expect: /^ *FAIL tasks: the open row detail is missing/m,
        appliesTo: (v) => v.name === 'Tasks, All, the every-mark row open',
      },
      'tasktab-listname-nowrap': {
        css: '.tb-listname { white-space: nowrap !important; overflow-wrap: normal !important; }',
        expect: /^ *FAIL tasks: the open row list name .* sticks out of its row/m,
        appliesTo: (v) => v.name === 'Tasks, All, the 60 character list name row open',
      },
      'tasktab-open-action': {
        css: '.tb-open { display: none !important; }',
        expect: /^ *FAIL tasks: the open row has no "Open in AE Tasks"/m,
        appliesTo: (v) => v.name === 'Tasks, All, a row open',
      },
      'tasktab-menu-off-screen': {
        css: '.tb-menu { left: 2400px !important; width: 300px !important; }',
        expect: /^ *FAIL tasks: the Move menu leaves the screen/m,
        appliesTo: (v) => v.name === 'Tasks, Move menu open, a row in Neither (the rightmost lane)',
      },
      'tasktab-menu-small': {
        css: '.tb-mi { font-size: 12px !important; height: 30px !important; }',
        expect: /^ *FAIL tasks: a Move item is/m,
        appliesTo: (v) => v.name === 'Tasks, Move menu open, a row in Important',
      },
      'tasktab-menu-wraps': {
        css: '.tb-mi { white-space: normal !important; } .tb-menu { width: 120px !important; }',
        expect: /^ *FAIL tasks: the Move item .* wraps or is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Move menu open, a row in Urgent + Important',
      },
      'tasktab-moved-row-off-view': {
        css: '.tb-lane[data-lane=q4] .tb-list { max-height: 100px !important; }',
        expect: /^ *FAIL tasks: the moved open row is not whole in its lane/m,
        appliesTo: (v) => v.name === 'Tasks, Move, the first Urgent + Important row into a full Neither lane',
      },
      'tasktab-moved-row-past-cut': {
        css: '.tb-lane[data-lane=q4] .tb-list { max-height: 97px !important; }',
        expect: /^ *FAIL tasks: the moved open row is not whole in its lane/m,
        appliesTo: (v) => v.name === 'Tasks, Move, the first Urgent + Important row into a Neither lane that fit whole before the move',
      },
      'tasktab-due-menu-offscreen': {
        css: '.tb-due-menu { left: -400px !important; }',
        expect: /^ *FAIL tasks: the Due menu leaves the screen/m,
        appliesTo: (v) => v.name === 'Tasks, Due menu open, a row in Neither (the rightmost lane)',
      },
      'tasktab-due-grid-small-days': {
        css: '.tb-cal-day { font-size: 12px !important; }',
        expect: /^ *FAIL tasks: a date grid day is under 16 px/m,
        appliesTo: (v) => v.name === 'Tasks, Due date grid open, a row in Important',
      },
      'tasktab-due-grid-off-screen': {
        css: '.tb-cal { left: 2400px !important; }',
        expect: /^ *FAIL tasks: the Due menu leaves the screen/m,
        appliesTo: (v) => v.name === 'Tasks, Due date grid open, a row in Neither (the rightmost lane)',
      },
      'tasktab-due-no-setting': {
        css: '.tb-due-btn { display: none !important; }',
        expect: /^ *FAIL tasks: a row mid-write does not say Setting/m,
        appliesTo: (v) => v.name === 'Tasks, Due, a row mid-write',
      },
      'tasktab-due-reason-cut': {
        css: '.tb-dueerr { max-width: 60px !important; max-height: 16px !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: the failed due reason is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Due, a failed change',
      },
      'tasktab-tags-menu-off-screen': {
        css: '.tb-tags-menu { left: 2400px !important; }',
        expect: /^ *FAIL tasks: the Tags menu leaves the screen/m,
        appliesTo: (v) => v.name === 'Tasks, Tags menu open, a long tag list that scrolls, in the rightmost (narrow) lane',
      },
      'tasktab-tags-menu-small': {
        css: '.tb-tags-menu .tb-mi { font-size: 12px !important; height: 30px !important; }',
        expect: /^ *FAIL tasks: a Tags item is/m,
        appliesTo: (v) => v.name === 'Tasks, Tags menu open, a row in Urgent + Important',
      },
      'tasktab-tags-menu-wraps': {
        css: '.tb-tags-menu .tb-mi, .tb-tags-menu .tb-mi-name { white-space: normal !important; } .tb-tags-menu { width: 150px !important; min-width: 0 !important; max-width: 150px !important; }',
        expect: /^ *FAIL tasks: the Tags item .* wraps or is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Tags menu open, a row with five tags in Urgent',
      },
      'tasktab-tags-menu-too-tall': {
        css: '.tb-tags-menu { max-height: none !important; overflow: visible !important; }',
        expect: /^ *FAIL tasks: the Tags menu (is .* px tall, over seven rows|leaves the screen)/m,
        appliesTo: (v) => v.name === 'Tasks, Tags menu open, the last row of a full lane (the lane foot)',
      },
      'tasktab-tags-no-setting': {
        css: '.tb-tags-btn { display: none !important; }',
        expect: /^ *FAIL tasks: a row mid-write does not say Setting on its Tags button/m,
        appliesTo: (v) => v.name === 'Tasks, Tags, a row mid-write',
      },
      'tasktab-action-line-misaligned': {
        css: '.tb-acts .tb-tags-btn { margin-top: 8px !important; }',
        expect: /^ *FAIL tasks: the buttons on one action line differ in top/m,
        appliesTo: (v) => v.name === 'Tasks, Tags menu open, a row in Urgent + Important',
      },
      'tasktab-subs-text-small': {
        css: '.tb-subtitle { font-size: 12px !important; line-height: 16px !important; }',
        expect: /^ *FAIL tasks: \d+ subtask titles are under 16 px/m,
        appliesTo: (v) => v.name === 'Tasks, Subtasks, six long subtasks in the narrow lane',
      },
      'tasktab-subs-tick-overlaps': {
        css: '.tb-subrow { gap: 0 !important; } .tb-subrow .ck { margin-right: -30px !important; }',
        expect: /^ *FAIL tasks: \d+ subtask ticks overlap their text/m,
        appliesTo: (v) => v.name === 'Tasks, Subtasks, six long subtasks in the narrow lane',
      },
      'tasktab-subs-list-leaves-lane': {
        css: '.tb-subs { width: 900px !important; max-width: none !important; }',
        expect: /^ *FAIL tasks: the subtask list leaves the lane/m,
        appliesTo: (v) => v.name === 'Tasks, Subtasks, twelve long subtasks in the narrow lane',
      },
      'tasktab-subs-rows-short': {
        css: '.tb-subrow { height: 30px !important; min-height: 0 !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: \d+ subtask rows are under 40 px tall/m,
        appliesTo: (v) => v.name === 'Tasks, Subtasks, one subtask on the last row of a full lane',
      },
      'tasktab-subs-reason-cut': {
        css: '.tb-suberr { max-width: 60px !important; max-height: 16px !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: the failed subtask reason is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Subtasks, a failed tick',
      },
      'tasktab-tags-reason-cut': {
        css: '.tb-tagerr { max-width: 60px !important; max-height: 16px !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: the failed tag reason is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Tags, a failed change',
      },
      'tasktab-move-no-moving': {
        css: '.tb-move-btn { display: none !important; }',
        expect: /^ *FAIL tasks: a row mid-move does not say Moving/m,
        appliesTo: (v) => v.name === 'Tasks, Move, a row mid-move',
      },
      'tasktab-moving-faded': {
        css: ".tb-move-btn[aria-disabled='true'] { color: var(--dim) !important; }",
        expect: /^ *FAIL tasks: the Moving label is faded/m,
        appliesTo: (v) => v.name === 'Tasks, Move, a row mid-move',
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
      'tasktab-sweep-reason-cut': {
        css: '.sw-err span { max-width: 60px !important; max-height: 16px !important; overflow: hidden !important; flex: none !important; }',
        expect: /^ *FAIL tasks: the failed sweep reason is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Sweep, a failed write',
      },
      'tasktab-move-reason-cut': {
        css: '.tb-moveerr { max-width: 60px !important; max-height: 16px !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: the failed move reason is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Move, a failed move',
      },
    },
  },
};
