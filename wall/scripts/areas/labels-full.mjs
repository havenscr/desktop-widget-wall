// Labels in full: the long song or video title, the long Watch list names, the Next up title and the
// timeline chip names, each shown whole. Gallery states only; the look is judged from the stills.

const WATCH = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&wlook=sky';

export default {
  name: 'labels-full',
  gallery: {
    states: [
      {
        screen: 'home',
        name: 'labels in full: Home ribbon keeps calendar titles off the home row',
        query: 'hz=home&at=2026-11-11T08%3A00%3A00-08%3A00&clock=review&weather=ok&meet=fit',
        custom: true,
        expect: ['Workshop day'],
      },
      {
        screen: 'unwind',
        name: 'labels in full: Watch, the long title and the long list names',
        query: `${WATCH}&wlist=three&wpins=long&wplay=0`,
        custom: true,
        expect: ['Night drive mix for the long way home'],
      },
      {
        screen: 'unwind',
        name: 'labels in full: Watch, the long title at rest',
        query: `${WATCH}&wlist=three&wpins=long&wplay=0&wctl=rest`,
        custom: true,
        expect: ['Night drive mix for the long way home'],
      },
      {
        screen: 'unwind',
        name: 'labels in full: Listen, the long song title',
        query: 'hz=unwind&at=2026-11-11T10%3A24%3A00-08%3A00&clock=review&weather=ok&media=long',
        custom: true,
        expect: ['An Extremely Long Song Title'],
      },
      {
        screen: 'work',
        name: 'labels in full: Work, the busy afternoon with long chip names',
        query: 'hz=work&at=2026-11-11T10%3A24%3A00-08%3A00&clock=review&weather=ok&long=1&meet=heavy',
        custom: true,
        expect: ['Quarterly planning'],
      },
      {
        screen: 'unwind',
        name: 'labels in full: Unwind with the timeline up, the long meeting',
        query: 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&ltab=listen&lctl=shown&meet=heavy&media=long',
        custom: true,
        expect: ['Customer escalation review'],
        actions: 'hover:.u-foot',
      },
    ],
  },
  fit: {
    variants: [
      { name: 'Labels full, Listen with long names keeps the player above the lines', q: '?hz=unwind&at=2026-11-11T10%3A24%3A00-08%3A00&clock=review&long=1&agents=ask&spotify=long&media=long&audio=demo', checks: ['.u-listen', '.sp-card', '.u-next', '.u-line'], still: true },
      { name: 'Labels full, Listen with a heavy library keeps the player above the lines', q: '?hz=unwind&at=2026-11-11T10%3A24%3A00-08%3A00&clock=review&long=1&agents=ask&spotify=heavy&media=long&audio=demo', checks: ['.u-listen', '.sp-card', '.u-next', '.u-line'], still: true },
      { name: 'Labels full, Watch with long names', q: `?${WATCH}&wlist=three&wpins=long&wplay=0&wmeta=long&long=1`, checks: ['.w-now', '.w-card'], still: true },
      { name: 'Labels full, Ribbon with titles beside their chips', q: '?hz=work&at=2026-11-11T08%3A00%3A00-08%3A00&clock=review&weather=ok&meet=fit', checks: ['.rib .ev'], strip: true, viewportOnly: true },
      { name: 'Labels full, Home ribbon with stacked chips and titles beside them', q: '?hz=home&at=2026-11-11T10%3A00%3A00-08%3A00&clock=review&weather=ok&meet=stacked', checks: ['.rib .ev'], strip: true, viewportOnly: true },
      { name: 'Labels full, Home ribbon keeps calendar titles off the home row', q: '?hz=home&at=2026-11-11T08%3A00%3A00-08%3A00&clock=review&weather=ok&meet=fit', checks: ['.rib .ev'], strip: true, viewportOnly: true },
      { name: 'Labels full, Ribbon with category-toned titles beside their chips', q: '?hz=work&at=2026-11-11T08%3A00%3A00-08%3A00&clock=review&weather=ok&meet=catsshort', checks: ['.rib .ev'], strip: true, viewportOnly: true },
      { name: 'Labels full, Ribbon with livestream titles beside their chips', q: '?hz=work&at=2026-11-11T09%3A10%3A00-08%3A00&clock=review&weather=ok&meet=livesides', checks: ['.rib .ev'], strip: true, viewportOnly: true },
      { name: 'Labels full, Work with long chip names', q: '?hz=work&at=2026-11-11T10%3A24%3A00-08%3A00&clock=review&weather=ok&long=1&meet=heavy', checks: ['.left-wing'] },
    ],
    measurements: {
      labelsFull: () => {
        const out = { cut: [], small: [], overlap: [], missing: false };
        // The old boxes hold: a Watch list row is 40 px, a pin is 48 px, and nothing grows to move what sits around it.
        for (const e of document.querySelectorAll('.w-row')) if (e.getBoundingClientRect().height > 40.5) out.cut.push(`a Watch list row is ${Math.round(e.getBoundingClientRect().height)} px, not 40`);
        for (const e of document.querySelectorAll('.u-pin')) if (e.getBoundingClientRect().height > 48.5) out.cut.push(`a pin is ${Math.round(e.getBoundingClientRect().height)} px, not 48`);
        for (const e of document.querySelectorAll('.u-listen .u-transport')) if (e.getBoundingClientRect().bottom > 300) out.cut.push(`the Listen player ends at y ${Math.round(e.getBoundingClientRect().bottom)}, past 300`);
        for (const e of document.querySelectorAll('.w-title')) if (e.getBoundingClientRect().height > 107) out.cut.push(`the Watch title is ${Math.round(e.getBoundingClientRect().height)} px, not 106`);
        const R = (e) => e.getBoundingClientRect();
        const hit = (a, b) => a.right > b.left + 0.5 && a.left < b.right - 0.5 && a.bottom > b.top + 0.5 && a.top < b.bottom - 0.5;
        for (const sel of ['.w-title', '.w-by', '.w-label', '.u-pin-name', '.u-np', '.u-artist', '.u-nu-title', '.rib .due .n', '.rib .ev .ev-t', '.rib .ev-side']) {
          for (const e of document.querySelectorAll(sel)) {
            const r = R(e);
            // Only a box that is not drawn (display none, visibility hidden) is skipped: a label flex-shrunk to 0 to 1.5 px is cut, not hidden.
            if (!e.getClientRects().length || getComputedStyle(e).visibility === 'hidden') continue;
            const cs = getComputedStyle(e);
            if (r.width <= 1.5 && (e.textContent || '').trim()) { out.cut.push(`${sel} "${(e.textContent || '').slice(0, 24)}" (squeezed to ${Math.round(r.width * 10) / 10} px)`); continue; }
            // A title that does not fit at 16 px fades on its last line on purpose (data-cut, the hover has it whole).
            const faded = e.hasAttribute('data-cut') && cs.maskImage !== 'none' && cs.maskImage !== '';
            // A chip name written beside its chip is judged by real overflow (its box against its text), not by the CSS property: an ellipsis rule on a label that fits cuts nothing.
            const sideLabel = e.classList.contains('ev-side');
            // Every title beside a chip (a narrow chip's too) is written whole: it may not overflow its box or end in an ellipsis.
            // A side label is a lane high (16 px in a stack) and shows its text past the box when it is taller than the line: only a box that clips (overflow not visible) cuts it vertically.
            const overflows = e.scrollWidth > e.clientWidth + 1 || (e.scrollHeight > e.clientHeight + 1 && (!sideLabel || cs.overflowY !== 'visible'));
            const cut = sideLabel ? overflows || cs.textOverflow === 'ellipsis' : cs.textOverflow === 'ellipsis' || overflows;
            if (!faded && cut) out.cut.push(`${sel} "${(e.textContent || '').slice(0, 24)}"`);
            if (parseFloat(cs.fontSize) < 16) out.small.push(`${sel} ${cs.fontSize}`);
          }
        }
        // Chip names written beside their chip stay off the needle, the corner button and every other chip.
        const names = [...document.querySelectorAll('.rib .ev-side')].filter((e) => R(e).width > 0);
        const others = [['the needle', '.rib .ndl b'], ['the needle line', '.rib .ndl'], ['the corner button', '.screens-off']].flatMap(([n, sel]) => [...document.querySelectorAll(sel)].map((e) => [n, R(e)]));
        const chips = [...document.querySelectorAll('.rib .ev')].map((e) => ['a chip', R(e)]);
        for (const e of names) {
          const range = document.createRange();
          range.selectNodeContents(e);
          const r = range.getBoundingClientRect();
          for (const [n, o] of [...others, ...chips]) if (hit(r, o)) out.overlap.push(`"${(e.textContent || '').slice(0, 20)}" ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)} touches ${n} ${Math.round(o.left)},${Math.round(o.top)},${Math.round(o.right)},${Math.round(o.bottom)}`);
        }
        // No two names touch each other.
        // Each label's own box: its width is its text's, its height the lane's (a stacked label's text box is taller than its 16 px lane).
        const boxes = names.map((e) => [e, R(e)]);
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          if (hit(boxes[i][1], boxes[j][1])) out.overlap.push(`"${(boxes[i][0].textContent || '').slice(0, 20)}" touches another label "${(boxes[j][0].textContent || '').slice(0, 20)}"`);
        }
        // A side label sits whole beside its own chip (right of the chip's edge), on the chip row.
        out.sides = 0;
        out.misplaced = [];
        // A title beside a chip is drawn in the chip's own text colour (past grey, now white, lilac, a category's tone, a livestream's pink).
        out.colour = [];
        for (const e of document.querySelectorAll('.rib .ev-side')) {
          if (!e.getClientRects().length) continue;
          out.sides++;
          const chip = e.nextElementSibling;
          if (!chip || !chip.classList.contains('ev')) { out.misplaced.push(`side label "${(e.textContent || '').slice(0, 20)}" has no chip after it`); continue; }
          const range = document.createRange();
          range.selectNodeContents(e);
          const r = range.getBoundingClientRect();
          // The chip draws no title of its own here, so a probe title is put in it for the moment of the read: its colour is what the chip's title would be.
          const probe = document.createElement('span');
          probe.className = 'ev-t';
          chip.appendChild(probe);
          // Effective opacity, the element's and every ancestor's, so a dimmed label is caught though its colour string matches.
          const seen = (el) => { let o = 1; for (let n = el; n && n !== document.documentElement; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity); return Math.round(o * 100) / 100; };
          const chipColour = getComputedStyle(probe).color;
          const chipSeen = seen(probe);
          probe.remove();
          const sideColour = getComputedStyle(e).color;
          if (sideColour !== chipColour || seen(e) !== chipSeen) out.colour.push(`side label "${(e.textContent || '').slice(0, 20)}" is ${sideColour} at opacity ${seen(e)}, its chip's title is ${chipColour} at opacity ${chipSeen}`);
          if (r.left < R(chip).right + 0.5) out.misplaced.push(`side label "${(e.textContent || '').slice(0, 20)}" starts at ${Math.round(r.left)}, inside its chip (edge ${Math.round(R(chip).right)})`);
        }
        out.count = names.length;
        return out;
      },
    },
    rules: {
      labelsFull: (variant, results, emit) => {
        if (!variant.name.startsWith('Labels full')) return false;
        const m = results.labelsFull;
        const bad = [...m.cut.map((x) => `${x} is cut`), ...m.small.map((x) => `${x} is under 16 px`), ...m.overlap, ...m.misplaced.map((x) => `${x}`), ...m.colour];
        // The two ribbon variants have a long chip name that must be written beside its chip: a run with no side label proves nothing.
        if (/^Labels full, (Home r|R)ibbon with .*(beside their chips|stacked chips and titles beside them)$/.test(variant.name) && m.sides < 1) bad.push('no side label rendered in this variant');
        if (bad.length === 0) {
          emit(`  ok   labels full: no label cut, none under 16 px, no chip name over the needle, the corner button or a chip, each beside-title in its chip's colour (${m.count} chip names written beside or below)`);
          return false;
        }
        emit(`  FAIL labels full: ${bad.slice(0, 6).join('; ')}`);
        return true;
      },
    },
    breaks: {
      'labels-full-side-overlap': {
        css: '.rib .ev-side { transform: translateX(-30px) !important; }',
        expect: /^ *FAIL labels full: .*(inside its chip|touches a chip)/m,
        appliesTo: (variant) => variant.name === 'Labels full, Ribbon with titles beside their chips',
      },
      'labels-full-label-overlap': {
        css: '.rib .ev-side { left: 600px !important; }',
        expect: /^ *FAIL labels full: .*touches another label/m,
        appliesTo: (variant) => variant.name === 'Labels full, Home ribbon with stacked chips and titles beside them',
      },
      'labels-full-narrow-clip': {
        css: '.rib .ev-side.spill { width: 60px !important; overflow: hidden !important; text-overflow: ellipsis !important; }',
        expect: /^ *FAIL labels full: .*\.rib \.ev-side "(Livestream|Quick sync).*is cut/m,
        appliesTo: (variant) => variant.name === 'Labels full, Ribbon with livestream titles beside their chips',
      },
      'labels-full-side-colour': {
        css: '.rib .ev-side.live { color: #e4dcff !important; }',
        expect: /^ *FAIL labels full: .*is rgb\(228, 220, 255\) at opacity 1, its chip's title is rgb\(255, 211, 232\)/m,
        appliesTo: (variant) => variant.name === 'Labels full, Ribbon with livestream titles beside their chips',
      },
      'labels-full-side-dim': {
        css: '.rib .ev-side.live { opacity: 0.5 !important; }',
        expect: /^ *FAIL labels full: .*at opacity 0\.5, its chip's title is rgb\(255, 211, 232\) at opacity 1/m,
        appliesTo: (variant) => variant.name === 'Labels full, Ribbon with livestream titles beside their chips',
      },
      'labels-full-cut': {
        css: '.w-title, .u-nu-title, .w-label { max-height: 30px !important; overflow: hidden !important; }',
        expect: /^ *FAIL labels full: .* is cut/m,
        appliesTo: (variant) => variant.name === 'Labels full, Watch with long names',
      },
      'labels-full-squeeze': {
        css: '.w-title, .w-label { display: block !important; width: 0 !important; min-width: 0 !important; padding: 0 !important; overflow: visible !important; }',
        expect: /^ *FAIL labels full: .*squeezed to .* is cut/m,
        appliesTo: (variant) => variant.name === 'Labels full, Watch with long names',
      },
    },
  },
};
