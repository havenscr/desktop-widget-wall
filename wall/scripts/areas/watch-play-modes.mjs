// The Watch row with shuffle and repeat (approved mockups s-line, st-drop and p52): shuffle (a list only), Previous, Play at
// 52 px, Next, repeat, a thin centred line, then mute, Open in YouTube, Add to a playlist (one video) and the gear. YouTube has
// no Stop; Twitch keeps its own. Variants for a YouTube playlist, one video, a live stream, Twitch, a playlist made on the wall
// (the widest row: shuffle and Add both show), and the lit states (`wpm`: shuffle on, repeat the whole list, repeat this one with
// its "1"). One browser measurement, its rule and a deliberate break for each check. Everything this area needs lives here.

const BASE = '?hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&watch=mock&wtab=watch&wlook=sky';
const PLAYLIST = 'Watch play modes, YouTube playlist';
const VIDEO = 'Watch play modes, one video';
const LIVE = 'Watch play modes, live stream';
const TWITCH = 'Watch play modes, Twitch';
const OWN = 'Watch play modes, own playlist, shuffle and repeat this one';
const LIT = 'Watch play modes, playlist, shuffle and the whole list';
const ONE = 'Watch play modes, one video, repeat this one';
const MAIN = ['Previous', 'Pause', 'Next'];
const REST = ['Mute', 'Open in YouTube'];
/** Each variant's row in order (the line as `|`), and which of shuffle and repeat are lit. */
const WANT = {
  [PLAYLIST]: { order: ['Shuffle', ...MAIN, 'Repeat', '|', ...REST, 'How video is shown'], lit: {} },
  [VIDEO]: { order: [...MAIN, 'Repeat', '|', ...REST, 'Add to a playlist', 'How video is shown'], lit: {} },
  [LIVE]: { order: [...MAIN, '|', ...REST, 'How video is shown'], lit: {} },
  [TWITCH]: { order: ['Stop', 'Open on Twitch', 'How video is shown'], lit: {} },
  [OWN]: { order: ['Shuffle', ...MAIN, 'Repeat', '|', ...REST, 'Add to a playlist', 'How video is shown'], lit: { Shuffle: true, Repeat: 'one' } },
  [LIT]: { order: ['Shuffle', ...MAIN, 'Repeat', '|', ...REST, 'How video is shown'], lit: { Shuffle: true, Repeat: 'all' } },
  [ONE]: { order: [...MAIN, 'Repeat', '|', ...REST, 'Add to a playlist', 'How video is shown'], lit: { Repeat: 'one' } },
};
const variant = (name, extra) => ({ name, q: `${BASE}${extra}`, checks: ['.w-now > .w-ctl'] });

/**
 * Runs in the page (it references nothing outside its own body). The Watch row: its children in order (the line as `|`),
 * no overflow and at most 460 px wide, every button inside it and topmost at its centre, round buttons 40 px and Play 52 px
 * (its icon 28 px), the line 1 by 28 px with its middle within 1 px of the middle of the gap it stands in, the lit buttons'
 * border not the unlit one's, and the "1" badge drawn inside the stage and topmost at its centre.
 */
function measureRow() {
  const fails = [];
  const row = document.querySelector('.w-now > .w-ctl');
  if (!row) return { row: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const r = row.getBoundingClientRect();
  if (row.scrollWidth > row.clientWidth + 0.5) fails.push('the row overflows (' + row.scrollWidth + ' in ' + row.clientWidth + ')');
  if (r.width > 460.5) fails.push('the row is ' + r0(r.width) + ' px wide (460 at most)');
  const kids = [...row.children];
  const order = kids.map((e) => (e.classList.contains('w-ctl-line') ? '|' : (e.getAttribute('aria-label') || '').replace(/^Repeat: .*/, 'Repeat') || String(e.className).split(' ')[0]));
  const lit = {};
  let unlitBorder = null;
  let right = 0;
  for (const e of kids) {
    const b = e.getBoundingClientRect();
    right = Math.max(right, b.right);
    if (e.tagName !== 'BUTTON') continue;
    // Repeat is named by its state ("Repeat: off"); the order and lit checks read it as Repeat.
    const label = (e.getAttribute('aria-label') || '').replace(/^Repeat: .*/, 'Repeat');
    if (b.left < r.left - 0.5 || b.right > r.right + 0.5) fails.push(label + ' leaves the row');
    const hit = document.elementFromPoint(Math.round((b.left + b.right) / 2), Math.round((b.top + b.bottom) / 2));
    if (!hit || !e.contains(hit)) fails.push('the topmost thing at the centre of ' + label + ' is ' + (hit ? String(hit.className).split(' ')[0] || hit.tagName : 'nothing'));
    const play = e.classList.contains('w-ctl-play');
    const size = play ? 52 : 40;
    if (Math.abs(b.width - size) > 0.6 || Math.abs(b.height - size) > 0.6) fails.push(label + ' is ' + r0(b.width) + ' by ' + r0(b.height) + ' (' + size + ')');
    if (play) {
      const icon = e.querySelector('svg');
      const ib = icon ? icon.getBoundingClientRect() : null;
      if (!ib || Math.abs(ib.width - 28) > 0.6) fails.push('the Play icon is ' + (ib ? r0(ib.width) : 'missing') + ' px (28)');
    }
    if (e.classList.contains('pm-btn')) {
      const on = e.classList.contains('on');
      const border = getComputedStyle(e).borderTopColor;
      if (on) lit[label] = label === 'Repeat' ? e.getAttribute('data-repeat') : true;
      if (on && border === getComputedStyle(row.querySelector('[aria-label="Previous"]') || e).borderTopColor) fails.push(label + ' is lit but drawn as off');
      if (!on) unlitBorder = border;
      const badge = e.querySelector('.pm-one');
      if (badge) {
        const bb = badge.getBoundingClientRect();
        if (bb.width < 1 || bb.height < 1) fails.push('the "1" badge is not drawn');
        else {
          if (bb.left < 0 || bb.top < 0 || bb.right > 2560 || bb.bottom > 720) fails.push('the "1" badge leaves the stage');
          const at = document.elementFromPoint(Math.round((bb.left + bb.right) / 2), Math.round((bb.top + bb.bottom) / 2));
          if (!at || !badge.contains(at)) fails.push('the "1" badge is covered');
        }
      }
    }
  }
  if (right > r.right + 0.5) fails.push('the last control ends ' + r0(right - r.right) + ' px past the row');
  const line = row.querySelector('.w-ctl-line');
  if (line) {
    const lb = line.getBoundingClientRect();
    const stroke = line.firstElementChild;
    const sb = stroke ? stroke.getBoundingClientRect() : null;
    if (!sb || sb.width < 0.5 || sb.height < 0.5) fails.push('the line is not drawn');
    else if (Math.abs(sb.width - 1) > 0.1 || Math.abs(sb.height - 28) > 0.1) fails.push('the line is ' + r0(sb.width) + ' by ' + r0(sb.height) + ' (1 by 28)');
    const before = line.previousElementSibling;
    const after = line.nextElementSibling;
    if (before && after) {
      const gapMid = (before.getBoundingClientRect().right + after.getBoundingClientRect().left) / 2;
      const lineMid = sb ? sb.left + sb.width / 2 : lb.left + lb.width / 2;
      if (Math.abs(gapMid - lineMid) > 1) fails.push('the line is ' + r0(lineMid - gapMid) + ' px off the middle of its gap');
      if (lb.width < 12) fails.push('the line has ' + r0(lb.width) + ' px of room (12 at least)');
    }
  }
  return { row: true, order, lit, unlitBorder, width: Math.round(r.width), spare: Math.round(r.right - right), fails };
}

export default {
  name: 'watch-play-modes',
  fit: {
    variants: [
      variant(PLAYLIST, '&wown=lists&wplay=2'),
      variant(VIDEO, '&wown=lists&wplay=3'),
      variant(LIVE, '&wown=lists&wplay=4'),
      variant(TWITCH, '&wown=lists&wplay=5'),
      variant(OWN, '&wown=playing&wpm=shuffle,one'),
      variant(LIT, '&wown=lists&wplay=2&wpm=shuffle,all'),
      variant(ONE, '&wown=lists&wplay=3&wpm=one'),
    ],
    measurements: { playModes: measureRow },
    rules: {
      playModes: (variant, results, emit) => {
        const want = WANT[variant.name];
        const m = results.playModes;
        if (!want || !m) return false;
        const fails = (m.fails || []).slice();
        if (!m.row) fails.push('no Watch row');
        else {
          if (m.order.join(', ') !== want.order.join(', ')) fails.push('the row is [' + m.order.join(', ') + '], not [' + want.order.join(', ') + ']');
          for (const k of ['Shuffle', 'Repeat']) if ((m.lit[k] || false) !== (want.lit[k] || false)) fails.push(k + ' lit is ' + (m.lit[k] || 'off') + ' (' + (want.lit[k] || 'off') + ')');
        }
        for (const f of fails) emit(`  FAIL watch play modes: ${f}`);
        if (fails.length) return true;
        emit(`  ok   watch play modes: [${m.order.join(' ')}] ${m.width} px with ${m.spare} px to spare, no overflow, every button its size and topmost${Object.keys(m.lit).length ? ', lit ' + Object.entries(m.lit).map(([k, v]) => k + (v === true ? '' : ' ' + v)).join(' and ') : ''}`);
        return false;
      },
    },
    breaks: {
      'pm-row-wide': { css: '.w-ctl .w-open { min-width: 120px !important; }', expect: /^ *FAIL watch play modes: (the row overflows|the row is [\d.]+ px wide|.* leaves the row|the last control ends)/m, appliesTo: (v) => v.name === OWN },
      'pm-no-line': { css: '.w-ctl-line > span { display: none !important; }', expect: /^ *FAIL watch play modes: the line is not drawn/m, appliesTo: (v) => v.name === PLAYLIST },
      'pm-line-off-centre': { css: '.w-ctl-line { justify-content: flex-start !important; }', expect: /^ *FAIL watch play modes: the line is -?[\d.]+ px off the middle/m, appliesTo: (v) => v.name === VIDEO },
      'pm-small-play': { css: '.w-ctl .rd.w-ctl-play { width: 40px !important; height: 40px !important; }', expect: /^ *FAIL watch play modes: Pause is 40 by 40 \(52\)/m, appliesTo: (v) => v.name === PLAYLIST },
      'pm-no-badge': { css: '.pm-one { display: none !important; }', expect: /^ *FAIL watch play modes: the "1" badge is not drawn/m, appliesTo: (v) => v.name === ONE },
      'pm-unlit': { css: '.w-ctl .rd.pm-btn.on { border-color: var(--line) !important; }', expect: /^ *FAIL watch play modes: Shuffle is lit but drawn as off/m, appliesTo: (v) => v.name === LIT },
      'pm-covered': { css: '.w-ctl { position: relative !important; } .w-ctl::after { content: ""; position: absolute; inset: 0; z-index: 5; }', expect: /^ *FAIL watch play modes: the topmost thing at the centre of (Shuffle|Repeat)/m, appliesTo: (v) => v.name === LIT },
    },
  },
};
