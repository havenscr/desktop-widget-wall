import { measureTileBar, tileBarRule } from '../lib/tile-bar.mjs';

// The Meet tab as layout A: the hero at the left (the call key deck: a left column, a 2 by 4 grid of keys, the people and
// the chips), the island in the centre, the Next card at the right. Gallery states for every state the layout has, and the fit rules with a deliberate break each.
const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const atLate = encodeURIComponent('2026-11-11T10:52:00-08:00');
const base = (when, knobs) => `hz=work&at=${when}&clock=review&weather=ok&screen=meet&${knobs}`;
const fitBase = (when, knobs) => `?${base(when, knobs)}`;
const state = (name, knobs, expect, actions, when = at) => ({ screen: 'meet', name: `meet layout: ${name}`, query: base(when, knobs), custom: true, expect, actions });

// Each fit variant: its name, knobs and the time. `?leave=` puts "Leave by" on the meeting after the hero.
const LONG_TITLE_VARIANT = 'Meet layout, a very long title ends in an ellipsis';
const VARIANTS = [
  ['Meet layout, next meeting in 20 minutes', at, 'meet=before&leave=100'],
  ['Meet layout, in a Teams call, known client', at, 'meet=known&call=teams&camera=1&rec=1&leave=60'],
  ['Meet layout, in a call, new client', at, 'meet=new&call=teams'],
  ['Meet layout, heavy day: long title, 14 people, back to back', atLate, 'meet=heavy&call=teams&long=1'],
  ['Meet layout, nothing scheduled', at, 'meet=none'],
  ['Meet layout, nothing scheduled and no brief key: Connect under the headline', at, 'meet=none&token=off'],
  ['Meet layout, nothing scheduled, the brief key field open', at, 'meet=none&token=off', '.meet-brief-setup .meet-retry'],
  ['Meet layout, a very long title ends in an ellipsis', at, 'meet=known&call=teams&mtitle=long'],
  ['Meet layout, a plain call with no meeting', at, 'meet=none&call=teams&rec=1'],
  ['Meet layout, the call is 12 minutes past its meeting', at, 'meet=over&call=teams&callsince=-70&rec=1'],
  ['Meet layout, the next meeting overlaps this one', at, 'meet=clash&call=teams'],
  ['Meet layout, a signed out account: the amber line pushes the ring down', at, 'meet=signin-fault&call=teams'],
  ['Meet layout, sections: client with history', at, 'meet=known&call=teams&brief=ready'],
  ['Meet layout, sections: team meeting', at, 'meet=known&call=teams&brief=team'],
  ['Meet layout, sections: first meeting, invite only', at, 'meet=new&call=teams&brief=new'],
  ['Meet layout, sections: big group with no agenda', at, 'meet=group&call=teams&brief=mixed'],
  ['Meet layout, sections: client with mail failed', at, 'meet=known&call=teams&brief=mailfail'],
  ['Meet layout, sections: ten items', at, 'meet=known&call=teams&brief=many'],
  ['Meet layout, Up next: nothing on file, the next meeting shown', at, 'meet=blocked&call=teams&brief=blocked'],
  ['Meet layout, quiet card: nothing on file and nothing after it', at, 'meet=evening&call=teams&brief=empty'],
  ['Meet layout, the right panel switched to Ask', at, 'meet=known&call=teams&brief=ready', '.meet-later .ask-tabs button[aria-pressed="false"]'],
  ['Meet layout, brief empty (no history yet)', at, 'meet=known&call=teams&brief=empty'],
  ['Meet layout, brief building', at, 'meet=known&call=teams&brief=building'],
  ['Meet overlap flag, with studio lights on', at, 'meet=before&brief=v2partner&keys2=both&studio=ready&desktoken=set'],
  ['Meet overlap flag, single overlap (series call)', at, 'meet=before&brief=v2series'],
  ['Meet overlap flag, worst case: two meetings, long Called by line, amber line', at, 'meet=before&brief=v2partner&calledby=long&trouble=1'],
  ['Meet overlap flag, worst case with the stale line: two meetings, long Called by line, may be out of date', at, 'meet=before&brief=v2partner&calledby=long&trouble=checking'],
  ['Meet overlap flag, worst case with studio lights on', at, 'meet=before&brief=v2partner&calledby=long&trouble=1&keys2=both&studio=ready&desktoken=set'],
  ['Meet layout, studio lights on: Key lights and Panels tiles with their level bars', at, 'meet=known&call=teams&keys2=both&studio=ready&desktoken=set'],
];
// A clear day (nothing in the next 24 hours), its own rule: [name, knobs, click, how many rows, the right card ('card' unless named; with nothing ahead it is as tall as what it holds, and Ask is full once asked)]. 8:24, so a 9:30 tomorrow is past the 24 hours.
const atEarly = encodeURIComponent('2026-11-11T08:24:00-08:00');
const STUDIO = 'keys2=both&studio=ready&desktoken=set';
const NO_BRIEF = 'fresh=1&on=tasks,home,agents,calendar,sonos,keylights,share,stagepop';
const CLEAR_KEYS = ['Focus', 'New meeting', 'Do Not Disturb', 'Camera check'];
const CLEAR_VARIANTS = [
  ['Meet clear day, three meetings tomorrow', `meet=ahead&brief=ahead&followups=5&${STUDIO}`, null, 3],
  ['Meet clear day, one meeting', `meet=ahead1&brief=ahead&followups=5&${STUDIO}`, null, 1],
  ['Meet clear day, nine meetings', `meet=ahead9&brief=ahead&followups=5&${STUDIO}`, null, 9],
  ['Meet clear day, a long first title', `meet=ahead&long=1&brief=ahead&${STUDIO}`, null, 3],
  ['Meet clear day, no brief key', 'meet=ahead&token=off', null, 3],
  ['Meet clear day, the note open', 'meet=ahead&brief=ahead', '.meet-nd-foot .meet-btn:last-child', 3],
  ['Meet clear day, nothing for 7 days', `meet=aheadnone&${STUDIO}`, null, 0, 'Ask'],
  ['Meet clear day, nothing for 7 days, follow-ups waiting', `meet=aheadnone&followups=5&${STUDIO}`, null, 0, 'Follow-ups'],
  ['Meet clear day, nothing for 7 days, no brief set up', `meet=aheadnone&${NO_BRIEF}&${STUDIO}`, null, 0, 'none'],
  ['Meet clear day, nothing for 7 days, a question answered', `meet=aheadnone&askall=structured&${STUDIO}`, 'type:.ask-in input=What moved >> key:.ask-in input=Enter >> settle:html', 0, 'Ask'],
  ['Meet clear day, nothing for 7 days, one follow-up waiting', `meet=aheadnone&followups=1&${STUDIO}`, null, 0, 'Follow-ups'],
  ['Meet clear day, nothing for 7 days, Today picked', `meet=aheadnone&${STUDIO}`, '.ask-tabs button:first-child', 0, "Today's meetings"],
];
const ASK_VARIANT = 'Meet layout, the right panel switched to Ask';
const OVERLAP_VARIANT = 'Meet overlap flag, with studio lights on';
const isOverlapVariant = (name) => name.startsWith('Meet overlap flag');
const TWO_COL_VARIANT = 'Meet layout, sections: client with history';

/** Runs in the page: every measurement of the Meet layout, as plain data. */
function measureMeet() {
  const r1 = (n) => Math.round(n * 10) / 10;
  const box = (sel) => {
    const e = document.querySelector(sel);
    if (!e) return null;
    const b = e.getBoundingClientRect();
    return { l: r1(b.left), t: r1(b.top), r: r1(b.right), b: r1(b.bottom) };
  };
  const meet = document.querySelector('.meet');
  if (!meet) return { present: false };
  const boxes = {
    hero: box('.meet .meet-hero'),
    island: box('.meet .meet-island'),
    next: box('.meet .meet-later'),
  };
  // Text under 16 px anywhere in the tab. The ring's unit word is the one exception: it must fit inside the 120 px ring with
  // room to spare (Meet v2 decision 5, the prototype's .dial draws it at 11 px), so it is 12 px, upper case and tracked.
  const small = [];
  const walk = document.createTreeWalker(meet, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!(n.textContent || '').trim()) continue;
    const el = n.parentElement;
    if (!el || getComputedStyle(el).display === 'none' || el.classList.contains('meet-ring-u')) continue;
    const size = parseFloat(getComputedStyle(el).fontSize);
    if (size < 15.95) small.push(`${size}px "${(n.textContent || '').trim().slice(0, 24)}" in ${el.className || el.tagName}`);
  }
  // Controls: 40 to 48 px tall (the hero keys 112), as far as the control is drawn.
  const controls = [];
  for (const [sel, lo, hi] of [['.meet .meet-key', 112, 112], ['.meet .meet-next-act .meet-btn', 40, 48], ['.meet .meet-retry', 40, 48], ['.meet .meet-trouble-link', 40, 48], ['.meet .meet-trow-join', 40, 48], ['.meet .meet-trow-main', 52, 80]]) {
    for (const e of document.querySelectorAll(sel)) {
      const b = e.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (b.height < lo - 0.5 || b.height > hi + 0.5) controls.push(`${sel} is ${r1(b.height)} px tall (${lo === hi ? lo : lo + ' to ' + hi})`);
    }
  }
  // The title stays inside the hero's title area and ends on its own lines.
  const title = document.querySelector('.meet .meet-hero-title');
  let titleInfo = null;
  if (title) {
    const tb = title.getBoundingClientRect();
    const lh = parseFloat(getComputedStyle(title).lineHeight) || 1;
    titleInfo = { lines: Math.round(tb.height / lh), long: title.dataset.long === 'true', chars: (title.textContent || '').length, bottom: r1(tb.bottom), width: r1(tb.width), by: box('.meet .meet-hero-below')?.t ?? null };
  }
  // The key deck: keys at least 96 px wide, the ring 120 px, the grid inside the hero and clear of the left column.
  const narrow = [];
  for (const e of document.querySelectorAll('.meet .meet-key')) {
    const b = e.getBoundingClientRect();
    if (b.width === 0 && b.height === 0) continue;
    if (b.width < 95.5) narrow.push(`${e.getAttribute('aria-label') || e.textContent} is ${r1(b.width)} px wide (96 or more)`);
  }
  const dial = document.querySelector('.meet .meet-hero .meet-ring-dial');
  const dialInfo = dial ? { w: r1(dial.getBoundingClientRect().width), h: r1(dial.getBoundingClientRect().height) } : null;
  const keysGrid = document.querySelector('.meet .meet-hero .meet-keys');
  const grid = keysGrid ? { display: getComputedStyle(keysGrid).display, cells: keysGrid.children.length, box: box('.meet .meet-hero .meet-keys') } : null;
  const clock = document.querySelector('.main[data-place="meet"] > .top > div:has(> .clk)');
  const clockShown = !!clock && getComputedStyle(clock).display !== 'none';
  // The card's body: the summary's, or the plain card's while a brief is being made.
  const body = document.querySelector('.meet .meet-isl-body') ?? document.querySelector('.meet .meet-island .mb-body');
  const bodyBox = body ? body.getBoundingClientRect() : null;
  const bodyShown = !!body && getComputedStyle(body).display !== 'none';
  const bodyText = body && bodyShown ? (body.innerText || '').trim().length : 0;
  // The Sections card: every section inside the body's bottom edge, no header that wraps, the two columns starting on one line.
  const body2 = document.querySelector('.meet .meet-island .meet-isl-body');
  const bb2 = body2 ? body2.getBoundingClientRect() : null;
  const secs = [...document.querySelectorAll('.meet .meet-island .meet-sec')];
  const secCut = bb2 ? secs.map((e, i) => ({ i, b: e.getBoundingClientRect() })).filter(({ b }) => b.height > 0 && b.bottom > bb2.bottom + 0.5).map(({ i, b }) => `section ${i + 1} ends at y ${r1(b.bottom)}, past the card body (y ${r1(bb2.bottom)})`) : [];
  const secWrap = [...document.querySelectorAll('.meet .meet-island .meet-sec-hd')].map((e, i) => ({ i, h: e.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.2 })).filter(({ h, lh }) => h > lh * 1.5).map(({ i }) => `section header ${i + 1} wraps to a second line`);
  const cols = [...document.querySelectorAll('.meet .meet-island .meet-sec-col')];
  const colTops = cols.map((c) => { const f = c.firstElementChild; return f ? r1(f.getBoundingClientRect().top) : null; }).filter((t) => t !== null);
  const bodyOver = body2 ? { sh: body2.scrollHeight, ch: body2.clientHeight } : null;
  const brief = { sections: secs.length, cut: secCut, wrap: secWrap, colTops, bodyOver, cols: cols.length, ask: !!document.querySelector('.meet .meet-island .meet-ask'), upNext: !!document.querySelector('.meet .meet-island .meet-upnext'), quiet: !!document.querySelector('.meet .meet-island .meet-quiet') };
  // The Ask panel in the right box: its field 40 to 48 px tall, text 16 px or more, inside the panel (nothing past its bottom).
  const askPanel = document.querySelector('.meet .meet-later.ask-panel');
  const askBox = askPanel ? askPanel.querySelector('.ask-in') : null;
  const askIn = askBox ? askBox.querySelector('input') : null;
  const pb = askPanel ? askPanel.getBoundingClientRect() : null;
  const ab = askBox ? askBox.getBoundingClientRect() : null;
  brief.askPanel = askPanel ? { field: !!askBox, h: ab ? r1(ab.height) : null, bottom: ab ? r1(ab.bottom) : null, panelBottom: r1(pb.bottom), inSize: askIn ? parseFloat(getComputedStyle(askIn).fontSize) : null } : null;
  const island = document.querySelector('.meet .meet-island');
  const islandText = island ? (island.innerText || '').trim().length : 0;
  const hiddenOnAir = !!island && (island.innerText || '').includes('Hidden while on air');
  const overlaps = [];
  const names = Object.keys(boxes).filter((k) => boxes[k]);
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const a = boxes[names[i]], b = boxes[names[j]];
    if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5) overlaps.push(`${names[i]} (x ${a.l} to ${a.r}, y ${a.t} to ${a.b}) overlaps ${names[j]} (x ${b.l} to ${b.r}, y ${b.t} to ${b.b})`);
  }
  // Everything the hero draws stays inside its own box.
  const hero = document.querySelector('.meet .meet-hero');
  const out = [];
  const heroParts = [];
  if (hero) {
    const hb = hero.getBoundingClientRect();
    for (const e of hero.querySelectorAll('.meet-hero-title, .meet-hero-left, .meet-hero-below, .meet-ring, .meet-conflict, .meet-keys, .meet-ppl, .meet-lights, .meet-hero-line')) {
      const b = e.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (b.right > hb.right + 0.5 || b.bottom > hb.bottom + 0.5) out.push(`${e.className} reaches x ${r1(b.right)}, y ${r1(b.bottom)} past the hero (x ${r1(hb.right)}, y ${r1(hb.bottom)})`);
    }
    // The left column (title, called by, ring) stays left of the key grid, and the title above the lines under it.
    const left = hero.querySelector('.meet-hero-left')?.getBoundingClientRect();
    const keys = hero.querySelector('.meet-keys')?.getBoundingClientRect();
    if (left && keys && left.right > keys.left + 0.5) out.push(`the left column reaches x ${r1(left.right)}, into the keys at x ${r1(keys.left)}`);
    // Nothing the hero draws in its own parts overlaps another (the person card is a popover and is left out).
    const parts = ['.meet-hero-st', '.meet-hero-title', '.meet-hero-left', '.meet-keys', '.meet-ppl', '.meet-lights', '.meet-hero-line'].map((sel) => [sel, hero.querySelector(sel)?.getBoundingClientRect()]).filter(([, b]) => b && (b.width > 0 || b.height > 0));
    for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i][1], b = parts[j][1];
      if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) heroParts.push(`${parts[i][0]} overlaps ${parts[j][0]}`);
    }
  }
  return { present: true, boxes, small, controls, narrow, dialInfo, grid, heroParts, titleInfo, clockShown, bodyBox: bodyShown && bodyBox ? { t: r1(bodyBox.top), b: r1(bodyBox.bottom), h: r1(bodyBox.height) } : null, bodyText, islandText, hiddenOnAir, overlaps, out, brief };
}

/** Runs in the page: the hero's overlap flag against everything else the hero draws. */
function measureConflict() {
  const r1 = (n) => Math.round(n * 10) / 10;
  const hero = document.querySelector('.meet .meet-hero');
  const flag = document.querySelector('.meet .meet-hero .meet-conflict');
  if (!hero || !flag) return { present: false };
  const fb = flag.getBoundingClientRect();
  const hb = hero.getBoundingClientRect();
  const hits = [];
  for (const sel of ['.meet-hero-st', '.meet-hero-title', '.meet-hero-below', '.meet-ring', '.meet-keys', '.meet-ppl', '.meet-lights', '.meet-hero-line', '.meet-switch']) {
    for (const e of hero.querySelectorAll(sel)) {
      const b = e.getBoundingClientRect();
      if (b.width === 0 && b.height === 0) continue;
      if (fb.left < b.right - 0.5 && b.left < fb.right - 0.5 && fb.top < b.bottom - 0.5 && b.top < fb.bottom - 0.5) hits.push(sel);
    }
  }
  const lines = Math.round(fb.height / 20);
  const pb = (sel) => { const e = hero.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return `${sel} y ${r1(b.top)} to ${r1(b.bottom)}`; };
  const stack = ['.meet-hero-title', '.meet-hero-below', '.meet-by', '.meet-trouble', '.meet-stale', '.meet-ring', '.meet-conflict'].map(pb).filter(Boolean).join('; ');
  return { present: true, heroBottom: r1(hb.bottom), stack, hits, inside: fb.left >= hb.left - 0.5 && fb.right <= hb.right + 0.5 && fb.bottom <= hb.bottom + 0.5, box: { l: r1(fb.left), t: r1(fb.top), r: r1(fb.right), b: r1(fb.bottom) }, lines, size: parseFloat(getComputedStyle(flag.querySelector('span')).fontSize) };
}

/** Runs in the page: the clear day's words and the next day card. */
function measureClear() {
  const r1 = (n) => Math.round(n * 10) / 10;
  const q = (sel) => document.querySelector(sel);
  const bx = (sel) => { const b = q(sel)?.getBoundingClientRect(); return b && b.height > 0 ? { l: r1(b.left), t: r1(b.top), r: r1(b.right), b: r1(b.bottom) } : null; };
  const words = q('.meet .meet-clear-words');
  if (!words) return { present: false };
  const list = q('.meet .meet-nd-rows');
  const rows = [...document.querySelectorAll('.meet .meet-nd-row')];
  const lb = list?.getBoundingClientRect();
  // Each part of a row clear of the one after it, and inside the list's sides.
  const hits = [];
  for (const [i, row] of rows.entries()) {
    const parts = [...row.children].filter((e) => !e.classList.contains('meet-nd-sp')).map((e) => e.getBoundingClientRect());
    for (let k = 1; k < parts.length; k++) if (parts[k].left < parts[k - 1].right - 0.5) hits.push(`row ${i + 1}: part ${k + 1} overlaps the one before it`);
    if (lb && parts.at(-1).right > lb.right + 0.5) hits.push(`row ${i + 1} runs past the list`);
  }
  // Text under 16 px in what this page adds: the hero and the next day card. The right card is the Follow-ups card, as on any day.
  const small = [];
  for (const root of document.querySelectorAll('.meet .meet-hero, .meet .meet-nd')) for (const e of root.querySelectorAll('*')) {
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const size = parseFloat(getComputedStyle(e).fontSize);
    if (size < 15.95) small.push(`text under 16 px: ${size}px "${e.textContent.trim().slice(0, 24)}"`);
  }
  return {
    present: true, small, words: bx('.meet .meet-clear-words'), keys: bx('.meet .meet-keys'), lights: bx('.meet .meet-lights'), island: bx('.meet .meet-nd'), later: bx('.meet .meet-later'), laterName: q('.meet .meet-later')?.getAttribute('aria-label') ?? null, talk: !!q('.meet .ask-thread > *'),
    // Where the right card's own content ends, and whether its list is cut.
    laterEnd: Math.max(0, ...[...document.querySelectorAll('.meet .meet-later :is(.ask-in, .mtk-foot, .mtk-empty, .meet-next-none, .meet-trow-end)')].map((e) => r1(e.getBoundingClientRect().bottom))), laterCut: [...document.querySelectorAll('.meet .meet-later :is(.mtk-fu-list, .meet-trows)')].some((e) => e.scrollHeight > e.clientHeight + 1), status: bx('.meet .meet-hero-st'),
    keyNames: [...document.querySelectorAll('.meet .meet-keys button')].filter((e) => e.getBoundingClientRect().height > 0).map((e) => (e.getAttribute('aria-label') ?? e.textContent).trim()),
    head: bx('.meet .meet-nd-hd'), list: bx('.meet .meet-nd-rows'), first: bx('.meet .meet-nd-first'), foot: bx('.meet .meet-nd-foot'), pop: bx('.meet .meet-nd .mb-pop'),
    rows: rows.length, heights: rows.map((e) => r1(e.getBoundingClientRect().height)), scrolls: !!list && list.scrollHeight > list.clientHeight + 1 && getComputedStyle(list).overflowY === 'auto', cut: !!list && list.scrollHeight > list.clientHeight + 1,
    buttons: [...document.querySelectorAll('.meet .meet-nd-foot .meet-btn, .meet .meet-nd-note .meet-btn')].map((e) => r1(e.getBoundingClientRect().height)), hits,
  };
}

export default {
  name: 'meet-layout',
  gallery: {
    states: [
      state('studio lights on: Key lights and Panels with level bars', 'meet=known&call=teams&camera=1&leave=60&keys2=both&studio=ready&desktoken=set', ['Key lights', 'Panels']),
      state('next meeting in 20 minutes', 'meet=before&leave=100', ['Next, in 20 min', 'Design review with the platform team', 'Join', 'Open invite', 'Today', 'On screen', 'Lunch with Sam', 'Leave by', 'The wall switches to the call by itself when it starts.']),
      state('in a Teams call, known client', 'meet=known&call=teams&camera=1&rec=1&leave=60', ['In call, Teams', 'Mute', 'Camera on', 'Share', 'Leave', 'Casey Rowe', '6 invited', '4 said yes, 1 maybe', 'Recording', 'Today', 'On screen', 'Lunch with Sam', 'min left']),
      state('in a call, new client', 'meet=new&call=teams', ['In call, Teams', 'Intro call with a new client', 'Called by Jordan Vale', '3 invited', 'Thanks for making time', 'New to you']),
      state('heavy day: long title, 14 people, back to back', 'meet=heavy&call=teams&long=1', ['In call, Teams', 'Customer escalation review', '14 invited', 'Today', 'On screen', 'Starts as this one ends'], undefined, atLate),
      state('the call key deck before a call: Join and Open invite, six later keys', 'meet=before&leave=100', ['Join', 'Open invite', 'Copy join info', 'Open chat', 'Running late', 'Do Not Disturb', 'Camera check', 'Open in Teams', 'Key lights', '!Lights: later', 'min to go']),
      state('the call key deck in a call: four live keys, four later keys', 'meet=known&call=teams&camera=1&rec=1', ['Mute', 'Camera on', 'Share', 'Leave', 'Raise hand', 'Reactions', 'Chat panel', 'Open in Teams', 'Recording']),
      state('the person card (P1) open at the initials', 'meet=known&call=teams', ['Dana Whitfield', 'Accepted', 'Copy email', 'Message on Teams', '!Contact card'], '.meet-ini[aria-label^="Dana Whitfield"]'),
      state('the person card for a person with no address: no actions', 'meet=known&call=teams', ['Robin Okafor', 'Accepted', 'No address on the invite', '!Copy email'], '.meet-ini[aria-label^="Robin Okafor"]'),
      state('the amber signed-out line under the title, the ring below it', 'meet=signin-fault&call=teams', ['Second calendar signed out.', 'Open Tools', 'Mute', 'min left']),
      state('Zoom call', 'meet=known&call=zoom', ['In call, Zoom', 'Mute', 'Share', 'Leave']),
      state('browser call: the keys are disabled', 'meet=known&call=browser', ['In call, browser', 'Mute', 'Camera', 'Share', 'Leave', 'Open in browser'], 'hover:.meet-key'),
      state('camera off', 'meet=known&call=teams', ['Camera off', '!Camera on']),
      state('recording', 'meet=known&call=teams&camera=1&rec=1', ['Recording00:']),
      state('nothing scheduled', 'meet=none', ['Nothing scheduled in the next 24 hours', 'Nothing else today']),
      state('nothing scheduled, no brief key: Connect under the headline', 'meet=none&token=off', ['Nothing scheduled in the next 24 hours', 'Meeting brief not connected', 'Connect']),
      state('nothing scheduled, Connect opens the key field', 'meet=none&token=off', ['Nothing scheduled in the next 24 hours', 'Save', 'Cancel', '!Meeting brief not connected'], '.meet-brief-setup .meet-retry'),
      state('calendar not set up', 'meet=off', ['Calendar is not connected yet.', 'No calendar can be read.']),
      state('no account readable', 'meet=down', ['Calendar not available', 'No good read yet', 'No calendar can be read.']),
      state('no account readable, the last meeting kept (dimmed, as of)', 'meet=stale', ['Last known meeting', 'Design review with the platform team', 'as of', 'Calendar not read', '!Join', '!min left']),
      state('a plain call with no meeting', 'meet=none&call=teams&rec=1', ['In call, Teams', 'Call in progress', 'Mute', 'Recording', '!Nothing scheduled']),
      state('the call is 12 minutes past its meeting', 'meet=over&call=teams&callsince=-70&rec=1', ['In call, Teams', 'Design review with the platform team', 'min over', 'ended', 'Recording', 'Lunch with Sam']),
      state('the next meeting overlaps this one', 'meet=clash&call=teams', ['Starts before this one ends', 'Lunch with Sam']),
      state('the hover tip on Mute', 'meet=known&call=teams', ['Sends Ctrl+Shift+M to Teams. The wall cannot see whether you are muted.'], 'hover:.meet-key[data-role="mute"]'),
      state('sections: client with history, Agenda and Last time at the left, threads, files and people at the right', 'meet=known&call=teams&brief=ready', ['Priya Calder', 'Northwind Outfitters', 'Annual renewal', 'Agenda', 'from the invite', 'Last time', 'Krisp', 'Open threads', 'Re: renewal terms for next year', 'New to you', '!Sonnet ready', '!coming later']),
      state('the right panel switched to Ask', 'meet=known&call=teams&brief=ready', ['Ask', '!Lunch with Sam', '!Clear'], '.meet-later .ask-tabs button[aria-pressed="false"]'),
      state('sections: a thread opened', 'meet=known&call=teams&brief=ready', ['Back', 'Happy to go ahead if the support hours stay the same', 'Send the revised quote', 'Open'], '.meet-sec-mini'),
      state('sections: team meeting', 'meet=known&call=teams&brief=team', ['Platform team', 'Last time', 'Write the load test plan', 'Open threads', 'Files', 'Sizing options one-pager.docx']),
      state('sections: first meeting, invite only', 'meet=new&call=teams&brief=new', ['Intro call with a new client', 'Agenda', 'Thanks for making time', 'New to you', '!Last time']),
      state('sections: big group with no agenda, people fill the card', 'meet=group&call=teams&brief=mixed', ['Who is coming', 'No agenda in the invite.', '!Agenda']),
      state('sections: client with mail failed, an amber line and Retry', 'meet=known&call=teams&brief=mailfail', ['Mail could not be read, so threads may be missing', 'Retry', 'Last time']),
      state('Up next: nothing on file, the next meeting with something on file', 'meet=blocked&call=teams&brief=blocked', ['Blocked', 'nothing on file', 'Up next', 'Lunch with Sam', 'in 130 min', 'Agenda', 'Last time']),
      state('quiet card: nothing on file and nothing after it', 'meet=evening&call=teams&brief=empty', ['Evening class', 'Nothing on file for this one.', '!Up next']),
      state('Today list: a click on Lunch with Sam puts it in the hero, Today at and Back to now', 'meet=before', ['Today at', 'Back to now', 'Lunch with Sam', 'On screen'], '.meet-trow-main[aria-label^="Show Lunch"]'),
      state('brief building', 'meet=known&call=teams&brief=building', ['Getting the brief ready']),
      // Meet v2 tour (steps 1 to 10): the digest card, the thread reader, the sharpen row, the series view and the structured Ask.
      state('v2 1 client call: why line, Settle today, Where it stands, Threads, Sharpen', 'meet=before&brief=v2', ['Jordan Ashby', 'Why this call:', 'their booking note', 'Settle today', 'Ask them', 'Where it stands', 'Threads', '12 messages', 'Sharpen', 'What is this call?', '!Contact']),
      state('v2 2 the whole thread in the reader', 'meet=before&brief=v2', ['Kiln schedule dashboard', '4 messages', 'Jordan Ashby and you', 'Wide', 'Ask about this thread', 'Outlook', 'Looking forward to the call'], '.mb-th'),
      state('v2 3 the wide reader over the meeting', 'meet=before&brief=v2', ['Narrow', 'Kiln schedule dashboard'], '.mb-th >> .mb-hd-r .meet-btn'),
      state('v2 4 sharpen: the call type pop-over', 'meet=before&brief=v2', ['What is this call? The brief reorders to suit it.', 'Review answers', 'Status check'], '.mb-sharp .mb-sbtn'),
      state('v2 4 sharpen: the pin pop-over', 'meet=before&brief=v2', ['Pin a thread so it always leads this brief', 'Glazing room screens'], '.mb-sharp .mb-sbtn:nth-of-type(2)'),
      state('v2 4 sharpen: the note pop-over', 'meet=before&brief=v2', ['A note for this brief (only you see it)', 'Save'], '.mb-sharp .mb-sbtn:nth-of-type(3)'),
      state('v2 5 partner call: answers to give, owed by you, the overlap flag', 'meet=before&brief=v2partner', ['Ines Marlow', 'Owed by you:', 'The draft agenda', 'Overlaps 2 meetings']),
      state('v2 5 partner call with studio lights on: the overlap flag clear of Key lights and Panels', 'meet=before&brief=v2partner&keys2=both&studio=ready&desktoken=set', ['Overlaps 2 meetings', 'Key lights', 'Panels']),
      state('v2 5 worst case: two overlaps, a long Called by line and the amber line, all inside the hero', 'meet=before&brief=v2partner&calledby=long&trouble=1', ['Overlaps 2 meetings', 'Called by', 'Open Tools']),
      state('v2 6 recurring client series: since last session, still open', 'meet=before&brief=v2series', ['recurring', 'Since last session', 'Still open', 'carried from earlier sessions', 'Overlaps Model checker add-on']),
      state('v2 7 internal series: since last week, threads', 'meet=before&brief=v2internal', ['recurring', 'Since last session', 'Newsletter for January']),
      state('v2 8 personal: Up next with something on file', 'meet=blocked&brief=v2personal', ['nothing on file', 'Up next with something on file', 'open items to settle', 'Open its brief']),
      state('v2 9 brief not ready: getting the brief ready with counts', 'meet=before&brief=v2building', ['Getting the brief ready', 'Reading 2 threads (17 messages).', '!nothing on file']),
      state('v2 10 structured Ask: searching with the round stop', 'meet=before&brief=v2&askall=slow', ['Searching...', '!Cancel'], '.mb-th >> .mb-hd-r .meet-btn:nth-child(2) >> enter:input[aria-label="Ask anything"]'),
      state('v2 10 structured Ask: the answer in sections', 'meet=before&brief=v2&askall=structured', ['The second delivery moved to Jan 13', 'What changed', 'Still open'], '.mb-th >> .mb-hd-r .meet-btn:nth-child(2) >> enter:input[aria-label="Ask anything"]'),
      state('brief not connected: one faint line', 'meet=known&call=teams', ['Meeting brief not connected', 'Agenda']),
      state('brief failed: a Retry key', 'meet=known&call=teams&brief=failed', ['Meeting brief could not be read', 'Retry']),
      state('brief refused by the box', 'meet=known&call=teams&brief=forbidden', ['The box refused the brief key']),
      state('clear day: three meetings tomorrow, Follow-ups open', `meet=ahead&brief=ahead&followups=5&${STUDIO}`, ['Clear', 'Nothing until tomorrow', 'Planning check-in at 9:30 AM.', 'The rest of today is yours.', 'Focus 50 min', 'New meeting', 'Do Not Disturb', 'Camera check', 'Thursday, November 12', '3 meetings, 2 h 45 m', '4 people', 'Brief ready', '2 to settle', 'First up: Planning check-in', 'Open the brief', 'Add a note', 'Send the draft agenda', '!Catch up', '!Nothing scheduled'], undefined, atEarly),
      state('clear day: one meeting', `meet=ahead1&brief=ahead&followups=5&${STUDIO}`, ['Nothing until tomorrow', '1 meeting, 30 m', 'First up: Planning check-in'], undefined, atEarly),
      state('clear day: nine meetings, the rows scroll', `meet=ahead9&brief=ahead&followups=5&${STUDIO}`, ['9 meetings, 5 h 45 m', 'First up: Planning check-in', 'Open the brief'], undefined, atEarly),
      state('clear day: a row opens its meeting', 'meet=ahead&brief=ahead', ['Tomorrow at 9:30 AM', 'Back to now', 'Why this call:', '!Next day'], '.meet-nd-row', atEarly),
      state('clear day: nothing for 7 days, one calm line and the right card on Ask', `meet=aheadnone&${STUDIO}`, ['Nothing in the next 7 days', 'Ask', 'Follow-ups', '!Next day', '!Meeting brief', '!Nothing else today'], undefined, atEarly),
      state('clear day: nothing for 7 days, a question answered, the right card at full height', `meet=aheadnone&askall=structured&${STUDIO}`, ['Nothing in the next 7 days', 'What changed', 'Still open', '!Next day'], 'type:.ask-in input=What moved >> enter:.ask-in input', atEarly),
      state('clear day: nothing for 7 days, one follow-up waiting', `meet=aheadnone&followups=1&${STUDIO}`, ['Nothing in the next 7 days', 'Drop ticked', '!Next day'], undefined, atEarly),
      state('clear day: nothing for 7 days with no brief set up, no empty card', `meet=aheadnone&${NO_BRIEF}&${STUDIO}`, ['Nothing in the next 7 days', '!Next day', '!Meeting brief', '!Nothing else today'], undefined, atEarly),
      state('one account not answering: the plain empty page with its notice', 'meet=mixednone', ['Nothing scheduled in the next 24 hours', 'Second calendar not answering.', '!Nothing until', '!Clear'], undefined, atEarly),
      state('the next day read fails: the plain empty page', 'meet=aheadfail', ['Nothing scheduled in the next 24 hours', '!Nothing until', '!Nothing in the next 7 days'], undefined, atEarly),
    ],
  },
  fit: {
    variants: VARIANTS.map(([name, when, knobs, click]) => ({ name, q: fitBase(when, knobs), checks: ['.meet .meet-hero', '.meet .meet-island', '.meet .meet-later', ...(click?.includes('meet-brief-setup') ? ['.meet .meet-brief-setup', '.meet .meet-keyfield'] : []), ...(click?.includes('ask-tabs') ? ['.meet .meet-later.ask-panel'] : [])], ...(click ? { click } : {}) })).concat(
      CLEAR_VARIANTS.map(([name, knobs, click, rows]) => ({ name, q: fitBase(atEarly, knobs), checks: ['.meet .meet-hero', ...(rows > 0 ? ['.meet .meet-nd', '.meet .meet-later'] : [])], ...(click ? { click } : {}) })),
    ),
    measurements: { meetClear: measureClear, meetLayout: measureMeet, meetConflict: measureConflict, tileBarMeet: measureTileBar },
    rules: {
      tileBarMeet: tileBarRule('tileBarMeet', 'meet tiles', (v) => v.name.startsWith('Meet layout')),
      meetConflict: (variant, results, emit) => {
        if (!isOverlapVariant(variant.name)) return false;
        const m = results.meetConflict;
        let bad = false;
        const fail = (text) => { emit(`  FAIL meet overlap flag: ${text}`); bad = true; };
        if (!m || !m.present) { fail('the flag is not drawn'); return true; }
        for (const h of m.hits) fail(`the flag overlaps ${h}`);
        if (!m.inside) fail(`the flag (x ${m.box.l} to ${m.box.r}, y ${m.box.t} to ${m.box.b}) leaves the hero (hero ends at y ${m.heroBottom}; ${m.stack})`);
        if (m.size < 15.95) fail(`the flag text is ${m.size} px (16 or more)`);
        if (!bad) emit('  ok   meet overlap flag: clear of the keys, people, lights and notice line, inside the hero, text 16 px or more');
        return bad;
      },
      meetClear: (variant, results, emit) => {
        const spec = CLEAR_VARIANTS.find(([name]) => name === variant.name);
        if (!spec) return false;
        const [, knobs, click, rows, right = 'card'] = spec;
        const c = results.meetClear;
        const m = results.meetLayout;
        let bad = false;
        const fail = (text) => { emit(`  FAIL meet clear day: ${text}`); bad = true; };
        if (!c?.present || !m?.present) { fail('the clear page is not drawn'); return true; }
        const at = (name, got, [l, t, r, b]) => {
          if (!got) fail(`${name} is missing`);
          else if ([got.l - l, got.t - t, got.r - r, got.b - b].some((d) => Math.abs(d) > 2)) fail(`${name} is at x ${got.l} to ${got.r}, y ${got.t} to ${got.b}, planned x ${l} to ${r}, y ${t} to ${b}`);
        };
        at('the hero', m.boxes.hero, [124, 24, 944, 510]);
        for (const x of [...m.overlaps, ...m.out, ...m.heroParts, ...c.small.slice(0, 4), ...m.controls.slice(0, 4), ...m.narrow, ...c.hits.slice(0, 4)]) fail(x);
        if (m.clockShown) fail('the frame clock is drawn on Meet (the hero draws the time)');
        if (c.keys && c.words.r > c.keys.l + 0.5) fail(`the words reach x ${c.words.r}, into the keys at x ${c.keys.l}`);
        if (c.words.b > m.boxes.hero.b + 0.5) fail(`the words end at y ${c.words.b}, past the hero`);
        if (c.status && c.words.t < c.status.b - 0.5) fail(`the words start at y ${c.words.t}, over the status row (to y ${c.status.b})`);
        for (const k of CLEAR_KEYS) if (!c.keyNames.some((n) => n.startsWith(k))) fail(`the ${k} key is missing (${c.keyNames.join(', ') || 'none'} shown)`);
        if (knobs.includes(STUDIO) && !c.lights) fail('the lights are missing, and they are set up');
        if (c.rows !== rows) fail(`${c.rows} rows (${rows})`);
        if (rows === 0) {
          if (c.island) fail('an empty card is drawn');
          if (right === 'none') { if (c.later) fail('a right card is drawn with nothing to show in it'); }
          else if (!c.later) fail('the right card is missing');
          else {
            const asked = knobs.includes('askall=');
            if (asked !== c.talk) fail(asked ? 'the question is not in the Ask card' : 'the Ask card is not at rest');
            // Full once there is a conversation, or when a list is longer than the card; else it ends one padding under what it holds.
            if (asked || c.laterCut) at('the right card', c.later, [1944, 24, 2540, 510]);
            else {
              at('the right card', c.later, [1944, 24, 2540, Math.min(510, c.laterEnd + 15)]);
              if (right === 'Ask' && c.later.b - c.later.t > 140) fail(`the Ask card is ${Math.round(c.later.b - c.later.t)} px tall at rest (140 at most)`);
            }
            if (c.laterEnd > c.later.b - 10) fail(`the right card cuts what it holds: it ends at y ${c.laterEnd}, the card at y ${c.later.b}`);
            if (c.laterName !== right) fail(`the right card opened on ${c.laterName}, not ${right}`);
          }
        } else {
          at('the next day card', c.island, [984, 24, 1914, 510]);
          at('the right card', c.later, [1944, 24, 2540, 510]);
          for (const h of c.heights) if (Math.abs(h - 56) > 1) { fail(`a row is ${h} px tall (56)`); break; }
          if (c.cut && !c.scrolls) fail('rows are cut and the list does not scroll');
          if (rows <= 3 && c.cut) fail('three rows do not fit');
          // Head, rows, first up and keys, in that order, none over the next, the keys inside the card.
          const stack = [['the heading', c.head], ['the rows', c.list], ['First up', c.first], ['the keys', c.foot]];
          for (const [name, b] of stack) if (!b) fail(`${name} is missing`);
          for (let i = 1; i < stack.length; i++) if (stack[i][1] && stack[i - 1][1] && stack[i][1].t < stack[i - 1][1].b - 0.5) fail(`${stack[i][0]} starts at y ${stack[i][1].t}, over ${stack[i - 1][0]} (to y ${stack[i - 1][1].b})`);
          if (c.foot && c.island && c.foot.b > c.island.b - 16) fail(`the keys end at y ${c.foot.b}, past the card's padding`);
          for (const h of c.buttons) if (h < 39.5 || h > 48.5) fail(`a key is ${h} px tall (40 to 48)`);
          if (click && (!c.pop || !c.island || c.pop.t < c.island.t || c.pop.b > c.island.b + 0.5)) fail('the note does not open inside the card');
        }
        if (!bad) emit('  ok   meet clear day: words clear of the keys, the status row, the four keys and the lights drawn, the next day card (none when nothing is ahead) and the right card at their places, rows 56 px, the heading, rows, First up and keys clear of each other');
        return bad;
      },
      meetLayout: (variant, results, emit) => {
        const m = results.meetLayout;
        if (!variant.name.startsWith('Meet layout')) return false;
        let bad = false;
        const fail = (text) => { emit(`  FAIL meet layout: ${text}`); bad = true; };
        if (!m || !m.present) { fail('the Meet tab did not open'); return true; }
        // The three boxes at their planned places (plus or minus 2).
        const want = { hero: [124, 24, 944, 510], island: [984, 24, 1914, 510], next: [1944, 24, 2540, 510] };
        for (const [name, [l, t, r, b]] of Object.entries(want)) {
          const got = m.boxes[name];
          if (!got) { fail(`${name} is missing`); continue; }
          const off = [['left', got.l, l], ['top', got.t, t], ['right', got.r, r], ['bottom', got.b, b]].filter(([, g, w]) => w !== null && Math.abs(g - w) > 2);
          if (name === 'hero' && off.length) { fail(`${name} is at x ${got.l} to ${got.r}, y ${got.t} to ${got.b}, planned x ${l} to ${r}, y ${t} to ${b}`); continue; }
          if (off.length) fail(`${name} is at x ${got.l} to ${got.r}, y ${got.t} to ${got.b}, planned x ${l} to ${r}, y ${t} to ${b}`);
        }
        for (const o of m.overlaps) fail(`overlap: ${o}`);
        for (const s of m.small.slice(0, 4)) fail(`text under 16 px: ${s}`);
        for (const c of m.controls.slice(0, 4)) fail(`control size: ${c}`);
        if (m.clockShown) fail('the frame clock is drawn on Meet (the hero draws the time)');
        // The island's active body must be drawn, with words in it: hiding the body alone leaves a header and a footer.
        if (m.islandText === 0 || !m.bodyBox || m.bodyBox.h < 60 || (m.bodyText === 0 && !m.hiddenOnAir)) fail('the island is empty (its body is ' + (m.bodyBox ? m.bodyBox.h + ' px tall with ' + m.bodyText + ' characters' : 'not drawn') + ')');
        for (const c of m.brief.cut.slice(0, 3)) fail(c);
        for (const w of m.brief.wrap.slice(0, 3)) fail(w);
        if (m.brief.bodyOver && m.brief.bodyOver.sh > m.brief.bodyOver.ch + 1) fail(`the card body scrolls (content ${m.brief.bodyOver.sh} px in ${m.brief.bodyOver.ch} px)`);
        if (m.brief.colTops.length === 2 && Math.abs(m.brief.colTops[0] - m.brief.colTops[1]) > 2) fail(`the two columns start at y ${m.brief.colTops[0]} and y ${m.brief.colTops[1]}`);
        if (variant.name === TWO_COL_VARIANT && (m.brief.cols !== 2 || m.brief.sections < 4)) fail(`the client card draws ${m.brief.cols} columns and ${m.brief.sections} sections (2 and 4 or more)`);
        if (variant.name.includes('Up next') && !m.brief.upNext) fail('the empty meeting did not show Up next');
        if (variant.name.includes('quiet card') && !m.brief.quiet) fail('the last meeting of the day did not show the quiet card');
        if (m.brief.ask) fail('the brief draws an ask field (Ask lives in the right panel now)');
        const ap = m.brief.askPanel;
        if (variant.name === ASK_VARIANT && !ap) fail('the Ask switch did not open the Ask panel');
        if (ap) {
          if (!ap.field) fail('the Ask panel has no field');
          else {
            if (ap.h < 39.5 || ap.h > 48.5) fail(`Ask field is ${ap.h} px tall (40 to 48)`);
            if (ap.bottom > ap.panelBottom + 0.5) fail(`Ask field ends at y ${ap.bottom}, past the panel (y ${ap.panelBottom})`);
            if (ap.inSize !== null && ap.inSize < 15.95) fail(`Ask field text is ${ap.inSize} px (16 or more)`);
          }
        }
        for (const o of m.out) fail(o);
        for (const o of m.heroParts.slice(0, 3)) fail(`hero overlap: ${o}`);
        for (const n of m.narrow.slice(0, 3)) fail(`key size: ${n}`);
        if (m.dialInfo && (Math.abs(m.dialInfo.w - 120) > 0.5 || Math.abs(m.dialInfo.h - 120) > 0.5)) fail(`the ring is ${m.dialInfo.w} by ${m.dialInfo.h} px (120)`);
        if (m.grid && (m.grid.display !== 'grid' || m.grid.cells > 8)) fail(`the keys are a ${m.grid.display} of ${m.grid.cells} cells (a grid of eight at most)`);
        if (m.titleInfo) {
          const t = m.titleInfo;
          if (t.long && t.lines > 4) fail(`the long title takes ${t.lines} lines (four at most)`);
          if (!t.long && t.lines > 3) fail(`the title takes ${t.lines} lines (three at most)`);
          if (t.by !== null && t.bottom > t.by + 0.5) fail(`the title ends at y ${t.bottom}, below where the lines under it begin (y ${t.by})`);
        }
        if (!bad) emit('  ok   meet layout: hero, island and Next card at their places, no overlap, text 16 px or more, controls 40 to 48 px (keys 112 tall, 96 wide or more), the 120 px ring, the key grid inside the hero and clear of everything else, title inside the hero, no frame clock, island never empty');
        return bad;
      },
    },
    breaks: {
      'meet-clear-rows-push': { css: '.meet .meet-nd-rows { flex: none !important; }', expect: /^ *FAIL meet clear day: (First up starts at|the keys start at|the keys end at)/m, appliesTo: (v) => v.name === CLEAR_VARIANTS[2][0] },
      'meet-clear-text-size': { css: '.meet .meet-nd-p { font-size: 13px !important; }', expect: /^ *FAIL meet clear day: text under 16 px: /m, appliesTo: (v) => v.name === CLEAR_VARIANTS[0][0] },
      'meet-clear-words-wide': { css: '.meet .meet-clear-words { width: 420px !important; }', expect: /^ *FAIL meet clear day: the words reach x /m, appliesTo: (v) => v.name === CLEAR_VARIANTS[0][0] },
      'meet-clear-key-gone': { css: '.meet .meet-clear .meet-key[data-role="camera-check"] { display: none !important; }', expect: /^ *FAIL meet clear day: the Camera check key is missing/m, appliesTo: (v) => v.name === CLEAR_VARIANTS[0][0] },
      'meet-clear-lights-gone': { css: '.meet .meet-clear .meet-lights { display: none !important; }', expect: /^ *FAIL meet clear day: the lights are missing/m, appliesTo: (v) => v.name === CLEAR_VARIANTS[0][0] },
      'meet-clear-words-high': { css: '.meet .meet-clear-words { top: 6px !important; }', expect: /^ *FAIL meet clear day: the words start at y /m, appliesTo: (v) => v.name === CLEAR_VARIANTS[0][0] },
      'meet-clear-right-gone': { css: '.meet .meet-later { display: none !important; }', expect: /^ *FAIL meet clear day: the right card is missing/m, appliesTo: (v) => v.name === CLEAR_VARIANTS[7][0] },
      'meet-clear-ask-tall': { css: '.meet .meet-body > .meet-later { height: 486px !important; }', expect: /^ *FAIL meet clear day: the Ask card is 486 px tall at rest/m, appliesTo: (v) => v.name === CLEAR_VARIANTS[6][0] },
      'meet-clear-ask-short': { css: '.meet .meet-body > .meet-later { height: 130px !important; }', expect: /^ *FAIL meet clear day: the right card is at x 1944 to 2540, y 24 to 154,/m, appliesTo: (v) => v.name === CLEAR_VARIANTS[9][0] },
      'meet-clear-followups-loose': { css: '.meet .meet-body > .meet-later { height: 486px !important; }', expect: /^ *FAIL meet clear day: the right card is at x 1944 to 2540, y 24 to 510,/m, appliesTo: (v) => v.name === CLEAR_VARIANTS[10][0] },
      'tilebar-meet': { css: '.st-name, .st-tg-sw { padding-bottom: 0 !important; } .st-track, .st-bar { bottom: 8px !important; }', expect: /^ *FAIL meet tiles: tile ".*" text \(with descenders\) ends/m, appliesTo: (v) => v.name.includes('studio lights on') },
      'meet-key-narrow': { css: '.meet .meet-hero .meet-key { width: 80px !important; }', expect: /^ *FAIL meet layout: key size: /m, appliesTo: (v) => v.name === VARIANTS[1][0] },
      'meet-ring-size': { css: '.meet .meet-hero .meet-ring-dial { width: 164px !important; height: 164px !important; }', expect: /^ *FAIL meet layout: the ring is /m, appliesTo: (v) => v.name === VARIANTS[1][0] },
      'meet-hero-overlap': { css: '.meet .meet-hero .meet-ppl { top: 200px !important; }', expect: /^ *FAIL meet layout: hero overlap: /m, appliesTo: (v) => v.name === VARIANTS[1][0] },
      'meet-island-box': { css: '.meet .meet-island { left: 600px !important; }', expect: /^ *FAIL meet layout: island is at /m, appliesTo: (v) => v.name === VARIANTS[0][0] },
      'meet-conflict-over-lights': { css: '.meet .meet-conflict { position: absolute !important; left: 326px !important; top: 174px !important; width: 410px !important; }', expect: /^ *FAIL meet overlap flag: the flag overlaps/m, appliesTo: (v) => v.name === OVERLAP_VARIANT },
      'meet-overlap': { css: '.meet .meet-later { left: 1600px !important; }', expect: /^ *FAIL meet layout: overlap: /m, appliesTo: (v) => v.name === VARIANTS[1][0] },
      'meet-text-size': { css: '.meet .meet-ppl-n { font-size: 13px !important; }', expect: /^ *FAIL meet layout: text under 16 px: /m, appliesTo: (v) => v.name === VARIANTS[1][0] },
      'meet-long-title': { css: '.meet .meet-hero-title { -webkit-line-clamp: unset !important; display: block !important; }', expect: /^ *FAIL meet layout: (the long title takes|the title takes|the title ends)/m, appliesTo: (v) => v.name === LONG_TITLE_VARIANT },
      'meet-clock': { css: ".main[data-place='meet'] > .top > div:has(> .clk) { display: block !important; }", expect: /^ *FAIL meet layout: the frame clock is drawn/m, appliesTo: (v) => v.name === VARIANTS[1][0] },
      'sections-overflow': { css: '.meet .meet-island .meet-sec { min-height: 400px !important; }', expect: /^ *FAIL meet layout: (section \d+ ends at|the card body scrolls)/m, appliesTo: (v) => v.name === TWO_COL_VARIANT },
      'sections-header-wrap': { css: '.meet .meet-island .meet-sec-hd { width: 60px !important; flex-wrap: wrap !important; white-space: normal !important; }', expect: /^ *FAIL meet layout: section header \d+ wraps/m, appliesTo: (v) => v.name === TWO_COL_VARIANT },
      'sections-columns-misaligned': { css: '.meet .meet-island .meet-sec-col + .meet-sec-col { padding-top: 40px !important; }', expect: /^ *FAIL meet layout: the two columns start at /m, appliesTo: (v) => v.name === TWO_COL_VARIANT },
      'ask-small': { css: '.meet .ask-in input { font-size: 13px !important; }', expect: /^ *FAIL meet layout: (Ask field text is |text under 16 px)/m, appliesTo: (v) => v.name === ASK_VARIANT },
      'ask-tall': { css: '.meet .ask-in { height: 80px !important; }', expect: /^ *FAIL meet layout: Ask field is /m, appliesTo: (v) => v.name === ASK_VARIANT },
      'meet-island-empty': { css: '.meet .meet-isl-body { display: none !important; }', expect: /^ *FAIL meet layout: the island is empty/m, appliesTo: (v) => v.name === VARIANTS[0][0] },
    },
  },
};
