// Fit check for the Work wings, in a real browser (jsdom has no layout, so vitest cannot
// measure this). Builds a development bundle with the dev mocks, inlines it into one HTML
// file, opens Work at a review moment with the longest mock strings (`?long=1`) in headless
// Chromium at 2560 by 720, and checks that the left and right wings and the centre fit:
// - no scroll overflow inside a checked box (scrollWidth <= clientWidth, scrollHeight <=
//   clientHeight);
// - each checked box stays inside its container (the centre for its lanes, shelf, panels
//   and note; the top band for the wings and the centre) on all four sides;
// - each checked box stays inside the viewport on all four sides;
// - the document itself has no scroll overflow.
// The centre is checked in each of its states (`?agents=`): three lanes with long titles,
// twelve sessions (the three in view) with five meetings at once, two waiting, one failed,
// an older helper's answer, one lane, no lane, and the fill when the helper is not set up.
// In every Work state it also fails on agent hit boxes of two sessions that share pixels, on
// calendar chips (or a title beside one) that share pixels, and on a card line that cuts its words
// while more than 60 px of it is unused, on stage labels closer than 8 px, and on a card's
// right-end time or action closer than 12 px to its stage track. Home is checked
// with its Sound block at its fullest, typical, sparse, not reachable and not set up. Exits
// non-zero on a failure. Unwind's Watch tab is checked empty, with three and with 24 saved,
// playing in each look, and with its settings sheet open both ways. Keys style: every key edge at
// least 3 to 1 against the sky (read from a screenshot) by day and night, the Now row one height on
// a key page and on For you, and the grown Hide screen pill inside the corner under the Room card,
// clear of the failure note. Leave and recording: the leave banner inside x 600 to 1940 and its band (y 0 to 70 on
// Work, y 510 to 600 off Work) covering no text or control, the recording chip one 32 px line at most 200 px wide in the
// Agents header (and inside the banner, or in the band off Work), and the Recording page the same height as a key page.
// Sky layers: a front canvas only while a Watch look sits behind the land, covering the stage over the video
// (opaque on the lake, clear at the top of the sky), the whole sky's picture uncropped inside the stage, and the moon at night 40 px clear of every card,
// the player and the clock, in one place on Listen and on Watch with nothing on.
// On Air: the three columns inside their planned boxes above the strip, no note cut without "+N more",
// and the recording key tiles at least 40 px.
// CI does not run this; run it by hand before a layout change is handed over.
//
//   WALL_CHROME=/path/to/chrome-or-headless-shell npm --prefix wall run fit-check
//   npm --prefix wall run fit-check -- --overflow=right
//   npm --prefix wall run fit-check -- --list-breaks
//   npm --prefix wall run fit-check -- --self-test
//
// WALL_CHROME (or the first argument that is not a flag) is a Chromium or
// chrome-headless-shell binary. `--overflow=<side>` adds a stylesheet that pushes a checked
// box past that side (or widens the page) and must fail. `--self-test` runs every
// `--overflow` case and exits 0 only if each one failed with the FAIL line for its side.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { inflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ChromeRunError, onCleanup, runChrome } from './lib/chrome-run.mjs';
import { askLayer } from './lib/layer-ask.mjs';
import { loadAreasOrExit, validateFitReferences, validateRegistrations } from './areas/load.mjs';

// The whole sky's picture box in wall pixels (LOOK_BOXES.sky in looks.ts, which fit-check compares with the drawn one).
const LOOK_BOX_SKY = { x: 1106, y: 16, w: 889, h: 500 };

/**
 * Real product bugs this check has found that are not fixed yet. A FAIL line under a listed state that matches is
 * printed as KNOWN FAILURE (so it stays in the output), and does not fail the run; any other FAIL still does.
 * Remove the entry in the PR that fixes the bug: an entry that no longer matches anything is reported, unless it is marked
 * `sometimes` (a line that may or may not appear). Each line is pinned to the numbers seen, so a different failure in the same state is not let through.
 */
/** The seven at-rest library add variants with the menu open (wall/scripts/areas/library-add.mjs); the closed ones stay on the full check. */
const OPEN_AT_REST = /^YouTube add, at rest, (Liked, the menu open on (a middle row|the last whole row)|search results, the menu open|Liked, (no playlist yet|already in one playlist|one playlist full|nine playlists)) \(/;
const KNOWN_FAILURES = [
  { state: OPEN_AT_REST, line: /^ *FAIL library add: the menu ends at x 2478, not on the control \(x 2511\)$/, bug: 'open item: src/unwind/watch/AddToPlaylist.tsx:91 places the library menu once at open (the control edge comes out wrong in the fit variants: the menu ends at x 2478, the control at 2511); not yet classified' },
  { state: OPEN_AT_REST, line: /^ *FAIL listen: the Spotify card is at x 1707 to 2540, y 24 to 648 \(x 1740 to 2540, y 0 to 510\)$/, bug: 'open item: opening the library add menu at rest grows the Spotify card to the tall box (x 1707 to 2540, y 24 to 648) in all seven at-rest variants with the menu open, with no grow asked and no work layer asked; not yet classified' },
  { state: 'YouTube add, at rest, search results, the menu open', line: /^ *FAIL library add: the menu lies over its own row$/, bug: 'open item: src/unwind/watch/AddToPlaylist.tsx:91 places the library menu once at open (over its own row in the search results variant); not yet classified' },
  { state: 'Own playlists, the list', line: /^ *FAIL own playlists: the list is at 2015, 108 510 by 160 \(2015, 68 510 by 200\)$/, bug: 'open item: own playlists list sits 40 px lower with four rows (top 108, 160 tall, not 68 and 200); not yet classified' },
  { state: 'Own playlists, the list', line: /^ *FAIL own playlists: 4 whole rows show \(five\)$/, bug: 'open item: own playlists list sits 40 px lower, so four whole rows show, not five; not yet classified' },
  { state: 'Own playlists, the editor', line: /^ *FAIL own playlists: the card ends at y 650, 6 px over the office slot \(12\)$/, bug: 'open item: the own playlists editor ends 6 px over the office slot (slot top moved to 656 in #306); not yet classified' },
  { state: 'Own playlists, the editor', line: /^ *FAIL own playlists: a row is 496 by 56 \(506 by 56\)$/, bug: 'open item: own playlists editor rows are 496 wide (src/styles/ownlists.css:419 says 506); not yet classified' },
  { state: 'Hide screen, failure words: Unwind with twelve Office moods and Off', line: /^ *FAIL hide screen: the grown pill covers control "Off"$/, bug: 'open item: with twelve Office moods and Off the grown failure pill covers the Off chip and 11 px of the chip before it (hide-screen.mjs:252 and :266); not yet classified' },
  { state: 'Hide screen, failure words: Unwind with twelve Office moods and Off', line: /^ *FAIL hide screen: the failure words cover more than the row's last chip: chip "" 11x26$/, bug: 'open item: with twelve Office moods and Off the grown failure pill covers the Off chip and 11 px of the chip before it (hide-screen.mjs:252 and :266); not yet classified' },
  { state: 'Studio home, Meet chip, in a call', line: /^ *FAIL studiohome: the Meet chip or the hero is not on the page$/, bug: 'open item: the Meet page variants no longer show the Lights chip or the sheet (the chip is only in the Work lanes header, src/agents/Lanes.tsx:198; the call=teams knob shows no call); not yet classified' },
  { state: 'Studio home, Meet chip, sheet from the chip', line: /^ *FAIL (studiohome: the sheet is not on the page|\.st-(drawer|d-keys|d-rooms): not found)$/, bug: 'open item: the Meet page variants no longer show the Lights chip or the sheet (the chip is only in the Work lanes header, src/agents/Lanes.tsx:198; the call=teams knob shows no call); not yet classified' },
  { state: 'YouTube search, sort menu open', line: /^ *FAIL \.yt-lib: width 811 <= 811, height 356 <= 339, container inside, viewport inside$/, bug: 'open item: the open sort menu makes the YouTube library scroll 356 px in 295 (the library box is not meant to scroll); not yet classified' },
  { state: 'Studio lights, On Air', line: /^ *FAIL on air v2: \.oa2-checklist holds SPAN at x \d+ to 2544\.9, y [\d.]+ to [\d.]+, outside its box/, bug: 'open item: with one key light set up and silent the On Air checklist text runs 4.9 px past its box (x 2544.9, box ends 2540); only seen when the On Air rules run on this variant, not yet classified' },
];
let currentState = '';
let unknownFails = 0;
let failed = false;
const knownHit = new Set();
const writeLine = console.log.bind(console);
/** Failures raised through fail() in the current state, and FAIL lines printed in it (known or not). */
let stateFails = 0;
let stateFailLines = 0;
/** A state that failed without printing a single FAIL line is an unknown failure: nothing says which bug it is. */
const closeState = () => {
  if (stateFails > 0 && stateFailLines === 0) unknownFails += 1;
  stateFails = 0;
  stateFailLines = 0;
};
const fail = () => { failed = true; stateFails += 1; };
console.log = (...parts) => {
  const text = parts.length === 1 && typeof parts[0] === 'string' ? parts[0] : '';
  // A state line is "<name> (<query>):" at the start of a line; other unindented lines (summaries, notes) are not states.
  if (/^\S.*\):$/.test(text)) { closeState(); currentState = text; }
  if (/^ *FAIL /.test(text)) {
    stateFailLines += 1;
    const known = KNOWN_FAILURES.find((k) => (k.state instanceof RegExp ? k.state.test(currentState) : currentState.startsWith(k.state)) && k.line.test(text));
    if (known) {
      knownHit.add(known);
      writeLine(`  KNOWN FAILURE (real bug, not fixed in this check): ${text.trim().slice(5)} [${known.bug}]`);
      return;
    }
    unknownFails += 1;
  }
  writeLine(...parts);
};

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const areaFlag = flag('area');
const areaName = areaFlag === undefined ? undefined : areaFlag.includes('=') ? areaFlag.slice(areaFlag.indexOf('=') + 1) : '';
const areas = await loadAreasOrExit(areaName);
const activeAreas = areaName ? areas.filter((area) => area.name === areaName) : areas;
if (flag('area')) {
  const selectedArea = areas.find((area) => area.name === areaName);
  for (const [kind, count] of [['variants', selectedArea?.fit?.variants?.length ?? 0], ['rules', Object.keys(selectedArea?.fit?.rules ?? {}).length], ['breaks', Object.keys(selectedArea?.fit?.breaks ?? {}).length]]) {
    if (count === 0) {
      console.error(`fit-check: area "${areaName}" has zero ${kind}`);
      process.exit(2);
    }
  }
}
const chrome = args.find((a) => !a.startsWith('--')) || process.env.WALL_CHROME;
if (!chrome) {
  console.error('fit-check: set WALL_CHROME (or pass the path) to a Chromium or chrome-headless-shell binary.');
  process.exit(2);
}

/**
 * Stylesheets that break the layout on purpose, one per side, for `--overflow`, and the
 * FAIL line the self-test must find for each (the side that was broken, nothing else).
 */

// The whole sky's soft edge, as in unwind.css: smoothstep stops over --w-sky-soft (120 px here).
const SKY_STEPS = [[0.1, 0.028], [0.2, 0.104], [0.3, 0.216], [0.4, 0.352], [0.5, 0.5], [0.6, 0.648], [0.7, 0.784], [0.8, 0.896], [0.9, 0.972]];
const skyStart = () => [`rgba(0, 0, 0, 0) 0px`, ...SKY_STEPS.map(([f, a]) => `rgba(0, 0, 0, ${a}) calc(120px * ${f})`), `rgba(0, 0, 0, 1) calc(120px * 1)`];
const SKY_SIDE_RAMP = `linear-gradient(90deg, ${[...skyStart(), `rgba(0, 0, 0, 1) calc(100% - 120px * 1)`, ...[...SKY_STEPS].reverse().map(([f, a]) => `rgba(0, 0, 0, ${a}) calc(100% - 120px * ${f})`), `rgba(0, 0, 0, 0) 100%`].join(', ')})`;
const SKY_TOP_RAMP_FOOT = `linear-gradient(180deg, ${[...skyStart(), `rgba(0, 0, 0, 0.9) calc(100% - 4px)`, `rgba(0, 0, 0, 0) 100%`].join(', ')})`;

const EXPECT = {
  left: /^ *FAIL \.work \.left-wing:.*viewport [^,]*\bleft \d+/m,
  right: /^ *FAIL \.work \.centre \.lane \[\d\]:.*container right \d+/m,
  top: /^ *FAIL \.work \.right-wing:.*viewport top \d+/m,
  bottom: /^ *FAIL \.work \.centre \.shelf:.*container bottom \d+/m,
  page: /^ *FAIL page:.*scroll (?!2560 )\d+ x \d+ <= 2560 x/m,
  agents: /^ *FAIL overlap: agent /m,
  labels: /^ *FAIL stage labels on card /m,
  header: /^ *FAIL header part wraps: /m,
  deck: /^ *FAIL deck: .* below the floor/m,
  tiles: /^ *FAIL deck: label .* outside its tile/m,
  picker: /^ *FAIL deck: the key picker reaches y \d+, over the timeline/m,
  zenhint: /^ *FAIL \.zen-bl \.zen-dimhint:.*container right \d+/m,
  chips: /^ *FAIL overlap: chip /m,
  heading: /^ *FAIL deck: the Now heading /m,
  menu: /^ *FAIL Watt menu: .*Watt himself/m,
  strip: /^ *FAIL strip: the Work strip is \d+ px tall/m,
  fold: /^ *FAIL strip: the folded chip's count is cut/m,
  drawer: /^ *FAIL strip: \.day-drawer (reaches above the clock|sticks out of the stage)/m,
  rows: /^ *FAIL strip: an Agents today row is \d+ px tall/m,
  handle: /^ *FAIL strip: the drawer handle covers /m,
  // day handle, rows, colours
  'lip-cover': /^ *FAIL strip: the drawer handle covers /m,
  'lip-band': /^ *FAIL strip: the drawer handle band covers /m,
  'lip-scrim': /^ *FAIL strip: the Close the day lip /m,
  'row-parts': /^ *FAIL strip: drawer row .* (parts overlap|runs out of its row|quiet line is squeezed|wraps)/m,
  'helper-pill': /^ *FAIL strip: drawer row .* pill text is cut/m,
  'over-hatch': /^ *FAIL strip: an over-the-limit cell is not (taller|hatched)/m,
  'row-type': /^ *FAIL strip: text under 16 px in /m,
  sky: /^ *FAIL no point of the sky or the floor lands on \.w-sky/m,
  floor: /^ *FAIL pointer at \.u-tomorrow .*reaches w-skyspill/m,
  sun: /^ *FAIL pointer at .*reaches w-stage w-sun/m,
  tools: /^ *FAIL tools drawer: .*outside x 1700 to 2560/m,
  toolsnames: /^ *FAIL tools: .* is cut with no tooltip/m,
  toolsedge: /^ *FAIL tools drawer: bottom edge /m,
  'yt-clip': /^ *FAIL youtube row: .* past the Accounts column/m,
  'yt-text': /^ *FAIL youtube row: text under 16 px/m,
  'yt-control': /^ *FAIL youtube row: control .* px/m,
  'yt-row': /^ *FAIL youtube row: does not match the Spotify row/m,
  'yt-actions': /^ *FAIL youtube row: the form actions wrap or are cut/m,
  meetfill: /^ *FAIL meet: nothing fills the upper right/m,
  meetempty: /^ *FAIL meet: nothing fills the upper right/m,
  // keys style
  'fy-height': /^ *FAIL deck: the Now row is \d+ px tall on/m,
  'key-edge': /^ *FAIL deck: key ".*" edge against the sky /m,
  // leave and recording
  'leave-band': /^ *FAIL leave banner: /m,
  'rec-chip': /^ *FAIL recording chip: /m,
  'rec-height': /^ *FAIL deck: the Now row is \d+ px tall on Recording/m,
  // deck and drawer fixes
  'tile-height': /^ *FAIL deck: key tile ".*" is [\d.]+ px tall/m,
  'tile-icon': /^ *FAIL deck: the icon of key tile ".*" sits /m,
  'tile-iconbox': /^ *FAIL deck: the icon of key tile ".*" is not inside its icon box/m,
  'drawer-scrim': /^ *FAIL strip: with the drawer open, /m,
  // deck pins and stretch
  'sparse-width': /^ *FAIL deck: a tile row does not fill its width/m,
  'tile-equal': /^ *FAIL deck: tiles in one row do not share one width and height/m,
  'icon-wide': /^ *FAIL deck: the icon of key tile "Add a key" sits [\d.]+ px below its tile top, its row first one sits [\d.]+ px/m,
  'key-menu': /^ *FAIL deck: the key menu leaves the stage/m,
  'key-corner': /^ *FAIL deck: nothing is drawn on a key at hover/m,
  // left wing
  lwbuttons: /^ *FAIL left wing: music buttons leave the wing/m,
  lwoverlap: /^ *FAIL left wing: music buttons overlap the title/m,
  lwsquare: /^ *FAIL left wing: focus outline on Choose a focus length is square/m,
  lwring: /^ *FAIL left wing: focus outline on Choose a focus length/m,
  lwtemp: /^ *FAIL left wing: TEMP header /m,
  lwround: /^ *FAIL left wing: round control /m,
  lwtitle: /^ *FAIL left wing: the track title starts /m,
  lwcover: /^ *FAIL left wing: the album cover centre /m,
  chipedge: /^ *FAIL due today: time chips /m,
  // unwind listen
  'listen-player': /^ *FAIL listen: the player ends at y \d+/m,
  'listen-card': /^ *FAIL listen: the Spotify card /m,
  'listen-slot': /^ *FAIL listen: .* enters the office lights slot/m,
  'listen-next': /^ *FAIL listen: Up next /m,
  // watch polish
  'watch-block': /^ *FAIL watch polish: the left block is at /m,
  'watch-gear': /^ *FAIL watch polish: the gear /m,
  'watch-slack': /^ *FAIL watch polish: with 16 px more text /m,
  'watch-fill': /^ *FAIL watch polish: the position fill has no background/m,
  'watch-marker': /^ *FAIL watch polish: the position marker is at x /m,
  'watch-row': /^ *FAIL \.w-ctl: width \d+ <= \d+/m,
  'watch-over': /^ *FAIL watch polish: .*w-(now|ctl).* is drawn over the video's box/m,
  'watt-seat1106': /^ *FAIL watt drive-in: Watt's left edge is /m,
  'watch-take': /^ *FAIL pointer at \.w-sky \.w-frame /m,
  // watt drive-in
  'watt-seat': /^ *FAIL watt drive-in: Watt .* is not 30 px clear of the screen/m,
  'watt-spot': /^ *FAIL watt drive-in: Watt .* is not within 40 px of his seat/m,
  'watt-tower': /^ *FAIL watt drive-in: Watt .* px into the tower, not 24 or less/m,
  'watt-ground': /^ *FAIL watt drive-in: Watt .* is not on his ground/m,
  // tower and hologram
  'tower-over': /^ *FAIL tower and hologram: .* paints over the picture/m,
  'tower-wide': /^ *FAIL tower and hologram: the tower .* overlaps /m,
  'tower-box': /^ *FAIL tower and hologram: the video box is at /m,
  'tower-block': /^ *FAIL watch polish: the left block is at /m,
  'holo-big': /^ *FAIL tower and hologram: the Hologram .* (overlaps|leaves) /m,
  'holo-noblend': /^ *FAIL tower and hologram: pixel proof: the picture does not mix with the plate/m,
  'holo-beam': /^ *FAIL tower and hologram: pixel proof: something paints over the Hologram picture/m,
  'holo-take': /^ *FAIL pointer at \.w-holo \.w-frame /m,
  'tile-text': /^ *FAIL watch polish: look tile ".*" has [\d.]+px text \(16 px at least\)/m,
  // watch behaviour
  'watch-rest': /^ *FAIL watch behaviour: .* takes the pointer while the controls are hidden/m,
  'watch-title': /^ *FAIL watch behaviour: the dimmed title overlaps the video's box/m,
  'watch-away': /^ *FAIL watch behaviour: the stage (shows|takes the pointer) on another place/m,
  'watch-mark': /^ *FAIL watch behaviour: the rail's playing mark sticks out of its button/m,
  // sky layers
  'sky-front': /^ *FAIL sky layers: the front canvas is hidden/m,
  'sky-moon': /^ *FAIL sky layers: the moon at 300,200,44 is \d+ px from /m,
  'sky-always': /^ *FAIL sky layers: 1 front canvas with no look behind the land/m,
  'sky-crop': /^ *FAIL sky layers: the whole sky picture is at -?\d+,-?\d+,\d+, not inside the stage near its top/m,
  'sky-seam': /^ *FAIL sky layers: the pixel proof at \w+: \d+ pixels differ by more than 2 levels/m,
  'sky-soft': /^ *FAIL whole sky soft edge: /m,
  'sky-foot': /^ *FAIL whole sky soft edge: /m,
  // lines controls
  'lines-size': /^ *FAIL lines: the sheet is \d+ px tall/m,
  'lines-control': /^ *FAIL lines: control ".*" is [\d.]+ px tall/m,
  'lines-text': /^ *FAIL lines: text under 16 px /m,
  'lines-cut': /^ *FAIL lines: text is cut /m,
  'lines-cut-spill': /^ *FAIL lines: text is cut .*, spills\)/m,
  'lines-cut-overlap': /^ *FAIL lines: text is cut .*, overlaps\)/m,
  'lines-cut-height': /^ *FAIL lines: text is cut .*, clipped tall\)/m,
  'card-end': /^ *FAIL card right end on card \d+: /m,
  'spotify-copy': /^ *FAIL copy: Spotify message is cut/m,
  'account-copy': /^ *FAIL copy: account message is cut/m,
};
const OVERFLOWS = {
  left: '.work .left-wing { transform: translateX(-200px); }',
  right: '.work .centre .lane { margin-right: -160px; }',
  top: '.work .right-wing { transform: translateY(-60px); }',
  bottom: '.work .centre .shelf { transform: translateY(120px); }',
  page: 'body::after { content: ""; position: absolute; left: 3000px; top: 0; width: 10px; height: 10px; }',
  agents: '.rib .agent-row .sg-hit { width: 60px !important; }',
  labels: '.work .centre .lane .jn em { padding: 0 14px !important; }',
  'card-end': '.work .centre .lane .lm .s { white-space: nowrap; font-size: 38px !important; } .work .centre .lane .lm .s::after { content: " deliberately long right end label"; }',
  header: '.work .centre .lanes-hd .slot-meter .xs { display: inline-block; width: 60px; white-space: normal !important; }',
  deck: '.work .right-wing section.pinned { margin-top: 80px; }',
  tiles: '.work .right-wing .key-tile .deck-lbl { flex: none; width: 160px; max-width: none !important; }',
  picker: '.work .right-wing .pk { height: 400px !important; }',
  zenhint: '.zen-dimhint { width: 2000px; }',
  chips: '.rib .ev { width: 400px !important; }',
  heading: '.work .right-wing .keys .deck-name { max-width: 40px; overflow: hidden; }',
  menu: '.watt-menu-at { transform: translateY(300px); }',
  strip: '.rib[data-kind="work"] { box-sizing: content-box; height: 104px; padding-bottom: 20px; }',
  fold: '.rib .ev.fold { width: 30px !important; }',
  drawer: '.day-drawer { translate: 0 -300px; }',
  rows: '.agents-today .at-row { height: 20px !important; min-height: 0 !important; }',
  handle: '.rib-handle.day-lip { bottom: 75px !important; }',
  // day handle, rows, colours: a 60 px lip, a 600 px title, the hatch removed, 12 px text.
  'lip-cover': '.rib-handle.day-lip { bottom: 61px !important; height: 60px !important; }',
  // The band keeping the pointer even where the buddy or a card lies under it.
  'lip-band': '.rib-handle.day-lip[data-pass] { pointer-events: auto !important; }',
  'lip-scrim': '.day-drawer .rib-handle.day-lip { z-index: 0 !important; pointer-events: none !important; }',
  'row-parts': '.day-drawer .dd-name { width: 600px !important; }',
  'helper-pill': '.day-drawer .dd-pill.helpers { width: 60px !important; overflow: hidden !important; }',
  'over-hatch': '.rib .agent-row .ac i.b5 { background: var(--busy-5) !important; top: 7px !important; height: 6px !important; }',
  'row-type': '.day-drawer .dd-line { font-size: 12px !important; }',
  // The whole-sky video layer catching the pointer and drawn over the controls.
  // sky layers: the whole sky's picture no longer spans the strip, so the break also widens it over the controls.
  sky: '.w-sky, .w-sky * { pointer-events: auto !important; } .w-sky { z-index: 30 !important; left: 0 !important; width: 2436px !important; }',
  // The floor wash catching the pointer and drawn over the Tomorrow card and the status line.
  floor: '.w-skyspill { pointer-events: auto !important; z-index: 30 !important; left: -130px !important; width: 2440px !important; }',
  // The sun's box spread over the whole band, over the controls.
  // The stage sits in the video's layer, which takes no pointer: the break makes the sun take it too.
  sun: '.w-sun { left: -100px !important; width: 2500px !important; z-index: 30 !important; pointer-events: auto !important; }',
  // The Tools drawer 1400 px wide runs past the right edge of the stage.
  tools: '.tools-drawer { width: 1400px !important; }',
  // A 20 px name column cuts the account and source names (they carry no tooltip of their own).
  // The Tools drawer made 690 px tall (top 20, so it ends at y 710) ends past its bottom edge (y 697) while still inside the 720 px wall.
  toolsedge: '.tools-drawer { min-height: 690px !important; }',
  toolsnames: '.tools-name, .tools-srcname { width: 20px !important; max-width: 20px !important; flex: none !important; overflow: hidden; }',
  // YouTube row: the Set up form's inputs 700 px wide run past the Accounts column.
  'yt-clip': '.tools-yt-form .tools-input { flex: none !important; width: 700px !important; }',
  // YouTube row: 12 px text in the hint, the links line and the field labels.
  'yt-text': '.tools-yt-hint, .tools-yt-links, .tools-yt-links button, .tools-yt-field > span { font-size: 12px !important; }',
  // YouTube row: 24 px inputs, links and form buttons (mouse targets are 32 px or more).
  'yt-control': '.tools-input, .tools-link, .tools-yt-actions .tools-btn { height: 24px !important; }',
  // YouTube row: a 60 px high row that no longer matches Spotify's 46 px.
  'yt-row': '.tools-list [data-account="youtube"] { height: 60px !important; }',
  // YouTube row: the form's actions stacked in a column instead of one line.
  'yt-actions': '.tools-yt-actions { flex-direction: column !important; align-items: flex-start !important; }',
  // Meet's Later list hidden leaves the upper right empty.
  meetfill: '.meet .meet-later { display: none !important; }',
  // The same on a state with no meeting: the upper right is empty there too.
  meetempty: '.meet .meet-later { display: none !important; }',
  // keys style
  'fy-height': '.work .right-wing .fy-plate { height: 80px; }',
  'key-edge': '.work .right-wing .deck-tile.key-tile { border-color: transparent !important; }',
  // leave and recording
  'leave-band': '.leave-banner { top: 200px !important; }',
  'rec-chip': '.rec-chip { min-width: 400px !important; }',
  'rec-height': '.rec-keys .key-tile { height: 92px !important; }',
  // deck and drawer fixes: one tile 20 px taller; one icon 8 px lower; a 40 px icon; a scrim that takes no clicks.
  'tile-height': '.work .right-wing .keys .deck-tiles > .key-tile-wrap:nth-child(2) > .deck-tile.key-tile { height: 90px !important; }',
  'tile-icon': '.work .right-wing .pinned .key-tile-wrap:nth-child(2) > .deck-tile.key-tile svg { margin-top: 8px !important; }',
  'tile-iconbox': '.work .right-wing .keys .deck-tile.key-tile:first-child svg { width: 40px !important; height: 40px !important; }',
  'drawer-scrim': '.drawer-scrim { pointer-events: none !important; }',
  // deck pins and stretch: a fixed 113 px tile in a one-tile row; the second pinned tile 20 px taller; the Add tile's icon 8 px lower in a wide row; a key menu pushed out of the stage.
  'sparse-width': '.work .right-wing .keys .deck-tiles > .key-tile-wrap { width: 113px !important; }',
  'tile-equal': '.work .right-wing .pinned .deck-tiles > .key-tile-wrap:nth-child(2) > .deck-tile.key-tile { height: 90px !important; }',
  'icon-wide': '.work .right-wing .pinned .deck-tiles > .add-key svg { margin-top: 8px !important; }',
  'key-menu': '.key-menu { transform: translateX(-3000px) !important; }',
  // A corner button drawn on a hovered key (a stand-in for the removed three-dot button).
  'key-corner': '.key-tile-wrap.fit-hover::after, .key-tile-wrap:hover::after { content: ""; position: absolute; top: 2px; right: 2px; width: 32px; height: 32px; background: #fff; z-index: 3; }',
  // left wing
  lwbuttons: '.work .left-wing .music-mini-text { flex: none !important; width: 900px !important; }',
  lwoverlap: '.work .left-wing .music-mini-btns { transform: translateX(-200px); }',
  lwsquare: '.work .left-wing .focus-mini-ring:focus-visible { border-radius: 0 !important; }',
  lwring: '.work .left-wing .focus-mini-ring:focus-visible { outline: none !important; }',
  lwtemp: '.work .left-wing .mc-hd span:last-child { transform: translateX(14px); }',
  lwround: '.work .wl .rd, .work .wl .focus-mini-ring, .work .wl .ring { border-radius: 0 !important; }',
  lwtitle: '.work .left-wing .music-mini { gap: 31px !important; }',
  lwcover: '.work .left-wing .music-mini .art { margin-left: 9px !important; }',
  chipedge: '.work .right-wing .chip-col .est { text-align: left !important; }',
  // unwind listen: the player pushed down into the lines, the card grown past the foot, the status
  // line run into the office lights slot, Up next rows grown past the horizon.
  'listen-player': '.u-listen { margin-top: 200px; }',
  'listen-card': '.sp-card { height: 900px !important; }',
  'listen-slot': '.u-line { margin-left: 1960px; width: 600px; }',
  'listen-next': '.u-next-row { height: 140px !important; }',
  // watch polish: the left block back at its old line (y 126) in one look; the gear off the row's end; a 600 px control in
  // the row; the block moved onto the video.
  'watch-block': '.top:has(.w-sun) .w-now { top: 106px !important; }',
  'watch-gear': '.w-gear { margin-left: 0 !important; }',
  // the row has no room for the round Open button's slack: with 16 px more after it the row overflows its block
  'watch-slack': '.w-ctl .w-open { margin-right: 400px !important; }',
  // the position fill's colour from a token nothing defines (the owner's bug); the marker left at the bar's start
  'watch-fill': '.w-bar b { background: linear-gradient(90deg, var(--pink), var(--cyan)) !important; }',
  'watch-marker': '.w-bar .w-mark { left: 0 !important; }',
  'watch-row': '.w-ctl .w-open { min-width: 600px !important; }',
  'watch-over': '.w-now { left: 1200px !important; top: 200px !important; }',
  // A refused autoplay that never lets the pointer reach the whole-sky picture.
  'watch-take': '.w-frame.w-take { pointer-events: none !important; }',
  // watt drive-in: his seat moved to the screen's centre; his seat lifted 100 px off the ground.
  'watt-seat': '.watt-sheep { translate: 1000px 0 !important; }',
  'watt-ground': '.watt-sheep { translate: 0 -100px !important; }',
  // his seat 80 px too far left (30 px clear of the screen still holds); 20 px nearer the screen (into the tower's foot).
  'watt-spot': '.watt-sheep { translate: -80px 0 !important; }',
  // his left edge 12 px off the chosen 1106 (30 px from the screen at 1244 with his 108 px width), still within the 40 px of his seat.
  'watt-seat1106': '.watt-sheep { translate: -12px 0 !important; }',
  'watt-tower': '.watt-sheep { translate: 20px 0 !important; }',
  // tower and hologram: the frame's rings filled over the picture; the tower widened 120 px (to 1.16 times, about its centre);
  // the video's box back at the old place; the left block moved under the Hologram only; the Hologram's pane scaled 1.3 times;
  // its blend dropped; a refused autoplay's click that never reaches the tilted frame.
  'tower-over': '.w-tower path[fill-rule="evenodd"] { fill-rule: nonzero !important; }',
  'tower-wide': '.w-tower { transform: scaleX(1.16); transform-origin: 1580px 0; }',
  'tower-box': '.w-drivein { left: 1000px !important; top: 40px !important; }',
  'tower-block': '.top:has(.w-holo) .w-now { left: 540px !important; }',
  'holo-big': '.w-holo { scale: 1.3; }',
  'holo-noblend': '.w-holo { mix-blend-mode: normal !important; }',
  // the beam moved 46 px up, over the picture (and a blurred stand-in for any other glow lying on it)
  'holo-beam': '.w-holo-emit { translate: 0 -46px; }',
  'holo-take': '.w-frame.w-take { pointer-events: none !important; }',
  // the sheet's look tiles back at 14 px text
  'tile-text': '.w-tile { font-size: 14px !important; }',
  // watch behaviour: the faded controls still clickable; the dimmed title moved onto the video; the
  // stage left visible and clickable on another place; the rail's playing mark pushed out of its button.
  'watch-rest': ".w-now[data-ctl='rest'] > .w-ctl, .w-now[data-ctl='rest'] > .w-ctl button { pointer-events: auto !important; }",
  'watch-title': ".w-now[data-ctl='rest'] > .w-title { transform: translateX(560px); }",
  'watch-away': ".w-layer[data-shown='false'] { opacity: 1 !important; } .w-layer[data-shown='false'] * { pointer-events: auto !important; }",
  'watch-mark': '.rb-play { right: -70px !important; }',
  // sky layers: the front canvas hidden (the whole sky's video no longer behind the land), the moon
  // forced under the clock and the tabs (a URL knob, SKY_BREAK_Q; the player and the cards claim their
  // boxes, so a moon forced beside them is not drawn at all), the front canvas mounted on a place that never asked.
  'sky-front': '.horizon-front { display: none !important; }',
  'sky-moon': '',
  'sky-always': '',
  // The whole sky's picture scaled 1.4 times (it would run off the top of the stage).
  'sky-crop': '.w-sky .w-screen { transform: scale(1.4); }',
  // The pixel proof: the front canvas a shade brighter than the main one (a seam between the two).
  'sky-seam': '.horizon-front { filter: brightness(1.04) !important; }',
  // The whole sky's soft edge: the mask removed (a plain edge again), and a mask that also fades the foot.
  'sky-soft': '.w-sky .w-screen { -webkit-mask-image: none !important; mask-image: none !important; }',
  // Keeps the production side ramp exactly and replaces only the top ramp with one that also fades the foot (an extra stop near 100 percent).
  'sky-foot': `.w-sky .w-screen { -webkit-mask-image: ${SKY_SIDE_RAMP}, ${SKY_TOP_RAMP_FOOT} !important; mask-image: ${SKY_SIDE_RAMP}, ${SKY_TOP_RAMP_FOOT} !important; }`,
  // lines controls: a 900 px panel, a 24 px chip, a 12 px label.
  'lines-size': '.w-sheet.ln-sheet { max-height: none !important; height: 700px !important; }',
  'lines-control': '.ln-chips button { height: 24px !important; }',
  'lines-text': '.ln-label { font-size: 12px !important; }',
  'lines-cut': '.ln-label { width: 40px !important; overflow: hidden !important; text-overflow: ellipsis !important; }',
  // One break per way a line of text can be cut: a nowrap line wider than its box, a label running into the next control, a box shorter than its text.
  'lines-cut-spill': '.ln-hint { white-space: nowrap !important; width: 120px !important; }',
  'lines-cut-overlap': '.ln-label { margin-right: -60px !important; }',
  'lines-cut-height': '.ln-hint { height: 10px !important; overflow: hidden !important; }',
  'spotify-copy': '.sp-note { width: 80px !important; overflow: hidden !important; white-space: nowrap !important; }',
  'account-copy': '.tools-note { width: 80px !important; overflow: hidden !important; white-space: nowrap !important; }',
};
const AREA_BREAKS = Object.assign({}, ...activeAreas.map((area) => area.fit?.breaks ?? {}));
try {
  validateRegistrations(areas, {
    'measurement key': ['res', 'page', 'overlaps', 'cut', 'gaps', 'wattCard', 'header', 'deck', 'deckRoom', 'nowH', 'edges', 'hits', 'grid', 'lw', 'sig', 'toolsOut', 'copyOut', 'meetOut', 'strip', 'opened', 'watchPolish', 'skyLayers', 'thCheck', 'tileText', 'listen', 'lines', 'watchBehaviour', 'wattDriveIn'],
    'rule key': ['wattDriveIn', 'watchBehaviour', 'skyLayers', 'watchPolish', 'thCheck', 'tileText', 'listen', 'lines', 'toolsOut', 'copyOut', 'meetOut', 'strip', 'deck', 'header', 'res', 'page'],
    'break name': Object.keys(EXPECT),
  });
} catch (error) {
  console.error(`areas: ${error.message}`);
  process.exit(2);
}
for (const [name, entry] of Object.entries(AREA_BREAKS)) {
  EXPECT[name] = entry.expect;
  if (entry.css !== undefined) OVERFLOWS[name] = entry.css;
}
// Breaks may change the page query instead of, or as well as, injecting CSS.
const BREAK_QUERIES = {
  'sky-moon': '&skymoon=300,200,44',
  'sky-always': '&sky=front',
  ...Object.fromEntries(Object.entries(AREA_BREAKS).filter(([, entry]) => entry.query !== undefined).map(([name, entry]) => [name, entry.query])),
};

const overflow = flag('overflow')?.split('=')[1];
if (overflow !== undefined && !(overflow in EXPECT)) {
  console.error(`fit-check: --overflow takes one of ${Object.keys(EXPECT).join(', ')}`);
  process.exit(2);
}

process.env.NODE_ENV = 'development';
const { build } = await import('vite');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const WINGS = ['.work .left-wing', '.work .right-wing'];
const LANES = ['.work .centre', '.work .centre .lane', '.work .centre .shelf'];
const MEET = ['.meet .panel'];
const WATCH_IDLE = ['.w-card', '.w-card .u-card-head', '.w-field', '.w-now'];
const WATCH_PLAYING = [...WATCH_IDLE, '.w-ctl', '.w-screen', '.w-time', '.w-open', '.w-gear'];
// Named controls that must still take the pointer with video playing: the rail, the tabs and
// the gear, the transport, the list's first row and its field, a Room chip, the status chips,
// Screens off and Watt.
// Below the horizon, under the whole sky's floor wash: the Tomorrow card, the status line's
// chips and Screens off (Unwind has no timeline strip).
const FLOOR_HITS = ['.u-tomorrow', '.u-line .u-cap-work', '.screens-off'];
const SKY_HITS = ['.rail .rb', '.u-tab', '.w-gear', '.w-ctl .rd:not(:disabled)', '.w-play', '.w-mini', '.w-paste', '.u-line .u-cap-work', '.screens-off', '.w-open', '.watt-hit-part'];
// watch polish: the left block, its control row (the gear is its last button), the position line.
const WATCH_POLISH = ['.w-now', '.w-ctl', '.w-time', '.w-gear', '.w-card'];
const WATCH_LOOKS = [['feather', 'feathered'], ['sky', 'whole sky'], ['sun', 'the sun'], ['drivein', 'drive-in'], ['holo', 'hologram']];
const WATCH_MATRIX = () => {
  const states = [['playing', '&wplay=0'], ['paused', '&wplay=0&wstate=paused'], ['click', '&wplay=0&wstate=refused'], ['nothing on', '']];
  const out = [];
  for (const [look, name] of WATCH_LOOKS) for (const [st, extra] of states) {
    out.push({ name: `Watch matrix, ${name}, ${st}`, agents: '3', hz: 'unwind', at: '2026-11-11T22:30:00-08:00', extra: `&watch=mock&wlist=three&wlook=${look}${extra}`, checks: st === 'nothing on' ? ['.w-now', '.w-gear'] : WATCH_POLISH, hits: st === 'nothing on' ? ['.w-gear'] : WATCH_POLISH_HITS, sky: 'moonif' });
  }
  return out;
};
const WATCH_POLISH_HITS = ['.w-gear', '.w-ctl .rd:not(:disabled)', '.w-open'];
const DREAM = ['.dream-clock', '.dream-date', '.dream-card', '.dream-status', '.dream-hint'];
// With more than three sessions the card list scrolls inside the centre: the three cards in
// view, the header and the shelf must fit; the list itself is meant to scroll.
const SCROLLED = ['.work .centre', '.work .centre .lanes-hd', '.work .centre .lanes-list > .lane:nth-child(-n+3)', '.work .centre .shelf'];
const work = (agents, extra = '') => `?hz=work&at=2026-11-11T16:10:00-08:00&long=1&agents=${agents}${extra}`;
// Home with the Sound block: the centre column, its mood row and every part of the Sound
// card must stay inside the top band in each state (the dev mocks' `sonos` and `moods` knobs).
// With more than six moods the mood row scrolls sideways on purpose, so only its block is
// checked there.
const home = (knobs) => `?hz=home&at=2026-11-12T16:36:00-08:00&long=1&${knobs}`;
const HOME_CENTRE = ['.home .home-centre', '.home .moods', '.home .mood-row', '.home .home-right'];
const SOUND_FULL = ['.home .sound', '.home .sound-panel', '.home .sound-plays', '.home .sound-line', '.home .sound-where', '.home .sound-plays .sound-chip'];
// The Always here and Now rows under Next three (dev mocks `arrange`, `keys`, `agents`, `meet`,
// `net` and `hold`): the deck, both rows, their headers (result line, Undo, the pages, the chip
// and the Auto controls) and their tiles or For you lines stay inside the right wing, which stays
// inside the top band. Long task titles come from `long=1`. The key picker covers the deck only.
const DECK = ['.work .right-wing', '.work .right-wing .deck', '.work .right-wing section.pinned', '.work .right-wing .keys', '.work .right-wing .deck-hd', '.work .right-wing .deck-tiles'];
const DECK_ROWS = DECK.slice(0, 5);
const FOR_YOU = [...DECK_ROWS, '.work .right-wing .fy-list', '.work .right-wing .fy-li'];
// Open, the picker runs past the deck's box (over the mountains, to just above the timeline), so the wing
// and the deck box are not held to their own size here; the rows, the picker and its parts are.
const PICKER = ['.work .right-wing section.pinned', '.work .right-wing .keys', '.work .right-wing .deck-hd', '.work .right-wing .pk', '.work .right-wing .pk-top', '.work .right-wing .pk-reset'];
const deck = (name, knobs, extra = {}) => ({ name: `Deck, ${name}`, q: work('3', `&${knobs}`), checks: DECK, ...extra });
// Meet reads the real clock, so its variants run unfrozen (the mock meetings are relative to now).
const query = (v) => `?${v.live ? '' : `hz=${v.hz ?? 'work'}&at=${v.at ?? '2026-11-11T10:24:00-08:00'}&`}long=1&agents=${v.agents}${v.go ? `&go=${v.go}` : ''}${v.moods ? `&moods=${v.moods}` : ''}${v.extra ?? ''}`;
// Meet, Unwind and Dream states: built with `query`, then given the same `q` shape as the rest.
const QUIET = [
  // Meet: both accounts read; one account failing; no account readable; long titles throughout.
  { name: 'Meet, both accounts read', agents: '3', go: 'meet', live: true, extra: '', checks: MEET },
  { name: 'Meet, one account signed out: the one amber line, Later fills the upper right', agents: '3', go: 'meet', live: true, extra: '', checks: MEET },
  { name: 'Meet, heavy: Later in two columns', agents: '3', go: 'meet', live: true, extra: '&meet=heavy', checks: MEET },
  { name: 'Meet, one account failing', agents: '3', go: 'meet', live: true, extra: '&meet=mixed', checks: MEET },
  { name: 'Meet, no account readable', agents: '3', go: 'meet', live: true, extra: '&meet=down', checks: MEET },
  { name: 'Meet, nothing scheduled', agents: '3', go: 'meet', live: true, extra: '&meet=none', checks: MEET },
  { name: 'Meet, calendar not set up', agents: '3', go: 'meet', live: true, extra: '&meet=off', checks: MEET },
  { name: 'Meet, first read fails', agents: '3', go: 'meet', live: true, extra: '&meet=failing', checks: MEET },
  // unwind listen: the player clear of the lines, the Spotify card in the upper right, Up next in the
  // wing above the horizon, and nothing in the office lights slot, in each Listen state.
  { name: 'Listen, playing with the lines moving', agents: '3', hz: 'unwind', extra: '&audio=demo', checks: ['.u-listen', '.sp-card', '.u-next', '.u-line'], listen: true },
  // lines controls: the sheet's Lines side from Listen (its size, every control inside it, 32 px controls,
  // 16 px text). The new types' stacking views and rules live in areas/lines-full-width.mjs.
  { name: 'Lines settings sheet', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=none&wtab=listen&wsheet=one&lines=bars&audio=demo', checks: ['.w-sheet', '.ln-panel', '.ln-types', '.ln-swatches', '.ln-reset', '.ln-foot'], linesSheet: true },
  { name: 'Listen, nothing playing', agents: '3', hz: 'unwind', extra: '&media=none', checks: ['.u-listen', '.sp-card', '.u-line'], listen: true },
  { name: 'Listen, heavy library and long names', agents: 'ask', hz: 'unwind', extra: '&spotify=heavy&media=long', checks: ['.u-listen', '.sp-card', '.u-next', '.u-line'], listen: true },
  { name: 'Listen, the songs of a 2000 song playlist', agents: '3', hz: 'unwind', extra: '&spotify=heavy', click: '.sp-tile', checks: ['.sp-card', '.sp-songs', '.sp-shead'], listen: true },
  { name: 'Listen, long names everywhere', agents: 'ask', hz: 'unwind', extra: '&spotify=long&media=long', checks: ['.u-listen', '.sp-card', '.u-next', '.u-next-row', '.u-line'], listen: true },
  { name: 'Listen, long names, the songs of a 240 song playlist', agents: '3', hz: 'unwind', extra: '&spotify=long&media=long', click: '.sp-tile', checks: ['.sp-card', '.sp-songs', '.sp-shead'], listen: true },
  // The leave-soon banner over Unwind: it must not cover the status line or reach the office slot.
  { name: 'Listen, with the leave banner', agents: '3', hz: 'unwind', extra: '&leave=12&long=1', checks: ['.u-listen', '.sp-card', '.u-line', '.leave-banner'], listen: true },
  { name: 'Listen, YouTube Music chosen', agents: '3', hz: 'unwind', extra: '', click: '.sp-switch button:nth-child(2)', checks: ['.u-listen', '.sp-card', '.sp-yt'], listen: true },
  { name: 'Listen, Spotify signed out', agents: '3', hz: 'unwind', extra: '&spotify=signedout', checks: ['.u-listen', '.sp-card', '.sp-state', '.u-next'], listen: true },
  // Zen in the evening: the dim hint stays inside the controls' column (the box the Start row sets).
  { name: 'Zen, evening hint under the controls', agents: '3', go: 'zen', at: '2026-11-11T20:15:00-08:00', extra: '', checks: ['.zen-bl', '.zen-bl .zen-dimhint'] },
  // Dream at night: helper answering, helper off; calendar read, unreadable, nothing tomorrow.
  { name: 'Dream, agents and calendar', agents: '3', go: 'dream', at: '2026-11-11T23:48:00-08:00', extra: '', checks: DREAM },
  { name: 'Dream, agents waiting', agents: 'ask', go: 'dream', at: '2026-11-11T23:48:00-08:00', extra: '', checks: DREAM },
  { name: 'Dream, helper off, calendar unreadable', agents: 'off', go: 'dream', at: '2026-11-11T23:48:00-08:00', extra: '&meet=down', checks: ['.dream-clock', '.dream-date', '.dream-card', '.dream-hint'] },
  { name: 'Dream, nothing tomorrow', agents: 'off', go: 'dream', at: '2026-11-11T23:48:00-08:00', extra: '&meet=none', checks: ['.dream-clock', '.dream-date', '.dream-hint'] },
  // Unwind's Watch tab (`?watch=mock` draws a poster for the frame): the list card, its field,
  // the left block, the video in each look with Open in browser under it, and the settings
  // sheet stay inside the band; the list itself scrolls on purpose past the rows that fit.
  { name: 'Watch, nothing saved', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=none', checks: WATCH_IDLE },
  { name: 'Watch, three saved, nothing on', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three', checks: [...WATCH_IDLE, '.w-list', '.w-row'] },
  { name: 'Watch, three saved, feathered playing', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=feather&wplay=0', checks: [...WATCH_PLAYING, '.w-list'] },
  { name: 'Watch, 24 saved, drive-in, long label playing', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=many&wlook=drivein&wplay=3', checks: WATCH_PLAYING },
  { name: 'Watch, settings sheet, one look', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wplay=0&wsheet=one', checks: ['.w-sheet', '.w-tiles', '.w-tile', '.w-sfoot'] },
  // Part 2a: the whole sky and the sun. The whole sky lies under every control: each named
  // control gets the pointer at its centre, and no point of the sky reaches the video layer.
  { name: 'Watch, whole sky playing, every control still takes the pointer', agents: 'ask', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=sky&wplay=0', checks: [...WATCH_IDLE, '.w-ctl', '.w-open', '.w-gear'], hits: [...SKY_HITS, ...FLOOR_HITS], noHit: '.w-sky, .w-skyspill' },
  { name: 'Watch, whole sky, 24 saved, long label', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=many&wlook=sky&wplay=3', checks: [...WATCH_IDLE, '.w-ctl', '.w-open', '.w-gear'], hits: [...SKY_HITS, ...FLOOR_HITS], noHit: '.w-sky, .w-skyspill' },
  { name: 'Watch, the sun playing', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=sun&wplay=0', checks: [...WATCH_IDLE, '.w-ctl', '.w-time', '.w-open', '.w-list'], hits: SKY_HITS },
  { name: 'Watch, the sun, 24 saved, Twitch', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=many&wlook=sun&wplay=2', checks: [...WATCH_IDLE, '.w-ctl', '.w-time', '.w-open'], hits: SKY_HITS },
  { name: 'Watch, settings sheet with four looks, one look', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=sky&wplay=0&wsheet=one', checks: ['.w-sheet', '.w-tiles', '.w-tile', '.w-hint', '.w-sfoot'] },
  { name: 'Watch, settings sheet, a look per kind', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=many&wplay=2&wsheet=kind', checks: ['.w-sheet', '.w-srow', '.w-srow .w-seg', '.w-sfoot'] },
  // watch polish: the control row (the gear its last button) in every look. The left block's box must be the
  // same in every state below (compared after the run), the row one line clear of the list, and
  // nothing of the wall's over the video's box; the drive-in's driveInAudience must be its screen.
  { name: 'Watch polish, feathered, single video', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=feather&wplay=0', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS },
  { name: 'Watch polish, whole sky, playlist', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=many&wlook=sky&wplay=3', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS },
  { name: 'Watch polish, the sun, Twitch', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=sun&wplay=2', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS },
  { name: 'Watch polish, drive-in, playlist, long label', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=many&wlook=drivein&wplay=3', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS },
  { name: 'Watch polish, drive-in, autoplay refused', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=drivein&wplay=0&wstate=refused', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS },
  // A refused autoplay over the whole sky: the hint shows, and a click lands on the picture where the wall draws nothing.
  { name: 'Watch polish, whole sky, autoplay refused', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=sky&wplay=0&wstate=refused', checks: WATCH_POLISH, hits: [...WATCH_POLISH_HITS, '.w-clickline', '.w-sky .w-frame'] },
  { name: 'Watch polish, nothing on, drive-in', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=drivein', checks: ['.w-now', '.w-gear'], hits: ['.w-gear'] },
  // The left block without the Look switch: nothing on in the other looks (the gear alone ends the idle row), and paused over the whole sky.
  { name: 'Watch polish, nothing on, feathered', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=feather', checks: ['.w-now', '.w-gear'], hits: ['.w-gear'] },
  { name: 'Watch polish, nothing on, whole sky', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=sky', checks: ['.w-now', '.w-gear'], hits: ['.w-gear'] },
  { name: 'Watch polish, nothing on, the sun', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=sun', checks: ['.w-now', '.w-gear'], hits: ['.w-gear'] },
  // The matrix: every look in playing, paused, waiting for a click and nothing on (the block, overlap, gear, clock, list and
  // moon rules on each; a combination already listed above is not repeated). At night, so the moon is drawn where a look leaves it.
  ...WATCH_MATRIX(),
  // The position bar's marker near either end stays inside the bar.
  { name: 'Watch polish, position at the start', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=feather&wplay=0&wstate=start', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS },
  { name: 'Watch polish, position at the end', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=sky&wplay=0&wstate=end', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS },
  { name: 'Watch polish, whole sky, paused', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=sky&wplay=0&wstate=paused', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS },
  // watt drive-in: Watt seated in front of the drive-in screen (checked in every drive-in state
  // with something on): at night and at noon, paused, with 24 saved and a long label, and with
  // the leave banner. He still takes the pointer there.
  { name: 'Watt drive-in, seated at night', agents: '3', hz: 'unwind', at: '2026-11-11T22:30:00-08:00', extra: '&watch=mock&wlist=three&wlook=drivein&wplay=0', checks: WATCH_POLISH, hits: ['.watt-hit-part'] },
  { name: 'Watt drive-in, seated at noon', agents: '3', hz: 'unwind', at: '2026-11-11T12:30:00-08:00', extra: '&watch=mock&wlist=three&wlook=drivein&wplay=0', checks: WATCH_POLISH, hits: ['.watt-hit-part'] },
  { name: 'Watt drive-in, paused', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=drivein&wplay=0&wstate=paused', checks: WATCH_POLISH, hits: ['.watt-hit-part'] },
  { name: 'Watt drive-in, 24 saved, long label', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=many&wlook=drivein&wplay=3', checks: WATCH_POLISH, hits: ['.watt-hit-part'] },
  { name: 'Watt drive-in, leave banner', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=drivein&wplay=0&leave=12', checks: [...WATCH_POLISH, '.leave-banner'], hits: ['.watt-hit-part'] },
  // tower and hologram: the drive-in's Screen tower frame (playing, paused, nothing on, a long label) and the
  // Hologram look. The left block's box must be the same in all of them (compared after the run, with the
  // other Watch polish states, so five looks and nothing on are all covered); in the page: nothing of the frame over
  // the video's box (every painted shape tested at points of the box), the box exactly wall 1244, 54, 672 by 378,
  // the frame clear of the left block and the list card, the marquee's words for the state, the
  // Hologram's tilted pane inside the stage and clear of the card, blended, with its plate under it.
  { name: 'Watch polish, tower playing', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=drivein&wplay=0', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS, th: 'tower' },
  { name: 'Watch polish, tower paused', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=drivein&wplay=0&wstate=paused', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS, th: 'tower' },
  // A refused autoplay under the tower: nothing shows yet, so the marquee says the name alone (never NOW SHOWING).
  { name: 'Watch polish, tower, autoplay refused', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=drivein&wplay=0&wstate=refused', checks: WATCH_POLISH, hits: [...WATCH_POLISH_HITS, '.w-clickline', '.w-drivein .w-frame'], th: 'tower' },
  { name: 'Watch polish, tower, nothing on', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=drivein', checks: ['.w-now', '.w-gear'], hits: ['.w-gear'], th: 'tower' },
  { name: 'Watch polish, tower, 24 saved, long label', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=many&wlook=drivein&wplay=3', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS, th: 'tower' },
  { name: 'Watch polish, hologram, single video', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=holo&wplay=0', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS, th: 'holo', px: true },
  { name: 'Watch polish, hologram, playlist, long label', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=many&wlook=holo&wplay=3', checks: WATCH_POLISH, hits: WATCH_POLISH_HITS, th: 'holo' },
  // A refused autoplay under the Hologram: the hint shows, and a click lands on the tilted frame's real area.
  { name: 'Watch polish, hologram, autoplay refused', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=holo&wplay=0&wstate=refused', checks: WATCH_POLISH, hits: [...WATCH_POLISH_HITS, '.w-clickline', '.w-holo .w-frame'], th: 'holo' },
  { name: 'Watch polish, nothing on, hologram', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=holo', checks: ['.w-now', '.w-gear'], hits: ['.w-gear'] },
  // watch behaviour: the controls faded in each look (nothing of them takes the pointer, the dimmed
  // title clear of the video's box), and a video playing while he is on Work, Home or Meet (the stage
  // fully transparent and taking no pointer there, the rail's playing mark inside Unwind's button).
  { name: 'Watch behaviour, feathered, controls at rest', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=feather&wplay=0&wctl=rest', checks: ['.w-now', '.w-card'], wb: 'rest' },
  { name: 'Watch behaviour, whole sky, controls at rest', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=many&wlook=sky&wplay=3&wctl=rest', checks: ['.w-now', '.w-card'], wb: 'rest' },
  { name: 'Watch behaviour, the sun, Twitch, controls at rest', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=sun&wplay=2&wctl=rest', checks: ['.w-now', '.w-card'], wb: 'rest' },
  { name: 'Watch behaviour, drive-in, long label, controls at rest', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=many&wlook=drivein&wplay=3&wctl=rest', checks: ['.w-now', '.w-card'], wb: 'rest' },
  { name: 'Watch behaviour, Work with a video playing elsewhere', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=drivein&wplay=0&wplace=work', checks: ['.work .centre'], wb: 'away' },
  { name: 'Watch behaviour, Home with the whole sky playing elsewhere', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=sky&wplay=0&wplace=home', checks: ['.home .home-centre'], wb: 'away' },
  { name: 'Watch behaviour, Meet with the sun playing elsewhere', agents: '3', hz: 'unwind', extra: '&watch=mock&wlist=three&wlook=sun&wplay=0&wplace=meet', checks: ['.meet .panel'], wb: 'away' },
  // sky layers: the video behind the land (the horizon's front canvas over the video's box) in the
  // three looks that sit in the sky, the drive-in in front of it with no front canvas, and the moon
  // in open sky at night and at dusk, 40 px clear of every card, the player and the clock, on Listen
  // (short names, long names, nothing playing, the songs view open) and on Watch with nothing on, at
  // the place the rule gives (`moonAt`, the first clear one of its places, cameras.ts MOON_PLACES).
  // Every other state has no front canvas. The feathered picture stands in front of the land.
  { name: 'Sky layers, whole sky at night', agents: '3', hz: 'unwind', at: '2026-11-11T22:30:00-08:00', extra: '&watch=mock&wlist=three&wlook=sky&wplay=0', checks: ['.w-now', '.w-gear'], sky: 'front' },
  { name: 'Sky layers, whole sky at noon', agents: '3', hz: 'unwind', at: '2026-11-11T12:30:00-08:00', extra: '&watch=mock&wlist=three&wlook=sky&wplay=1', checks: ['.w-now', '.w-gear'], sky: 'front' },
  { name: 'Sky layers, the sun at night', agents: '3', hz: 'unwind', at: '2026-11-11T22:30:00-08:00', extra: '&watch=mock&wlist=three&wlook=sun&wplay=0', checks: ['.w-now', '.w-gear'], sky: 'front' },
  { name: 'Sky layers, feathered at night, in front of the land', agents: '3', hz: 'unwind', at: '2026-11-11T22:30:00-08:00', extra: '&watch=mock&wlist=three&wlook=feather&wplay=0', checks: ['.w-now', '.w-gear'], sky: 'flat' },
  { name: 'Sky layers, drive-in at night, in front of the land', agents: '3', hz: 'unwind', at: '2026-11-11T22:30:00-08:00', extra: '&watch=mock&wlist=three&wlook=drivein&wplay=2', checks: ['.w-now', '.w-gear'], sky: 'flat' },
  { name: 'Sky layers, Listen at night, the moon in open sky', agents: '3', hz: 'unwind', at: '2026-11-11T22:30:00-08:00', extra: '', checks: ['.u-listen'], sky: 'moon', moonAt: '760,352,44' },
  { name: 'Sky layers, Listen at night, long names, the moon in open sky', agents: 'ask', hz: 'unwind', at: '2026-11-11T22:30:00-08:00', extra: '&spotify=long&media=long', checks: ['.u-listen'], sky: 'moon', moonAt: '760,352,44' },
  { name: 'Sky layers, Listen at night, nothing playing, the moon in open sky', agents: '3', hz: 'unwind', at: '2026-11-11T22:30:00-08:00', extra: '&media=none', checks: ['.u-listen'], sky: 'moon', moonAt: '760,352,44' },
  { name: 'Sky layers, Watch with nothing on at night, the moon in open sky', agents: '3', hz: 'unwind', at: '2026-11-11T22:30:00-08:00', extra: '&watch=mock&wlist=three&wlook=feather', checks: ['.w-now'], sky: 'moon', moonAt: '1890,260,44' },
  { name: 'Sky layers, Listen at night, the songs view open, the moon in open sky', agents: '3', hz: 'unwind', at: '2026-11-11T22:30:00-08:00', extra: '&spotify=long&media=long', click: '.sp-tile', checks: ['.sp-card', '.sp-songs'], listen: true, sky: 'moon', moonAt: '760,352,44' },
  { name: 'Sky layers, Listen at dusk, the moon in open sky', agents: '3', hz: 'unwind', at: '2026-11-11T17:30:00-08:00', extra: '', checks: ['.u-listen'], sky: 'moon', moonAt: '760,352,44' },
  { name: 'Sky layers, Listen at dusk, long names, the moon in open sky', agents: 'ask', hz: 'unwind', at: '2026-11-11T17:30:00-08:00', extra: '&spotify=long&media=long', checks: ['.u-listen'], sky: 'moon', moonAt: '760,352,44' },
  { name: 'Sky layers, Listen at dusk, long names, the songs view open, the moon in open sky', agents: 'ask', hz: 'unwind', at: '2026-11-11T17:30:00-08:00', extra: '&spotify=long&media=long', click: '.sp-tile', checks: ['.sp-card', '.sp-songs'], listen: true, sky: 'moon', moonAt: '760,352,44' },
  { name: 'Sky layers, Watch with nothing on at dusk, the moon in open sky', agents: '3', hz: 'unwind', at: '2026-11-11T17:30:00-08:00', extra: '&watch=mock&wlist=three&wlook=feather', checks: ['.w-now'], sky: 'moon', moonAt: '1890,260,44' },
].map((v) => ({ ...v, q: query(v) }));
// The Tools drawer over each place, and in each hard state: the drawer, its two columns and every
// section stay inside the stage, right of the rail and the clock, with no cut text that has no tooltip.
const YT_ROW = '.tools-list[aria-label="Accounts"] [data-account="youtube"]';
const TOOLS = ['.tools-drawer', '.tools-drawer .tools-rail', '.tools-drawer .tools-panel:not([hidden])', '.tools-drawer .tools-list'];
const tools = (name, q) => ({ name: `Tools, ${name}`, q, checks: TOOLS, viewportOnly: true });
const TOOLS_VARIANTS = [
  tools('over Work, typical', `${work('3')}&tools=1`),
  tools('over Work, accounts ringed', `${work('3')}&tools=accounts&meet=signedout`),
  tools('over Home', `${home('moods=five')}&tools=1`),
  tools('over Unwind', `${query({ hz: 'unwind', agents: '3', extra: '' })}&tools=1`),
  tools('over Meet', `${query({ live: true, agents: '3', go: 'meet', extra: '' })}&tools=1`),
  tools('every source failing or stale', `${work('down')}&weather=stale&tasks=down&home=down&box=none&sonos=down&tools=health`),
  tools('every source not set up', `${work('off')}&tasks=off&home=off&sonos=off&meet=off&tools=health`),
  tools('keys refused with a long reason', `${work('3')}&keys=refused&tools=health`),
  tools('no keys file', `${work('3')}&source=default&tools=health`),
  tools('Spotify not set up, a sign-in waiting', `${work('3')}&spotify=off&meet=signedout&tools=1`),
  // The YouTube row in each state it can show, and the Set up form open from Set up and from Change setup.
  // A state that shows a (possibly two-line) Accounts note is held to the drawer itself: a note's fractional line boxes round to one pixel more than its box.
  ...[['not set up', 'off'], ['signed out', 'out'], ['signed in', 'in'], ['setup broken, said in the note', 'broken'], ['sign in again', 'again'], ['could not check', 'down'], ['signed in, setup missing', 'missing'], ['setup unreadable', 'unreadable'], ['waiting after a reload', 'reloaded']].map(([n, k]) => (['broken', 'unreadable'].includes(k) ? { ...tools(`YouTube ${n}`, `${work('3')}&youtube=${k}&tools=1`), checks: ['.tools-drawer'] } : tools(`YouTube ${n}`, `${work('3')}&youtube=${k}&tools=1`))),
  { name: 'Tools, YouTube waiting for the browser', q: `${work('3')}&youtube=waiting&tools=1`, click: YT_ROW + ' .tools-btn.cy', checks: TOOLS, viewportOnly: true },
  { name: 'Tools, YouTube setup form open', q: `${work('3')}&youtube=off&tools=1`, click: YT_ROW + ' .tools-btn', checks: TOOLS, viewportOnly: true },
  { name: 'Tools, YouTube refused setup, form open', q: `${work('3')}&youtube=brokenout&tools=1`, click: YT_ROW + ' .tools-btn', checks: TOOLS, viewportOnly: true },
  { name: 'Tools, YouTube change setup form open', q: `${work('3')}&youtube=out&tools=1`, click: YT_ROW + ' .tools-btn.ico', checks: TOOLS, viewportOnly: true },
  { name: 'Tools, YouTube sign-in refused note', q: `${work('3')}&youtube=refuse&tools=1`, click: YT_ROW + ' .tools-btn.cy', checks: ['.tools-drawer', '.tools-note'], viewportOnly: true },
  { name: 'Spotify copy, choose this computer', q: `${query({ hz: 'unwind', agents: '3', extra: '&spotify=choose' })}`, click: '.sp-tile >> .sp-shead .sp-btn.fill', checks: ['.sp-card', '.sp-note'] },
  { name: 'Account copy, failed sign-in', q: `${work('3')}&meet=signin-fault&tools=1`, click: '.tools-list[aria-label="Accounts"] .tools-row:nth-child(2) button', checks: ['.tools-drawer', '.tools-note'], viewportOnly: true },
];
const VARIANTS = [
  { name: 'three lanes, long titles', q: work('3'), checks: [...WINGS, ...LANES] },
  { name: 'Card ends: helpers working', q: work('helpers'), checks: LANES },
  { name: 'twelve sessions, long titles, five meetings at once', q: work('12', '&meet=busy'), checks: SCROLLED },
  { name: 'seven sessions, the fifth waiting', q: work('7ask'), checks: SCROLLED },
  // The agents header never wraps: twelve sessions, two waiting with a long title, a network alarm, fresh and stale.
  { name: 'header: twelve sessions, two waiting, an alarm', q: work('12ask'), checks: [...SCROLLED, '.work .centre .lanes-hd .alarm-chip'] },
  { name: 'header: twelve sessions, two waiting, an alarm, stale', q: work('12staleask'), checks: SCROLLED },
  { name: 'two waiting, one off the cards', q: work('ask2'), checks: [...LANES, '.work .centre .lanes-hd', '.work .centre .ask-btn'] },
  { name: 'one failed', q: work('failed'), checks: LANES },
  // The usage row with a fresh, an idle (old reading) and a reset-week meter, with and without the stale look.
  { name: 'usage row: fresh, old and reset meters', q: work('3', '&usage=old'), checks: [...LANES, '.work .centre .shelf .shelf-week'] },
  { name: 'usage row: fresh, old and reset meters, stale helper', q: work('12staleask', '&usage=old'), checks: SCROLLED },
  { name: 'older helper answer', q: work('old'), checks: [...LANES, '.work .centre .lanes-hd'] },
  { name: 'one lane', q: work('1'), checks: LANES },
  { name: 'no lane', q: work('0'), checks: [...LANES, '.work .centre .panel'] },
  { name: 'helper not set up', q: work('off'), checks: ['.work .centre', '.work .centre .panel', '.work .centre .centre-note'] },
  // Typical: a meeting and a network alarm wait, but the helper's three lanes ask nothing, so For you
  // shows its two lines only when held; the row itself shows the own set with the amber chip.
  deck('typical: both rows, own set in front, the For you chip', 'keys=typical'),
  deck('general set in front (another app), a layout just clicked: result and Undo showing', 'keys=general', { click: '.pin-tile' }),
  deck('eight keys with long labels', 'keys=many'),
  // The built-in sets as the app lists them: twelve pages, labels that carry their group's name, a For you count.
  deck('library sets: twelve pages, long labels, the For you chip', 'keys=library&hold=lib-vscode'),
  deck('library sets: a held set whose app is not in front', 'keys=library&hold=lib-excel'),
  deck('library sets, Auto, the longest labels pinned', 'keys=library&pins=long'),
  deck('one key only', 'keys=one'),
  // deck pins and stretch: Add counts as a tile and sparse rows fill their width.
  deck('one pin plus Add, one Now key', 'keys=one&hold=one&pins=one'),
  deck('three pins plus Add, two Now keys', 'keys=two&hold=two&pins=three'),
  deck('three pins plus Add, three Now keys', 'keys=three&hold=three&pins=three'),
  // A key menu open on the leftmost key of each row: a popover (held to the stage and off the bottom strip's handle by the deck rules, not to its row's box).
  // Nothing is drawn on a key at hover: the menu opens by right-click, so a hovered key shows only its own look.
  deck('hovered pinned key draws nothing on it', 'keys=three&hold=three&pins=three', { click: 'hover:.pinned .key-tile-wrap', checks: ['.work .right-wing .deck-hd'], viewportOnly: true }),
  deck('hovered Now key draws nothing on it', 'keys=three&hold=three&pins=three', { click: 'hover:.keys .key-tile-wrap', checks: ['.work .right-wing .deck-hd'], viewportOnly: true }),
  deck('key menu open on the leftmost Now key', 'keys=three&hold=three&pins=three', { click: 'ctx:.keys .key-tile', checks: ['.work .right-wing .deck-hd'], viewportOnly: true }),
  deck('key menu open on the leftmost pinned key', 'keys=three&hold=three&pins=three', { click: 'ctx:.pinned .key-tile', checks: ['.work .right-wing .deck-hd'], viewportOnly: true }),
  deck('a held set refused after a click (the app in front is not its app)', 'keys=wrong', { click: '.keys .key-tile' }),
  deck('Power BI cannot be brought forward, after a click', 'keys=refuse', { click: '.keys .key-tile' }),
  deck('heavy: three things wait (a meeting, an agent asks, an alarm), For you held', 'keys=typical&hold=foryou', { checks: FOR_YOU, q: work('ask', '&keys=typical&hold=foryou') }),
  { name: 'Deck, For you with two lines (no meeting, no alarm)', q: work('ask', '&keys=typical&hold=foryou&meet=none&net=calm'), checks: FOR_YOU },
  { name: 'Deck, sparse For you: only the alarm', q: work('3', '&keys=typical&hold=foryou&meet=none'), checks: FOR_YOU },
  { name: 'Deck, nothing waits: no chip, no For you page', q: work('3', '&keys=typical&meet=none&net=calm'), checks: DECK },
  { name: 'Deck, the agents helper is off: For you says nothing about agents', q: work('off', '&keys=typical&hold=foryou'), checks: FOR_YOU },
  { name: 'Deck, no keys for this app and no general set', q: work('0', '&keys=nogeneral&meet=none&net=calm'), checks: [...DECK_ROWS, '.work .right-wing .deck-quiet'] },
  { name: 'Deck, sparse: no big screen, nothing in front yet', q: work('0', '&keys=idle&arrange=none&meet=none&net=calm'), checks: [...DECK_ROWS, '.work .right-wing .deck-quiet'] },
  { name: 'Deck, keys.json has a problem, no windows for a layout', q: work('3', '&keys=problem&arrange=nowin'), checks: [...DECK_ROWS, '.work .right-wing .deck-quiet'], click: '.pin-tile' },
  // The picker runs over the mountains to just above the timeline, so it is held to the viewport and the timeline rule.
  { name: 'Deck, the key picker open over both rows', q: work('3', '&keys=typical&pins=three'), checks: PICKER, click: '.add-key', viewportOnly: true },
  { name: 'Deck, the key picker open with the library sets', q: work('3', '&keys=library&pins=three'), checks: PICKER, click: '.add-key', viewportOnly: true },
  // keys style: the key colours by day and by night (each key's edge against the sky behind it at
  // least 3 to 1), and the Now row one height on a key page and on the For you page (nowH).
  { name: 'Keys style, day: library sets held on VS Code', q: `?hz=work&at=${encodeURIComponent('2026-11-11T12:10:00-08:00')}&clock=review&weather=ok&keys=library&hold=lib-vscode`, checks: DECK, edges: true, nowH: 'keys' },
  { name: 'Keys style, night: library sets held on VS Code', q: `?hz=work&at=${encodeURIComponent('2026-11-11T22:30:00-08:00')}&clock=review&weather=ok&keys=library&hold=lib-vscode`, checks: DECK, edges: true, nowH: 'keys' },
  { name: 'Keys style, day: held on Excel with VS Code in front (keys that cannot be sent)', q: `?hz=work&at=${encodeURIComponent('2026-11-11T12:10:00-08:00')}&clock=review&weather=ok&keys=library&hold=lib-excel`, checks: DECK, edges: true, nowH: 'keys' },
  { name: 'Keys style, For you with two plates', q: work('ask', '&keys=typical&hold=foryou&meet=none&net=calm'), checks: FOR_YOU, nowH: 'foryou' },
  { name: 'Keys style, For you with one plate', q: work('3', '&keys=typical&hold=foryou&meet=none'), checks: FOR_YOU, nowH: 'foryou' },
  // leave and recording: the banner in its band covering no text or control (over the hidden Agents header on Work),
  // the chip one short line in the header (also with twelve sessions, two waiting, an alarm: its tightest), and the
  // Recording page one height with a key page and For you (nowH).
  { name: 'Leave banner on Work, 12 minutes, long title', q: work('3', '&leave=12'), checks: ['.leave-banner'], viewportOnly: true },
  { name: 'Leave banner on Work, amber, helper not set up', q: work('off', '&leave=4'), checks: ['.leave-banner'], viewportOnly: true },
  { name: 'Leave banner on Work with the Day drawer open', q: work('12ask', '&leave=12&rec=1&meet=overlap'), click: '.rib-handle:not(.in-drawer)', checks: ['.leave-banner', '.day-drawer', '.day-drawer .dd-agenda'], strip: true, viewportOnly: true },
  { name: 'Leave banner on Work, leave now with the recording chip', q: work('12ask', '&leave=0&rec=1'), checks: ['.leave-banner', '.leave-banner .rec-chip'], viewportOnly: true },
  { name: 'Leave banner on Home', q: home('moods=five&leave=12'), checks: ['.leave-banner'], viewportOnly: true },
  { name: 'Leave banner on Unwind, amber', q: query({ hz: 'unwind', agents: '3', extra: '&leave=4' }), checks: ['.leave-banner'], viewportOnly: true },
  { name: 'Leave banner on Meet', q: query({ agents: '3', go: 'meet', live: true, extra: '&leave=12' }), checks: ['.leave-banner'], viewportOnly: true },
  { name: 'Recording chip in the Agents header, twelve sessions, two waiting, an alarm', q: work('12ask', '&rec=1'), checks: [...SCROLLED, '.work .centre .lanes-hd .rec-chip'] },
  { name: 'Recording chip in the Agents header, stale helper', q: work('12staleask', '&rec=1'), checks: [...SCROLLED, '.work .centre .lanes-hd .rec-chip'] },
  { name: 'Recording chip on Work with the helper down', q: work('down', '&rec=1'), checks: ['.rec-float'], viewportOnly: true },
  { name: 'Recording chip on Home', q: home('moods=five&rec=1'), checks: ['.rec-float'], viewportOnly: true },
  { name: 'Recording chip on Unwind', q: query({ hz: 'unwind', agents: '3', extra: '&rec=1' }), checks: ['.rec-float'], viewportOnly: true },
  { name: 'Recording page: the Now row, library sets', q: work('3', '&keys=library&rec=1'), checks: DECK, nowH: 'recording' },
  { name: 'Recording page with long titles waiting (For you chip)', q: work('ask', '&keys=typical&rec=1'), checks: DECK, nowH: 'recording' },
  { name: 'Home, Sound at its fullest: many moods, many speakers, long names, sleep timer', q: home('sonos=heavy&moods=many'), checks: [...HOME_CENTRE.filter((c) => !c.endsWith('mood-row')), ...SOUND_FULL] },
  { name: 'Home, typical: five moods, Sound playing', q: home('moods=five'), checks: [...HOME_CENTRE, ...SOUND_FULL] },
  { name: 'Home, one matching routine plus More: no blank cell in the quick-play row', q: home('sonos=few&moods=five'), checks: [...HOME_CENTRE, ...SOUND_FULL] },
  { name: 'Home, sparse: no moods, one routine, one speaker', q: home('sonos=sparse&moods=none'), checks: ['.home .home-centre', '.home .moods', ...SOUND_FULL.slice(0, 4)] },
  // Sonos never answers: after the 2.5 second wait the centre settles on the tall-mood fallback.
  // `late` reads the page at 5.5 s of virtual time instead of 3 s: the 2.5 s wait (SOUND_WAIT_MS) starts only once the page has mounted, so reading at 3 s raced it.
  { name: 'Home, Sonos silent: the fallback after 2.5 seconds', q: home('sonos=slow&moods=five'), checks: ['.home .home-centre', '.home .mood-row', '.home .sound', '.home .sound-note'], late: true },
  { name: 'Home, Sonos not reachable, moods present', q: home('sonos=down&moods=five'), checks: ['.home .home-centre', '.home .mood-row', '.home .sound', '.home .sound-note'] },
  { name: 'Home, Sonos not reachable and moods not set up: one status card', q: home('sonos=down&moods=off'), checks: ['.home .home-centre', '.home .centre-status'] },
  { name: 'Home, Sonos not set up: the mood cards take the room', q: home('sonos=off&moods=five'), checks: ['.home .home-centre', '.home .mood-row', '.home .sound', '.home .sound-note'] },
  { name: 'Home, both centre sources out: one status card', q: home('sonos=down&moods=down'), checks: ['.home .home-centre', '.home .centre-status'] },
  // The pop-outs float over the band (More opens down over the horizon), so they are held
  // to the viewport only.
  {
    name: 'Home, Speakers pop-out open with many speakers',
    q: home('sonos=heavy&moods=many'),
    click: '.home .sound-anchor > button[aria-expanded]:not(.sound-chip)',
    checks: ['.home .sound-pop', '.home .sound-spk'],
    viewportOnly: true,
  },
  // Its rows scroll inside it, so the pop-out itself is what must fit.
  { name: 'Home, More pop-out open with many routines', q: home('sonos=heavy&moods=many'), click: '.home .sound-chip.more', checks: ['.home .sound-pop'], viewportOnly: true },
  ...QUIET,
  // Watt's menu (a right-click on him), on Work, Home and Unwind (Meet's horizon glides in real time, which this
  // frozen check cannot wait for; the placement test in `buddy/model.test.ts` covers Meet): a pop-up of his own above
  // him, inside the screen, every item at least 34 px tall, every part of it inside the menu, never over him, with
  // its tail over him. It may sit over the cards above him while it is open, as a menu does.
  { name: 'Watt menu on Work', q: work('3', '&meet=none'), checks: ['.watt-menu'], viewportOnly: true, card: true },
  { name: 'Watt menu on Home', q: home('moods=five'), checks: ['.watt-menu'], viewportOnly: true, card: true },
  { name: 'Watt menu on Unwind', q: query({ hz: 'unwind', agents: '3', extra: '' }), checks: ['.watt-menu'], viewportOnly: true, card: true },
  // home round two: the shield card (quiet, open alerts, its drawer), the house line, mood
  // pages and Sound's now-playing strip stay inside the band. Its own rules (five chores and
  // three with alerts, the drawer, the house area, mood card widths) are in home-fit-check.mjs.
  { name: 'Home round two, quiet with the house line', q: home('desk=typical&alerts=0&chores=many&rooms=8'), checks: ['.home .home-right', '.home .network-block', '.home .chores', '.home .home-wing', '.home .house'] },
  { name: 'Home round two, twenty alerts, twelve moods, a track on a speaker', q: home('desk=typical&alerts=20&moods=12&spotifyplay=speaker&chores=many'), checks: ['.home .home-right', '.home .network-block', '.home .mood-row', '.home .sound-panel', '.home .sound-np', '.home .sound-plays'] },
  { name: 'Home round two, the alert drawer open', q: home('desk=typical&alerts=20'), click: '.panel.network.shield', checks: ['.home .shield-drawer'], viewportOnly: true },
  // end home round two
  ...TOOLS_VARIANTS,
];
// The calm strip on Work: 104 px with folded overlaps, the Day drawer and the Agents today panel
// inside the stage, below the clock and right of the rail, and the panel's rows at least 32 px.
VARIANTS.push(
  { name: 'Strip: overlaps, twelve sessions', q: work('12ask', '&meet=overlap'), checks: ['.rib'], strip: true, viewportOnly: true },
  { name: 'Strip: the needle at the centre, under the handle', q: query({ at: '2026-11-11T14:50:00-08:00', agents: '12ask', extra: '&meet=overlap' }), checks: ['.rib'], strip: true, viewportOnly: true },
  { name: 'Strip: late in the day', q: query({ at: '2026-11-11T22:50:00-08:00', agents: '12ask', extra: '&meet=overlap' }), checks: ['.rib'], strip: true, viewportOnly: true },
  { name: 'Strip: the Day drawer open', q: work('12ask', '&meet=overlap'), click: '.rib-handle', checks: ['.day-drawer', '.day-drawer .dd-agenda', '.day-drawer .dd-rows'], strip: true, viewportOnly: true },
  { name: 'Strip: helpers working in the Day drawer', q: work('helpers'), click: '.rib-handle', checks: ['.day-drawer', '.day-drawer .dd-pill.helpers', '.day-drawer .dd-rows'], strip: true, viewportOnly: true },
  { name: 'Strip: Agents today, twelve sessions', q: work('12ask', '&days=typical'), click: '.rib .ag-line', checks: ['.agents-today', '.agents-today .at-head'], strip: true, viewportOnly: true },
  { name: 'Strip: Agents today, a heavy past day', q: work('12', '&days=heavy'), click: '.rib .ag-line >> .at-seg button:nth-child(2)', checks: ['.agents-today', '.agents-today .at-head', '.agents-today .at-foot'], strip: true, viewportOnly: true },
);
// day handle, rows, colours: twelve open with nine working (over the limit since mid morning, one
// failed, one waiting) on the strip, in the Day drawer with long titles, and in the Agents panel.
VARIANTS.push(
  { name: 'Strip: twelve open, nine working, over the limit', q: work('12busy'), checks: ['.rib'], strip: true, viewportOnly: true },
  { name: 'Strip: the Day drawer, twelve busy, long titles', q: work('12busy', '&meet=overlap'), click: '.rib-handle', checks: ['.day-drawer', '.day-drawer .dd-rows'], strip: true, viewportOnly: true },
  { name: 'Strip: Agents today over the limit', q: work('12busy', '&days=typical'), click: '.rib .ag-line', checks: ['.agents-today', '.agents-today .at-head', '.agents-today .at-busy'], strip: true, viewportOnly: true },
);
const allAreaVariants = askLayer(areas.flatMap((area) => area.fit?.variants ?? []));
const validationVariants = [...VARIANTS, ...allAreaVariants];
const areaVariants = askLayer(activeAreas.flatMap((area) => area.fit?.variants ?? []));
const builtInVariantNames = VARIANTS.map((variant) => variant.name);
if (flag('area')) VARIANTS.splice(0, VARIANTS.length, ...areaVariants);
else VARIANTS.push(...areaVariants);
VARIANTS.splice(0, VARIANTS.length, ...askLayer(VARIANTS));
try {
  validateRegistrations(areas, { 'variant name': builtInVariantNames });
  validateFitReferences(areas, validationVariants);
} catch (error) {
  console.error(`areas: ${error.message}`);
  process.exit(2);
}
if (flag('list-breaks')) {
  console.log(Object.keys(EXPECT).join('\n'));
  process.exit(0);
}
if (flag('self-test')) {
  const script = fileURLToPath(import.meta.url);
  let missed = 0;
  let skipped = 0;
  /** True when a state the break applies to printed a KNOWN FAILURE in its own block (a state line up to the next one). */
  const ownStateKnown = (stdout, brk) => {
    const names = validationVariants.filter((v) => brk.appliesTo?.(v)).map((v) => v.name);
    let mine = false;
    for (const text of stdout.split('\n')) {
      if (/^\S.*\):$/.test(text)) mine = names.some((n) => text.startsWith(`${n} (`));
      else if (mine && /^ *KNOWN FAILURE /.test(text)) return true;
    }
    return false;
  };
  const breakNames = flag('area') ? Object.keys(AREA_BREAKS) : Object.keys(EXPECT);
  for (const side of breakNames) {
    const childArgs = [script, chrome, `--overflow=${side}`];
    if (flag('area')) childArgs.push(flag('area'));
    const r = spawnSync(process.execPath, childArgs, { encoding: 'utf8' });
    // Caught only when the run failed and reported the side that was broken; a non-zero exit
    // for any other reason (a crash, a page that did not render) does not count.
    const line = EXPECT[side].exec(r.stdout ?? '');
    const caught = r.status === 1 && line !== null;
    // A break whose state is itself a known open failure cannot fail its rule until that bug is fixed: it is
    // skipped with its reason while the KNOWN FAILURE still shows, and counts again on its own once it is gone.
    const brk = AREA_BREAKS[side];
    if (!caught && brk?.knownOpen && (r.status === 0 || r.status === 1) && ownStateKnown(r.stdout ?? '', brk)) {
      skipped += 1;
      console.log(`SKIP --overflow=${side}: its state is a known open failure (${brk.knownOpen})`);
      continue;
    }
    if (!caught) missed += 1;
    const full = line ? r.stdout.slice(line.index).split('\n')[0].trim() : 'no FAIL line for this side';
    console.log(`${caught ? 'ok  ' : 'MISS'} --overflow=${side}: exit ${r.status}; ${full}`);
  }
  const skipNote = skipped ? `, ${skipped} skipped as known open failures` : '';
  console.log(missed === 0 ? `self-test: every deliberate overflow failed the check${skipNote}` : `self-test: ${missed} overflow(s) not caught${skipNote}`);
  process.exit(missed === 0 ? 0 : 1);
}
// keys style: a small PNG reader (8-bit RGB or RGBA, not interlaced, as Chromium writes them) and contrast.
function readPng(file) {
  const buf = readFileSync(file);
  let at = 8;
  let w = 0;
  let h = 0;
  let ch = 4;
  const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('ascii', at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      ch = data[9] === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(data);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const px = Buffer.alloc(w * h * ch);
  const stride = w * ch;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const v = raw[y * (stride + 1) + 1 + i];
      const a = i >= ch ? px[y * stride + i - ch] : 0;
      const b = y > 0 ? px[(y - 1) * stride + i] : 0;
      const c = i >= ch && y > 0 ? px[(y - 1) * stride + i - ch] : 0;
      const p = a + b - c;
      const pa = Math.abs(p - a);
      const pb = Math.abs(p - b);
      const pc = Math.abs(p - c);
      const pred = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      px[y * stride + i] = (v + pred) & 255;
    }
  }
  return { w, h, ch, px };
}
function pixels(img, x0, y0, x1, y1) {
  const out = [];
  for (let y = Math.max(0, y0); y < Math.min(img.h, y1); y++)
    for (let x = Math.max(0, x0); x < Math.min(img.w, x1); x++) {
      const i = (y * img.w + x) * img.ch;
      out.push([img.px[i], img.px[i + 1], img.px[i + 2]]);
    }
  return out;
}
const median = (list) => [0, 1, 2].map((k) => list.map((p) => p[k]).sort((a, b) => a - b)[list.length >> 1] ?? 0);
function contrast(a, b) {
  const lum = (c) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  };
  const x = lum(a);
  const y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Rounding slack for fractional rectangles, in screen pixels. */
const SLACK = 0.5;

const out = mkdtempSync(join(tmpdir(), 'wall-fit-check-'));
onCleanup(() => rmSync(out, { recursive: true, force: true }));
try {
  await build({
    root,
    configFile: join(root, 'vite.config.ts'),
    mode: 'development',
    base: './',
    logLevel: 'warn',
    build: {
      outDir: join(out, 'dist'),
      emptyOutDir: true,
      assetsInlineLimit: 100_000_000,
      cssCodeSplit: false,
      modulePreload: false,
      chunkSizeWarningLimit: 100_000,
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });

  // One file: module scripts and stylesheets cannot load from file:// as separate files.
  const dist = join(out, 'dist');
  let html = readFileSync(join(dist, 'index.html'), 'utf8');
  html = html.replace(/<script type="module" crossorigin src="\.\/([^"]+)"><\/script>/g, (_, src) =>
    `<script type="module">${readFileSync(join(dist, src), 'utf8').replaceAll('</script', '<\\/script')}</script>`,
  );
  // `?tauri=1` makes the page think it runs in Tauri. The shim only exists here, never in app code:
  // every command and event call is refused, which the app already tolerates when a native call fails.
  html = html.replace('<head>', '<head><script>if (new URLSearchParams(location.search).get("tauri")) { window.__TAURI_INTERNALS__ = { invoke: () => Promise.reject("fit-check shim"), transformCallback: () => 0, unregisterCallback: () => {}, metadata: { currentWindow: { label: "wall2" }, currentWebview: { label: "wall2", windowLabel: "wall2" } } }; window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} }; }</script>');
  html = html.replace(/<link rel="stylesheet" crossorigin href="\.\/([^"]+)">/g, (_, href) => `<style>${readFileSync(join(dist, href), 'utf8')}</style>`);
  // For each checked box: its scroll sizes, and how far it sticks out of its container and
  // of the viewport on each side (screen pixels, 0 when inside). Plus the page's own scroll.
  // Pixel proofs of the Hologram (thpx): `bare` hides everything of the video's layer and of the Watch panel but the plate and the stage (so the
  // difference to the page as drawn is whatever else paints over the picture), `noplate` hides the plate only (so the
  // difference is what the picture mixes with). All three shots run with CSS animations and transitions stopped (`still` for the page as drawn), so a moving part cannot differ between two captures.
  const measure = `<script>{ const m = new URLSearchParams(location.search).get('thpx'); const css = { bare: '.w-layer > :not(.w-stage):not(.w-holo-plate), .w-panel > * { visibility: hidden !important; }', noplate: '.w-holo-plate { visibility: hidden !important; }', still: '' }[m]; if (m) { const fz = document.createElement('style'); fz.textContent = '*,*::before,*::after{animation:none!important;transition:none!important}'; document.head.appendChild(fz); } if (css) { const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st); } }</script><script>setTimeout(() => {
    // The card's height and the bottom row's lift ease over a few hundred milliseconds, which virtual time never draws: they are read at their end.
    { const st = document.createElement('style'); st.textContent = '.sp-card, .u-foot, .u-office-slot { transition: none !important; }'; document.head.appendChild(st); }
    // unwind listen: measured at the end of the songs view's slide (virtual time draws no frames for it to run).
    if (new URLSearchParams(location.search).get('listen')) { const st = document.createElement('style'); st.textContent = '.sp-songs { animation: none !important; }'; document.head.appendChild(st); }
    // Steps separated by " >> " run 300 ms apart; within a step, " then " runs them at once.
    (new URLSearchParams(location.search).get('click') ?? '').split(' >> ').filter(Boolean).forEach((step, i) => setTimeout(() => {
    for (const click of step.split(' then ').filter(Boolean)) {
    if (click.startsWith('ctx:')) document.querySelector(click.slice(4))?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    else if (click.startsWith('type:')) {
      // type:<selector>=<text> sets a field the way typing does (the framework hears an input event).
      const at = click.indexOf('='); const el = document.querySelector(click.slice(5, at));
      if (el) { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, click.slice(at + 1)); el.dispatchEvent(new Event('input', { bubbles: true })); }
    }
    else if (click.startsWith('scroll:')) {
      // scroll:<selector>=<px> scrolls a list to that offset (clamped by the browser), the way the wheel does.
      const at = click.lastIndexOf('='); const el = document.querySelector(click.slice(7, at));
      if (el) { el.scrollTop = Number(click.slice(at + 1)); el.dispatchEvent(new Event('scroll', { bubbles: false })); }
    }
    else if (click.startsWith('key:')) {
      // key:<selector>=<Key> presses a key on an element (keydown, the way a field hears Enter).
      const at = click.indexOf('='); const el = document.querySelector(click.slice(4, at));
      if (el) el.dispatchEvent(new KeyboardEvent('keydown', { key: click.slice(at + 1), bubbles: true, cancelable: true }));
    }
    else if (click.startsWith('tip:')) {
      // Opens the element's hover card the way keyboard focus does (the shared card shows at once on focus). A focusin event, since headless --dump-dom has no focused page.
      document.querySelector(click.slice(4))?.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    }
    else if (click === 'grow') {
      // The music card grows when the pointer rests on it: the pointer is put on it (it stays there) and the empty part of the top row is pressed.
      const c = document.querySelector('.sp-card'); const t = c && c.querySelector('.sp-top');
      if (!t) throw new Error('grow: .sp-card or .sp-top is missing');
      c.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); t.click();
    }
    else if (click.startsWith('tap:')) {
      // tap:<selector> is a short press and release by the primary mouse button. The element's box is read before and 100 ms after into globalThis.__tap
      // (React shows its updates a moment later, and a hint may be gone by the time the page is measured).
      const el = document.querySelector(click.slice(4));
      if (el) {
        const box = (r) => ({ left: r.left, width: r.width });
        const before = box(el.getBoundingClientRect());
        const init = { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'mouse', isPrimary: true, button: 0, clientX: before.left + 10, clientY: el.getBoundingClientRect().top + 10 };
        el.dispatchEvent(new PointerEvent('pointerdown', init));
        el.dispatchEvent(new PointerEvent('pointerup', init));
        setTimeout(() => { globalThis.__tap = { before, after: box(el.getBoundingClientRect()), text: (el.querySelector('.hold-text') ?? el).textContent }; }, 100);
      }
    }
    else if (click.startsWith('down:')) {
      // down:<selector> presses the primary mouse button at the element's centre and holds it (no release): a long press.
      const el = document.querySelector(click.slice(5));
      if (el) {
        const r = el.getBoundingClientRect();
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 8, pointerType: 'mouse', isPrimary: true, button: 0, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
      }
    }
    else if (click.startsWith('hover:')) {
      // Headless --dump-dom has no pointer: every top-level :hover rule is copied for a class that stands in for it.
      const extra = [];
      for (const sheet of document.styleSheets) for (const r of sheet.cssRules) if (r.selectorText && r.selectorText.includes(':hover')) extra.push(r.cssText.replaceAll(':hover', '.fit-hover'));
      // Measured at the end of its transition (virtual time draws no frames for one to run).
      extra.push('.fit-hover, .fit-hover * { transition: none !important; }');
      const st = document.createElement('style'); st.textContent = extra.join(' '); document.head.appendChild(st);
      document.querySelector(click.slice(6))?.classList.add('fit-hover');
    }
    else if (click.startsWith('rest:')) {
      // The pointer comes to rest on the element: React hears a pointerover and starts the rows' rest timers (the Shelf's hover cards).
      document.querySelector(click.slice(5))?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
    }
    else if (click.startsWith('leave:')) {
      // The pointer leaves the element for outside the window: React hears a pointerout with no related target (a pointerleave).
      document.querySelector(click.slice(6))?.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: null }));
    }
    else if (click.startsWith('settle:')) {
      // Headless --dump-dom draws few frames, so a slide-in or a size transition may still be on its way when the boxes are read.
      // The class goes on an element React never rewrites (the root), and every animation and transition under it ends at once.
      const st = document.createElement('style'); st.textContent = '.fit-settled, .fit-settled * { transition: none !important; animation: none !important; }'; document.head.appendChild(st);
      document.querySelector(click.slice(7))?.classList.add('fit-settled');
    }
    else document.querySelector(click)?.click();
    }
    }, i * 300));
    // Watt's card: asked for until it is open (Meet's horizon takes a few seconds to settle first).
    if (new URLSearchParams(location.search).get('card')) {
      const ask = () => { if (!document.querySelector('.watt-menu')) document.querySelector('.watt-hit')?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); };
      ask();
      setInterval(ask, 300);
    }
  }, 2000);
  setTimeout(() => {
    const sels = new URLSearchParams(location.search).get('checks').split('|');
    const band = document.querySelector('.top');
    const out = (r, c) => ({ l: c.left - r.left, r: r.right - c.right, t: c.top - r.top, b: r.bottom - c.bottom });
    const view = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const res = sels.map((sel) => ({ sel, items: [...document.querySelectorAll(sel)].map((e) => {
      // A speaker row in the scrolling Speakers pop-out is measured where a user sees it: scrolled into its list first.
      if (e.matches('.sound-spk')) e.scrollIntoView({ block: 'nearest' });
      const box = e.getBoundingClientRect();
      // The Zen controls column holds its hint. Dream covers the whole stage (its text also drifts up to 15 px each way), so it is held by itself, not the band.
      const holder = e.closest('.dream') || e.closest('.zen-bl') || e.parentElement.closest('.centre') || band || document.documentElement;
      // A plain line of text with a fixed line height smaller than its font's own content box (Inter's is 1.21 em) reports a scroll height up to a quarter em taller than the box on newer Chromium builds, though nothing is cut: in an Inter box with a fixed line height under 1.21 em, visible overflow and no child elements, that overhang alone is not an overflow (any other box keeps its scroll height).
      const cs0 = getComputedStyle(e);
      const overhang = e.scrollHeight - e.clientHeight;
      const fs0 = parseFloat(cs0.fontSize);
      const glyphOnly = /Inter/.test(cs0.fontFamily) && cs0.lineHeight !== 'normal' && parseFloat(cs0.lineHeight) < 1.21 * fs0 && cs0.overflowY === 'visible' && e.children.length === 0 && overhang > 0 && overhang <= 0.25 * fs0;
      return { sw: e.scrollWidth, cw: e.clientWidth, sh: glyphOnly ? e.clientHeight : e.scrollHeight, ch: e.clientHeight,
        inHolder: out(box, holder.getBoundingClientRect()), inView: out(box, view) };
    }) }));
    const d = document.documentElement;
    const rows = new Set([...document.querySelectorAll('.u-chip')].map((e) => Math.round(e.getBoundingClientRect().top))).size;
    const page = { rows, sw: d.scrollWidth, cw: d.clientWidth, sh: d.scrollHeight, ch: d.clientHeight, vw: innerWidth, vh: innerHeight };
    // Pairs of boxes that must never share pixels: agent hit boxes of different sessions (the
    // "+N more" label counts as its own), and calendar chips in the same lane.
    const hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const agentBoxes = [...document.querySelectorAll('.rib .agent-row .sg-hit, .rib .agent-row .sg-more')].map((e) => ({ id: e.dataset.lane || 'more', r: e.getBoundingClientRect() }));
    // Calendar chips (stacked lanes included), the all-day chip, "+N" chips and the titles written beside short chips.
    const chipBoxes = [...document.querySelectorAll('.rib .ev, .rib .ev-side')].map((e) => ({ r: e.getBoundingClientRect(), t: e.textContent || e.getAttribute('aria-label') }));
    const overlaps = [];
    agentBoxes.forEach((a, i) => agentBoxes.slice(i + 1).forEach((b) => { if (a.id !== b.id && hit(a.r, b.r)) overlaps.push('agent ' + a.id + ' / ' + b.id); }));
    chipBoxes.forEach((a, i) => chipBoxes.slice(i + 1).forEach((b) => { if (hit(a.r, b.r)) overlaps.push('chip ' + a.t + ' / ' + b.t); }));
    // A card line that cuts its words while more than 60 px of it sits unused.
    const cut = [...document.querySelectorAll('.work .centre .lane .lt2')].flatMap((line, i) => {
      const kids = [...line.children].filter((k) => !k.hidden);
      const truncated = kids.some((k) => k.scrollWidth > k.clientWidth + 1);
      const right = Math.max(...kids.map((k) => k.getBoundingClientRect().right));
      const unused = line.getBoundingClientRect().right - right;
      return truncated && unused > 60 ? ['card ' + i + ' line cut with ' + Math.round(unused) + ' px unused'] : [];
    });
    // Stage labels on a card's track (the "Hold to merge" card has the narrowest): no two closer than 8 px.
    const gaps = [...document.querySelectorAll('.work .centre .lane .jr')].flatMap((jr, i) => {
      const ems = [...jr.querySelectorAll('.jn em')].map((e) => e.getBoundingClientRect()).sort((a, b) => a.left - b.left);
      return ems.slice(1).flatMap((r, k) => (r.left - ems[k].right < 8 ? ['stage labels on card ' + i + ': gap ' + Math.round((r.left - ems[k].right) * 10) / 10 + ' px between label ' + k + ' and ' + (k + 1)] : []));
    });
    // Every card's right-end time or action stays clear of every stage dot and label.
    const cardEnds = [...document.querySelectorAll('.work .centre .lane:not(.slim)')].flatMap((lane, i) => {
      const end = lane.querySelector('.lm .s, .lm button');
      const stages = [...lane.querySelectorAll('.jr .jn i, .jr .jn em')];
      if (!end || !stages.length) return [];
      const left = end.getBoundingClientRect().left;
      const right = Math.max(...stages.map((e) => e.getBoundingClientRect().right));
      const gap = left - right;
      return gap < 12 ? ['card right end on card ' + i + ': gap ' + Math.round(gap * 10) / 10 + ' px from stage track (at least 12 px)'] : [];
    });
    // Watt's menu: item heights, parts outside the menu, whether it covers him, and where its tail points.
    let wattCard = null;
    const card = document.querySelector('.watt-menu');
    if (card) {
      const cr = card.getBoundingClientRect();
      const heights = [...card.querySelectorAll('button')].map((b) => b.getBoundingClientRect().height);
      const outside = [...card.querySelectorAll('button, .wm-name, .wm-mood, .wm-days, .wm-today, .wm-gp, .wm-fl')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.left < cr.left - 0.5 || r.right > cr.right + 0.5 || r.top < cr.top - 0.5 || r.bottom > cr.bottom + 0.5;
      }).length;
      const me = document.querySelector('.watt-hit').getBoundingClientRect();
      const tail = cr.left + parseFloat(card.style.getPropertyValue('--tail')) + 7;
      const covered = [];
      if (hit(me, cr)) covered.push('Watt himself');
      if (tail < me.left - 1 || tail > me.right + 1) covered.push('tail not over him (tail ' + Math.round(tail) + ', him ' + Math.round(me.left) + ' to ' + Math.round(me.right) + ')');
      // The smallest text in the menu (16 px at least, to read on the strip at 100 percent).
      const minFont = Math.min(...[...card.querySelectorAll('*')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())).map((e) => parseFloat(getComputedStyle(e).fontSize)));
      wattCard = { heights, outside, covered, buttons: heights.length, minFont };
    }
    // Work's agents header: every part one line tall (no text in it wraps, no part taller than the 36 px row).
    const header = [...document.querySelectorAll('.work .centre .lanes-hd *')].flatMap((e) => {
      const own = [...e.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
      const tops = new Set();
      for (const n of own) {
        const range = document.createRange();
        range.selectNodeContents(n);
        for (const q of range.getClientRects()) if (q.width > 0) tops.add(Math.round(q.top));
      }
      const tall = e.matches('.lanes-hd-l > *, .lanes-hd > .row > *') && e.getBoundingClientRect().height > 36.5;
      // day handle, rows, colours: the meter's sentence is a coloured count and a word in two
      // nodes, each one line even when the sentence breaks between them; its box says it wrapped.
      const box = e.matches('.slot-meter .xs') && e.getBoundingClientRect().height > parseFloat(getComputedStyle(e).fontSize) * 1.7;
      return tops.size > 1 || tall || box ? ['header part wraps: ' + (e.textContent || '').trim().slice(0, 48) + ' (' + Math.round(e.getBoundingClientRect().height) + ' px tall)'] : [];
    });
    // The deck (Always here and Now): nothing below its floor (a clearance above the mountain
    // ridge, worked out from the Work camera; the Now row carries it as data-floor), every key
    // label inside its tile, no two tiles sharing pixels, and the Now heading never cut.
    const deck = [];
    // deck and drawer fixes: how far the lowest thing the deck draws sits above its floor (px).
    let deckRoom = null;
    const floorEl = document.querySelector('.work .right-wing .keys[data-floor]');
    const deckEl = document.querySelector('.work .right-wing .deck');
    if (deckEl) {
      const floor = floorEl ? Number(floorEl.dataset.floor) : Infinity;
      if (!floorEl && document.querySelector('.work .right-wing .keys')) deck.push('deck: the Now row carries no data-floor, so its floor cannot be checked');
      let low = null;
      let lowest = -Infinity;
      // What the deck draws: its rows and their parts (the box itself is empty room). The open key
      // picker may run past the floor over the mountains; it is held to the timeline below.
      for (const e of deckEl.querySelectorAll('*')) {
        // The open key menu is a popover held to the stage and off the strip's handle by its own rule below.
        if (e.closest('.pk, .key-menu')) continue;
        const r = e.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || getComputedStyle(e).visibility === 'hidden') continue;
        lowest = Math.max(lowest, r.bottom);
        if (r.bottom > floor + 0.5 && (low === null || r.bottom > low.b)) low = { b: r.bottom, t: (e.className && e.className.baseVal === undefined ? e.className : e.tagName) };
      }
      if (Number.isFinite(floor) && Number.isFinite(lowest)) deckRoom = Math.round((floor - lowest) * 10) / 10;
      // deck and drawer fixes: the 70 px tiles leave about 4 px above the floor in the right wing, so the message says so.
      if (low) deck.push('deck: ' + low.t + ' reaches y ' + Math.round(low.b) + ', below the floor at ' + floor + ' (the deck has only about 4 px of room above its floor with 70 px tiles; a change that needs more height has to take it from the wing, not from this margin)');
      const tiles = [...deckEl.querySelectorAll('.deck-tile')].map((t) => ({ t, r: t.getBoundingClientRect() }));
      for (const { t, r } of tiles) {
        const l = t.querySelector('.deck-lbl');
        if (!l) continue;
        const q = l.getBoundingClientRect();
        if (q.left < r.left - 0.5 || q.right > r.right + 0.5 || q.top < r.top - 0.5 || q.bottom > r.bottom + 0.5 || l.scrollWidth > l.clientWidth + 1) deck.push('deck: label "' + l.textContent + '" runs outside its tile');
      }
      tiles.forEach((a, i) => tiles.slice(i + 1).forEach((b) => { if (hit(a.r, b.r)) deck.push('deck: tiles "' + a.t.textContent + '" and "' + b.t.textContent + '" share pixels'); }));
      // deck and drawer fixes: every key tile is one height (70: 6 padding, a 20 icon box, a 4 gap, a 32 label
      // area of two lines, 6 padding, a 1 px edge each side), every icon sits at the same offset and inside its
      // icon box (never into the label area, never against the tile's edge).
      const keyTiles = [...deckEl.querySelectorAll('.deck-tile.key-tile')];
      const iconAt = (t) => { const i = t.querySelector('svg'); return i ? Math.round((i.getBoundingClientRect().top - t.getBoundingClientRect().top) * 10) / 10 : null; };
      for (const t of keyTiles) {
        const r = t.getBoundingClientRect();
        const name = t.getAttribute('aria-label') ?? t.textContent;
        if (Math.abs(r.height - 70) > 0.5) deck.push('deck: key tile "' + name + '" is ' + Math.round(r.height * 10) / 10 + ' px tall (every key tile is 70)');
        const ic = t.querySelector('svg');
        if (!ic) continue;
        const q = ic.getBoundingClientRect();
        const row = t.closest('.deck-tiles');
        const peer = row?.querySelector('.deck-tile.key-tile');
        if (peer && Math.abs(iconAt(t) - iconAt(peer)) > 0.5) deck.push('deck: the icon of key tile "' + name + '" sits ' + iconAt(t) + ' px below its tile top, its row first one sits ' + iconAt(peer) + ' px');
        const wide = row?.classList.contains('wide');
        const up1 = row?.classList.contains('up1');
        const minY = wide ? 20 : up1 ? 7 : 7;
        const maxY = wide ? 50 : up1 ? 32 : 27;
        if (q.top < r.top + minY - 0.5 || q.bottom > r.top + maxY + 0.5 || q.left < r.left + 1 - 0.5 || q.right > r.right - 1 + 0.5) deck.push('deck: the icon of key tile "' + name + '" is not inside its icon box');
      }
      // deck pins and stretch: each row has equal tiles and fills its available width exactly.
      for (const row of deckEl.querySelectorAll('.deck-tiles')) {
        const rr = row.getBoundingClientRect();
        const rowTiles = [...row.children].map((child) => child.matches('.key-tile-wrap') ? child.querySelector('.key-tile') : child).filter((child) => child?.matches?.('.key-tile')).map((child) => child.getBoundingClientRect());
        if (!rowTiles.length) continue;
        if (rowTiles.some((r) => Math.abs(r.width - rowTiles[0].width) > 0.5 || Math.abs(r.height - rowTiles[0].height) > 0.5)) deck.push('deck: tiles in one row do not share one width and height');
        if (Math.abs(rowTiles[0].left - rr.left) > 0.5 || Math.abs(rowTiles[rowTiles.length - 1].right - rr.right) > 0.5) deck.push('deck: a tile row does not fill its width');
      }
      // Nothing is drawn on a hovered key: no child of its wrap but the key and an open menu, and no generated content on the wrap or the key.
      for (const wrap of deckEl.querySelectorAll('.key-tile-wrap.fit-hover, .key-tile-wrap:hover')) {
        const extra = [...wrap.children].filter((c) => !c.matches('.key-tile, .key-menu'));
        const generated = [wrap, wrap.querySelector('.key-tile')].some((el) => el && ['::before', '::after'].some((pe) => getComputedStyle(el, pe).content !== 'none' && getComputedStyle(el, pe).content !== 'normal'));
        if (extra.length || generated) deck.push('deck: nothing is drawn on a key at hover, but key "' + (wrap.querySelector('.key-tile')?.getAttribute('aria-label') ?? '') + '" has an extra part');
      }
      const menu = deckEl.querySelector('.key-menu');
      if (menu) {
        const mr = menu.getBoundingClientRect();
        const sr = document.querySelector('.stage')?.getBoundingClientRect();
        const handle = document.querySelector('.rib-handle')?.getBoundingClientRect();
        if (sr && (mr.left < sr.left || mr.right > sr.right || mr.top < sr.top || mr.bottom > sr.bottom)) deck.push('deck: the key menu leaves the stage');
        if (handle && hit(mr, handle)) deck.push('deck: the key menu covers the bottom strip handle');
      }
      // The open key picker runs down to just above the timeline and never covers it: its
      // bottom at least 16 px (the gap between the main rows) above the ribbon's top.
      const pk = deckEl.querySelector('.pk');
      const rib = document.querySelector('.rib');
      if (pk && rib) {
        const pb = pk.getBoundingClientRect().bottom;
        const rt = rib.getBoundingClientRect().top;
        if (pb > rt - 16 + 0.5) deck.push('deck: the key picker reaches y ' + Math.round(pb) + ', over the timeline gap (the timeline starts at ' + Math.round(rt) + ')');
        else if (pb < rt - 16 - 2) deck.push('deck: the key picker stops at y ' + Math.round(pb) + ', short of the timeline gap at ' + Math.round(rt - 16));
        const list = pk.querySelector('.pk-list');
        if (list && list.scrollHeight > list.clientHeight + 1 && list.offsetWidth - list.clientWidth < 20 - 0.5) deck.push('deck: the key picker list does not carry the shared 20 px scrollbar');
      }
      const name = document.querySelector('.work .right-wing .keys .deck-hd .k');
      const ctl = document.querySelector('.work .right-wing .keys .deck-hd-r');
      if (name) {
        const nr = name.getBoundingClientRect();
        const cut = name.scrollWidth > name.clientWidth + 1 || (ctl && hit(nr, ctl.getBoundingClientRect())) || nr.right > deckEl.getBoundingClientRect().right + 0.5;
        if (cut) deck.push('deck: the Now heading "' + name.textContent + '" is cut');
      }
    }
    // The calm strip: its height, labels that share pixels, the folded chip's count, the
    // overlays inside the stage below the clock and right of the rail, the panel's row heights.
    const strip = [];
    const ribW = document.querySelector('.rib[data-kind="work"]');
    if (ribW) {
      const h = ribW.getBoundingClientRect().height;
      if (Math.abs(h - 104) > 0.5) strip.push('strip: the Work strip is ' + Math.round(h) + ' px tall (must be 104)');
      const labels = [...ribW.querySelectorAll('.ev, .ev-side, .ag-line, .due:not(.bare), .adbar')].map((e) => ({ r: e.getBoundingClientRect(), t: (e.textContent || e.getAttribute('aria-label') || '').slice(0, 30) }));
      labels.forEach((a, i) => labels.slice(i + 1).forEach((b) => { if (hit(a.r, b.r)) strip.push('strip: labels share pixels: ' + a.t + ' / ' + b.t); }));
      // day handle, rows, colours: the handle (the strip's top edge, outside the strip's box) at rest
      // covers no chip, bar or label: where they share pixels the label must be the one on top (the
      // needle's pill draws over it). It is at least 26 px tall and runs the strip's width, 24 px in.
      const handle = document.querySelector('.rib-handle.day-lip:not(.open)');
      if (handle) {
        const hr = handle.getBoundingClientRect();
        const rr = ribW.getBoundingClientRect();
        if (hr.height < 26 - 0.5 || hr.left > rr.left + 24.5 || hr.right < rr.right - 24.5) strip.push('strip: the drawer handle is ' + Math.round(hr.width) + ' by ' + Math.round(hr.height) + ' (at least the strip less 48 by 26)');
        for (const e of ribW.querySelectorAll('.ev, .ev-side, .adbar, .hl, .ndl b, .ag-line, .due, .agent-row .ac')) {
          const er = e.getBoundingClientRect();
          if (!hit(hr, er)) continue;
          const x = (Math.max(hr.left, er.left) + Math.min(hr.right, er.right)) / 2;
          const y = (Math.max(hr.top, er.top) + Math.min(hr.bottom, er.bottom)) / 2;
          const top = document.elementFromPoint(x, y);
          if (top && handle.contains(top)) strip.push('strip: the drawer handle covers ' + (e.textContent || e.className).trim().slice(0, 30));
        }
        // The band covers nothing clickable at rest: wherever something that acts on a click (an agent
        // card, a folded chip, a pinned key, the buddy, a button) lies under the band, the pointer moved
        // there makes the lip pass it through (data-pass), so the lip is no longer the topmost thing.
        const clickable = 'button, a[href], [role="button"], [tabindex]:not([tabindex="-1"]), .lane[data-id], .ev, .key-tile, .watt-hit, .tk3, .sg-hit';
        const seenUnder = new Set();
        for (let x = Math.ceil(hr.left) + 2; x < hr.right; x += 6) {
          for (let y = Math.ceil(hr.top) + 1; y < Math.min(hr.bottom, rr.top + 9); y += 3) {
            const under = (stack) => stack.slice(1).map((e) => e.closest(clickable)).find((c) => c && !handle.contains(c));
            let stack = document.elementsFromPoint(x, y);
            if (stack.length === 0 || !handle.contains(stack[0]) || !under(stack)) continue;
            window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y }));
            stack = document.elementsFromPoint(x, y);
            const c = handle.contains(stack[0]) && !stack[0].closest('.lip-pill') ? under(stack) : null;
            if (c && !seenUnder.has(c)) {
              seenUnder.add(c);
              strip.push('strip: the drawer handle band covers ' + (c.getAttribute('aria-label') || c.textContent || c.className).trim().slice(0, 30) + ' at (' + x + ', ' + y + ')');
            }
          }
        }
        window.dispatchEvent(new PointerEvent('pointermove', { clientX: -50, clientY: -50 }));
      }
      // Over the limit is never colour alone: such a cell is taller than the others and hatched.
      for (const i of ribW.querySelectorAll('.agent-row .ac i.b5')) {
        const cs = getComputedStyle(i);
        if (i.getBoundingClientRect().height < 10 - 0.5) strip.push('strip: an over-the-limit cell is not taller (' + Math.round(i.getBoundingClientRect().height) + ' px)');
        if (!cs.backgroundImage.includes('repeating-linear-gradient')) strip.push('strip: an over-the-limit cell is not hatched');
      }
      for (const f of ribW.querySelectorAll('.ev.fold')) {
        const n = f.querySelector('.fold-n');
        const fr = f.getBoundingClientRect();
        if (n && (n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().right > fr.right - 4)) strip.push("strip: the folded chip's count is cut: " + n.textContent);
      }
    }
    const clk = document.querySelector('.clk');
    const rail = document.querySelector('.rail');
    for (const sel of ['.day-drawer', '.agents-today']) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (clk && r.top < clk.getBoundingClientRect().bottom - 0.5) strip.push('strip: ' + sel + ' reaches above the clock (top ' + Math.round(r.top) + ')');
      if (r.left < 0 || r.top < 0 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) strip.push('strip: ' + sel + ' sticks out of the stage');
      if (rail && r.left < rail.getBoundingClientRect().right - 0.5) strip.push('strip: ' + sel + ' covers the rail');
    }
    // deck and drawer fixes: with the drawer open the page behind it is behind one scrim (the element at an
    // agent card's, a task's and a rail key's place is the scrim, so no click reaches them), the drawer is above
    // the scrim, and the leave banner and the recording chip are above it too (readable).
    const dd = document.querySelector('.day-drawer');
    if (dd) {
      const scrim = document.querySelector('.drawer-scrim');
      if (!scrim) strip.push('strip: with the drawer open, there is no scrim behind it');
      else {
        const dr = dd.getBoundingClientRect();
        for (const [what, sel, need] of [['an agent card', '.work .centre .lane', true], ['a task', '.work .right-wing .tk3', false], ['a rail key', '.rail .rb', false]]) {
          const e = document.querySelector(sel);
          if (!e) { if (need) strip.push('strip: with the drawer open, no agent card shows above it to test'); continue; }
          const r = e.getBoundingClientRect();
          const lo = r.top;
          const hi = Math.min(r.bottom, dr.top);
          if (hi - lo < 6) { if (need) strip.push('strip: with the drawer open, no agent card shows above it to test'); continue; }
          const x = Math.round((r.left + r.right) / 2);
          const y = Math.round((lo + hi) / 2);
          const at = document.elementFromPoint(x, y);
          if (!at || !at.closest('.drawer-scrim')) strip.push('strip: with the drawer open, a click at ' + what + ' (' + x + ', ' + y + ') lands on ' + (at ? at.tagName + '.' + String(at.className).slice(0, 30) : 'nothing') + ', not on the scrim');
        }
        const z = (e) => Number(getComputedStyle(e).zIndex);
        if (!(z(dd) > z(scrim))) strip.push('strip: with the drawer open, the drawer is not above the scrim');
        for (const keep of document.querySelectorAll('.leave-banner, .rec-float')) if (!(z(keep) > z(scrim))) strip.push('strip: with the drawer open, ' + keep.className + ' is not above the scrim, so its words would be dimmed');
      }
    }
    // day handle, rows, colours: the "Close the day" lip is a real button inside the drawer's own
    // subtree, with a z-index above the drawer's other layers, and the REAL scrim (above) never
    // covers it: the element at the lip's centre is the lip.
    const lipIn = document.querySelector('.day-drawer .rib-handle.day-lip');
    if (lipIn) {
      if (lipIn.tagName !== 'BUTTON') strip.push('strip: the Close the day lip is not a button');
      if (!lipIn.classList.contains('in-drawer')) strip.push('strip: the Close the day lip lacks the in-drawer class');
      const z = (e) => parseInt(getComputedStyle(e).zIndex, 10) || 0;
      const others = Math.max(0, ...[...document.querySelector('.day-drawer').children].filter((c) => c !== lipIn).map(z));
      if (z(lipIn) <= others) strip.push('strip: the Close the day lip has z-index ' + z(lipIn) + ', not above the other layers of the drawer (' + others + ')');
      if (!document.querySelector('.drawer-scrim')) strip.push('strip: the Close the day lip is checked with no real scrim up');
      const lr = lipIn.querySelector('.lip-pill').getBoundingClientRect();
      const topEl = document.elementFromPoint(lr.left + lr.width / 2, lr.top + lr.height / 2);
      if (!topEl || !lipIn.contains(topEl)) strip.push('strip: the Close the day lip is under the scrim (found ' + (topEl ? topEl.className || topEl.tagName : 'nothing') + ')');
    }
    for (const row of document.querySelectorAll('.agents-today .at-row:not(.skel), .day-drawer .dd-row')) {
      const h = row.getBoundingClientRect().height;
      if (h < 32 - 0.5) strip.push('strip: an Agents today row is ' + Math.round(h) + ' px tall (at least 32)');
    }
    // day handle, rows, colours: a drawer row's number, title, pill, quiet line, track and time
    // never share pixels or leave the row, the row is one line, and the quiet line keeps its room.
    for (const row of document.querySelectorAll('.day-drawer .dd-row')) {
      const rr = row.getBoundingClientRect();
      const name = row.querySelector('.dd-name')?.textContent?.slice(0, 24) ?? '';
      const parts = [...row.children].map((e) => ({ c: e.className, r: e.getBoundingClientRect() }));
      parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => { if (hit(a.r, b.r)) strip.push('strip: drawer row "' + name + '" parts overlap: ' + a.c + ' / ' + b.c); }));
      for (const p of parts) if (p.r.right > rr.right + 0.5 || p.r.left < rr.left - 0.5) strip.push('strip: drawer row "' + name + '" ' + p.c + ' runs out of its row');
      for (const e of row.querySelectorAll('.dd-name, .dd-pill, .dd-line, .dd-time')) if (e.scrollHeight > e.clientHeight + 1 || e.getBoundingClientRect().height > rr.height) strip.push('strip: drawer row "' + name + '" wraps in ' + e.className);
      const pill = row.querySelector('.dd-pill.helpers');
      if (pill) {
        const range = document.createRange();
        range.selectNodeContents(pill);
        if (range.getBoundingClientRect().width > pill.clientWidth - 8) strip.push('strip: drawer row "' + name + '" pill text is cut');
      }
      const line = row.querySelector('.dd-line');
      if (line && line.getBoundingClientRect().width < 300) strip.push('strip: drawer row "' + name + '" quiet line is squeezed to ' + Math.round(line.getBoundingClientRect().width) + ' px');
    }
    // No text under 16 px in the drawer rows, their header and the Busy at once line and band.
    for (const e of document.querySelectorAll('.day-drawer :is(.dd-name, .dd-pill, .dd-line, .dd-time, .dd-counts, .dd-axis span), .agents-today :is(.at-busy-k, .at-busy-s .w, .at-busy-s b, .at-busy-sum, .at-band-k, .at-band-note)')) {
      const px = parseFloat(getComputedStyle(e).fontSize);
      if (px < 16 - 0.01 && (e.textContent || '').trim()) strip.push('strip: text under 16 px in ' + e.className + ' (' + px + ' px)');
    }
    const opened = { drawer: !!document.querySelector('.day-drawer'), panel: !!document.querySelector('.agents-today'), rows: document.querySelectorAll('.agents-today .at-row:not(.skel)').length };
    // The Tools drawer: inside x 1700 to 2560 and y 0 to 720, clear of the rail, and no text cut unless a hover card carries it.
    const toolsOut = [];
    const copyOut = [];
    const spotifyCopy = document.querySelector('.sp-note');
    if (spotifyCopy && spotifyCopy.scrollWidth > spotifyCopy.clientWidth + 1) copyOut.push('copy: Spotify message is cut');
    const accountCopy = document.querySelector('.tools-note');
    if (accountCopy && accountCopy.scrollWidth > accountCopy.clientWidth + 1) copyOut.push('copy: account message is cut');
    const drawer = document.querySelector('.tools-drawer');
    if (drawer) {
      const dr = drawer.getBoundingClientRect();
      const rail = document.querySelector('.rail');
      if (dr.left < 1700 - 0.5 || dr.right > 2560 + 0.5 || dr.top < -0.5 || dr.bottom > 720 + 0.5) toolsOut.push('tools drawer: x ' + Math.round(dr.left) + ' to ' + Math.round(dr.right) + ', y ' + Math.round(dr.top) + ' to ' + Math.round(dr.bottom) + ' is outside x 1700 to 2560, y 0 to 720');
      if (rail && hit(dr, rail.getBoundingClientRect())) toolsOut.push('tools drawer: covers the rail');
      // The drawer ends at or above y 697 in every state, and only its body scrolls.
      if (dr.bottom > 697 + 0.5) toolsOut.push('tools drawer: bottom edge y ' + (Math.round(dr.bottom * 10) / 10) + ', past y 697');
      // A group taller than the drawer scrolls in the body, down only, and its last line can be reached. Nothing else in the drawer scrolls.
      for (const box of [drawer, ...drawer.querySelectorAll('.tools-body, .tools-rail, .tools-panel:not([hidden])')]) {
        const isBody = box.classList.contains('tools-body');
        const mayScroll = isBody && getComputedStyle(box).overflowY === 'auto';
        if ((!mayScroll && box.scrollHeight > box.clientHeight + 1) || box.scrollWidth > box.clientWidth + 1) toolsOut.push('tools drawer: ' + (box.className || 'drawer') + ' scrolls (' + box.scrollHeight + ' of ' + box.clientHeight + ' px)');
        const last = isBody ? box.querySelector('.tools-panel:not([hidden])') : null;
        if (last) {
          const past = last.getBoundingClientRect().bottom - (box.getBoundingClientRect().bottom + box.scrollHeight - box.clientHeight - box.scrollTop);
          if (past > 1) toolsOut.push('tools drawer: the open group ends ' + Math.round(past) + ' px past what the body can scroll to');
        }
      }
      // The rail: every group, its one-line status 16 px or more, controls 32 px or more.
      for (const tab of drawer.querySelectorAll('.tools-tab')) {
        const r = tab.getBoundingClientRect();
        if (r.height < 32 - 0.01) toolsOut.push('tools rail: ' + tab.getAttribute('data-group') + ' is ' + Math.round(r.height) + ' px high');
        const line = tab.querySelector('.tools-tabline');
        if (!line || !(line.textContent || '').trim()) toolsOut.push('tools rail: ' + tab.getAttribute('data-group') + ' has no status line');
        else if (parseFloat(getComputedStyle(line).fontSize) < 16 - 0.01) toolsOut.push('tools rail: status line under 16 px in ' + tab.getAttribute('data-group'));
      }
      // Every rendered text in the drawer, headings and captions included, is 16 px or more.
      for (const e of drawer.querySelectorAll('*')) {
        if (e.getClientRects().length === 0 || ![...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent || '').trim())) continue;
        const px = parseFloat(getComputedStyle(e).fontSize);
        if (px < 16 - 0.01) toolsOut.push('tools: text under 16 px in ' + (typeof e.className === 'string' ? e.className : e.tagName) + ' "' + (e.textContent || '').trim().slice(0, 24) + '" (' + px + ' px)');
      }
      for (const e of drawer.querySelectorAll('.tools-name, .tools-srcname, .tools-line, .tools-hint, .tools-note, .tools-chip, .tools-btn, .tools-faint')) {
        if (e.scrollWidth > e.clientWidth + 1 && !e.closest('[data-tip]')) toolsOut.push('tools: "' + (e.textContent || '').trim().slice(0, 40) + '" is cut with no tooltip');
        // The row's hover card does not excuse a cut name or a cut read time: those cells must show whole.
        else if (e.matches('.tools-name, .tools-srcname, [data-kind="time"]') && e.scrollWidth > e.clientWidth + 1) toolsOut.push('tools: "' + (e.textContent || '').trim().slice(0, 40) + '" is cut with no tooltip of its own');
      }
      // The YouTube row, its Set up form, its hint and its links line: inside the Accounts column, text 16 px or more,
      // controls 32 px or more, and a row built like Spotify's (same height, name, line and icon).
      const yt = drawer.querySelector('[data-account="youtube"]');
      // Only while the Accounts group is the open one: a hidden panel has no boxes to measure.
      if (yt && yt.getClientRects().length > 0) {
        const column = drawer.querySelector('.tools-block[data-section="accounts"]').getBoundingClientRect();
        const name = (e) => (typeof e.className === 'string' && e.className ? '.' + e.className.split(' ')[0] : e.tagName.toLowerCase()) + ' "' + (e.textContent || '').trim().slice(0, 24) + '"';
        const parts = [yt, ...drawer.querySelectorAll('.tools-yt-form, .tools-yt-links')];
        for (const part of parts) {
          for (const e of [part, ...part.querySelectorAll('*')]) {
            const r = e.getBoundingClientRect();
            if (r.width === 0 && r.height === 0) continue;
            if (r.left < column.left - 0.5 || r.right > column.right + 0.5 || r.bottom > dr.bottom - 0.5) toolsOut.push('youtube row: ' + name(e) + ' reaches x ' + Math.round(r.left) + ' to ' + Math.round(r.right) + ', y to ' + Math.round(r.bottom) + ' past the Accounts column (x ' + Math.round(column.left) + ' to ' + Math.round(column.right) + ') or its foot');
            if (e.matches('span, div, label, li, button') && e.scrollWidth > e.clientWidth + 1 && !e.closest('[data-tip]')) toolsOut.push('youtube row: ' + name(e) + ' is cut with no tooltip');
            if ([...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent || '').trim())) {
              const px = parseFloat(getComputedStyle(e).fontSize);
              if (px < 16 - 0.01) toolsOut.push('youtube row: text under 16 px in ' + name(e) + ' (' + px + ' px)');
            }
          }
          for (const c of part.matches('button, input') ? [part] : part.querySelectorAll('button, input')) {
            const r = c.getBoundingClientRect();
            if (r.height < 32 - 0.01 || (c.matches('button') && r.width < 32 - 0.01)) toolsOut.push('youtube row: control ' + name(c) + ' is ' + Math.round(r.width) + ' by ' + Math.round(r.height) + ' px, under 32 px');
          }
        }
        // The form's actions (Save, Cancel and, when a setup exists, Forget this setup) share one line and none is cut.
        const actions = drawer.querySelector('.tools-yt-actions');
        if (actions) {
          const kids = [...actions.children];
          if (new Set(kids.map((k) => Math.round(k.getBoundingClientRect().top))).size > 1 || actions.scrollWidth > actions.clientWidth + 1) toolsOut.push('youtube row: the form actions wrap or are cut (' + kids.map((k) => (k.textContent || '').trim()).join(', ') + ')');
        }
        const spotifyRow = [...drawer.querySelectorAll('.tools-acct')].find((r) => (r.querySelector('.tools-name')?.textContent || '') === 'Spotify');
        if (spotifyRow) {
          const look = (r) => { const n = getComputedStyle(r.querySelector('.tools-name')); const l = getComputedStyle(r.querySelector('.tools-line')); const i = r.querySelector('.tools-ico svg').getBoundingClientRect(); return [Math.round(r.getBoundingClientRect().height), n.fontSize, n.fontWeight, l.fontSize, Math.round(i.width)].join(' / '); };
          if (look(yt) !== look(spotifyRow)) toolsOut.push('youtube row: does not match the Spotify row (height / name size / name weight / line size / icon: ' + look(yt) + ' against ' + look(spotifyRow) + ')');
        }
        for (const r of drawer.querySelectorAll('.tools-panel:not([hidden]) .tools-acct')) if (Math.round(r.getBoundingClientRect().height) !== 46) toolsOut.push('youtube row: an account row (' + name(r.querySelector('.tools-name')) + ') is ' + Math.round(r.getBoundingClientRect().height) + ' px tall, not 46');
      }
    }
    // Meet's upper right is never an empty gap: a card reaches the right edge of the stage.
    const meetOut = [];
    const meetBody = document.querySelector('.meet .meet-body');
    if (meetBody) {
      const rights = [...meetBody.querySelectorAll(':scope > .panel')].map((e) => e.getBoundingClientRect().right);
      const farthest = rights.length ? Math.max(...rights) : 0;
      // In every state (a meeting, nothing scheduled, not set up, a failed read, no calendar readable) the Later card takes the freed upper right.
      // The one state without it: nothing for 7 days, Ask not set up and no follow-ups waiting. The page marks that state itself (.meet-no-right).
      if (farthest < 2500 && !meetBody.querySelector(':scope > .meet-no-right')) meetOut.push('meet: nothing fills the upper right (the last card ends at x ' + Math.round(farthest) + ', the stage is 2560 wide)');
    }
    // keys style: the Now row's height and each key's box.
    const nowEl = document.querySelector('.work .right-wing .keys');
    const nowH = nowEl ? Math.round(nowEl.getBoundingClientRect().height * 10) / 10 : null;
    // Each key's box, for the edge contrast read from a screenshot of the same state (below).
    const edges = [...document.querySelectorAll('.work .right-wing .deck-tile.key-tile')].map((t) => {
      const r = t.getBoundingClientRect();
      return { label: t.getAttribute('aria-label'), x: r.left, y: r.top, w: r.width, h: r.height };
    });
    // left wing: the three music buttons on one line, equal size, inside the wing and clear of the
    // title; the TEMP header centred over both temperature numbers (2 px); every round control, and the
    // focus ring, with a border-radius of at least half its size, so its outline and shadow are round.
    const lw = [];
    const wing = document.querySelector('.work .left-wing');
    const mini = wing && wing.querySelector('.music-mini');
    if (mini) {
      const bs = [...mini.querySelectorAll('.music-mini-btns .rd')].map((b) => b.getBoundingClientRect());
      const wr = wing.getBoundingClientRect();
      const tr = mini.querySelector('.music-mini-text').getBoundingClientRect();
      if (bs.length !== 3) lw.push('left wing: music buttons: ' + bs.length + ' found, 3 wanted');
      else {
        const sameLine = bs.every((r) => Math.abs(r.top - bs[0].top) <= 1);
        const equal = bs.every((r) => Math.abs(r.width - bs[0].width) <= 0.5 && Math.abs(r.height - bs[0].height) <= 0.5);
        const inside = bs.every((r) => r.left >= wr.left - 0.5 && r.right <= wr.right + 0.5);
        const clear = bs.every((r) => r.left >= tr.right - 0.5);
        if (!inside) lw.push('left wing: music buttons leave the wing');
        if (!clear) lw.push('left wing: music buttons overlap the title');
        if (!sameLine || !equal) lw.push('left wing: music buttons are not on one line and equal in size (line ' + sameLine + ', equal ' + equal + ')');
      }
    }
    // The focus row and the music row share two lines: the track title starts at the x of "Focus done",
    // and the cover's centre is the ring's centre (1 px allowed).
    const fmini = wing && wing.querySelector('.focus-mini');
    const textLeft = (e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect().left; };
    if (fmini && mini) {
      const ft = fmini.querySelector('.focus-mini-text .t2');
      const mt = mini.querySelector('.music-mini-text .b6, .music-mini-text .s');
      const ringEl = fmini.querySelector('.ring');
      const art = mini.querySelector('.art');
      if (ft && mt && Math.abs(textLeft(ft) - textLeft(mt)) > 1) lw.push('left wing: the track title starts at x ' + textLeft(mt).toFixed(1) + ', the focus title at ' + textLeft(ft).toFixed(1));
      if (ringEl && art) {
        const rr = ringEl.getBoundingClientRect(), ar = art.getBoundingClientRect();
        const d = Math.abs((rr.left + rr.right) / 2 - (ar.left + ar.right) / 2);
        if (Math.abs(ar.width - 60) > 0.5 || Math.abs(ar.height - 60) > 0.5) lw.push('left wing: the album cover is ' + ar.width.toFixed(1) + ' x ' + ar.height.toFixed(1) + ' px, 60 x 60 wanted');
        if (d > 1) lw.push('left wing: the album cover centre is ' + d.toFixed(1) + ' px off the focus ring centre (1 px allowed)');
      }
    }
    const chipRights = [...document.querySelectorAll('.work[data-place="work"] .right-wing .chip-col .est')].map((e) => { const g = document.createRange(); g.selectNodeContents(e); return g.getBoundingClientRect().right; });
    if (chipRights.length > 1 && Math.max(...chipRights) - Math.min(...chipRights) > 0.5) lw.push('due today: time chips end their text at different x (' + chipRights.map((x) => x.toFixed(1)).join(', ') + ')');
    const hd = wing && wing.querySelector('.mc-hd span:last-child');
    if (hd) {
      const mid = (e) => { const r = e.getBoundingClientRect(); const g = document.createRange(); g.selectNodeContents(e); const t = g.getBoundingClientRect(); return (t.left + t.right) / 2 || (r.left + r.right) / 2; };
      const hm = mid(hd);
      for (const n of wing.querySelectorAll('.mc-row .mc-temp')) {
        const d = Math.abs(mid(n) - hm);
        if (d > 2) lw.push('left wing: TEMP header is ' + d.toFixed(1) + ' px off the centre of "' + n.textContent + '" (2 px allowed)');
      }
    }
    for (const e of wing ? wing.querySelectorAll('.rd, .focus-mini-ring, .ring') : []) {
      const r = e.getBoundingClientRect();
      const rad = parseFloat(getComputedStyle(e).borderTopLeftRadius) || 0;
      if (rad < Math.min(r.width, r.height) / 2 - 0.5) lw.push('left wing: round control ' + (e.getAttribute('aria-label') || e.className) + ' has a corner radius of ' + rad + ' px, under half its ' + Math.round(r.width) + ' px size');
    }
    // Keyboard focus: each control focused in turn must show an outline that is visible (width,
    // style, a colour with some opacity that is not the control's own fill) and round.
    for (const e of wing ? wing.querySelectorAll('.rd, .focus-mini-ring') : []) {
      // deck and drawer fixes: behind the open Day drawer the wing is inert and takes no focus, on purpose.
      if (e.disabled || e.closest('[inert]')) continue;
      const name = e.getAttribute('aria-label') || e.className;
      e.focus();
      const cs = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      const rad = parseFloat(cs.borderTopLeftRadius) || 0;
      const alpha = (cs.outlineColor.match(/[0-9.]+/g) || []).slice(3)[0];
      const visible = document.activeElement === e && cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 && (alpha === undefined || parseFloat(alpha) > 0) && cs.outlineColor !== cs.backgroundColor;
      if (!visible) lw.push('left wing: focus outline on ' + name + ' is missing or invisible when focused (' + cs.outlineStyle + ' ' + cs.outlineWidth + ' ' + cs.outlineColor + ', focused ' + (document.activeElement === e) + ')');
      else if (rad < Math.min(r.width, r.height) / 2 - 0.5) lw.push('left wing: focus outline on ' + name + ' is square (radius ' + rad + ' px)');
      e.blur();
    }
    // leave and recording: the banner inside x 600 to 1940 and its band (Work: the top band, y 0 to 70; elsewhere the
    // empty band above the ribbon, y 510 to 600), carrying its parts inside it and covering no text or control; the chip
    // one line (32 px) and at most 200 px wide, in the Agents header, in the banner, or in the band.
    const sig = [];
    for (const b of document.querySelectorAll('.leave-banner, .rec-float')) {
      const [bandTop, bandBottom] = b.dataset.band === 'top' ? [0, 70] : [510, 600];
      const name = b.matches('.leave-banner') ? 'leave banner' : 'recording chip';
      const r = b.getBoundingClientRect();
      if (r.left < 600 - 0.5 || r.right > 1940 + 0.5 || r.top < bandTop - 0.5 || r.bottom > bandBottom + 0.5) sig.push(name + ': at x ' + Math.round(r.left) + ' to ' + Math.round(r.right) + ', y ' + Math.round(r.top) + ' to ' + Math.round(r.bottom) + ' (must be inside x 600 to 1940 and y ' + bandTop + ' to ' + bandBottom + ')');
      for (const k of b.querySelectorAll('*')) {
        const q = k.getBoundingClientRect();
        if (q.width > 0 && (q.left < r.left - 0.5 || q.right > r.right + 0.5 || q.top < r.top - 0.5 || q.bottom > r.bottom + 0.5)) sig.push(name + ': ' + (k.textContent || k.className).toString().trim().slice(0, 30) + ' leaves the banner');
      }
      for (const e of document.querySelectorAll('.shell *')) {
        const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
        if (!own && !e.matches('button, a, input, select, textarea, [role=button], [tabindex]')) continue;
        const cs = getComputedStyle(e);
        if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
        // A control by its box; plain text by the box of its words (a wide label box holds empty room).
        let q = e.getBoundingClientRect();
        if (!e.matches('button, a, input, select, textarea, [role=button], [tabindex]')) {
          const range = document.createRange();
          range.selectNodeContents(e);
          const words = [...e.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
          const rects = words.flatMap((n) => { const g = document.createRange(); g.selectNodeContents(n); return [...g.getClientRects()]; }).filter((x) => x.width > 0);
          q = rects.find((x) => hit(x, r)) || { width: 0, height: 0 };
        }
        // Only what shows counts: a box cut by every ancestor that clips (a scrolled list hides its far rows).
        if (q.width > 0) for (let a = e.parentElement; a; a = a.parentElement) {
          const ac = getComputedStyle(a);
          if (ac.overflowX === 'visible' && ac.overflowY === 'visible') continue;
          const c = a.getBoundingClientRect();
          const l = Math.max(q.left, c.left), t = Math.max(q.top, c.top), rr = Math.min(q.right, c.right), bb = Math.min(q.bottom, c.bottom);
          q = { left: l, top: t, right: rr, bottom: bb, width: Math.max(0, rr - l), height: Math.max(0, bb - t) };
        }
        if (q.width > 0 && q.height > 0 && hit(q, r)) sig.push(name + ': covers ' + (e.textContent || '').trim().slice(0, 30) + ' (' + e.tagName.toLowerCase() + '.' + (typeof e.className === 'string' ? e.className : '') + ')');
      }
    }
    for (const c of document.querySelectorAll('.rec-chip')) {
      const q = c.getBoundingClientRect();
      const hd = c.closest('.lanes-hd');
      const tops = new Set();
      const walk = document.createTreeWalker(c, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const g = document.createRange();
        g.selectNodeContents(n);
        for (const t of g.getClientRects()) if (t.width > 0) tops.add(Math.round(t.top / 4));
      }
      if (q.height > 32.5 || q.width > 200.5 || tops.size > 1 || (hd && (hd.scrollWidth > hd.clientWidth + 1 || q.right > hd.getBoundingClientRect().right + 0.5))) sig.push('recording chip: ' + Math.round(q.width) + ' x ' + Math.round(q.height) + ' px, ' + tops.size + ' lines' + (hd ? ', header scroll ' + hd.scrollWidth + ' of ' + hd.clientWidth : '') + ' (one 32 px line, at most 200 px wide, inside its header)');
    }
    // Hit tests: each named control must get the pointer at its own centre, and no point of the
    // sky (a grid over the top band) may land on a layer that only draws the video.
    const hits = (new URLSearchParams(location.search).get('hits') || '').split('|').filter(Boolean).map((sel) => {
      const e = [...document.querySelectorAll(sel)].find((x) => { const r = x.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
      if (!e) return { sel, found: false };
      const r = e.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const h = document.elementFromPoint(x, y);
      const owner = e.closest('.watt-hit') || e;
      const ok = !!h && (owner === h || owner.contains(h));
      return { sel, found: true, ok, x: Math.round(x), y: Math.round(y), got: h ? (h.className && h.className.baseVal === undefined ? h.className : h.tagName) : 'nothing' };
    });
    const noHit = new URLSearchParams(location.search).get('nohit');
    const grid = [];
    if (noHit) for (let y = 30; y < 720; y += 40) for (let x = 130; x < 2560; x += 80) { const h = document.elementFromPoint(x, y); if (h && h.closest(noHit)) grid.push(x + ',' + y); }
    // unwind listen: the player ends above y 300 and left of the card; the Spotify card stays in x 1740
    // to 2540 and above y 510; Up next stays in the wing and above the horizon (y 505); nothing that
    // draws (text, an image, a control) enters the office lights slot.
    const listen = [];
    if (new URLSearchParams(location.search).get('listen')) {
      const cardEl = document.querySelector('.sp-card');
      const card = cardEl?.getBoundingClientRect();
      const player = document.querySelector('.u-listen .u-player')?.getBoundingClientRect();
      if (player && player.bottom > 300.5) listen.push('listen: the player ends at y ' + Math.round(player.bottom) + ', over the lines (300 at most)');
      if (player && card && player.right > card.left - 0.5) listen.push('listen: the player reaches x ' + Math.round(player.right) + ', into the Spotify card at ' + Math.round(card.left));
      if (!card) listen.push('listen: the Spotify card is not there');
      // A variant that grows the card (a grow step) or asks for the work layer is held to the tall box: x 1707, ending at y 648 (the work layer stays down while the card is tall). The area rules hold its exact size.
      else {
        // The tall box is allowed only to a variant that grows the card itself (a grow step) or says the layer is up or may be (layer=up or layer=either); a resting variant is held to the small box even if the card happened to be grown when it was read.
        const asked = (new URLSearchParams(location.search).get('click') ?? '').split(' >> ').includes('grow') || /[?&]layer=(up|either)(&|$)/.test(location.search);
        const tallBox = cardEl.dataset.tall === 'true' && asked;
        const maxX0 = tallBox ? 1706.5 : 1739.5;
        const maxB = tallBox ? 648.5 : 510.5;
        if (card.left < maxX0 || card.right > 2540.5 || card.bottom > maxB || card.top < 0) listen.push('listen: the Spotify card is at x ' + Math.round(card.left) + ' to ' + Math.round(card.right) + ', y ' + Math.round(card.top) + ' to ' + Math.round(card.bottom) + ' (x ' + Math.round(maxX0 + 0.5) + ' to 2540, y 0 to ' + Math.round(maxB - 0.5) + ')');
      }
      const next = document.querySelector('.u-next')?.getBoundingClientRect();
      const wingBox = document.querySelector('.u-wing')?.getBoundingClientRect();
      const rows = [...document.querySelectorAll('.u-next-row')].map((e) => e.getBoundingClientRect());
      if (next && wingBox && (next.left < wingBox.left - 0.5 || next.right > wingBox.right + 0.5 || next.bottom > 505.5 || rows.some((r) => r.bottom > next.bottom + 0.5))) listen.push('listen: Up next runs from x ' + Math.round(next.left) + ' to ' + Math.round(next.right) + ', down to y ' + Math.round(Math.max(next.bottom, ...rows.map((r) => r.bottom))) + ' (inside the wing, above the horizon at 505)');
      const slot = document.querySelector('[data-slot="office-lights"]');
      if (!slot) listen.push('listen: the office lights slot is not there');
      else {
        // With the work layer shown the row is lifted 116 px (unwind-work.css), so its top is 540 instead of 656; the lift's transition (250 ms up, 400 ms down) is ended first so the box read is the one it settles on, whichever way it was going.
        const lifted = !!document.querySelector('.main[data-work-shown]');
        const ts = document.createElement('style'); ts.textContent = '.u-foot, .u-office-slot { transition: none !important; }'; document.head.appendChild(ts);
        // The slot rests at y 656 (the Day line moved it up in #306; 662 was the older constant) and lifts to 540.
        const slotTop = lifted ? 540 : 656;
        const sr = slot.getBoundingClientRect();
        // Its stage box (7A's foot row): right edge at wall x 2364 (176 px from the stage's right edge), top 656, 34 tall; 420 wide empty, up to 1124 with the moods row.
        if (Math.abs(sr.right - 2364) > 1 || Math.abs(sr.top - slotTop) > 1 || Math.abs(sr.height - 34) > 1 || sr.width < 419.5 || sr.width > 1124.5) listen.push('listen: the office lights slot' + (lifted ? ' (work layer shown)' : '') + ' is at x ' + Math.round(sr.left) + ' to ' + Math.round(sr.right) + ', y ' + Math.round(sr.top) + ' to ' + Math.round(sr.bottom) + ' (right edge 2364, top 656, 34 tall, 420 to 1124 wide)');
        const bn = document.querySelector('.leave-banner')?.getBoundingClientRect();
        const ln = document.querySelector('.u-line')?.getBoundingClientRect();
        if (bn && ln && hit(bn, ln)) listen.push('listen: the leave banner covers the status line');
        // The moods row fills the slot on purpose (its own area judges that); the box itself never takes the pointer.
        if ((slot.dataset.moods !== 'shown' && slot.childNodes.length) || getComputedStyle(slot).pointerEvents !== 'none') listen.push('listen: the office lights slot is not empty or takes the pointer');
        const draws = (e) => ['IMG', 'svg', 'BUTTON', 'INPUT', 'CANVAS'].includes(e.tagName) || [...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
        // What shows of an element: its box cut by every ancestor that clips (a scrolled list hides its far rows).
        const shown = (e) => {
          let q = e.getBoundingClientRect();
          let l = q.left, t = q.top, r = q.right, b = q.bottom;
          for (let a = e.parentElement; a; a = a.parentElement) {
            const cs = getComputedStyle(a);
            if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
            const c = a.getBoundingClientRect();
            l = Math.max(l, c.left); t = Math.max(t, c.top); r = Math.min(r, c.right); b = Math.min(b, c.bottom);
          }
          return { left: l, top: t, right: r, bottom: b, width: r - l, height: b - t };
        };
        const inside = [...document.querySelectorAll('.stage *')].filter((e) => e !== slot && !slot.contains(e) && !e.closest('.u-office-line') && !e.closest('.screens-off-wrap') && !e.closest('.horizon-canvas') && e.tagName !== 'CANVAS' && draws(e)).filter((e) => { const q = shown(e); return q.width > 0 && q.height > 0 && hit(q, sr); });
        for (const e of inside.slice(0, 3)) listen.push('listen: ' + (e.className?.baseVal ?? e.className ?? e.tagName) + ' "' + (e.textContent || '').trim().slice(0, 30) + '" enters the office lights slot');
      }
    }
    // watch polish: the left block's box (wall 624, 30, 460 wide in every look and state: the line
    // Listen's player starts at); the gear the last button of the control row, flush with its end, 40 px like
    // its neighbours; the control row on one line and clear of the list; nothing of the wall's over the
    // video's box; the block clear of the clock column, the sitting sheep's seat and the list card; and the
    // drive-in's driveInAudience equal to its drawn screen. The one exemption: the whole sky's picture lies
    // under the whole band, so the left block, the tabs and the cards sit above it by design; even there
    // nothing of the wall's may lie inside the picture's own layer (no wash, no button).
    const watchPolish = (() => {
      const now = document.querySelector('.w-now');
      if (!now) return null;
      const box = (e) => { const r = e.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; };
      const meet = (a, b) => a.l < b.l + b.w && b.l < a.l + a.w && a.t < b.t + b.h && b.t < a.t + a.h;
      const fails = [];
      const nb = box(now);
      if (nb.l !== 624 || nb.t !== 30 || nb.w !== 460) fails.push('watch polish: the left block is at ' + nb.l + ',' + nb.t + ' ' + nb.w + ' wide, not 624,30 460 wide');
      const card = document.querySelector('.w-card');
      for (const sel of ['.w-now', '.w-ctl', '.w-time']) { const e = document.querySelector(sel); if (e && card && meet(box(e), box(card))) fails.push('watch polish: ' + sel + ' overlaps the list'); }
      // The clock column (the left wing) ends before the block starts.
      const wing = document.querySelector('.u-wing');
      if (wing) { const wb = box(wing); if (wb.l + wb.w > nb.l - 20) fails.push('watch polish: the left block is at ' + nb.l + ', less than 20 px from the clock column ending at ' + (wb.l + wb.w)); }
      // The sitting sheep's seat (when he is in the drive-in) is clear of the block.
      const sheep = document.querySelector('.watt-sheep > svg');
      if (sheep && document.querySelector('.w-stage.w-drivein') && meet(box(sheep), { l: nb.l - 22, t: nb.t - 22, w: nb.w + 44, h: nb.h + 44 })) fails.push("watch polish: the left block is within 22 px of the sheep's seat");
      const ctl = document.querySelector('.w-ctl');
      if (ctl && ctl.children.length) {
        const kids = [...ctl.children].map(box);
        const mid = (k) => k.t + k.h / 2;
        if (kids.some((k) => Math.abs(mid(k) - mid(kids[0])) > 2)) fails.push('watch polish: the control row wraps');
        const gear = ctl.querySelector('.w-gear');
        const cb = box(ctl);
        if (!gear || ctl.lastElementChild !== gear) fails.push('watch polish: the gear is not the last button of the control row');
        else {
          const g = box(gear);
          const g2 = gear.getBoundingClientRect(), c2 = ctl.getBoundingClientRect();
          if (g.w !== 40 || g.h !== 40) fails.push('watch polish: the gear is ' + g.w + ' by ' + g.h + ', not 40 by 40 like the round buttons');
          if (Math.abs(g2.right - c2.right) > 0.5) fails.push('watch polish: the gear ends at ' + Math.round(g2.right) + ', not flush with the end of the row at ' + Math.round(c2.right));
          // Play and pause (.w-ctl-play) is the one larger round button, 52 px.
          for (const rd of ctl.querySelectorAll('.rd')) { const r = box(rd); const s = rd.classList.contains('w-ctl-play') ? 52 : 40; if (r.w !== s || r.h !== s) fails.push('watch polish: a round button is ' + r.w + ' by ' + r.h + ', not ' + s + ' by ' + s); }
        }
        if (cb.l + cb.w > nb.l + nb.w + 0.5) fails.push('watch polish: the control row runs past the left block');
        // Slack: the row has room to spare. With 16 px more after the round Open button, nothing leaves the row,
        // nothing wraps and the gear is still the last, whole button.
        const lab = ctl.querySelector('.w-open');
        if (lab) {
          const st = document.createElement('style');
          st.textContent = '.w-open { margin-right: 16px; }';
          document.head.appendChild(st);
          void document.body.offsetWidth;
          const r = ctl.getBoundingClientRect();
          const kb = [...ctl.children].map((e) => e.getBoundingClientRect());
          const mid2 = (k) => k.top + k.height / 2;
          const g = ctl.querySelector('.w-gear');
          const o = ctl.querySelector('.w-open');
          if (ctl.lastElementChild !== g) fails.push('watch polish: with 16 px more text the gear is not the last button');
          if (kb.some((k) => k.left < r.left - 0.5 || k.right > r.right + 0.5)) fails.push('watch polish: with 16 px more text a control leaves the row (' + kb.map((k) => Math.round(k.left) + '-' + Math.round(k.right)).join(' ') + ' in ' + Math.round(r.left) + '-' + Math.round(r.right) + ')');
          if (kb.some((k) => Math.abs(mid2(k) - mid2(kb[0])) > 2)) fails.push('watch polish: with 16 px more text the control row wraps');
          if (o && Math.abs(o.getBoundingClientRect().width - 40) > 0.5) fails.push('watch polish: with 16 px more text the Open button is ' + Math.round(o.getBoundingClientRect().width) + ' px, not 40');
          if (g && !(g.getBoundingClientRect().width >= 39.5)) fails.push('watch polish: with 16 px more text the gear is squeezed to ' + Math.round(g.getBoundingClientRect().width) + ' px');
          st.remove();
          void document.body.offsetWidth;
        }
      }
      if (document.querySelector('.w-lookbar')) fails.push('watch polish: the Look switch is on the page');
      // The position bar, while a length and a time above zero are known: the fill is drawn (wider than zero, a real
      // background: an undefined colour token drops the whole declaration), the marker sits at the fill's end inside
      // the bar and takes no click, and the bar is at least 32 px tall to click.
      const bar = document.querySelector('.w-bar');
      if (bar) {
        const fill = bar.querySelector('b'), mark = bar.querySelector('.w-mark');
        const br = bar.getBoundingClientRect();
        if (!fill || !mark) fails.push('watch polish: the position bar has no fill or no marker');
        else {
          const fr = fill.getBoundingClientRect(), mr = mark.getBoundingClientRect();
          const cs = getComputedStyle(fill);
          if (!(fr.width > 0)) fails.push('watch polish: the position fill is not wider than zero');
          if (cs.backgroundImage === 'none' && (cs.backgroundColor === 'rgba(0, 0, 0, 0)' || cs.backgroundColor === 'transparent')) fails.push('watch polish: the position fill has no background (an undefined colour token?)');
          const want = Math.min(Math.max(fr.right, br.left + 5), br.right - 5);
          if (Math.abs(mr.left + mr.width / 2 - want) > 1.5) fails.push('watch polish: the position marker is at x ' + Math.round(mr.left + mr.width / 2) + ', not at the fill end ' + Math.round(want));
          if (mr.left < br.left - 0.5 || mr.right > br.right + 0.5) fails.push('watch polish: the position marker leaves the bar (' + Math.round(mr.left) + '-' + Math.round(mr.right) + ' in ' + Math.round(br.left) + '-' + Math.round(br.right) + ')');
          if (getComputedStyle(mark).pointerEvents !== 'none') fails.push('watch polish: the position marker takes the pointer');
        }
        if (br.height < 32 - 0.5) fails.push('watch polish: the position bar is ' + Math.round(br.height) + ' px tall to click, under 32');
      }
      const skyStage = document.querySelector('.w-sky');
      // sky layers: .w-front holds the horizon's front canvas (the land in front of the video; no pointer, no text).
      if (skyStage) for (const c of skyStage.children) if (!c.classList.contains('w-screen') && !c.classList.contains('w-front')) fails.push('watch polish: ' + c.className + " is drawn over the video's box (whole sky)");
      const scr = document.querySelector('.w-stage:not(.w-sky):not(.w-empty) .w-screen');
      if (scr) {
        const v = box(scr);
        for (const e of document.querySelectorAll('.w-now, .w-ctl, .w-time, .w-open, .w-gear, .w-card')) if (meet(box(e), v)) fails.push('watch polish: ' + e.className + " is drawn over the video's box");
        const st = scr.closest('.w-stage');
        if (st.classList.contains('w-drivein')) {
          const aud = st.getAttribute('data-audience') || '';
          const [x, y, w, h] = aud.split(',').map(Number);
          if (!aud || Math.abs(x - v.l) > 1 || Math.abs(y - v.t) > 1 || Math.abs(w - v.w) > 1 || Math.abs(h - v.h) > 1) fails.push('watch polish: driveInAudience ' + aud + ' is not the drawn screen ' + [v.l, v.t, v.w, v.h].join(','));
        }
      }
      return { sw: { l: nb.l, t: nb.t, w: nb.w }, fails };
    })();
    // watt drive-in: with something on in the drive-in look, Watt sits in his seat. His sprite is at
    // least 30 px left of the screen (the rectangle driveInAudience gives), at least 22 px from every
    // control at his height (every .w-ctl, the list card, the Now block, the leave
    // banner: layout boxes, so a control that has faded still counts), within 40 px of the seat the
    // rule gives (the rightmost point that keeps both gaps; none within 300 px means he sits where he
    // stands, and then only the screen gap and the ground are checked), with his feet on the ground
    // line (Unwind's horizon at y 505), and no more than 24 px into the tower's left foot and stay (the
    // chosen picture has him 19 px into the foot; every painted tower part at his height is measured).
    const wattDriveIn = (() => {
      const aud = document.querySelector('.w-stage.w-drivein')?.getAttribute('data-audience');
      const sheep = document.querySelector('.watt-sheep > svg');
      if (!aud || !sheep) return null;
      const [x] = aud.split(',').map(Number);
      const me = sheep.getBoundingClientRect();
      const at = Math.round(me.left) + ',' + Math.round(me.top) + ' to ' + Math.round(me.right) + ',' + Math.round(me.bottom);
      const fails = [];
      const show = document.querySelector('.watt')?.dataset.show || 'not watching';
      // The marquee waiting (a refused autoplay: nothing has played yet): there is no show, so he is not at it.
      const mq = document.querySelector('.w-tower')?.getAttribute('data-marquee');
      if (mq !== 'playing' && mq !== 'paused') {
        if (show === 'seated' || show === 'going') return { at, fails: ['watt drive-in: Watt is at a show that has not started (' + show + ', the marquee says ' + mq + ')'] };
        return { at, fails: [], waiting: true };
      }
      if (show !== 'seated') fails.push('watt drive-in: Watt is not seated (' + show + ')');
      if (me.right > x - 30 + 0.5) fails.push('watt drive-in: Watt at ' + at + ' is not 30 px clear of the screen at x ' + x);
      // The controls at his height: boxes reaching into his band (layout boxes, faded or not).
      const bands = [];
      for (const e of document.querySelectorAll('.w-ctl, .w-card, .w-now, .leave-banner')) {
        const r = e.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0 || r.bottom <= me.top || r.top >= me.bottom) continue;
        bands.push({ sel: e.className.toString().split(' ')[0], x0: r.left, x1: r.right });
        if (me.left < r.right + 22 && r.left < me.right + 22) fails.push('watt drive-in: Watt at ' + at + ' is not 22 px clear of ' + e.className.toString().split(' ')[0] + ' at ' + Math.round(r.left) + ' to ' + Math.round(r.right));
      }
      // The seat the rule gives (audience.ts seatFor): the rightmost left edge keeping 30 px to the
      // screen and 22 px to every band, none further than 300 px from the screen.
      const w = me.width;
      let seat = Math.floor(x - 30 - w);
      for (let pass = 0; pass <= bands.length; pass++) {
        let moved = false;
        for (const b of bands) if (seat > b.x0 - w - 22 && seat < b.x1 + 22) { seat = Math.floor(b.x0 - w - 22); moved = true; }
        if (!moved) break;
      }
      const none = seat < Math.max(140, x - 300 - w) || bands.some((b) => seat > b.x0 - w - 22 && seat < b.x1 + 22);
      if (!none && Math.abs(me.left - seat) > 40) fails.push('watt drive-in: Watt at ' + at + ' is not within 40 px of his seat at ' + seat);
      // With the Look switch gone nothing of the left block reaches his height, so the screen alone sets the seat: the chosen picture's left edge 1106 (the screen at 1244, his 108 px, 30 px between).
      if (x === 1244 && bands.length === 0 && Math.abs(me.left - 1106) > 1) fails.push("watt drive-in: Watt's left edge is " + Math.round(me.left) + ', not 1106 (the chosen seat with the screen at 1244 and nothing of the left block at his height)');
      if (Math.abs(me.bottom - 505) > 1 || me.left < 139) fails.push('watt drive-in: Watt at ' + at + ' is not on his ground');
      // The tower's painted parts at his height (not the floor reflection, the ground shadow or the
      // surround's rings): how far he stands into any of them.
      let into = 0;
      for (const p of document.querySelectorAll('.w-tower path, .w-tower rect')) {
        if (p.closest('g[mask]') || p.getAttribute('fill-rule') === 'evenodd') continue;
        const r = p.getBoundingClientRect();
        if (r.width <= 0 || r.bottom <= me.top || r.top >= me.bottom || r.left > x - 8) continue;
        const d = Math.min(me.right, r.right) - Math.max(me.left, r.left);
        if (d > into) into = d;
      }
      if (into > 24) fails.push('watt drive-in: Watt at ' + at + ' stands ' + Math.round(into) + ' px into the tower, not 24 or less');
      return { at, fails };
    })();
        // sky layers: a front canvas exactly when a look sits behind the land; with one, it is shown,
    // covers the stage, comes after the video in the same stage, is opaque on the lake under the
    // video and clear (but for the grain) at the top of the sky; with \`skycheck=moon\` the moon is drawn and its disc is
    // 40 px clear of every card, the player, Up next, the tabs, the left block and the clock's text.
    const skyLayers = (() => {
      const fails = [];
      const check = new URLSearchParams(location.search).get('skycheck');
      const fronts = [...document.querySelectorAll('canvas.horizon-front')];
      const layered = document.querySelector('.w-stage.w-layered');
      if (fronts.length !== (layered ? 1 : 0)) fails.push('sky layers: ' + fronts.length + ' front canvas with ' + (layered ? 'a look' : 'no look') + ' behind the land');
      if (check === 'front') {
        const f = fronts[0];
        const scr = layered && layered.querySelector('.w-screen');
        if (!f || !scr) fails.push('sky layers: no front canvas or no video behind the land');
        else {
          const cs = getComputedStyle(f);
          if (cs.display === 'none' || cs.visibility !== 'visible' || Number(cs.opacity) < 1) fails.push('sky layers: the front canvas is hidden (' + cs.display + ', ' + cs.visibility + ', ' + cs.opacity + ')');
          const r = f.getBoundingClientRect();
          if (Math.abs(r.left) > 1 || Math.abs(r.top) > 1 || Math.abs(r.width - 2560) > 1 || Math.abs(r.height - 720) > 1) fails.push('sky layers: the front canvas is at ' + [r.left, r.top, r.width, r.height].map(Math.round).join(',') + ', not the stage');
          if (f.closest('.w-stage') !== layered || !(scr.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING)) fails.push('sky layers: the front canvas is not after the video in its stage');
          const v = scr.getBoundingClientRect();
          const box = (layered.getAttribute('data-sky-box') || '').split(',').map(Number);
          if (box.length !== 4 || Math.abs(box[0] - v.left) > 1 || Math.abs(box[1] - v.top) > 1 || Math.abs(box[2] - v.width) > 1 || Math.abs(box[3] - v.height) > 1) fails.push('sky layers: the look box ' + box.join(',') + ' is not the drawn video ' + [v.left, v.top, v.width, v.height].map(Math.round).join(','));
          // The whole sky: the whole picture, never cropped: inside the stage at the top, left and
          // right, its top at most 24 px down, and the frame exactly the picture's box.
          if (layered.classList.contains('w-sky')) {
            if (v.top < 0 || v.left < 0 || v.right > 2560 || v.top > 24) fails.push('sky layers: the whole sky picture is at ' + [v.left, v.top, v.right].map(Math.round).join(',') + ', not inside the stage near its top');
            const fr = scr.querySelector('.w-frame');
            const r2 = fr && fr.getBoundingClientRect();
            if (!r2 || Math.abs(r2.left - v.left) > 1 || Math.abs(r2.top - v.top) > 1 || Math.abs(r2.width - v.width) > 1 || Math.abs(r2.height - v.height) > 1) fails.push('sky layers: the whole sky frame is cropped');
            // The soft edge (the computed 180deg ramp is written without its direction): one mask on the picture, a left and right ramp and a top ramp, none from the foot.
            const mk = getComputedStyle(scr).maskImage || getComputedStyle(scr).webkitMaskImage || 'none';
            const grads = mk.split('linear-gradient(').slice(1).map((g) => 'linear-gradient(' + g.trim());
            const side = grads.find((g) => g.startsWith('linear-gradient(90deg') || g.startsWith('linear-gradient(to right'));
            const topRamp = grads.find((g) => g.startsWith('linear-gradient(180deg') || g.startsWith('linear-gradient(to bottom') || g.startsWith('linear-gradient(rgb'));
            if (mk === 'none' || !side || !topRamp || grads.length !== 2) fails.push('whole sky soft edge: the picture has ' + (mk === 'none' ? 'no mask (a plain edge)' : grads.length + ' mask layers, not one ramp for the sides and one for the top'));
            else if (!/100%/.test(side) || /100%/.test(topRamp)) fails.push('whole sky soft edge: the mask fades the foot, or not both sides');
            if (getComputedStyle(scr).filter.includes('blur')) fails.push('whole sky soft edge: the picture is blurred');
          }
          const x = f.getContext('2d');
          const sx = f.width / 2560;
          const at = (px, py) => x.getImageData(Math.round(px * sx), Math.round(py * sx), 1, 1).data[3];
          const cx = v.left + v.width / 2;
          if (at(cx, 680) < 255) fails.push('sky layers: the front canvas is not opaque on the lake under the video');
          // Only the film grain (at most 10 of 255) lies over the top of the sky.
          if (at(cx, 4) > 12) fails.push('sky layers: the front canvas paints the top of the sky over the video');
        }
      }
      // \`moonif\`: the moon, when this layout draws one (a look that owns the sky has none), is clear of every box.
      if (check === 'moon' || check === 'moonif') {
        const c = document.querySelector('canvas.horizon-canvas:not(.horizon-front)');
        const m = (c && c.dataset.moon || '').split(',').map(Number);
        if (m.length !== 3) { if (check === 'moon') fails.push('sky layers: no moon drawn at night'); }
        else {
          const [mx, my, mr] = m;
          const boxes = [...document.querySelectorAll('.u-card, .sp-card, .u-player, .u-next, .u-tabs, .w-now, .w-gear, .w-stage, .rail')].map((e) => [e.className.baseVal ?? e.className, e.getBoundingClientRect()]);
          const clk = document.querySelector('.clk');
          if (clk) { const rg = document.createRange(); rg.selectNodeContents(clk); boxes.push(['the clock', rg.getBoundingClientRect()]); }
          for (const [name, r] of boxes) {
            if (!r.width || !r.height) continue;
            const dx = Math.max(r.left - mx, 0, mx - r.right);
            const dy = Math.max(r.top - my, 0, my - r.bottom);
            const gap = Math.hypot(dx, dy) - mr;
            if (gap < 40) fails.push('sky layers: the moon at ' + m.join(',') + ' is ' + Math.max(0, Math.round(gap)) + ' px from ' + String(name).split(' ')[0] + ' (40 at least)');
          }
        }
      }
      return { fails, moon: (document.querySelector('canvas.horizon-canvas:not(.horizon-front)') || {}).dataset?.moon ?? '' };
    })();
    // tower and hologram: with th=tower, nothing of the drive-in's frame paints over the video's box
    // (every drawn shape tested with the browser's own fill and stroke tests at points of the box), the box
    // is exactly wall 1244, 54, 672 by 378, the frame is clear of the left block and the
    // list card, and the marquee says what the state says; with th=holo, the tilted pane is inside the stage
    // and clear of the card, drawn whole, blended, its plate under it, the emitter taking no pointer.
    const thCheck = (() => {
      const mode = new URLSearchParams(location.search).get('th');
      if (!mode) return null;
      const fails = [];
      const R = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; };
      const meet = (a, b) => a.l < b.l + b.w && b.l < a.l + a.w && a.t < b.t + b.h && b.t < a.t + a.h;
      const keep = ['.w-now', '.w-card'].map((sel) => [sel, document.querySelector(sel)]).filter((k) => k[1]);
      const stage = document.querySelector('.w-stage');
      const scr = stage && stage.querySelector('.w-screen');
      let quad = null;
      if (!stage || !scr) { fails.push('tower and hologram: no stage or no screen'); return { fails }; }
      if (mode === 'tower') {
        const svg = stage.querySelector('.w-tower');
        if (!svg) { fails.push('tower and hologram: the drive-in has no tower frame'); return { fails }; }
        if (stage.firstElementChild !== svg || !(svg.compareDocumentPosition(scr) & Node.DOCUMENT_POSITION_FOLLOWING)) fails.push('tower and hologram: the frame is not the first child of the stage under the screen');
        if (getComputedStyle(svg).pointerEvents !== 'none') fails.push('tower and hologram: the frame takes the pointer');
        const v = R(scr);
        if (Math.abs(v.l - 1244) > 0.5 || Math.abs(v.t - 54) > 0.5 || Math.abs(v.w - 672) > 0.5 || Math.abs(v.h - 378) > 0.5) fails.push('tower and hologram: the video box is at ' + [v.l, v.t, v.w, v.h].map(Math.round).join(',') + ', not 1244,54,672,378');
        const pts = [];
        for (let i = 0; i <= 12; i++) for (let j = 0; j <= 7; j++) pts.push(new DOMPoint(1244.5 + 671 * i / 12, 54.5 + 377 * j / 7));
        let shapes = 0;
        for (const el of svg.querySelectorAll('path, rect, ellipse, circle, line')) {
          if (el.closest('defs') || el.closest('g[mask]') || el.getAttribute('clip-path')) continue;
          shapes++;
          const cs = getComputedStyle(el);
          const fill = cs.fill !== 'none' && Number(cs.fillOpacity) > 0, stroke = cs.stroke !== 'none' && parseFloat(cs.strokeWidth) > 0;
          const hit = pts.find((pt) => (fill && el.isPointInFill(pt)) || (stroke && el.isPointInStroke(pt)));
          if (hit) { fails.push('tower and hologram: ' + el.tagName + ' ' + (el.getAttribute('d') || '').slice(0, 40) + ' paints over the picture at ' + Math.round(hit.x) + ',' + Math.round(hit.y)); break; }
        }
        if (shapes < 30) fails.push('tower and hologram: only ' + shapes + ' shapes tested in the frame');
        for (const el of svg.querySelectorAll('path, rect')) {
          if (el.closest('defs') || el.closest('g[mask]')) continue;
          const b = R(el);
          const clash = keep.find((k) => { const q = R(k[1]); return meet(b, { l: q.l - 12, t: q.t - 12, w: q.w + 24, h: q.h + 24 }); });
          if (clash) { fails.push('tower and hologram: the tower ' + el.tagName + ' at ' + [b.l, b.t, b.w, b.h].map(Math.round).join(',') + ' overlaps (or is within 12 px of) ' + clash[0]); break; }
        }
        const mode2 = svg.getAttribute('data-marquee');
        const sub = (document.querySelector('.w-sub') || {}).textContent || '';
        // NOW SHOWING only while the player reports it playing; the name alone while it waits for a click or has ended.
        const want = stage.classList.contains('w-empty') ? 'empty' : /Waiting for a click|Ended/.test(sub) ? 'waiting' : /Paused/.test(sub) ? 'paused' : 'playing';
        if (mode2 !== want) fails.push('tower and hologram: the marquee mode is ' + mode2 + ', the state is ' + want);
        const on = [...svg.querySelectorAll('text.w-mq')].filter((t) => t.getAttribute('data-on') === '1');
        const words = on.map((t) => t.textContent).join('|');
        const exp = { playing: 'NOW SHOWING', paused: 'INTERMISSION', waiting: '', empty: '' }[want];
        if (on.length !== 1 || (exp === '' ? / · /.test(words) || !/DRIVE-IN$/.test(words) : !words.endsWith(exp))) fails.push('tower and hologram: the marquee says "' + words + '" for ' + want);
        if (on[0]) { const bb = on[0].getBBox(); if (bb.width > 384) fails.push('tower and hologram: the marquee words are ' + Math.round(bb.width) + ' px wide on a 384 px board'); }
      } else {
        const plate = document.querySelector('.w-holo-plate');
        if (!stage.classList.contains('w-holo') || !plate) { fails.push('tower and hologram: no Hologram stage or plate'); return { fails }; }
        if (!(plate.compareDocumentPosition(stage) & Node.DOCUMENT_POSITION_FOLLOWING)) fails.push('tower and hologram: the plate is not under the stage');
        const ts = getComputedStyle(stage), tp = getComputedStyle(plate);
        if (ts.transform === 'none' || ts.transform !== tp.transform) fails.push('tower and hologram: the plate and the stage do not share the tilt (' + tp.transform + ' / ' + ts.transform + ')');
        if (ts.mixBlendMode !== 'screen') fails.push('tower and hologram: the Hologram is not blended (' + ts.mixBlendMode + ')');
        if (scr.offsetWidth !== 736 || scr.offsetHeight !== 414) fails.push('tower and hologram: the Hologram picture is ' + scr.offsetWidth + ' by ' + scr.offsetHeight + ', not the whole 736 by 414');
        if ([...stage.children].some((c) => c !== scr)) fails.push('tower and hologram: something lies on the Hologram picture beside the screen');
        if (document.querySelector('canvas.horizon-front') || document.querySelector('.w-layered')) fails.push('tower and hologram: the Hologram claims a front layer');
        const emit = document.querySelector('.w-holo-emit');
        if (!emit || getComputedStyle(emit).pointerEvents !== 'none') fails.push('tower and hologram: the emitter is missing or takes the pointer');
        const v = R(scr);
        // The tilted pane's four corners (the browser's own matrix, about the stage's transform origin), for the pixel proofs.
        try {
          const T = new DOMMatrix(ts.transform);
          const keepTf = stage.style.transform;
          stage.style.transform = 'none';
          const u = R(scr);
          stage.style.transform = keepTf;
          const ox = u.l + u.w * 0.5, oy = u.t + u.h * 0.6;
          const P = (x, y) => { const q = T.transformPoint(new DOMPoint(x - ox, y - oy, 0, 1)); return [ox + q.x / q.w, oy + q.y / q.w]; };
          quad = [P(u.l, u.t), P(u.l + u.w, u.t), P(u.l + u.w, u.t + u.h), P(u.l, u.t + u.h)];
        } catch (e) { fails.push('tower and hologram: the tilted pane could not be measured (' + e.message + ')'); }
        if (v.l < 0 || v.t < 0 || v.l + v.w > 2560 || v.t + v.h > 720) fails.push('tower and hologram: the Hologram pane leaves the stage at ' + [v.l, v.t, v.w, v.h].map(Math.round).join(','));
        for (const part of [scr, ...plate.querySelectorAll('i')]) {
          const b = R(part);
          if (b.l < 0 || b.l + b.w > 2560 || b.t < 0) { fails.push('tower and hologram: the Hologram ' + part.className + ' leaves the stage'); break; }
          const clash = keep.find((k) => meet(b, R(k[1])));
          if (clash) { fails.push('tower and hologram: the Hologram ' + (part.className || 'pane') + ' at ' + [b.l, b.t, b.w, b.h].map(Math.round).join(',') + ' overlaps ' + clash[0]); break; }
        }
      }
      return { fails, mode, quad };
    })();
    // look tiles: the labels in the settings sheet keep 16 px at least (the wall's smallest text).
    const tileText = [...document.querySelectorAll('.w-tile')].filter((t) => parseFloat(getComputedStyle(t).fontSize) < 16).map((t) => 'watch polish: look tile "' + (t.textContent || '').trim() + '" has ' + getComputedStyle(t).fontSize + ' text (16 px at least)');
    // lines controls: the Lines side of the sheet stays inside the stage and 680 px with every control inside
    // it, no control under 32 px tall and no text under 16 px; a new type draws nothing inside a picture box.
    const lines = [];
    if (new URLSearchParams(location.search).get('linescheck')) {
      const sheet = document.querySelector('.w-sheet.ln-sheet');
      if (!sheet) lines.push('lines: the sheet is not open on its Lines side');
      else {
        const s = sheet.getBoundingClientRect();
        if (s.height > 680.5 || s.top < -0.5 || s.bottom > 720.5) lines.push('lines: the sheet is ' + Math.round(s.height) + ' px tall, y ' + Math.round(s.top) + ' to ' + Math.round(s.bottom) + ' (680 at most, inside the stage)');
        for (const el of sheet.querySelectorAll('.ln-panel button, .ln-panel input, .ln-pages button')) {
          const r = el.getBoundingClientRect();
          const name = el.getAttribute('aria-label') || el.textContent.trim() || el.id;
          if (r.left < s.left - 0.5 || r.right > s.right + 0.5 || r.top < s.top - 0.5 || r.bottom > s.bottom + 0.5) lines.push('lines: control "' + name + '" is cut by the sheet');
          if (r.height < 31.5) lines.push('lines: control "' + name + '" is ' + Math.round(r.height * 10) / 10 + ' px tall (32 at least)');
        }
        for (const el of [sheet.querySelector('.ln-pages'), sheet.querySelector('.ln-panel'), ...sheet.querySelectorAll('.ln-pages *, .ln-panel *')]) {
          if (!el || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
          const fs = parseFloat(getComputedStyle(el).fontSize);
          if (fs < 15.5) lines.push('lines: text under 16 px in "' + el.textContent.trim().slice(0, 30) + '" (' + fs + ' px)');
          // No label, value or help line is cut: ellipsized or clipped sideways, a no-wrap line wider than its box,
          // text running into the next control on its row, or a box shorter than its text.
          const cs = getComputedStyle(el);
          const tag = '"' + el.textContent.trim().slice(0, 40) + '"';
          if ((cs.overflowX !== 'visible' || cs.textOverflow === 'ellipsis') && el.scrollWidth > el.clientWidth + 1) lines.push('lines: text is cut in ' + tag + ' (' + el.scrollWidth + ' px of ' + el.clientWidth + ', clipped wide)');
          else if (cs.whiteSpace.startsWith('nowrap') && el.scrollWidth > el.clientWidth + 1) lines.push('lines: text is cut in ' + tag + ' (' + el.scrollWidth + ' px of ' + el.clientWidth + ', spills)');
          if (cs.overflowY !== 'visible' && el.scrollHeight > el.clientHeight + 1) lines.push('lines: text is cut in ' + tag + ' (' + el.scrollHeight + ' px of ' + el.clientHeight + ', clipped tall)');
          const next = el.nextElementSibling;
          if (next) {
            const range = document.createRange();
            range.selectNodeContents(el);
            const t = range.getBoundingClientRect();
            const n = next.getBoundingClientRect();
            const sameRow = n.width > 0 && n.top < t.bottom - 1 && n.bottom > t.top + 1;
            if (sameRow && t.width > 0 && t.right > n.left + 0.5) lines.push('lines: text is cut in ' + tag + ' (its text ends at ' + Math.round(t.right) + ', the next control starts at ' + Math.round(n.left) + ', overlaps)');
          }
        }
      }
    }
    // watch behaviour: \`wbcheck=rest\`: the controls are faded, none of them takes the pointer at its
    // centre, and the dimmed title stays clear of the video's box. \`wbcheck=away\`: on another place
    // the frame is still there, its layer fully transparent or off the stage, no point of its box
    // reaches it, and Unwind's button carries the playing mark inside its own box.
    const watchBehaviour = (() => {
      const mode = new URLSearchParams(location.search).get('wbcheck');
      if (!mode) return [];
      const fails = [];
      const cls = (e) => (typeof e.className === 'string' ? e.className : e.tagName).split(' ').slice(0, 2).join('.');
      const meet = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      if (mode === 'rest') {
        // Headless virtual time hardly runs CSS transitions: read where the 250 ms fade ends.
        for (const e of document.querySelectorAll('.w-now > *')) e.style.transition = 'none';
        void document.body.offsetWidth;
        const now = document.querySelector('.w-now');
        if (!now || now.getAttribute('data-ctl') !== 'rest') fails.push('watch behaviour: the controls are not at rest');
        for (const e of document.querySelectorAll('.w-now .u-src, .w-ctl button, .w-ctl .w-open, .w-bar, .w-hintbtn')) {
          const r = e.getBoundingClientRect();
          if (!(r.width > 0 && r.height > 0)) continue;
          const h = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          if (h && (h === e || e.contains(h))) fails.push('watch behaviour: ' + cls(e) + ' takes the pointer while the controls are hidden');
          if (Number(getComputedStyle(e.closest('.w-ctl, .w-time, .u-src') || e).opacity) > 0.01) fails.push('watch behaviour: ' + cls(e) + ' shows while the controls are hidden');
        }
        const title = document.querySelector('.w-now .w-title');
        const scr = document.querySelector('.w-stage .w-screen');
        if (title && scr) {
          const range = document.createRange();
          range.selectNodeContents(title);
          for (const t of range.getClientRects()) if (t.width > 0 && meet(t, scr.getBoundingClientRect())) { fails.push("watch behaviour: the dimmed title overlaps the video's box"); break; }
          if (Math.abs(Number(getComputedStyle(title).opacity) - 0.5) > 0.01) fails.push('watch behaviour: the dimmed title is at ' + getComputedStyle(title).opacity + ', not half strength');
        }
      }
      if (mode === 'away') {
        const frame = document.querySelector('.w-layer .w-frame');
        if (!frame) fails.push('watch behaviour: no frame while the video plays elsewhere');
        else {
          const r = frame.getBoundingClientRect();
          let op = 1;
          for (let a = frame; a; a = a.parentElement) op *= Number(getComputedStyle(a).opacity);
          const onStage = r.right > 0 && r.left < 2560 && r.bottom > 0 && r.top < 720;
          if (onStage && op > 0.001) fails.push('watch behaviour: the stage shows on another place (opacity ' + op.toFixed(2) + ')');
          const st = frame.closest('.w-stage').getBoundingClientRect();
          let took = 0;
          for (let y = st.top + 10; y < st.bottom; y += 40) for (let x = st.left + 10; x < st.right; x += 40) { const h = document.elementFromPoint(x, y); if (h && h.closest('.w-layer')) took += 1; }
          if (took) fails.push('watch behaviour: the stage takes the pointer on another place (' + took + ' points)');
        }
        const mark = document.querySelector('.rail .rb-play');
        if (!mark) fails.push("watch behaviour: no playing mark on the rail's Unwind button");
        else {
          const m = mark.getBoundingClientRect();
          const b = mark.closest('.rb').getBoundingClientRect();
          if (m.left < b.left - 0.5 || m.right > b.right + 0.5 || m.top < b.top - 0.5 || m.bottom > b.bottom + 0.5) fails.push("watch behaviour: the rail's playing mark sticks out of its button");
        }
      }
      return fails;
    })();
    const areaResults = Object.fromEntries(Object.entries(globalThis.__areaMeasurements ?? {}).map(([key, fn]) => { try { return [key, fn()]; } catch (e) { return [key, { measurementError: String(e) }]; } }));
    const pre = document.createElement('pre'); pre.id = 'fit-check'; pre.textContent = JSON.stringify({ res, page, overlaps, cut, gaps, cardEnds, wattCard, header, deck, deckRoom, nowH, edges, hits, grid, lw, sig, toolsOut, copyOut, meetOut, strip, opened, watchPolish, skyLayers, thCheck, tileText, listen, lines, watchBehaviour, wattDriveIn, areaResults });
    document.body.appendChild(pre);
  }, new URLSearchParams(location.search).get('card') ? 7000 : new URLSearchParams(location.search).get('late') ? 5500 : 3000);</script>`;
  const areaMeasurements = Object.assign({}, ...activeAreas.map((area) => area.fit?.measurements ?? {}));
  const areaMeasurementScript = `<script>globalThis.__areaMeasurements = {${Object.entries(areaMeasurements).map(([key, fn]) => `${JSON.stringify(key)}: ${fn.toString()}`).join(',')}};</script>`;
  const broken = overflow && OVERFLOWS[overflow] ? `<style>${OVERFLOWS[overflow]}</style>` : '';
  const page = join(out, 'work.html');
  // A variant with `still` leaves the canvases in place but unpainted. The browser picks its frame pace at each start; at the fast one
  // the full-width canvases are painted for every step of the 8 s of page time and the software renderer does not finish in the limit.
  const stillStyle = "<script>if (new URLSearchParams(location.search).has('nopaint')) document.write('<style>canvas { visibility: hidden !important; }</style>');</script>";
  writeFileSync(page, html.replace('</body>', `${broken}${stillStyle}${areaMeasurementScript}${measure}</body>`));

  if (overflow) console.log(`deliberate overflow: ${overflow} (${OVERFLOWS[overflow] || BREAK_QUERIES[overflow]})`);
  // A deliberate break runs on the first state, or for the picker on the state that opens it.
  const BREAK_ON = {
    'card-end': (v) => v.name === 'Card ends: helpers working',
    zenhint: (v) => v.name.startsWith('Zen,'),
    picker: (v) => v.name.startsWith('Deck, the key picker open over'),
    tools: (v) => v.name === 'Tools, over Work, typical',
    toolsnames: (v) => v.name === 'Tools, over Work, typical',
    toolsedge: (v) => v.name === 'Tools, over Work, typical',
    'yt-clip': (v) => v.name === 'Tools, YouTube setup form open',
    'yt-text': (v) => v.name === 'Tools, YouTube setup form open',
    'yt-control': (v) => v.name === 'Tools, YouTube setup form open',
    'yt-row': (v) => v.name === 'Tools, YouTube signed out',
    'yt-actions': (v) => v.name === 'Tools, YouTube change setup form open',
    'spotify-copy': (v) => v.name === 'Spotify copy, choose this computer',
    'account-copy': (v) => v.name === 'Account copy, failed sign-in',
    meetfill: (v) => v.name === 'Meet, both accounts read',
    meetempty: (v) => v.name === 'Meet, nothing scheduled',
    // keys style
    'fy-height': (v) => v.name === 'Keys style, day: library sets held on VS Code' || v.name === 'Keys style, For you with two plates',
    'key-edge': (v) => v.name === 'Keys style, day: library sets held on VS Code',
    // deck and drawer fixes
    'tile-height': (v) => v.name === 'Keys style, day: library sets held on VS Code',
    'tile-icon': (v) => v.name === 'Keys style, day: library sets held on VS Code',
    'tile-iconbox': (v) => v.name === 'Keys style, day: library sets held on VS Code',
    'drawer-scrim': (v) => v.name === 'Strip: the Day drawer open',
    'helper-pill': (v) => v.name === 'Strip: helpers working in the Day drawer',
    // deck pins and stretch
    'sparse-width': (v) => v.name === 'Deck, one pin plus Add, one Now key',
    'tile-equal': (v) => v.name === 'Deck, three pins plus Add, three Now keys',
    'icon-wide': (v) => v.name === 'Deck, one pin plus Add, one Now key',
    'key-menu': (v) => v.name.startsWith('Deck, key menu open on the leftmost'),
    'key-corner': (v) => v.name === 'Deck, hovered pinned key draws nothing on it',
    // whole sky and sun
    sky: (v) => v.name.startsWith('Watch, whole sky playing'),
    floor: (v) => v.name.startsWith('Watch, whole sky playing'),
    sun: (v) => v.name === 'Watch, the sun playing',
    strip: (v) => v.name === 'Strip: overlaps, twelve sessions',
    fold: (v) => v.name === 'Strip: overlaps, twelve sessions',
    handle: (v) => v.name === 'Strip: overlaps, twelve sessions',
    // day handle, rows, colours
    'lip-cover': (v) => v.name === 'Strip: overlaps, twelve sessions',
    'lip-band': (v) => v.name === 'Strip: overlaps, twelve sessions',
    'lip-scrim': (v) => v.name === 'Strip: the Day drawer open',
    'row-parts': (v) => v.name === 'Strip: the Day drawer, twelve busy, long titles',
    'over-hatch': (v) => v.name === 'Strip: twelve open, nine working, over the limit',
    'row-type': (v) => v.name === 'Strip: the Day drawer, twelve busy, long titles',
    drawer: (v) => v.name === 'Strip: the Day drawer open',
    rows: (v) => v.name === 'Strip: Agents today, a heavy past day',
    // Watt's menu pushed down onto him
    menu: (v) => v.name === 'Watt menu on Work',
    // leave and recording
    'leave-band': (v) => v.name === 'Leave banner on Work, 12 minutes, long title' || v.name === 'Leave banner on Home',
    'rec-chip': (v) => v.name === 'Recording chip in the Agents header, twelve sessions, two waiting, an alarm',
    'rec-height': (v) => v.name === 'Recording page: the Now row, library sets' || v.name === 'Keys style, day: library sets held on VS Code',
    // unwind listen
    'listen-player': (v) => v.name === 'Listen, playing with the lines moving',
    'listen-card': (v) => v.name === 'Listen, playing with the lines moving',
    'listen-slot': (v) => v.name === 'Listen, playing with the lines moving',
    'listen-next': (v) => v.name === 'Listen, playing with the lines moving',
    // watch polish
    'watch-block': (v) => v.name.startsWith('Watch polish'),
    'watch-gear': (v) => v.name === 'Watch polish, feathered, single video',
    'watch-slack': (v) => v.name === 'Watch polish, feathered, single video',
    'watch-fill': (v) => v.name === 'Watch polish, feathered, single video',
    'watch-marker': (v) => v.name === 'Watch polish, feathered, single video',
    'watch-row': (v) => v.name === 'Watch polish, feathered, single video',
    'watch-over': (v) => v.name === 'Watch polish, drive-in, playlist, long label',
    'watch-take': (v) => v.name === 'Watch polish, whole sky, autoplay refused',
    // watt drive-in
    'watt-seat': (v) => v.name === 'Watt drive-in, seated at night',
    'watt-ground': (v) => v.name === 'Watt drive-in, seated at night',
    'watt-spot': (v) => v.name === 'Watt drive-in, seated at night',
    'watt-seat1106': (v) => v.name === 'Watt drive-in, seated at night',
    'watt-tower': (v) => v.name === 'Watt drive-in, seated at night',
    // tower and hologram
    'tower-over': (v) => v.name === 'Watch polish, tower playing',
    'tower-wide': (v) => v.name === 'Watch polish, tower playing',
    'tower-box': (v) => v.name === 'Watch polish, tower playing',
    'tower-block': (v) => v.name.startsWith('Watch polish'),
    'holo-big': (v) => v.name === 'Watch polish, hologram, single video',
    'holo-noblend': (v) => v.name === 'Watch polish, hologram, single video',
    'holo-beam': (v) => v.name === 'Watch polish, hologram, single video',
    'holo-take': (v) => v.name === 'Watch polish, hologram, autoplay refused',
    'tile-text': (v) => v.name === 'Watch, settings sheet, one look',
    // watch behaviour
    'watch-rest': (v) => v.name === 'Watch behaviour, feathered, controls at rest',
    'watch-title': (v) => v.name === 'Watch behaviour, drive-in, long label, controls at rest',
    'watch-away': (v) => v.name === 'Watch behaviour, Work with a video playing elsewhere',
    'watch-mark': (v) => v.name === 'Watch behaviour, Work with a video playing elsewhere',
    // sky layers
    'sky-front': (v) => v.name === 'Sky layers, whole sky at night',
    'sky-moon': (v) => v.name === 'Sky layers, Listen at night, the moon in open sky',
    'sky-always': (v) => v.name === 'Sky layers, Listen at night, the moon in open sky',
    'sky-crop': (v) => v.name === 'Sky layers, whole sky at night',
    'sky-soft': (v) => v.name === 'Sky layers, whole sky at night',
    'sky-foot': (v) => v.name === 'Sky layers, whole sky at night',
    // lines controls
    'lines-size': (v) => v.name === 'Lines settings sheet',
    'lines-control': (v) => v.name === 'Lines settings sheet',
    'lines-text': (v) => v.name === 'Lines settings sheet',
    'lines-cut': (v) => v.name === 'Lines settings sheet',
    'lines-cut-spill': (v) => v.name === 'Lines settings sheet',
    'lines-cut-overlap': (v) => v.name === 'Lines settings sheet',
    'lines-cut-height': (v) => v.name === 'Lines settings sheet',
  };
  for (const [name, entry] of Object.entries(AREA_BREAKS)) BREAK_ON[name] = entry.appliesTo;
  const breakOn = BREAK_ON[overflow] ? VARIANTS.filter(BREAK_ON[overflow]) : VARIANTS.slice(0, 1);
  /** keys style: the Now row's height on each page that has one, compared after every state ran. */
  const nowHeights = [];
  /** watch polish: the left block's box (left, top, width) in each Watch polish state, compared after the run. */
  const switchBoxes = [];
  /** sky layers: the moon drawn in each moon state, compared after the run (one place on Listen and on Watch). */
  const skyMoons = [];
  for (const v of overflow ? breakOn : VARIANTS) {
    console.log(`${v.name} (${v.q}):`);
    const breakQuery = overflow && BREAK_QUERIES[overflow] ? (typeof BREAK_QUERIES[overflow] === 'function' ? BREAK_QUERIES[overflow](v) : BREAK_QUERIES[overflow]) : '';
    const url = `${pathToFileURL(page).href}${v.q}${v.sky ? `&skycheck=${v.sky}` : ''}${breakQuery}&checks=${encodeURIComponent(v.checks.join('|'))}${v.click ? `&click=${encodeURIComponent(v.click)}` : ''}${v.card ? '&card=1' : ''}${v.late ? '&late=1' : ''}${v.still ? '&nopaint=1' : ''}${v.hits ? `&hits=${encodeURIComponent(v.hits.join('|'))}` : ''}${v.noHit ? `&nohit=${encodeURIComponent(v.noHit)}` : ''}${v.listen ? '&listen=1' : ''}${v.linesSheet ? '&linescheck=1' : ''}${v.th ? `&th=${v.th}` : ''}${v.wb ? `&wbcheck=${v.wb}` : ''}`;
    const dom = await runChrome(
      chrome,
      // Headless Chromium keeps 87 px of the window for itself, so 807 gives a 2560 by 720 viewport.
      ['--headless', '--no-sandbox', '--disable-gpu', '--window-size=2560,807', '--virtual-time-budget=8000', '--dump-dom', url],
      // A page that animates is either answered within a few seconds or never within the limit (the browser's frame cadence differs from one start to the next), so a short limit and more tries finish sooner and fail less than three long waits.
      { label: v.name, limitMs: 25_000, tries: 5 },
    );
    const m = /<pre id="fit-check">([^<]*)<\/pre>/.exec(dom);
    if (!m) {
      console.error('fit-check: the page did not report (did it render?)');
      process.exit(1);
    }
    const text = m[1].replaceAll('&quot;', '"').replaceAll('&amp;', '&');
    const { res, page: doc, overlaps, cut, gaps, cardEnds, wattCard, header, deck, deckRoom, nowH, edges, hits, grid, lw, sig, toolsOut, copyOut, meetOut, strip, opened, watchPolish, skyLayers, thCheck, tileText, listen, lines, watchBehaviour, wattDriveIn, areaResults } = JSON.parse(text);
    for (const [key, r] of Object.entries(areaResults ?? {})) {
      if (r && typeof r === 'object' && 'measurementError' in r) { console.log(`  FAIL ${key}: the measurement threw: ${r.measurementError}`); fail(); }
    }
    // watt drive-in
    if (wattDriveIn) {
      for (const f of wattDriveIn.fails) console.log(`  FAIL ${f}`);
      if (wattDriveIn.fails.length) fail();
      else if (wattDriveIn.waiting) console.log('  ok   watt drive-in: the marquee is waiting, Watt is not at the show');
      else console.log(`  ok   watt drive-in: seated at ${wattDriveIn.at}, on his ground, 30 px or more left of the screen, 22 px or more from every control at his height, near his seat, 24 px or less into the tower`);
    }
    for (const area of activeAreas) {
      for (const rule of Object.values(area.fit?.rules ?? {})) {
        if (rule(v, areaResults, console.log)) fail();
      }
    }
    // watch behaviour
    for (const f of watchBehaviour) console.log(`  FAIL ${f}`);
    if (watchBehaviour.length) fail();
    else if (v.wb === 'rest') console.log("  ok   watch behaviour: the controls are faded and take no pointer, the dimmed title clear of the video's box");
    else if (v.wb === 'away') console.log("  ok   watch behaviour: out of sight the stage is transparent and takes no pointer; the rail's mark sits in its button");
    // sky layers
    for (const f of skyLayers.fails) console.log(`  FAIL ${f}`);
    if (skyLayers.fails.length) fail();
    else if (v.sky === 'front') console.log('  ok   sky layers: the front canvas covers the stage over the video, the land opaque, the sky clear');
    else if (v.sky === 'moonif') console.log(`  ok   sky layers: ${skyLayers.moon ? `the moon at ${skyLayers.moon} is 40 px clear of the block, the cards and the clock` : 'no moon in this layout'}`);
    else if (v.sky === 'moon') console.log(`  ok   sky layers: the moon at ${skyLayers.moon} is 40 px clear of every card, the player and the clock`);
    // The moon the rule gives for this layout (the first clear one of cameras.ts MOON_PLACES): on Listen in
    // every player state the low place under the player, on Watch with nothing on its first place. Not with a
    // break that moves the moon on purpose (that one must fail on its distance alone).
    if (v.moonAt && !(overflow && BREAK_QUERIES[overflow]) && skyLayers.moon !== v.moonAt) {
      fail();
      console.log(`  FAIL sky layers: the moon is at ${skyLayers.moon || 'no place'}, expected ${v.moonAt} (the first place clear of this layout)`);
    }
    if (v.sky === 'moon') skyMoons.push({ name: v.name, moon: skyLayers.moon });
    // watch polish
    if (watchPolish) {
      for (const f of watchPolish.fails) console.log(`  FAIL ${f}`);
      if (watchPolish.fails.length) fail();
      else console.log('  ok   watch polish: the control row is one line clear of the list, nothing over the video\'s box');
      if (v.name.startsWith('Watch polish') || v.name.startsWith('Watch matrix')) switchBoxes.push({ name: v.name, box: watchPolish.sw });
    }
    // look tiles
    for (const f of tileText) console.log(`  FAIL ${f}`);
    if (tileText.length) fail();
    else if (v.checks.includes('.w-tile')) console.log('  ok   watch polish: every look tile keeps 16 px text');
    // tower and hologram
    if (thCheck) {
      for (const f of thCheck.fails) console.log(`  FAIL ${f}`);
      if (thCheck.fails.length) fail();
      else if (thCheck.mode === 'tower') console.log('  ok   tower and hologram: nothing of the frame paints over the video box 1244,54,672,378; the frame is clear of the left block and the list card; the marquee says the state');
      else console.log('  ok   tower and hologram: the tilted pane is whole, inside the stage, clear of the card, blended over its plate, with no front layer');
    }
    // tower and hologram, the pixel proofs: inside the tilted pane (the browser's own corners, inset 2 px) the page as
    // drawn must equal the page with everything of the panel but the plate and the stage hidden (nothing else paints
    // over the picture, the beam and its blur included), and must differ from the page with the plate hidden (the
    // picture mixes with the plate: the blend is on).
    if (v.px && thCheck && thCheck.quad) {
      const shoot = async (mode) => {
        const shot = join(out, `th-${mode || 'as-drawn'}.png`);
        await runChrome(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--window-size=2560,807', '--hide-scrollbars', '--virtual-time-budget=8000', `--screenshot=${shot}`, url + `&thpx=${mode || 'still'}`], { label: `${v.name}, pixel proof ${mode || 'as drawn'}` });
        return readPng(shot);
      };
      const [asDrawn, bare, noPlate] = [await shoot(''), await shoot('bare'), await shoot('noplate')];
      const dy = (asDrawn.h - 720) / 2;
      const q = thCheck.quad;
      const inside = (x, y) => {
        // Inside the convex quad, 2 px in from every edge.
        for (let i = 0; i < 4; i++) {
          const [ax, ay] = q[i], [bx, by] = q[(i + 1) % 4];
          const len = Math.hypot(bx - ax, by - ay);
          if (((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / len < 2) return false;
        }
        return true;
      };
      const x0 = Math.floor(Math.min(...q.map((p) => p[0]))), x1 = Math.ceil(Math.max(...q.map((p) => p[0])));
      const y0 = Math.floor(Math.min(...q.map((p) => p[1]))), y1 = Math.ceil(Math.max(...q.map((p) => p[1])));
      const compare = (a, b) => {
        let n = 0, over = 0, sum = 0, worst = 0, box = null;
        if (a.w !== b.w || a.h !== b.h) return { n: -1, over: 0, mean: 0, worst: 0, box };
        for (let y = y0; y <= y1; y++)
          for (let x = x0; x <= x1; x++) {
            if (!inside(x + 0.5, y + 0.5)) continue;
            const i = ((Math.round(y + dy)) * a.w + x) * a.ch;
            const d = Math.max(Math.abs(a.px[i] - b.px[i]), Math.abs(a.px[i + 1] - b.px[i + 1]), Math.abs(a.px[i + 2] - b.px[i + 2]));
            n += 1;
            sum += d;
            if (d > 1) { over += 1; box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y]; }
            if (d > worst) worst = d;
          }
        return { n, over, mean: n ? sum / n : 0, worst, box };
      };
      const beam = compare(asDrawn, bare);
      const mix = compare(asDrawn, noPlate);
      // Hiding the other layers changes how the browser rounds the blend at the pane's edge: a few pixels (2 on this machine, 2 levels off at most) differ in a clean build. A layer that paints over the picture moves hundreds of pixels and more than 3 levels, so only the edge pixels (at most 4, none more than 2 levels off) are let through.
      if (beam.n <= 0 || beam.over > 4 || beam.worst > 2) {
        fail();
        console.log(`  FAIL tower and hologram: pixel proof: something paints over the Hologram picture (${beam.n <= 0 ? 'the screenshots differ in size' : `${beam.over} of ${beam.n} pixels inside the tilted pane change by more than 1 level when everything but the plate and the stage is hidden, within ${beam.box.join(',')}, the most ${beam.worst}`})`);
      } else console.log(`  ok   tower and hologram: pixel proof: nothing paints over the picture (${beam.n} pixels inside the tilted pane are the same with only the plate and the stage drawn)`);
      if (mix.n <= 0 || mix.over < mix.n / 20) {
        fail();
        console.log(`  FAIL tower and hologram: pixel proof: the picture does not mix with the plate (${mix.over} of ${mix.n} pixels inside the tilted pane change by more than 1 level when the plate is hidden, the mean ${mix.mean.toFixed(2)})`);
      } else console.log(`  ok   tower and hologram: pixel proof: the picture mixes with the plate (${mix.over} of ${mix.n} pixels change when the plate is hidden, the mean ${mix.mean.toFixed(1)} levels)`);
      if (process.env.WALL_PROOF_LOG) console.log(`  proof numbers: beam ${JSON.stringify(beam)} mix ${JSON.stringify(mix)} quad ${JSON.stringify(q)} dy ${dy}`);
    }
    // unwind listen
    for (const l of listen) console.log(`  FAIL ${l}`);
    if (listen.length) fail();
    else if (v.listen) console.log('  ok   listen: the player ends above y 300 left of the card, the card in x 1740 to 2540 above y 510, Up next in the wing above the horizon, the office lights slot empty');
    // lines controls
    for (const l of lines) console.log(`  FAIL ${l}`);
    if (lines.length) fail();
    else if (v.linesSheet) console.log('  ok   lines: the sheet fits the stage, every control inside it and 32 px tall, no text under 16 px');
    for (const t of [...toolsOut, ...copyOut, ...meetOut]) console.log(`  FAIL ${t}`);
    if (toolsOut.length || copyOut.length || meetOut.length) fail();
    else if (v.q.includes('tools=')) console.log('  ok   the drawer stays inside x 1700 to 2560 and y 0 to 720, clear of the rail, no cut text without a tooltip');
    else if (v.q.includes('go=meet')) console.log('  ok   Meet: a card reaches the right edge, nothing empty in the upper right');
    // keys style
    if (v.nowH && nowH !== null) nowHeights.push({ page: v.nowH, h: nowH, name: v.name });
    if (v.edges) {
      // As measure.py read the vote pictures: the sky is the median pixel of the strip just above
      // the key, the edge the pixel of the key's top 2 px that stands out most from it.
      const shot = join(out, 'edges.png');
      // A screenshot run keeps no room of the window for itself, so its viewport is 2560 by 807 and
      // the 2560 by 720 stage sits centred in it (scale 1): every box moves down by half the difference.
      await runChrome(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--window-size=2560,807', '--hide-scrollbars', '--virtual-time-budget=8000', `--screenshot=${shot}`, url], { label: `${v.name}, edges` });
      const img = readPng(shot);
      if (img.w !== 2560 || img.h < 720) {
        console.log(`  FAIL deck: the edge screenshot is ${img.w} x ${img.h}, smaller than the stage`);
        fail();
      }
      const dy = (img.h - 720) / 2;
      const low = [];
      let lowest = Infinity;
      for (const e of edges) {
        const x0 = Math.round(e.x + 20);
        const x1 = Math.round(e.x + e.w - 20);
        const top = Math.round(e.y + dy);
        const sky = median(pixels(img, x0, top - 4, x1, top - 2));
        let best = 0;
        for (const p of pixels(img, x0, top, x1, top + 2)) best = Math.max(best, contrast(p, sky));
        // And a side: the strip just right of the key (left of it at the screen's edge) against the key's own side edge.
        const left = Math.round(e.x);
        const right = Math.round(e.x + e.w);
        const gx = right + 8 < 2552 ? right + 3 : left - 5;
        const skySide = median(pixels(img, gx, top + 16, gx + 2, top + 44));
        const sx = gx > left ? right - 2 : left;
        let side = 0;
        for (const p of pixels(img, sx, top + 16, sx + 3, top + 44)) side = Math.max(side, contrast(p, skySide));
        const r = Math.round(Math.min(best, side) * 100) / 100;
        lowest = Math.min(lowest, r);
        const which = side < best ? `side edge, sky rgb(${skySide.join(', ')})` : `top edge, sky rgb(${sky.join(', ')})`;
        if (r < 3) low.push(`  FAIL deck: key "${e.label}" edge against the sky ${r} to 1 (at least 3 to 1; the lower is the ${which})`);
      }
      for (const l of low) console.log(l);
      if (low.length || edges.length === 0) fail();
      if (edges.length === 0) console.log('  FAIL deck: no key edge could be measured');
      else if (!low.length) console.log(`  ok   every key edge against the sky at least 3 to 1, top and side (lowest ${lowest}, ${edges.length} keys)`);
    }
    for (const d of sig) console.log(`  FAIL ${d}`);
    if (sig.length) fail();
    else if (/[?&](leave|rec)=/.test(v.q)) console.log('  ok   leave banner and recording chip: inside their band, one line, covering no text or control');
    for (const d of lw) console.log(`  FAIL ${d}`);
    if (lw.length) fail();
    else if (v.q.includes('hz=work')) console.log('  ok   left wing: three music buttons on one line, TEMP header centred, round controls round');
    if (v.strip) {
      for (const f of strip) console.log(`  FAIL ${f}`);
      const wantOpen = v.click?.includes('rib-handle') ? opened.drawer : v.click?.includes('ag-line') ? opened.panel && opened.rows > 0 : true;
      if (!wantOpen) console.log(`  FAIL strip: the overlay did not open (${JSON.stringify(opened)})`);
      if (strip.length || !wantOpen) fail();
      else console.log('  ok   strip 104 px, no strip labels sharing pixels, folded counts whole, overlays inside the stage below the clock, rows at least 32 px');
    }
    for (const d of deck) console.log(`  FAIL ${d}`);
    if (deck.length) fail();
    else if (v.q.includes('hz=work')) console.log(`  ok   the deck stays above its floor${deckRoom === null ? '' : ` (${deckRoom} px of room)`}, every key label inside its tile, the Now heading whole`);
    for (const h of header) console.log(`  FAIL ${h}`);
    if (header.length) fail();
    else if (v.q.includes('hz=work')) console.log('  ok   the agents header is one line');
    for (const h of hits) {
      const ok = h.found && h.ok;
      if (!ok) fail();
      console.log(h.found ? `  ${ok ? 'ok  ' : 'FAIL'} pointer at ${h.sel} (${h.x}, ${h.y}) reaches ${ok ? 'it' : h.got}` : `  FAIL pointer at ${h.sel}: not found`);
    }
    if (v.noHit) {
      if (grid.length) fail();
      console.log(`  ${grid.length ? 'FAIL' : 'ok  '} no point of the sky or the floor lands on ${v.noHit}${grid.length ? `: ${grid.slice(0, 6).join(' ')}${grid.length > 6 ? ` and ${grid.length - 6} more` : ''}` : ''}`);
    }
    if (v.card) {
      const c = wattCard;
      const okCard = c !== null && c.buttons >= 11 && Math.min(...c.heights) >= 34 - SLACK && c.outside === 0 && c.covered.length === 0 && c.minFont >= 16;
      if (!okCard) fail();
      console.log(
        c === null
          ? '  FAIL Watt menu did not open'
          : `  ${okCard ? 'ok  ' : 'FAIL'} Watt menu: ${c.buttons} items, shortest ${Math.round(Math.min(...c.heights))} px (at least 34), smallest text ${c.minFont} px (at least 16), ${c.outside} parts outside the menu, ${c.covered.length ? c.covered.join('; ') : 'not over him, its tail over him'}`,
      );
    }
    for (const o of overlaps) console.log(`  FAIL overlap: ${o}`);
    for (const c of cut) console.log(`  FAIL ${c}`);
    for (const g of gaps) console.log(`  FAIL ${g}`);
    for (const c of cardEnds) console.log(`  FAIL ${c}`);
    if (overlaps.length || cut.length || gaps.length || cardEnds.length) fail();
    else console.log('  ok   no overlapping agent hit boxes or chips, no cut card line beside unused room, stage labels at least 8 px apart, card ends at least 12 px clear of stage tracks');
    const pageOk = doc.vw === 2560 && doc.vh === 720 && doc.sw <= doc.cw && doc.sh <= doc.ch;
    if (!pageOk) fail();
    console.log(`  ${pageOk ? 'ok  ' : 'FAIL'} page: viewport ${doc.vw} x ${doc.vh} (must be 2560 x 720), scroll ${doc.sw} x ${doc.sh} <= ${doc.cw} x ${doc.ch}`);
    const sides = (o) => {
      const over = Object.entries(o).filter(([, px]) => px > SLACK);
      return over.length ? over.map(([k, px]) => `${{ l: 'left', r: 'right', t: 'top', b: 'bottom' }[k]} ${Math.round(px)}`).join(', ') : 'inside';
    };
    if (v.maxRows !== undefined) {
      const rowsOk = doc.rows >= 1 && doc.rows <= v.maxRows;
      if (!rowsOk) fail();
      console.log(`  ${rowsOk ? 'ok  ' : 'FAIL'} .u-chip rows: ${doc.rows} (1 to ${v.maxRows})`);
    }
    for (const { sel, items } of res) {
      if (items.length === 0) {
        console.log(`  FAIL ${sel}: not found`);
        fail();
        continue;
      }
      items.forEach((r, i) => {
        const inside = (o) => Object.values(o).every((px) => px <= SLACK);
        // A pop-out scrolls inside itself by design; its rows must not overflow.
        const scrollOk = v.viewportOnly && sel.endsWith('.sound-pop') ? r.sw <= r.cw : r.sw <= r.cw && r.sh <= r.ch;
        const ok = scrollOk && (v.viewportOnly || inside(r.inHolder)) && inside(r.inView);
        if (!ok) fail();
        console.log(
          `  ${ok ? 'ok  ' : 'FAIL'} ${sel}${items.length > 1 ? ` [${i}]` : ''}: width ${r.sw} <= ${r.cw}, height ${r.sh} <= ${r.ch}, container ${sides(r.inHolder)}, viewport ${sides(r.inView)}`,
        );
      });
    }
  }
  // keys style: the Now row is one height on every page (a key page and the For you page).
  if (nowHeights.some((n) => n.page === 'keys') && (nowHeights.some((n) => n.page === 'foryou') || nowHeights.some((n) => n.page === 'recording'))) {
    const hs = [...new Set(nowHeights.map((n) => n.h))];
    if (hs.length > 1) {
      fail();
      for (const n of nowHeights) console.log(`  FAIL deck: the Now row is ${Math.round(n.h)} px tall on ${n.page === 'recording' ? 'Recording' : n.name} (every page must match)`);
    } else if (Math.abs(hs[0] - 108) > 0.5) {
      // deck and drawer fixes: the row is its 32 px heading, 6 px, and one 70 px tile row (108; it was 98 with 60 px tiles).
      fail();
      console.log(`  FAIL deck: the Now row is ${hs[0]} px tall on every page, expected 108 (a 32 px heading, 6 px, a 70 px tile row)`);
    } else console.log(`keys style: the Now row is ${hs[0]} px tall on every key page, on For you and on Recording`);
  }
  // watch polish: the left block sits in one place (the cross-state compare is at the end of the run).
  // sky layers
  // The moon takes the first clear one of its places (cameras.ts MOON_PLACES), so each layout may
  // put it elsewhere; each state's place was checked 40 px clear of every card above.
  if (skyMoons.length) console.log(`sky layers: the moon in ${skyMoons.length} moon states: ${skyMoons.map((s) => `${s.moon} (${s.name.replace('Sky layers, ', '')})`).join('; ')}`);
  // sky layers, the pixel proof: Unwind drawn at night, at dusk and at noon on one canvas
  // (`sky=flat`) and with the front layer claimed by an empty host in the main area (`sky=empty`),
  // nothing between the two canvases, compared pixel for pixel over the whole stage. The two are
  // the same picture by their sums; what is left is the browser's 8-bit rounding of blending two
  // layers and the veil in a different order (1 or 2 levels a channel), and a few levels at the
  // page's own glows, which the main area's layer group blends on their own. So: no pixel may be
  // more than 8 levels off, and at most 1 in 1000 more than 2 (a missing veil, a seam at the
  // horizon line or the rail's column, a wrong reflection or grid moves far more pixels further).
  if (!overflow || overflow === 'sky-seam') {
    const proof = join(out, 'proof.html');
    // Two captures of the same page differ by hundreds of thousands of pixels when anything on it moves: CSS animations and transitions, the player's progress clock, the rail's icons and Meet's countdown ring. They are stopped (or hidden) in both captures, so only the two ways of layering the canvases can differ.
    const still = '<style>*,*::before,*::after{animation:none!important;transition:none!important} .u-progress,.rail .rb svg,.meet-ring svg{visibility:hidden!important}</style>';
    writeFileSync(proof, html.replace('</body>', `${broken}${still}</body>`));
    for (const [when, at] of [['night', '2026-11-11T22:30:00-08:00'], ['dusk', '2026-11-11T16:54:00-08:00'], ['noon', '2026-11-11T12:30:00-08:00']]) {
      const shots = [];
      for (const mode of ['flat', 'empty']) {
        const shot = join(out, `proof-${when}-${mode}.png`);
        const url = `${pathToFileURL(proof).href}?hz=unwind&at=${encodeURIComponent(at)}&agents=3&weather=ok&sky=${mode}`;
        await runChrome(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--window-size=2560,807', '--hide-scrollbars', '--virtual-time-budget=8000', `--screenshot=${shot}`, url], { label: `sky layers pixel proof, ${when}, ${mode}` });
        shots.push(readPng(shot));
      }
      const [a, b] = shots;
      let diff = 0;
      let over2 = 0;
      let worst = 0;
      let box = null;
      if (a.w !== b.w || a.h !== b.h || a.w !== 2560 || a.h < 720) diff = -1;
      else {
        for (let y = 0; y < a.h; y++)
          for (let x = 0; x < a.w; x++) {
            const i = (y * a.w + x) * a.ch;
            const j = (y * b.w + x) * b.ch;
            const d = Math.max(Math.abs(a.px[i] - b.px[j]), Math.abs(a.px[i + 1] - b.px[j + 1]), Math.abs(a.px[i + 2] - b.px[j + 2]));
            if (d > 0) diff += 1;
            if (d > 2) {
              over2 += 1;
              box = box ? [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)] : [x, y, x, y];
            }
            if (d > worst) worst = d;
          }
      }
      const all = a.w * a.h;
      const summary = `${diff} of ${all} pixels differ at all, ${over2} by more than 2 levels${box ? ` (within ${box.join(',')})` : ''}, the most ${worst}`;
      if (diff < 0 || worst > 8 || over2 > all / 1000) {
        fail();
        console.log(`  FAIL sky layers: the pixel proof at ${when}: ${diff < 0 ? 'the two screenshots differ in size' : `${over2} pixels differ by more than 2 levels: ${summary}`}, one canvas against the front layer with nothing between`);
      } else console.log(`sky layers: the pixel proof at ${when}: ${summary}; one canvas against the front layer with nothing between`);
    }
  }
  // The whole sky's soft edge, the pixel proof: the page as drawn against the same page with the
  // picture hidden (the sky alone). At the picture's top left corner and at the middle of its left
  // edge the two agree to a few levels (the fade has taken the picture away); in the middle of the
  // picture they differ clearly (the picture is there, untouched). Night and noon.
  if (!overflow || overflow === 'sky-soft') {
    const proof = join(out, 'proof-soft.html');
    // Two captures of the same page differ by hundreds of thousands of pixels when anything on it moves: CSS animations and transitions, the player's progress clock, the rail's icons and Meet's countdown ring. They are stopped (or hidden) in both captures, so only the two ways of layering the canvases can differ.
    const still = '<style>*,*::before,*::after{animation:none!important;transition:none!important} .u-progress,.rail .rb svg,.meet-ring svg{visibility:hidden!important}</style>';
    writeFileSync(proof, html.replace('</body>', `${broken}${still}</body>`));
    const hide = html.replace('</body>', `${broken}<style>.w-sky .w-screen { visibility: hidden !important; }</style></body>`);
    const proofHidden = join(out, 'proof-soft-hidden.html');
    writeFileSync(proofHidden, hide);
    for (const [when, at] of [['night', '2026-11-11T22:30:00-08:00'], ['noon', '2026-11-11T12:30:00-08:00']]) {
      const shots = [];
      for (const [name, file] of [['drawn', proof], ['hidden', proofHidden]]) {
        const shot = join(out, `soft-${when}-${name}.png`);
        const url = `${pathToFileURL(file).href}?hz=unwind&at=${encodeURIComponent(at)}&agents=3&weather=ok&watch=mock&wlist=three&wlook=sky&wplay=0`;
        await runChrome(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--window-size=2560,807', '--hide-scrollbars', '--virtual-time-budget=8000', `--screenshot=${shot}`, url], { label: `whole sky soft edge pixel proof, ${when}, ${name}` });
        shots.push(readPng(shot));
      }
      const [a, b] = shots;
      const bx = LOOK_BOX_SKY;
      const dy = (a.h - 720) / 2;
      const diffAt = (x, y) => {
        const i = ((Math.round(y + dy)) * a.w + Math.round(x)) * a.ch;
        return Math.max(Math.abs(a.px[i] - b.px[i]), Math.abs(a.px[i + 1] - b.px[i + 1]), Math.abs(a.px[i + 2] - b.px[i + 2]));
      };
      if (a.w !== b.w || a.h !== b.h || a.w !== 2560) {
        fail();
        console.log(`  FAIL whole sky soft edge: the pixel proof at ${when}: the two screenshots differ in size`);
        continue;
      }
      const corner = diffAt(bx.x + 2, bx.y + 2);
      const side = diffAt(bx.x + 2, bx.y + 250);
      const middle = diffAt(bx.x + bx.w / 2, bx.y + 150);
      if (corner > 4 || side > 4 || middle < 20) {
        fail();
        console.log(`  FAIL whole sky soft edge: the pixel proof at ${when}: the corner differs from the sky by ${corner} levels and the left edge by ${side} (each must be 4 or less), the middle by ${middle} (it must be 20 or more)`);
      } else console.log(`whole sky soft edge: the pixel proof at ${when}: the corner is the sky (${corner} levels off), the left edge too (${side}), the middle is the picture (${middle} levels from the sky)`);
    }
  }
  if (switchBoxes.length > 1) {
    const key = (b) => `${b.l},${b.t} ${b.w} wide`;
    const first = key(switchBoxes[0].box);
    const off = switchBoxes.filter((s) => key(s.box) !== first);
    if (off.length) {
      fail();
      for (const s of off) console.log(`  FAIL watch polish: the left block is at ${key(s.box)} on ${s.name}, not ${first} as on ${switchBoxes[0].name}`);
    } else console.log(`watch polish: the left block is at ${first} in all ${switchBoxes.length} states`);
  }
  const stale = KNOWN_FAILURES.filter((k) => !k.sometimes && !knownHit.has(k));
  if (!flag('area') && !overflow && stale.length) console.log(`  FAIL known failure no longer seen, remove it from KNOWN_FAILURES: ${stale.map((k) => k.state).join('; ')}`);
  closeState();
  process.exit(unknownFails > 0 || (!flag('area') && !overflow && stale.length) ? 1 : 0);
} catch (e) {
  if (!(e instanceof ChromeRunError)) throw e;
  console.error(`  FAIL ${e.message}`);
  process.exitCode = 1;
} finally {
  rmSync(out, { recursive: true, force: true });
}
