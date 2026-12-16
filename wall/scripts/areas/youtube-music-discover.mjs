// Discover and the tabs of the YouTube side: the mood chip row, the shelves of new albums (square) and new videos (16:9)
// with a bookmark on every cover, Played on the wall, the Saved tab (empty, and after a bookmark), the one line under
// the tabs, the down states with their amber chip on the status line, and the Health row with its switch in Tools.
// States come from the `ytdisc=` knob (`src/bridge/devMocks/youtube.ts`). Everything this area needs lives here.

import { askLayer } from '../lib/layer-ask.mjs';

const night = encodeURIComponent('2026-11-11T22:30:00-08:00');
const day = '2026-11-11T10:24:00-08:00';
const SWITCH = '.sp-switch button:nth-child(2)';
const TALL = 'grow';
const DISCOVER = '.mu-places button:nth-child(1)';
const SAVED = '.mu-places button:nth-child(2)';
const MINE = '.mu-places button:nth-child(3)';
const ALBUMS = 'section[aria-label="New albums and singles"]';
const VIDEOS = 'section[aria-label="New music videos"]';
const PLAYED = 'section[aria-label="Played on the wall"]';
const SAVE1 = `${ALBUMS} .sp-tilebox:nth-child(1) .yt-save`;
const SAVEV = `${VIDEOS} .sp-tilebox:nth-child(2) .yt-save`;
const TABS = ['Discover', 'Saved', 'My playlists', 'Liked', 'Up next'];
// The resting card hides when nothing points at it: the pointer stays on its foot.
const HOVER = 'hover:.u-foot';
const steps = (...s) => s.join(' >> ');
const base = (extra) => `hz=unwind&at=${night}&clock=review&weather=ok&audio=demo&youtube=in&ytlib=full&ytplayed=6&${extra}`;
const plain = (extra) => `hz=unwind&at=${night}&clock=review&weather=ok&${extra}`;
const state = (name, query, expect, actions) => ({ screen: 'unwind', name: `youtube music discover: ${name}`, query, custom: true, expect, ...(actions ? { actions } : {}) });
const variant = (name, extra, click, more = {}) => ({ name: `Discover, ${name}`, q: `?hz=unwind&at=${day}&long=1&agents=3&youtube=in&ytlib=full&ytplayed=6&${extra}`, checks: ['.sp-card', '.yt-lib'], click, ...more });

const REST = 'Discover, at rest';
const TALLV = 'Discover, tall';
const DOWN = 'Discover, at rest, down with nothing kept';
const EMPTY = 'Discover, at rest, Saved empty';
const KEPT = 'Discover, tall, Saved with an album and a video';

/**
 * Runs in the page (it references nothing outside its own body). The mood chips sit on one line that may scroll under
 * See all; every shelf has four covers in a row at rest and five tall, albums square and videos 16:9; a bookmark of
 * 32 px or more sits inside each cover; See all ends at the shelf's right edge; no text under 16 px; nothing outside the
 * card. On Saved the line under the tabs is there.
 */
function measureDiscover() {
  const fails = [];
  const cardEl = document.querySelector('.sp-card.yt');
  const lib = cardEl && cardEl.querySelector('.yt-lib');
  if (!lib) return { on: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const card = cardEl.getBoundingClientRect();
  const tall = lib.getAttribute('data-tall') === 'true';
  const want = tall ? 5 : 4;
  const page = lib.querySelector('.yt-discover');
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName);
  const tabs = [...cardEl.querySelectorAll('[role="tab"]')].map((t) => t.textContent.trim());
  if (page) {
    const row = page.querySelector('.yt-moodrow');
    const chips = [...row.querySelectorAll('.yt-chip')];
    if (chips.length !== 9) fails.push('there are ' + chips.length + ' mood chips (9)');
    if (new Set(chips.map((c) => Math.round(c.getBoundingClientRect().top))).size > 1) fails.push('the mood chips are on more than one row');
    const box = row.querySelector('.yt-chips').getBoundingClientRect();
    const see = row.querySelector('.yt-seeall');
    if (see) {
      const s = see.getBoundingClientRect();
      if (box.right > s.left + 0.5) fails.push('the mood chips run under See all');
      if (s.right > lib.getBoundingClientRect().right + 0.5) fails.push('See all for the moods leaves the library');
    }
    for (const sec of page.querySelectorAll('section')) {
      const grid = sec.querySelector('.yt-grid');
      const covers = [...sec.querySelectorAll('.yt-tile .yt-cover')].map((c) => c.getBoundingClientRect());
      if (!grid || covers.length === 0) continue;
      const label = sec.getAttribute('aria-label');
      const inRow = covers.filter((b) => Math.abs(b.top - covers[0].top) < 2).length;
      if (inRow !== Math.min(covers.length, want)) fails.push(label + ' has ' + inRow + ' covers in a row (' + want + ')');
      const ratio = grid.classList.contains('square') ? 1 : 16 / 9;
      const off = covers.find((b) => Math.abs(b.width / b.height - ratio) > 0.04);
      if (off) fails.push('a cover on ' + label + ' is ' + r0(off.width) + ' by ' + r0(off.height));
      const img = [...sec.querySelectorAll('.yt-covered .yt-cover img')].find((i) => { const b = i.getBoundingClientRect(), c = i.parentElement.getBoundingClientRect(); return Math.abs(b.width - c.width) > 3 || Math.abs(b.height - c.height) > 3; });
      if (img) fails.push('a picture on ' + label + ' is ' + r0(img.getBoundingClientRect().width) + ' by ' + r0(img.getBoundingClientRect().height) + ', not the size of its cover');
      const seeAll = sec.querySelector('.yt-seeall');
      if (seeAll && Math.abs(seeAll.getBoundingClientRect().right - grid.getBoundingClientRect().right) > 12) fails.push('See all on ' + label + ' is not at the right edge');
      const boxes = [...sec.querySelectorAll('.yt-covered')];
      if (boxes.length !== covers.length || boxes.some((b) => !b.querySelector('.yt-save'))) fails.push(label + ' has covers without a bookmark');
      for (const b of boxes) {
        const s = b.querySelector('.yt-save')?.getBoundingClientRect();
        if (!s) break;
        const c = b.querySelector('.yt-cover').getBoundingClientRect();
        if (s.width < 31.5 || s.height < 31.5) { fails.push('a bookmark is ' + r0(s.width) + ' by ' + r0(s.height) + ' (32 at least)'); break; }
        if (s.left < c.left || s.right > c.right || s.top < c.top || s.bottom > c.bottom) { fails.push('a bookmark leaves its cover'); break; }
      }
    }
  }
  const small = [...lib.querySelectorAll('*')].find((e) => [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 15.99);
  if (small) fails.push('text under 16 px in ' + name(small) + ' (' + getComputedStyle(small).fontSize + ')');
  for (const e of lib.querySelectorAll('button, .yt-tabline, .ytm-line')) {
    const r = e.getBoundingClientRect();
    if (!r.width || e.closest('.yt-chips')) continue;
    if (r.left < card.left - 0.5 || r.right > card.right + 0.5) { fails.push(name(e) + ' sticks out of the card'); break; }
  }
  const line = lib.querySelector('.ytm-line');
  const tabline = lib.querySelector('.yt-tabline');
  return { on: true, tall, tabs, sections: page ? [...page.querySelectorAll('section')].map((s) => s.getAttribute('aria-label')) : [], line: line ? line.textContent.trim() : '', tabline: tabline ? tabline.textContent.trim() : '', tiles: lib.querySelectorAll('.yt-mtile').length, fails };
}

const only = (v) => (w) => w.name === v;

export default {
  name: 'youtube-music-discover',
  gallery: {
    states: [
      state('rest', base('ytdisc=ok'), [...TABS, 'Chill', 'New albums and singles', 'this week', 'Southern Soul', 'Album'], steps(SWITCH, DISCOVER, HOVER)),
      state('tall', base('ytdisc=ok'), [...TABS, 'New albums and singles', 'New music videos', 'Resenha 075', 'Played on the wall'], steps(SWITCH, TALL, DISCOVER)),
      state('tall, Chill pressed', base('ytdisc=ok&ytm=ok'), ['Chill', 'playlists', 'Electronic Euphoria', 'New albums and singles'], steps(SWITCH, TALL, DISCOVER, '.yt-chip:nth-child(1)', 'wait:900')),
      state('tall, all the moods', base('ytdisc=ok'), ['Show fewer', 'Commute', 'Hip-hop', 'Rock'], steps(SWITCH, TALL, DISCOVER, '.yt-moodrow .yt-seeall')),
      state('tall, all the albums', base('ytdisc=ok'), ['Back to the shelf', 'En la Sierra Fiesta Privada', 'EP'], steps(SWITCH, TALL, DISCOVER, `${ALBUMS} .yt-seeall`)),
      state('rest, all that was played', base('ytdisc=downnew').replace('ytplayed=6', 'ytplayed=12'), ['Back to the shelf', '4 weeks ago'], steps(SWITCH, DISCOVER, `${PLAYED} .yt-seeall`, HOVER)),
      state('tall, an album opened in Watch', base('ytdisc=ok'), ['Album', 'Southern Soul', 'Watch list'], steps(SWITCH, TALL, DISCOVER, `${ALBUMS} .sp-tilebox:nth-child(1) .yt-tile`, 'wait:600')),
      state('tall, down, the last shelves stay', base('ytdisc=down'), ['Discover is down: YouTube Music did not answer.', 'These covers are from', 'Details in Tools', 'Southern Soul', 'YT Music Discover down'], steps(SWITCH, TALL, DISCOVER)),
      state('rest, down, nothing kept', base('ytdisc=downnew'), ['Discover is down: YouTube Music did not answer.', 'Your saved lists and the search still work.', 'Played on the wall', 'YT Music Discover down'], steps(SWITCH, DISCOVER, HOVER)),
      state('rest, the page has changed', base('ytdisc=shape'), ['the page has changed', 'YT Music Discover down'], steps(SWITCH, DISCOVER, HOVER)),
      state('rest, reads used up', base('ytdisc=spent'), ['Discover has used its reads for today.', 'Southern Soul', '!YT Music Discover down'], steps(SWITCH, DISCOVER, HOVER)),
      state('rest, off', base('ytdisc=off'), ['Discover is off. Turn it on in Tools, Health.', '!YT Music Discover down'], steps(SWITCH, DISCOVER, HOVER)),
      state('rest, loading', base('ytdisc=slow'), ['Chill', 'Played on the wall', '!New music videos'], steps(SWITCH, DISCOVER, HOVER)),
      state('rest, Saved empty', base('ytmusic=none'), ['Nothing saved yet. Press the bookmark on any cover, or paste a link.', 'Add a list'], steps(SWITCH, SAVED, HOVER)),
      state('tall, Saved empty', base('ytmusic=none'), ['Nothing saved yet. Press the bookmark on any cover, or paste a link.', 'Add a list'], steps(SWITCH, TALL, SAVED)),
      state('tall, Saved after two bookmarks', base('ytmusic=none'), ['Lists and albums you keep.', 'Southern Soul', 'Album · Sir Charles Jones', 'Video · Humberto'], steps(SWITCH, TALL, DISCOVER, SAVE1, SAVEV, SAVED)),
      state('tall, Saved with older lists', base('ytmusic=full'), ['Lists and albums you keep.', 'Playlist · 75 songs', 'Album · Mira Vale'], steps(SWITCH, TALL, SAVED)),
      state('tall, My playlists', base('ytmusic=none'), ['Playlists you made on YouTube, and the ones you made on the wall.', 'Night Drive'], steps(SWITCH, TALL, MINE)),
      state('Unwind chip, down', plain('ytdisc=down'), ['YT Music Discover down', '!YT Music search down']),
      state('Tools Health row, down', plain('ytdisc=down&tools=health'), ['YT Music Discover', 'not answering', 'Use YouTube Music Discover']),
      state('Tools Health row, off', plain('ytdisc=off&tools=health'), ['YT Music Discover', 'Turned off here.']),
    ],
  },
  fit: {
    variants: askLayer([
      variant('at rest', 'ytdisc=ok', steps(SWITCH, DISCOVER), { listen: true }),
      variant('at rest, down with nothing kept', 'ytdisc=downnew', steps(SWITCH, DISCOVER), { listen: true }),
      variant('at rest, Saved empty', 'ytmusic=none', steps(SWITCH, SAVED), { listen: true }),
      variant('tall', 'ytdisc=ok', steps(SWITCH, TALL, DISCOVER)),
      variant('tall, Saved with an album and a video', 'ytmusic=none&late=1', steps(SWITCH, TALL, DISCOVER, SAVE1, SAVEV, SAVED)),
    ]),
    measurements: { musicDiscover: measureDiscover },
    rules: {
      musicDiscover: (v, results, emit) => {
        if (!v.name.startsWith('Discover, ')) return false;
        const m = results.musicDiscover;
        const fails = m && m.on ? m.fails.slice() : ['the YouTube library is not on the page'];
        if (m && m.on) {
          if (m.tabs.join('|') !== TABS.join('|')) fails.push('the tabs are ' + m.tabs.join(', '));
          if ((v.name === REST || v.name === TALLV) && m.sections.join('|') !== 'New albums and singles|New music videos|Played on the wall') fails.push('the shelves are ' + m.sections.join(', '));
          if (!m.tabline) fails.push('no line under the tabs');
          if (v.name === DOWN && !m.line.includes('Discover is down')) fails.push('the down line is not there');
          if (v.name === EMPTY && !m.tabline.startsWith('Nothing saved yet.')) fails.push('the empty line of Saved is not there');
          if (v.name === KEPT && m.tiles !== 2) fails.push('Saved has ' + m.tiles + ' tiles after two bookmarks (2)');
        }
        for (const f of fails) emit(`  FAIL discover: ${f}`);
        if (fails.length) return true;
        emit(`  ok   discover: five tabs, ${m.sections.length ? `${m.sections.length} shelves of ${m.tall ? 'five' : 'four'}, a bookmark in every cover` : 'the line under the tabs'}, no text under 16 px`);
        return false;
      },
    },
    breaks: {
      'discover-columns': { css: '.yt-discover .yt-grid { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }', expect: /^ *FAIL discover: New albums and singles has 3 covers in a row/m, appliesTo: only(REST) },
      'discover-square': { css: '.yt-discover .yt-grid.square .yt-cover { aspect-ratio: 16 / 9 !important; }', expect: /^ *FAIL discover: a cover on New albums/m, appliesTo: only(REST) },
      'discover-picture': { css: '.yt-covered .yt-cover img { position: static !important; }', expect: /^ *FAIL discover: a picture on New music videos is/m, appliesTo: only(REST) },
      'discover-chip-wrap': { css: '.yt-chips { flex-wrap: wrap !important; }', expect: /^ *FAIL discover: the mood chips are on more than one row/m, appliesTo: only(REST) },
      'discover-save-small': { css: '.yt-save { width: 22px !important; height: 22px !important; }', expect: /^ *FAIL discover: a bookmark is 22 by 22/m, appliesTo: only(REST) },
      'discover-save-out': { css: '.yt-save { top: -20px !important; }', expect: /^ *FAIL discover: a bookmark leaves its cover/m, appliesTo: only(REST) },
      'discover-small-text': { css: '.yt-tabline { font-size: 14px !important; }', expect: /^ *FAIL discover: text under 16 px in yt-tabline/m, appliesTo: only(EMPTY) },
    },
  },
};
