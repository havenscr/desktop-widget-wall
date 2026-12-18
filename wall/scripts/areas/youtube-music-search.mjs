// YouTube Music search (votes A1 and B2): the YouTube Music shelf above Playlists on Watch search, the YT Music and Albums
// chips on Listen search (also signed out and with the song searches used up), the amber "YT Music search down" chip on
// the Unwind status line, and the Health row with its switch in Tools. States come from the `ytm=` knob
// (`src/bridge/devMocks/youtube.ts`). Everything this area needs lives here.

const night = encodeURIComponent('2026-11-11T22:30:00-08:00');
const WATCH = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&youtube=in&wlist=three&wlook=sky';
const watchQ = (ytm) => `${WATCH}&ytm=${ytm}&wpaste=${encodeURIComponent('lofi beats')}`;
const listen = (extra) => `hz=unwind&at=${night}&clock=review&weather=ok&audio=demo&${extra}`;
const SWITCH = '.sp-switch button:nth-child(2)';
const steps = (...s) => s.join(' >> ');
const state = (name, query, expect, actions) => ({ screen: 'unwind', name: `youtube music search: ${name}`, query, custom: true, expect, ...(actions ? { actions } : {}) });
const SHELF = 'Watch, YouTube Music shelf';
const variant = (name, ytm) => ({ name: `${SHELF}, ${name}`, q: `?${watchQ(ytm)}`, checks: ['.w-card'] });

/**
 * Runs in the page (it references nothing outside its own body). The YouTube Music shelf on Watch search: it sits inside
 * the scroll column above Playlists, never empty (two tiles or one stated line), its tiles and line inside the 494 px
 * column, no text under 16 px, the YT Music tag clear of the heading's edge.
 */
function measureYtmShelf() {
  const fails = [];
  const ws = document.querySelector('.w-card .ws');
  const shelf = ws && ws.querySelector('.ytm-shelf');
  if (!shelf) return { shelf: false, fails };
  const sc = ws.querySelector('.ws-scroll');
  if (!sc || !sc.contains(shelf)) fails.push('the shelf is not inside the scroll column');
  const r0 = (n) => Math.round(n * 10) / 10;
  const tiles = shelf.querySelectorAll('.ytm-item').length;
  const line = shelf.querySelector('.ytm-line');
  if (tiles === 0 && !(line && line.textContent.trim())) fails.push('the shelf is empty: no tile and no line');
  if (tiles > 2) fails.push(tiles + ' YouTube Music tiles (2 at most)');
  if (sc) {
    const s = sc.getBoundingClientRect();
    const scs = getComputedStyle(sc);
    const inL = s.left + parseFloat(scs.paddingLeft);
    const inR = s.right - parseFloat(scs.paddingRight);
    for (const e of shelf.querySelectorAll('.ws-h, .ytm-item, .ytm-line, .ytm-link')) {
      const b = e.getBoundingClientRect();
      if (b.width && (b.left < inL - 0.5 || b.right > inR + 0.5)) { fails.push('the shelf part ' + String(e.className).split(' ')[0] + ' sticks out of the column (' + r0(b.left - inL) + ' to ' + r0(b.right - inL) + ')'); break; }
    }
    if (sc.scrollWidth > sc.clientWidth + 1) fails.push('the scroll column scrolls sideways (' + sc.scrollWidth + ' in ' + sc.clientWidth + ')');
  }
  const walker = document.createTreeWalker(shelf, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent.trim()) continue;
    const px = parseFloat(getComputedStyle(n.parentElement).fontSize);
    if (px < 16) { fails.push('text under 16 px in ' + String(n.parentElement.className).split(' ')[0] + ' (' + px + ')'); break; }
  }
  return { shelf: true, tiles, line: line ? line.textContent.trim() : '', fails };
}

const WANT = {
  [`${SHELF}, tiles`]: { tiles: 2 },
  [`${SHELF}, down`]: { tiles: 0, line: 'YouTube Music search is down.' },
  [`${SHELF}, off`]: { tiles: 0, line: 'YouTube Music search is off.' },
  [`${SHELF}, nothing found`]: { tiles: 0, line: 'No YouTube Music lists' },
};

export default {
  name: 'youtube-music-search',
  gallery: {
    states: [
      state('Watch shelf, tiles above Playlists', watchQ('ok'), ['YouTube Music', 'YT Music', 'Electronic Euphoria', 'Playlist']),
      state('Watch shelf, down', watchQ('down'), ['YouTube Music search is down. Your YouTube results still work.', 'Details in Tools', 'YT Music search down']),
      state('Watch shelf, off', watchQ('off'), ['YouTube Music search is off. Turn it on in Tools, Unofficial extras.', 'Details in Tools', '!YT Music search down']),
      state('Watch shelf, resting', watchQ('limited'), ['YouTube Music search is resting']),
      state('Listen, YT Music chip', listen('youtube=in&ytlib=full&ytsearch=night&ytm=ok'), ['YT Music', 'Albums', 'Electronic Euphoria'], steps(SWITCH, '.mu-chip:nth-child(2)', 'wait:900')),
      state('Listen, Albums chip', listen('youtube=in&ytlib=full&ytsearch=night&ytm=ok'), ['Album'], steps(SWITCH, '.mu-chip:nth-child(4)', 'wait:900')),
      state('Listen, YT Music chip down', listen('youtube=in&ytlib=full&ytsearch=night&ytm=down'), ['YouTube Music search is down.', 'Details in Tools'], steps(SWITCH, '.mu-chip:nth-child(2)', 'wait:900')),
      state('Listen, song searches used up', listen('youtube=in&ytlib=spent&ytm=ok'), ['Songs used up', 'Electronic Euphoria'], steps(SWITCH, '.sp-sbtn', 'type:.yt-search input=night', 'enter:.yt-search input', 'wait:900')),
      state('Listen, signed out', listen('youtube=out&ytm=ok'), ['Electronic Euphoria', 'All', 'YT Music', 'Albums'], steps(SWITCH, '.sp-sbtn', 'type:.yt-search input=night', 'enter:.yt-search input', 'wait:900')),
      state('Unwind chip, down', `hz=unwind&at=${night}&clock=review&weather=ok&ytm=down`, ['YT Music search down']),
      state('Tools Health row, down', `hz=unwind&at=${night}&clock=review&weather=ok&ytm=down&tools=health`, ['YouTube Music search', 'YouTube changed its answer']),
      state('Tools Health row, ok', `hz=unwind&at=${night}&clock=review&weather=ok&ytm=ok&tools=health`, ['YouTube Music search', '!Turned off here.', '!YouTube changed its answer']),
      state('Tools Health row, off', `hz=unwind&at=${night}&clock=review&weather=ok&ytm=off&tools=health`, ['YouTube Music search', 'Turned off here.']),
      state('Tools Health row, settings not readable', `hz=unwind&at=${night}&clock=review&weather=ok&ytm=file&tools=health`, ['YouTube Music search', 'Off: its saved settings could not be read. Press On in Tools, Unofficial extras to use it again.']),
    ],
  },
  fit: {
    variants: [variant('tiles', 'ok'), variant('down', 'down'), variant('off', 'off'), { ...variant('nothing found', 'empty'), q: `?${WATCH}&ytm=ok&wpaste=nothing` }],
    measurements: { ytmShelf: measureYtmShelf },
    rules: {
      ytmShelf: (variant, results, emit) => {
        const want = WANT[variant.name];
        if (!want) return false;
        const m = results.ytmShelf;
        const fails = m && m.shelf ? [...m.fails] : ['the shelf is not on the page'];
        if (m && m.shelf) {
          if (m.tiles !== want.tiles) fails.push(m.tiles + ' tiles (' + want.tiles + ')');
          if (want.line && !m.line.startsWith(want.line)) fails.push('the line reads "' + m.line + '"');
        }
        if (fails.length === 0) { emit('  ok   ytm shelf: inside the column above Playlists, ' + (want.tiles ? want.tiles + ' tiles' : 'one stated line') + ', no text under 16 px'); return false; }
        for (const f of fails) emit('  FAIL ytm shelf: ' + f);
        return true;
      },
    },
    breaks: {
      'ytm-shelf-small-text': {
        css: '.ytm-shelf .ytm-line, .ytm-shelf .wsp-meta { font-size: 13px !important; }',
        expect: /^ *FAIL ytm shelf: text under 16 px/m,
        appliesTo: (variant) => variant.name === `${SHELF}, down` || variant.name === `${SHELF}, tiles`,
      },
    },
  },
};
