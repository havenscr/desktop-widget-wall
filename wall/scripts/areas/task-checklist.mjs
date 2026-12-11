// The Tasks board's checklist pop-out (tasks/board/ChecklistPop.tsx): a card's count pill opens it beside the card. It must stay on the 2560 by 720 stage,
// beside its card and never over it (flipped to the card's left near the right edge), above the menu floor when the list has groups (a list with no
// groups may run to the stage's foot and scrolls). Items are 44 px or taller, every text 16 px or larger, no item text cut off. Open mode shows no
// ticked item and says how many it hid; All shows them. A long grouped list opens only its first group with an open item.
const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const fitQuery = (knobs) => `?hz=work&at=${at}&clock=review&weather=ok&screen=tasks${knobs ? '&' + knobs : ''}`;
const pill = (id) => `.tb-row[data-task=${id}] .tb-cl`;
const ALL_VIEW = '.tb-chips .tb-chip:nth-child(3)';
const checks = ['.tb'];
const variant = (name, click, knobs = '') => ({ name: 'Checklist, ' + name, q: fitQuery(knobs), checks, click: click + ' >> settle:.stage' });

// Runs in the page.
function measureChecklist() {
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
  const pop = document.querySelector('.cl-pop');
  if (!pop) return { floor, pop: null };
  const id = pop.getAttribute('data-task');
  const row = [...document.querySelectorAll('.tb-row[data-task]')].find((r) => r.dataset.task === id);
  const body = pop.querySelector('.cl-body');
  const textEls = [...pop.querySelectorAll('*')].filter((e) => !e.closest('.u-sr-only') && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()));
  const title = pop.querySelector('.cl-title');
  const sw = pop.querySelector('.cl-sw');
  return {
    floor,
    pop: {
      ...box(pop),
      grouped: pop.classList.contains('grouped'),
      flipped: pop.hasAttribute('data-flipped'),
      all: pop.querySelector('.cl-sw button:nth-child(2)')?.getAttribute('aria-pressed') === 'true',
      scrolls: !!body && body.scrollHeight > body.clientHeight + 1,
      card: row ? box(row) : null,
      items: [...pop.querySelectorAll('.cl-it')].map((li) => {
        const tx = li.querySelector('.cl-tx');
        return { text: tx?.textContent ?? '', done: li.classList.contains('done'), height: box(li.querySelector('.cl-box')).height, cut: tx ? tx.scrollWidth > tx.clientWidth + 1 : false };
      }),
      groups: [...pop.querySelectorAll('.cl-gh')].map((g) => ({ name: g.querySelector('.cl-gn')?.textContent ?? '', open: g.getAttribute('aria-expanded') === 'true', count: g.querySelector('.cl-gc')?.textContent ?? '' })),
      hidden: pop.querySelector('.cl-hid span')?.textContent ?? null,
      reading: !!pop.querySelector('.cl-msg'),
      headRunsIn: title && sw ? box(title).right > box(sw).left + 0.5 : false,
      tiny: textEls.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map((e) => e.textContent.trim()),
    },
  };
}

export default {
  name: 'task-checklist',
  fit: {
    variants: [
      variant('left lane, short grouped list', pill('b2')),
      variant('right lane, short list, flipped', pill('b20')),
      variant('low row in the All view', ALL_VIEW + ' >> ' + pill('b16')),
      variant('long grouped list', pill('b12')),
      variant('long ungrouped list, right lane, flipped', pill('b19')),
      variant('All mode', pill('b2') + ' >> settle:.stage >> .cl-sw button:nth-child(2) >> .cl-ft .cl-link.quiet'),
    ],
    measurements: { checklist: measureChecklist },
    rules: {
      checklist: (variant, results, emit) => {
        if (!variant.name.startsWith('Checklist, ')) return false;
        const m = results.checklist;
        let bad = false;
        const fail = (s) => (emit('  FAIL checklist: ' + s), (bad = true));
        if (!m || !m.pop) return fail('the pop-out did not open'), true;
        const p = m.pop;
        const r1 = (n) => Math.round(n * 10) / 10;
        if (p.reading || p.items.length === 0) fail('the pop-out shows no items');
        const limit = p.grouped ? m.floor : 712;
        if (p.left < 7.5 || p.right > 2552.5 || p.top < 7.5 || p.bottom > limit + 0.5) fail('the pop-out leaves the stage or passes ' + (p.grouped ? 'the floor' : 'the stage foot') + ' (x ' + r1(p.left) + ' to ' + r1(p.right) + ', y ' + r1(p.top) + ' to ' + r1(p.bottom) + ', limit ' + r1(limit) + ')');
        if (p.card) {
          const beside = p.flipped ? p.right <= p.card.left + 0.5 : p.left >= p.card.right - 0.5;
          if (!beside) fail('the pop-out covers its card');
        } else fail('the card is gone');
        if (/flipped/.test(variant.name) && !p.flipped) fail('the pop-out near the right edge did not flip left');
        if (!/flipped/.test(variant.name) && p.flipped) fail('the pop-out flipped where it had room');
        for (const it of p.items) {
          if (it.height < 43.5) fail('item "' + it.text + '" is ' + r1(it.height) + ' px tall, expected 44 or more');
          if (it.cut) fail('item "' + it.text + '" is cut off');
        }
        if (p.tiny.length) fail('text under 16 px: ' + p.tiny.join(', '));
        if (p.headRunsIn) fail('the title runs into the Open | All switch');
        const wantAll = /All mode/.test(variant.name);
        if (wantAll !== p.all) fail('the pop-out is in ' + (p.all ? 'All' : 'Open') + ' mode');
        if (!p.all && p.items.some((i) => i.done)) fail('Open mode shows a ticked item');
        if (p.all && p.hidden !== null) fail('All mode still says items are hidden');
        if (wantAll && !p.items.some((i) => i.done)) fail('All mode shows no ticked item');
        if (/short grouped/.test(variant.name) && p.hidden !== '2 done, hidden') fail('the hidden row reads "' + p.hidden + '", expected "2 done, hidden"');
        if (p.grouped) {
          const open = p.groups.filter((g) => g.open);
          if (/long grouped/.test(variant.name) && (open.length !== 1 || open[0].name !== p.groups[0].name)) fail('the open groups are ' + (open.map((g) => g.name).join(', ') || 'none') + ', expected only the first');
        }
        if (/long ungrouped/.test(variant.name) && !p.scrolls) fail('the long list does not scroll inside its cap');
        if (/long ungrouped/.test(variant.name) && p.height < 600) fail('the long list with no groups is only ' + r1(p.height) + ' px tall');
        if (!bad) emit('  ok   checklist: ' + p.items.length + ' items beside the card' + (p.flipped ? ' (flipped left)' : '') + ', on the stage, items 44 px, text whole' + (p.scrolls ? ', scrolls' : ''));
        return bad;
      },
    },
    breaks: {
      'checklist-item-short': {
        css: '.cl-box { min-height: 30px !important; height: 30px !important; }',
        expect: /^ *FAIL checklist: item ".*" is 30 px tall/m,
        appliesTo: (v) => v.name === 'Checklist, left lane, short grouped list',
      },
      'checklist-off-stage': {
        css: '.cl-pop { transform: translateX(900px) !important; }',
        expect: /^ *FAIL checklist: the pop-out leaves the stage/m,
        appliesTo: (v) => v.name === 'Checklist, right lane, short list, flipped',
      },
      'checklist-over-card': {
        css: '.cl-pop { transform: translateX(-200px) !important; }',
        expect: /^ *FAIL checklist: the pop-out covers its card/m,
        appliesTo: (v) => v.name === 'Checklist, low row in the All view',
      },
      'checklist-past-floor': {
        css: '.cl-pop { max-height: none !important; } .cl-body { min-height: 640px !important; }',
        expect: /^ *FAIL checklist: the pop-out leaves the stage or passes the floor/m,
        appliesTo: (v) => v.name === 'Checklist, long grouped list',
      },
      'checklist-tiny-text': {
        css: '.cl-n { font-size: 12px !important; }',
        expect: /^ *FAIL checklist: text under 16 px/m,
        appliesTo: (v) => v.name === 'Checklist, All mode',
      },
    },
  },
};
