// One layout check over all eight tabs: the same outer edges, one line for the first row of cards, card headings on one
// line, no words cut or run together, no corner, border or focus ring cut by the box around it, and gaps from one short list.
const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const early = encodeURIComponent('2026-11-11T08:24:00-08:00');
const night = encodeURIComponent('2026-11-11T22:30:00-08:00');
const Q = (knobs, time = at) => `?at=${time}&clock=review&weather=ok&${knobs}`;
const P = 'Page layout, ';

/** The tab each state shows; `tools` lies over Work, so its drawer is measured alone. */
const TABS = {
  work: ['Work, typical', 'Work, busy with long words', 'Work, quiet', 'Work, with no agents set up'],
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
  'Work, with no agents set up': Q('hz=work&on=calendar,tasks&fresh=1'),
  'Home, typical': Q('hz=home'),
  'Home, long words': Q('hz=home&long=1&sonos=heavy&moods=many&meet=heavy'),
  'Unwind, Listen': Q('hz=unwind&ltab=listen', night),
  'Unwind, Watch': Q('hz=unwind&watch=mock&wlist=many&wplay=0', night),
  'Unwind, Watch with nothing playing': Q('hz=unwind&watch=mock&wlist=three', night),
  'Meet, in a call': Q('hz=work&screen=meet&meet=known&call=teams'),
  'Meet, clear day': Q('hz=work&screen=meet&meet=ahead&brief=ahead&followups=5&keys2=both&studio=ready&desktoken=set', early),
  'Meet, heavy day with long words': Q('hz=work&screen=meet&meet=heavy&long=1'),
  'On Air, idle': Q('hz=onair&screen=onair&oamode=idle&show=typical&marks=2'),
  'On Air, live': Q('hz=onair&screen=onair&oamode=live&show=typical&marks=2'),
  'On Air, live with long words': Q('hz=onair&screen=onair&oamode=live&yt=busy&show=long&marks=2'),
  'Shelf, typical': Q('hz=work&screen=shelf'),
  'Shelf, empty captures': Q('hz=work&screen=shelf&captures=empty'),
  'Tasks, typical': Q('hz=work&screen=tasks'),
  'Tasks, long words': Q('hz=work&screen=tasks&board=long'),
  'Tools, Accounts': Q('hz=work&tools=1'),
  'Tools, Lights and home': Q('hz=work&tools=lights&keys2=both&lightsync=paired&desktoken=set'),
  'Tools, Display': Q('hz=work&tools=display'),
};
/** The columns and cards the first row of each state must have. One that is missing fails; one that moved is measured where it stands. */
const WORK = ['.left-wing', '.lanes', '.right-wing', '.tasks'];
const MEET = ['.meet-hero', '.meet-island', '.meet-later'];
const LIVE = ['.oa2-comments', '.oa2-livenotes', '.oa2-studiokeys'];
const SHELF = ['.shelf-left', '.shelf-captures', '.shelf-side', '.right-wing', '.tasks'];
const FIRST = {
  'Work, typical': WORK,
  'Work, busy with long words': WORK,
  'Work, quiet': ['.left-wing', '.lanes', '.right-wing'],
  'Work, with no agents set up': ['.left-wing', '.focus', '.weather', '.right-wing', '.tasks'],
  'Home, typical': ['.home-wing', '.home-centre', '.home-right', '.chores'],
  'Home, long words': ['.home-wing', '.home-centre', '.home-right', '.chores'],
  'Unwind, Listen': ['.u-wing', '.u-centre', '.sp-card'],
  'Unwind, Watch': ['.u-wing', '.u-centre', '.w-card'],
  'Unwind, Watch with nothing playing': ['.u-wing', '.u-centre', '.w-card'],
  'Meet, in a call': MEET,
  'Meet, clear day': MEET,
  'Meet, heavy day with long words': MEET,
  'On Air, idle': ['.oa2-ready-1', '.oa2-ready-2', '.oa2-ready-3', '.oa2-checklist'],
  'On Air, live': LIVE,
  'On Air, live with long words': LIVE,
  'Shelf, typical': SHELF,
  'Shelf, empty captures': SHELF,
  'Tasks, typical': ['.wing', '.tb'],
  'Tasks, long words': ['.wing', '.tb'],
  'Tools, Accounts': ['.tools-drawer'],
  'Tools, Lights and home': ['.tools-drawer'],
  'Tools, Display': ['.tools-drawer'],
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
  { line: /^\.u-centre lies 230 px over \.sp-card$/, why: 'the library card floats over the frame of the middle column; what stands in that column ends 30 px before the card' },
  { line: /^\.sp-card lies 540 px over \.u-right$/, why: 'the same card is wider than the right column and lies on its frame, which is empty there' },
];

// Runs in the page, so all it needs stands inside it.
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

  // The columns and cards of the first row, each by a name of its own and never by where it stands.
  const COLUMNS = { '.left-wing': '.left-wing', '.lanes': '.centre.lanes', '.right-wing': '.right-wing', '.home-wing': '.home-wing', '.home-centre': '.home-centre', '.home-right': '.home-right', '.shelf-left': '.shelf-left', '.wing': '.tasks-place > .wing', '.tb': '.tb', '.centre-fill': '.centre.centre-fill', '.u-wing': '.u-wing', '.u-centre': '.u-centre', '.u-right': '.u-right' };
  const CARDS = {
    '.focus': '.centre-fill:not(.noted):not(.compact) > .focus', '.weather': '.centre-fill:not(.noted):not(.compact) > .weather', '.tasks': '.right-wing > .tasks', '.chores': '.home-right > .chores',
    '.meet-hero': '.meet-hero', '.meet-island': '.meet-island', '.meet-later': '.meet-later', '.shelf-captures': '.shelf-captures', '.shelf-side': '.shelf-side', '.sp-card': '.sp-card', '.w-card': '.w-card',
    '.oa2-comments': '.oa2-comments', '.oa2-livenotes': '.oa2-livenotes', '.oa2-studiokeys': '.oa2-studiokeys', '.oa2-ready-1': '.oa2-ready-1', '.oa2-ready-2': '.oa2-ready-2', '.oa2-ready-3': '.oa2-ready-3', '.oa2-checklist': '.oa2-checklist',
    '.tools-drawer': '.tools-drawer',
  };
  const pick = (sel) => [...(over?.matches(sel) ? [over] : []), ...root.querySelectorAll(sel)].filter(shown);
  const places = (list) => Object.entries(list).flatMap(([name, sel]) => pick(sel).slice(0, 1).map((e) => ({ name, ...box(e), e })));
  const columns = places(COLUMNS).map(({ e, ...c }) => c);
  const cards = places(CARDS);

  // What only one state of a tab shows: proof that the address switched it on.
  const text = root.innerText.replace(/\s+/g, ' ').toLowerCase();
  const has = (sel) => pick(sel).length;
  const signs = {
    'Work, typical': () => has('.lanes') && text.includes('of 4 working') && !text.includes('over 4') && !text.includes('all slots free'),
    'Work, busy with long words': () => has('.lanes') && text.includes('an extremely long song title') && text.includes('over 4'),
    'Work, quiet': () => has('.centre-fill') && text.includes('all slots free'),
    'Work, with no agents set up': () => has('.centre-fill:not(.noted):not(.compact)'),
    'Home, typical': () => has('.home-centre') && text.includes('night drive') && !text.includes('a song with a rather long title'),
    'Home, long words': () => has('.home-centre') && text.includes('a song with a rather long title'),
    'Unwind, Listen': () => has('.sp-card') && text.includes('road trip 1'),
    'Unwind, Watch': () => has('.w-card') && text.includes('playing on the wall'),
    'Unwind, Watch with nothing playing': () => has('.w-card') && text.includes('nothing on the screen'),
    'Meet, in a call': () => has('.meet-hero') && text.includes('in call, teams'),
    'Meet, clear day': () => has('.meet-hero') && text.includes('nothing until tomorrow'),
    'Meet, heavy day with long words': () => has('.meet-hero') && text.includes('customer escalation review: onboarding delays') && !text.includes('in call,'),
    'On Air, idle': () => has('.oa2-ready-1') && text.includes('nothing is on air'),
    'On Air, live': () => has('.oa2-comments') && !text.includes('37 watching'),
    'On Air, live with long words': () => has('.oa2-comments') && text.includes('37 watching') && text.includes('note 1: walk through the whole setup'),
    'Shelf, typical': () => has('.shelf-captures') && text.includes('sales overview, region slicer'),
    'Shelf, empty captures': () => has('.shelf-captures') && text.includes('no captures yet'),
    'Tasks, typical': () => has('.tb') && !text.includes('then check it with everyone involved'),
    'Tasks, long words': () => has('.tb') && text.includes('then check it with everyone involved'),
    'Tools, Accounts': () => !!over && has('.tools-panel:not([hidden])') && text.includes('second calendar'),
    'Tools, Lights and home': () => !!over && text.includes('key lights on this pc only'),
    'Tools, Display': () => !!over && text.includes('colour wash'),
  };
  const showing = Object.keys(signs).filter((n) => signs[n]());

  // On Air has no column boxes: what stands on its page tells where it starts and ends.
  const loose = pick('.oa2 > *').map(box);

  // Where a card's heading sits: the baseline of its first words, and how far they start from the card's edge.
  const heads = [];
  for (const c of cards) {
    if (!c.e.matches('.meet-island, .meet-later, .shelf-captures, .shelf-side, .oa2-comments, .oa2-livenotes, .tools-drawer')) continue;
    // The first words wherever they stand: a heading that slid down is a fault, not a card without one.
    const first = [c.e, ...c.e.querySelectorAll('*')].find((e) => shown(e) && words(e).length);
    if (!first) { heads.push({ card: c.name, none: true }); continue; }
    const mark = document.createElement('i');
    mark.style.cssText = 'display:inline-block;width:0;height:0;margin:0;padding:0;border:0;position:static';
    // The mark and the words share one inline box: straight in a flex heading the mark would be an item of its own and add a gap.
    const own = document.createElement('page-words');
    const node = words(first)[0];
    node.replaceWith(own);
    own.append(mark, node);
    const base = mark.getBoundingClientRect().bottom;
    own.replaceWith(node);
    // An icon before the words is where the heading starts; a tab's own padding is not part of the distance.
    let row = first;
    while (row.parentElement && row.parentElement !== c.e) row = row.parentElement;
    heads.push({ card: c.name, base: r1(base), left: r1(row.getBoundingClientRect().left - c.l), row: cls(row) });
  }

  // Each corner of a box as [across, down], as drawn: corners that would overlap shrink together.
  const NAMES = ['TopLeft', 'TopRight', 'BottomRight', 'BottomLeft'];
  const corners = (c, b) => {
    const r = NAMES.map((n) => { const [x, y = x] = c['border' + n + 'Radius'].split(' '); const px = (v, of) => (v.endsWith('%') ? (parseFloat(v) / 100) * of : parseFloat(v) || 0); return [px(x, b.width), px(y, b.height)]; });
    const f = Math.min(1, b.width / (r[0][0] + r[1][0] || 1), b.width / (r[2][0] + r[3][0] || 1), b.height / (r[1][1] + r[2][1] || 1), b.height / (r[3][1] + r[0][1] || 1));
    return r.map(([x, y]) => [x * f, y * f]);
  };
  // The boxes that cut what runs past them. A box that scrolls cuts too, but only what cannot be scrolled to.
  const clipOf = (p, c) => {
    const b = p.getBoundingClientRect();
    const m = parseFloat(c.overflowClipMargin) || 0;
    const w = ['Top', 'Right', 'Bottom', 'Left'].map((n) => parseFloat(c['border' + n + 'Width']) || 0);
    const side = [[w[3], w[0]], [w[1], w[0]], [w[1], w[2]], [w[3], w[2]]];
    const maxX = p.scrollWidth - p.clientWidth, maxY = p.scrollHeight - p.clientHeight;
    return {
      p, l: b.left + w[3] - m, r: b.right - w[1] + m, t: b.top + w[0] - m, b: b.bottom - w[2] + m,
      x: c.overflowX !== 'visible', y: c.overflowY !== 'visible',
      sx: /auto|scroll/.test(c.overflowX) && maxX > 1, sy: /auto|scroll/.test(c.overflowY) && maxY > 1, maxX, maxY,
      // The curve that cuts is the one inside the border.
      radii: corners(c, b).map(([x, y], i) => [x > 0 ? Math.max(0, x - side[i][0] + m) : 0, y > 0 ? Math.max(0, y - side[i][1] + m) : 0]),
    };
  };
  const cuts = (e) => {
    const out = [];
    let pos = getComputedStyle(e).position;
    for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) {
      const c = getComputedStyle(p);
      if (pos === 'fixed') break;
      const holds = pos !== 'absolute' || c.position !== 'static' || c.transform !== 'none';
      if (!holds) continue;
      if (c.overflowX !== 'visible' || c.overflowY !== 'visible') out.push(clipOf(p, c));
      pos = c.position;
      if (p === root) break;
    }
    return out;
  };
  // A fade excuses the direction it runs in and no other: a list that fades at its foot still may not cut at the side. It also
  // excuses only the box that fades and those round it; a box inside it that ends elsewhere cuts hard.
  const fades = (e, k) => {
    const out = { x: false, y: false };
    for (let n = e; n && n !== root; n = n.parentElement) {
      const c = getComputedStyle(n);
      const m = c.maskImage || c.webkitMaskImage || 'none';
      if (m === 'none') continue;
      const f = n.getBoundingClientRect();
      const inner = n !== k.p && n.contains(k.p);
      const atX = !inner || Math.abs(f.left - k.l) < 3 || Math.abs(f.right - k.r) < 3, atY = !inner || Math.abs(f.top - k.t) < 3 || Math.abs(f.bottom - k.b) < 3;
      for (const g of m.split(/(?=(?:linear|radial|conic)-gradient|url\()/)) {
        const deg = /^linear-gradient\((?:([\d.-]+)deg|to (left|right))/.exec(g);
        if (!g.startsWith('linear')) { out.x ||= atX; out.y ||= atY; }
        else if (deg && (deg[2] || Math.abs(Math.sin((Number(deg[1]) * Math.PI) / 180)) > 0.5)) out.x ||= atX;
        else out.y ||= atY;
      }
    }
    return out;
  };
  const near4 = (e, test) => { for (let n = e, i = 0; n && n !== root && i < 4; n = n.parentElement, i++) if (test(getComputedStyle(n))) return true; return false; };
  const ellipsis = (e) => near4(e, (c) => c.textOverflow === 'ellipsis');
  const clamped = (e) => near4(e, (c) => c.webkitLineClamp && c.webkitLineClamp !== 'none');

  // Words: cut with no ellipsis or fade, or run into other words or an icon.
  const cutWords = [];
  const lines = [];
  for (const e of all) {
    if (!words(e).length) continue;
    const own = getComputedStyle(e);
    // Its own box cuts first; an inline box cuts nothing.
    const clip = [...(own.display !== 'inline' && (own.overflowX !== 'visible' || own.overflowY !== 'visible') ? [clipOf(e, own)] : []), ...cuts(e)];
    const lineClamp = clamped(e), dots = lineClamp || ellipsis(e);
    for (const k of clip) { const f = fades(e, k); k.soft = { x: f.x || dots, y: f.y || lineClamp }; }
    // The glyphs stand inside the line box, a quarter of the size clear of its top and foot.
    const slack = parseFloat(own.fontSize) * 0.25;
    for (const n of words(e)) {
      const g = document.createRange();
      g.selectNodeContents(n);
      for (const q of g.getClientRects()) {
        if (q.width < 2 || q.height < 2) continue;
        const v = { l: q.left, t: q.top, r: q.right, b: q.bottom };
        let gone = false;
        for (const k of clip) {
          // A box folded to nothing hides its words on purpose, and what is scrolled away can be scrolled back.
          if (k.r - k.l < 2 || k.b - k.t < 2 || (k.sx && (v.r <= k.l + 1 || v.l >= k.r - 1)) || (k.sy && (v.b <= k.t + 1 || v.t >= k.b - 1))) { gone = true; break; }
          const side = k.x && !k.sx && !k.soft.x && (v.r > k.r + 1.5 || v.l < k.l - 1.5);
          const tall = k.y && !k.sy && !k.soft.y && (v.b > k.b + slack || v.t < k.t - slack);
          if (side || tall) { cutWords.push(say(e) + ' is cut by ' + (k.p === e ? 'its own box' : cls(k.p)) + (side ? ' at its side' : ' at its ' + (v.b > k.b + slack ? 'foot' : 'top'))); gone = true; break; }
          if (k.x) { v.l = Math.max(v.l, k.l); v.r = Math.min(v.r, k.r); }
          if (k.y) { v.t = Math.max(v.t, k.t); v.b = Math.min(v.b, k.b); }
        }
        if (!gone && v.r - v.l > 2 && v.b - v.t > 2) { const pad = (v.b - v.t) * 0.2; lines.push({ e, l: v.l, r: v.r, t: v.t + pad, b: v.b - pad }); }
      }
    }
  }
  const icons = [];
  for (const e of root.querySelectorAll('svg')) {
    const b = e.getBoundingClientRect();
    if (b.width > 40 || b.height > 40 || !shown(e) || e.closest('.rib, .rib-line, .watt, .watt-wrap, .shell-sky')) continue;
    const v = { e, l: b.left, r: b.right, t: b.top, b: b.bottom };
    for (const k of cuts(e)) { if (k.x) { v.l = Math.max(v.l, k.l); v.r = Math.min(v.r, k.r); } if (k.y) { v.t = Math.max(v.t, k.t); v.b = Math.min(v.b, k.b); } }
    // The drawing stands about an eighth inside its box.
    const pad = b.width / 8;
    if (v.r - v.l > 2 * pad + 2 && v.b - v.t > 2 * pad + 2) icons.push({ e, l: v.l + pad, r: v.r - pad, t: v.t + pad, b: v.b - pad });
  }
  const run = [];
  const meets = (a, b) => {
    if (a.e === b.e || a.l >= b.r - 2 || b.l >= a.r - 2 || a.t >= b.b - 1 || b.t >= a.b - 1) return false;
    // Something open over the page covers words on purpose.
    const top = document.elementFromPoint((Math.max(a.l, b.l) + Math.min(a.r, b.r)) / 2, (Math.max(a.t, b.t) + Math.min(a.b, b.b)) / 2);
    const at = (n) => top && (n.contains(top) || top.contains(n));
    if (top && !at(a.e) && !at(b.e)) return false;
    const up = top && !at(a.e) ? b.e : a.e, down = up === a.e ? b.e : a.e;
    for (let n = up; n && !n.contains(down); n = n.parentElement) { const c = getComputedStyle(n).backgroundColor.match(/[\d.]+/g) || []; if (c.length === 3 || Number(c[3]) > 0.8) return false; }
    return true;
  };
  for (let i = 0; i < lines.length; i++) {
    for (let j = i + 1; j < lines.length; j++) if (meets(lines[i], lines[j])) run.push(say(lines[i].e) + ' runs into ' + say(lines[j].e));
    for (const s of icons) if (meets(lines[i], s)) run.push(say(lines[i].e) + ' runs into the icon of ' + cls(s.e.parentElement));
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
    return hit && w > 0 ? w + o : null;
  };
  // How far a box runs past a cutting edge, and how far a corner of it stands outside the curve there.
  const pastSide = (b, k, x, y) => Math.max(x ? Math.max(k.l - b.l, b.r - k.r) : 0, y ? Math.max(k.t - b.t, b.b - k.b) : 0);
  const pastCurve = (b, radii, k, drawn) => {
    let by = 0;
    if (!k.x || !k.y) return by;
    for (let i = 0; i < 4; i++) {
      const [R, S] = k.radii[i];
      if (!drawn[i] || R <= 0 || S <= 0) continue;
      const left = i === 0 || i === 3, up = i < 2;
      const [r, s] = radii[i];
      for (let a = 0; a <= 90; a += 5) {
        const c = r * (1 - Math.cos((a * Math.PI) / 180)), d = s * (1 - Math.sin((a * Math.PI) / 180));
        const x = R - ((left ? b.l - k.l : k.r - b.r) + c), y = S - ((up ? b.t - k.t : k.b - b.b) + d);
        if (x > 0 && y > 0) by = Math.max(by, (Math.hypot(x / R, y / S) - 1) * Math.min(R, S));
      }
    }
    return by;
  };
  const clear = (v) => /, 0\)$|transparent/.test(v);
  const cutBoxes = [];
  for (const e of all) {
    const c = getComputedStyle(e);
    const edge = ['Top', 'Right', 'Bottom', 'Left'].map((n) => parseFloat(c['border' + n + 'Width']) > 0 && c['border' + n + 'Style'] !== 'none' && !clear(c['border' + n + 'Color']));
    const q = e.getBoundingClientRect();
    const radii = corners(c, q);
    const filled = !clear(c.backgroundColor);
    const lined = edge[0];
    const round = filled && radii.some((r) => r[0] > 0);
    const key = e.matches('button, input, textarea, select, a[href], [tabindex="0"]') && !e.disabled;
    if (!lined && !round && !key) continue;
    if (q.width < 8 || q.height < 8) continue;
    // A square fill with no line, such as a picture, is meant to take the curve of its card; a line or a rounded fill is not.
    const drawn = [0, 1, 2, 3].map((i) => (edge[i < 2 ? 0 : 2] && edge[i === 1 || i === 2 ? 1 : 3]) || (filled && radii[i][0] > 0));
    const g = key ? ring(e) : null;
    const b = { l: q.left, t: q.top, r: q.right, b: q.bottom };
    for (const k of cuts(e)) {
      // In a box that scrolls, look at the thing where the box can best show it: as near the middle as the ends allow.
      const bring = (lo, hi, a, z, s, max) => Math.min(s, Math.max(s - max, (a + z) / 2 - (lo + hi) / 2));
      if (k.sx) { const d = bring(b.l, b.r, k.l, k.r, k.p.scrollLeft, k.maxX); b.l += d; b.r += d; }
      if (k.sy) { const d = bring(b.t, b.b, k.t, k.b, k.p.scrollTop, k.maxY); b.t += d; b.b += d; }
      const fade = fades(e.parentElement, k);
      const x = k.x && (k.sx ? b.r - b.l <= k.r - k.l : !fade.x);
      const y = k.y && (k.sy ? b.b - b.t <= k.b - k.t : !fade.y);
      if (lined || round) {
        const by = pastSide(b, k, x, y);
        if (by > 0.6) { cutBoxes.push(cls(e) + ' ' + say(e) + ' runs ' + r1(by) + ' px past ' + cls(k.p) + ', which cuts it'); break; }
        const off = x && y ? pastCurve(b, radii, k, drawn) : 0;
        if (off > 0.6) { cutBoxes.push('a corner of ' + cls(e) + ' ' + say(e) + ' is cut ' + r1(off) + ' px by the round corner of ' + cls(k.p)); break; }
      }
      if (g === null) continue;
      const o = { l: b.l - g, t: b.t - g, r: b.r + g, b: b.b + g };
      const by = Math.max(pastSide(o, k, x, y), x && y ? pastCurve(o, radii.map(([r, s]) => [r > 0 ? Math.max(0, r + g) : 0, s > 0 ? Math.max(0, s + g) : 0]), k, [true, true, true, true]) : 0);
      if (by > 0.6) { cutBoxes.push('the focus ring of ' + cls(e) + ' ' + say(e) + ' is cut ' + r1(by) + ' px by ' + cls(k.p)); break; }
    }
  }
  const uniq = (a) => [...new Set(a)];
  return { found: true, tools: !!over, showing, loose, columns, cards: cards.map(({ e, ...c }) => c), heads, cutWords: uniq(cutWords), run: uniq(run), cutBoxes: uniq(cutBoxes) };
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
    faults: (m, tab, state) => {
      const out = [];
      const there = [...m.columns, ...m.cards].map((c) => c.name);
      for (const n of FIRST[state]) if (!there.includes(n)) out.push(`${n} is missing from the first row`);
      for (const c of m.columns) if (!near(c.t, COLUMN_TOP)) out.push(`the column ${c.name} starts at y ${c.t}, not ${COLUMN_TOP}`);
      for (const c of m.cards) if (!near(c.t, CARD_TOP)) out.push(`the first card ${c.name} starts at y ${c.t}, not ${CARD_TOP}`);
      const full = m.cards.filter((c) => /meet-|shelf-(captures|side)|oa2-(comments|livenotes)/.test(c.name));
      for (const c of full.slice(1)) if (!near(c.b, full[0].b)) out.push(`the card ${c.name} ends at y ${c.b} and ${full[0].name} beside it at y ${full[0].b}`);
      return out;
    },
  },
  gaps: {
    ok: `gaps between cards are among ${GAPS.join(', ')} px`,
    faults: (m) => {
      const out = [];
      // No two may touch or overlap, frames of columns too, unless one stands under the other or is a column that holds it. A card that covers another card is a fault.
      const holds = (o, c) => m.columns.includes(o) && o.l <= c.l + 0.5 && o.r >= c.r - 0.5 && o.t <= c.t + 0.5 && o.b >= c.b - 0.5;
      const every = [...m.columns, ...m.cards].sort((a, b) => a.l - b.l);
      every.forEach((a, i) => {
        for (const b of every.slice(i + 1)) {
          const lap = Math.round((a.r - b.l) * 10) / 10;
          if (lap < 0 || a.t >= b.b || b.t >= a.b || holds(a, b) || holds(b, a)) continue;
          out.push(lap > 0 ? `${a.name} lies ${lap} px over ${b.name}` : `${a.name} touches ${b.name}`);
        }
      });
      // For the distance to the next one, a column that holds a card gives way to it.
      const row = every.filter((o) => !m.columns.includes(o) || !m.cards.some((c) => o.l <= c.l + 0.5 && o.r >= c.r - 0.5));
      for (let i = 1; i < row.length; i++) {
        const [a, b] = [row[i - 1], row[i]];
        const gap = Math.round((b.l - a.r) * 10) / 10;
        if (gap > 0 && !GAPS.some((g) => near(g, gap))) out.push(`${a.name} and ${b.name} stand ${gap} px apart`);
      }
      return out;
    },
  },
  heads: {
    ok: 'card headings share one line and one distance from their card',
    faults: (m) => {
      const out = m.heads.filter((h) => h.none).map((h) => `${h.card} shows no heading`);
      const [f, ...rest] = m.heads.filter((h) => !h.none);
      for (const h of rest) {
        if (!near(h.base, f.base, 1.5)) out.push(`the heading of ${h.card} stands on y ${h.base} and that of ${f.card} on y ${f.base}`);
        if (!near(h.left, f.left, 1.5)) out.push(`the heading of ${h.card} starts ${h.left} px into its card and that of ${f.card} ${f.left} px`);
      }
      return out;
    },
  },
  words: { ok: 'no words are cut without an ellipsis or a fade, or run into others', faults: (m) => [...m.cutWords, ...m.run] },
  state: {
    ok: 'the page shows this state and no other of its tab',
    faults: (m, tab, state) => [
      ...(m.showing.includes(state) ? [] : [`nothing on the page says it is "${state}"`]),
      ...TABS[tab].filter((n) => n !== state && m.showing.includes(n)).map((n) => `the page shows "${n}"`),
    ],
  },
  cuts: { ok: 'no corner, border or focus ring is cut by the box around it', faults: (m) => m.cutBoxes },
};

const rule = (key) => (variant, results, emit) => {
  const tab = tabOf(variant);
  if (!tab) return false;
  const m = results.pageLayout;
  if (!m || !m.found) { emit(`  FAIL page layout, ${key}: the page is not there`); return true; }
  if ((tab === 'tools') !== m.tools) { emit(`  FAIL page layout, ${key}: the Tools drawer is ${m.tools ? 'open' : 'closed'}`); return true; }
  const faults = ASKS[key].faults(m, tab, variant.name.slice(P.length)).filter((f) => !STANDS.some((s) => s.line.test(f)));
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
      'page-card-foot': { css: '.shelf-side { height: 470px !important; align-self: start !important; }', expect: /^ *FAIL page layout, row: the card \.shelf-side ends at y [\d.]+ and \.shelf-captures beside it/m, appliesTo: on('Shelf, typical') },
      'page-gap': { css: '.shelf-centre { gap: 27px !important; }', expect: /^ *FAIL page layout, gaps: \.shelf-captures and \.shelf-side stand 27 px apart/m, appliesTo: on('Shelf, typical') },
      'page-heading-line': { css: '.shelf-side { padding-top: 26px !important; }', expect: /^ *FAIL page layout, heads: the heading of \.shelf-side stands on y /m, appliesTo: on('Shelf, typical') },
      'page-heading-low': { css: '.shelf-side { padding-top: 60px !important; }', expect: /^ *FAIL page layout, heads: the heading of \.shelf-side stands on y /m, appliesTo: on('Shelf, typical') },
      'page-heading-none': { css: '.shelf-side * { visibility: hidden !important; }', expect: /^ *FAIL page layout, heads: \.shelf-side shows no heading/m, appliesTo: on('Shelf, typical') },
      'page-heading-side': { css: '.shelf-side { padding-left: 34px !important; }', expect: /^ *FAIL page layout, heads: the heading of \.shelf-side starts /m, appliesTo: on('Shelf, typical') },
      'page-word-cut': { css: '.tasks .task-title { text-overflow: clip !important; }', expect: /^ *FAIL page layout, words: "[^"]*" is cut by /m, appliesTo: on('Work, busy with long words') },
      'page-word-run': { css: '.tb-hd .tb-tot { margin: 0 auto 0 -40px !important; }', expect: /^ *FAIL page layout, words: "[^"]*" runs into "/m, appliesTo: on('Tasks, typical') },
      'page-corner-cut': { css: '.tasks { overflow: hidden !important; } .tasks .task-row { margin-left: -6px !important; border: 1px solid #fff !important; }', expect: /^ *FAIL page layout, cuts: \.tk3 "[^"]*" runs [\d.]+ px past \.tasks[\w-]*, which cuts it/m, appliesTo: on('Work, typical') },
      'page-corner-round': { css: '.shelf-captures { overflow: hidden !important; padding-left: 0 !important; padding-bottom: 0 !important; } .cap-hero { border: 1px solid #fff !important; border-radius: 0 !important; }', expect: /^ *FAIL page layout, cuts: a corner of \.cap-hero "[^"]*" is cut [\d.]+ px by the round corner of \.shelf-card/m, appliesTo: on('Shelf, typical') },
      'page-card-dropped': { css: '.shelf-side { margin-top: 50px !important; }', expect: /^ *FAIL page layout, row: the first card \.shelf-side starts at y 74, not 24/m, appliesTo: on('Shelf, typical') },
      'page-card-missing': { css: '.shelf-side { display: none !important; }', expect: /^ *FAIL page layout, row: \.shelf-side is missing from the first row/m, appliesTo: on('Shelf, typical') },
      'page-card-over': { css: '.shelf-side { margin-left: -50px !important; }', expect: /^ *FAIL page layout, gaps: \.shelf-captures lies [\d.]+ px over \.shelf-side/m, appliesTo: on('Shelf, typical') },
      'page-card-covers': { css: '.shelf-side { position: relative !important; left: -900px !important; width: 1300px !important; }', expect: /^ *FAIL page layout, gaps: \.shelf-side lies [\d.]+ px over \.shelf-captures/m, appliesTo: on('Shelf, typical') },
      'page-card-over-column': { css: '.right-wing > .tasks { margin-left: -40px !important; }', expect: /^ *FAIL page layout, gaps: \.lanes lies [\d.]+ px over \.tasks/m, appliesTo: on('Work, typical') },
      'page-line-hidden': { css: '.oa2-livenotes li { height: 26px !important; min-height: 0 !important; overflow: hidden !important; }', expect: /^ *FAIL page layout, words: "[^"]*" is cut by [^\n]* at its foot/m, appliesTo: on('On Air, live') },
      'page-word-icon': { css: '.fy-li > svg { margin-right: -40px !important; }', expect: /^ *FAIL page layout, words: "[^"]*" runs into the icon of /m, appliesTo: on('Shelf, typical') },
      'page-ring-side': { css: '.tools-body { margin: 0 !important; padding: 0 !important; }', expect: /^ *FAIL page layout, cuts: the focus ring of [^\n]* px by \.tools-body/m, appliesTo: on('Tools, Display') },
      'page-ring-side-faded': { css: '.tools-body { margin: 0 !important; padding: 0 !important; mask-image: linear-gradient(#000 80%, transparent) !important; }', expect: /^ *FAIL page layout, cuts: the focus ring of [^\n]* px by \.tools-body/m, appliesTo: on('Tools, Display') },
      'page-state-off': { query: '&captures=empty', expect: /^ *FAIL page layout, state: nothing on the page says it is "Shelf, typical"[^]*the page shows "Shelf, empty captures"/m, appliesTo: on('Shelf, typical') },
      'page-ring-cut': { css: '.shelf-keys { overflow: hidden !important; }', expect: /^ *FAIL page layout, cuts: the focus ring of /m, appliesTo: on('Shelf, typical') },
    },
  },
};
