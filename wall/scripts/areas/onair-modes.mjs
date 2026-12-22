// The On Air frame: the modes row, the Recording page, the Presenting page and the idle page (nothing on air).
// Gallery states, fit variants, the `onair2` measurement and its deliberate breaks live here; the two big review scripts are not edited for it.

const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const HEAD = 'hz=onair&at=' + at + '&clock=review&weather=ok&screen=onair';
// A knob that is given replaces the default; the page reads the first of a repeated knob.
const full = (knobs) => `${HEAD}${/(^|&)show=/.test(knobs) ? '' : '&show=typical'}${/(^|&)marks=/.test(knobs) ? '' : '&marks=2'}${knobs ? '&' + knobs : ''}`;
const galleryQuery = (knobs) => full(knobs);
const fitQuery = (knobs) => `?${full(knobs)}`;
const state = (name, knobs, expect, actions) => ({ screen: 'onair', name: 'on air v2: ' + name, query: galleryQuery(knobs), custom: true, expect, actions });
const checks = ['.oa2 .oa2-modes', '.oa2 .oa2-why'];
const variant = (name, knobs, extra = {}) => ({ name: 'On Air v2, ' + name, q: fitQuery(knobs), checks, ...extra });

const REC = 'rec=1&oatake=3';
const MEET = 'call=teams&camera=1&meetnow=1';
const KEYS = '.oa2-reckeys .key-tile';

// Runs in the page: nothing here may refer to anything outside this function.
function measureOnAir2() {
  const fails = [];
  const root = document.querySelector('.oa2');
  const want = new URLSearchParams(location.search).get('screen') === 'onair';
  if (!root) return want ? ['on air v2: the new frame did not open'] : [];
  const r1 = (n) => Math.round(n * 10) / 10;
  const mode = root.getAttribute('data-mode');
  // A comment row scrolled wholly out of the comments list is not on screen (the list scrolls).
  // Only when the log really clips (overflow auto, scroll, hidden or clip); otherwise the rows are measured as they are.
  const clips = (l) => ['auto', 'scroll', 'hidden', 'clip'].includes(getComputedStyle(l).overflowY);
  const scrolledOut = (e) => {
    const l = e.closest && e.closest('.oa2-cms[role="log"], .oa-notes-fmt');
    if (!l || l === e || !clips(l)) return false;
    const b = e.getBoundingClientRect();
    const lb = l.getBoundingClientRect();
    return b.bottom <= lb.top + 0.5 || b.top >= lb.bottom - 0.5;
  };
  // A box as drawn: inside the comments list it is clipped to the list (the list scrolls).
  const drawn = (e) => {
    const b = e.getBoundingClientRect();
    const l = e.closest && e.closest('.oa2-cms[role="log"], .oa-notes-fmt');
    if (!l || l === e || !clips(l)) return b;
    const lb = l.getBoundingClientRect();
    return { left: b.left, right: b.right, top: Math.max(b.top, lb.top), bottom: Math.min(b.bottom, lb.bottom) };
  };
  const visible = (e) => {
    const b = e.getBoundingClientRect();
    if (b.width === 0 && b.height === 0) return false;
    if (scrolledOut(e)) return false;
    const cs = getComputedStyle(e);
    return cs.display !== 'none' && cs.visibility !== 'hidden';
  };
  const boxes = {
    '.oa2-modes': [124, 24, 640, 40],
    ...(mode === 'none' ? { '.oa2-idletimer': [124, 76, 640, 166], '.oa2-lastair': [124, 262, 640, 150], '.oa2-ready-1': [800, 24, 344, 172], '.oa2-ready-2': [1168, 24, 344, 172], '.oa2-ready-3': [1536, 24, 344, 172], '.oa2-idlenotes': [800, 212, 1080, 298], '.oa2-checklist': [1920, 24, 620, 190], '.oa2-lights-idle': [1920, 308, 620, 202] } : {}),
    ...(mode === 'rec' ? { '.oa2-marks': [124, 84, 640, 230], '.oa2-recorder': [124, 336, 640, 104], '.oa2-outline': [800, 24, 890, 486], '.oa2-take': [1720, 24, 820, 166], '.oa2-reckeys': [1720, 202, 820, 110], '.oa2-lights-rec': [1720, 328, 820, 154] } : {}),
    ...(mode === 'meet' ? { '.oa2-talk': [124, 76, 640, 166], '.oa2-callchips': [124, 250, 640, 36], '.oa2-meeting': [124, 298, 640, 212], '.oa2-speaker': [800, 24, 1080, 486], '.oa2-callkeys': [1920, 24, 620, 192], '.oa2-lights-meet': [1920, 348, 620, 154] } : {}),
  };
  // Editing the idle page's notes opens the card over the three Get ready cards, at the full 486 px.
  if (mode === 'none' && document.querySelector('.oa2-idlenotes.oa2-notes-editing')) boxes['.oa2-idlenotes'] = [800, 24, 1080, 486];
  const empty = mode === 'meet' ? ['.oa2-empty-meet', [1920, 230, 620, 104]] : null;
  const expected = Object.keys(boxes).length;
  const found = Object.keys(boxes).filter((s) => document.querySelector('.oa2 ' + s)).length;
  if (found !== expected) fails.push('on air v2: ' + found + ' of ' + expected + ' blocks are on the ' + mode + ' page');
  // Every block inside its table box (1 px of slack), and everything in it too.
  for (const [sel, [x, y, w, h]] of Object.entries(boxes)) {
    const el = document.querySelector('.oa2 ' + sel);
    if (!el) continue;
    const b = el.getBoundingClientRect();
    const growsTo = sel === '.oa2-modes' ? 60 : 0;
    const hBad = growsTo ? b.height < h - 1 || b.height > growsTo : Math.abs(b.height - h) > 1;
    if (Math.abs(b.left - x) > 1 || Math.abs(b.top - y) > 1 || Math.abs(b.width - w) > 1 || hBad) {
      fails.push('on air v2: ' + sel + ' is at x ' + r1(b.left) + ', y ' + r1(b.top) + ', ' + r1(b.width) + ' by ' + r1(b.height) + ' and should be at x ' + x + ', y ' + y + ', ' + w + ' by ' + h);
      continue;
    }
    for (const c of el.querySelectorAll('*')) {
      if (!visible(c)) continue;
      const cb = drawn(c);
      if (cb.left < x - 1 || cb.right > x + w + 1 || cb.top < y - 1 || cb.bottom > y + (growsTo || h) + 1) {
        fails.push('on air v2: ' + sel + ' holds ' + (c.className && c.className.baseVal === undefined ? '.' + String(c.className).split(' ')[0] : c.tagName) + ' at x ' + r1(cb.left) + ' to ' + r1(cb.right) + ', y ' + r1(cb.top) + ' to ' + r1(cb.bottom) + ', outside its box (x ' + x + ' to ' + (x + w) + ', y ' + y + ' to ' + (y + h) + ')');
        break;
      }
    }
  }
  // Nothing of the new frame above wall y 20 or below y 510.
  for (const c of root.querySelectorAll('*')) {
    if (!visible(c)) continue;
    const b = drawn(c);
    if (b.top < 19.5 || b.bottom > 510.5) {
      fails.push('on air v2: ' + (String(c.className).split(' ')[0] || c.tagName) + ' is at y ' + r1(b.top) + ' to ' + r1(b.bottom) + ', outside the band y 20 to 510');
      break;
    }
  }
  // The empty box exists, holds no child and draws nothing, and no block reaches into it.
  if (empty) {
    const el = document.querySelector('.oa2 ' + empty[0]);
    const [x, y, w, h] = empty[1];
    if (!el) fails.push('on air v2: the empty prompter box is missing');
    else {
      const b = el.getBoundingClientRect();
      if (Math.abs(b.left - x) > 1 || Math.abs(b.top - y) > 1 || Math.abs(b.width - w) > 1 || Math.abs(b.height - h) > 1) fails.push('on air v2: the empty prompter box is at x ' + r1(b.left) + ', y ' + r1(b.top) + ', ' + r1(b.width) + ' by ' + r1(b.height));
      const after = getComputedStyle(el, '::after').content;
      const before = getComputedStyle(el, '::before').content;
      if (el.children.length > 0 || (el.textContent || '').trim() !== '') fails.push('on air v2: the empty prompter box holds something');
      if ((after !== 'none' && after !== 'normal') || (before !== 'none' && before !== 'normal')) fails.push('on air v2: the empty prompter box draws ' + (after !== 'none' && after !== 'normal' ? after : before));
      for (const c of root.querySelectorAll(':scope > *')) {
        if (c === el || !visible(c)) continue;
        const cb = c.getBoundingClientRect();
        if (cb.left < x + w && x < cb.right && cb.top < y + h && y < cb.bottom) fails.push('on air v2: ' + (String(c.className).split(' ')[1] || c.className) + ' reaches into the empty prompter box');
      }
    }
  }
  // The reason is never cut: at most two lines, nothing hidden, and inside the modes box.
  const why = root.querySelector('.oa2-why');
  const modes = root.querySelector('.oa2-modes');
  if (why && modes) {
    const wb = why.getBoundingClientRect();
    const mb = modes.getBoundingClientRect();
    if (wb.height > 55) fails.push('on air v2: the reason is ' + r1(wb.height) + ' px tall (three lines are 54)');
    if (why.scrollWidth > why.clientWidth + 1 || why.scrollHeight > why.clientHeight + 1) fails.push('on air v2: the reason is cut');
    if (wb.left < mb.left - 0.5 || wb.right > mb.right + 0.5 || wb.top < mb.top - 0.5 || wb.bottom > mb.bottom + 0.5) fails.push('on air v2: the reason is outside the modes row');
  }
  // The status line under a timer is never cut: it wraps to at most two lines and stays inside its timer card.
  for (const sub of root.querySelectorAll('.oa2-timer .oa2-sub')) {
    if (!visible(sub)) continue;
    const card = sub.closest('.oa2-take, .oa2-talk, .oa2-showtimer, .oa2-idletimer');
    const sb = sub.getBoundingClientRect();
    const lines = Math.round(sb.height / 22);
    const txt = (sub.textContent || '').slice(0, 60);
    if (card && sb.bottom > card.getBoundingClientRect().bottom + 0.5) fails.push('on air v2: the status line is cut: it runs below its timer card: ' + txt);
    else if (lines > 2) fails.push('on air v2: the status line is cut: ' + lines + ' lines: ' + txt);
    else if (sub.scrollHeight > sub.clientHeight + 1 || sub.scrollWidth > sub.clientWidth + 1) fails.push('on air v2: the status line is cut: ' + txt);
  }
  // The studio keys result line (the brief) is never cut: no ellipsis, no clipped text, at most two lines, inside the heading row,
  // the heading row clear of the keys, and the grown box clear of the stage box under it (wall y 230).
  const brief = root.querySelector('.oa2-brief');
  if (brief) {
    const bb = brief.getBoundingClientRect();
    const cs = getComputedStyle(brief);
    const hd = brief.closest('.oa2-hd');
    const sk = brief.closest('.oa2-studiokeys');
    const grid = sk && sk.querySelector('.oa2-skgrid');
    if (cs.textOverflow === 'ellipsis' || brief.className.includes('ellipsis')) fails.push('on air v2: the result line ends in an ellipsis');
    if (brief.scrollWidth > brief.clientWidth + 1 || brief.scrollHeight > brief.clientHeight + 1) fails.push('on air v2: the result line is cut');
    if (bb.height > 37) fails.push('on air v2: the result line is ' + r1(bb.height) + ' px tall (two lines are 36)');
    if (hd) {
      const hb = hd.getBoundingClientRect();
      if (bb.left < hb.left - 0.5 || bb.right > hb.right + 0.5 || bb.top < hb.top - 0.5 || bb.bottom > hb.bottom + 0.5) fails.push('on air v2: the result line is outside its heading row');
      for (const c of hd.querySelectorAll(':scope > *')) {
        if (c === brief) continue;
        const cb = c.getBoundingClientRect();
        if (bb.left < cb.right && cb.left < bb.right && bb.top < cb.bottom && cb.top < bb.bottom) fails.push('on air v2: the result line overlaps ' + (String(c.className).split(' ')[0] || c.tagName));
      }
      if (grid && grid.getBoundingClientRect().top < hd.getBoundingClientRect().bottom - 0.5) fails.push('on air v2: the studio keys reach into the heading row');
    }
    if (sk && sk.getBoundingClientRect().bottom > 230.5) fails.push('on air v2: the studio keys box ends at y ' + r1(sk.getBoundingClientRect().bottom) + ', under y 230');
  }
  // The small clock: its right edge is the left column's, and it touches nothing else in the column. Recording has its marks heading there, so no clock.
  const clock = root.querySelector('.oa2-clock .meet-time');
  if (mode === 'rec') {
    if (clock) fails.push('on air v2: the clock is drawn over the marks heading');
  } else if (!clock) fails.push('on air v2: the clock is missing');
  else {
    const b = clock.getBoundingClientRect();
    if (Math.abs(b.right - 764) > 1) fails.push('on air v2: the clock ends at x ' + r1(b.right) + ' and should end at the left column edge, x 764');
    for (const c of root.querySelectorAll('.oa2-why, .oa2-seg, .oa2-auto, .oa2-timer .k, .oa2-timer .oa-time, .oa2-timer button, .oa2-timer .oa2-sub')) {
      if (!visible(c)) continue;
      const cb = c.getBoundingClientRect();
      if (b.left < cb.right && cb.left < b.right && b.top < cb.bottom && cb.top < b.bottom) fails.push('on air v2: the clock overlaps ' + (String(c.className).split(' ')[0] || c.tagName));
    }
  }
  // The Get ready cards: what is next on one line with its time whole, and one foot line with the lights left and the button right.
  for (const card of root.querySelectorAll('.oa2-ready')) {
    const cb = card.getBoundingClientRect();
    const next = card.querySelector('.oa2-ready-next');
    const time = card.querySelector('.oa2-ready-time');
    const foot = card.querySelector('.oa2-ready-foot');
    const does = card.querySelector('.oa2-ready-does');
    const go = card.querySelector('.oa2-ready-go');
    if (!next || !foot || !does) {
      fails.push('on air v2: a Get ready card has lost its next line or its foot');
      continue;
    }
    if (next.getBoundingClientRect().height > 27) fails.push('on air v2: what is next takes more than one line (' + r1(next.getBoundingClientRect().height) + ' px)');
    if (time && (time.scrollWidth > time.clientWidth + 1 || time.getBoundingClientRect().right > cb.right - 20)) fails.push('on air v2: the time of the next meeting is cut');
    if (does.scrollWidth > does.clientWidth + 1) fails.push('on air v2: the lights line is cut: ' + does.textContent);
    if (go) {
      const gb = go.getBoundingClientRect();
      const db = does.getBoundingClientRect();
      if (Math.abs((gb.top + gb.bottom) / 2 - (db.top + db.bottom) / 2) > 2 || gb.left < db.right + 8 || Math.abs(cb.right - gb.right - 24) > 4) fails.push('on air v2: Get ready is not at the right of the lights line');
    }
  }
  // The idle notes show five one line notes whole.
  const five = root.querySelector('.oa2-idlenotes:not(.oa2-notes-editing) .oa-notes');
  if (five) {
    const lb = five.getBoundingClientRect();
    const rows = [...five.querySelectorAll(':scope > .oa-note')];
    const whole = rows.filter((n) => n.getBoundingClientRect().bottom <= lb.bottom + 0.5).length;
    if (rows.length >= 5 && rows.slice(0, 5).every((n) => n.getBoundingClientRect().height < 34) && whole < 5) fails.push('on air v2: only ' + whole + ' notes show on the idle page (five should)');
  }
  // Every key tile at least 76 by 76.
  for (const tile of root.querySelectorAll('.key-tile')) {
    const b = tile.getBoundingClientRect();
    if (b.height < 75.5 || b.width < 75.5) fails.push('on air v2: key tile "' + tile.getAttribute('aria-label') + '" is ' + Math.round(b.width) + ' x ' + Math.round(b.height) + ' px (at least 76 by 76)');
  }
  // No text under 16 px.
  for (const e of root.querySelectorAll('*')) {
    if (!visible(e)) continue;
    if (![...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent || '').trim())) continue;
    const px = parseFloat(getComputedStyle(e).fontSize);
    if (px < 15.99) {
      fails.push('on air v2: "' + (e.textContent || '').trim().slice(0, 28) + '" is ' + px + ' px');
      break;
    }
  }
  // The notes are formatted at one size and scroll when long: never cut without a scroll bar, never a "+N more" line.
  const list = root.querySelector('.oa-notes');
  if (root.querySelector('.oa-more')) fails.push('on air v2: a "+N more" line is on the notes card');
  if (list) {
    const over = list.scrollHeight > list.clientHeight + 1;
    if (over && getComputedStyle(list).overflowY !== 'auto') fails.push('on air v2: the notes are cut (' + list.scrollHeight + ' px in ' + list.clientHeight + ') and do not scroll');
    if (over && !list.classList.contains('sb-fade-bottom')) fails.push('on air v2: the long notes have no fade at the foot');
    const odd = [...list.querySelectorAll(':scope > .oa-note:not(.oa-md-h)')].find((n) => Math.abs(parseFloat(getComputedStyle(n).fontSize) - 22) > 0.6);
    if (odd) fails.push('on air v2: a note row is ' + getComputedStyle(odd).fontSize + ' (one size, 22 px)');
  }
  // Editing the notes: the edit box is at least 120 px tall, and every button and the open More menu sit inside the card.
  const ed = root.querySelector('.oa2-notes-ed');
  if (ed) {
    const card = ed.closest('.oa-card').getBoundingClientRect();
    const area = ed.querySelector('.oa2-notes-ta, .oa2-notes-pv');
    if (area && area.getBoundingClientRect().height < 120) fails.push('on air v2: the edit box is only ' + r1(area.getBoundingClientRect().height) + ' px tall (at least 120)');
    for (const b of ed.querySelectorAll('.oa-tb button, .oa2-notes-btns button')) {
      const bb = b.getBoundingClientRect();
      if (bb.width === 0 && bb.height === 0) continue;
      if (bb.left < card.left - 0.5 || bb.right > card.right + 0.5 || bb.top < card.top - 0.5 || bb.bottom > card.bottom + 0.5) {
        fails.push('on air v2: the button "' + (b.getAttribute('aria-label') || (b.textContent || '').trim()) + '" is outside the notes card (x ' + r1(bb.left) + ' to ' + r1(bb.right) + ', y ' + r1(bb.top) + ' to ' + r1(bb.bottom) + ')');
        break;
      }
    }
  }
  // Watt's box and click box overlap no block.
  for (const [label, sel] of [['Watt', '.watt-sheep'], ['Watt click box', '.watt-hit']]) {
    const w = document.querySelector(sel);
    if (!w) continue;
    const wb = w.getBoundingClientRect();
    if (wb.width === 0 && wb.height === 0) continue;
    for (const c of root.querySelectorAll(':scope > *')) {
      if (!visible(c) || c.classList.contains('oa2-empty')) continue;
      const cb = c.getBoundingClientRect();
      if (wb.left < cb.right && cb.left < wb.right && wb.top < cb.bottom && cb.top < wb.bottom) fails.push('on air v2: ' + label + ' at x ' + r1(wb.left) + ' to ' + r1(wb.right) + ', y ' + r1(wb.top) + ' to ' + r1(wb.bottom) + ' overlaps ' + (String(c.className).split(' ')[1] || c.className));
    }
  }
  return fails;
}

const isNamed = (n) => (v) => v.name === 'On Air v2, ' + n;

export default {
  name: 'onair-modes',
  gallery: {
    states: [
      state('Recording, running (take 3)', REC, ['a recorder is running', 'Take timer', '04:12', 'Take 3. It started by itself at', 'Takes today: 3. The longest ran 06:40.', 'Open marks.txt', 'Outline', 'Say hello and the one piece of news', 'Recording keys', 'sent to the recorder', '!Held by hand']),
      state('Recording, paused', `${REC}&oapaused=1`, ['Take 3 is paused. The timer waits with the recorder.', 'Paused', 'Resume', '04:12']),
      state('Recording, held with nothing on', 'oamode=rec', ['Held by hand', 'No recording running. The timer starts with the recorder.', '00:00', 'Record', '!Take 3']),
      state('Recording, recorder open and ready', 'oamode=rec&recorder=open', ['Camtasia Recorder', 'Ready', '!Not open']),
      state('Recording, recorder not open', 'oamode=rec&recorder=none', ['Camtasia Recorder', 'Not open']),
      state('Recording, recorder not known', 'oamode=rec&recorder=unknown', ['Camtasia Recorder', 'Not known', '!Ready']),
      state('Recording, no marks yet', 'rec=1&marks=0', ['None yet today.', 'a recorder is running']),
      state('Recording, marks.txt full after a click', 'rec=1&marks=full', 'marks.txt is full; move it aside', `${KEYS}[data-kind="focus"]`),
      state('Recording, Pause answered', REC, ['Resume', 'Paused', 'Take 3 is paused'], `${KEYS}[aria-label="Pause"]`),
      state('Recording, the reason hovered', REC, 'a recorder is running', 'hover:.oa2-why'),
      state('Recording, Auto focused with the keyboard', REC, 'Auto', 'kbd:.oa2-auto'),
      state('Presenting, matched Teams call', MEET, ['a Teams call is on', 'Teams call on', 'camera on', 'mic on', 'Talk timer', '24:00', '36 min left', 'Community talk: November', '10:00 to 11:00 AM today', '42 invited. Organiser: Event host', 'You joined at 9:56 AM', 'Speaker notes', 'Say hello and the one piece of news', 'Call keys', 'sent to Teams', 'Started 10:00 AM with the meeting']),
      state('Presenting, unmatched Zoom call', 'call=zoom&callsince=-12&meet=none', ['A Zoom call is on', 'No meeting on your calendar matches it', 'Started 10:12 AM, when the call began. No end time known.', 'Time left: not known. The timer counts up', 'On since 10:12 AM', 'sent to Zoom', '!Open in Outlook']),
      state('Presenting, browser call', 'call=browser&meetnow=1', ['a browser call is on', 'Browser call on', 'no keys for a browser call', 'Mute', 'Share screen']),
      state('Auto picks Recording over a call', `${REC}&call=teams&meetnow=1`, ['a recorder is running', 'Take timer', '!Held by hand']),
      state('held on Presenting while recording', `${REC}&call=teams&meetnow=1&oamode=meet`, ['Held by hand', 'Talk timer', 'Community talk: November']),
      state('Live picked from the browser camera and mic', 'callbrowserav=1&meet=none&yt=notsetup', ['mic or camera in use', '!Take timer', '!Talk timer']),
      state('nothing on air', 'oalast=1', ['nothing is on air', '!Take timer', '!Talk timer', 'Show timer', 'Not started. It starts with a broadcast, a recording or a call.', 'Last time on air', 'Live for 58:12', '4 marks saved', 'Open marks.txt', 'Live on StreamYard', 'No broadcast scheduled', 'Recording', 'Recorder open', 'Presenting', 'Lights: not known', '!Lights: not set up', 'Next show notes', 'Checklist', 'Lights preset:', 'Studio lights']),
      state('nothing on air, no record yet', '', ['Nothing yet. It fills in when a show ends.', 'Lights: not known']),
      state('nothing on air, every preset', 'oalast=1&studio=threepresets', ['Lights: On air', 'Lights: Recording', 'Lights: Presenting', 'Get ready', '!Lights: not set up']),
      state('nothing on air, the home app not answering', 'oalast=1&studio=down', ['Lights: not known', '!Lights: not set up', '!Get ready']),
      state('nothing on air, one preset missing', 'oalast=1&studio=ready', ['Lights: On air', 'Lights: Recording', 'Lights: not set up', 'Get ready']),
    ],
  },
  fit: {
    variants: [
      variant('Recording running', REC),
      variant('Recording paused', `${REC}&oapaused=1`),
      variant('Recording held with nothing on', 'oamode=rec'),
      variant('nothing on air (the idle page)', 'oalast=1'),
      variant('nothing on air, every preset, a 120 character meeting title', 'oalast=1&studio=threepresets&meetnow=1&meetlong=1'),
      variant('nothing on air, one preset missing', 'oalast=1&studio=ready'),
      variant('nothing on air, no record yet, no run of show file', 'show=missing'),
      variant('nothing on air, Watt standing at x 1000', 'oalast=1&wattspot=1000'),
      variant('Live, forty parts', 'oamode=live&yt=live&show=forty'),
      variant('Live, marks.txt full after a click', 'oamode=live&yt=live&marks=full', { click: '.oa2-skgrid .key-tile[aria-label="Mark a moment"]' }),
      variant('Live, Watt standing at x 1000', 'oamode=live&yt=live&wattspot=1000'),
      variant('Presenting matched', MEET),
      variant('Presenting matched with a 120 character meeting title', `${MEET}&meetlong=1`),
      variant('Presenting unmatched', 'call=zoom&callsince=-12&meet=none'),
      variant('Presenting held while recording', `${REC}&call=teams&meetnow=1&oamode=meet`),
      variant('Recording, Watt standing at x 1000', 'oamode=rec&wattspot=1000'),
      variant('Recording, Watt standing at x 2300', 'oamode=rec&wattspot=2300'),
      variant('Recording, a three line reason', `${REC}&whylong=3`),
      variant('Live, a 59 character library key in the result line', 'oamode=live&yt=live&brieflong=1', { click: '.oa2-skgrid .key-tile[aria-label="Mute mic"]' }),
      variant('Recording, long notes', `${REC}&show=long`),
      variant('Presenting, long notes', `${MEET}&show=long`),
      variant('Recording, long formatted notes', `${REC}&show=richlong`),
      variant('Presenting, formatted notes', `${MEET}&show=rich`),
      variant('Presenting, edit notes, button row', `${MEET}&show=rich`, { click: '.oa2-speaker .oa2-notes-edit' }),
      variant('nothing on air, edit notes', 'oalast=1&show=rich', { click: '.oa2-idlenotes .oa2-notes-edit' }),
      variant('Recording, edit notes', `${REC}&show=rich`, { click: '.oa2-outline .oa2-notes-edit' }),
    ],
    measurements: { onair2: measureOnAir2 },
    rules: {
      onair2: (variantEntry, results, emit) => {
        for (const failure of results.onair2) emit(`  FAIL ${failure}`);
        if (results.onair2.length) return true;
        if (variantEntry.name.startsWith('On Air v2,')) emit('  ok   on air v2: every block in its planned box inside y 20 to 510, the empty boxes empty, the reason in full on at most three lines, key tiles at least 76 px, text at least 16 px, no note cut without "+N more"');
        return false;
      },
    },
    breaks: {
      'onair2-why': { css: '.oa2-why { white-space: nowrap !important; overflow: hidden !important; }', query: '&whylong=1', expect: /^ *FAIL on air v2: the reason is cut/m, appliesTo: isNamed('Recording running') },
      'onair2-brief': { css: '.oa2-brief { white-space: nowrap !important; overflow: hidden !important; text-overflow: ellipsis !important; }', expect: /^ *FAIL on air v2: the result line is cut/m, appliesTo: isNamed('Live, a 59 character library key in the result line') },
      'onair2-sub': { css: '.oa2-timer .oa2-sub { font: 400 30px/44px var(--body) !important; }', expect: /^ *FAIL on air v2: the status line is cut/m, appliesTo: isNamed('Recording running') },
      'onair2-keys': { css: '.oa2 .key-tile { height: 30px !important; min-height: 0 !important; }', expect: /^ *FAIL on air v2: key tile ".*" is \d+ x \d+ px/m, appliesTo: isNamed('Recording running') },
      'onair2-box': { css: '.oa2-outline { width: 1100px !important; }', expect: /^ *FAIL on air v2: \.oa2-outline is at/m, appliesTo: isNamed('Recording running') },
      'onair2-empty': { css: '.oa2-empty-prompter::after { content: "x"; }', expect: /^ *FAIL on air v2: the empty prompter box draws/m, appliesTo: isNamed('Presenting matched') },
      'onair2-notes-noscroll': { css: '.oa2-outline .oa-notes { overflow-y: hidden !important; }', expect: /^ *FAIL on air v2: the notes are cut \(\d+ px in \d+\) and do not scroll/m, appliesTo: isNamed('Recording, long formatted notes') },
      'onair2-idle-box': { css: '.oa2-idlenotes { width: 1300px !important; }', expect: /^ *FAIL on air v2: \.oa2-idlenotes is at/m, appliesTo: isNamed('nothing on air (the idle page)') },
      'onair2-idle-card-tall': { css: '.oa2-ready { height: 268px !important; }', expect: /^ *FAIL on air v2: \.oa2-ready-1 is at/m, appliesTo: isNamed('nothing on air (the idle page)') },
      'onair2-idle-next-wrap': { css: '.oa2-ready-next { display: block !important; white-space: normal !important; } .oa2-ready-text { white-space: normal !important; }', expect: /^ *FAIL on air v2: what is next takes more than one line/m, appliesTo: isNamed('nothing on air, every preset, a 120 character meeting title') },
      'onair2-idle-time-cut': { css: '.oa2-ready-text { flex: none !important; }', expect: /^ *FAIL on air v2: (the time of the next meeting is cut|\.oa2-ready-3 holds)/m, appliesTo: isNamed('nothing on air, every preset, a 120 character meeting title') },
      'onair2-idle-foot': { css: '.oa2 .oa2-ready-go { margin-left: 0 !important; }', expect: /^ *FAIL on air v2: Get ready is not at the right of the lights line/m, appliesTo: isNamed('nothing on air, one preset missing') },
      'onair2-idle-five-notes': { css: '.oa2-idlenotes .oa-notes { flex: none !important; height: 160px !important; }', expect: /^ *FAIL on air v2: only \d notes show on the idle page/m, appliesTo: isNamed('nothing on air (the idle page)') },
      'onair2-clock-edge': { css: '.oa2-clock { left: 440px !important; }', expect: /^ *FAIL on air v2: the clock ends at x/m, appliesTo: isNamed('Presenting matched') },
      'onair2-clock-over-why': { css: '.oa2-clock { top: 10px !important; }', expect: /^ *FAIL on air v2: the clock overlaps oa2-why/m, appliesTo: isNamed('nothing on air (the idle page)') },
      'onair2-idle-edit-short': { css: '.oa2 .oa-card.oa2-idlenotes.oa2-notes-editing { top: 192px !important; height: 298px !important; }', expect: /^ *FAIL on air v2: (\.oa2-idlenotes is at|the edit box is only)/m, appliesTo: isNamed('nothing on air, edit notes') },
      'onair2-edit-box': { css: '.oa2-notes-ta { min-height: 0 !important; height: 60px !important; flex: none !important; }', expect: /^ *FAIL on air v2: the edit box is only/m, appliesTo: isNamed('Recording, edit notes') },
      'onair2-watt': { css: '.watt-sheep, .watt-hit { margin-top: -300px !important; }', expect: /^ *FAIL on air v2: Watt .* overlaps /m, appliesTo: isNamed('Recording, Watt standing at x 1000') },
    },
  },
};
