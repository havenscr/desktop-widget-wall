// The Tasks place (screens/TasksPlace.tsx, tasks/board/): four quadrant lanes beside the clock wing. The lanes must sit inside the top band
// (above the ribbon), be one height, 16 px apart and fill the width; every text 16 px or larger; labels whole (never wrapped, never an ellipsis);
// rows at least 40 px tall with the whole title shown (it wraps, never fades, clips or takes an ellipsis) at one size; a lane holding more rows than fit shows "plus N more" with N true; only one row open, and an open row shows every
// tag and "Open in AE Tasks".
const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const fitQuery = (knobs) => `?hz=work&at=${at}&clock=review&weather=ok&screen=tasks${knobs ? '&' + knobs : ''}`;
const ALL = '.tb-chips .tb-chip:nth-child(3)';
const checks = ['.tb', '.tb-lane'];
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
  // Labels whole: one line, nothing cut. (A row title may fade at the edge; it never takes an ellipsis.)
  const labels = root.querySelectorAll('.tb-name, .tb-tot, .tb-due, .tb-est, .tb-chip, .tb-sum, .tb-more-row, .tb-open, .tb-fact, .tb-tag');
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
    // Whole rows only: each row is wholly inside the list's box or wholly outside it, never cut by an edge.
    if (list) {
      const sb = list.getBoundingClientRect();
      for (const li of list.children) {
        const b = li.getBoundingClientRect();
        const inside = b.top >= sb.top - 0.5 && b.bottom <= sb.bottom + 0.5;
        const outside = b.bottom <= sb.top + 0.5 || b.top >= sb.bottom - 0.5;
        if (!inside && !outside) { fails.push('tasks: a row in lane ' + (i + 1) + ' is cut by the lane edge ("' + li.textContent.trim().slice(0, 24) + '")'); break; }
      }
    }
    // Overflow: "plus N more" exactly when rows do not fit, and N is the count of rows not wholly in view.
    const moreEl = lane.querySelector('.tb-more-row');
    const more = moreEl && moreEl.getBoundingClientRect().height > 0 ? moreEl : null;
    if (list) {
      const sb = list.getBoundingClientRect();
      const out = [...list.children].filter((li) => { const b = li.getBoundingClientRect(); return b.bottom > sb.bottom + 1 || b.top < sb.top - 1; }).length;
      const below = [...list.children].filter((li) => li.getBoundingClientRect().bottom > sb.bottom + 1).length;
      const overflows = below > 0;
      if (overflows && !more) fails.push('tasks: lane ' + (i + 1) + ' has rows that do not fit and no "plus N more" row');
      if (!overflows && more) fails.push('tasks: lane ' + (i + 1) + ' shows "plus N more" with every row in view');
      if (more && overflows) {
        const n = Number((/plus (\d+) more/.exec(more.textContent) || [])[1]);
        if (n !== below) fails.push('tasks: lane ' + (i + 1) + ' says "' + more.textContent.trim() + '" but ' + below + ' rows are below the view' + (out !== below ? ' (' + out + ' out of view)' : ''));
        if (more.getBoundingClientRect().bottom > lb.bottom + 0.5) fails.push('tasks: the "plus N more" row of lane ' + (i + 1) + ' is outside its lane');
      }
    } else if (more) fails.push('tasks: lane ' + (i + 1) + ' is empty but shows "plus N more"');
  }
  // Rows that open: at most one, showing every tag by name and the Open in AE Tasks button.
  const open = [...root.querySelectorAll('.tb-main[aria-expanded="true"]')];
  if (open.length > 1) fails.push('tasks: ' + open.length + ' rows are open at once');
  const qs = new URLSearchParams(location.search);
  if ((qs.get('click') || '').includes('.tb-main') && open.length !== 1) fails.push('tasks: the tapped row did not open');
  for (const m of open) {
    const li = m.closest('.tb-row');
    const btn = li.querySelector('.tb-open');
    if (!btn || btn.getBoundingClientRect().height === 0 || !/Open in AE Tasks/.test(btn.textContent)) fails.push('tasks: the open row has no "Open in AE Tasks" action');
    else if (btn.getBoundingClientRect().height < 39.5) fails.push('tasks: "Open in AE Tasks" is under 40 px tall');
    const lb = li.closest('.tb-lane').getBoundingClientRect();
    const b = li.getBoundingClientRect();
    const list = li.parentElement.getBoundingClientRect();
    if (b.bottom > Math.max(list.bottom, lb.bottom) + 0.5) fails.push('tasks: the open row runs past its lane');
    if (b.height > 0 && li.querySelector('.tb-title-open') && li.querySelector('.tb-title-open').getBoundingClientRect().height > 2 * 26 + 12) fails.push('tasks: the open title takes more than two lines');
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
  // The control row: Today, Week, All chips and Find, the summary at the right.
  const chips = [...root.querySelectorAll('.tb-chips .tb-chip')].map((c) => c.textContent.trim());
  if (chips.join(',') !== 'Today,Week,All') fails.push('tasks: the view chips read "' + chips.join(',') + '", expected Today,Week,All');
  if (!root.querySelector('.tb-find')) fails.push('tasks: Find is missing');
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
      variant('All, a lane overflows', 'board=many', { click: ALL }),
      variant('All, every mark, long titles', 'board=long', { click: ALL }),
      variant('All, every mark', '', { click: ALL }),
      variant('All, the every-mark row open', '', { click: ALL + ' >> .tb-row[data-task=bx2] .tb-main' }),
      variant('All, the long every-mark row open', '', { click: ALL + ' >> .tb-row[data-task=bx1] .tb-main' }),
      variant('All, after plus N more', '', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-more-row >> .tb-lane[data-lane=q4] .tb-more-row' }),
      variant('All, after plus N more twice, lane overflows', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-more-row >> .tb-lane[data-lane=q3] .tb-more-row' }),
      variant('All, a row open', '', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(2) .tb-main' }),
      variant('All, a row open in the overflowing lane', 'board=many', { click: ALL + ' >> .tb-lane[data-lane=q3] .tb-row:nth-child(3) .tb-main' }),
    ],
    measurements: { tasksTab: measureTasks },
    rules: {
      tasksTab: (v, results, emit) => {
        if (!v.name.startsWith('Tasks, ')) return false;
        for (const f of results.tasksTab) emit('  FAIL ' + f);
        if (!results.tasksTab.length) emit('  ok   tasks: four equal lanes inside the band, 16 px apart, filling the width; texts 16 px or more; labels whole; "plus N more" true; one row open at most');
        return results.tasksTab.length > 0;
      },
    },
    breaks: {
      'tasktab-lane-height': {
        css: '.tb-lane[data-lane="q2"] { align-self: start !important; height: 300px !important; }',
        expect: /^ *FAIL tasks: the lanes are .* px tall, not one height/m,
        appliesTo: (v) => v.name === 'Tasks, Today, typical',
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
      'tasktab-open-action': {
        css: '.tb-open { display: none !important; }',
        expect: /^ *FAIL tasks: the open row has no "Open in AE Tasks"/m,
        appliesTo: (v) => v.name === 'Tasks, All, a row open',
      },
    },
  },
};
