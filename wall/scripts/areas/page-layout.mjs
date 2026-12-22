// One layout check over all eight tabs: the same outer edges, one line for the first row of cards, card headings on one
// line, no words cut or run together, no corner, border or focus ring cut by the box around it, and gaps from one short list.
const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const early = encodeURIComponent('2026-11-11T08:24:00-08:00');
const night = encodeURIComponent('2026-11-11T22:30:00-08:00');
const Q = (knobs, time = at) => `?at=${time}&clock=review&weather=ok&${knobs}`;
const P = 'Page layout, ';

/** The tab each state shows; `tools` lies over Work, so its drawer is measured alone. */
const TABS = {
  work: ['Work, typical', 'Work, busy with long words', 'Work, quiet'],
  home: ['Home, typical', 'Home, long words'],
  unwind: ['Unwind, Listen', 'Unwind, Watch', 'Unwind, Watch with nothing playing'],
  meet: ['Meet, in a call', 'Meet, clear day', 'Meet, heavy day with long words'],
  onair: ['On Air, idle', 'On Air, live', 'On Air, live with long words'],
  shelf: ['Shelf, typical', 'Shelf, empty captures'],
  tasks: ['Tasks, typical', 'Tasks, long words'],
  tools: ['Tools, Accounts', 'Tools, Lights and home', 'Tools, Display'],
};
const QUERY = {
  'Work, typical': Q('hz=work&agents=3'),
  'Work, busy with long words': Q('hz=work&agents=12ask&tasks=heavy&long=1'),
  'Work, quiet': Q('hz=work&agents=0&tasks=none'),
  'Home, typical': Q('hz=home'),
  'Home, long words': Q('hz=home&long=1'),
  'Unwind, Listen': Q('hz=unwind&ltab=listen', night),
  'Unwind, Watch': Q('hz=unwind&watch=mock&wlist=many&wplay=0', night),
  'Unwind, Watch with nothing playing': Q('hz=unwind&watch=mock&wlist=three', night),
  'Meet, in a call': Q('hz=work&screen=meet&meet=known'),
  'Meet, clear day': Q('hz=work&screen=meet&meet=ahead&brief=ahead&followups=5&keys2=both&studio=ready&desktoken=set', early),
  'Meet, heavy day with long words': Q('hz=work&screen=meet&meet=heavy&long=1'),
  'On Air, idle': Q('hz=onair&screen=onair&oamode=idle&show=typical&marks=2'),
  'On Air, live': Q('hz=onair&screen=onair&oamode=live&show=typical&marks=2'),
  'On Air, live with long words': Q('hz=onair&screen=onair&oamode=live&show=typical&marks=2&long=1'),
  'Shelf, typical': Q('hz=work&screen=shelf'),
  'Shelf, empty captures': Q('hz=work&screen=shelf&captures=empty'),
  'Tasks, typical': Q('hz=work&screen=tasks'),
  'Tasks, long words': Q('hz=work&screen=tasks&long=1'),
  'Tools, Accounts': Q('hz=work&tools=1'),
  'Tools, Lights and home': Q('hz=work&tools=lights&keys2=both&lightsync=paired&desktoken=set'),
  'Tools, Display': Q('hz=work&tools=display'),
};
const tabOf = (variant) => Object.keys(TABS).find((t) => TABS[t].some((n) => P + n === variant.name));

/** Where every tab starts and ends, in wall px. */
const LEFT = 124;
const RIGHT = 2540;
const COLUMN_TOP = 20;
const CARD_TOP = 24;
/** The gaps cards stand apart by. */
const GAPS = [8, 12, 14, 16, 18, 24, 30, 36, 40];

/** Faults that stand on purpose, one line each with why. `line` is matched against the fault as printed. */
const STANDS = [
  { line: /^the first card \.w-card starts at y 20,/, why: 'four whole list rows and 12 px over the keys row leave the Watch card no 4 px to give' },
  { line: /^the heading of \.meet-later starts 25 px into its card and that of \.meet-island 31 px$/, why: 'the narrow right card keeps a 24 px edge: its rows and forms are fitted to that width' },
  { line: /^the heading of \.oa2-livenotes starts 31 px into its card and that of \.oa2-comments 25 px$/, why: 'the notes are read from afar and keep the wide edge; the comment rows are fitted to the narrow one' },
];

// Runs in the page.
function measurePageLayout() {
  const r1 = (n) => Math.round(n * 10) / 10;
  const box = (e) => { const b = e.getBoundingClientRect(); return { l: r1(b.left), t: r1(b.top), r: r1(b.right), b: r1(b.bottom) }; };
  const cls = (e) => '.' + (String(e.className && e.className.baseVal !== undefined ? e.className.baseVal : e.className || '').trim().split(/\s+/)[0] || e.tagName.toLowerCase());
  const shown = (e) => {
    for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const c = getComputedStyle(n); if (c.display === 'none' || c.visibility === 'hidden' || Number(c.opacity) < 0.05) return false; }
    const b = e.getBoundingClientRect();
    return b.width > 1 && b.height > 1;
  };
  const over = document.querySelector('.tools-drawer');
  const root = over || document.querySelector('.main');
  if (!root) return { found: false };
  const all = [...root.querySelectorAll('*')].filter((e) => !e.closest('.rib, .rib-line, .watt, .watt-wrap, .shell-sky, canvas, [aria-hidden="true"]') && shown(e));
  const words = (e) => [...e.childNodes].filter((n) => n.nodeType === 3 && n.data.trim() !== '');
  const say = (e) => '"' + (e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28) + '"';

  // The columns and cards of the first row.
  const COLUMNS = '.wing, .centre, .home-wing, .home-centre, .home-right, .shelf-centre, .tb, .u-wing, .u-centre, .u-right';
  const CARDS = '.meet-hero, .meet-island, .meet-later, .shelf-card, .sp-card, .w-card, .oa2-comments, .oa2-livenotes, .oa2-studiokeys, .oa2-idlenotes, .oa2-checklist, .oa2-ready-1, .oa2-ready-2, .oa2-ready-3, .tools-drawer';
  const pick = (sel) => (over ? [over].filter((e) => e.matches(sel)) : [...root.querySelectorAll(sel)].filter(shown));
  const columns = pick(COLUMNS).map((e) => ({ name: cls(e), ...box(e) }));
  const cards = pick(CARDS).map((e) => ({ name: '.' + CARDS.replace(/\./g, '').split(', ').find((c) => e.classList.contains(c)), ...box(e), e })).filter((c) => c.t < 60);

  // On Air has no column boxes: what stands on its page tells where it starts and ends.
  const loose = pick('.oa2 > *').map(box);

  // Where a card's heading sits: the baseline of its first words, and how far they start from the card's edge.
  const heads = [];
  for (const c of cards) {
    if (!c.e.matches('.meet-island, .meet-later, .shelf-card, .oa2-comments, .oa2-livenotes, .tools-drawer')) continue;
    const first = [c.e, ...c.e.querySelectorAll('*')].find((e) => shown(e) && words(e).length && e.getBoundingClientRect().top - c.t < 60);
    if (!first) continue;
    const mark = document.createElement('i');
    mark.style.cssText = 'display:inline-block;width:0;height:0;margin:0;padding:0;border:0;position:static';
    first.insertBefore(mark, words(first)[0]);
    const base = mark.getBoundingClientRect().bottom;
    mark.remove();
    // An icon before the words is where the heading starts; a tab's own padding is not part of the distance.
    let row = first;
    while (row.parentElement && row.parentElement !== c.e) row = row.parentElement;
    heads.push({ card: c.name, base: r1(base), left: r1(row.getBoundingClientRect().left - c.l), row: cls(row) });
  }

  // The boxes that cut what runs past them. A box that scrolls cuts too, but only what cannot be scrolled to.
  const cuts = (e) => {
    const out = [];
    let pos = getComputedStyle(e).position;
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const c = getComputedStyle(p);
      if (pos === 'fixed') break;
      const holds = pos !== 'absolute' || c.position !== 'static' || c.transform !== 'none';
      if (!holds) continue;
      if (c.overflowX !== 'visible' || c.overflowY !== 'visible') {
        const b = p.getBoundingClientRect();
        const m = parseFloat(c.overflowClipMargin) || 0;
        out.push({
          p, m,
          l: b.left + parseFloat(c.borderLeftWidth) - m, r: b.right - parseFloat(c.borderRightWidth) + m, t: b.top + parseFloat(c.borderTopWidth) - m, b: b.bottom - parseFloat(c.borderBottomWidth) + m,
          x: c.overflowX !== 'visible', y: c.overflowY !== 'visible',
          sx: /auto|scroll/.test(c.overflowX) && p.scrollWidth > p.clientWidth + 1, sy: /auto|scroll/.test(c.overflowY) && p.scrollHeight > p.clientHeight + 1,
          radius: parseFloat(c.borderTopLeftRadius) || 0,
        });
      }
      pos = c.position;
      if (p === root) break;
    }
    return out;
  };
  const faded = (e) => { for (let n = e; n && n !== root; n = n.parentElement) { const c = getComputedStyle(n); if ((c.maskImage || c.webkitMaskImage || 'none') !== 'none') return true; } return false; };
  const ellipsis = (e) => { for (let n = e, i = 0; n && n !== root && i < 4; n = n.parentElement, i++) { const c = getComputedStyle(n); if (c.textOverflow === 'ellipsis' || (c.webkitLineClamp && c.webkitLineClamp !== 'none')) return true; } return false; };

  // Words: cut with no ellipsis or fade, or run into other words.
  const cutWords = [];
  const lines = [];
  for (const e of all) {
    if (!words(e).length) continue;
    const clip = cuts(e);
    const soft = ellipsis(e) || faded(e);
    const own = getComputedStyle(e);
    for (const n of words(e)) {
      const g = document.createRange();
      g.selectNodeContents(n);
      for (const q of g.getClientRects()) {
        if (q.width < 2 || q.height < 2) continue;
        const v = { l: q.left, t: q.top, r: q.right, b: q.bottom };
        let gone = false;
        for (const k of clip) {
          if ((k.x && (v.r <= k.l + 1 || v.l >= k.r - 1)) || (k.y && (v.b <= k.t + 1 || v.t >= k.b - 1))) { gone = true; break; }
          // The glyphs stand inside the line box, a quarter of the size clear of its top and foot.
          const slack = parseFloat(own.fontSize) * 0.25;
          const side = k.x && !k.sx && (v.r > k.r + 1.5 || v.l < k.l - 1.5);
          const tall = k.y && !k.sy && (v.b > k.b + slack || v.t < k.t - slack);
          if ((side || tall) && !soft) { cutWords.push(say(e) + ' is cut by ' + cls(k.p) + (side ? ' at its side' : ' at its ' + (v.b > k.b + slack ? 'foot' : 'top'))); break; }
          v.l = Math.max(v.l, k.x ? k.l : v.l); v.r = Math.min(v.r, k.x ? k.r : v.r); v.t = Math.max(v.t, k.y ? k.t : v.t); v.b = Math.min(v.b, k.y ? k.b : v.b);
        }
        if (!gone && own.overflowX !== 'visible' && own.textOverflow !== 'ellipsis' && !soft && !/auto|scroll/.test(own.overflowX) && q.right > e.getBoundingClientRect().right + 1.5) cutWords.push(say(e) + ' is cut by its own box');
        // Its own box hides the rest of a line that ends in an ellipsis.
        if (own.overflowX !== 'visible') { const o = e.getBoundingClientRect(); v.l = Math.max(v.l, o.left); v.r = Math.min(v.r, o.right); v.t = Math.max(v.t, o.top); v.b = Math.min(v.b, o.bottom); }
        if (!gone && v.r - v.l > 2 && v.b - v.t > 2) { const pad = (v.b - v.t) * 0.2; lines.push({ e, l: v.l, r: v.r, t: v.t + pad, b: v.b - pad }); }
      }
    }
  }
  const run = [];
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const a = lines[i], b = lines[j];
    if (a.e === b.e || a.l >= b.r - 2 || b.l >= a.r - 2 || a.t >= b.b - 1 || b.t >= a.b - 1) continue;
    // Something open over the page covers words on purpose.
    const top = document.elementFromPoint((Math.max(a.l, b.l) + Math.min(a.r, b.r)) / 2, (Math.max(a.t, b.t) + Math.min(a.b, b.b)) / 2);
    const has = (n) => top && (n.contains(top) || top.contains(n));
    if (top && !has(a.e) && !has(b.e)) continue;
    const up = top && !has(a.e) ? b.e : a.e, down = up === a.e ? b.e : a.e;
    let covered = false;
    for (let n = up; n && !n.contains(down); n = n.parentElement) { const c = getComputedStyle(n).backgroundColor.match(/[\d.]+/g) || []; if (c.length === 3 || Number(c[3]) > 0.8) { covered = true; break; } }
    if (covered) continue;
    run.push(say(a.e) + ' runs into ' + say(b.e));
  }

  // Corners, borders and focus rings cut by the box around them. The ring is read from the stylesheets, since no key is pressed here.
  const rings = [];
  const walk = (list) => { for (const r of list) { if (r.selectorText && r.selectorText.includes(':focus-visible') && r.style.outlineStyle !== 'none' && (r.style.outlineWidth || r.style.outlineOffset)) rings.push(r); else if (r.cssRules) walk(r.cssRules); } };
  for (const s of document.styleSheets) { try { walk(s.cssRules); } catch { /* a sheet from elsewhere */ } }
  const ring = (e) => {
    let w = 3, o = 0, hit = false;
    for (const r of rings) for (const part of r.selectorText.split(/,(?![^(]*\))/)) {
      if (!part.includes(':focus-visible')) continue;
      try { if (!e.matches(part.replace(/:focus-visible/g, '').trim() || '*')) continue; } catch { continue; }
      hit = true;
      if (r.style.outlineWidth) w = parseFloat(r.style.outlineWidth) || 0;
      if (r.style.outlineOffset) o = parseFloat(r.style.outlineOffset) || 0;
    }
    return hit ? Math.max(0, w + o) : 0;
  };
  const cutBoxes = [];
  for (const e of all) {
    const c = getComputedStyle(e);
    const lined = parseFloat(c.borderTopWidth) > 0 && c.borderTopStyle !== 'none' && !/, 0\)$|transparent/.test(c.borderTopColor);
    const round = parseFloat(c.borderTopLeftRadius) > 0 && !/, 0\)$|transparent/.test(c.backgroundColor);
    const key = e.matches('button, input, textarea, select, a[href], [tabindex="0"]') && !e.disabled;
    if (!lined && !round && !key) continue;
    const b = e.getBoundingClientRect();
    if (b.width < 8 || b.height < 8 || faded(e.parentElement)) continue;
    const g = key ? ring(e) : 0;
    for (const k of cuts(e)) {
      // Scrolled part or fully out of sight: not a cut edge, the rest is a scroll away.
      if ((k.sx && (b.left < k.l - 0.5 || b.right > k.r + 0.5)) || (k.sy && (b.top < k.t - 0.5 || b.bottom > k.b + 0.5))) break;
      const by = Math.max(k.x ? k.l - b.left : 0, k.x ? b.right - k.r : 0, k.y ? k.t - b.top : 0, k.y ? b.bottom - k.b : 0);
      if ((lined || round) && by > 0.6) { cutBoxes.push(cls(e) + ' ' + say(e) + ' runs ' + r1(by) + ' px past ' + cls(k.p) + ', which cuts it'); break; }
      const ringBy = g ? Math.max(k.x ? k.l - b.left + g : 0, k.x ? b.right + g - k.r : 0, k.y && !k.sy ? k.t - b.top + g : 0, k.y && !k.sy ? b.bottom + g - k.b : 0) : 0;
      if (ringBy > 0.6) { cutBoxes.push('the focus ring of ' + cls(e) + ' ' + say(e) + ' is cut ' + r1(ringBy) + ' px by ' + cls(k.p)); break; }
    }
  }
  const uniq = (a) => [...new Set(a)];
  return { found: true, tools: !!over, loose, columns, cards: cards.map(({ e, ...c }) => c), heads, cutWords: uniq(cutWords), run: uniq(run), cutBoxes: uniq(cutBoxes) };
}

const near = (a, b, by = 0.6) => Math.abs(a - b) <= by;

/** One rule per question. Each returns the faults it found, as printed. */
const ASKS = {
  edges: {
    ok: `starts at x ${LEFT} and ends at x ${RIGHT}`,
    faults: (m, tab) => {
      const parts = [...m.columns, ...m.cards, ...m.loose];
      if (!parts.length) return ['no column or card is on the page'];
      const l = Math.min(...parts.map((c) => c.l));
      const r = Math.max(...parts.map((c) => c.r));
      const out = [];
      if (tab !== 'tools' && !near(l, LEFT)) out.push(`the page starts at x ${l}, not ${LEFT}`);
      if (!near(r, RIGHT)) out.push(`the page ends at x ${r}, not ${RIGHT}`);
      return out;
    },
  },
  row: {
    ok: `columns start at y ${COLUMN_TOP}, cards at y ${CARD_TOP}, and cards side by side end together`,
    faults: (m) => {
      const out = [];
      for (const c of m.columns) if (!near(c.t, COLUMN_TOP)) out.push(`the column ${c.name} starts at y ${c.t}, not ${COLUMN_TOP}`);
      for (const c of m.cards) if (!near(c.t, CARD_TOP)) out.push(`the first card ${c.name} starts at y ${c.t}, not ${CARD_TOP}`);
      const full = m.cards.filter((c) => /meet-|shelf-card|oa2-(comments|livenotes)/.test(c.name));
      for (const c of full.slice(1)) if (!near(c.b, full[0].b)) out.push(`the card ${c.name} ends at y ${c.b} and ${full[0].name} beside it at y ${full[0].b}`);
      return out;
    },
  },
  gaps: {
    ok: `gaps between cards are among ${GAPS.join(', ')} px`,
    faults: (m) => {
// A column that holds cards of its own gives way to them.
      const boxes = [...m.columns, ...m.cards];
      const holds = (o, c) => o !== c && o.l <= c.l + 0.5 && o.r >= c.r - 0.5 && o.r - o.l > c.r - c.l + 1;
      const row = boxes.filter((o) => !boxes.some((c) => holds(o, c))).sort((a, b) => a.l - b.l);
      const out = [];
      for (let i = 1; i < row.length; i++) {
        const gap = Math.round((row[i].l - row[i - 1].r) * 10) / 10;
        if (gap > 0 && !GAPS.some((g) => near(g, gap))) out.push(`${row[i - 1].name} and ${row[i].name} stand ${gap} px apart`);
      }
      return out;
    },
  },
  heads: {
    ok: 'card headings share one line and one distance from their card',
    faults: (m) => {
      const out = [];
      for (const h of m.heads.slice(1)) {
        const f = m.heads[0];
        if (!near(h.base, f.base, 1.5)) out.push(`the heading of ${h.card} stands on y ${h.base} and that of ${f.card} on y ${f.base}`);
        if (!near(h.left, f.left, 1.5)) out.push(`the heading of ${h.card} starts ${h.left} px into its card and that of ${f.card} ${f.left} px`);
      }
      return out;
    },
  },
  words: { ok: 'no words are cut without an ellipsis or a fade, or run into others', faults: (m) => [...m.cutWords, ...m.run] },
  cuts: { ok: 'no corner, border or focus ring is cut by the box around it', faults: (m) => m.cutBoxes },
};

const rule = (key) => (variant, results, emit) => {
  const tab = tabOf(variant);
  if (!tab) return false;
  const m = results.pageLayout;
  if (!m || !m.found) { emit(`  FAIL page layout, ${key}: the page is not there`); return true; }
  if ((tab === 'tools') !== m.tools) { emit(`  FAIL page layout, ${key}: the Tools drawer is ${m.tools ? 'open' : 'closed'}`); return true; }
  const faults = ASKS[key].faults(m, tab).filter((f) => !STANDS.some((s) => s.line.test(f)));
  for (const f of faults) emit(`  FAIL page layout, ${key}: ${f}`);
  if (!faults.length) emit(`  ok   page layout, ${key}: ${ASKS[key].ok}`);
  return faults.length > 0;
};

const on = (name) => (variant) => variant.name === P + name;

export default {
  name: 'page-layout',
  fit: {
    variants: Object.keys(QUERY).map((n) => ({ name: P + n, q: QUERY[n], checks: [n.startsWith('Tools') ? '.tools-drawer' : '.rail'], viewportOnly: true, still: true })),
    measurements: { pageLayout: measurePageLayout },
    rules: Object.fromEntries(Object.keys(ASKS).map((k) => [`page-layout-${k}`, rule(k)])),
    breaks: {
      'page-edge': { css: '.shelf-left { margin-left: 6px !important; }', expect: /^ *FAIL page layout, edges: the page starts at x 130, not 124/m, appliesTo: on('Shelf, typical') },
      'page-card-top': { css: '.meet .meet-island { top: 10px !important; }', expect: /^ *FAIL page layout, row: the first card \.meet-island starts at y [\d.]+, not 24/m, appliesTo: on('Meet, clear day') },
      'page-card-foot': { css: '.shelf-side { height: 470px !important; align-self: start !important; }', expect: /^ *FAIL page layout, row: the card \.shelf-card ends at y [\d.]+ and \.shelf-card beside it/m, appliesTo: on('Shelf, typical') },
      'page-gap': { css: '.shelf-centre { gap: 27px !important; }', expect: /^ *FAIL page layout, gaps: \.shelf-card and \.shelf-card stand 27 px apart/m, appliesTo: on('Shelf, typical') },
      'page-heading-line': { css: '.shelf-side { padding-top: 26px !important; }', expect: /^ *FAIL page layout, heads: the heading of \.shelf-card stands on y /m, appliesTo: on('Shelf, typical') },
      'page-heading-side': { css: '.shelf-side { padding-left: 34px !important; }', expect: /^ *FAIL page layout, heads: the heading of \.shelf-card starts /m, appliesTo: on('Shelf, typical') },
      'page-word-cut': { css: '.tasks .task-title { text-overflow: clip !important; }', expect: /^ *FAIL page layout, words: "[^"]*" is cut by /m, appliesTo: on('Work, busy with long words') },
      'page-word-run': { css: '.tb-hd .tb-tot { margin: 0 auto 0 -40px !important; }', expect: /^ *FAIL page layout, words: "[^"]*" runs into "/m, appliesTo: on('Tasks, typical') },
      'page-corner-cut': { css: '.tasks { overflow: hidden !important; } .tasks .task-row { margin-left: -6px !important; border: 1px solid #fff !important; }', expect: /^ *FAIL page layout, cuts: \.tk3 "[^"]*" runs [\d.]+ px past \.tasks[\w-]*, which cuts it/m, appliesTo: on('Work, typical') },
      'page-ring-cut': { css: '.shelf-keys { overflow: hidden !important; }', expect: /^ *FAIL page layout, cuts: the focus ring of /m, appliesTo: on('Shelf, typical') },
    },
  },
};
