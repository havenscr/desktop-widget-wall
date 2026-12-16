// The Music tab and Queue (votes ytmusic-r1: 1A a Music tab of pasted YouTube Music lists, 2A one Queue button with Up
// next playing several lists in turn): gallery states for each state, fit variants with one browser measurement and its
// rule, and a deliberate break for each rule. Everything this area needs lives here.

import { askLayer } from '../lib/layer-ask.mjs';

const night = encodeURIComponent('2026-11-11T22:30:00-08:00');
const day = '2026-11-11T10:24:00-08:00';
const SWITCH = '.sp-switch button:nth-child(2)';
const TALL = 'grow';
const MUSIC = '.mu-places button:nth-child(2)';
const UPNEXT = '.mu-places button:nth-child(5)';
const MTILE = '.yt-mtile[data-list^="RDCLAK5uy_mockEuphoria"]';
const MIXTILE = '.yt-mtile[data-list^="RDTMAK5uy_mockPersonalMix"]';
const ADD = '.yt-addtile';
const PLAYING = '&ytplay=on&watch=mock&wtab=listen';
const base = (extra) => `hz=unwind&at=${night}&clock=review&weather=ok&audio=demo&youtube=in&ytlib=full&${extra}`;
const state = (name, query, expect, actions) => ({ screen: 'unwind', name: `youtube music lists: ${name}`, query, custom: true, expect, actions });
const steps = (...s) => s.join(' >> ');

/**
 * Runs in the page (it references nothing outside its own body). The Music tab: square tiles, four columns at rest and
 * five tall, each cover as wide as it is tall; the Add tile last with a dashed square of the same size; no text under 16 px;
 * every button and the field 32 px or more; nothing outside the card. A list opened from Music: a square cover, the
 * kicker "Music ...", and Queue under Play and Shuffle when tall (an icon after Shuffle at rest), inside the 248 px column.
 * Up next with a queued list: the divider "Then <list>" with a 26 px cover, a count and a 32 px remove button, and the
 * rows under it numbered from 1.
 */
function measureMusicLists() {
  const fails = [];
  const cardEl = document.querySelector('.sp-card');
  if (!cardEl || !cardEl.classList.contains('yt')) return { yt: false, fails };
  const st = document.createElement('style');
  st.textContent = '.sp-card { transition: none !important; } .sp-songs { animation: none !important; }';
  document.head.appendChild(st);
  const card = cardEl.getBoundingClientRect();
  const tall = cardEl.getAttribute('data-tall') === 'true';
  const r0 = (n) => Math.round(n * 10) / 10;
  const name = (e) => String((e.className && e.className.baseVal) || e.className || e.tagName);
  const inside = (b) => b.left >= card.left - 0.5 && b.right <= card.right + 0.5 && b.top >= card.top - 0.5 && b.bottom <= card.bottom + 0.5;
  const shown = (e) => {
    const b = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return b.width > 0 && b.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const grid = cardEl.querySelector('.yt-grid.square');
  let tiles = 0;
  if (grid) {
    const boxes = [...grid.querySelectorAll('.yt-mtile .yt-cover, .yt-addbox')].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
    tiles = boxes.length;
    const cols = new Set(boxes.map((b) => Math.round(b.left))).size;
    if (boxes.length >= (tall ? 5 : 4) && cols !== (tall ? 5 : 4)) fails.push('the Music grid has ' + cols + ' columns (' + (tall ? 5 : 4) + ' ' + (tall ? 'tall' : 'at rest') + ')');
    for (const b of boxes) if (Math.abs(b.width - b.height) > 1.5) fails.push('a Music cover is ' + r0(b.width) + ' by ' + r0(b.height) + ' (square)');
    const covers = [...grid.querySelectorAll('.yt-mtile .yt-cover')].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0);
    const add = grid.querySelector('.yt-addbox, .yt-addform');
    if (!add) fails.push('the Add a list tile is not there');
    else if (covers.length && Math.abs(add.getBoundingClientRect().width - covers[0].width) > 1.5) fails.push('the Add a list tile is ' + r0(add.getBoundingClientRect().width) + ' wide, not the width of a cover (' + r0(covers[0].width) + ')');
    const names = [...grid.querySelectorAll('.yt-mtile .sp-tname2, .yt-mtile .sp-tline')];
    for (const n of names) if (n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).textOverflow !== 'ellipsis') fails.push('a tile line is cut without an ellipsis: ' + n.textContent);
  }
  const songs = cardEl.querySelector('.yt-songs');
  let queue = null;
  if (songs) {
    const thumb = songs.querySelector('.yt-songthumb.square');
    if (!thumb) fails.push('the opened Music list has no square cover');
    else {
      const b = thumb.getBoundingClientRect();
      if (Math.abs(b.width - b.height) > 1.5) fails.push('the opened list cover is ' + r0(b.width) + ' by ' + r0(b.height) + ' (square)');
      if (tall && Math.abs(b.width - 120) > 1.5) fails.push('the opened list cover is ' + r0(b.width) + ' wide tall (120)');
    }
    const kick = songs.querySelector('.sp-kick');
    if (!kick || !/^Music /.test(kick.textContent)) fails.push('the kicker says ' + JSON.stringify(kick && kick.textContent) + ' (Music ...)');
    const q = songs.querySelector('.yt-queue');
    if (!q) fails.push('the Queue button is not there');
    else {
      const b = q.getBoundingClientRect();
      queue = { width: r0(b.width), height: r0(b.height), text: q.textContent.trim() };
      if (tall) {
        const play = songs.querySelector('.yt-playall').getBoundingClientRect();
        if (b.top < play.bottom - 0.5) fails.push('Queue is not under Play and Shuffle (top ' + r0(b.top) + ', Play ends at ' + r0(play.bottom) + ')');
        const col = songs.querySelector('.sp-shead').getBoundingClientRect();
        if (b.right > col.right + 0.5) fails.push('Queue runs past the left column (' + r0(b.right) + ' > ' + r0(col.right) + ')');
      } else {
        const sh = songs.querySelector('.yt-shuffle').getBoundingClientRect();
        if (b.left < sh.right - 0.5 || Math.abs(b.top - sh.top) > 2) fails.push('Queue is not an icon after Shuffle at rest');
      }
    }
  }
  const divs = [...cardEl.querySelectorAll('.yt-qdiv')];
  const dividers = divs.map((d) => {
    const img = d.querySelector('.yt-qdivthumb').getBoundingClientRect();
    const x = d.querySelector('.yt-qdivx').getBoundingClientRect();
    if (Math.abs(img.width - 26) > 1 || Math.abs(img.height - 26) > 1) fails.push('the divider cover is ' + r0(img.width) + ' by ' + r0(img.height) + ' (26 by 26)');
    if (x.width < 31.5 || x.height < 31.5) fails.push('the divider remove button is ' + r0(x.width) + ' by ' + r0(x.height) + ' (32 at least)');
    const next = d.nextElementSibling;
    const num = next && next.querySelector('.yt-num');
    if (!num || num.textContent.trim() !== '1') fails.push('the row under a divider is numbered ' + JSON.stringify(num && num.textContent) + ' (1)');
    return d.textContent.trim();
  });
  // Text and controls: no text under 16 px, every control 32 px each way, everything inside the card.
  for (const el of cardEl.querySelectorAll('.yt-lib *')) {
    if (!shown(el)) continue;
    const b = el.getBoundingClientRect();
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && parseFloat(getComputedStyle(el).fontSize) < 15.5) fails.push('text under 16 px in ' + name(el) + ': ' + el.textContent.trim().slice(0, 30));
    if ((el.tagName === 'BUTTON' || el.tagName === 'INPUT') && !el.closest('.yt-row') && (b.width < 31.5 || b.height < 31.5)) fails.push('control ' + name(el) + ' is ' + r0(b.width) + ' by ' + r0(b.height) + ' (32 at least)');
    if ((el.tagName === 'BUTTON' || el.tagName === 'INPUT') && !el.closest('.yt-scroll') && !inside(b)) fails.push('control ' + name(el) + ' is outside the card');
  }
  return { yt: true, tall, tiles, songs: !!songs, queue, dividers, fails };
}

const fitQuery = (extra, when = day) => `?hz=unwind&at=${when}&long=1&agents=3&youtube=in&ytlib=full&${extra}`;
const variant = (name, extra, click, more = {}) => ({ name: `YouTube Music lists, ${name}`, q: fitQuery(extra), checks: ['.sp-card', '.yt-lib'], click, ...more });
const REST = 'YouTube Music lists, at rest, Saved';
const TALL_MUSIC = 'YouTube Music lists, tall, Saved';
const TALL_OPEN = 'YouTube Music lists, tall, a saved list opened';
const REST_OPEN = 'YouTube Music lists, at rest, a saved list opened';
const UP = 'YouTube Music lists, tall, Up next with a queued list';

export default {
  name: 'youtube-music-lists',
  gallery: {
    states: [
      state('rest, Saved', base(`ytmusic=full${PLAYING}`), ['Saved', 'Replay Mix', 'Your mix', 'Electronic Euphoria', '75 songs'], steps(SWITCH, MUSIC, 'hover:.u-foot')),
      state('tall, Saved', base(`ytmusic=full${PLAYING}`), ['Harbor Mother', 'Mira Vale', 'Album', 'Add a list', 'Paste its link'], steps(SWITCH, TALL, MUSIC)),
      state('rest, Saved, none yet', base('ytmusic=none'), ['Nothing saved yet. Press the bookmark on any cover, or paste a link.', 'Add a list'], steps(SWITCH, MUSIC)),
      state('tall, Music, the paste field', base('ytmusic=few'), ['Paste a list’s Share link', 'Add', 'Cancel'], steps(SWITCH, TALL, MUSIC, ADD)),
      state('tall, Music, a link that is not a list', base('ytmusic=few'), ['That is not a YouTube Music or YouTube link.'], steps(SWITCH, TALL, MUSIC, ADD, 'type:#yt-addlink=https://example.com/x', '.yt-addbtns .sp-btn.fill')),
      state('tall, a saved list opened, Queue', base(`ytmusic=full${PLAYING}`), ['Music playlist', 'Electronic Euphoria', '75 songs', 'Queue', 'Saved'], steps(SWITCH, TALL, MUSIC, MTILE)),
      state('rest, a saved list opened', base(`ytmusic=full${PLAYING}`), ['Music playlist', 'Electronic Euphoria', '75 songs'], steps(SWITCH, MUSIC, MTILE)),
      state('tall, Up next with a queued list', base(`ytmusic=full${PLAYING}&ytqueue=two`), ['Then Electronic Euphoria', '75 songs', 'Low Tide Motel'], steps(SWITCH, TALL, UPNEXT)),
      state('tall, a mix the wall cannot read', base('ytmusic=mix'), ['Opens in YouTube Music', 'My Supermix'], steps(SWITCH, TALL, MUSIC, MIXTILE, '.sp-backlabel')),
      state('tall, Music, 50 long names', base('ytmusic=long'), ['Long list 1'], steps(SWITCH, TALL, MUSIC)),
    ],
  },
  fit: {
    variants: askLayer([
      variant('at rest, Saved', 'ytmusic=full', `${SWITCH} >> ${MUSIC}`, { listen: true }),
      variant('at rest, Music, none yet', 'ytmusic=none', `${SWITCH} >> ${MUSIC}`, { listen: true }),
      variant('at rest, a saved list opened', 'ytmusic=full', `${SWITCH} >> ${MUSIC} >> ${MTILE}`, { listen: true }),
      variant('tall, Saved', 'ytmusic=full', `${SWITCH} >> ${TALL} >> ${MUSIC}`),
      variant('tall, Music, the paste field', 'ytmusic=few', `${SWITCH} >> ${TALL} >> ${MUSIC} >> ${ADD}`),
      variant('tall, Music, 50 long names', 'ytmusic=long', `${SWITCH} >> ${TALL} >> ${MUSIC}`),
      variant('tall, a saved list opened', 'ytmusic=full', `${SWITCH} >> ${TALL} >> ${MUSIC} >> ${MTILE}`),
      variant('tall, Up next with a queued list', `ytmusic=full${PLAYING}&ytqueue=two`, `${SWITCH} >> ${TALL} >> ${UPNEXT}`),
    ]),
    measurements: { musicLists: measureMusicLists },
    rules: {
      musicLists: (variant, results, emit) => {
        const m = results.musicLists;
        if (!variant.name.startsWith('YouTube Music lists, ') || !m || !m.yt) return false;
        const fails = m.fails.slice();
        if (/(Saved|long names|paste field)$/.test(variant.name) && m.tiles === 0) fails.push('no Music tile was drawn');
        if (/opened$/.test(variant.name) && !m.songs) fails.push('the Music list did not open');
        if (/queued list$/.test(variant.name) && m.dividers.length !== 1) fails.push(m.dividers.length + ' dividers in Up next (1)');
        for (const failure of fails) emit(`  FAIL youtube music lists: ${failure}`);
        if (fails.length) return true;
        emit(`  ok   youtube music lists: ${m.tiles ? `${m.tiles} square tiles, ${m.tall ? 'five' : 'four'} columns, Add a list last` : m.songs ? `a saved list opened, square cover, Queue ${m.queue ? m.queue.width + ' by ' + m.queue.height : ''}` : `Up next: ${m.dividers.join(', ')}`}; no text under 16 px, every control 32 px or more, inside the card`);
        return false;
      },
    },
    breaks: {
      'ytmusic-columns': { css: '.yt-grid.square { grid-template-columns: repeat(3, minmax(0, 1fr)) !important; }', expect: /^ *FAIL youtube music lists: the Music grid has \d+ columns/m, appliesTo: (v) => v.name === REST },
      'ytmusic-square': { css: '.yt-grid.square .yt-cover { aspect-ratio: 16 / 9 !important; }', expect: /^ *FAIL youtube music lists: a Music cover is /m, appliesTo: (v) => v.name === TALL_MUSIC },
      'ytmusic-queue-place': { css: '.yt-songs.tall .yt-queuerow { position: absolute; top: 0; }', expect: /^ *FAIL youtube music lists: Queue is not under Play and Shuffle/m, appliesTo: (v) => v.name === TALL_OPEN },
      'ytmusic-rest-cover': { css: '.yt-songs .yt-songthumb.square { width: 114px !important; }', expect: /^ *FAIL youtube music lists: the opened list cover is /m, appliesTo: (v) => v.name === REST_OPEN },
      'ytmusic-divider-x': { css: '.yt-qdivx { width: 24px !important; height: 24px !important; }', expect: /^ *FAIL youtube music lists: the divider remove button is /m, appliesTo: (v) => v.name === UP },
      'ytmusic-small': { css: '.yt-qdiv { font-size: 13px !important; }', expect: /^ *FAIL youtube music lists: text under 16 px in /m, appliesTo: (v) => v.name === UP },
    },
  },
};
