// Under the clock on Unwind (vote W3, D): three pins, then the volume, a Snooze pill and an Office speaker pill (each with its popover), on both tabs, and Up next
// keeping one song on Listen. One area file: gallery states, fit variants, the in-page measurement, its rule and the
// deliberate breaks. The mock list, pins, level and timer are invented (see `devMocks/watch.ts`: wpins, wvol, wsleep, wrows).

const BASE = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&watch=mock&wlook=sky';
const LISTEN = 'hz=unwind&at=2026-11-11T22%3A30%3A00-08%3A00&clock=review&weather=ok&audio=demo&watch=mock&wtab=listen&wpins=three';
const CHIP_TIP = "Stops the wall's video and pauses the player shown on Listen";
const OFFICE = 'officespk=playing&np=skip';
const LOUD = '.u-office >> focus:.u-op .sound-slider input >> type:.u-op .sound-slider input=55 >> focus:.u-op .u-op-btn.grow';

const state = (name, extra, expect, actions) => ({
  screen: 'unwind',
  name: `under the clock: ${name}`,
  query: `${extra.startsWith('hz=') ? extra : `${BASE}&${extra}`}`,
  custom: true,
  ...(Array.isArray(expect) || typeof expect === 'string' ? { expect } : expect),
  ...(actions ? { actions } : {}),
});

const states = [
  state('Watch at rest, three pins', 'wlist=three&wpins=three', ['Night drive mix', 'Lofi beats radio, live', 'pixel_harbor', 'Snooze']),
  state('Watch shown, the first pin playing and lit', 'wlist=three&wpins=three&wplay=0&wrows=shown', ['Night drive mix', 'Snooze']),
  state('nothing pinned, three dashed places', 'wlist=three&wpins=none', ['Add a pin', 'Snooze']),
  state('one pin', 'wlist=three&wpins=one&wrows=shown', ['Night drive mix', 'Add a pin']),
  state('long labels on two lines', 'wlist=three&wpins=long&wrows=shown', ['Night drive mix for the long way home']),
  state('a pin whose item left the Watch list', 'wlist=three&wpins=gone&wrows=shown', ['Add a pin']),
  state('the add menu open', 'wlist=three&wpins=one&wrows=shown', ['Pin from the Watch list', 'pixel_harbor', '!Night drive mix, '], '.u-pinslot:nth-child(2) .u-pin'),
  state('the add menu with an empty Watch list', 'wlist=none&wpins=none', ['Add a video to the Watch list first.', 'Open Watch'], '.u-pinslot:nth-child(1) .u-pin'),
  state("a pin's right-click menu", 'wlist=three&wpins=three&wrows=shown', ['Replace', 'Remove'], 'ctx:.u-pinslot:nth-child(1) .u-pin'),
  state('the sleep timer running', 'wlist=three&wpins=three&wplay=0&wsleep=24&wrows=shown', ['24 min']),
  state('after the timer ended', 'wlist=three&wpins=three&wplay=0&wsleep=end', ['Stopped by the sleep timer.']),
  state('Twitch playing, the volume disabled', 'wlist=three&wpins=three&wplay=2&wrows=shown', ['Live on the wall', 'Twitch keeps its own volume. Use the sound control on the video.'], 'hover:.u-snd'),
  state('muted', 'wlist=three&wpins=three&wplay=0&wrows=shown&wvol=40', { expectNote: 'the sound button shows the muted glyph and the slider is dimmed after the click' }, '.u-snd'),
  state('the row with the Office pill, Snooze resting', `wlist=three&wpins=three&wrows=shown&${OFFICE}`, ['Snooze', 'Office']),
  state('the row with the Office pill, Snooze running with its bar', `wlist=three&wpins=three&wplay=0&wsleep=24&wrows=shown&${OFFICE}`, ['24 min', 'Office']),
  state('the Snooze picker, timer off', `wlist=three&wpins=three&wrows=shown&${OFFICE}`, ['Stop the music in', '30 min', '60 min', '90 min', '!Turn off'], '.u-sleep'),
  state('the Snooze picker, timer running', `wlist=three&wpins=three&wplay=0&wsleep=24&wrows=shown&${OFFICE}`, ['Stops at', '30 min', '90 min', 'Turn off'], '.u-sleep'),
  state('the Office popover, playing music with back and next', `wlist=three&wpins=three&wrows=shown&${OFFICE}`, ['Office Speaker', 'Now playing', 'Midnight City', 'M83', '!M83 on Office', 'Pause all', 'All Speakers', 'Choose a favorite'], '.u-office'),
  state('the Office popover, above 40 asks first', `wlist=three&wpins=three&wrows=shown&${OFFICE}`, ['Set Office to 55? That is louder than 40.', 'Set 55', 'Cancel'], LOUD),
  state('the Office popover, the PC on line in', 'wlist=three&wpins=three&wrows=shown&officespk=pc', ['PC audio', 'Line in from this PC', 'Pause all'], '.u-office'),
  state('the Office popover, favorites open', `wlist=three&wpins=three&wrows=shown&${OFFICE}`, ['Quiet Radio', 'Sunny Beats', 'Lo-fi Room'], '.u-office >> .u-op .sound-fav-btn'),
  state('the Office popover, loading', 'wlist=three&wpins=three&wrows=shown&officespk=loading', ['Reading'], '.u-office'),
  state('the Office popover, offline with Try now', 'wlist=three&wpins=three&wrows=shown&officespk=offline', ['Offline', 'Sonos cannot be reached. Checks again every 30 seconds.', 'Try now'], '.u-office'),
  state('Listen, Spotify playing, Up next keeps one song', LISTEN, ['Up next', '!Lantern Song 4']),
  state('Listen, nothing playing, the volume disabled', `${LISTEN}&spotifyplay=none&media=none`, ['Nothing playing'], 'hover:.u-snd'),
  state('autoplay refused and waiting for a click, the rows still work', 'wlist=three&wpins=three&wplay=0&wstate=refused&wrows=shown', ['Lofi beats radio, live'], '.u-pinslot:nth-child(2) .u-pin'),
  state('the tip on the Snooze pill', 'wlist=three&wpins=three&wrows=shown', [CHIP_TIP], 'hover:.u-sleep'),
];

/**
 * In the page (self-contained: it is serialised into the page). With `uccheck=rows` the two rows (row one at wall y 272,
 * 48 tall; row two at 330, 40 tall; both from x 124 to 594), the three pins (151 wide, inside the wing, clear of the tabs and
 * each other), every control 40 to 48 px tall, text 16 px or more, a long label on two lines inside its pill, the rows
 * present and readable at rest, and the office slot empty and taking no pointer. With `uccheck=next` Up next starts at y
 * 382, shows one row and ends above y 457. With `uccheck=menu` the open pin menu lies inside the wall, right of the rail.
 * With `uccheck=block` the left block of Watch (up to two title lines and a channel line) never overlaps the two rows.
 */
const measureUnderClock = () => {
  const mode = new URLSearchParams(location.search).get('uccheck');
  if (!mode) return null;
  try {
    return check(mode);
  } catch (e) {
    return { fails: ['under the clock: the check broke: ' + e.message], mode };
  }
  function check(mode) {
    const fails = [];
    const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    const near = (a, b, d) => Math.abs(a - b) <= d;
    const px = (e, prop) => parseFloat(getComputedStyle(e)[prop]);
    const meet = (a, b) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
    const where = (r) => [r.l, r.t, r.r, r.b].map(Math.round).join(',');
    const effective = (e) => { let o = 1; for (let n = e; n && n.nodeType === 1; n = n.parentElement) o *= Number(getComputedStyle(n).opacity); return o; };
    const quick = document.querySelector('.u-quick');
    if (mode === 'next') {
      const next = document.querySelector('.u-next');
      if (!next) return { fails: ['under the clock: no Up next on Listen'], mode };
      const n = R(next);
      const rows = [...next.querySelectorAll('.u-next-row')];
      if (!near(n.t, 382, 2)) fails.push('Up next starts at y ' + Math.round(n.t) + ' (382 plus or minus 2)');
      if (rows.length !== 1) fails.push('Up next shows ' + rows.length + ' rows (one)');
      const end = Math.max(n.b, ...rows.map((r) => R(r).b));
      if (end > 457) fails.push('Up next ends at y ' + Math.round(end) + ' (above 457, Watt\'s head)');
      return { fails, mode };
    }
    if (mode === 'block') {
      const now = document.querySelector('.w-now');
      if (!now || !quick) return { fails: ['under the clock: no left block or no rows to compare'], mode };
      const n = R(now);
      for (const [name, e] of [['the pins', document.querySelector('.u-pins')], ['the volume row', document.querySelector('.u-qsound')]]) {
        const r = R(e);
        if (meet(n, r)) fails.push('the left block at ' + where(n) + ' overlaps ' + name + ' at ' + where(r));
        else if (n.l >= r.l && n.l - r.r < 8 && n.t < r.b && n.b > r.t) fails.push('the left block at ' + where(n) + ' is under 8 px from ' + name + ' at ' + where(r));
      }
      return { fails, mode };
    }
    if (mode === 'menu') {
      const menu = document.querySelector('.u-pin-menu');
      if (!menu) return { fails: ['under the clock: no pin menu is open'], mode };
      const m = R(menu);
      if (m.l < 123.5 || m.r > 2560.5 || m.t < 0 || m.b > 720.5) fails.push('the open menu is at ' + where(m) + ', outside the wall or under the rail (x 124 and right, inside 2560 by 720)');
      const small = [...menu.querySelectorAll('.u-pin-menu-title, button span, .u-pin-menu-note')].filter((e) => px(e, 'fontSize') < 15.99);
      if (small.length) fails.push('text under 16 px in the menu (' + Math.round(px(small[0], 'fontSize')) + ' px)');
      return { fails, mode };
    }
    if (mode === 'row') {
      // The row with both pills: the Snooze pill 104 wide, the Office pill 108 wide, each 40 tall inside the row, apart, right of the value,
      // the slider keeping room, labels on one line inside their pills at 16 px or more, and the drained bar inside a running Snooze pill.
      const row = document.querySelector('.u-qsound');
      const snooze = document.querySelector('.u-sleep');
      const office = document.querySelector('.u-office');
      if (!row || !snooze || !office) return { fails: ['under the clock: the row has no Snooze pill or no Office pill'], mode };
      const rr = R(row);
      const a = R(snooze);
      const b = R(office);
      if (!near(a.w, 104, 1)) fails.push('the Snooze pill is ' + Math.round(a.w * 10) / 10 + ' px wide (104)');
      if (!near(b.w, 108, 1)) fails.push('the Office pill is ' + Math.round(b.w * 10) / 10 + ' px wide (108)');
      for (const [name, r] of [['Snooze', a], ['Office', b]]) {
        if (r.h < 39.5) fails.push('the ' + name + ' pill is ' + Math.round(r.h * 10) / 10 + ' px tall (40 or more)');
        if (r.l < rr.l - 0.5 || r.r > rr.r + 0.5 || r.t < rr.t - 0.5 || r.b > rr.b + 0.5) fails.push('the ' + name + ' pill at ' + where(r) + ' is outside its row ' + where(rr));
      }
      if (meet(a, b) || b.l - a.r < 7) fails.push('the two pills at ' + where(a) + ' and ' + where(b) + ' touch or overlap (8 px apart)');
      const val = R(document.querySelector('.u-qval'));
      if (a.l - val.r < 7) fails.push('the Snooze pill starts ' + Math.round(a.l - val.r) + ' px from the value (8)');
      const track = R(document.querySelector('.u-qvol'));
      if (track.w < 120) fails.push('the slider is ' + Math.round(track.w) + ' px wide (120 or more)');
      for (const [name, pill] of [['Snooze', snooze], ['Office', office]]) {
        const label = pill.querySelector('span');
        const rg = document.createRange();
        rg.selectNodeContents(label);
        const t = R(rg);
        const p = R(pill);
        const line = px(label, 'lineHeight') || px(label, 'fontSize') * 1.2;
        if (label.scrollWidth > label.clientWidth + 1 || t.l < p.l + 4 || t.r > p.r - 4) fails.push('the ' + name + ' label "' + label.textContent.trim() + '" is cut or crowds its pill (' + where(t) + ' in ' + where(p) + ')');
        if (t.h > line * 1.5) fails.push('the ' + name + ' label "' + label.textContent.trim() + '" wraps onto ' + Math.round(t.h / line) + ' lines');
        if (px(label, 'fontSize') < 15.99) fails.push('the ' + name + ' label is ' + Math.round(px(label, 'fontSize')) + ' px (16 or more)');
      }
      const bar = snooze.querySelector('.u-sleep-bar');
      if (bar) {
        const br = R(bar);
        if (br.h < 2 || br.l < a.l - 0.5 || br.r > a.r + 0.5 || br.b > a.b + 0.5) fails.push('the Snooze bar at ' + where(br) + ' is outside its pill at ' + where(a));
      }
      return { fails, mode };
    }
    if (mode === 'pop') {
      // An open popover (Snooze or Office): inside the wall, under its row, within the column, its caret over its own pill, every
      // control 32 px or more, text 16 px or more, labels on one line and not cut.
      const pop = document.querySelector('.u-pop');
      const row = document.querySelector('.u-qsound');
      if (!pop || !row) return { fails: ['under the clock: no popover is open'], mode };
      const pr = R(pop);
      const rr = R(row);
      const own = pop.classList.contains('u-pop-office') ? 'Office' : 'Snooze';
      const pill = R(document.querySelector(own === 'Office' ? '.u-office' : '.u-sleep'));
      if (pr.l < 123.5 || pr.r > 594.5) fails.push('the ' + own + ' popover runs from x ' + Math.round(pr.l) + ' to ' + Math.round(pr.r) + ' (inside the column, 124 to 594)');
      if (pr.t < 0 || pr.b > 720.5) fails.push('the ' + own + ' popover is at ' + where(pr) + ', outside the wall (y 0 to 720)');
      if (pr.t < rr.b + 6) fails.push('the ' + own + ' popover starts at y ' + Math.round(pr.t) + ', not under its row (ends at y ' + Math.round(rr.b) + ')');
      const caret = pop.querySelector('.u-pop-caret');
      if (caret) {
        const c = R(caret);
        const cx = (c.l + c.r) / 2;
        if (cx < pill.l || cx > pill.r) fails.push('the caret of the ' + own + ' popover is at x ' + Math.round(cx) + ', off its pill (x ' + Math.round(pill.l) + ' to ' + Math.round(pill.r) + ')');
      }
      const body = pop.querySelector('.u-pop-body');
      const seen = (e) => { const r = R(e); return r.w > 0 && r.h > 0 && r.t >= R(body).t - 1 && r.b <= R(body).b + 1; };
      for (const e of pop.querySelectorAll('button, input[type=range]')) {
        if (!seen(e) && e.closest('.u-pop-body').scrollHeight > body.clientHeight + 1) continue;
        const h = R(e).h;
        if (h < 31.5) fails.push('a control in the popover is ' + Math.round(h * 10) / 10 + ' px tall (32 or more)');
      }
      for (const e of pop.querySelectorAll('*')) {
        const own = [...e.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
        if (own.length && px(e, 'fontSize') < 15.99) { fails.push('text under 16 px in the popover (' + Math.round(px(e, 'fontSize')) + ' px in "' + e.textContent.trim().slice(0, 20) + '")'); break; }
      }
      // Names the data brings (a track, a favorite) may end in an ellipsis; the words the page owns never do.
      const data = '.u-op-t, .u-op-a, .sound-fav-row span, .u-op-stat';
      for (const e of pop.querySelectorAll('button, .u-op-title, .u-pop-head, .u-op-k')) {
        if (e.matches(data) || e.closest('.sound-fav-row') || !e.textContent.trim()) continue;
        const rg = document.createRange();
        rg.selectNodeContents(e);
        const t = R(rg);
        const line = px(e, 'lineHeight') || px(e, 'fontSize') * 1.2;
        // The speaker's name in the title may take a second line; it is never cut.
        const lines = e.classList.contains('u-op-title') ? 2.6 : 1.6;
        if (e.scrollWidth > e.clientWidth + 1 || t.h > line * lines) fails.push('a label in the popover is cut or wraps ("' + e.textContent.trim().slice(0, 24) + '", ' + e.scrollWidth + ' of ' + e.clientWidth + ' wide, ' + Math.round(t.h) + ' of ' + Math.round(line) + ' tall)');
      }
      // Every line of the speaker's text, and the status chip's row, stays inside the popover with a long name.
      for (const e of pop.querySelectorAll('.u-op-k, .u-op-t, .u-op-a, .u-op-stat, .u-op-line')) {
        const r = R(e);
        if (r.w === 0 || r.h === 0) continue;
        if (r.l < pr.l - 0.5 || r.r > pr.r + 0.5 || r.b > pr.b + 0.5) fails.push('the popover line "' + e.textContent.trim().slice(0, 24) + '" (' + e.className + ') at ' + where(r) + ' is outside the popover ' + where(pr));
      }
      // The status chip and the artist line are never cut: no clipped width, no ellipsis (the artist may wrap to a second line).
      for (const e of pop.querySelectorAll('.u-op-stat, .u-op-a')) {
        if (e.scrollWidth > e.clientWidth + 1 || getComputedStyle(e).textOverflow === 'ellipsis') fails.push('the popover text "' + e.textContent.trim().slice(0, 24) + '" is cut (' + e.scrollWidth + ' of ' + e.clientWidth + ' wide, ' + getComputedStyle(e).textOverflow + ')');
      }
      // An open favorites list is brought into view whole: five favorites or more show inside the popover at once.
      if (own === 'Office' && pop.querySelector('.sound-fav-btn.open')) {
        const b = R(body);
        // A row counts when it is whole inside both the popover body and the list, which clips its own rows.
        const lr = R(pop.querySelector('.sound-fav-list'));
        const shown = [...pop.querySelectorAll('.sound-fav-row')].filter((e) => { const r = R(e); return r.t >= Math.max(b.t, lr.t) - 0.5 && r.b <= Math.min(b.b, lr.b) + 0.5; }).length;
        if (shown < 5) fails.push('the open favorites list shows ' + shown + ' favorites inside the Office popover (5 or more)');
      }
      // The Office popover shows every row, Favorites last, without scrolling, a two-line speaker name included (an open favorites list may scroll).
      if (own === 'Office' && !pop.querySelector('.sound-fav-btn.open') && body.scrollHeight > body.clientHeight + 1) fails.push('the Office popover scrolls: its rows take ' + body.scrollHeight + ' px of ' + body.clientHeight);
      return { fails, mode };
    }
    if (!quick) return { fails: ['under the clock: no rows under the tabs'], mode };
    const row1 = R(document.querySelector('.u-pins'));
    const row2 = R(document.querySelector('.u-qsound'));
    if (!near(row1.t, 272, 1) || !near(row1.h, 48, 0.6)) fails.push('row one is at y ' + Math.round(row1.t) + ', ' + Math.round(row1.h) + ' tall (272, 48)');
    if (!near(row2.t, 330, 1) || !near(row2.h, 40, 0.6)) fails.push('row two is at y ' + Math.round(row2.t) + ', ' + Math.round(row2.h) + ' tall (330, 40)');
    for (const [name, r] of [['one', row1], ['two', row2]]) if (!near(r.l, 124, 1) || !near(r.r, 594, 1.5)) fails.push('row ' + name + ' runs from x ' + Math.round(r.l) + ' to ' + Math.round(r.r) + ' (124 to 594)');
    const tabs = R(document.querySelector('.u-tabs'));
    const pins = [...document.querySelectorAll('.u-pin')].map((e) => ({ e, r: R(e) }));
    if (pins.length !== 3) fails.push('there are ' + pins.length + ' pins (three places)');
    pins.forEach(({ r }, i) => {
      if (!near(r.w, 151, 1)) fails.push('a pin is ' + Math.round(r.w * 10) / 10 + ' px wide (151)');
      if (r.l < row1.l - 0.5 || r.r > row1.r + 0.5) fails.push('a pin at ' + where(r) + ' is outside the wing');
      if (r.t < tabs.b - 0.5) fails.push('a pin at ' + where(r) + ' is over the tabs (they end at y ' + Math.round(tabs.b) + ')');
      if (i > 0 && meet(r, pins[i - 1].r)) fails.push('two pins overlap');
    });
    const controls = [...pins.map((p) => p.e), document.querySelector('.u-snd'), document.querySelector('.u-qvol input'), document.querySelector('.u-sleep'), document.querySelector('.u-office')].filter(Boolean);
    for (const e of controls) {
      const h = R(e).h;
      if (h < 39.5 || h > 48.5) fails.push('a control is ' + Math.round(h * 10) / 10 + ' px tall (40 to 48)');
    }
    const val = document.querySelector('.u-qval');
    const track = document.querySelector('.u-qvol');
    if (val && track && val.textContent.trim()) {
      const rg = document.createRange();
      rg.selectNodeContents(val);
      const t = R(rg);
      const box = R(val);
      if (t.w > box.w + 0.5 || t.l < box.l - 0.5) fails.push('the value "' + val.textContent.trim() + '" is ' + Math.round(t.w) + ' px wide, past its ' + Math.round(box.w) + ' px box');
      if (box.l - R(track).r < 6) fails.push('the value box starts ' + Math.round(box.l - R(track).r) + ' px from the slider (6 or more, so three digits clear the thumb)');
    }
    const texts = [...document.querySelectorAll('.u-pin-name, .u-pin-add, .u-sleep span, .u-office span, .u-qval')].filter((e) => e.textContent.trim());
    const small = texts.filter((e) => px(e, 'fontSize') < 15.99);
    if (small.length) fails.push('text under 16 px in the rows (' + Math.round(px(small[0], 'fontSize')) + ' px in "' + small[0].textContent.trim().slice(0, 20) + '")');
    for (const e of document.querySelectorAll('.u-pin-name')) {
      const pill = R(e.closest('.u-pin'));
      const n = R(e);
      const line = px(e, 'lineHeight');
      const wrap = getComputedStyle(e).overflowWrap;
      if (wrap === 'anywhere' || wrap === 'break-word') fails.push('a label may break inside a word (overflow-wrap ' + wrap + ')');
      // A word wider than its label is cut on purpose only when the label says so (FitTitle sets data-cut="x") and the fade over the right edge is drawn.
      const mask = getComputedStyle(e).maskImage || getComputedStyle(e).webkitMaskImage || 'none';
      if (e.scrollWidth > e.clientWidth + 1 && (e.getAttribute('data-cut') !== 'x' || mask === 'none')) fails.push('the word "' + (e.textContent.trim().split(/\s+/).find((w) => w.length > 0) || '').slice(0, 16) + '" runs past its label (a word too long for the pin fades on its line, it is never cut bare)');
      if (n.h > line * 2 + 1) fails.push('a label is ' + Math.round(n.h / line) + ' lines tall (two at most, then an ellipsis)');
      if (n.l < pill.l - 0.5 || n.r > pill.r + 0.5 || n.t < pill.t - 0.5 || n.b > pill.b + 0.5) fails.push('a label at ' + where(n) + ' is outside its pill ' + where(pill));
    }
    if (quick.hasAttribute('data-rest')) {
      const dim = [quick, ...controls].map((e) => [e, effective(e)]).filter(([, o]) => o < 0.6);
      if (dim.length) fails.push('at rest the rows are at opacity ' + Math.round(dim[0][1] * 100) / 100 + ' (0.6 or more: quiet, never gone)');
    }
    const slot = document.querySelector('[data-slot="office-lights"]');
    if (slot && (slot.children.length > 0 || slot.textContent.trim() || getComputedStyle(slot).pointerEvents !== 'none')) fails.push('the office slot is not empty or takes the pointer');
    return { fails, mode };
  }
};

const rule = (variant, results, emit) => {
  const r = results.underclock;
  if (!r) return false;
  for (const f of r.fails) emit(`  FAIL under the clock: ${f}`);
  if (r.fails.length) return true;
  if (r.mode === 'next') emit('  ok   under the clock: Up next starts at y 382, shows one row and ends above y 457');
  else if (r.mode === 'menu') emit('  ok   under the clock: the open menu is inside the wall, right of the rail, text 16 px or more');
  else if (r.mode === 'row') emit('  ok   under the clock: Snooze 104 and Office 108 wide, 40 tall inside the row, apart, labels on one line at 16 px or more, the bar inside its pill');
  else if (r.mode === 'pop') emit('  ok   under the clock: the popover lies inside the column and the wall under its row, its caret over its pill, controls 32 px or more, text 16 px or more, labels not cut');
  else if (r.mode === 'block') emit('  ok   under the clock: the left block of Watch never overlaps the two rows and keeps 8 px from them');
  else emit('  ok   under the clock: rows at y 272 and 330, pins 151 wide inside the wing, controls 40 to 48 px, text 16 px or more, labels inside their pills, present at rest, the office slot empty');
  return false;
};

const Q = '?hz=unwind&at=2026-11-11T10:24:00-08:00&long=1&agents=3&watch=mock&wlook=sky';
const Q0 = '?hz=unwind&at=2026-11-11T10:24:00-08:00&long=1&agents=3&watch=mock';
const V = {
  blockSky: 'Under the clock, the left block, whole sky',
  rest: 'Under the clock, Watch at rest, three pins',
  long: 'Under the clock, Watch, long labels',
  none: 'Under the clock, Watch, nothing pinned',
  shown: 'Under the clock, Watch shown, the first pin playing',
  listen: 'Under the clock, Listen, Spotify playing',
  menuLeft: 'Under the clock, the add menu from the second place',
  menuRight: 'Under the clock, the add menu from the third place',
  rowOffice: 'Under the clock, Snooze resting and the Office pill',
  rowRunning: 'Under the clock, Snooze running and the Office pill',
  popSnooze: 'Under the clock, the Snooze picker, timer off',
  popSnoozeOn: 'Under the clock, the Snooze picker, timer running',
  popOffice: 'Under the clock, the Office popover, playing music',
  popFav: 'Under the clock, the Office popover, favorites open',
  popPc: 'Under the clock, the Office popover, the PC on line in',
  popOff: 'Under the clock, the Office popover, offline',
  popLoad: 'Under the clock, the Office popover, loading',
  popLong: 'Under the clock, the Office popover, a long speaker name',
  popAway: 'Under the clock, the Office popover, Office outside the current group',
};
const block = (look) => ({ name: look === 'sky' ? V.blockSky : `Under the clock, the left block, ${look}`, q: `${Q0}&wlook=${look}&wlist=three&wpins=three&wplay=0&wmeta=long&wrows=shown&uccheck=block`, checks: ['.w-now', '.u-quick'] });
const variants = [
  ...['feather', 'sky', 'sun', 'drivein', 'holo'].map(block),
  { name: V.rest, q: `${Q}&wlist=three&wpins=three&uccheck=rows`, checks: ['.u-quick', '.u-pins'] },
  { name: V.long, q: `${Q}&wlist=three&wpins=long&wrows=shown&uccheck=rows`, checks: ['.u-quick', '.u-pins'] },
  { name: V.none, q: `${Q}&wlist=three&wpins=none&uccheck=rows`, checks: ['.u-quick', '.u-pins'] },
  { name: V.shown, q: `${Q}&wlist=three&wpins=three&wplay=0&wrows=shown&uccheck=rows`, checks: ['.u-quick', '.u-pins'] },
  { name: V.listen, q: '?hz=unwind&at=2026-11-11T10:24:00-08:00&long=1&agents=3&audio=demo&watch=mock&wtab=listen&wpins=three&uccheck=next', checks: ['.u-quick', '.u-next'] },
  { name: V.menuLeft, q: `${Q}&wlist=three&wpins=one&wrows=shown&uccheck=menu`, click: '.u-pinslot:nth-child(2) .u-pin', checks: ['.u-pin-menu'] },
  { name: V.menuRight, q: `${Q}&wlist=three&wpins=one&wrows=shown&uccheck=menu`, click: '.u-pinslot:nth-child(3) .u-pin', checks: ['.u-pin-menu'] },
  { name: V.rowOffice, q: `${Q}&wlist=three&wpins=three&${'officespk=playing&np=skip'}&uccheck=row`, checks: ['.u-quick', '.u-office'] },
  { name: V.rowRunning, q: `${Q}&wlist=three&wpins=three&wplay=0&wsleep=24&wrows=shown&officespk=playing&uccheck=row`, checks: ['.u-quick', '.u-office', '.u-sleep-bar'] },
  { name: V.popSnooze, q: `${Q}&wlist=three&wpins=three&wrows=shown&officespk=playing&uccheck=pop`, click: '.u-sleep', checks: ['.u-pop-snooze'], viewportOnly: true },
  { name: V.popSnoozeOn, q: `${Q}&wlist=three&wpins=three&wplay=0&wsleep=24&wrows=shown&officespk=playing&uccheck=pop`, click: '.u-sleep', checks: ['.u-pop-snooze'], viewportOnly: true },
  { name: V.popOffice, q: `${Q}&wlist=three&wpins=three&wrows=shown&officespk=playing&np=skip&uccheck=pop`, click: '.u-office', checks: ['.u-pop-office'], viewportOnly: true },
  { name: V.popFav, q: `${Q}&wlist=three&wpins=three&wrows=shown&officespk=playing&np=skip&uccheck=pop`, click: '.u-office >> .u-op .sound-fav-btn', checks: ['.u-pop-office'], viewportOnly: true },
  { name: V.popPc, q: `${Q}&wlist=three&wpins=three&wrows=shown&officespk=pc&uccheck=pop`, click: '.u-office', checks: ['.u-pop-office'], viewportOnly: true },
  { name: V.popOff, q: `${Q}&wlist=three&wpins=three&wrows=shown&officespk=offline&uccheck=pop`, click: '.u-office', checks: ['.u-pop-office', '.u-op-off'], viewportOnly: true },
  { name: V.popLong, q: `${Q}&wlist=three&wpins=three&wrows=shown&officespk=long&np=skip&uccheck=pop`, click: '.u-office', checks: ['.u-pop-office'], viewportOnly: true },
  { name: V.popAway, q: `${Q}&wlist=three&wpins=three&wrows=shown&officespk=away&np=skip&uccheck=pop`, click: '.u-office', checks: ['.u-pop-office', '.u-op-note'], viewportOnly: true },
  { name: V.popLoad, q: `${Q}&wlist=three&wpins=three&wrows=shown&officespk=loading&uccheck=pop`, click: '.u-office', checks: ['.u-pop-office', '.u-op-skel'], viewportOnly: true },
];

const on = (...names) => (v) => names.includes(v.name);

export default {
  name: 'under-clock',
  gallery: { states },
  fit: {
    variants: variants.map((v) => ({ ...v, still: true })), // no rule here reads a canvas
    measurements: { underclock: measureUnderClock },
    rules: { underclock: rule },
    breaks: {
      'underclock-rows': { css: '.u-quick { top: 300px !important; }', expect: /^ *FAIL under the clock: row one is at y \d+/m, appliesTo: on(V.rest) },
      'underclock-pin-width': { css: '.u-pin { width: 200px !important; flex: none !important; }', expect: /^ *FAIL under the clock: a pin is [\d.]+ px wide/m, appliesTo: on(V.rest) },
      'underclock-control-height': { css: '.u-sleep { height: 30px !important; }', expect: /^ *FAIL under the clock: a control is [\d.]+ px tall/m, appliesTo: on(V.rest) },
      'underclock-slider-height': { css: '.u-qvol input { height: 30px !important; }', expect: /^ *FAIL under the clock: a control is [\d.]+ px tall/m, appliesTo: on(V.rest) },
      'underclock-value': { css: '.u-qval { width: 18px !important; }', expect: /^ *FAIL under the clock: the value "\d+" is \d+ px wide/m, appliesTo: on(V.rest) },
      'underclock-word': { css: ".u-pin-name { font-size: 40px !important; max-height: none !important; } .u-pin-name[data-cut='x'] { -webkit-mask-image: none !important; mask-image: none !important; }", expect: /^ *FAIL under the clock: the word "[^"]+" runs past its label/m, appliesTo: on(V.long) },
      'underclock-block': { css: '.w-now { left: 300px !important; }', expect: /^ *FAIL under the clock: the left block at [\d,]+ overlaps the pins/m, appliesTo: on(V.blockSky) },
      'underclock-text': { css: '.u-pin-name { font-size: 13px !important; }', expect: /^ *FAIL under the clock: text under 16 px in the rows/m, appliesTo: on(V.rest) },
      'underclock-two-lines': { css: '.u-pin-name { font-size: 30px !important; max-height: none !important; }', expect: /^ *FAIL under the clock: a label is \d+ lines tall/m, appliesTo: on(V.long) },
      'underclock-rest': { css: '.u-quick[data-rest] { opacity: 0 !important; }', expect: /^ *FAIL under the clock: at rest the rows are at opacity/m, appliesTo: on(V.rest) },
      'underclock-next': { css: '.u-wing .u-next { top: 300px !important; }', expect: /^ *FAIL under the clock: Up next starts at y \d+/m, appliesTo: on(V.listen) },
      'underclock-slot': { css: '[data-slot="office-lights"] { pointer-events: auto !important; }', expect: /^ *FAIL under the clock: the office slot is not empty/m, appliesTo: on(V.rest) },
      'underclock-office-width': { css: '.u-office { width: 170px !important; }', expect: /^ *FAIL under the clock: the Office pill is [\d.]+ px wide/m, appliesTo: on(V.rowOffice) },
      'underclock-snooze-label': { css: '.u-sleep { width: 60px !important; }', expect: /^ *FAIL under the clock: the Snooze label "[^"]+" is cut or crowds its pill/m, appliesTo: on(V.rowOffice) },
      'underclock-pop-column': { css: '.u-pop-office { left: 300px !important; }', expect: /^ *FAIL under the clock: the Office popover runs from x/m, appliesTo: on(V.popOffice) },
      'underclock-pop-wall': { css: '.u-pop { top: 500px !important; max-height: none !important; }', expect: /^ *FAIL under the clock: the (Office|Snooze) popover is at [\d,]+, outside the wall/m, appliesTo: on(V.popFav) },
      'underclock-pop-caret': { css: '.u-pop-caret { left: 20px !important; }', expect: /^ *FAIL under the clock: the caret of the Office popover/m, appliesTo: on(V.popOffice) },
      'underclock-pop-control': { css: '.u-op-btn, .u-pop-opt { height: 24px !important; }', expect: /^ *FAIL under the clock: a control in the popover is [\d.]+ px tall/m, appliesTo: on(V.popOffice) },
      'underclock-pop-text': { css: '.u-op-k { font-size: 12px !important; }', expect: /^ *FAIL under the clock: text under 16 px in the popover/m, appliesTo: on(V.popOffice) },
      'underclock-pop-label': { css: '.u-op-btn { width: 60px !important; flex: none !important; }', expect: /^ *FAIL under the clock: a label in the popover is cut or wraps/m, appliesTo: on(V.popOffice) },
      'underclock-pop-favlist': { css: '.u-op .sound-fav-list { max-height: 96px !important; }', expect: /^ *FAIL under the clock: the open favorites list shows \d+ favorites/m, appliesTo: on(V.popFav) },
      'underclock-pop-scroll': { css: '.u-pop-office .u-pop-body { gap: 14px !important; }', expect: /^ *FAIL under the clock: the Office popover scrolls/m, appliesTo: on(V.popLong) },
      'underclock-pop-chip': { css: '.u-op-stat { flex: 0 1 30px !important; min-width: 0 !important; overflow: hidden !important; } .u-op-a { white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }', expect: /^ *FAIL under the clock: the popover text "[^"]*" is cut/m, appliesTo: on(V.popLong) },
      'underclock-menu': { css: '.u-pin-menu { left: -200px !important; }', expect: /^ *FAIL under the clock: the open menu is at/m, appliesTo: on(V.menuLeft) },
    },
  },
};
