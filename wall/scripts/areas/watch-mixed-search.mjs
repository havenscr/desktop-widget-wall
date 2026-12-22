// Mixed search results on the Watch card (approved mockup s-mixed): one search shows the channel it found (with Follow),
// up to two playlist tiles, and the videos under a VIDEOS heading, all in the card's scrolling column (the
// sort, picture size and wide button are in the card head). Fit variants for each mix of sections, Following, small pictures,
// the wide panel and the sort menu, with one
// browser measurement, its rule and a deliberate break for each check. Everything this area needs lives here.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&youtube=in&wlist=three&wlook=sky';
const Q = (extra = '') => `?${BASE}&wpaste=${encodeURIComponent('lofi beats')}${extra}`;
const FULL = 'Watch mixed, full';
const NOCHANNEL = 'Watch mixed, no channel';
const NOLISTS = 'Watch mixed, no playlists';
const ONLY = 'Watch mixed, videos only';
const FOLLOWING = 'Watch mixed, following';
const SMALL = 'Watch mixed, small pictures';
const WIDE = 'Watch mixed, wide';
const WIDENOLISTS = 'Watch mixed, wide, no playlists';
const SORT = 'Watch mixed, sort menu open';
const TIPF = 'Watch mixed, Follow tip';
const TIPL = 'Watch mixed, playlist tip';
/** What each variant must show: the channel card, the count of playlist tiles, the view, Follow's text, the sort menu. */
const WANT = {
  [FULL]: { channel: true, tiles: 2, view: 'large', follow: 'Follow' },
  [NOCHANNEL]: { channel: false, tiles: 2, view: 'large' },
  [NOLISTS]: { channel: true, tiles: 0, view: 'large', follow: 'Follow' },
  [ONLY]: { channel: false, tiles: 0, view: 'large' },
  [FOLLOWING]: { channel: true, tiles: 2, view: 'large', follow: 'Following' },
  [SMALL]: { channel: true, tiles: 2, view: 'small', follow: 'Follow' },
  [WIDE]: { channel: true, tiles: 2, view: 'large', follow: 'Follow', wide: true },
  [WIDENOLISTS]: { channel: true, tiles: 0, view: 'large', follow: 'Follow', wide: true },
  [SORT]: { channel: true, tiles: 2, view: 'large', menu: true },
  [TIPF]: { channel: true, tiles: 2, view: 'large', follow: 'Follow', tip: true },
  [TIPL]: { channel: true, tiles: 2, view: 'large', follow: 'Follow', tip: true },
};
// The results draw a moment after the page is up (later under load) and fit-check has no wait step, so each click is
// sent three times, 300 ms apart; a toggle's selector stops matching once it has worked, so a later send finds nothing.
const variant = (name, extra = '', click) => ({ name, q: Q(extra), checks: ['.w-card'], ...(click ? { click } : {}) });

/**
 * Runs in the page (it references nothing outside its own body). The Watch card while mixed results show: the tall card
 * (630 px); the scroll column (494 by 430 inside its padding, 787 on the wide panel) holding the channel card, the PLAYLISTS tiles and the
 * VIDEOS section, none of which sticks out of it; two tile columns with 100 px covers; the channel name and its counts
 * clear of Follow, the counts on two lines at most; every button 32 px each way (the plus forced visible); Follow and the
 * back button labels 10 px inside their edges; no button inside a button; all text 16 px or more; an open sort menu
 * inside the card; on the wide panel the YouTube Music tiles and the playlists side by side and level, or four music tiles across
 * with no playlists; an open hover card (Follow, a playlist tile) clear of the card.
 */
function measureMixed() {
  const fails = [];
  const card = document.querySelector('.w-card');
  const ws = card && card.querySelector('.ws');
  if (!card || !ws) return { ws: false, fails };
  // The card's bottom padding eases to its place as the results open (240 ms); on a slow computer the ease can still run here.
  for (const a of card.getAnimations()) a.finish();
  const r0 = (n) => Math.round(n * 10) / 10;
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName).split(' ')[0];
  const content = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
  const c = card.getBoundingClientRect();
  if (Math.abs(c.height - 630) > 1.5) fails.push('the card is ' + r0(c.height) + ' px tall (630)');
  const sc = ws.querySelector('.ws-scroll');
  if (!sc) return { ws: true, fails: fails.concat('the results hold no scroll') };
  const s = sc.getBoundingClientRect();
  const scs = getComputedStyle(sc);
  const inL = s.left + parseFloat(scs.paddingLeft);
  const inR = s.right - parseFloat(scs.paddingRight);
  const wide = card.classList.contains('wide');
  const inner = wide ? 787 : 494;
  if (Math.abs(inR - inL - inner) > 2 || Math.abs(s.height - 430) > 2) fails.push('the scroll is ' + r0(inR - inL) + ' by ' + r0(s.height) + ' (' + inner + ' by 430)');
  if (wide) {
    const covers = [...ws.querySelectorAll('.ws-shelves .wsp-thumb')].map((e) => e.getBoundingClientRect());
    if (covers.length && Math.max(...covers.map((b) => b.top)) - Math.min(...covers.map((b) => b.top)) > 0.5) fails.push('the music and playlist tiles are not level');
    if (new Set(covers.map((b) => Math.round(b.left))).size !== 4) fails.push('the music and playlist row has ' + new Set(covers.map((b) => Math.round(b.left))).size + ' columns (4)');
  }
  for (const e of ws.querySelectorAll('.wsc, .ws-sec, .ws-head, .wsp-item:not(.ytm-item), .ws-item')) {
    const b = e.getBoundingClientRect();
    if (b.width && (b.left < inL - 0.5 || b.right > inR + 0.5)) { fails.push(name(e) + ' sticks out of the scroll (' + r0(b.left - inL) + ' to ' + r0(b.right - inL) + ' in ' + inner + ')'); break; }
  }
  const tiles = [...ws.querySelectorAll('.wsp-item:not(.ytm-item)')];
  if (tiles.length > 2) fails.push(tiles.length + ' playlist tiles show (2 at most)');
  if (tiles.length === 2) {
    const lefts = new Set(tiles.map((t) => Math.round(t.getBoundingClientRect().left)));
    if (lefts.size !== 2) fails.push('the playlists have ' + lefts.size + ' columns (2)');
  }
  for (const t of ws.querySelectorAll('.wsp-thumb')) { const b = t.getBoundingClientRect(); if (Math.abs(b.height - 100) > 1) { fails.push('a playlist cover is ' + r0(b.height) + ' px tall (100)'); break; } }
  const wsc = ws.querySelector('.wsc');
  const follow = ws.querySelector('.wsc-follow');
  if (wsc && follow) {
    const f = follow.getBoundingClientRect();
    for (const sel of ['.wsc-name', '.wsc-facts']) {
      const t = ws.querySelector(sel);
      if (t && t.getBoundingClientRect().right > f.left - 7.5) { fails.push('the channel ' + sel.slice(5) + ' runs into Follow (' + r0(f.left - t.getBoundingClientRect().right) + ' px, 8 at least)'); break; }
    }
    const facts = ws.querySelector('.wsc-facts');
    if (facts) {
      const lh = parseFloat(getComputedStyle(facts).lineHeight) || 20;
      const lines = Math.round(facts.scrollHeight / lh);
      if (lines > 2) fails.push('the channel line runs to ' + lines + ' lines (2 at most)');
    }
    const face = wsc.querySelector('.w-chpic, .w-chinit')?.getBoundingClientRect();
    if (!face || Math.abs(face.width - 56) > 1 || Math.abs(face.height - 56) > 1) fails.push('the channel face is ' + (face ? r0(face.width) + ' by ' + r0(face.height) : 'missing') + ' (56 by 56)');
  }
  const force = document.createElement('style');
  force.textContent = '.ws-item > .ws-add { opacity: 1 !important; }';
  document.head.appendChild(force);
  for (const e of ws.querySelectorAll('button')) {
    const b = e.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) continue;
    if (b.width < 31.5 || b.height < 31.5) { fails.push('control ' + name(e) + ' is ' + r0(b.width) + ' by ' + r0(b.height) + ' (32 at least)'); break; }
  }
  force.remove();
  for (const e of ws.querySelectorAll('.wsc-follow, .ws-back')) {
    const b = e.getBoundingClientRect(); const t = content(e);
    if (t.left - b.left < 9.5 || b.right - t.right < 9.5) { fails.push('the label of ' + name(e) + ' is ' + r0(Math.min(t.left - b.left, b.right - t.right)) + ' px from the button edge (10 at least)'); break; }
  }
  if (ws.querySelector('button button')) fails.push('a button sits inside a button');
  for (const e of ws.querySelectorAll('*')) {
    if ([...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99) { fails.push('text under 16 px in ' + name(e)); break; }
  }
  const menu = card.querySelector('.mu-sortmenu');
  if (menu) {
    const b = menu.getBoundingClientRect();
    if (b.left < c.left - 0.5 || b.right > c.right + 0.5 || b.top < c.top - 0.5 || b.bottom > c.bottom + 0.5) fails.push('the sort menu leaves the card (' + r0(b.top - c.top) + ' to ' + r0(b.bottom - c.top) + ' in ' + r0(c.height) + ')');
  }
  const tipEl = document.querySelector('.hover-tip');
  if (tipEl) {
    const t = tipEl.getBoundingClientRect();
    const over = Math.min(t.right, c.right) - Math.max(t.left, c.left) > 0.5 && Math.min(t.bottom, c.bottom) - Math.max(t.top, c.top) > 0.5;
    if (over) fails.push('the hover card covers the Watch card (' + r0(t.left - c.left) + ',' + r0(t.top - c.top) + ' to ' + r0(t.right - c.left) + ',' + r0(t.bottom - c.top) + ')');
  }
  return {
    tip: !!tipEl,
    ws: true,
    channel: !!wsc && wsc.getBoundingClientRect().height > 0,
    tiles: tiles.length,
    view: ws.querySelector('.ws-grid.small') ? 'small' : ws.querySelector('.ws-grid.large') ? 'large' : '',
    wide,
    follow: follow ? (follow.textContent || '').trim() : '',
    menu: !!menu,
    headings: [...ws.querySelectorAll('.ws-h')].filter((h) => h.getBoundingClientRect().height > 0).map((h) => (h.textContent || '').trim()),
    fails,
  };
}

export default {
  name: 'watch-mixed-search',
  fit: {
    variants: [
      variant(FULL),
      variant(NOCHANNEL, '&wmix=nochannel'),
      variant(NOLISTS, '&wmix=noplaylists'),
      variant(ONLY, '&wmix=nothing'),
      variant(FOLLOWING, '', '.wsc-follow:not(.on) >> .wsc-follow:not(.on) >> .wsc-follow:not(.on)'),
      variant(WIDE, '', '.ws-wide:not(.on) >> .ws-wide:not(.on) >> .ws-wide:not(.on)'),
      variant(WIDENOLISTS, '&wmix=noplaylists', '.ws-wide:not(.on) >> .ws-wide:not(.on) >> .ws-wide:not(.on)'),
      variant(SMALL, '', '.ws-seg button:nth-child(2) >> .ws-seg button:nth-child(2) >> .ws-seg button:nth-child(2)'),
      variant(SORT, '', '.mu-sort[aria-expanded="false"] >> .mu-sort[aria-expanded="false"] >> .mu-sort[aria-expanded="false"]'),
      variant(TIPF, '', 'tip:.wsc-follow >> tip:.wsc-follow >> tip:.wsc-follow'),
      variant(TIPL, '', 'tip:.wsp-item:not(.ytm-item):nth-child(2) .wsp-play >> tip:.wsp-item:not(.ytm-item):nth-child(2) .wsp-play >> tip:.wsp-item:not(.ytm-item):nth-child(2) .wsp-play'),
    ],
    measurements: { watchMixed: measureMixed },
    rules: {
      watchMixed: (variant, results, emit) => {
        const want = WANT[variant.name];
        const m = results.watchMixed;
        if (!want || !m) return false;
        const fails = (m.fails || []).slice();
        if (!m.ws) fails.push('no search results were drawn (the read never finished)');
        else {
          if (want.channel && !m.channel) fails.push('no channel card');
          if (!want.channel && m.channel) fails.push('a channel card shows with no channel found');
          if (m.tiles !== want.tiles) fails.push(m.tiles + ' playlist tiles (' + want.tiles + ')');
          if ((want.tiles > 0) !== m.headings.includes('Playlists')) fails.push('the PLAYLISTS heading ' + (want.tiles ? 'is missing' : 'shows with no playlist'));
          if (!m.headings.includes('Videos')) fails.push('no VIDEOS heading');
          if (m.view !== want.view) fails.push('the ' + want.view + ' pictures did not open');
          if (!!want.wide !== m.wide) fails.push(m.wide ? 'the wide panel opened by itself' : 'the wide panel did not open');
          if (want.follow && m.follow !== want.follow) fails.push('Follow reads "' + m.follow + '" (' + want.follow + ')');
          if (want.menu && !m.menu) fails.push('the sort menu did not open');
          if (want.tip && !m.tip) fails.push('the hover card did not open');
        }
        for (const f of fails) emit(`  FAIL watch mixed: ${f}`);
        if (fails.length) return true;
        emit(`  ok   watch mixed: the card is 630 px tall; ${m.channel ? 'the channel card, ' : ''}${m.tiles} playlist tiles and the videos fit the ${m.wide ? 787 : 494} by 430 scroll; buttons 32 px or more, labels 10 px inside, no nested buttons, text 16 px or more${m.menu ? ', the sort menu inside the card' : ''}${m.tip ? ', the hover card beside the card' : ''}`);
        return false;
      },
    },
    breaks: {
      'watchmixed-card-height': { css: '.w-card.own-tall { height: 480px !important; }', expect: /^ *FAIL watch mixed: the card is [\d.]+ px tall/m, appliesTo: (v) => v.name === FULL },
      'watchmixed-scroll-size': { css: '.ws-scroll { flex: none !important; height: 300px !important; }', expect: /^ *FAIL watch mixed: the scroll is [\d.]+ by [\d.]+ \(494 by 430\)/m, appliesTo: (v) => v.name === FULL },
      'watchmixed-sticks-out': { css: '.wsc { width: 560px !important; box-sizing: border-box !important; }', expect: /^ *FAIL watch mixed: wsc sticks out of the scroll/m, appliesTo: (v) => v.name === FULL },
      'watchmixed-one-column': { css: '.wsp-grid { grid-template-columns: 1fr !important; }', expect: /^ *FAIL watch mixed: the playlists have 1 columns/m, appliesTo: (v) => v.name === FULL },
      'watchmixed-cover': { css: '.wsp-thumb { height: 70px !important; }', expect: /^ *FAIL watch mixed: a playlist cover is [\d.]+ px tall/m, appliesTo: (v) => v.name === NOCHANNEL },
      'watchmixed-no-card': { css: '.wsc { display: none !important; }', expect: /^ *FAIL watch mixed: no channel card/m, appliesTo: (v) => v.name === NOLISTS },
      'watchmixed-no-heading': { css: '.ws-head .ws-h { display: none !important; }', expect: /^ *FAIL watch mixed: no VIDEOS heading/m, appliesTo: (v) => v.name === ONLY },
      'watchmixed-name-into-follow': { css: '.wsc-follow { margin-left: -60px !important; }', expect: /^ *FAIL watch mixed: the channel (name|facts) runs into Follow/m, appliesTo: (v) => v.name === FULL },
      'watchmixed-facts-lines': { css: '.wsc-facts { -webkit-line-clamp: 6 !important; } .wsc-text { flex: none !important; width: 70px !important; }', expect: /^ *FAIL watch mixed: the channel line runs to \d+ lines/m, appliesTo: (v) => v.name === FOLLOWING },
      'watchmixed-face': { css: '.wsc .w-chinit, .wsc .w-chpic { width: 40px !important; height: 40px !important; }', expect: /^ *FAIL watch mixed: the channel face is/m, appliesTo: (v) => v.name === FULL },
      'watchmixed-small-follow': { css: '.wsc-follow { height: 24px !important; }', expect: /^ *FAIL watch mixed: control wsc-follow is [\d.]+ by [\d.]+/m, appliesTo: (v) => v.name === FOLLOWING },
      'watchmixed-small-plus': { css: '.ws-grid .ws-add { width: 24px !important; height: 24px !important; }', expect: /^ *FAIL watch mixed: control ws-add is [\d.]+ by [\d.]+/m, appliesTo: (v) => v.name === ONLY },
      'watchmixed-follow-label': { css: '.wsc-follow { padding: 0 2px !important; }', expect: /^ *FAIL watch mixed: the label of wsc-follow is [\d.-]+ px from the button edge/m, appliesTo: (v) => v.name === FULL },
      'watchmixed-small-text': { css: '.wsp-meta { font-size: 12px !important; }', expect: /^ *FAIL watch mixed: text under 16 px in wsp-meta/m, appliesTo: (v) => v.name === SMALL },
      'watchmixed-tip-over': { css: '.hover-tip { left: 2100px !important; }', expect: /^ *FAIL watch mixed: the hover card covers the Watch card/m, appliesTo: (v) => v.name === TIPF || v.name === TIPL },
      'watchmixed-wide-level': { css: '.ytm-shelf { padding-top: 12px !important; }', expect: /^ *FAIL watch mixed: the music and playlist tiles are not level/m, appliesTo: (v) => v.name === WIDE },
      'watchmixed-wide-half': { css: '.ws-shelves.solo .wsp-grid { grid-template-columns: repeat(2, minmax(0, 1fr)) !important; }', expect: /^ *FAIL watch mixed: the music and playlist row has 2 columns/m, appliesTo: (v) => v.name === WIDENOLISTS },
      'watchmixed-menu-out': { css: '.ws-menu { top: 560px !important; }', expect: /^ *FAIL watch mixed: the sort menu leaves the card/m, appliesTo: (v) => v.name === SORT },
    },
  },
};
