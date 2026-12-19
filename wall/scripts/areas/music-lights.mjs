// Music lights on Home: the Lights pill at the end of the Sound card's play row and its popup (header switch, what it
// follows, the Ambient / Balanced / Spotlight segment and its line, "Start when Sonos plays", More settings, the Gaming
// Desk note). Every state comes from the `?mlights=` and `?mlwrite=` knobs of the development mocks
// (`src/bridge/devMocks/musicLights.ts`).

const at = '2026-11-11T16:55:00-08:00';
const STUDIO = 'keys2=both&studio=threelooks&desktoken=set&office=desk&officeoff=none';
const galleryQuery = (knobs) => `hz=home&at=${encodeURIComponent(at)}&clock=review&weather=ok&${STUDIO}&${knobs}`;
const fitQuery = (knobs) => `?hz=home&at=${at}&${STUDIO}&${knobs}`;
const CHECKS = ['.home .sound-panel', '.home .np-col', '.home .np-ctl', '.home .ml-pill'];
const OPEN = '.ml-main';

/** Runs in the page: the play row, its buttons and the pill, and the popup with its texts. */
function measureMusicLights() {
  const q = (s) => document.querySelector(s);
  const box = (e) => {
    if (!e) return null;
    const b = e.getBoundingClientRect();
    return { l: b.left, r: b.right, t: b.top, b: b.bottom, w: b.width, h: b.height };
  };
  const stage = box(q('.stage') ?? document.documentElement);
  const row = q('.home .np-ctl');
  const pop = q('.home .ml-pop');
  const small = [];
  const cut = [];
  if (pop) {
    for (const e of [pop, ...pop.querySelectorAll('*')]) {
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      if (parseFloat(cs.fontSize) < 15.99) small.push('"' + e.textContent.trim().slice(0, 24) + '" is ' + cs.fontSize);
      if (e.scrollWidth > e.clientWidth + 1 && cs.overflow !== 'visible' && cs.textOverflow !== 'ellipsis') cut.push('"' + e.textContent.trim().slice(0, 24) + '"');
    }
  }
  return {
    stage,
    row: box(row),
    items: row ? [...row.children].map((e) => ({ name: e.getAttribute('aria-label') || e.textContent.trim().slice(0, 16), ...box(e) })) : [],
    pill: box(q('.home .ml-pill')),
    anchor: box(q('.home .ml-anchor')),
    panel: box(q('.home .sound-panel')),
    word: box(q('.home .ml-word')),
    wordCut: (() => {
      const w = q('.home .ml-word');
      return w ? w.scrollWidth > w.clientWidth + 1 : false;
    })(),
    pop: box(pop),
    small,
    cut,
  };
}

const V_ON = 'Music lights, on';
const V_WAIT = 'Music lights, waiting, nothing playing';
const V_SKIP = 'Music lights, with back and next';
const V_POP = 'Music lights, popup';
const V_POP_WAIT = 'Music lights, popup, nothing playing';
const V_POP_SKIP = 'Music lights, popup, with back and next';
const POPS = [V_POP, V_POP_WAIT, V_POP_SKIP];

function rule(v, results, emit) {
  if (!v.name.startsWith('Music lights')) return false;
  const m = results.musiclights;
  const fails = [];
  if (!m.pill) fails.push('the pill is not on the page');
  else {
    if (m.pill.w < 150) fails.push(`the pill is ${m.pill.w} px wide`);
    if (m.row && (m.pill.r > m.row.r + 0.5 || m.pill.t < m.row.t - 0.5 || m.pill.b > m.row.b + 0.5)) fails.push('the pill leaves the play row');
    if (m.wordCut) fails.push('the pill word is cut');
  }
  for (let i = 1; i < m.items.length; i += 1) {
    if (m.items[i].l < m.items[i - 1].r - 0.5) fails.push(`"${m.items[i - 1].name}" and "${m.items[i].name}" overlap`);
  }
  for (const it of m.items) if (it.w < 40) fails.push(`"${it.name}" is ${it.w} px wide`);
  if (POPS.includes(v.name)) {
    if (!m.pop) fails.push('the popup did not open');
    else {
      if (m.pop.l < m.stage.l || m.pop.r > m.stage.r || m.pop.t < m.stage.t || m.pop.b > m.stage.b) fails.push('the popup leaves the stage');
      // Beside the pill (18 px to its right), 470 px wide, its top over the Moods cards and its foot inside the Sound card.
      if (Math.abs(m.pop.w - 470) > 1) fails.push(`the popup is ${m.pop.w} px wide (470 expected)`);
      if (m.anchor && Math.abs(m.pop.l - m.anchor.r - 18) > 1) fails.push(`the popup starts ${Math.round(m.pop.l - m.anchor.r)} px right of the pill (18 expected)`);
      if (m.panel && m.pop.b > m.panel.b) fails.push(`the popup ends at y ${Math.round(m.pop.b)}, below the Sound card (${Math.round(m.panel.b)})`);
      if (m.pill && (m.pop.t > m.pill.t || m.pop.b < m.pill.b)) fails.push('the popup does not span the pill');
    }
    if (m.small.length) fails.push(`text under 16 px: ${m.small.join('; ')}`);
    if (m.cut.length) fails.push(`text cut: ${m.cut.join('; ')}`);
  }
  if (fails.length === 0) {
    const pop = m.pop ? `, popup ${Math.round(m.pop.w)} px at x ${Math.round(m.pop.l)} to ${Math.round(m.pop.r)}, y ${Math.round(m.pop.t)} to ${Math.round(m.pop.b)}, inside the stage and the card's foot, text 16 px or more` : '';
    emit(`  ok   music lights: pill ${Math.round(m.pill.w)} px in the play row, buttons apart${POPS.includes(v.name) ? pop : ''}`);
    return false;
  }
  for (const f of fails) emit(`  FAIL music lights: ${f}`);
  return true;
}

const on = (name) => (v) => v.name === name;
const variant = (name, knobs, extra = {}) => ({ name, q: fitQuery(knobs), checks: CHECKS, ...extra });
const state = (name, knobs, expect, actions) => ({ screen: 'home', name, query: galleryQuery(knobs), custom: true, expect, actions });
/** The office Music sync chip at the foot of Unwind. */
const office = (name, knobs, expect, actions) => ({
  screen: 'unwind',
  name,
  query: `hz=unwind&at=${encodeURIComponent('2026-11-11T22:30:00-08:00')}&clock=review&weather=ok&desktoken=set&office=five&${knobs}`,
  custom: true,
  expect,
  actions,
});

export default {
  name: 'music-lights',
  gallery: {
    states: [
      state('music lights: on, following the song', 'mlights=on', ['Night Drive', 'Lights']),
      state('music lights: Auto on, waiting for music', 'mlights=waiting&sonos=quiet', ['Nothing playing', 'Waiting']),
      state('music lights: popup opened', 'mlights=on', ['Music lights', 'Following', 'Balanced', 'Start when Sonos plays', 'More settings'], OPEN),
      state('music lights: off', 'mlights=off', ['Lights']),
      state('music lights: popup, waiting for Gaming Desk', 'mlights=desk', ['Waiting for Gaming Desk sync to end'], OPEN),
      state('music lights: popup, engine down', 'mlights=down', ['The music lights engine is not running'], OPEN),
      state('music lights: popup, took the Gaming Desk stream', 'mlights=took', ['Took the house Hue stream from Gaming Desk sync'], OPEN),
      state('music lights: popup, custom preset', 'mlights=custom', ['A custom preset from the home app is in use'], OPEN),
      state('music lights: popup, no desk token', 'mlights=notoken', ['Add the desk token in Tools'], OPEN),
      state('music lights: with back and next', 'mlights=on&np=skip', ['Lights']),
      office('music lights: Office Music sync paused for them', 'lsync=house&mlights=took', ['Music sync', 'Paused for house music lights'], 'wait:3500 >> is:[data-mood="sync"][data-state="paused"] >> hover:[data-part="sync-switch"] >> wait:600'),
      office('music lights: Office Music sync asks to take the stream back', 'lightsync=paired&mlights=on', ['Music lights on Home are using the Hue stream', 'Take it back', 'Cancel'], '[data-part="sync-switch"] >> wait:800'),
    ],
  },
  fit: {
    variants: [
      variant(V_ON, 'mlights=on'),
      variant(V_WAIT, 'mlights=waiting&sonos=quiet'),
      variant(V_SKIP, 'mlights=on&np=skip'),
      // The popup sits over the cards on purpose, so the play row and its column are not size checked here (the rule checks the popup).
    variant(V_POP, 'mlights=on', { click: OPEN, checks: ['.home .sound-panel', '.home .ml-pill'] }),
    variant(V_POP_WAIT, 'mlights=waiting&sonos=quiet', { click: OPEN, checks: ['.home .sound-panel', '.home .ml-pill'] }),
    variant(V_POP_SKIP, 'mlights=on&np=skip', { click: OPEN, checks: ['.home .sound-panel', '.home .ml-pill'] }),
    ],
    measurements: { musiclights: measureMusicLights },
    rules: { musiclights: rule },
    breaks: {
      'musiclights-narrow': { css: '.ml-anchor { flex-basis: 90px !important; }', expect: /^ *FAIL music lights: (the pill is \d+(\.\d+)? px wide|the pill word is cut)/m, appliesTo: on(V_ON) },
      'musiclights-text': { css: '.ml-hint, .ml-line { font-size: 13px !important; }', expect: /^ *FAIL music lights: text under 16 px/m, appliesTo: on(V_POP) },
      'musiclights-pop-wide': { css: '.ml-pop { width: 520px !important; }', expect: /^ *FAIL music lights: the popup is \d+(\.\d+)? px wide/m, appliesTo: on(V_POP_WAIT) },
      'musiclights-pop': { css: '.ml-pop { bottom: -600px !important; }', expect: /^ *FAIL music lights: the popup leaves the stage/m, appliesTo: on(V_POP) },
    },
  },
};
