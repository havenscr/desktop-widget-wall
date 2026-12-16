// Played playlists in the Watch card's Played tab (approved look A, "Cover and a plain line"): the list's picture with nothing over it,
// "Stopped on song 67 of 102" under the title, and the day over the clock time in a column of its own on the right, level with the time
// left of the videos. Gallery states, fit variants with one browser measurement, its rule and a deliberate break for each part of it.
// All names and ids are invented (`devMocks/watchHistory.ts`: `whist=lists` and `whist=fallback`); every picture is drawn.

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&youtube=in&wlist=three&wlook=sky';
const OPEN = '.w-paste';
const ROW1 = '.wh-item:nth-child(1)';
const steps = (...s) => s.join(' >> ');
const state = (name, hist, expect, actions) => ({ screen: 'unwind', name: `played playlists: ${name}`, query: `${BASE}&whist=${hist}`, custom: true, expect, actions });

/**
 * Runs in the page (it references nothing outside its own body). Every playlist row of the Played tab: an 80 by 45 picture with no badge
 * over it, from the expected source; the line under the title in one piece on one line; the day over the time, right aligned at the same
 * edge as the videos' time left, clear of the title however long that is, neither cut nor wrapped; rows whose titles take as many
 * lines equally tall, playlist or video; text 16 px or more.
 */
function measurePlayedLists() {
  const fails = [];
  const wh = document.querySelector('.w-card .wh');
  if (!wh || !/whist=(lists|fallback)/.test(location.search)) return null;
  const r0 = (n) => Math.round(n * 10) / 10;
  const content = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getBoundingClientRect(); };
  const rows = [...wh.querySelectorAll('button.wh-play')];
  const pics = [];
  const heights = {};
  const edges = [];
  let wrapped = 0;
  for (const row of rows) {
    const title = row.querySelector('.wh-title');
    const name = '"' + title.textContent.slice(0, 24) + '"';
    const day = row.querySelector('.wh-day');
    const time = row.querySelector('.wh-time');
    const right = row.querySelector('.wh-right');
    const lines = Math.round(title.getBoundingClientRect().height / (parseFloat(getComputedStyle(title).fontSize) * 1.25));
    if (lines > 1) wrapped += 1;
    (heights[lines] = heights[lines] || []).push(row.getBoundingClientRect().height);
    if (right.textContent) edges.push(content(right).right);
    if (!day && !time) continue;
    const pic = row.querySelector('.wh-pic');
    const thumb = pic.querySelector('.wh-thumb');
    const t = thumb.getBoundingClientRect();
    pics.push(thumb.getAttribute('data-pic') || 'note');
    if (Math.abs(t.width - 80) > 1 || Math.abs(t.height - 45) > 1) fails.push('the picture of ' + name + ' is ' + r0(t.width) + ' by ' + r0(t.height) + ' (80 by 45)');
    if (pic.textContent.trim() || pic.querySelector('.wh-badge')) fails.push('something is written over the picture of ' + name);
    const drawn = thumb.querySelector('.w-sqart, :scope > img, .w-look, :scope > svg');
    const d = drawn && drawn.getBoundingClientRect();
    if (!d || d.width < 20 || d.height < 20) fails.push('the picture of ' + name + ' is empty');
    else if (Math.abs((d.left + d.right) / 2 - (t.left + t.right) / 2) > 1 || Math.abs((d.top + d.bottom) / 2 - (t.top + t.bottom) / 2) > 1) fails.push('the picture of ' + name + ' is not in the middle of its box');
    const meta = row.querySelector('.wh-meta');
    if (content(meta).height > 21) fails.push('the line of ' + name + ' wraps');
    for (const e of [meta, day, time]) {
      if (e.scrollWidth > e.clientWidth + 1 || content(e).height > 21) { fails.push('a ' + e.className + ' of ' + name + ' is cut or wraps'); continue; }
      if (parseFloat(getComputedStyle(e).fontSize) < 15.99) fails.push('a ' + e.className + ' of ' + name + ' is under 16 px');
    }
    const a = content(day);
    const b = content(time);
    if (b.top < a.bottom - 1) fails.push('the time of ' + name + ' is not under its day');
    if (Math.abs(a.right - b.right) > 1) fails.push('the day and the time of ' + name + ' do not end at one edge');
    const textRight = Math.max(content(title).right, content(meta).right);
    if (Math.min(a.left, b.left) - textRight < 7.5) fails.push('the time of ' + name + ' is ' + r0(Math.min(a.left, b.left) - textRight) + ' px from its text (8 at least)');
    const box = row.getBoundingClientRect();
    if (a.top < box.top - 0.5 || b.bottom > box.bottom + 0.5) fails.push('the time of ' + name + ' leaves its row');
  }
  if (edges.length && Math.max(...edges) - Math.min(...edges) > 1) fails.push('the times do not end at one edge (' + r0(Math.max(...edges) - Math.min(...edges)) + ' px apart)');
  for (const [lines, hs] of Object.entries(heights)) if (Math.max(...hs) - Math.min(...hs) > 1) fails.push('rows with a title of ' + lines + ' line(s) are ' + r0(Math.min(...hs)) + ' to ' + r0(Math.max(...hs)) + ' px tall');
  return { rows: rows.length, pics: pics.join(' '), wrapped, edges: edges.length, fails };
}

const LISTS = 'Played playlists, six lists and two videos';
const FALLBACK = 'Played playlists, missing pictures and places';
const PICS = { [LISTS]: 'cover cover song song song look', [FALLBACK]: 'song song note look note note note song song' };
const ROWS = { [LISTS]: 8, [FALLBACK]: 11 };
const variant = (name, hist) => ({ name, q: `?${BASE}&whist=${hist}`, checks: ['.w-card'], click: steps(OPEN, 'settle:body', 'settle:body') });
const on = (name) => (v) => v.name === name;

export default {
  name: 'watch-played-lists',
  gallery: {
    states: [
      state('six lists and two videos', 'lists', ['Celestial Electronic', 'Stopped on song 67 of 102', 'Stopped on song 1 of 1', 'No place saved, starts from the top', 'Today', 'Yesterday', '2:34', '12:38 left'], steps(OPEN, 'is:.wh-list')),
      state('tip of a row', 'lists', ['Resume at song 67 of 102, today 2:34'], steps(OPEN, `hover:${ROW1} .wh-pic`, 'wait:1200')),
      state('missing pictures and places', 'fallback', ['Cover does not load', 'Cover is a grey stand-in', 'Played to the end', 'Stopped on song 4 of 24', 'Resumes where it stopped', 'Stopped on song 4888 of 5000'], steps(OPEN, 'is:.wh-list')),
    ],
  },
  fit: {
    variants: [variant(LISTS, 'lists'), variant(FALLBACK, 'fallback')],
    measurements: { playedLists: measurePlayedLists },
    rules: {
      playedLists: (v, results, emit) => {
        if (!(v.name in PICS)) return false;
        const m = results.playedLists;
        const fails = m ? m.fails.slice() : ['no Played tab was drawn'];
        if (m && m.rows !== ROWS[v.name]) fails.push(`${m.rows} rows (${ROWS[v.name]})`);
        if (m && m.pics !== PICS[v.name]) fails.push(`the pictures are "${m.pics}" ("${PICS[v.name]}")`);
        if (m && !m.wrapped) fails.push('no title wraps, so the long title was not checked');
        for (const f of fails) emit(`  FAIL played playlists: ${f}`);
        if (fails.length) return true;
        emit(`  ok   played playlists: ${m.rows} rows, pictures ${m.pics}, nothing over them, one-line places, the day over the time at one right edge (${m.edges} rows), clear of the titles, equal row heights, text 16 px or more`);
        return false;
      },
    },
    breaks: {
      'playedlists-time-edge': { css: '.wh-time { padding-right: 9px !important; }', expect: /^ *FAIL played playlists: the day and the time of ".*" do not end at one edge/m, appliesTo: on(LISTS) },
      'playedlists-column-edge': { css: '.wh-right:has(.wh-day) { margin-right: 9px !important; }', expect: /^ *FAIL played playlists: the times do not end at one edge/m, appliesTo: on(LISTS) },
      'playedlists-one-line-time': { css: '.wh-day, .wh-time { display: inline !important; }', expect: /^ *FAIL played playlists: the time of ".*" is not under its day/m, appliesTo: on(LISTS) },
      'playedlists-title-pushes-time': { css: '.wh-title { white-space: nowrap !important; }', expect: /^ *FAIL played playlists: the time of ".*" is -?[\d.]+ px from its text/m, appliesTo: on(LISTS) },
      'playedlists-time-cut': { css: '.wh-day { width: 40px !important; overflow: hidden !important; }', expect: /^ *FAIL played playlists: a wh-day of ".*" is cut or wraps/m, appliesTo: on(LISTS) },
      'playedlists-row-height': { css: '.wh-day, .wh-time { line-height: 30px !important; }', expect: /^ *FAIL played playlists: rows with a title of 1 line\(s\) are/m, appliesTo: on(LISTS) },
      'playedlists-note-off-middle': { css: '.wh-thumb { display: block !important; }', expect: /^ *FAIL played playlists: the picture of ".*" is not in the middle of its box/m, appliesTo: on(FALLBACK) },
      'playedlists-small-text': { css: '.wh-day { font-size: 14px !important; }', expect: /^ *FAIL played playlists: a wh-day of ".*" is under 16 px/m, appliesTo: on(FALLBACK) },
    },
  },
};
