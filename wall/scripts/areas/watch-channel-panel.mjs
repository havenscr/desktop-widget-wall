// A channel in the big panel (approved mockup 2c): opened from the channel page in the Watch card, it has its own bar (Back, a
// search of the channel, the order, the view), the channel and its playlists on the left, and its videos in the Library's place.
// Fit variants for the three views, a picked playlist, the longest names, fifty playlists, no playlists, a hidden subscriber count,
// one and no videos, words over the videos and over a playlist, more than 500, the rest still being read, uploads that cannot be read, and no lengths; one browser measurement
// and a deliberate break for each rule. Everything this area needs lives here.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&youtube=in&wlist=three&wlook=sky';
const NAME = (n) => `Watch channel panel, ${n}`;
const OPEN = '.wsc-open >> .wsc-open >> .wsc-open >> .w-card .w-openlib';
const pick = (n) => `.chp .lib-r:nth-of-type(${n})`;
const order = (n) => `.chp .w-sortchip >> .w-sortcol [role="option"]:nth-child(${n})`;
const words = (w) => `type:.chp .lib-filter=${w}`;
/** State of the mock channel, steps after opening, and what must show (the picked playlist holds 24, two of them private or removed). */
const STATES = {
  large: { want: { view: 'large', lists: 6, count: '340' } },
  small: { then: '.chp .w-modecell:nth-child(2)', want: { view: 'small', lists: 6, count: '340' } },
  list: { then: '.chp .w-modecell:nth-child(1)', want: { view: 'list', lists: 6, count: '340' } },
  playlist: { then: pick(2), want: { view: 'large', lists: 6, head: true, videos: 22 } },
  'playlist in the list view': { then: `${pick(2)} >> .chp .w-modecell:nth-child(1)`, want: { view: 'list', lists: 6, head: true, videos: 22 } },
  'the longest names': { page: 'longname', want: { view: 'large', lists: 6, count: '12K', cut: true } },
  'a playlist with the longest name': { page: 'longname', then: pick(2), want: { view: 'large', lists: 6, head: true, videos: 22, cut: true } },
  'fifty playlists': { page: 'manylists', want: { view: 'large', lists: 50, count: '340' } },
  'no playlists': { page: 'noplaylists', want: { view: 'large', lists: 0, count: '340' } },
  'no subscriber count': { page: 'hidden', want: { view: 'large', lists: 6, count: '340', facts: '' } },
  'one video': { page: 'one', want: { view: 'large', lists: 6, count: '1', videos: 1 } },
  'no videos': { page: 'empty', want: { view: '', lists: 6, count: '0', videos: 0 } },
  // The one chip left is the video YouTube keeps to itself.
  'no lengths': { page: 'nolength', want: { view: 'large', lists: 6, count: '340', chips: 1 } },
  'uploads that cannot be read': { page: 'nouploads', want: { view: 'large', lists: 6, count: '15', videos: 15 } },
  'another order while the rest is read': { page: 'reading', then: order(3), want: { view: 'large', lists: 6, count: '340', line: 'Reading 48 of 340' } },
  'more than 500': { page: 'huge', then: order(3), want: { view: 'large', lists: 6, count: '640', line: 'Of the newest 500' } },
  'words over the videos': { then: words('harbor'), want: { view: 'large', lists: 6, count: '338', line: /^\d+ of all 338 videos$/ } },
  'words that match nothing': { then: words('zebra'), want: { view: '', lists: 6, count: '338', videos: 0, line: 'No match in all 338 videos' } },
  'words over a playlist with the longest name': { page: 'longname', then: `${pick(2)} >> ${words('zebra')}`, want: { view: '', lists: 6, head: true, videos: 0, cut: true, sub: 'No match in all 22 videos' } },
};
const WANT = Object.fromEntries(Object.entries(STATES).map(([n, s]) => [NAME(n), s.want]));
const is = (n) => (v) => v.name === NAME(n);

/**
 * Runs in the page (it references nothing outside its own body). The panel's parts at the Library's places, in px from its
 * corner; the left side's rows inside the rail and clear of each other; the videos four or two to a row, of equal height, inside
 * their box and clear of the bar; every button 32 px each way, none inside another; text 16 px or more; nothing cut without dots.
 */
function measurePanel() {
  const fails = [];
  const lib = document.querySelector('.lib');
  const chp = lib && lib.querySelector('.chp');
  if (!chp) return { open: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const o = lib.getBoundingClientRect();
  const at = (e) => { const b = e.getBoundingClientRect(); return { l: b.left - o.left, t: b.top - o.top, r: b.right - o.left, b: b.bottom - o.top, w: b.width, h: b.height }; };
  const over = (a, b) => Math.min(a.r, b.r) - Math.max(a.l, b.l) > 0.5 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 0.5;
  const head = !!chp.querySelector('.chp-head');
  const line = chp.querySelector('.wcp-line');
  // The panel's box has a 1 px edge, so its own places start 1 px in.
  const spots = [['.chp-back', 23, 15, 0, 44], ['.lib-field', 263, 15, 500, 44], ['.lib-mode .w-modes', 935, 21, 122, 32], ['.chp-body', 263, head ? 129 : line ? 107 : 75, 936, 0]];
  for (const [sel, l, t, w, h] of spots) {
    const e = chp.querySelector(sel);
    if (!e) { fails.push('no ' + sel); continue; }
    const b = at(e);
    if (Math.abs(b.l - l) > 1.5 || Math.abs(b.t - t) > 1.5 || (w && Math.abs(b.w - w) > 1.5) || (h && Math.abs(b.h - h) > 1.5)) fails.push('the ' + sel + ' is at ' + r0(b.l) + ', ' + r0(b.t) + ', ' + r0(b.w) + ' by ' + r0(b.h) + ' (' + [l, t, w, h].join(', ') + ')');
  }
  const bar = ['.chp-back', '.lib-field', '.lib-sort', '.lib-mode'].map((s) => chp.querySelector(s)).concat(lib.querySelector('.lib-close')).filter(Boolean).map(at);
  if (bar.length !== 5) fails.push('the bar misses a part');
  if (bar.some((a, i) => bar.some((b, j) => j > i && over(a, b)))) fails.push('two parts of the bar cover each other');
  const close = lib.querySelector('.lib-close');
  if (close) {
    const b = close.getBoundingClientRect();
    if (!close.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2))) fails.push('the close button is covered');
  }
  const rail = chp.querySelector('.lib-rail');
  const railBox = at(rail);
  const parts = [...rail.children].map((e) => [e, at(e)]);
  for (const [e, b] of parts) if (b.l < railBox.l - 0.5 || b.r > railBox.r + 0.5) { fails.push('a part of the left side sticks out (' + e.className + ')'); break; }
  if (parts.some(([, b], i) => i > 0 && over(parts[i - 1][1], b))) fails.push('two rows of the left side cover each other');
  if (rail.scrollHeight > rail.clientHeight + 1 && !rail.hasAttribute('data-more')) fails.push('the left side scrolls without its fade');
  const cardParts = [...chp.querySelectorAll('.chp-card > *')].map(at);
  if (cardParts.some((b, i) => i > 0 && b.t < cardParts[i - 1].b - 0.5)) fails.push('the parts of the channel\'s card cover each other');
  for (const e of rail.querySelectorAll('.lib-r')) {
    const n = e.querySelector('.lib-rname');
    const c = e.querySelector('.lib-rn');
    if (over(at(n), at(c)) || c.scrollWidth > c.clientWidth + 1) { fails.push('a count covers its name'); break; }
    if (n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).textOverflow !== 'ellipsis') { fails.push('a playlist name is cut with no dots'); break; }
  }
  let cut = false;
  if (head) {
    const hs = [...chp.querySelectorAll('.chp-head > *')].map(at);
    if (hs.some((a, i) => i > 0 && a.l < hs[i - 1].r + 4) || hs.at(-1).r > 1200.5) fails.push('the line over a playlist does not fit');
    const n = chp.querySelector('.chp-lname');
    if (n.scrollHeight > n.clientHeight + 1) fails.push('the playlist name over the videos is clipped');
    cut = n.scrollWidth > n.clientWidth + 1;
  }
  if (line) {
    const b = at(line);
    if (over(b, at(chp.querySelector('.chp-body'))) || over(b, bar[1])) fails.push('the line over the videos covers something');
  }
  const body = at(chp.querySelector('.chp-body'));
  if (body.b > o.height + 0.5) fails.push('the videos run out of the panel');
  const list = chp.querySelector('.wcp-list');
  const view = list ? (list.className.match(/m-(\w+)/) || [])[1] : '';
  const tiles = list ? [...list.children] : [];
  if (list && getComputedStyle(list).listStyleType !== 'none') fails.push('the videos show list numbers');
  const boxes = tiles.map(at);
  const across = view === 'large' ? 4 : 2;
  for (let i = 0; i < boxes.length; i += across) {
    const rowOf = boxes.slice(i, i + across);
    if (rowOf.some((b) => Math.abs(b.t - rowOf[0].t) > 0.5 || Math.abs(b.h - rowOf[0].h) > 0.5)) { fails.push('the videos of a row are not of one height, ' + across + ' to a row'); break; }
    if (rowOf.some((b) => b.l < body.l - 0.5 || b.r > body.r + 0.5)) { fails.push('a video sticks out of its box'); break; }
  }
  if (boxes[0] && Math.abs(boxes[0].t - body.t) > 1) fails.push('the videos start ' + r0(boxes[0].t - body.t) + ' px down their box');
  for (const e of tiles.slice(0, 60)) {
    const t = e.querySelector('.wcp-title');
    cut = cut || t.scrollHeight > t.clientHeight + 1 || t.scrollWidth > t.clientWidth + 1;
    const mine = [...e.querySelectorAll('.wcp-title, .wcp-meta, .wcp-len')].map(at);
    if (mine.some((a, i) => mine.some((b, j) => j > i && over(a, b)))) { fails.push('the words of a video cover each other'); break; }
    if (view === 'large') {
      const p = at(e.querySelector('.wcp-thumb'));
      if (Math.abs(p.w / p.h - 16 / 9) > 0.02) { fails.push('a picture is not 16 by 9 (' + r0(p.w) + ' by ' + r0(p.h) + ')'); break; }
    }
  }
  for (const e of chp.querySelectorAll('button')) {
    const b = at(e);
    if (b.w === 0) continue;
    if (b.w < 31.5 || b.h < (e.closest('.w-modes') ? 29.5 : 31.5)) { fails.push('a button is ' + r0(b.w) + ' by ' + r0(b.h) + ' (' + e.className + ')'); break; }
  }
  if (chp.querySelector('button button')) fails.push('a button sits inside a button');
  for (const e of chp.querySelectorAll('*')) {
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + e.className); break; }
  }
  const text = (s) => chp.querySelector(s)?.textContent || '';
  return { open: true, view, head, cut, line: line ? line.textContent : '', sub: text('.chp-lsub'), facts: text('.chp-card .wcp-facts'), back: text('.chp-back'), count: text('.lib-r .lib-rn'), lists: rail.querySelectorAll('.lib-r').length - 1, label: !!rail.querySelector('.lib-rlab'), videos: tiles.length, chips: chp.querySelectorAll('.wcp-chip').length, fails };
}

const HEAD = 'FAIL watch channel panel: ';
const brk = (name, css, says) => ({ css, expect: new RegExp(`^ *${HEAD}${says}`, 'm'), appliesTo: is(name) });

export default {
  name: 'watch-channel-panel',
  fit: {
    // Steps after the opening come later than the usual moment of measuring, so those variants are measured at 5.5 s (`late`).
    variants: Object.entries(STATES).map(([n, s]) => ({
      name: NAME(n),
      q: `?${BASE}&wpaste=${encodeURIComponent('lofi beats')}&wchanpage=${s.page ?? 'ok'}${s.then ? '&late=1' : ''}`,
      checks: ['.lib'],
      click: s.then ? `${OPEN} >> ${s.then}` : OPEN,
    })),
    measurements: { channelPanel: measurePanel },
    rules: {
      channelPanel: (variant, results, emit) => {
        const want = WANT[variant.name];
        const m = results.channelPanel;
        if (!want || !m) return false;
        const fails = (m.fails || []).slice();
        if (!m.open) fails.push('the channel did not open in the panel');
        else {
          for (const [k, v] of Object.entries({ back: 'Results', line: '', head: false, ...want })) {
            if (k === 'cut' ? !m.cut : v instanceof RegExp ? !v.test(m[k]) : m[k] !== v) fails.push(`the ${k} is "${m[k]}" ("${v}")`);
          }
          if (m.label !== want.lists > 0) fails.push('the PLAYLISTS heading does not go with the playlists');
        }
        for (const f of fails) emit(`  ${HEAD}${f}`);
        if (fails.length) return true;
        emit(`  ok   watch channel panel: bar, left side (${m.lists} playlists) and ${m.videos} videos in place, view ${m.view || 'none'}; nothing covered or cut without dots; buttons 32 px or more, text 16 px or more`);
        return false;
      },
    },
    breaks: {
      'chpanel-back-moved': brk('large', '.chp-back { left: 60px !important; }', 'the \\.chp-back is at'),
      'chpanel-body-moved': brk('playlist', '.lib .chp-body.headed { top: 74px !important; }', 'the \\.chp-body is at'),
      'chpanel-bar-covered': brk('large', '.chp .lib-sort { left: 700px !important; }', 'two parts of the bar cover each other'),
      'chpanel-close-covered': brk('large', '.lib > .chp { pointer-events: auto !important; z-index: 9 !important; }', 'the close button is covered'),
      'chpanel-rail-out': brk('fifty playlists', '.chp .lib-r { width: 260px !important; }', 'a part of the left side sticks out'),
      'chpanel-rail-covered': brk('large', '.chp .lib-r { margin-top: -8px !important; }', 'two rows of the left side cover each other'),
      'chpanel-card-covered': brk('the longest names', '.chp-card .wcp-facts { margin-top: -12px !important; }', "the parts of the channel's card cover each other"),
      'chpanel-name-no-dots': brk('the longest names', '.lib-rname.one { text-overflow: clip !important; }', 'a playlist name is cut with no dots'),
      'chpanel-head-out': brk('a playlist with the longest name', '.chp-lname { flex: none !important; }', 'the line over a playlist does not fit'),
      'chpanel-line-covered': brk('more than 500', '.chp > .wcp-line { top: 100px !important; }', 'the line over the videos covers something'),
      'chpanel-body-out': brk('large', '.lib .chp-body { height: 700px !important; }', 'the videos run out of the panel'),
      'chpanel-numbers': brk('large', '.wcp-list { list-style: decimal !important; }', 'the videos show list numbers'),
      'chpanel-three-across': brk('large', '.lib .chp .wcp-list { grid-template-columns: repeat(3, 1fr) !important; }', 'the videos of a row are not of one height'),
      'chpanel-tile-out': brk('small', '.chp .wcp-item { width: 500px !important; }', 'a video sticks out of its box'),
      'chpanel-gap-above': brk('large', '.chp .wcp-list { margin-top: 22px !important; }', 'the videos start [\\d.]+ px down their box'),
      'chpanel-words-covered': brk('list', '.chp .wcp-meta { margin-left: -60px !important; }', 'the words of a video cover each other'),
      'chpanel-picture-shape': brk('large', '.chp .wcp-thumb { aspect-ratio: auto !important; height: 90px !important; }', 'a picture is not 16 by 9'),
      'chpanel-small-button': brk('playlist', '.chp-more { height: 24px !important; }', 'a button is'),
      'chpanel-small-text': brk('large', '.chp .wcp-meta { font-size: 13px !important; }', 'text under 16 px'),
      'chpanel-follow-covered': brk('no subscriber count', '.chp-card .wcp-follow { margin-top: -30px !important; }', "the parts of the channel's card cover each other"),
    },
  },
};
