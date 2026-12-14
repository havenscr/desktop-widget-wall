// Shuffle and repeat on YouTube Music, Spotify and an app on this PC (approved pictures foot-around, spot-with and rep-off,
// rep-on, rep-one): shuffle left of Previous and repeat right of Next on the big top player (Spotify, YouTube Music playing on
// the wall, and an outside app that reports shuffle and repeat to Windows: `media=webapp` with `pcmodes=`),
// on the YouTube Music player bar under the lists, and on the Watch row while the queue plays there. Variants for each
// player at rest and lit (the dev knobs `spotifyshuffle`, `spotifyrepeat` and `ytpm`), and Spotify signed out, which shows
// neither. Listen while Watch plays a YouTube playlist (`media=watchlist`, the web view titled with the playlist's current
// video, which the mock player reports through `wmeta=title`): the Watch row's shuffle and repeat on the top player, at rest
// and lit (`wpm`); a single Watch video shows neither. These three are measured late (the Watch mock starts its play
// 600 ms in, after the first now playing read). One browser measurement, its rule and a deliberate break for each check. Everything this area needs lives here.

const NIGHT = 'at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok';
const SPOTIFY = `?hz=unwind&${NIGHT}&audio=demo&wtab=listen`;
const QUEUE = `?hz=unwind&${NIGHT}&youtube=in&ytlib=full&ytplay=on&watch=mock&media=none`;
const SWITCH = '.sp-switch button:nth-child(2)';
const PC_APP = `${SPOTIFY}&media=webapp`;
const WATCH_LIST = `?hz=unwind&${NIGHT}&audio=demo&watch=mock&wown=lists&wtab=listen&wplay=2&wmeta=title&media=watchlist`;
const WATCH_ONE = `?hz=unwind&${NIGHT}&audio=demo&watch=mock&wown=lists&wtab=listen&wplay=3&media=watchown`;

const TOP = '.u-player .u-transport';
const FOOT = '.yt-foot';
const ROW = '.w-now > .w-ctl';
const SP = 'Music play modes, Spotify top player';
const SP_LIT = 'Music play modes, Spotify top player, shuffle and repeat this one';
const SP_OUT = 'Music play modes, Spotify signed out';
const YT = 'Music play modes, YouTube Music top player';
const YT_LIT = 'Music play modes, YouTube Music top player, shuffle and repeat this one';
const FOOT_LIT = 'Music play modes, YouTube Music player bar, shuffle and the whole list';
const WATCH = 'Music play modes, Watch row, the queue';
const PC = 'Music play modes, an app on this PC';
const PC_LIT = 'Music play modes, an app on this PC, shuffle and repeat this one';
const PC_NONE = 'Music play modes, an app on this PC that reports neither';
const LW = 'Music play modes, Listen, Watch playlist';
const LW_LIT = 'Music play modes, Listen, Watch playlist, shuffle and the whole list';
const LW_ONE = 'Music play modes, Listen, one Watch video';
const AROUND = ['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat'];
/** Each variant's player, the buttons it starts with (null: no shuffle or repeat anywhere), and which are lit. */
const WANT = {
  [SP]: { at: TOP, order: AROUND, lit: {} },
  [SP_LIT]: { at: TOP, order: AROUND, lit: { Shuffle: true, Repeat: 'one' } },
  [SP_OUT]: { at: '.u-player', order: null, lit: {} },
  [YT]: { at: TOP, order: AROUND, lit: {} },
  [YT_LIT]: { at: TOP, order: AROUND, lit: { Shuffle: true, Repeat: 'one' } },
  [FOOT_LIT]: { at: FOOT, order: AROUND, lit: { Shuffle: true, Repeat: 'all' } },
  [WATCH]: { at: ROW, order: AROUND, lit: {} },
  [PC]: { at: TOP, order: AROUND, lit: {} },
  [PC_LIT]: { at: TOP, order: AROUND, lit: { Shuffle: true, Repeat: 'one' } },
  [PC_NONE]: { at: '.u-player', order: null, lit: {} },
  [LW]: { at: TOP, order: AROUND, lit: {}, kicker: 'Playing in Watch' },
  [LW_LIT]: { at: TOP, order: AROUND, lit: { Shuffle: true, Repeat: 'all' }, kicker: 'Playing in Watch' },
  [LW_ONE]: { at: '.u-player', order: null, lit: {}, kicker: 'Playing in Watch' },
};
const variant = (name, q, more = {}) => ({ name, q: `${q}&pmat=${encodeURIComponent(WANT[name].at)}`, checks: [WANT[name].at], ...more });

/**
 * Runs in the page (it references nothing outside its own body). The player named by `pmat` in the address: its buttons in
 * order, shuffle and repeat the size of Previous, every button inside the player and topmost at its centre, the lit buttons'
 * border not Previous's, the "1" badge drawn inside the stage and topmost at its centre, and no overflow. `pm` counts the
 * shuffle and repeat buttons anywhere in the player.
 */
function measurePlayModes() {
  const fails = [];
  const at = new URLSearchParams(location.search).get('pmat');
  const box = at ? document.querySelector(at) : null;
  if (!box) return { found: false, fails };
  const r0 = (n) => Math.round(n * 10) / 10;
  const r = box.getBoundingClientRect();
  if (box.scrollWidth > box.clientWidth + 0.5) fails.push('the player overflows (' + box.scrollWidth + ' in ' + box.clientWidth + ')');
  const buttons = [...box.querySelectorAll('button')].filter((e) => e.getBoundingClientRect().width > 0);
  const name = (e) => (e.getAttribute('aria-label') || '').replace(/^Repeat: .*/, 'Repeat').replace(/^Shuffle: .*/, 'Shuffle');
  const order = buttons.map(name);
  const prev = buttons.find((e) => name(e) === 'Previous');
  const pb = prev ? prev.getBoundingClientRect() : null;
  const prevBorder = prev ? getComputedStyle(prev).borderTopColor : null;
  const lit = {};
  let pm = 0;
  for (const e of buttons) {
    const label = name(e);
    const b = e.getBoundingClientRect();
    if (b.left < r.left - 0.5 || b.right > r.right + 0.5 || b.top < r.top - 0.5 || b.bottom > r.bottom + 0.5) fails.push(label + ' leaves the player');
    const hit = document.elementFromPoint(Math.round((b.left + b.right) / 2), Math.round((b.top + b.bottom) / 2));
    if (!hit || !e.contains(hit)) fails.push('the topmost thing at the centre of ' + label + ' is ' + (hit ? String(hit.className).split(' ')[0] || hit.tagName : 'nothing'));
    if (!e.classList.contains('pm-btn')) continue;
    pm += 1;
    if (pb && (Math.abs(b.width - pb.width) > 0.6 || Math.abs(b.height - pb.height) > 0.6)) fails.push(label + ' is ' + r0(b.width) + ' by ' + r0(b.height) + ', not the ' + r0(pb.width) + ' by ' + r0(pb.height) + ' of Previous');
    if (pb && Math.abs((b.top + b.bottom) / 2 - (pb.top + pb.bottom) / 2) > 0.6) fails.push(label + ' sits ' + r0((b.top + b.bottom) / 2 - (pb.top + pb.bottom) / 2) + ' px off the line of Previous');
    if (e.classList.contains('on')) {
      lit[label] = label === 'Repeat' ? e.getAttribute('data-repeat') : true;
      if (getComputedStyle(e).borderTopColor === prevBorder) fails.push(label + ' is lit but drawn as off');
    }
    const badge = e.querySelector('.pm-one');
    if (badge) {
      const bb = badge.getBoundingClientRect();
      if (bb.width < 1 || bb.height < 1) fails.push('the "1" badge is not drawn');
      else {
        if (bb.left < 0 || bb.top < 0 || bb.right > 2560 || bb.bottom > 720) fails.push('the "1" badge leaves the stage');
        const top = document.elementFromPoint(Math.round((bb.left + bb.right) / 2), Math.round((bb.top + bb.bottom) / 2));
        if (!top || !badge.contains(top)) fails.push('the "1" badge is covered');
      }
    }
  }
  const kicker = document.querySelector('.u-player .u-src');
  return { found: true, order, lit, pm, width: Math.round(r.width), kicker: kicker ? kicker.textContent : null, fails };
}

export default {
  name: 'music-play-modes',
  fit: {
    variants: [
      variant(SP, SPOTIFY),
      variant(SP_LIT, `${SPOTIFY}&spotifyshuffle=on&spotifyrepeat=track`),
      variant(SP_OUT, `${SPOTIFY}&spotify=signedout`),
      variant(YT, `${QUEUE}&wtab=listen`),
      variant(YT_LIT, `${QUEUE}&wtab=listen&ytpm=shuffle,one`),
      variant(FOOT_LIT, `${QUEUE}&wtab=listen&ytpm=shuffle,all`, { click: `${SWITCH} >> grow` }),
      variant(WATCH, `${QUEUE}&wtab=watch&wlook=sky`),
      variant(PC, `${PC_APP}&pcmodes=on`),
      variant(PC_LIT, `${PC_APP}&pcmodes=shuffle,one`),
      variant(PC_NONE, PC_APP),
      variant(LW, WATCH_LIST, { late: true }),
      variant(LW_LIT, `${WATCH_LIST}&wpm=shuffle,all`, { late: true }),
      variant(LW_ONE, WATCH_ONE, { late: true }),
    ],
    measurements: { musicPlayModes: measurePlayModes },
    rules: {
      musicPlayModes: (variant, results, emit) => {
        const want = WANT[variant.name];
        const m = results.musicPlayModes;
        if (!want || !m) return false;
        const fails = (m.fails || []).slice();
        if (!m.found) fails.push('no ' + want.at);
        else {
          if (want.kicker && m.kicker !== want.kicker) fails.push('the player says "' + m.kicker + '", not "' + want.kicker + '"');
          if (want.order === null) {
            if (m.pm) fails.push(m.pm + ' shuffle or repeat button(s) show, none wanted');
          } else {
            const start = m.order.slice(0, want.order.length);
            if (start.join(', ') !== want.order.join(', ')) fails.push('the player starts [' + start.join(', ') + '], not [' + want.order.join(', ') + ']');
            for (const k of ['Shuffle', 'Repeat']) if ((m.lit[k] || false) !== (want.lit[k] || false)) fails.push(k + ' lit is ' + (m.lit[k] || 'off') + ' (' + (want.lit[k] || 'off') + ')');
          }
        }
        for (const f of fails) emit(`  FAIL music play modes: ${f}`);
        if (fails.length) return true;
        const lit = Object.entries(m.lit).map(([k, v]) => k + (v === true ? '' : ' ' + v)).join(' and ');
        emit(`  ok   music play modes: ${want.order ? '[' + m.order.join(' ') + ']' : 'no shuffle or repeat'} in ${m.width} px, every button inside and topmost${lit ? ', lit ' + lit : ''}`);
        return false;
      },
    },
    breaks: {
      'mpm-unlit': { css: '.u-rd.pm-btn.on { border-color: var(--line) !important; }', expect: /^ *FAIL music play modes: (Shuffle|Repeat) is lit but drawn as off/m, appliesTo: (v) => v.name === SP_LIT },
      'mpm-no-badge': { css: '.pm-one { display: none !important; }', expect: /^ *FAIL music play modes: the "1" badge is not drawn/m, appliesTo: (v) => v.name === YT_LIT },
      'mpm-foot-small': { css: '.yt-foot .pm-btn { width: 28px !important; height: 28px !important; }', expect: /^ *FAIL music play modes: (Shuffle|Repeat) is 28 by 28, not the/m, appliesTo: (v) => v.name === FOOT_LIT },
      'mpm-pc-unlit': { css: '.u-rd.pm-btn.on { border-color: var(--line) !important; }', expect: /^ *FAIL music play modes: (Shuffle|Repeat) is lit but drawn as off/m, appliesTo: (v) => v.name === PC_LIT },
      'mpm-watch-unlit': { css: '.u-rd.pm-btn.on { border-color: var(--line) !important; }', expect: /^ *FAIL music play modes: (Shuffle|Repeat) is lit but drawn as off/m, appliesTo: (v) => v.name === LW_LIT },
      'mpm-covered': { css: '.u-transport { position: relative !important; } .u-transport::after { content: ""; position: absolute; inset: 0; z-index: 5; }', expect: /^ *FAIL music play modes: the topmost thing at the centre of (Shuffle|Previous)/m, appliesTo: (v) => v.name === SP },
    },
  },
};
