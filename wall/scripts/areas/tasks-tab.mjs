// The Tasks place (screens/TasksPlace.tsx, tasks/board/): four quadrant lanes beside the clock wing. The lanes must sit inside the top band
// (above the ribbon), be one height, 16 px apart and fill the width; every text 16 px or larger; labels whole (never wrapped, never an ellipsis);
// rows at least 40 px tall with the whole title shown (it wraps, never fades, clips or takes an ellipsis) at one size; a lane holding more rows than fit shows "plus N more" with N true; only one row open, and an open row shows every
// tag, "Open in AE Tasks" and the Now button. The Now lane (three slots in the clock wing) holds at most three slots, each title whole, inside the wing, clear of the timeline.
const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const fitQuery = (knobs) => `?hz=work&at=${at}&clock=review&weather=ok&screen=tasks${knobs ? '&' + knobs : ''}`;
const ALL = '.tb-chips .tb-chip:nth-child(3)';
const Q2_FIRST = '.tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main';
const checks = ['.tb', '.tb-lane'];
const ADD = '.tb-add';
const MOVE = '.tb-row.open .tb-move-btn';
const PICK = (lane) => '.tb-menu .tb-mi[data-lane=' + lane + ']';
const DUE = '.tb-row.open .tb-due-btn';
const EST = '.tb-row.open .tb-est-btn';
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
  // Every title shows whole: nothing clipped, no mask or fade, and every closed-row title at one size.
  const sizes = new Set();
  for (const el of root.querySelectorAll('.tb-title')) {
    if (el.getBoundingClientRect().width === 0) continue;
    const cs = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) { fails.push('tasks: the row title "' + el.textContent.trim().slice(0, 30) + '" is cut off'); break; }
    if ((cs.maskImage && cs.maskImage !== 'none') || (cs.webkitMaskImage && cs.webkitMaskImage !== 'none') || el.hasAttribute('data-cut')) { fails.push('tasks: the row title "' + el.textContent.trim().slice(0, 30) + '" fades at its edge'); break; }
    if (!el.closest('.tb-row.open')) sizes.add(cs.fontSize);
  }
  if (sizes.size > 1) fails.push('tasks: closed-row titles use ' + sizes.size + ' sizes (' + [...sizes].join(', ') + '), expected one');
  const qs = new URLSearchParams(location.search);
  const qs0 = qs;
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
    // Whole rows only: each row is wholly inside the list's box or wholly outside it, never cut by an edge. The one allowed
    // cut is a row taller than the lane's window: it shows from its top and the list scrolls inside it.
    if (list) {
      const sb = list.getBoundingClientRect();
      for (const li of list.children) {
        const b = li.getBoundingClientRect();
        const inside = b.top >= sb.top - 0.5 && b.bottom <= sb.bottom + 0.5;
        const outside = b.bottom <= sb.top + 0.5 || b.top >= sb.bottom - 0.5;
        const tall = b.height > sb.height + 0.5 && /auto|scroll/.test(getComputedStyle(list).overflowY);
        const fromTop = Math.abs(b.top - sb.top) <= 0.5 || (list.scrollTop > 0 && b.top < sb.top && b.bottom > sb.top);
        if (!inside && !outside && !(tall && fromTop && list.scrollHeight > list.clientHeight + 1)) { fails.push('tasks: a row in lane ' + (i + 1) + ' is cut by the lane edge ("' + li.textContent.trim().slice(0, 24) + '")'); break; }
      }
      // A row taller than the window is not counted in "plus N more" while it is the first in view, and "plus N more" moves on from it.
      const rows = [...list.children];
      const topRow = rows.find((li) => li.getBoundingClientRect().bottom > sb.top + 1);
      const moreBtn = lane.querySelector('.tb-more-row');
      if (topRow && moreBtn && moreBtn.getBoundingClientRect().height > 0 && topRow.getBoundingClientRect().height > sb.height + 0.5) {
        const n = Number((/plus (\d+) more/.exec(moreBtn.textContent) || [])[1]);
        const after = rows.length - rows.indexOf(topRow) - 1;
        if (n !== after) fails.push('tasks: lane ' + (i + 1) + ' says ' + n + ' more but ' + after + ' rows follow the tall row');
      }
    }
    // Overflow: "plus N more" exactly when rows do not fit, and N is the count of rows not wholly in view.
    const moreEl = lane.querySelector('.tb-more-row');
    const more = moreEl && moreEl.getBoundingClientRect().height > 0 ? moreEl : null;
    if (list) {
      const sb = list.getBoundingClientRect();
      const out = [...list.children].filter((li) => { const b = li.getBoundingClientRect(); return b.bottom > sb.bottom + 1 || b.top < sb.top - 1; }).length;
      // (A row taller than the window that starts at the top is shown from its top and scrolls; it is not below the view.)
      const below = [...list.children].filter((li) => { const b = li.getBoundingClientRect(); return b.bottom > sb.bottom + 1 && b.top > sb.top + 0.5; }).length;
      const overflows = below > 0;
      // An open row that fills the lane's window (an error line grew it past the room the "more" row leaves) takes the whole window; "plus N more" waits.
      const op = list.querySelector(':scope > .open');
      const openFills = !!op && Math.abs(op.getBoundingClientRect().height - sb.height) <= 1;
      if (overflows && !more && !openFills) fails.push('tasks: lane ' + (i + 1) + ' has rows that do not fit and no "plus N more" row');
      if (!overflows && more) fails.push('tasks: lane ' + (i + 1) + ' shows "plus N more" with every row in view');
      if (more && overflows) {
        const n = Number((/plus (\d+) more/.exec(more.textContent) || [])[1]);
        if (n !== below) fails.push('tasks: lane ' + (i + 1) + ' says "' + more.textContent.trim() + '" but ' + below + ' rows are below the view' + (out !== below ? ' (' + out + ' out of view)' : ''));
        if (more.getBoundingClientRect().bottom > lb.bottom + 0.5) fails.push('tasks: the "plus N more" row of lane ' + (i + 1) + ' is outside its lane');
      }
    } else if (more) fails.push('tasks: lane ' + (i + 1) + ' is empty but shows "plus N more"');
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
      if ((!tall && b.top < lw.top - 0.5) || b.bottom > lw.bottom + 0.5 || b.top > lw.bottom) { fails.push('tasks: after ' + what + ' the open row is cut by the lane window (' + (el === li ? 'row' : el.className || el.tagName) + ' y ' + r1(b.top) + ' to ' + r1(b.bottom) + ', window y ' + r1(lw.top) + ' to ' + r1(lw.bottom) + ')'); return; }
    }
  };
  // After "plus N more" on a lane with a row taller than its window, the list has moved on from that row.
  const clicks = qs0.get('click') || '';
  if (qs0.get('board') === 'tall' && /data-lane=q3\] \.tb-more-row/.test(clicks)) {
    const l3 = root.querySelector('.tb-lane[data-lane=q3] .tb-list');
    if (l3 && l3.scrollTop <= 0) fails.push('tasks: "plus N more" did not move the lane past its tall row');
  }
  // The Move menu (drawn on the stage, outside the lanes): four radio items, one checked and not selectable (none for an unrated row), on the screen,
  // clear of the timeline, whole labels 16 px or larger, items at least 40 px tall. A row mid-move says Moving; a failed move says why, whole.
  const clickQ = new URLSearchParams(location.search).get('click') || '';
  // The Due menu has its own checks below; the Move checks look only at the Move menu.
  const dueRun = clickQ.includes('tb-due-btn');
  const estRun = clickQ.includes('tb-est-btn');
  const menu = dueRun || estRun ? null : document.querySelector('.tb-menu');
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
  // A moved row is open in its new lane and shown whole: no part of it below or above the lane's visible box.
  if (picked && qs0.get('board') === 'many' && /data-lane=q4\]\s*$/.test(clickQ) && !/movefail=/.test(location.search)) {
    const li = root.querySelector('.tb-row.open');
    const lst = li && li.closest('.tb-list');
    if (!li || !lst || li.closest('.tb-lane').getAttribute('data-lane') !== 'q4') fails.push('tasks: the moved row is not open in Neither');
    else {
      const rb = li.getBoundingClientRect();
      const lb = lst.getBoundingClientRect();
      if (rb.top < lb.top - 1 || rb.bottom > lb.bottom + 1) fails.push('tasks: the moved open row is not whole in its lane (row y ' + r1(rb.top) + ' to ' + r1(rb.bottom) + ', lane list y ' + r1(lb.top) + ' to ' + r1(lb.bottom) + ')');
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
  // Marks (subtask progress, notes, links, files): one line, inside the row, beside the title and never over it or the chips.
  for (const marks of root.querySelectorAll('.tb-row:not(.open) .tb-marks')) {
    const mb = marks.getBoundingClientRect();
    if (mb.width === 0) continue;
    const row = marks.closest('.tb-row');
    const main = marks.closest('.tb-main').getBoundingClientRect();
    const title = row.querySelector('.tb-title').getBoundingClientRect();
    const name = row.querySelector('.tb-title').textContent.trim().slice(0, 30);
    const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    if (hit(mb, title)) { fails.push('tasks: the marks overlap the title "' + name + '"'); break; }
    if (mb.right > main.right + 0.5 || mb.left < main.left - 0.5) { fails.push('tasks: the marks of "' + name + '" stick out of the row'); break; }
    if (mb.height > 32) { fails.push('tasks: the marks of "' + name + '" wrap onto ' + r1(mb.height) + ' px'); break; }
    let clash = false;
    for (const chip of row.querySelectorAll('.tb-main .tb-due, .tb-main .tb-est, .tb-main .t-tag')) {
      const cb = chip.getBoundingClientRect();
      if (cb.width > 0 && hit(mb, cb)) clash = true;
    }
    if (clash) { fails.push('tasks: the marks overlap a chip on "' + name + '"'); break; }
    if (title.width < 140) { fails.push('tasks: the marks leave the title "' + name + '" only ' + r1(title.width) + ' px'); break; }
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

  // The Now lane: exactly three slots in the clock wing, every filled title whole (it wraps), text 16 px or more, clear of the timeline.
  const now = root.querySelector('.tb-now');
  if (!now) fails.push('tasks: the Now lane is missing');
  else {
    const list = now.querySelector('.tb-slots');
    const wing = root.querySelector('.wing').getBoundingClientRect();
    const slotEls = [...list.children];
    const real = slotEls.filter((li) => li.classList.contains('tb-slot'));
    for (const pseudo of ['::before', '::after']) {
      const c = getComputedStyle(list, pseudo).content;
      if (c && c !== 'none' && c !== 'normal') fails.push('tasks: a fourth slot sits in the Now lane (' + pseudo + ')');
    }
    if (real.length !== 3 || slotEls.length !== 3) fails.push('tasks: the Now lane holds ' + slotEls.length + ' slots, expected 3');
    const shown = real.filter((li) => li.getBoundingClientRect().height > 0);
    if (shown.length !== real.length) fails.push('tasks: ' + (real.length - shown.length) + ' Now slots are hidden');
    const filled = real.filter((li) => !li.classList.contains('empty')).length;
    const label = list.getAttribute('aria-label');
    if (label !== 'Now, ' + filled + ' of 3') fails.push('tasks: the Now list is labelled "' + label + '", expected "Now, ' + filled + ' of 3"');
    const countTxt = (now.querySelector('.tb-now-count') || {}).textContent || '';
    if (countTxt.trim() !== filled + ' of 3 slots') fails.push('tasks: the Now count reads "' + countTxt.trim() + '", expected "' + filled + ' of 3 slots"');
    const lb = list.getBoundingClientRect();
    const nb = now.getBoundingClientRect();
    if (nb.left < wing.left - 0.5 || nb.right > wing.right + 0.5 || nb.bottom > floor + 0.5) fails.push('tasks: the Now lane sticks out of the clock wing (x ' + r1(nb.left) + ' to ' + r1(nb.right) + ', bottom ' + r1(nb.bottom) + ', floor ' + r1(floor) + ')');
    const dateEl = document.querySelector('.clk-date');
    if (dateEl && nb.top < dateEl.getBoundingClientRect().bottom + 4) fails.push('tasks: the Now lane starts at y ' + r1(nb.top) + ', over the date line');
    if (rib && nb.bottom > rib.getBoundingClientRect().top + 0.5) fails.push('tasks: the Now lane runs over the timeline');
    // Whole slots only: a slot is wholly in the window, or it is the first slot taller than the window (it shows from its top and scrolls inside),
    // or it is below the window and counted by a "plus N more" control. Never a half slot, never a slot gone with no control.
    const moreEl = now.querySelector('.tb-slots-more');
    const more = moreEl && moreEl.getBoundingClientRect().height > 0 ? moreEl : null;
    const below = shown.filter((li) => li.getBoundingClientRect().top >= lb.bottom - 0.5);
    for (const [i, li] of shown.entries()) {
      const b = li.getBoundingClientRect();
      if (b.top < lb.bottom - 0.5 && b.bottom > lb.bottom + 0.5 && !(i === 0 && b.top <= lb.top + 0.5)) fails.push('tasks: Now slot ' + (i + 1) + ' is half in view (it ends ' + r1(b.bottom - lb.bottom) + ' px below the slots window)');
    }
    if (below.length > 0) {
      if (!more) fails.push('tasks: ' + below.length + ' Now slot(s) are out of view and there is no "plus N more" control');
      else if (more.textContent.trim() !== 'plus ' + below.length + ' more') fails.push('tasks: the Now "' + more.textContent.trim() + '" does not match the ' + below.length + ' slot(s) out of view');
    }
    if (more) {
      const mb = more.getBoundingClientRect();
      if (below.length === 0 && !shown.some((li) => li.getBoundingClientRect().bottom > lb.bottom + 0.5)) fails.push('tasks: the Now lane shows "' + more.textContent.trim() + '" with every slot in view');
      if (mb.bottom > nb.bottom + 0.5 || mb.top < lb.bottom - 0.5) fails.push('tasks: the Now "plus N more" control is outside its lane or over the slots');
      if (mb.height < 39.5) fails.push('tasks: the Now "plus N more" control is ' + r1(mb.height) + ' px tall, under 40');
    }
    for (const [i, li] of shown.entries()) {
      const b = li.getBoundingClientRect();
      if (b.top < lb.top - 0.5) fails.push('tasks: Now slot ' + (i + 1) + ' starts above the slots window');
      if (i > 0 && b.top < shown[i - 1].getBoundingClientRect().bottom - 0.5) fails.push('tasks: Now slot ' + (i + 1) + ' overlaps slot ' + i);
      if (li.classList.contains('empty')) {
        if (!/Free slot/.test(li.textContent)) fails.push('tasks: an empty Now slot does not say how to fill it');
        continue;
      }
      const text = li.querySelector('.tb-slot-text');
      const title = li.querySelector('.tb-slot-title');
      if (text && title) {
        const cs = getComputedStyle(title);
        const tr = document.createRange();
        tr.selectNodeContents(text);
        const tb = tr.getBoundingClientRect();
        const xb = text.getBoundingClientRect();
        if (text.scrollHeight > text.clientHeight + 1 || text.scrollWidth > text.clientWidth + 1 || tb.bottom > xb.bottom + 1 || tb.right > xb.right + 1) fails.push('tasks: the Now slot title "' + title.textContent.trim().slice(0, 30) + '" is cut off');
        if (cs.textOverflow === 'ellipsis' || getComputedStyle(text).textOverflow === 'ellipsis') fails.push('tasks: a Now slot title takes an ellipsis');
        if ((cs.maskImage && cs.maskImage !== 'none') || (getComputedStyle(text).maskImage && getComputedStyle(text).maskImage !== 'none')) fails.push('tasks: a Now slot title fades at its edge');
        if (tb.height > 0 && b.height + 0.5 < tb.height) fails.push('tasks: Now slot ' + (i + 1) + ' is shorter than its title');
      }
      for (const btn of li.querySelectorAll('button')) {
        const bb = btn.getBoundingClientRect();
        if (bb.width > 0 && (bb.height < 39.5 || bb.width < 39.5)) fails.push('tasks: a button in Now slot ' + (i + 1) + ' is ' + r1(bb.width) + ' by ' + r1(bb.height) + ', under 40 px');
        if (bb.width > 0 && (bb.right > b.right + 0.5 || bb.left < b.left - 0.5)) fails.push('tasks: a button in Now slot ' + (i + 1) + ' sticks out of the slot');
      }
    }
    const tiny = [];
    for (const el of now.querySelectorAll('*')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
      if (own && parseFloat(getComputedStyle(el).fontSize) < 16 - 0.01) tiny.push(el.className || el.tagName);
    }
    if (tiny.length) fails.push('tasks: ' + tiny.length + ' Now texts under 16 px (' + tiny.slice(0, 3).join(', ') + ')');
    for (const el of now.querySelectorAll('.tb-now-name, .tb-now-count')) {
      const eb = el.getBoundingClientRect();
      if (el.scrollWidth > el.clientWidth + 1 || eb.height > 30) { fails.push('tasks: the Now heading "' + el.textContent.trim() + '" wraps or is cut off'); break; }
    }
    // A task in a slot carries a Now chip on its closed row in the lanes (when its lane is showing it; an open row shows the Out of Now button instead).
    for (const li of real) {
      const id = li.getAttribute('data-task');
      if (!id) continue;
      const laneRow = root.querySelector('.tb-lane .tb-row[data-task="' + id + '"]');
      if (laneRow && !laneRow.classList.contains('open') && !((laneRow.querySelector('.tb-nowchip') || { getBoundingClientRect: () => ({ height: 0 }) }).getBoundingClientRect().height > 0)) fails.push('tasks: the lane row of a task in Now has no Now chip');
    }
    for (const chip of root.querySelectorAll('.tb-lane .tb-nowchip')) {
      const id = chip.closest('.tb-row').getAttribute('data-task');
      if (!real.some((li) => li.getAttribute('data-task') === id)) fails.push('tasks: a lane row carries a Now chip but is not in a slot');
    }
    // The Now button of the open row: off, with its reason, only when all three slots are full and this task is not one of them.
    for (const m of open) {
      const li = m.closest('.tb-row');
      const id = li.getAttribute('data-task');
      const inNow = real.some((s) => s.getAttribute('data-task') === id);
      const btn = [...li.querySelectorAll('.tb-now-btn')][0];
      if (!btn) { fails.push('tasks: the open row has no Now button'); continue; }
      const bb = btn.getBoundingClientRect();
      if (bb.height < 39.5) fails.push('tasks: the Now button is ' + r1(bb.height) + ' px tall, under 40');
      const why = li.querySelector('.tb-now-why');
      const rb = li.getBoundingClientRect();
      if (bb.right > rb.right + 0.5) fails.push('tasks: the Now button sticks out of the open row');
      if (inNow) {
        if (!/Out of Now/.test(btn.textContent)) fails.push('tasks: a task in Now offers "' + btn.textContent.trim() + '" instead of Out of Now');
      } else if (filled >= 3) {
        if (btn.getAttribute('aria-disabled') !== 'true') fails.push('tasks: all three slots are full but the Now button is still on');
        if (parseFloat(getComputedStyle(btn).opacity) < 0.999) fails.push('tasks: the full Now button is faded (opacity ' + getComputedStyle(btn).opacity + ')');
        // The button itself says "Now is full" (its reason is its description and tooltip), so the open row is as tall with Now full as with a slot free (Open and Move on one line, Now on the second, two lines at most).
        if (!why || !/Now is full: finish or take one out/.test(why.textContent) || btn.getAttribute('aria-describedby') !== why.id) fails.push('tasks: the full Now button gives no reason');
        if (btn.textContent.trim() !== 'Now is full') fails.push('tasks: the full Now button reads "' + btn.textContent.trim() + '", expected "Now is full"');
        const actsEl = btn.parentElement;
        if (actsEl.getBoundingClientRect().height > 2 * 40 + 8 + 1) fails.push('tasks: the open row grows when Now is full (the action row is ' + r1(actsEl.getBoundingClientRect().height) + ' px tall)');
        if (btn.scrollWidth > btn.clientWidth + 1) fails.push('tasks: the full Now button label is cut off');
      } else {
        if (btn.getAttribute('aria-disabled') === 'true' || btn.disabled) fails.push('tasks: a slot is free but the Now button is off');
        if (why) fails.push('tasks: the Now is full reason shows with a slot free');
      }
    }
  }
  // The control row: Today, Week, All chips and Find, the summary at the right.
  const chips = [...root.querySelectorAll('.tb-chips .tb-chip')].map((c) => c.textContent.trim());
  // With the add bar open the bar stands where the chips are.
  if (!root.querySelector('.tb-addbar') && chips.join(',') !== 'Today,Week,All') fails.push('tasks: the view chips read "' + chips.join(',') + '", expected Today,Week,All');
  if (!root.querySelector('.tb-find')) fails.push('tasks: Find is missing');
  // A closed row keeps its title column at about 55% of the row or more; chips that do not fit beside it wrap under it.
  for (const m of root.querySelectorAll('.tb-row:not(.open) .tb-main')) {
    const t = m.querySelector('.tb-title');
    const mw = m.getBoundingClientRect().width;
    if (!t || mw === 0) continue;
    const tw = t.getBoundingClientRect().width;
    if (tw < mw * 0.55 - 1) { fails.push('tasks: a row title column is ' + r1(tw) + ' px of ' + r1(mw) + ' px (under 55%), squeezed by the chips beside it'); break; }
  }
  // Quick add: with the bar open, every control of the row is whole and inside the board, none over another, the field is 16 px or more
  // and wide enough to type in, and a reason (if any) is not cut.
  const bar = root.querySelector('.tb-addbar');
  if (bar) {
    const field = bar.querySelector('.tb-addtext');
    if (!field) fails.push('tasks: the add bar has no text field');
    else {
      if (parseFloat(getComputedStyle(field).fontSize) < 16 - 0.01) fails.push('tasks: the add field text is under 16 px');
      if (field.getBoundingClientRect().width < 160 - 0.5) fails.push('tasks: the add field is ' + r1(field.getBoundingClientRect().width) + ' px wide, under 160');
    }
    const parts = [...root.querySelectorAll('.tb-ctl > *')].filter((e) => e.getBoundingClientRect().width > 0 && !e.classList.contains('u-sr-only'));
    parts.forEach((e, i) => {
      const b = e.getBoundingClientRect();
      if (b.right > bb.right + 0.5 || b.left < bb.left - 0.5) fails.push('tasks: a control of the add row sits outside the board (x ' + r1(b.left) + ' to ' + r1(b.right) + ')');
      if (i > 0) {
        const prev = parts[i - 1].getBoundingClientRect();
        if (b.left < prev.right - 0.5) fails.push('tasks: a control of the add row overlaps the one before it (' + r1(prev.right - b.left) + ' px)');
      }
    });
    for (const el of bar.querySelectorAll('button, input')) {
      const b = el.getBoundingClientRect();
      if (b.right > bar.getBoundingClientRect().right + 0.5 || el.scrollWidth > el.clientWidth + 1 && el.tagName === 'BUTTON') { fails.push('tasks: an add bar control runs past the bar or is cut off'); break; }
    }
    const ctlBox = root.querySelector('.tb-ctl').getBoundingClientRect();
    if (ctlBox.height > 44.5 || bar.getBoundingClientRect().height > 44.5) fails.push('tasks: the add row grew to ' + r1(Math.max(ctlBox.height, bar.getBoundingClientRect().height)) + ' px, expected 44');
    const err = root.querySelector('.tb-adderr');
    if (err) {
      const eb = err.getBoundingClientRect();
      if (eb.height > 44.5 || err.scrollHeight > err.clientHeight + 1) fails.push('tasks: the add reason is cut off or taller than the row');
      // The reason ends inside the control row, with the 16 px gutter to the board edge kept.
      const edge = root.querySelector('.tb-ctl').getBoundingClientRect().right;
      if (eb.right > edge + 0.5) fails.push('tasks: the add reason runs past the control row');
      const near = [...bar.querySelectorAll('button, input')].map((el) => el.getBoundingClientRect()).filter((b) => b.width > 0).some((b) => b.right > eb.left + 0.5 && b.left < eb.right - 0.5 && b.top < eb.bottom && b.bottom > eb.top);
      if (near) fails.push('tasks: the add reason overlaps a control of the add bar');
    }
  }
  const sum = root.querySelector('.tb-sum');
  if (!root.querySelector('.tb-adderr') && (!sum || !/\d+ shown, /.test(sum.textContent))) fails.push('tasks: the summary line is missing');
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
      variant('All, a lane overflows', 'board=many', { click: ALL }),
      variant('All, every mark, long titles', 'board=long', { click: ALL }),
      variant('All, every mark', '', { click: ALL }),
      variant('All, the every-mark row open', '', { click: ALL + ' >> .tb-row[data-task=bx2] .tb-main' }),
      variant('All, the long every-mark row open', '', { click: ALL + ' >> .tb-row[data-task=bx1] .tb-main' }),
      variant('All, after plus N more', '', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-more-row >> .tb-lane[data-lane=q4] .tb-more-row' }),
      variant('All, after plus N more twice, lane overflows', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-more-row >> .tb-lane[data-lane=q3] .tb-more-row' }),
      variant('All, one huge row in a short lane', 'board=tall', { click: ALL }),
      variant('All, huge row, after plus N more', 'board=tall', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-more-row' }),
      variant('All, huge row, after plus N more twice', 'board=tall', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-more-row >> .tb-lane[data-lane=q3] .tb-more-row' }),
      variant('All, huge row open', 'board=tall', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(1) .tb-main' }),
      variant('All, a row open below the huge row', 'board=tall', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(2) .tb-main' }),
      variant('All, the 60 character list name row open', '', { click: ALL + ' >> .tb-row[data-task=b13] .tb-main' }),
      variant('All, a row open', '', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(2) .tb-main' }),
      variant('All, long titles, Now three four-line, after plus N more in the first lane', 'board=long&now=3&nowlen=four', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-more-row' }),
      variant('Add bar open', '', { click: ADD }),
      variant('Add bar open, All', '', { click: ALL + ' >> ' + ADD }),
      variant('Add bar open, a long typed title', '', { click: ADD + ' >> type:.tb-addtext=' + LONG_TEXT }),
      variant('Add bar open, a long typed title, Now three', 'now=3', { click: ADD + ' >> type:.tb-addtext=' + LONG_TEXT }),
      variant('Add bar open, a failed add shows its reason', 'addfail=1', { click: ADD + ' >> type:.tb-addtext=' + LONG_TEXT + ' >> .tb-addgo' }),
      variant('Add bar open, a timed out add shows its two line reason', 'addfail=2', { click: ADD + ' >> type:.tb-addtext=' + LONG_TEXT + ' >> .tb-addgo' }),
      variant('Add bar open, an empty add shows its reason', '', { click: ADD + ' >> .tb-addgo' }),
      variant('Now empty', 'now=0'),
      variant('Now one', 'now=1'),
      variant('Now three long titles', 'now=3'),
      variant('Now three long titles, All', 'now=3', { click: ALL }),
      variant('Now empty, a row open', 'now=0', { click: Q2_FIRST }),
      variant('Now one, a row open', 'now=1', { click: Q2_FIRST }),
      variant('Now full, an open row', 'now=3', { click: Q2_FIRST }),
      variant('Now three four-line titles', 'now=3&nowlen=four'),
      variant('Now one huge title, taller than the lane', 'now=3&nowlen=huge'),
      variant('Now full, a Now task open', 'now=3', { click: '.tb-row[data-task=nw1] .tb-main' }),
      variant('Move menu open, a row in Urgent + Important', '', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row[data-task=b1] .tb-main >> ' + MOVE }),
      variant('Move menu open, a row in Urgent', '', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + MOVE }),
      variant('Move menu open, a row in Important', '', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row[data-task=b10] .tb-main >> ' + MOVE }),
      variant('Move menu open, a row in Neither (the rightmost lane)', '', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main >> ' + MOVE }),
      variant('Move menu open, an unrated row', '', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b26] .tb-main >> ' + MOVE }),
      variant('Move menu open, a row low in a full lane, Now three', 'now=3&board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(3) .tb-main >> ' + MOVE }),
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
      variant('Due menu open, a row low in a full lane, Now three', 'now=3&board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(3) .tb-main >> ' + DUE }),
      variant('Due date grid open, a row in Urgent + Important', '', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row[data-task=b1] .tb-main >> ' + DUE + ' >> ' + DPICK('pick') }),
      variant('Due date grid open, a row in Important', '', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row[data-task=b10] .tb-main >> ' + DUE + ' >> ' + DPICK('pick') }),
      variant('Due date grid open, a row in Neither (the rightmost lane)', '', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main >> ' + DUE + ' >> ' + DPICK('pick') }),
      variant('Due date grid open, a row low in a full lane, Now three', 'now=3&board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(3) .tb-main >> ' + DUE + ' >> ' + DPICK('pick') }),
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
      variant('Estimate menu open, a row low in a full lane, Now three', 'now=3&board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(3) .tb-main >> ' + EST }),
      variant('Estimate menu open, the last row of a full lane', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row:last-child .tb-main >> ' + EST }),
      variant('Estimate, a row mid-write', 'estfail=wait', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + EST + ' >> ' + EPICK('45') }),
      variant('Estimate, a failed change', 'estfail=1', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + EST + ' >> ' + EPICK('45') }),
      variant('Estimate, a timed out change in the rightmost lane', 'estfail=2', { click: ALL + ' >> .tb-lane[data-lane=q4] .tb-row[data-task=b19] .tb-main >> ' + EST + ' >> ' + EPICK('45') }),
      variant('Estimate, a failed change on the last row of a full lane', 'board=many&estfail=1', { click: ALL + ' >> .tb-lane[data-lane=q1] .tb-row:last-child .tb-main >> ' + EST + ' >> ' + EPICK('45') }),
      variant('Estimate, a row after a good change', '', { click: ALL + ' >> .tb-lane[data-lane=q2] .tb-row[data-task=b5] .tb-main >> ' + EST + ' >> ' + EPICK('45') }),
      variant('All, a row open in the overflowing lane', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(3) .tb-main' }),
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
        css: '.tb-title { flex: 0 1 30% !important; min-width: 0 !important; } .tb-main { flex-wrap: nowrap !important; }',
        expect: /^ *FAIL tasks: a row title column is .* \(under 55%\)/m,
        appliesTo: (v) => v.name === 'Tasks, All, long titles, Now three four-line, after plus N more in the first lane',
      },
      'tasktab-add-small-field': {
        css: '.tb-addtext { font-size: 13px !important; }',
        expect: /^ *FAIL tasks: the add field text is under 16 px/m,
        appliesTo: (v) => v.name === 'Tasks, Add bar open, a long typed title',
      },
      'tasktab-add-overflow': {
        css: '.tb-addgroup { gap: 90px !important; }',
        expect: /^ *FAIL tasks: (a control of the add row sits outside the board|an add bar control runs past the bar|a control of the add row overlaps)/m,
        appliesTo: (v) => v.name === 'Tasks, Add bar open, All',
      },
      'tasktab-add-chip-wraps': {
        css: '.tb-addchip { white-space: normal !important; width: 54px !important; }',
        expect: /^ *FAIL tasks: the label ".*" wraps or is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Add bar open',
      },
      'tasktab-add-row-grows': {
        css: '.tb-addbar { flex-wrap: wrap !important; height: auto !important; } .tb-addtext { flex: 1 1 100% !important; }',
        expect: /^ *FAIL tasks: the add row grew to .* px, expected 44/m,
        appliesTo: (v) => v.name === 'Tasks, Add bar open, a long typed title',
      },
      'tasktab-add-reason-cut': {
        css: '.tb-adderr { max-width: 60px !important; max-height: 20px !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: the add reason is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Add bar open, a failed add shows its reason',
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
      'tasktab-title-fade': {
        css: '.tb-title { -webkit-mask-image: linear-gradient(to right, #000 80%, transparent) !important; mask-image: linear-gradient(to right, #000 80%, transparent) !important; }',
        expect: /^ *FAIL tasks: the row title .* fades at its edge/m,
        appliesTo: (v) => v.name === 'Tasks, All, long titles',
      },
      'tasktab-title-clipped': {
        css: '.tb-title { max-height: 26px !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: the row title .* is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, All, long titles',
      },
      'tasktab-title-sizes': {
        css: '.tb-row:nth-child(odd) .tb-title { font-size: 22px !important; }',
        expect: /^ *FAIL tasks: closed-row titles use \d+ sizes/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-no-more-row': {
        css: '.tb-more-row { display: none !important; }',
        expect: /^ *FAIL tasks: lane .* no "plus N more" row/m,
        appliesTo: (v) => v.name === 'Tasks, All, a lane overflows',
      },
      'tasktab-marks-over-title': {
        css: '.tb-main { position: relative; } .tb-marks { position: absolute !important; left: 60px !important; top: 6px !important; }',
        expect: /^ *FAIL tasks: the marks (overlap|of)/m,
        appliesTo: (v) => v.name === 'Tasks, All, every mark',
      },
      'tasktab-marks-wrap': {
        css: '.tb-marks { flex-wrap: wrap !important; width: 40px !important; white-space: normal !important; } .tb-sub { flex-wrap: wrap; }',
        expect: /^ *FAIL tasks: the marks .*(wrap|stick out|overlap)/m,
        appliesTo: (v) => v.name === 'Tasks, All, every mark, long titles',
      },
      'tasktab-marks-squeeze-title': {
        css: '.tb-main.has-marks { flex-wrap: nowrap !important; } .tb-main.has-marks .tb-title { flex: 1 1 0 !important; } .tb-marks { gap: 120px !important; }',
        expect: /^ *FAIL tasks: the marks (leave the title|of ".*" stick out)/m,
        appliesTo: (v) => v.name === 'Tasks, All, every mark',
      },
      'tasktab-detail-gone': {
        css: '.tb-detail { display: none !important; }',
        expect: /^ *FAIL tasks: the open row detail is missing/m,
        appliesTo: (v) => v.name === 'Tasks, All, the every-mark row open',
      },
      'tasktab-half-row': {
        css: '.tb-list { height: auto !important; flex: 1 !important; max-height: 390px !important; }',
        expect: /^ *FAIL tasks: a row in lane .* is cut by the lane edge/m,
        appliesTo: (v) => v.name === 'Tasks, All, typical',
      },
      'tasktab-tall-row-clipped': {
        css: '.tb-list { overflow: hidden !important; }',
        expect: /^ *FAIL tasks: a row in lane .* is cut by the lane edge/m,
        appliesTo: (v) => v.name === 'Tasks, All, one huge row in a short lane',
      },
      'tasktab-more-stalls': {
        css: '.tb-list { overflow: visible !important; }',
        expect: /^ *FAIL tasks: "plus N more" did not move the lane past its tall row/m,
        appliesTo: (v) => v.name === 'Tasks, All, huge row, after plus N more',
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
      'tasktab-now-clipped': {
        css: '.tb-slot-text { max-height: 26px !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: the Now slot title .* is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Now three long titles',
      },
      'tasktab-now-fourth': {
        css: '.tb-slots::after { content: "4"; display: block; flex: none; height: 40px; }',
        expect: /^ *FAIL tasks: a fourth slot sits in the Now lane/m,
        appliesTo: (v) => v.name === 'Tasks, Now three long titles',
      },
      'tasktab-now-ellipsis': {
        css: '.tb-slot-text { text-overflow: ellipsis !important; }',
        expect: /^ *FAIL tasks: a Now slot title takes an ellipsis/m,
        appliesTo: (v) => v.name === 'Tasks, Now three long titles',
      },
      'tasktab-now-small': {
        css: '.tb-slot-text { font-size: 13px !important; }',
        expect: /^ *FAIL tasks: .* Now texts under 16 px/m,
        appliesTo: (v) => v.name === 'Tasks, Now one',
      },
      'tasktab-now-overrun': {
        css: '.tb-now { min-height: 1000px !important; }',
        expect: /^ *FAIL tasks: the Now lane (sticks out|runs over)/m,
        appliesTo: (v) => v.name === 'Tasks, Now empty',
      },
      'tasktab-now-half-slot': {
        css: '.tb-slots { height: 300px !important; flex: none !important; }',
        expect: /^ *FAIL tasks: Now slot .* is half in view/m,
        appliesTo: (v) => v.name === 'Tasks, Now three four-line titles',
      },
      'tasktab-now-no-more': {
        css: '.tb-slots-more { display: none !important; }',
        expect: /^ *FAIL tasks: .* Now slot\(s\) are out of view and there is no "plus N more" control/m,
        appliesTo: (v) => v.name === 'Tasks, Now three four-line titles',
      },
      'tasktab-now-full-faded': {
        css: ".tb-now-btn[aria-disabled='true'] { opacity: 0.5 !important; }",
        expect: /^ *FAIL tasks: the full Now button is faded/m,
        appliesTo: (v) => v.name === 'Tasks, Now full, an open row',
      },
      'tasktab-now-full-grows': {
        css: '.tb-acts > * { flex: 1 1 100% !important; }',
        expect: /^ *FAIL tasks: the open row grows when Now is full/m,
        appliesTo: (v) => v.name === 'Tasks, Now full, an open row',
      },
      'tasktab-now-no-chip': {
        css: '.tb-nowchip { display: none !important; }',
        expect: /^ *FAIL tasks: the lane row of a task in Now has no Now chip/m,
        appliesTo: (v) => v.name === 'Tasks, Now three long titles',
      },
      'tasktab-now-full-silent': {
        css: '.tb-now-btn { display: none !important; } .tb-now-why { display: none !important; }',
        expect: /^ *FAIL tasks: (the open row has no Now button|the Now button is 0 px tall|the full Now button gives no reason)/m,
        appliesTo: (v) => v.name === 'Tasks, Now full, an open row',
      },
      'tasktab-menu-off-screen': {
        css: '.tb-menu { left: 2400px !important; width: 300px !important; }',
        expect: /^ *FAIL tasks: the Move menu leaves the screen/m,
        appliesTo: (v) => v.name === 'Tasks, Move menu open, a row in Neither (the rightmost lane)',
      },
      'tasktab-menu-over-timeline': {
        css: '.tb-menu { top: 560px !important; height: 100px !important; }',
        expect: /^ *FAIL tasks: the Move menu (covers the timeline|leaves the screen)/m,
        appliesTo: (v) => v.name === 'Tasks, Move menu open, a row in Urgent',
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
        css: '.tb-lane[data-lane=q4] .tb-list { height: 100px !important; }',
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
      'tasktab-due-menu-over-timeline': {
        css: '.tb-due-menu { top: 650px !important; }',
        expect: /^ *FAIL tasks: the Due menu (covers the timeline|leaves the screen)/m,
        appliesTo: (v) => v.name === 'Tasks, Due menu open, a row in Urgent',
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
      'tasktab-move-reason-cut': {
        css: '.tb-moveerr { max-width: 60px !important; max-height: 16px !important; overflow: hidden !important; }',
        expect: /^ *FAIL tasks: the failed move reason is cut off/m,
        appliesTo: (v) => v.name === 'Tasks, Move, a failed move',
      },
      'tasktab-now-covers-date': {
        css: '.tb-now { margin-top: -90px !important; }',
        expect: /^ *FAIL tasks: the Now lane starts at y .*over the date line/m,
        appliesTo: (v) => v.name === 'Tasks, Now one',
      },
    },
  },
};
