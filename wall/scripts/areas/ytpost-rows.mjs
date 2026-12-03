// Tools, Accounts: the YouTube posting group (three slots). In each state the slot names, lines and buttons stay inside the
// drawer, text is 16 px or more, nothing wraps or is cut, and the three rows are the same height.
const Q = (state) => `?hz=work&at=${encodeURIComponent('2026-11-11T10:24:00-08:00')}&clock=review&weather=ok&tools=accounts&ytpost=${state}`;
const LIST = '.tools-list[aria-label="YouTube posting"]';

// Runs in the page.
function measureYtPost() {
  const block = document.querySelector('[data-section="ytpost"]');
  const rows = [...document.querySelectorAll('[data-section="ytpost"] .tools-list > li')];
  if (!block || rows.length === 0) return { found: false };
  const drawer = document.querySelector('.tools-drawer')?.getBoundingClientRect();
  const parts = [...block.querySelectorAll('.tools-k, .tools-name, .tools-line, .tools-btn, [data-ytpost-help], [data-ytpost-setup], .tools-post-note')];
  const text = (e) => (e.textContent || '').trim();
  const small = parts.filter((e) => text(e) && parseFloat(getComputedStyle(e).fontSize) < 16).map(text);
  // A title (the slot's channel name) may wrap but is never cut, across or down.
  const cut = parts.filter((e) => e.scrollWidth > e.clientWidth + 1 || (e.matches('.tools-title') && e.scrollHeight > e.clientHeight + 1)).map(text);
  const outside = drawer ? parts.filter((e) => { const r = e.getBoundingClientRect(); return r.left < drawer.left - 0.5 || r.right > drawer.right + 0.5; }).length : 0;
  // A label wraps when its box is taller than one line of its own text.
  const wrapped = [...block.querySelectorAll('.tools-name, .tools-line:not(.tools-title), .tools-btn, [data-ytpost-help], [data-ytpost-setup]')].filter((e) => {
    const range = document.createRange();
    range.selectNodeContents(e);
    const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top / 4)));
    return lines.size > 1;
  }).map(text);
  const heights = rows.map((r) => Math.round(r.getBoundingClientRect().height * 10) / 10);
  const rowBox = rows[0].getBoundingClientRect();
  // The room above the next section (Meeting brief): the group's bottom edge to that section's top edge.
  const next = document.querySelector('[data-section="briefkey"]');
  const gapBelow = next ? Math.round((next.getBoundingClientRect().top - block.getBoundingClientRect().bottom) * 10) / 10 : -1;
  const gapAbove = Math.round((block.getBoundingClientRect().top - rows[0].closest('[data-section="ytpost"]').previousElementSibling.getBoundingClientRect().bottom) * 10) / 10;
  return { found: true, gapBelow, gapAbove, rows: rows.length, small, cut, outside, wrapped, heights, flat: Math.max(...heights) - Math.min(...heights), rowLeft: rowBox.left - (drawer ? drawer.left : 0), gutterRight: drawer ? Math.round((drawer.right - Math.max(...parts.map((e) => e.getBoundingClientRect().right))) * 10) / 10 : 99 };
}

const G = (state) => Q(state).slice(1);
const gs = (name, state, expect) => ({ screen: 'work', name: `ytpost: ${name}`, query: G(state), custom: true, expect });

export default {
  name: 'ytpost-rows',
  gallery: {
    states: [
      gs('all signed out', 'out', 'Analytic Endeavors'),
      gs('one signed in', 'one', 'Sample Studio'),
      gs('all three signed in', 'all', 'Sample Workshop'),
      gs('a sign-in running', 'signing', 'In your browser'),
      gs('a long channel name', 'long', 'Sample Community Data Workshop Hub'),
      gs('a 100 character channel name', 'long100', 'SAMPLE COMMUNITY DATA WORKSHOP'),
      gs('a slot needs sign in again', 'again', 'Sign in again'),
      gs('setup missing', 'nosetup', 'Set up the YouTube sign in above first'),
    ],
  },
  fit: {
    variants: [
      { name: 'Posting, signed out', q: Q('out'), checks: ['.tools-drawer', LIST], viewportOnly: true },
      { name: 'Posting, one signed in', q: Q('one'), checks: ['.tools-drawer', LIST], viewportOnly: true },
      { name: 'Posting, all signed in', q: Q('all'), checks: ['.tools-drawer', LIST], viewportOnly: true },
      { name: 'Posting, long channel name', q: Q('long'), checks: ['.tools-drawer', LIST], viewportOnly: true },
      { name: 'Posting, sign-in running', q: Q('signing'), checks: ['.tools-drawer', LIST], viewportOnly: true },
      { name: 'Posting, sign in again', q: Q('again'), checks: ['.tools-drawer', LIST], viewportOnly: true },
      { name: 'Posting, setup missing', q: Q('nosetup'), checks: ['.tools-drawer', LIST, '[data-ytpost-setup]'], viewportOnly: true },
    ],
    measurements: { ytPost: measureYtPost },
    rules: {
      ytPost: (variant, results, emit) => {
        if (!variant.name.startsWith('Posting,')) return false;
        const m = results.ytPost;
        if (!m || !m.found) {
          emit('  FAIL posting: the group is not in the Accounts list');
          return true;
        }
        let bad = false;
        if (m.small.length > 0) { emit(`  FAIL posting: text under 16 px (${m.small[0]})`); bad = true; }
        if (m.cut.length > 0) { emit(`  FAIL posting: text is cut (${m.cut[0]})`); bad = true; }
        if (m.wrapped.length > 0) { emit(`  FAIL posting: a label wraps (${m.wrapped[0]})`); bad = true; }
        if (m.flat > 0.5) { emit(`  FAIL posting: rows differ in height (${m.heights.join(', ')})`); bad = true; }
        if (m.outside > 0) { emit(`  FAIL posting: ${m.outside} part(s) outside the drawer`); bad = true; }
        if (m.rowLeft < 16 || m.gutterRight < 16) { emit(`  FAIL posting: the gutter is ${Math.min(m.rowLeft, m.gutterRight)} px from the drawer edge (16 at least)`); bad = true; }
        if (m.gapAbove < 13.5) { emit(`  FAIL posting: the group starts ${m.gapAbove} px below the section above (14 at least)`); bad = true; }
        if (m.gapBelow < 13.5) { emit(`  FAIL posting: the next section starts ${m.gapBelow} px below the group (14 at least)`); bad = true; }
        if (!bad) emit(`  ok   posting: ${m.rows} rows of ${m.heights[0]} px, all text 16 px or more, nothing wraps or is cut, inside the drawer, 16 px gutter (right ${m.gutterRight} px), ${m.gapAbove} px below the section above, ${m.gapBelow} px above the next`);
        return bad;
      },
    },
    breaks: {
      'posting-small': {
        css: '[data-section="ytpost"] .tools-line { font-size: 12px !important; }',
        expect: /^ *FAIL posting: text under 16 px/m,
        appliesTo: (variant) => variant.name === 'Posting, all signed in',
      },
      'posting-cut': {
        css: '[data-section="ytpost"] .tools-name { width: 20px !important; overflow: hidden !important; display: block; }',
        expect: /^ *FAIL posting: text is cut/m,
        appliesTo: (variant) => variant.name === 'Posting, all signed in',
      },
      'posting-wrap': {
        css: '[data-section="ytpost"] .tools-name { white-space: normal !important; width: 60px !important; }',
        expect: /^ *FAIL posting: a label wraps/m,
        appliesTo: (variant) => variant.name === 'Posting, all signed in',
      },
      'posting-title-cut': {
        css: '[data-section="ytpost"] .tools-title { white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; max-width: 200px !important; }',
        expect: /^ *FAIL posting: text is cut/m,
        appliesTo: (variant) => variant.name === 'Posting, long channel name',
      },
      'posting-gap': {
        css: '[data-section="ytpost"] { margin-bottom: 0 !important; }',
        expect: /^ *FAIL posting: the next section starts/m,
        appliesTo: (variant) => variant.name === 'Posting, all signed in',
      },
      'posting-gap-above': {
        css: '[data-section="ytpost"] { margin-top: 0 !important; }',
        expect: /^ *FAIL posting: the group starts/m,
        appliesTo: (variant) => variant.name === 'Posting, all signed in',
      },
      'posting-gutter': {
        css: '[data-section="ytpost"] .tools-postlist { margin-right: -14px !important; }',
        expect: /^ *FAIL posting: the gutter is/m,
        appliesTo: (variant) => variant.name === 'Posting, all signed in',
      },
      'posting-height': {
        css: '[data-section="ytpost"] .tools-postlist { grid-auto-rows: auto !important; } [data-account="ytpost-hc"] { height: 72px !important; }',
        expect: /^ *FAIL posting: rows differ in height/m,
        appliesTo: (variant) => variant.name === 'Posting, all signed in',
      },
    },
  },
};
