// The Tasks board's row menu (tasks/board/TaskMenu.tsx): a right-click, the menu key or a 500 ms press on a card opens it. It must stay on the 2560 by 720
// stage and above the menu floor, flipping or shifting near the edges; its flyouts sit beside it and flip to its left near the right edge. Every item is
// 44 px tall, every text 16 px or larger, no label cut off, and a hint never runs into its label. Snooze's flyout (nine rows at 10:24 on a
// Wednesday) fits above the floor from the last row of a full lane; its date panel and its repeat question keep 16 px text and 40 px controls.
// Turn into note's and Delete's step (the question, the item and Back in the root menu's place) keeps the same rules, low on the board too.
const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const fitQuery = (knobs) => `?hz=work&at=${at}&clock=review&weather=ok&screen=tasks${knobs ? '&' + knobs : ''}`;
const row = (lane, n) => `.tb-lane[data-lane=${lane}] .tb-row:nth-child(${n}) .tb-main`;
const checks = ['.tb'];
const variant = (name, click, knobs = '') => ({ name: 'Row menu, ' + name, q: fitQuery(knobs), checks, click });

// Runs in the page.
function measureTaskMenu() {
  if (!/(^|&)click=/.test(location.search.slice(1)) || new URLSearchParams(location.search).get('screen') !== 'tasks') return null;
  const stage = document.querySelector('.stage');
  const sb = stage ? stage.getBoundingClientRect() : { left: 0, top: 0, width: 2560 };
  const scale = sb.width / 2560;
  const rib = document.querySelector('.rib');
  const floor = rib ? Math.min(510, (rib.getBoundingClientRect().top - sb.top) / scale - 8) : 588;
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { left: (r.left - sb.left) / scale, top: (r.top - sb.top) / scale, right: (r.right - sb.left) / scale, bottom: (r.bottom - sb.top) / scale, height: r.height / scale };
  };
  const menus = [...document.querySelectorAll('.tm-menu')].map((m) => ({
    fly: m.classList.contains('tm-fly'),
    sub: [...m.classList].find((c) => c.startsWith('tm-fly-'))?.slice(7) ?? null,
    flipped: m.hasAttribute('data-flipped'),
    scrolls: m.scrollHeight > m.clientHeight + 1 && getComputedStyle(m).overflowY === 'auto',
    ...box(m),
    panel: [...m.querySelectorAll('.tm-date input, .tm-date button')].map((e) => ({ text: e.textContent.trim() || e.type, height: box(e).height })),
    panelTiny: [...m.querySelectorAll('.tm-date *, .tm-ask')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.textContent.trim()),
    ask: !!m.querySelector('.tm-ask'),
    items: [...m.querySelectorAll('.tm-mi')].map((b) => {
      const label = b.querySelector('.tm-label');
      const hint = b.querySelector('.tm-hint');
      const lines = label ? Math.round(label.getBoundingClientRect().height / scale / parseFloat(getComputedStyle(label).lineHeight || '20')) : 1;
      return {
        text: label ? label.textContent : b.textContent,
        height: box(b).height,
        // A one-line label is cut when it is wider than its box; a wrapping one (Move to list) also when its lines pass its height.
        cut: label ? label.scrollWidth > label.clientWidth + 1 || (getComputedStyle(label).whiteSpace !== 'nowrap' && label.scrollHeight > label.clientHeight + 1) : false,
        lines,
        hintRunsIn: label && hint ? box(label).right > box(hint).left + 0.5 : false,
        tiny: [...b.querySelectorAll('*')].concat(b).filter((e) => e.childNodes.length && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.textContent.trim()),
      };
    }),
  }));
  return { floor, menus };
}

export default {
  name: 'task-row-menu',
  fit: {
    variants: [
      variant('right-click on a left lane row', 'ctx:' + row('q1', 1)),
      variant('long press on a right lane row, Quadrant open', 'down:' + row('q4', 1) + ' >> settle:.stage >> rest:.tm-menu [data-item=quadrant]'),
      variant('long press low on the board', 'down:' + row('q3', 5)),
      variant('right-click on the last row of a full lane', '.tb-chips .tb-chip:nth-child(3) >> ctx:' + row('q4', 6), 'board=many'),
      variant('right-click, Move to list open', 'ctx:' + row('q2', 1) + ' >> rest:.tm-menu [data-item=list]'),
      // 24 lists (the most the read keeps): the flyout is capped above the floor and scrolls.
      variant('right-click with many lists, Move to list open', 'ctx:' + row('q2', 1) + ' >> rest:.tm-menu [data-item=list]', 'lists=many'),
      variant('right-click on the last row of a full lane, Snooze open', '.tb-chips .tb-chip:nth-child(3) >> ctx:' + row('q4', 6) + ' >> rest:.tm-menu [data-item=snooze]', 'board=many'),
      variant('right-click, Snooze date panel open', 'ctx:' + row('q1', 1) + ' >> rest:.tm-menu [data-item=snooze] >> .tm-fly [data-item=s-pick]'),
      variant('right-click on a repeating task, Snooze question open', 'ctx:' + row('q1', 1) + ' >> rest:.tm-menu [data-item=snooze] >> .tm-fly [data-item=s-clear] >> wait:300', 'repeat=1'),
      variant('right-click, Delete step', 'ctx:' + row('q1', 1) + ' >> .tm-menu [data-item=delete]'),
      variant('right-click on the last row of a full lane, Turn into note step', '.tb-chips .tb-chip:nth-child(3) >> ctx:' + row('q4', 6) + ' >> .tm-menu [data-item=note]', 'board=many'),
    ],
    measurements: { taskMenu: measureTaskMenu },
    rules: {
      taskMenu: (variant, results, emit) => {
        if (!variant.name.startsWith('Row menu, ')) return false;
        const m = results.taskMenu;
        let bad = false;
        const fail = (s) => (emit('  FAIL taskmenu: ' + s), (bad = true));
        if (!m || !m.menus.length) return fail('the row menu did not open'), true;
        const wantFly = /open$/.test(variant.name);
        const root = m.menus.find((x) => !x.fly);
        const fly = m.menus.find((x) => x.fly);
        if (!root) return fail('the row menu did not open'), true;
        if (wantFly && !fly) fail('the flyout did not open');
        if (!wantFly && fly) fail('a flyout is open that was not asked for');
        const r1 = (n) => Math.round(n * 10) / 10;
        for (const x of m.menus) {
          const name = x.fly ? 'the ' + x.sub + ' flyout' : 'the menu';
          if (x.left < 7.5 || x.right > 2552.5 || x.top < 7.5 || x.bottom > m.floor + 0.5) fail(name + ' leaves the stage or passes the floor (x ' + r1(x.left) + ' to ' + r1(x.right) + ', y ' + r1(x.top) + ' to ' + r1(x.bottom) + ', floor ' + r1(m.floor) + ')');
          for (const it of x.items) {
            const tall = x.sub === 'list' ? it.height >= 43.5 : Math.abs(it.height - 44) <= 0.5;
            if (!tall) fail('item "' + it.text + '" in ' + name + ' is ' + r1(it.height) + ' px tall, expected 44');
            if (it.cut) fail('item "' + it.text + '" in ' + name + ' is cut off');
            if (it.lines > (x.sub === 'list' ? 2 : 1)) fail('item "' + it.text + '" in ' + name + ' wraps to ' + it.lines + ' lines');
            if (it.hintRunsIn) fail('the hint runs into item "' + it.text + '" in ' + name);
            if (it.tiny.length) fail('text under 16 px in ' + name + ': ' + it.tiny.join(', '));
          }
        }
        const stepping = / step$/.test(variant.name);
        if (stepping) {
          if (root.items.length !== 2 || !root.ask) fail('the step did not show its question, the item and Back (' + root.items.length + ' items)');
        } else if (root.items.length !== (/Move to list/.test(variant.name) || root.items.some((i) => i.text === 'Move to list') ? 9 : 8)) fail('the menu has ' + root.items.length + ' items');
        if (/many lists/.test(variant.name) && fly && !fly.scrolls) fail('the Move to list flyout with 24 lists does not scroll inside its cap');
        if (/Snooze open$/.test(variant.name) && fly) {
          if (fly.items.length !== 7 && fly.items.length !== 9) fail('the Snooze flyout has ' + fly.items.length + ' rows, expected 7 or 9');
          if (fly.scrolls) fail('the Snooze flyout scrolls');
        }
        if (/date panel/.test(variant.name)) {
          if (!fly || fly.panel.length !== 4) fail('the date panel did not open with its date, time, Back and Snooze');
          for (const c of fly?.panel ?? []) if (c.height < 39.5) fail('the date panel control "' + c.text + '" is ' + r1(c.height) + ' px tall');
        }
        if (/question/.test(variant.name) && !fly?.ask) fail('the repeat question did not show');
        for (const x of m.menus) if (x.panelTiny.length) fail('text under 16 px in ' + (x.fly ? 'the snooze panel' : 'the step question') + ': ' + x.panelTiny.join(', '));
        if (fly) {
          const beside = fly.flipped ? fly.right <= root.left + 0.5 : fly.left >= root.right - 0.5;
          if (!beside) fail('the flyout overlaps the menu');
          if (/right lane/.test(variant.name) && !fly.flipped) fail('the flyout near the right edge did not flip left');
        }
        if (!bad) emit('  ok   taskmenu: ' + m.menus.length + ' menu' + (m.menus.length > 1 ? 's' : '') + ' on the stage above the floor, items 44 px, text whole' + (fly?.flipped ? ', flyout flipped left' : ''));
        return bad;
      },
    },
    breaks: {
      'taskmenu-item-short': {
        css: '.tm-mi { height: 30px !important; }',
        expect: /^ *FAIL taskmenu: item ".*" in the menu is 30 px tall, expected 44/m,
        appliesTo: (v) => v.name === 'Row menu, right-click on a left lane row',
      },
      'taskmenu-hint-runs-in': {
        // The root has no hints now that Turn into note and Delete are live; Snooze's slot rows carry them.
        css: '.tm-fly-snooze { width: 200px !important; min-width: 0 !important; }',
        expect: /^ *FAIL taskmenu: (the hint runs into item|item ".*" in the snooze flyout is cut off)/m,
        appliesTo: (v) => v.name === 'Row menu, right-click on the last row of a full lane, Snooze open',
      },
      'taskmenu-flyout-off-stage': {
        css: '.tm-fly { transform: translateX(900px) !important; }',
        expect: /^ *FAIL taskmenu: the quadrant flyout leaves the stage/m,
        appliesTo: (v) => v.name === 'Row menu, long press on a right lane row, Quadrant open',
      },
      'taskmenu-list-uncapped': {
        css: '.tm-fly { max-height: none !important; }',
        expect: /^ *FAIL taskmenu: the list flyout leaves the stage or passes the floor/m,
        appliesTo: (v) => v.name === 'Row menu, right-click with many lists, Move to list open',
      },
      'taskmenu-date-panel-small': {
        css: '.tm-date-f input { height: 24px !important; }',
        expect: /^ *FAIL taskmenu: the date panel control ".*" is \d+(\.\d)? px tall/m,
        appliesTo: (v) => v.name === 'Row menu, right-click, Snooze date panel open',
      },
      'taskmenu-step-tiny': {
        css: '.tm-step-ask { font-size: 12px !important; }',
        expect: /^ *FAIL taskmenu: text under 16 px in the step question/m,
        appliesTo: (v) => v.name === 'Row menu, right-click, Delete step',
      },
      'taskmenu-past-floor': {
        css: '.tm-menu:not(.tm-fly) { transform: translateY(200px) !important; }',
        expect: /^ *FAIL taskmenu: the menu leaves the stage or passes the floor/m,
        appliesTo: (v) => v.name === 'Row menu, right-click on the last row of a full lane',
      },
    },
  },
};
