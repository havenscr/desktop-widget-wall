// The state gallery: renders every screen of Wall 2 in many data states at 2560 by 720 and
// writes PNG stills plus one `index.html` (grouped by screen, with each state's name and URL)
// and `manifest.json` into `wall/.gallery/`. For design review: judge the product from the
// pictures. States come from URL knobs read by the development mocks
// (`src/bridge/devMocks/`, `gallery.ts` for the newer ones); a production build has none.
//
//   WALL_CHROME=/path/to/chrome npm --prefix wall run gallery
//   npm --prefix wall run gallery -- --only=work        (screens or state names containing this text)
//   npm --prefix wall run gallery -- --list             (print the states, render nothing)
//
// Builds a development bundle, inlines it into one HTML file, drives headless Chromium over
// the DevTools protocol in real time (animated parts need real frames) and waits for each
// screen to settle. Prints one line per state; exits non-zero if any state fails to render
// or throws a page error. Needs no dependency beyond Node 22+ (built-in WebSocket and fetch).

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { killTree, reapGroup, sweepGroup, trackGroup } from './lib/chrome-run.mjs';
import { loadAreasOrExit, validateRegistrations } from './areas/load.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, '.gallery');
const W = 2560;
const H = 720;
const SETTLE_MS = 2500;
const STATE_TIMEOUT_MS = 30_000;
const RESTARTED = 'browser restarted';
/** States whose elements must have a given computed opacity (an inactive look hides by opacity, which no page text can show). Keyed 'screen|state'. */
const OPACITY = {
  'unwind|listen active': { '.sp-card': 1, '.u-listen .u-transport': 1, '.u-listen-gear > *': 1, '.u-listen .u-np': 1 },
  'unwind|listen inactive': { '.sp-card': 0, '.u-listen .u-transport': 0, '.u-listen-gear > *': 0, '.u-listen .u-np': 0.5, '.u-listen .u-artist': 0.5, '.u-listen .u-art': 0.5 },
};

/** States whose Next up meeting line must not be squeezed: its box is at least `info` px wide and the big text fits or is ellipsized. Keyed 'screen|state'. */
const FIT = {
  'unwind|work layer up, Listen calendar not available': { info: 200 },
  'unwind|work layer up, Watch calendar not available': { info: 200 },
};

/** How long a state may take past SETTLE_MS for its expected text to appear (a busy machine). Never applies to text that must not be shown. */
const EXPECT_GRACE_MS = 8000;
const PARALLEL = 3;
const TZ = 'America/Los_Angeles';

/** Times of day (Pacific, November): the sky changes behind the text. */
const TIMES = {
  morning: '2026-11-11T07:30:00-08:00',
  noon: '2026-11-11T12:30:00-08:00',
  dusk: '2026-11-11T16:55:00-08:00',
  night: '2026-11-11T22:30:00-08:00',
};
const TYPICAL_AT = '2026-11-11T10:24:00-08:00';

/** Every knob at its emptiest: nothing to show anywhere. */
const SPARSE = 'agents=0&tasks=none&meet=none&home=quiet&moods=none&media=none&usage=none&box=none';
/** Every knob at the most the screen can be asked to hold. */
const HEAVY = 'long=1&agents=ask&tasks=heavy&meet=heavy&home=many&moods=six&media=long&usage=high&box=max&focus=long';

/**
 * [screen, state name, query]. `screen` is the group in the index. `hz` and `at` freeze the
 * clock and pick the camera; `screen=` opens Meet, Zen or Dream after that.
 */
const STATES = [];
const add = (screen, name, query, custom, click) => STATES.push({ screen, name, query, custom, click });
const PLACES = {
  work: { hz: 'work' },
  home: { hz: 'home' },
  unwind: { hz: 'unwind' },
  meet: { hz: 'work', screen: 'meet' },
  zen: { hz: 'unwind', screen: 'zen' },
  dimmed: { hz: 'unwind', screen: 'dream' },
};
const url = (place, at, extra = '') => {
  const p = PLACES[place];
  // Every state uses mocked weather (no network); a state that names its own weather keeps it.
  const wx = extra.includes('weather=') ? '' : '&weather=ok';
  return `hz=${p.hz}&at=${encodeURIComponent(at)}&clock=review${wx}${p.screen ? `&screen=${p.screen}` : ''}${extra ? `&${extra}` : ''}`;
};
// `custom`: the state sets a knob beyond the base address (the time of day alone is not one).
// `dimmed` is Zen after it has dimmed (the old Dream screen): listed under Zen as "dimmed" and "dimmed: ...".
const state = (place, name, extra, at = TYPICAL_AT) => {
  const dimmed = place === 'dimmed';
  add(dimmed ? 'zen' : place, dimmed ? (name === 'typical' && extra === '' && at === TYPICAL_AT ? 'dimmed' : `dimmed: ${name}`) : name, url(place, at, extra), extra !== '');
};

for (const place of Object.keys(PLACES)) {
  state(place, 'sparse', SPARSE);
  state(place, 'typical', '');
  state(place, 'heavy', HEAVY);
  for (const [t, at] of Object.entries(TIMES)) state(place, `typical, ${t}`, '', at);
}

// Work: layout rules that change, and each data source down on its own.
for (const n of ['2', '1']) state('work', `${n} agent lane${n === '1' ? '' : 's'}`, `agents=${n}`);
state('work', 'one agent waiting', 'agents=ask');
state('work', 'one chat with helpers working', 'agents=helpers');
state('work', 'long strings (fit check set)', 'long=1');
state('work', 'focus running, long title', 'focus=long');
state('work', 'music paused', 'media=paused');
// left wing: PC temperature, previous and next, the round focus ring, keyboard focus
state('work', 'left wing: playing with temps', '');
state('work', 'left wing: no pc temp', 'pctemp=none&box=stale');
state('work', 'left wing: long title', 'media=long');
state('work', 'left wing: focus running', 'focus=run');
state('work', 'left wing: focus done', 'focus=done');
add('work', 'left wing: keyboard focus on the ring', url('work', TYPICAL_AT, 'focus=done'), true, 'kbd:.focus-mini-ring');
add('work', 'left wing: keyboard focus on a button', url('work', TYPICAL_AT, 'focus=done'), true, 'kbd:.music-mini-btns .rd:nth-child(3)');
state('work', 'left wing: LLM no reading', 'box=none');
// The ridgelines rest in every other still (a review frame shows them at rest); these two have music driving them.
state('work', 'audio demo (lines follow the music)', 'audio=demo');
state('home', 'audio demo (lines follow the music)', 'audio=demo');
state('unwind', 'nine moods, long labels', HEAVY.replace('moods=six', 'moods=nine'));
state('work', 'tasks few', 'tasks=few');
state('work', 'tasks heavy (115 more)', 'tasks=heavy');
state('work', 'usage meters near full', 'usage=high');
state('work', 'usage meters fresh, old and reset', 'usage=old');
state('work', 'machine numbers at the limit', 'box=max');
state('work', 'box numbers stale', 'box=stale');
state('work', 'box offline', 'box=none');
for (const [name, extra] of [
  ['broken: helper not set up', 'agents=off'],
  ['broken: helper not answering', 'agents=down'],
  ['broken: helper numbers stale', 'agents=stale'],
  ['broken: task app not set up', 'tasks=off'],
  ['broken: task app down', 'tasks=down'],
  ['broken: calendar not set up', 'meet=off'],
  ['broken: calendar read fails', 'meet=failing'],
  ['broken: calendar signed out', 'meet=signedout'],
  ['broken: calendar partly stale', 'meet=partial'],
  ['broken: media unavailable', 'media=off'],
  ['broken: weather down', 'weather=down&agents=0'],
  ['broken: weather stale', 'weather=stale&agents=0'],
]) {
  // Work shows the weather card (and its status) in the centre only when no agent lane is using it.
  state('work', name, extra);
}

// Home: the network card's numbers, moods, chores.
// The numbers row needs three numbers; with one or two they go on the status line instead.
for (const n of ['1', '2', '3']) state('home', `network card, ${n} number${n === '1' ? '' : 's'}`, `net=${n}`);
state('home', 'network card, 4 numbers', 'net=4');
state('home', 'network card, quiet', 'home=quiet');
state('home', 'moods six', 'moods=six');
state('home', 'moods none', 'moods=none');
state('home', 'tasks heavy (115 more)', 'tasks=heavy');
state('home', 'tasks few', 'tasks=few');
// Sound: the five quick plays and three places in each data state; Sonos silent shows the
// fallback after its 2.5 second wait.
state('home', 'sound heavy: long names, many speakers', 'sonos=heavy&moods=many');
state('home', 'sound sparse: one routine, one speaker', 'sonos=sparse');
state('home', 'sound few: one matching routine plus More', 'sonos=few');
state('home', 'sound quiet: nothing playing', 'sonos=quiet');
state('home', 'sound down', 'sonos=down');
state('home', 'sound not set up', 'sonos=off');
state('home', 'sound silent (fallback after 2.5 seconds)', 'sonos=slow');
for (const [name, extra] of [
  ['broken: home app not set up', 'home=off'],
  ['broken: home app down', 'home=down'],
  ['broken: moods failing', 'moods=down'],
  ['broken: task app not set up', 'tasks=off'],
  ['broken: task app down', 'tasks=down'],
  ['broken: weather down', 'weather=down'],
  ['broken: weather stale', 'weather=stale'],
]) {
  state('home', name, extra);
}
state('home', 'morning camera', '', TIMES.morning);
state('home', 'morning camera, sparse', SPARSE, TIMES.morning);
// home round two: the shield card and its drawer, the house line, mood pages, five chores,
// Sound's now playing. `desk=absent` is today's Home (the home app's desk routes not live).
state('home', 'quiet', 'desk=typical&alerts=0&chores=many');
state('home', 'six alerts', 'desk=typical&alerts=6');
add('home', 'shield drawer', url('home', TYPICAL_AT, 'desk=typical&alerts=6'), true, '.panel.network.shield');
state('home', 'twenty alerts', 'desk=typical&alerts=20');
state('home', 'desk absent', 'desk=absent');
state('home', 'desk stale', 'desk=stale&alerts=1');
state('home', 'house line', 'desk=typical&rooms=8');
state('home', 'seven moods', 'moods=7');
add('home', 'moods slid', url('home', TYPICAL_AT, 'moods=7'), true, '.mood-more');
state('home', 'moods with scenes', 'moods=scenes');
add('home', 'moods with scenes slid', url('home', TYPICAL_AT, 'moods=scenes'), true, '.mood-more');
state('home', 'chores five', 'desk=typical&alerts=0&chores=many');
state('home', 'chores with alerts', 'desk=typical&alerts=6&chores=many');
state('home', 'sound playing on a speaker', 'spotifyplay=speaker');
state('home', 'sound nothing playing', 'sonos=quiet');
add('home', 'shield drawer, stale read', url('home', TYPICAL_AT, 'desk=stale&alerts=6'), true, '.panel.network.shield');
add('home', 'shield drawer, plain http address', url('home', TYPICAL_AT, 'desk=typical&alerts=6&desktoken=lan'), true, '.panel.network.shield');
// end home round two

// The network alarm outside Home: the rail dot and one chip on Work and Unwind, never from a down source.
state('work', 'network alarm: rail dot and chip', 'net=4');
add('unwind', 'network alarm: button in the status marks', url('unwind', TYPICAL_AT, 'net=4'), true, 'hover:.u-cap-net');
state('work', 'network alarm: home app down, nothing shown', 'home=down');
// A task tick waits five seconds with Undo (the still is taken just after the click).
add('work', 'task ticked: Done with Undo', url('work', TYPICAL_AT, 'tasks=few'), true, '.tasks .task-check');
add('home', 'chore ticked: Done with Undo', url('home', TYPICAL_AT, 'tasks=few'), true, '.chores .ck');
// Focus shown once: the centre's Focus card, and no small Focus row in the left wing.
state('work', 'focus shown once (no agents)', 'agents=0&focus=long');
// The key deck: the built-in sets, twelve pages, labels without their group name, a set not in front.
state('work', 'deck: library sets, VS Code held', 'keys=library&hold=lib-vscode');
state('work', 'deck: library set whose app is not in front', 'keys=library&hold=lib-excel');
state('work', 'deck: longest labels pinned', 'keys=library&pins=long');
// The key picker open with the whole library: down to just above the timeline, over the mountains.
add('work', 'deck: key picker open, whole library', url('work', TYPICAL_AT, 'keys=library&pins=three'), true, '.add-key');
// deck pins and stretch: sparse pin rows, sparse Now rows, Add, picker and both key menus.
state('work', 'deck pins: one pin and Add', 'keys=one&hold=one&pins=one');
state('work', 'deck pins: three pins and Add', 'keys=three&hold=three&pins=three');
state('work', 'deck stretch: two Now keys', 'keys=two&hold=two&pins=three');
add('work', 'deck pins: Add hovered', url('work', TYPICAL_AT, 'keys=three&hold=three&pins=three'), true, 'hover:.add-key');
add('work', 'deck pins: picker opened by Add', url('work', TYPICAL_AT, 'keys=three&hold=three&pins=three'), true, '.add-key');
add('work', 'deck pins: pinned key hovered, nothing on it', url('work', TYPICAL_AT, 'keys=three&hold=three&pins=three'), true, 'hover:.pinned .key-tile');
add('work', 'deck pins: pinned key menu', url('work', TYPICAL_AT, 'keys=three&hold=three&pins=three'), true, 'ctx:.pinned .key-tile');
add('work', 'deck pins: Now key menu', url('work', TYPICAL_AT, 'keys=library&hold=lib-vscode&pins=three'), true, 'ctx:.keys .key-tile');
// Watt: his menu (a right-click on him) on each place, at night (tricks wait while he sleeps), and set
// down far from his old walk (`wattspot`, his stored spot), Unwind on both stretches and on Watch.
add('work', 'Watt: menu open', url('work', TYPICAL_AT, 'meet=none'), true, 'ctx:.watt-hit');
add('home', 'Watt: menu open', url('home', TYPICAL_AT, 'moods=five'), true, 'ctx:.watt-hit');
add('unwind', 'Watt: menu open', url('unwind', TYPICAL_AT, ''), true, 'ctx:.watt-hit');
add('unwind', 'Watt: menu at night, tricks wait', url('unwind', TIMES.night, ''), true, 'ctx:.watt-hit');
add('work', 'Watt: menu open, agent waiting (mark beside him)', url('work', TYPICAL_AT, 'agents=ask&meet=none'), true, 'ctx:.watt-hit');
state('work', 'Watt: set down far right', 'wattspot=2300');
state('work', 'Watt: set down far left', 'wattspot=200');
state('home', 'Watt: set down left of the moods', 'wattspot=400');
state('meet', 'Watt: set down under Accounts', 'wattspot=2200');
state('unwind', 'Watt: set down past the transport row', 'wattspot=1700');
state('unwind', 'Watt: set down left by the clock', 'wattspot=180');
// The leave banner in Home's band above the ribbon: he steps aside to the free ground.
add('home', 'Watt: leave banner, he steps aside', url('home', TYPICAL_AT, 'leave=12'), true);
// While the wall records he sits quietly where he is (the recording chip says why).
add('work', 'Watt: recording, he sits quietly', url('work', TYPICAL_AT, 'rec=1&meet=none'), true);
state('unwind', 'Watt: on Watch, kept off the video', 'wattspot=1700&watch=mock&wlist=three&wlook=feather&wplay=0', TIMES.night);
// The agents header with twelve sessions, two waiting and an alarm: one line.
state('work', 'agents header: twelve sessions, two waiting, an alarm', 'agents=12ask');
// The calm strip (Work): overlapping meetings folded into one chip, one agents line, the Day
// drawer from the handle, and the Agents today panel with its day picker.
state('work', 'bottom: overlaps and twelve', 'meet=overlap&agents=12ask');
state('work', 'bottom: normal', '');
add('work', 'bottom: overlap hover', url('work', TYPICAL_AT, 'meet=overlap&agents=3'), true, 'hover:.rib .ev.fold');
add('work', 'bottom: day drawer', url('work', TYPICAL_AT, 'meet=overlap&agents=12ask'), true, '.rib-handle');
add('work', 'bottom: helpers working in day drawer', url('work', TYPICAL_AT, 'agents=helpers'), true, '.rib-handle');
add('work', 'agents today: today', url('work', TYPICAL_AT, 'agents=7ask&days=typical'), true, '.rib .ag-line');
add('work', 'agents today: helpers working', url('work', TYPICAL_AT, 'agents=helpers&days=typical'), true, '.rib .ag-line');
add('work', 'agents today: yesterday', url('work', TYPICAL_AT, 'agents=7ask&days=typical'), true, '.rib .ag-line >> .at-seg button:nth-child(2)');
add('work', 'agents today: heavy day', url('work', TYPICAL_AT, 'agents=12&days=heavy&long=1'), true, '.rib .ag-line >> .at-seg button:nth-child(2)');
add('work', 'agents today: empty day', url('work', TYPICAL_AT, 'agents=3&days=empty'), true, '.rib .ag-line >> .at-seg button:nth-child(2)');
add('work', 'agents today: record absent', url('work', TYPICAL_AT, 'agents=3&days=absent'), true, '.rib .ag-line');
add('work', 'agents today: helper down', url('work', TYPICAL_AT, 'agents=12staleask&days=down'), true, '.rib .ag-line');

// Timeline rows that say they are empty (only when that is known).
state('work', 'timeline: no meetings today', 'meet=none');
state('dimmed', 'one agent waiting', 'agents=ask', TIMES.night);
state('dimmed', 'broken: calendar not available', 'meet=down', TIMES.night);
state('work', 'timeline: calendar not available', 'meet=signedout');
state('work', 'timeline: both accounts failing', 'meet=down');
state('work', 'timeline: one account failing', 'meet=mixed');
state('work', 'timeline: no agent activity yet', 'agents=0&tasks=none&meet=none&day=empty');
state('home', 'timeline: nothing scheduled at home', 'tasks=none');

// Unwind: the status marks, now playing, calendar tomorrow, the room card.
// The status marks (the capsule's card shows the sentences on hover).
const marks = (name, extra, click) => add('unwind', `status marks, ${name}`, url('unwind', TYPICAL_AT, extra), true, click);
marks('nothing waiting', 'agents=3', 'hover:.u-cap-work');
marks('sessions waiting', 'agents=ask');
marks('none running', 'agents=0', 'hover:.u-cap-work');
marks('helper not set up', 'agents=off', 'hover:.u-cap-work');
marks('focus on', 'focus=long', 'hover:.u-cap-work');
state('unwind', 'listen active', 'ltab=listen&lctl=shown', TIMES.night);
state('unwind', 'listen inactive', 'ltab=listen&lctl=rest', TIMES.night);
// The work layer (thin day line at rest; the full timeline while the pointer is on Unwind).
state('unwind', 'work layer at rest, Listen', 'ltab=listen&lctl=shown&meet=heavy', TIMES.night);
add('unwind', 'work layer up, Listen', url('unwind', TIMES.night, 'ltab=listen&lctl=shown&meet=heavy'), true, 'hover:.u-foot');
state('unwind', 'work layer at rest, Watch', 'watch=mock&wlist=three&wlook=drivein&wplay=0&meet=heavy', TIMES.night);
add('unwind', 'work layer up, Watch', url('unwind', TIMES.night, 'watch=mock&wlist=three&wlook=drivein&wplay=0&meet=heavy&keys=three&hold=three&pins=three'), true, 'hover:.u-foot');
add('unwind', 'work layer up, Watch calendar not available', url('unwind', TIMES.night, 'watch=mock&wlist=three&wlook=drivein&wplay=0&meet=signedout&keys=three&hold=three&pins=three'), true, 'hover:.u-foot');
add('unwind', 'work layer up, Listen calendar not available', url('unwind', TIMES.night, 'ltab=listen&lctl=shown&meet=signedout'), true, 'hover:.u-foot');
add('unwind', 'work layer up, Watch five keys', url('unwind', TIMES.night, 'watch=mock&wlist=three&wlook=drivein&wplay=0&meet=heavy&keys=three&hold=three&pins=long'), true, 'hover:.u-foot');
add('unwind', 'work layer up, Watch one key', url('unwind', TIMES.night, 'watch=mock&wlist=three&wlook=drivein&wplay=0&meet=heavy&keys=three&hold=three&pins=one'), true, 'hover:.u-foot');
add('unwind', 'work layer up, Watch list grown', url('unwind', TIMES.night, 'watch=mock&wlist=three&wlook=drivein&wplay=0&meet=heavy&keys=three&hold=three&pins=three'), true, 'hover:.u-foot >> hover:.w-card');
add('unwind', 'work layer up, Listen card grown', url('unwind', TIMES.night, 'ltab=listen&lctl=shown&meet=heavy&audio=demo'), true, 'hover:.u-foot >> grow');
state('unwind', 'music paused', 'media=paused');
state('unwind', 'long track and artist', 'media=long');
state('unwind', 'audio demo (levels moving)', 'audio=demo');
// lines controls: every type on Listen (chosen by the state, not left to the default tab) and under
// the drive-in look with a video showing, calm and wild for the mountains and for a new type, both
// rest looks, the sheet's Lines side, and Work and Home keeping a new type calm.
for (const type of ['mountains', 'bars', 'ribbon', 'sparks', 'skyline']) {
  state('unwind', `lines: ${type} on Listen`, `ltab=listen&audio=demo&lines=${type}`, TIMES.night);
  state('unwind', `lines: ${type} under the drive-in`, `watch=mock&wlist=three&wlook=drivein&wplay=0&audio=demo&lines=${type}`, TIMES.night);
}
state('unwind', 'lines: calm', 'ltab=listen&audio=demo&lines=mountains&lively=22&smooth=72&lheight=60', TIMES.night);
state('unwind', 'lines: wild', 'ltab=listen&audio=demo&lines=mountains&lively=88&smooth=28&lheight=180', TIMES.night);
state('unwind', 'lines: bars calm', 'ltab=listen&audio=demo&lines=bars&lively=22&smooth=72&lheight=60', TIMES.night);
state('unwind', 'lines: bars wild', 'ltab=listen&audio=demo&lines=bars&lively=88&smooth=28&lheight=180', TIMES.night);
state('unwind', 'lines: flat at rest', 'ltab=listen&lines=ribbon&lrest=flat', TIMES.night);
state('unwind', 'lines: mountains flat at rest', 'ltab=listen&lines=mountains&lrest=flat', TIMES.night);
state('unwind', 'lines: ridge and levels at rest', 'ltab=listen&lines=ribbon&lrest=ridgelevels', TIMES.night);
state('unwind', 'lines sheet: the Lines side from Listen', 'watch=mock&wlist=none&wtab=listen&wsheet=one&lines=bars&audio=demo', TIMES.night);
state('work', 'lines: bars stay calm', 'audio=demo&lines=bars');
state('home', 'lines: skyline stays calm', 'audio=demo&lines=skyline');
for (const [name, extra] of [
  ['broken: media unavailable', 'media=off'],
  ['broken: calendar not set up', 'meet=off'],
  ['broken: calendar read fails', 'meet=failing'],
  ['broken: task app down', 'tasks=down'],
  ['broken: weather down', 'weather=down'],
]) {
  state('unwind', name, extra);
}

// Unwind, Watch tab (`?watch=mock` draws a poster where the player frame goes): the list
// empty, three and 24 saved; each look playing; the settings sheet both ways; Listen with plain audio (no video icon).
const WM = 'watch=mock';
state('unwind', 'watch: nothing saved', `${WM}&wlist=none`, TIMES.night);
state('unwind', 'watch: three saved, nothing on', `${WM}&wlist=three`, TIMES.night);
state('unwind', 'watch: feathered, video playing', `${WM}&wlist=three&wlook=feather&wplay=0`, TIMES.night);
state('unwind', 'watch: drive-in, Twitch playing', `${WM}&wlist=three&wlook=drivein&wplay=2`, TIMES.night);
state('unwind', 'watch: 24 saved, drive-in, long label', `${WM}&wlist=many&wlook=drivein&wplay=3`, TIMES.night);
state('unwind', 'watch: feathered at noon', `${WM}&wlist=three&wlook=feather&wplay=1`, TIMES.noon);
state('unwind', 'watch: settings, one look', `${WM}&wlist=three&wlook=drivein&wplay=0&wsheet=one`, TIMES.night);
state('unwind', 'watch: settings, a look per kind', `${WM}&wlist=many&wplay=2&wsheet=kind`, TIMES.night);
state('unwind', 'watch: listen, plain audio with videos saved', `${WM}&wlist=three&wtab=listen`, TIMES.night);
state('unwind', 'watch: sparse data, three saved', `${SPARSE}&${WM}&wlist=three&wlook=feather&wplay=0`, TIMES.night);
// Part 2a: the whole sky and the sun, at night and at noon, with 24 saved, and in the sheet.
state('unwind', 'watch: whole sky, video playing', `${WM}&wlist=three&wlook=sky&wplay=0`, TIMES.night);
state('unwind', 'watch: whole sky, bright test picture at noon', `${WM}&wlist=three&wlook=sky&wplay=0&wposter=bright`, TIMES.noon);
state('unwind', 'watch: whole sky at noon', `${WM}&wlist=three&wlook=sky&wplay=1`, TIMES.noon);
state('unwind', 'watch: whole sky, 24 saved, long label', `${WM}&wlist=many&wlook=sky&wplay=3`, TIMES.night);
state('unwind', 'watch: sun, video playing', `${WM}&wlist=three&wlook=sun&wplay=0`, TIMES.night);
state('unwind', 'watch: sun at noon', `${WM}&wlist=three&wlook=sun&wplay=1`, TIMES.noon);
state('unwind', 'watch: sun at dusk', `${WM}&wlist=three&wlook=sun&wplay=0`, TIMES.dusk);
state('unwind', 'watch: whole sky at dusk', `${WM}&wlist=three&wlook=sky&wplay=0`, TIMES.dusk);
state('unwind', 'watch: sun, 24 saved, Twitch', `${WM}&wlist=many&wlook=sun&wplay=2`, TIMES.night);
state('unwind', 'watch: settings, four looks, whole sky chosen', `${WM}&wlist=three&wlook=sky&wplay=0&wsheet=one`, TIMES.night);
state('unwind', 'watch: settings, four looks per kind', `${WM}&wlist=many&wlook=sun&wplay=0&wsheet=kind`, TIMES.night);
// watch polish: the wall's own control row (the gear its last button) in every look, with a mock
// player (`wstate`): a single video, a playlist, paused, autoplay refused, Twitch, nothing reported.
state('unwind', 'watch polish: drive-in, single video', `${WM}&wlist=three&wlook=drivein&wplay=0`, TIMES.night);
state('unwind', 'watch polish: drive-in at noon', `${WM}&wlist=three&wlook=drivein&wplay=0`, TIMES.noon);
state('unwind', 'watch polish: drive-in, paused', `${WM}&wlist=three&wlook=drivein&wplay=0&wstate=paused`, TIMES.night);
state('unwind', 'watch polish: feathered, playlist', `${WM}&wlist=many&wlook=feather&wplay=3`, TIMES.night);
state('unwind', 'watch polish: feathered, autoplay refused', `${WM}&wlist=three&wlook=feather&wplay=0&wstate=refused`, TIMES.night);
state('unwind', 'watch polish: whole sky, playlist', `${WM}&wlist=many&wlook=sky&wplay=3`, TIMES.night);
state('unwind', 'watch polish: whole sky, Twitch', `${WM}&wlist=three&wlook=sky&wplay=2`, TIMES.night);
state('unwind', 'watch polish: sun, playlist', `${WM}&wlist=many&wlook=sun&wplay=3`, TIMES.night);
state('unwind', 'watch polish: sun, nothing reported yet', `${WM}&wlist=three&wlook=sun&wplay=0&wstate=silent`, TIMES.night);
state('unwind', 'watch polish: whole sky, autoplay refused', `${WM}&wlist=three&wlook=sky&wplay=0&wstate=refused`, TIMES.night);
state('unwind', 'watch polish: Twitch not started hint, drive-in', `${WM}&wlist=three&wlook=drivein&wplay=2&wstate=refused`, TIMES.night);
state('unwind', 'watch polish: leave banner over the drive-in', `${WM}&wlist=three&wlook=drivein&wplay=0&leave=12`, TIMES.night);
state('unwind', 'watch polish: nothing on, whole sky chosen', `${WM}&wlist=three&wlook=sky`, TIMES.night);
// watt drive-in: Watt in his seat left of the drive-in screen, watching (night, noon, paused, 24
// saved with a long label), and set down by the owner during the show (`drag:` carries him there):
// he stays where he lands and watches from there.
const DI = `${WM}&wlist=three&wlook=drivein&wplay=0`;
state('unwind', 'Watt: drive-in, seated', DI, TIMES.night);
state('unwind', 'Watt: drive-in at noon', DI, TIMES.noon);
state('unwind', 'Watt: drive-in, paused', `${DI}&wstate=paused`, TIMES.night);
state('unwind', 'Watt: drive-in, autoplay refused, the marquee waiting (he is not at the show)', `${DI}&wstate=refused`, TIMES.night);
state('unwind', 'Watt: drive-in, 24 saved, long label', `${WM}&wlist=many&wlook=drivein&wplay=3`, TIMES.night);
add('unwind', 'Watt: drive-in, set down during the show', url('unwind', TIMES.night, DI), true, 'drag:.watt-hit-part@240,380');
// end watt drive-in
// watch behaviour: the controls faded (5A) in each look, shown, paused, with a notice; and Work with a
// video playing out of sight (the rail's playing mark on Unwind).
state('unwind', 'watch behaviour: feathered, controls hidden', `${WM}&wlist=three&wlook=feather&wplay=0&wctl=rest`, TIMES.night);
state('unwind', 'watch behaviour: whole sky, controls hidden', `${WM}&wlist=three&wlook=sky&wplay=0&wctl=rest`, TIMES.night);
state('unwind', 'watch behaviour: sun, controls hidden', `${WM}&wlist=three&wlook=sun&wplay=0&wctl=rest`, TIMES.night);
state('unwind', 'watch behaviour: drive-in, controls hidden', `${WM}&wlist=three&wlook=drivein&wplay=0&wctl=rest`, TIMES.night);
state('unwind', 'watch behaviour: drive-in, controls shown', `${WM}&wlist=three&wlook=drivein&wplay=0`, TIMES.night);
state('unwind', 'watch behaviour: drive-in, paused, controls stay', `${WM}&wlist=three&wlook=drivein&wplay=0&wstate=paused&wctl=rest`, TIMES.night);
state('unwind', 'watch behaviour: feathered, click notice, controls stay', `${WM}&wlist=three&wlook=feather&wplay=0&wstate=refused&wctl=rest`, TIMES.night);
state('work', 'watch behaviour: a video playing elsewhere', `${WM}&wlist=three&wlook=drivein&wplay=0&wplace=work`, TIMES.night);
// sky layers: the video behind the land (the horizon's front canvas) in the whole sky and the sun at
// night and at noon, the drive-in and feathered looks at night with no moon behind them, and the
// moon in its open-sky place on Listen (playing and with nothing playing) and on Watch with nothing on.
state('unwind', 'sky layers: whole sky at night', `${WM}&wlist=three&wlook=sky&wplay=0`, TIMES.night);
state('unwind', 'sky layers: whole sky at noon', `${WM}&wlist=three&wlook=sky&wplay=1`, TIMES.noon);
// The whole sky's soft edge: the picture's top, left and right edges fade into the sky.
state('unwind', 'soft edge: whole sky at night', `${WM}&wlist=three&wlook=sky&wplay=0`, TIMES.night);
state('unwind', 'soft edge: whole sky at noon', `${WM}&wlist=three&wlook=sky&wplay=1`, TIMES.noon);
state('unwind', 'soft edge: whole sky, autoplay refused', `${WM}&wlist=three&wlook=sky&wplay=0&wstate=refused`, TIMES.night);
state('unwind', 'sky layers: the sun at night', `${WM}&wlist=three&wlook=sun&wplay=0`, TIMES.night);
state('unwind', 'sky layers: the sun at noon', `${WM}&wlist=three&wlook=sun&wplay=1`, TIMES.noon);
state('unwind', 'sky layers: drive-in at night, no moon', `${WM}&wlist=three&wlook=drivein&wplay=2`, TIMES.night);
state('unwind', 'sky layers: feathered at night, no moon', `${WM}&wlist=three&wlook=feather&wplay=0`, TIMES.night);
state('unwind', 'sky layers: Listen at night, the moon in open sky', 'weather=ok', TIMES.night);
state('unwind', 'sky layers: Listen at night, nothing playing, the moon in open sky', 'weather=ok&media=none', TIMES.night);
state('unwind', 'sky layers: Watch, nothing on, at night, the moon in open sky', `${WM}&wlist=three&wlook=feather`, TIMES.night);

// tower and hologram: the drive-in's Screen tower frame (playing, paused, nothing on, night and noon),
// the Hologram look (night and noon, playing and paused),
// and the settings sheet with five tiles in both of its modes (mock poster only, never a real video).
const TH = 'tower and hologram:';
state('unwind', `${TH} tower at night, playing`, `${WM}&wlist=three&wlook=drivein&wplay=0`, TIMES.night);
state('unwind', `${TH} tower at noon, playing`, `${WM}&wlist=three&wlook=drivein&wplay=0`, TIMES.noon);
state('unwind', `${TH} tower at night, paused`, `${WM}&wlist=three&wlook=drivein&wplay=0&wstate=paused`, TIMES.night);
state('unwind', `${TH} tower at noon, paused`, `${WM}&wlist=three&wlook=drivein&wplay=0&wstate=paused`, TIMES.noon);
state('unwind', `${TH} tower at night, autoplay refused`, `${WM}&wlist=three&wlook=drivein&wplay=0&wstate=refused`, TIMES.night);
state('unwind', `${TH} tower at night, nothing on`, `${WM}&wlist=three&wlook=drivein`, TIMES.night);
state('unwind', `${TH} tower at noon, nothing on`, `${WM}&wlist=three&wlook=drivein`, TIMES.noon);
state('unwind', `${TH} tower at night, 24 saved, long label`, `${WM}&wlist=many&wlook=drivein&wplay=3`, TIMES.night);
state('unwind', `${TH} hologram at night, playing`, `${WM}&wlist=three&wlook=holo&wplay=0`, TIMES.night);
state('unwind', `${TH} hologram at noon, playing`, `${WM}&wlist=three&wlook=holo&wplay=0`, TIMES.noon);
state('unwind', `${TH} hologram at night, paused`, `${WM}&wlist=three&wlook=holo&wplay=0&wstate=paused`, TIMES.night);
state('unwind', `${TH} hologram at noon, paused`, `${WM}&wlist=three&wlook=holo&wplay=0&wstate=paused`, TIMES.noon);
state('unwind', `${TH} hologram at night, 24 saved, long label`, `${WM}&wlist=many&wlook=holo&wplay=3`, TIMES.night);
state('unwind', `${TH} hologram, autoplay refused`, `${WM}&wlist=three&wlook=holo&wplay=0&wstate=refused`, TIMES.night);
// The left block without the Look switch: the play row with the gear at its end, shown in each of the five looks and
// at rest (the controls faded, only the title) in the drive-in, the whole sky and the Hologram, plus nothing on.
for (const id of ['feather', 'sky', 'sun', 'drivein', 'holo']) state('unwind', `watch block: shown, ${id}`, `${WM}&wlist=three&wlook=${id}&wplay=0`, TIMES.night);
for (const id of ['drivein', 'sky', 'holo']) state('unwind', `watch block: at rest, ${id}`, `${WM}&wlist=three&wlook=${id}&wplay=0&wctl=rest`, TIMES.night);
// The position bar's fill and marker near the start and near the end (the marker stays inside the bar).
state('unwind', 'watch block: position near the start, whole sky', `${WM}&wlist=three&wlook=sky&wplay=0&wstate=start`, TIMES.night);
state('unwind', 'watch block: position near the end, whole sky', `${WM}&wlist=three&wlook=sky&wplay=0&wstate=end`, TIMES.night);
state('unwind', 'watch block: position near the end, drive-in', `${WM}&wlist=three&wlook=drivein&wplay=0&wstate=end`, TIMES.night);
for (const id of ['drivein', 'sky', 'holo']) state('unwind', `watch block: nothing on, ${id}`, `${WM}&wlist=three&wlook=${id}`, TIMES.night);
state('unwind', `${TH} settings, five tiles, Hologram chosen`, `${WM}&wlist=three&wlook=holo&wplay=0&wsheet=one`, TIMES.night);
state('unwind', `${TH} settings, five looks per kind`, `${WM}&wlist=many&wlook=holo&wplay=0&wsheet=kind`, TIMES.night);

// The Tools drawer: opened on load (`tools=1`), over each place and in its hard states.
state('work', 'tools: open', 'tools=1');
state('work', 'tools: ringed accounts', 'tools=accounts');
state('work', 'tools: account signed out', 'meet=signedout&tools=1');
state('work', 'tools: sources failing', 'agents=down&weather=stale&tools=1');
// The Location group: the starting place, then a search with answers, with none, and failed.
state('work', 'tools: location default', 'tools=location');
state('work', 'tools: location search results', 'tools=location&placesearch=results');
state('work', 'tools: location no results', 'tools=location&placesearch=none');
state('work', 'tools: location search failed', 'tools=location&placesearch=failed');
state('work', 'tools: place names', 'tools=lights');
state('work', 'tools: keys refused', 'keys=refused&tools=health');
state('work', 'tools: no keys file', 'source=default&tools=health');
state('work', 'tools: Spotify not set up', 'spotify=off&tools=1');
add('work', 'tools: calendar sign-in fault', url('work', TYPICAL_AT, 'meet=signin-fault&tools=1'), true, '.tools-list[aria-label="Accounts"] .tools-row:nth-child(2) button');
add('work', 'tools: Sources weather failure hover', url('work', TYPICAL_AT, 'weather=stale&tools=health'), true, 'hover:.tools-src[data-source="weather"]');
state('work', 'tools: Spotify saved sign-in unreadable', 'spotify=statusfail&tools=1');
// The YouTube row in Accounts: each state it can show, and the Set up form open from Set up and from Change setup.
const YT_ROW = '.tools-list[aria-label="Accounts"] [data-account="youtube"]';
state('work', 'tools: YouTube not set up', 'youtube=off&tools=1');
add('work', 'tools: YouTube setup form open', url('work', TYPICAL_AT, 'youtube=off&tools=1'), true, `${YT_ROW} .tools-btn`);
state('work', 'tools: YouTube signed out', 'youtube=out&tools=1');
add('work', 'tools: YouTube change setup form open', url('work', TYPICAL_AT, 'youtube=out&tools=1'), true, `${YT_ROW} .tools-btn.ico`);
add('work', 'tools: YouTube waiting for the browser', url('work', TYPICAL_AT, 'youtube=waiting&tools=1'), true, `${YT_ROW} .tools-btn.cy`);
state('work', 'tools: YouTube signed in', 'youtube=in&tools=1');
state('work', 'tools: YouTube setup broken', 'youtube=broken&tools=1');
state('work', 'tools: YouTube sign in again', 'youtube=again&tools=1');
state('work', 'tools: YouTube could not check', 'youtube=down&tools=1');
state('work', 'tools: YouTube signed in, setup missing', 'youtube=missing&tools=1');
state('work', 'tools: YouTube setup unreadable', 'youtube=unreadable&tools=1');
state('work', 'tools: YouTube waiting after a reload', 'youtube=reloaded&tools=1');
add('work', 'tools: YouTube refused setup, form open', url('work', TYPICAL_AT, 'youtube=brokenout&tools=1'), true, `${YT_ROW} .tools-btn`);
add('work', 'tools: YouTube sign-in refused note', url('work', TYPICAL_AT, 'youtube=refuse&tools=1'), true, `${YT_ROW} .tools-btn.cy`);
state('home', 'tools: open', 'tools=1');
state('unwind', 'tools: open', 'tools=1');
state('meet', 'tools: open', 'tools=1');

// Meet: the day's meetings.
state('meet', 'both accounts ok', 'meet=bothok');
state('meet', 'one meeting', 'meet=one');
state('meet', 'broken: one account stale', 'meet=partial');
for (const [name, extra] of [
  ['broken: both accounts failing', 'meet=down'],
  ['broken: one account failing', 'meet=mixed'],
  ['broken: calendar not set up', 'meet=off'],
  ['broken: calendar read fails', 'meet=failing'],
  ['broken: calendar signed out', 'meet=signedout'],
]) {
  state('meet', name, extra);
}

// Zen: the focus ring, and the dimmed view it falls into.
state('zen', 'focus running, long title', 'focus=long');
// Zen in the evening with the dim hint, and late at night but not yet quiet (so still bright).
state('zen', 'evening hint', '', '2026-11-11T20:15:00-08:00');
state('zen', 'late, not yet quiet', '', '2026-11-11T23:40:00-08:00');
// Zen on the ridge: the start screen is the plain state above. A Breath session running (the lines swell with the breath,
// the audio demo knob only keeps the frame loop moving), the box pattern chosen, and Dream after its fade to black.
const START = '.zbtn.go';
add('zen', 'breath running', url('zen', TYPICAL_AT, 'audio=demo'), true, START);
add('zen', 'breath running, box pattern', url('zen', TYPICAL_AT, 'audio=demo'), true, ['[role="radiogroup"][aria-label="Breathing pattern"] [role="radio"]:nth-child(2)', START]);
add('zen', 'dimmed: after the fade', url('dimmed', TYPICAL_AT, 'dreamage=70'), true);
// Summit: the mode row with Summit picked, then a focus session at 0, 50 and 95 percent with three finished sessions today
// (`summit` and `lights` seed the focus timer in a development build). The lantern walks the ridge up to The Brothers.
const SUMMIT = '[role="radiogroup"][aria-label="Mode"] [role="radio"]:nth-child(3)';
add('zen', 'mode chips: Summit', url('zen', TYPICAL_AT, ''), true, SUMMIT);
add('zen', 'summit: 0 percent', url('zen', TYPICAL_AT, 'summit=0&lights=3'), true, SUMMIT);
add('zen', 'summit: 50 percent', url('zen', TYPICAL_AT, 'summit=50&lights=3'), true, SUMMIT);
add('zen', 'summit: 95 percent', url('zen', TYPICAL_AT, 'summit=95&lights=3'), true, SUMMIT);
// The End session button sits above Leave while a session runs.
add('zen', 'summit: End session button', url('zen', TYPICAL_AT, 'summit=50&lights=3'), true, [SUMMIT, 'is:.zen-br .zend']);
// Sundown: the mode chip row on the start screen with Sundown picked, then a session at the start, the middle and the end
// (`sundownage` starts the session that many seconds in, in a development build). The sky runs golden hour to night.
const SUNDOWN = '[role="radiogroup"][aria-label="Mode"] [role="radio"]:nth-child(2)';
add('zen', 'mode chips: Breath', url('zen', TYPICAL_AT, ''), false);
add('zen', 'mode chips: Sundown', url('zen', TYPICAL_AT, ''), true, SUNDOWN);
add('zen', 'sundown: start', url('zen', TYPICAL_AT, 'audio=demo&sundownage=0'), true, [SUNDOWN, START]);
add('zen', 'sundown: middle', url('zen', TYPICAL_AT, 'audio=demo&sundownage=600'), true, [SUNDOWN, START]);
add('zen', 'sundown: end', url('zen', TYPICAL_AT, 'audio=demo&sundownage=1170'), true, [SUNDOWN, START]);
state('dimmed', 'night with audio demo', 'audio=demo', TIMES.night);

// The animated sky (`src/backdrop/`). The pixel proof pairs: every page drawn on one canvas (`sky=flat`) and split with the sky layer
// empty (`sky=place`); `npm run sky-proof` reads the two stills and fails on any difference. Then both styles frozen at a moment (`skyt`)
// at night, at dusk and at noon on Zen, Unwind, Home and Work.
for (const place of ['work', 'home', 'meet', 'unwind', 'zen']) {
  state(place, 'sky proof: one canvas', 'sky=flat');
  state(place, 'sky proof: split, sky layer empty', 'sky=place');
}
for (const [when, at] of [['night', TIMES.night], ['dusk', TIMES.dusk], ['noon', TIMES.noon]]) {
  state('unwind', `sky proof: one canvas, ${when}`, 'sky=flat', at);
  state('unwind', `sky proof: split, sky layer empty, ${when}`, 'sky=place', at);
}
for (const place of ['zen', 'unwind', 'home', 'work']) {
  for (const [style, name] of [['wash', 'colour wash'], ['aurora', 'aurora']]) {
    for (const [when, at] of [['night', TIMES.night], ['dusk', TIMES.dusk], ['noon', TIMES.noon]]) {
      state(place, `sky: ${name}, ${when}`, `skyon=${place}&skystyle=${style}&skyt=40`, at);
    }
  }
  state(place, 'sky: off', 'skyon=');
}

// keys style: keys tinted by kind by day and night, keys that cannot be sent, For you as two
// key-height plates, long labels, a key under the pointer and one held down, and the Hide
// screen button grown under the pointer. `hover:` moves the pointer onto an element, `press:`
// also holds the button down there, `focus:` gives it keyboard focus; a list of steps runs in order.
const KS_DAY = '2026-11-11T12:10:00-08:00';
add('work', 'keys style: day', url('work', KS_DAY, 'keys=library&hold=lib-vscode'), true);
add('work', 'keys style: general set', url('work', KS_DAY, 'keys=general&hold=general'), true);
add('work', 'keys style: night', url('work', TIMES.night, 'keys=library&hold=lib-vscode'), true);
add('work', 'keys style: unavailable', url('work', KS_DAY, 'keys=library&hold=lib-excel'), true);
add('work', 'keys style: unavailable at night', url('work', TIMES.night, 'keys=library&hold=lib-excel'), true);
add('work', 'keys style: for you two', url('work', KS_DAY, 'agents=ask&keys=typical&hold=foryou&meet=none&net=calm'), true);
add('work', 'keys style: for you one', url('work', KS_DAY, 'agents=3&keys=typical&hold=foryou&meet=none'), true);
add('work', 'keys style: for you three, long titles', url('work', KS_DAY, 'long=1&agents=ask&keys=typical&hold=foryou'), true);
add('work', 'keys style: long labels', url('work', KS_DAY, 'keys=library&hold=lib-vscode&pins=long'), true);
add('work', 'keys style: hover and pressed', url('work', KS_DAY, 'keys=library&hold=lib-vscode'), true, ['.pin-tile[aria-label="Thirds"]', 'hover:.pin-tile[aria-label="Snip"]']);
add('work', 'keys style: pressed', url('work', KS_DAY, 'keys=library&hold=lib-vscode'), true, ['.pin-tile[aria-label="Thirds"]', 'press:.keys .key-tile[aria-label="VS Code: terminal"]']);
// leave and recording: the leave-soon banner over every place (cyan at rest, amber at 5 minutes, "Leave now"),
// and recording mode (the chip in the Agents header or the top band, the Recording keys in the Now row).
add('work', 'leave: 12 min', url('work', TYPICAL_AT, 'leave=12'), true);
add('work', 'leave: amber', url('work', TYPICAL_AT, 'leave=4'), true);
add('work', 'leave: now', url('work', TYPICAL_AT, 'leave=0'), true);
add('work', 'leave: long title', url('work', TYPICAL_AT, 'leave=12&long=1'), true);
add('work', 'leave: heavy data', url('work', TYPICAL_AT, `${HEAVY}&leave=4`), true);
add('work', 'leave: Day drawer open', url('work', TYPICAL_AT, 'meet=overlap&agents=12ask&leave=12&rec=1'), true, '.rib-handle');
add('work', 'leave: feed stale, nothing shown', url('work', TYPICAL_AT, 'leave=4&meet=partial'), true);
add('home', 'leave: on home', url('home', TYPICAL_AT, 'leave=12'), true);
add('unwind', 'leave: on unwind', url('unwind', TYPICAL_AT, 'leave=4'), true);
add('meet', 'leave: on meet', url('meet', TYPICAL_AT, 'leave=12'), true);
add('zen', 'leave: none on zen', url('zen', TYPICAL_AT, 'leave=4'), true);
add('work', 'recording: work', url('work', TYPICAL_AT, 'rec=1'), true);
add('work', 'recording: with leave', url('work', TYPICAL_AT, 'rec=1&leave=4'), true);
add('work', 'recording: agents header, heavy data', url('work', TYPICAL_AT, `${HEAVY}&rec=1`), true);
add('work', 'recording: helper down', url('work', TYPICAL_AT, 'rec=1&agents=down'), true);
add('work', 'recording: Hold on another set', url('work', TYPICAL_AT, 'rec=1&keys=library&hold=lib-vscode'), true);
add('home', 'recording: home', url('home', TYPICAL_AT, 'rec=1'), true);
add('unwind', 'recording: unwind', url('unwind', TYPICAL_AT, 'rec=1'), true);
add('meet', 'recording: meet', url('meet', TYPICAL_AT, 'rec=1'), true);
add('zen', 'recording: none on zen', url('zen', TYPICAL_AT, 'rec=1'), true);
// deck and drawer fixes: every key tile one height with its icon at one place (one-line and two-line
// labels mixed on Always here and on a Now page, a For you page, the Recording page, the key picker
// open), and the Day drawer open over a dimmed page (typical, heavy, with the leave banner).
add('work', 'deck fixes: mixed one and two line labels, day', url('work', KS_DAY, 'keys=library&hold=lib-vscode&pins=long'), true);
add('work', 'deck fixes: mixed one and two line labels, night', url('work', TIMES.night, 'keys=library&hold=lib-vscode&pins=long'), true);
add('work', 'deck fixes: general set, day', url('work', KS_DAY, 'keys=general&hold=general'), true);
add('work', 'deck fixes: For you page', url('work', KS_DAY, 'agents=ask&keys=typical&hold=foryou&meet=none&net=calm'), true);
add('work', 'deck fixes: Recording page', url('work', KS_DAY, 'rec=1&keys=library&meet=none'), true);
add('work', 'deck fixes: key picker open', url('work', KS_DAY, 'keys=library&pins=three'), true, '.add-key');
add('work', 'deck fixes: Day drawer open, typical', url('work', TYPICAL_AT, 'meet=overlap&agents=12ask'), true, '.rib-handle:not(.in-drawer)');
add('work', 'deck fixes: Day drawer open, heavy', url('work', TYPICAL_AT, `${HEAVY}`), true, '.rib-handle:not(.in-drawer)');
add('work', 'deck fixes: Day drawer open, leave banner showing', url('work', TYPICAL_AT, 'meet=overlap&agents=12ask&leave=12&rec=1'), true, '.rib-handle:not(.in-drawer)');
add('unwind', 'unwind: hide screen at rest', url('unwind', TYPICAL_AT), true);
add('unwind', 'unwind: hide screen hover', url('unwind', TYPICAL_AT), true, 'hover:.screens-off');
// The failure note ("Could not watch input", `hide=fail`) after a click, with the pointer still on the pill, and with keyboard focus.
add('unwind', 'unwind: hide screen note while hovered', url('unwind', TYPICAL_AT, 'hide=fail'), true, ['.screens-off', 'hover:.screens-off']);
add('unwind', 'unwind: hide screen note while focused', url('unwind', TYPICAL_AT, 'hide=fail'), true, ['.screens-off', 'focus:.screens-off']);

// day handle, rows, colours: the Day drawer's handle (the strip's top edge) at rest, under the
// pointer and open, by night and at noon; the Agents today rows typical, heavy with long titles and
// on a past day; the Agents header's meter at 2, 4 and 9 of 4; the strip and the panel over the limit.
add('work', 'day handle: at rest', url('work', TYPICAL_AT, 'agents=7ask&days=typical'), true);
add('work', 'day handle: hovered', url('work', TYPICAL_AT, 'agents=7ask&days=typical'), true, 'hover:.rib-handle');
add('work', 'day handle: open', url('work', TYPICAL_AT, 'agents=7ask&days=typical'), true, '.rib-handle');
add('work', 'day handle: at night', url('work', TIMES.night, 'agents=7ask'), true);
add('work', 'day handle: at noon, hovered', url('work', TIMES.noon, 'agents=7ask'), true, 'hover:.rib-handle');
add('work', 'day rows: typical', url('work', TYPICAL_AT, 'agents=12ask'), true, '.rib-handle');
add('work', 'day rows: heavy, long titles', url('work', TYPICAL_AT, 'agents=12busy&long=1&meet=overlap'), true, '.rib-handle');
add('work', 'day rows: a past day', url('work', TYPICAL_AT, 'agents=12&days=heavy&long=1'), true, '.rib .ag-line >> .at-seg button:nth-child(2)');
add('work', 'colours: header at 2 of 4', url('work', TYPICAL_AT, 'agents=3'), true);
add('work', 'colours: header at 4 of 4', url('work', TYPICAL_AT, 'agents=7ask'), true);
add('work', 'colours: header at 9 of 4', url('work', TYPICAL_AT, 'agents=12busy'), true, 'hover:.slot-meter');
add('work', 'colours: the strip over the limit', url('work', TYPICAL_AT, 'agents=12busy&meet=overlap'), true);
add('work', 'colours: the panel over the limit', url('work', TYPICAL_AT, 'agents=12busy&days=typical'), true, '.rib .ag-line');
// A limit the helper does not send (a zero): the honest count only, no pips, steps or limit line.
add('work', 'colours: no limit, header and strip', url('work', TYPICAL_AT, 'agents=12busy&limit=0&meet=overlap'), true);
add('work', 'colours: no limit, the panel', url('work', TYPICAL_AT, 'agents=12busy&limit=0&days=typical'), true, '.rib .ag-line');
// unwind listen: the cover on top with its controls in the sky, Up next under the toggles, the
// Spotify card in the upper right (its switch, covers, a hover, a playlist's songs) and its hard states.
state('unwind', 'listen: playing', 'audio=demo', TIMES.night);
state('unwind', 'listen: nothing playing', 'media=none', TIMES.night);
add('unwind', 'listen: youtube music', url('unwind', TIMES.night, 'audio=demo'), true, '.sp-switch button:nth-child(2)');
add('unwind', 'listen: songs of a playlist', url('unwind', TIMES.night, 'audio=demo'), true, '.sp-tile');
add('unwind', 'listen: hover on a playlist', url('unwind', TIMES.night, 'audio=demo'), true, 'hover:.sp-tile');
add('unwind', 'listen: songs, hover on a song', url('unwind', TIMES.night, 'audio=demo'), true, '.sp-tile >> hover:.sp-tracks li:nth-child(5) .sp-track');
state('unwind', 'listen: signed out', 'spotify=signedout', TIMES.night);
state('unwind', 'listen: spotify down', 'spotify=down', TIMES.night);
state('unwind', 'listen: spotify not set up', 'spotify=off', TIMES.night);
add('unwind', 'listen: Starting Spotify', url('unwind', TIMES.night, 'spotify=starting'), true, '.sp-tile >> .sp-shead .sp-btn.fill');
add('unwind', 'listen: Spotify is still starting', url('unwind', TIMES.night, 'spotify=alreadystarting'), true, '.sp-tile >> .sp-shead .sp-btn.fill');
add('unwind', 'listen: choose this computer', url('unwind', TIMES.night, 'spotify=choose'), true, '.sp-tile >> .sp-shead .sp-btn.fill');
add('unwind', 'listen: search with ten results', url('unwind', TIMES.night, 'spotify=search10'), true, '.sp-sbtn >> type:.sp-search input=road');
add('unwind', 'listen: Spotify did not show up', url('unwind', TIMES.night, 'spotify=nodevice'), true, '.sp-tile >> .sp-shead .sp-btn.fill');
add('unwind', 'listen: followed playlist songs unavailable', url('unwind', TIMES.night, 'spotify=notyours'), true, '.sp-tile');
state('unwind', 'listen: Playing in Watch', 'watch=mock&wlist=three&wtab=listen&wplay=0&media=watchown', TIMES.night);
state('unwind', 'listen: Last played in Watch', 'watch=mock&wlist=three&wtab=listen&wlast=one&media=watchstopped', TIMES.night);
state('unwind', 'listen: another WebView app', 'watch=mock&wlist=three&wtab=listen&media=webview', TIMES.night);
state('unwind', 'listen: heavy library', 'spotify=heavy', TIMES.night);
add('unwind', 'listen: heavy playlist songs', url('unwind', TIMES.night, 'spotify=heavy'), true, '.sp-tile');
state('unwind', 'listen: long names', 'long=1&media=long&spotify=long');
add('unwind', 'listen: long names, songs of a 240 song playlist', url('unwind', TYPICAL_AT, 'long=1&media=long&spotify=long'), true, '.sp-tile');

/**
 * What each state must show, so a knob that silently stops working fails the run:
 * [screen, state name (prefix; exact when the 4th item is true), what to find]. "What to find" is
 * a string or a list of strings; each must be in the page text, and one starting with "!" must
 * not be. First match wins. Page text is `textContent`, so words keep their written case and
 * adjacent elements run together ("412blocked").
 */
const EXPECT = [
  // Watt's menu: its groups and items (at night the tricks wait and the menu says why).
  ['work', 'Watt: menu open', ['Tricks', 'Come here', 'Read with me, 25 min']],
  ['home', 'Watt: menu open', ['Tricks', 'Stay here', 'Talks']],
  ['unwind', 'Watt: menu open', ['Tricks', 'Together', 'Wears']],
  ['unwind', 'Watt: menu at night', ['Watt is asleep', 'Tricks']],
  ['home', 'Watt: leave banner, he steps aside', ['Leave in 12 min.']],
  ['work', 'Watt: recording, he sits quietly', ['Now \u00b7 Recording', 'Recording00:']],
  // Work
  ['work', 'sparse', ['Nothing due', 'All slots free']],
  ['work', 'heavy', ['Due today', 'Architecture working', 'Draft the workshop outline']],
  ['work', '2 agent lanes', ['Friday social card', '!Admin pill polish']],
  ['work', '1 agent lane', ['Admin pill polish', 'Free slot']],
  ['work', 'one agent waiting', 'Which of the four thumbnails goes on the Friday post?'],
  ['work', 'one chat with helpers working', ['helpers working: 2 agents, 1 command', '2 of 4 working']],
  ['work', 'long strings', 'Voice mode: iPhone microphone permission fix'],
  ['work', 'focus running, long title', 'Draft the workshop outline'],
  ['work', 'tasks few', ['Review the dashboard draft', '!Order printer paper']],
  ['work', 'tasks heavy', 'Due today'],
  ['work', 'usage meters near full', ['Claude 5 h 97%', '94%']],
  ['work', 'usage meters fresh, old and reset', ['Claude 141%', 'Claude 290%', 'Codex0%']],
  ['work', 'left wing: playing with temps', ['TEMP', '61°', '52°']],
  ['work', 'left wing: no pc temp', ['TEMP', '\u2013']],
  ['work', 'left wing: long title', 'An Extremely Long Song Title'],
  ['work', 'left wing: focus running', 'Review the draft'],
  ['work', 'left wing: focus done', 'Focus done'],
  ['work', 'left wing: keyboard focus', 'Focus done'],
  ['work', 'left wing: LLM no reading', ['LLM', 'no reading']],
  ['work', 'machine numbers at the limit', '104'],
  ['work', 'box offline', 'no reading'],
  ['work', 'broken: helper not set up', 'not set up'],
  ['work', 'broken: helper not answering', ['not reachable', 'Try again']],
  ['work', 'broken: helper numbers stale', 'may be out of date'],
  ['work', 'broken: task app not set up', 'Due todayNot set up'],
  ['work', 'broken: task app down', 'Tasks unavailable'],
  ['work', 'broken: calendar not set up', '!Design review with the platform team'],
  ['work', 'broken: calendar read fails', 'Calendar not available'],
  ['work', 'broken: calendar signed out', 'Calendar not available'],
  ['work', 'broken: calendar partly stale', 'may be out of date'],
  ['work', 'broken: media unavailable', 'Nothing playing'],
  ['work', 'broken: weather down', 'Weather unavailable'],
  ['work', 'broken: weather stale', ['updated 45 min ago', '!Weather unavailable']],
  ['work', 'timeline: no meetings today', 'No meetings today'],
  ['work', 'timeline: calendar not available', 'Calendar not available'],
  ['work', 'timeline: both accounts failing', 'Calendar not available'],
  ['work', 'timeline: one account failing', ['Design review with the platform team', '!Calendar not available']],
  ['work', 'timeline: no agent activity yet', 'No agent activity yet'],
  ['work', 'typical', 'Voice: iPhone mic fix'],
  ['work', 'network alarm: rail dot and chip', '4 network alerts'],
  ['work', 'network alarm: home app down', '!network alert'],
  ['work', 'task ticked', ['Done.', 'Undo']],
  ['work', 'focus shown once', ['Draft the workshop outline', '!Focus, paused']],
  ['work', 'deck: library sets, VS Code held', ['Command palette', '!VS Code: command palette']],
  ['work', 'deck: library set whose app is not in front', ['Repeat last action', '!Excel: repeat']],
  ['work', 'deck: longest labels pinned', 'Sonos: play what suits the hour'],
  ['work', 'deck: key picker open', ['Reset to defaults', 'Anywhere on the PC']],
  // deck pins and stretch
  ['work', 'deck pins: one pin and Add', ['Add a key', 'Now · One key']],
  ['work', 'deck pins: three pins and Add', ['Add a key', 'Now · Three keys']],
  ['work', 'deck stretch: two Now keys', ['Now · Two keys', 'Format']],
  ['work', 'deck pins: Add hovered', 'Add a key'],
  ['work', 'deck pins: picker opened by Add', ['Add a key to Always here', 'Reset to defaults']],
  ['work', 'deck pins: pinned key hovered, nothing on it', 'Add a key'],
  ['work', 'deck pins: pinned key menu', ['Run it now', 'Move right', 'Replace with another key', 'Remove from Always here']],
  ['work', 'deck pins: Now key menu', ['Run it now', 'Put in Always here']],
  ['work', 'agents header: twelve sessions', 'One thing for you'],
  // Home
  ['home', 'sparse', ['No moods set up', 'No meetings today']],
  ['home', 'heavy', ['Deep Focus', '115 more can wait']],
  ['home', 'network card, 1 number', ['4 alerts open', '!31 devices']],
  ['home', 'network card, 2 numbers', '4 alerts open, 31 devices at home'],
  ['home', 'network card, 3 numbers', ['4 alerts open, 31 devices at home', '!61°']],
  ['home', 'network card, 4 numbers', '4 alerts open, 31 devices at home'],
  ['home', 'network card, quiet', ['All quiet', 'Nothing is open.']],
  ['home', 'moods six', ['Deep Focus', '3 more']],
  ['home', 'moods none', 'No moods set up'],
  ['home', 'tasks heavy', '115 more can wait'],
  ['home', 'tasks few', ['Review the dashboard draft', '!Order printer paper']],
  ['home', 'sound heavy: long names, many speakers', ['Late Night', 'Workday']],
  ['home', 'sound sparse: one routine, one speaker', 'Sound'],
  ['home', 'sound few: one matching routine plus More', 'More'],
  ['home', 'sound quiet: nothing playing', 'Nothing playing'],
  ['home', 'sound down', ['Sonos cannot be reached. Checks again every 30 seconds.', 'Sonos cannot be reached']],
  ['home', 'sound not set up', 'Add sonosBaseUrl to feeds.json'],
  ['home', 'sound silent (fallback after 2.5 seconds)', 'Sound'],
  ['home', 'broken: home app not set up', 'Network and securityNot set up'],
  ['home', 'broken: home app down', 'Home app not reachable'],
  ['home', 'broken: moods failing', 'Home app not reachable'],
  ['home', 'broken: task app not set up', 'Around the houseNot set up'],
  ['home', 'broken: task app down', 'Task app not reachable'],
  ['home', 'timeline: nothing scheduled at home', 'Nothing scheduled at home'],
  ['home', 'morning camera, sparse', ['No moods set up', 'No meetings today']],
  ['home', 'typical', ['Evening', 'Show all 4']],
  // home round two
  ['home', 'quiet', ['All quiet', 'Home Security', 'Firewalla', '8 more can wait', '68° inside. Lights on in two rooms.']],
  ['home', 'six alerts', ['6 alerts open, 31 devices at home', 'Show all 6', '!Clear all']],
  ['home', 'shield drawer', ['6 open alerts', 'Clear all', 'Printer asked for an update']],
  ['home', 'twenty alerts', ['12+', '20 alerts open']],
  ['home', 'desk absent', ['Show all 4', '!inside.']],
  ['home', 'desk stale', ['as of', 'Lights on in two rooms']],
  ['home', 'house line', ['Lights on in three rooms', 'Hall']],
  ['home', 'seven moods', ['3 more', 'Still Working']],
  ['home', 'moods slid', ['Movie', 'Back']],
  ['home', 'moods with scenes', ['3 more', 'Still Working'], true],
  ['home', 'moods with scenes slid', ['Romantic Mode', 'Fireplace Cozy']],
  ['home', 'chores five', ['Sort the recycling', '8 more can wait']],
  ['home', 'chores with alerts', ['10 more can wait', 'Show all 6']],
  ['home', 'sound playing on a speaker', ['Mira Vale', 'Lantern Song 1', 'Living room, 4 speakers', 'All Speakers', 'Common Areas']],
  ['home', 'shield drawer, stale read', ['open alerts as of', 'Clear all waits for a fresh read']],
  ['home', 'shield drawer, plain http address', ['Clear all needs a tailnet or local address']],
  ['home', 'sound nothing playing', ['Nothing playing', 'Play']],
  // end home round two
  ['home', 'chore ticked', ['Done.', 'Undo']],
  // Unwind
  ['unwind', 'sparse', ['Nothing playing', 'Quiet']],
  ['unwind', 'heavy', ['An Extremely Long Song Title', '!Away For The Weekend']],
  ['unwind', 'status marks, nothing waiting', ['2 agents still running', 'No agent needs you']],
  ['unwind', 'status marks, sessions waiting', 'One thing needs you'],
  ['unwind', 'status marks, none running', ['No agent needs you', '!still running']],
  ['unwind', 'status marks, helper not set up', ['Work is put away', '!No agent needs you', '!still running']],
  ['unwind', 'status marks, focus on', 'Focus is still on'],
  ['unwind', 'music paused', '1:03'],
  ['unwind', 'listen active', 'Tokyo Burnout'],
  ['unwind', 'listen inactive', 'Tokyo Burnout'],
  ['unwind', 'long track', 'An Extremely Long Song Title'],
  ['unwind', 'broken: media unavailable', 'Nothing playing'],
  ['unwind', 'nine moods, long labels', ['Up next', '!Away For The Weekend']],
  ['unwind', 'broken: calendar not set up', '!First thing'],
  ['unwind', 'broken: calendar read fails', '!First thing'],
  ['unwind', 'broken: task app down', 'First thing: Planning check-in at 9:30'],
  ['unwind', 'broken: weather down', ['Wednesday morning', '!58°']],
  ['unwind', 'typical', ['Tokyo Burnout', '!Which player the wall follows', '!Lights']],
  ['unwind', 'network alarm', '4 alerts are open on the home network'],
  ['unwind', 'watch: nothing saved', ['Nothing on', 'Paste a YouTube or Twitch link', '!saved']],
  ['unwind', 'watch: three saved, nothing on', ['Nothing on', 'Play Night drive mix', '3 saved']],
  ['unwind', 'watch: feathered', ['Open in YouTube', 'Lofi beats radio']],
  ['unwind', 'watch: drive-in, Twitch', ['Open on Twitch', 'Twitch channel', 'Live on the wall']],
  ['unwind', 'watch: 24 saved', ['62 saved', 'Saved for the weekend, a very long playlist name', 'YouTube playlist']],
  ['unwind', 'watch: settings, one look', ['Same for all', 'Feathered']],
  ['unwind', 'watch: settings, a look per kind', ['Videos and playlists', 'Live streams', 'Saved here: 49 YouTube, 13 Twitch']],
  ['unwind', 'watch: listen, plain audio with videos saved', ['Tokyo Burnout', '!Video', '!Nothing on']],
  ['unwind', 'watch: sparse data', ['Night drive mix', 'Open in YouTube']],
  ['unwind', 'watch: whole sky, 24', ['62 saved', 'Saved for the weekend', '12:34']],
  ['unwind', 'watch: whole sky', ['Open in YouTube']],
  ['unwind', 'watch: sun, 24 saved, Twitch', ['62 saved', 'Live on the wall', 'Open on Twitch']],
  ['unwind', 'watch: sun', ['Open in YouTube']],
  ['unwind', 'watch: settings, four looks, whole sky', ['Whole sky', 'The sun', 'Drive-in']],
  ['unwind', 'watch: settings, four looks per kind', ['Videos and playlists', 'Live streams', 'The sun']],
  // tower and hologram
  ['unwind', 'tower and hologram: tower at night, playing', ['Playing on the wall', "WATT\u2019S DRIVE-IN \u00b7 NOW SHOWING"]],
  ['unwind', 'tower and hologram: tower at noon, playing', ['Playing on the wall', "WATT\u2019S DRIVE-IN \u00b7 NOW SHOWING"]],
  ['unwind', 'tower and hologram: tower at night, paused', ['Paused', "WATT\u2019S DRIVE-IN \u00b7 INTERMISSION"]],
  ['unwind', 'tower and hologram: tower at noon, paused', ['Paused', "WATT\u2019S DRIVE-IN \u00b7 INTERMISSION"]],
  ['unwind', 'tower and hologram: tower at night, autoplay refused', ['Click the video to start', "WATT\u2019S DRIVE-IN"]],
  ['unwind', 'tower and hologram: tower at night, nothing on', ['Nothing on', 'Nothing on the screen', "WATT\u2019S DRIVE-IN"]],
  ['unwind', 'tower and hologram: tower at noon, nothing on', ['Nothing on', 'Nothing on the screen']],
  ['unwind', 'tower and hologram: tower at night, 24', ['62 saved', 'Saved for the weekend, a very long playlist name', 'YouTube playlist']],
  ['unwind', 'tower and hologram: hologram at night, 24', ['62 saved', 'Saved for the weekend, a very long playlist name']],
  ['unwind', 'tower and hologram: hologram, autoplay refused', ['Click the video to start', '!12:34']],
  ['unwind', 'tower and hologram: hologram at', ['Open in YouTube', '12:34']],
  // No Look switch under the block any more: the row ends with the gear, and no look's name is on the page.
  ['unwind', 'watch block: position near the start', ['0:04', '45:10', 'Open in YouTube']],
  ['unwind', 'watch block: position near the end', ['45:06', '45:10', 'Open in YouTube']],
  ['unwind', 'watch block: shown,', ['Playing on the wall', 'Open in YouTube', '12:34', '!Feathered', '!Whole sky', '!The sun']],
  ['unwind', 'watch block: at rest,', ['Night drive mix', '!Feathered', '!Whole sky', '!The sun']],
  ['unwind', 'watch block: nothing on,', ['Nothing on', 'Play Night drive mix', '!Feathered', '!Whole sky', '!The sun']],
  ['unwind', 'tower and hologram: settings, five tiles', ['Same for all', 'Hologram', 'The whole picture floats']],
  ['unwind', 'tower and hologram: settings, five looks per kind', ['Videos and playlists', 'Live streams', 'Hologram']],
  // watch polish
  ['unwind', 'watch polish: drive-in, paused', ['Paused', '12:34', '45:10', 'Open in YouTube']],
  ['unwind', 'watch polish: drive-in', ['Playing on the wall', '12:34', '45:10', 'Open in YouTube', '!Not playing? Open in browser']],
  ['unwind', 'watch polish: feathered, playlist', ['YouTube playlist', '12:34', 'Open in YouTube']],
  ['unwind', 'watch polish: feathered, autoplay refused', ['Click the video to start', '!12:34']],
  ['unwind', 'watch polish: whole sky, playlist', ['12:34']],
  ['unwind', 'watch polish: whole sky, Twitch', ['Open on Twitch', '!12:34']],
  ['unwind', 'watch polish: sun, playlist', ['12:34']],
  ['unwind', 'watch polish: sun, nothing reported yet', ['Playing on the wall', '!12:34', 'Open in YouTube']],
  ['unwind', 'watch polish: leave banner', ['Open in YouTube']],
  ['unwind', 'watch polish: nothing on', ['Nothing on']],
  ['unwind', 'soft edge: whole sky at night', ['Open in YouTube']],
  ['unwind', 'soft edge: whole sky at noon', ['Open in YouTube']],
  ['unwind', 'soft edge: whole sky, autoplay refused', ['Click the video to start', 'Waiting for a click on the video']],
  ['unwind', 'watch polish: whole sky, autoplay refused', ['Click the video to start', 'Waiting for a click on the video']],
  // watch behaviour (the faded parts are still in the page, only transparent)
  ['unwind', 'watch behaviour: drive-in, paused', ['Paused', 'Night drive mix']],
  ['unwind', 'watch behaviour: feathered, click notice', ['Click the video to start', 'Night drive mix']],
  ['unwind', 'watch behaviour:', ['Night drive mix', 'Playing on the wall']],
  ['unwind', 'watch polish: Twitch not started hint, drive-in', ['Not started? Click the video', 'Live on the wall', 'Open on Twitch']],
  // sky layers
  ['unwind', 'sky layers: whole sky', ['Playing on the wall']],
  ['unwind', 'sky layers: the sun', ['Playing on the wall']],
  ['unwind', 'sky layers: drive-in', ['Open on Twitch']],
  ['unwind', 'sky layers: feathered', ['Playing on the wall']],
  ['unwind', 'sky layers: Listen at night, nothing playing', ['Nothing playing', '!Tokyo Burnout']],
  ['unwind', 'sky layers: Listen', ['Tokyo Burnout', '!Nothing on']],
  ['unwind', 'sky layers: Watch, nothing on', ['Nothing on']],
  // Meet
  ['meet', 'sparse', 'Nothing scheduled in the next 24 hours'],
  ['meet', 'heavy', 'Architecture working session'],
  ['meet', 'both accounts ok', ['Design review', '!Open Tools', '!Sign in']],
  ['meet', 'one meeting', 'Design review with the platform team'],
  ['meet', 'broken: one account stale', ['Design review with the platform team', 'Second calendar not answering.']],
  ['meet', 'broken: both accounts failing', ['Calendar not available', '2 calendars need attention.', 'Open Tools']],
  ['meet', 'broken: one account failing', ['Second calendar not answering.', 'Open Tools']],
  ['meet', 'broken: calendar signed out', ['Calendar not available', '2 calendars need attention.', 'Open Tools']],
  ['meet', 'broken: calendar not set up', 'Calendar is not connected yet'],
  ['meet', 'broken: calendar read fails', 'Calendar unavailable'],
  ['meet', 'typical', ['Design review with the platform team', 'Second calendar signed out.', 'Open Tools', 'Weekly planning']],
  ['meet', 'tools: open', ['Open Tools', 'Health', 'Second calendar']],
  // The Tools drawer, over each place and in each hard state
  ['work', 'tools: open', ['Accounts', 'Health', 'Display', 'Build 7c9f442']],
  ['work', 'tools: ringed accounts', ['Accounts', 'Health', 'Display']],
  ['work', 'tools: account signed out', ['Work calendar', 'Second calendar', 'Signed out', 'Sign in']],
  ['work', 'tools: sources failing', ['Sources', 'never']],
  ['work', 'tools: location default', ['Until you pick a place', 'Seattle, the starting place', '58° in Seattle']],
  ['work', 'tools: location search results', ['Bellevue', 'Nebraska, United States', 'Search sends only the words you type']],
  ['work', 'tools: location no results', 'No town found'],
  ['work', 'tools: place names', ['Place names', "The two words over the Home tab's moods. Empty: Home and Office."]],
  ['work', 'tools: location search failed', ['could not be read', 'Retry']],
  ['work', 'tools: keys refused', 'Your keys were refused: app 3, key 7'],
  ['work', 'tools: no keys file', 'Using the default keys'],
  ['work', 'tools: Spotify not set up', ['Spotify', 'Not set up']],
  ['work', 'tools: calendar sign-in fault', ['The browser part worked.', 'wall2-meet.log']],
  ['work', 'tools: Sources weather failure hover', ['Last try failed', 'Showing the reading from']],
  ['work', 'tools: Spotify saved sign-in unreadable', ['Spotify', 'Could not read the saved sign-in']],
  ['work', 'tools: YouTube not set up', ['YouTube', 'Not set up', 'Set up', 'Uses YouTube API Services:', 'YouTube Terms', 'Google Privacy Policy']],
  ['work', 'tools: YouTube setup form open', ['Client ID', 'Client secret', 'Save', "Kept in Windows' credential store, never in a file."]],
  ['work', 'tools: YouTube signed out', ['YouTube', 'Signed out', 'Sign in']],
  ['work', 'tools: YouTube change setup form open', ['Client ID', 'Client secret', 'Save', 'Cancel', 'Forget this setup']],
  ['work', 'tools: YouTube waiting for the browser', ['YouTube', 'Waiting for the browser']],
  ['work', 'tools: YouTube signed in', ['YouTube', 'Signed in', 'Sign out']],
  ['work', 'tools: YouTube setup broken', ['Setup broken', 'Google refused this setup. Sign out, then set it up again.']],
  ['work', 'tools: YouTube sign in again', ['Sign in again']],
  ['work', 'tools: YouTube could not check', ['YouTube', 'Could not check', 'Retry']],
  ['work', 'tools: YouTube signed in, setup missing', ['YouTube', 'Signed in, setup missing', 'Sign out']],
  ['work', 'tools: YouTube setup unreadable', ['Setup broken', 'The saved setup could not be read. Set it up again.']],
  ['work', 'tools: YouTube waiting after a reload', ['YouTube', 'Waiting for the browser', 'Cancel']],
  ['work', 'tools: YouTube refused setup, form open', ['Client ID', 'Client secret', 'Save', '!Google refused this setup']],
  ['work', 'tools: YouTube sign-in refused note', ['YouTube sign-in was refused']],
  ['home', 'tools: open', ['Accounts', 'Health']],
  ['unwind', 'tools: open', ['Accounts', 'Health']],
  // Zen and Dream
  ['zen', 'sparse', ['Start', '!things are waiting']],
  ['zen', 'heavy', 'After this: 3 or more things are waiting'],
  ['zen', 'typical', 'Start', true],
  ['zen', 'breath running', ['Breathe in', 'FIVE MINUTES OF ZEN']],
  ['zen', 'breath running, box pattern', ['Breathe in', 'FIVE MINUTES OF ZEN']],
  ['zen', 'mode chips: Breath', ['Breath', 'Sundown', 'Calm 4-2-6']],
  ['zen', 'mode chips: Sundown', ['Dim the office too', 'Off unless you turn it on', '20 min']],
  ['zen', 'mode chips: Summit', ['Summit', 'Do Not Disturb comes with it', '25 min']],
  ['zen', 'summit: 0 percent', ['TWENTY FIVE MINUTES OF SUMMIT', '3 climbs finished today.']],
  ['zen', 'summit: 50 percent', ['TWENTY FIVE MINUTES OF SUMMIT', '3 climbs finished today.']],
  ['zen', 'summit: 95 percent', ['TWENTY FIVE MINUTES OF SUMMIT', '3 climbs finished today.']],
  ['zen', 'summit: End session button', ['End session', 'Leave']],
  ['zen', 'sundown: start', ['TWENTY MINUTES OF SUNDOWN']],
  ['zen', 'sundown: middle', ['TWENTY MINUTES OF SUNDOWN']],
  ['zen', 'sundown: end', ['TWENTY MINUTES OF SUNDOWN']],
  ['zen', 'evening hint', ['Start', 'Dims by itself after 10 PM and 10 quiet minutes']],
  ['zen', 'late, not yet quiet', ['Start', 'Dims by itself after 10 PM and 10 quiet minutes']],
  ['zen', 'dimmed: sparse', '!Start'],
  ['zen', 'dimmed: heavy', '!Start'],
  ['zen', 'dimmed: night with audio demo', '!Start'],
  ['zen', 'dimmed: after the fade', 'Click anywhere to wake'],
  ['zen', 'dimmed: one agent waiting', 'Click anywhere to wake'],
  ['zen', 'dimmed: broken: calendar not available', 'Calendar not available'],
  // keys style
  ['work', 'keys style: day', ['Command palette', 'Always here']],
  ['work', 'keys style: general set', 'Now · General'],
  ['work', 'keys style: night', 'Command palette'],
  ['work', 'keys style: unavailable', 'Repeat last action'],
  ['work', 'keys style: for you', 'Now · For you'],
  ['work', 'keys style: long labels', 'Sonos: play what suits the hour'],
  ['work', 'keys style: hover and pressed', 'windows arranged'],
  ['work', 'keys style: pressed', 'windows arranged'],
  // leave and recording
  ['work', 'leave: 12 min', ['Leave in 12 min.', "Doctor's appointment starts", 'turns amber at 5 minutes', '!Dismiss']],
  ['work', 'leave: amber', ['Leave in 4 min.', 'Dismiss', '!turns amber']],
  ['work', 'leave: now', ['Leave now.', 'Dismiss']],
  ['work', 'leave: long title', ['Leave in 12 min.', 'Long appointment with a very long name']],
  ['work', 'leave: heavy data', ['Leave in 4 min.', 'Dismiss', 'Architecture working']],
  ['work', 'leave: Day drawer open', ['Leave in 12 min.', 'Agents today', 'Recording00:']],
  ['work', 'leave: feed stale', ['may be out of date', '!Leave in']],
  ['home', 'leave: on home', ['Leave in 12 min.', 'Home']],
  ['unwind', 'leave: on unwind', ['Leave in 4 min.', 'Dismiss', 'Hide screen']],
  ['meet', 'leave: on meet', ['Leave in 12 min.', 'Design review with the platform team']],
  ['zen', 'leave: none on zen', ['Start', '!Leave in']],
  ['work', 'recording: work', ['Now \u00b7 Recording', 'Stop recording', 'Mark moment', 'Recording00:']],
  ['work', 'recording: with leave', ['Leave in 4 min.', 'Now \u00b7 Recording', 'Recording00:']],
  ['work', 'recording: agents header', ['Now \u00b7 Recording', '00:0', '!Recording00:', 'Architecture working']],
  ['work', 'recording: helper down', ['not reachable', 'Recording00:', 'Now \u00b7 Recording']],
  ['work', 'recording: Hold', ['Recording00:', 'Command palette', '!Now \u00b7 Recording']],
  ['home', 'recording: home', ['Recording00:', 'Home']],
  ['unwind', 'recording: unwind', ['Recording00:', 'Hide screen']],
  ['meet', 'recording: meet', ['Recording00:', 'Design review with the platform team']],
  ['zen', 'recording: none on zen', ['Start', '!Recording00']],
  ['unwind', 'unwind: hide screen note', ['Could not watch input']],
  // unwind listen
  ['unwind', 'listen: playing', ['Tokyo Burnout', 'Up next', 'Lantern Song 2', 'Road Trip 1', '!Which player the wall follows']],
  ['unwind', 'listen: nothing playing', ['Nothing playing', 'Road Trip 1']],
  ['unwind', 'listen: youtube music', ['Open YouTube Music', 'Browsing happens in its own window', '!Up next']],
  ['unwind', 'listen: songs of a playlist', ['Shuffle', 'Lantern Song 9', '58 songs', 'Playlist']],
  ['unwind', 'listen: hover on a playlist', ['Shuffle', 'Songs', 'Road Trip 1', '!Playlist / Playlist']],
  ['unwind', 'listen: songs, hover on a song', ['Lantern Song 5', 'Quiet Geometry']],
  ['unwind', 'listen: signed out', ['Sign in to Spotify in Tools to browse here.', 'Sign in to Spotify in Tools to see what is next']],
  ['unwind', 'listen: spotify down', ['Spotify is not answering right now.', '!Lantern Song 2']],
  ['unwind', 'listen: spotify not set up', ['Spotify is not set up on this wall', 'not set up', '!Up next']],
  ['unwind', 'listen: Starting Spotify', 'Starting Spotify'],
  ['unwind', 'listen: Spotify is still starting', 'Spotify is still starting'],
  ['unwind', 'listen: choose this computer', 'More than one computer is signed in to Spotify'],
  ['unwind', 'listen: search with ten results', ['Track 10', 'Playlist 6', 'See all 10']],
  ['unwind', 'listen: Spotify did not show up', 'Spotify opened but did not show up as a player'],
  ['unwind', 'listen: followed playlist songs unavailable', ["Spotify's public page does not list this playlist. It may be private.", 'Play', '!Retry']],
  ['unwind', 'listen: Playing in Watch', ['Playing in Watch', '!Back to Watch']],
  ['unwind', 'listen: Last played in Watch', ['Last played in Watch', '!Back to Watch']],
  ['unwind', 'listen: another WebView app', ['Last played on an app on this PC', '!msedgewebview2']],
  ['unwind', 'listen: heavy library', ['Road Trip 50', 'Up next']],
  ['unwind', 'listen: heavy playlist songs', ['2,000 songs', 'Lantern Song 50']],
  ['unwind', 'listen: long names, songs', ['240 songs', 'Lantern Song 9, an extremely long name']],
  ['unwind', 'listen: long names', ['An Extremely Long Song Title', 'Road Trip 1, an extremely long name']],
  ['unwind', 'unwind: hide screen', 'Hide screen'],
];
// The calm strip, the Day drawer and the Agents today panel.
EXPECT.push(
  ['work', 'bottom: overlaps and twelve', ['3 at 1:30', '12 of 4 open', '2 need you']],
  ['work', 'bottom: overlap hover', ['3 meetings overlap', 'Vendor demo1:30 to 3:30 PM']],
  ['work', 'bottom: day drawer', ['Agents today', 'Vendor demo1:30 to 3:30', 'waiting on you']],
  ['work', 'bottom: helpers working in day drawer', ['helpers working', '2 working (1 through helpers)']],
  ['work', 'agents today: today', ['Click a row to open its session', 'waiting on you']],
  ['work', 'agents today: helpers working', ['Click a row to open its session', 'helpers working']],
  ['work', 'agents today: yesterday', ['From the saved record of the day', '!m waiting on you']],
  ['work', 'agents today: heavy day', ['From the saved record of the day', 'across 40 sessions']],
  ['work', 'agents today: empty day', 'No sessions recorded on this day'],
  ['work', 'agents today: record absent', ['Agents today', '!Yesterday']],
  ['work', 'agents today: helper down', 'may be out of date'],
  // day handle, rows, colours
  ['work', 'day handle: at rest', ['Open the day', '!Close the day']],
  ['work', 'day handle: hovered', ['Open the day', '!Close the day']],
  ['work', 'day handle: open', ['Close the day', 'Agents today']],
  ['work', 'day handle: at night', 'Open the day'],
  ['work', 'day handle: at noon', 'Open the day'],
  ['work', 'day rows: typical', ['Agents today', 'waiting on you', '3 helpers, 2 working']],
  ['work', 'day rows: heavy', ['9 working, 1 failed', 'Waiting on a thumbnail choice']],
  ['work', 'day rows: a past day', ['From the saved record of the day', 'open at once, from the saved record', '!Over your limit']],
  ['work', 'colours: header at 2 of 4', '2 of 4 working'],
  ['work', 'colours: header at 4 of 4', ['4 of 4 working', 'at the limit']],
  ['work', 'colours: header at 9 of 4', ['9 of 4 working', '5 over']],
  ['work', 'colours: the strip over the limit', ['12 of 4 open', '1 needs you, 9 working', '5 over']],
  ['work', 'colours: the panel over the limit', ['Busy at once', 'Over your limit of 4 for']],
  ['work', 'colours: no limit, header and strip', ['9 working', '!5 over', '!of 4']],
  ['work', 'colours: no limit, the panel', ['Click a row to open its session', '!Busy at once', '!Over your limit']],
  // deck and drawer fixes
  ['work', 'deck fixes: mixed', ['Always here', 'Sonos: play what suits the hour']],
  ['work', 'deck fixes: general set', ['Always here', 'Now \u00b7 General']],
  ['work', 'deck fixes: For you page', 'Now \u00b7 For you'],
  ['work', 'deck fixes: Recording page', ['Now \u00b7 Recording', 'Stop recording', 'Mark moment']],
  ['work', 'deck fixes: key picker open', ['Reset to defaults', 'Anywhere on the PC']],
  ['work', 'deck fixes: Day drawer open, typical', ['Agents today', 'Vendor demo1:30 to 3:30', 'waiting on you']],
  ['work', 'deck fixes: Day drawer open, heavy', ['Agents today', 'waiting on you']],
  ['work', 'deck fixes: Day drawer open, leave banner', ['Leave in 12 min.', 'Agents today', 'Recording00:']],
  ['unwind', 'lines sheet: the Lines side from Listen', ['Bars', '50, your usual', 'One setting for the lines everywhere music plays.']],
);

// watt drive-in: the drive-in look is on with something playing (Watt himself has no text).
EXPECT.push(['unwind', 'Watt: drive-in', ['Open in YouTube']]);
// work layer up, calendar not available: the Next up band says so (these come first; the prefix below would otherwise claim them).
EXPECT.push(
  ['unwind', 'work layer up, Listen calendar not available', 'Calendar not available'],
  ['unwind', 'work layer up, Watch calendar not available', 'Calendar not available'],
);
// work layer up: the full ribbon's hour labels show over the page.
EXPECT.push(['unwind', 'work layer up', ['12 PM', '2 PM', 'Go On Air']]);

/**
 * States that set a knob but change nothing in the page text, so no text can prove them: the
 * reason is recorded in the manifest. Everything else that sets a knob needs an EXPECT.
 */
const NO_TEXT = [
  ['unwind', 'work layer at rest', 'a 4 px line with no text; the layer test checks it'],

  ['work', 'watch behaviour: a video playing elsewhere', 'the rail mark is drawn, not text; fit-check checks it and the stage'],
  ['work', 'music paused', 'only the play and pause icon changes'],
  ['work', 'box numbers stale', 'the numbers keep their text and are only dimmed'],
  ['home', 'broken: weather down', 'Home shows no weather text'],
  ['home', 'broken: weather stale', 'Home shows no weather text'],
  ['work', 'audio demo', 'only the drawn levels move'],
  ['home', 'audio demo', 'only the drawn levels move'],
  ['unwind', 'audio demo', 'only the drawn levels move'],
  ['unwind', 'lines:', 'the knobs change the canvas or the settings sheet layout'],
  ['work', 'lines:', 'only the drawn levels move'],
  ['home', 'lines:', 'only the drawn levels move'],
  ['zen', 'focus running, long title', 'Zen shows no session title'],
  // The animated sky is drawn, not written: the pixel proof and the review stills judge it.
  ['work', 'sky', 'the animated sky is drawn, no text changes'],
  ['home', 'sky', 'the animated sky is drawn, no text changes'],
  ['meet', 'sky', 'the animated sky is drawn, no text changes'],
  ['unwind', 'sky', 'the animated sky is drawn, no text changes'],
  ['zen', 'sky', 'the animated sky is drawn, no text changes'],
  // Watt set down elsewhere: only where he stands changes (his stored spot), no text.
  ['work', 'Watt: set down', 'only where Watt stands changes'],
  ['home', 'Watt: set down', 'only where Watt stands changes'],
  ['meet', 'Watt: set down', 'only where Watt stands changes'],
  ['unwind', 'Watt: set down', 'only where Watt stands changes'],
  ['unwind', 'Watt: on Watch', 'only where Watt stands changes'],
];

const areaFlag = flag('area');
const areaName = areaFlag === undefined ? undefined : areaFlag.includes('=') ? areaFlag.slice(areaFlag.indexOf('=') + 1) : '';
const areas = await loadAreasOrExit(areaName);
const activeAreas = areaName ? areas.filter((area) => area.name === areaName) : areas;
try {
  validateRegistrations(areas, { 'state name': STATES.map((stateEntry) => `${stateEntry.screen}\0${stateEntry.name}`) });
} catch (error) {
  console.error(`areas: ${error.message}`);
  process.exit(2);
}
const areaStates = [];
for (const area of activeAreas) {
  for (const entry of area.gallery?.states ?? []) areaStates.push({ ...entry, click: entry.actions });
}
STATES.push(...areaStates);

const matches = (st, [sc, prefix, , exact]) => sc === st.screen && (exact === true ? st.name === prefix : st.name.startsWith(prefix));
const missing = [];
for (const st of STATES) {
  if (st.expect !== undefined || st.expectNote !== undefined) continue;
  const hit = EXPECT.find((e) => matches(st, e));
  if (hit) st.expect = hit[2];
  else {
    const note = NO_TEXT.find(([sc, prefix]) => sc === st.screen && st.name.startsWith(prefix));
    if (note) st.expectNote = note[2];
    else if (st.custom) missing.push(`${st.screen}: ${st.name}`);
  }
}
if (missing.length) {
  console.error(`gallery: ${missing.length} state(s) set a knob but have no expected text (add one to EXPECT, or a reason to NO_TEXT):\n  ${missing.join('\n  ')}`);
  process.exit(2);
}

const only = flag('only')?.split('=')[1]?.toLowerCase();
const availableStates = areaName ? areaStates : STATES;
const selected = only ? availableStates.filter((s) => `${s.screen} ${s.name}`.toLowerCase().includes(only)) : availableStates;

if (selected.length === 0) {
  console.error(`gallery: --only=${only} matches no state (try --list)`);
  process.exit(2);
}

if (flag('list')) {
  for (const s of selected) console.log(`${s.screen.padEnd(7)} ${s.name.padEnd(36)} ?${s.query}`);
  console.log(`${selected.length} states`);
  process.exit(0);
}

const chrome = process.env.WALL_CHROME || args.find((a) => !a.startsWith('--'));
if (!chrome || !existsSync(chrome)) {
  console.error('gallery: set WALL_CHROME to a Chromium or chrome-headless-shell binary.');
  process.exit(2);
}

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const work = mkdtempSync(join(tmpdir(), 'wall-gallery-'));
let chromeProc = null;
let cdpConn = null;
let shuttingDown = false;
let launches = 0;

/** Close the connection, ask Chromium to exit, wait (forced kill after 5 s), then remove the temp folder. */
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    cdpConn?.close();
  } catch {
    /* already closed */
  }
  const proc = chromeProc;
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    await new Promise((resolve) => {
      const force = setTimeout(() => killTree(proc), 5000);
      proc.once('exit', () => {
        clearTimeout(force);
        resolve();
      });
      proc.kill('SIGTERM');
    });
  }
  killTree(proc);
  if (proc) await reapGroup(proc); // a child that outlived the browser's own process
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.on('exit', () => {
  killTree(chromeProc);
  if (chromeProc) sweepGroup(chromeProc);
});
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(sig, () => {
    shutdown().finally(() => process.exit(sig === 'SIGINT' ? 130 : sig === 'SIGHUP' ? 129 : 143));
  });
}

async function buildBundle() {
  process.env.NODE_ENV = 'development';
  const { build } = await import('vite');
  await build({
    root,
    configFile: join(root, 'vite.config.ts'),
    mode: 'development',
    base: './',
    logLevel: 'warn',
    build: {
      outDir: join(work, 'dist'),
      emptyOutDir: true,
      assetsInlineLimit: 100_000_000,
      cssCodeSplit: false,
      modulePreload: false,
      chunkSizeWarningLimit: 100_000,
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  // One file: module scripts and stylesheets cannot load from file:// as separate files.
  const dist = join(work, 'dist');
  let html = readFileSync(join(dist, 'index.html'), 'utf8');
  html = html.replace(/<script type="module" crossorigin src="\.\/([^"]+)"><\/script>/g, (_, src) =>
    `<script type="module">${readFileSync(join(dist, src), 'utf8').replaceAll('</script', '<\\/script')}</script>`,
  );
  html = html.replace(/<link rel="stylesheet" crossorigin href="\.\/([^"]+)">/g, (_, href) => `<style>${readFileSync(join(dist, href), 'utf8')}</style>`);
  const page = join(work, 'wall.html');
  writeFileSync(page, html);
  return pathToFileURL(page).href;
}

async function launch() {
  const profile = join(work, `profile-${++launches}`);
  const scratch = join(work, `tmp-${launches}`); // the browser's own temporary folder, removed with its profile
  mkdirSync(profile);
  mkdirSync(scratch);
  let stderr = '';
  chromeProc = spawn(
    chrome,
    ['--headless', '--no-sandbox', '--disable-gpu', '--enable-unsafe-swiftshader', '--mute-audio', `--user-data-dir=${profile}`, '--remote-debugging-port=0', `--window-size=${W},${H + 87}`, 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'], detached: process.platform !== 'win32', env: { ...process.env, TMPDIR: scratch, TEMP: scratch, TMP: scratch } },
  );
  const proc = chromeProc;
  trackGroup(proc);
  proc.once('exit', () => {
    if (chromeProc === proc) chromeProc = null; // forget a browser that has gone: nothing may kill its old id later
    if (!shuttingDown) for (const d of [scratch, profile]) rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
  chromeProc.stderr.on('data', (d) => {
    stderr = (stderr + d).slice(-4000);
  });
  const portFile = join(profile, 'DevToolsActivePort');
  // Ready when the port file appears; failed if the process errors or exits first; 60 s at most.
  let stop = () => {};
  const failed = new Promise((_, reject) => {
    chromeProc.once('error', (e) => reject(new Error(`could not start Chromium: ${e.message}`)));
    chromeProc.once('exit', (code, sig) => reject(new Error(`Chromium exited before it was ready (${sig ?? `code ${code}`})`)));
    const t = setTimeout(() => reject(new Error('Chromium was not ready after 60 seconds')), 60_000);
    stop = () => clearTimeout(t);
  });
  const ready = (async () => {
    while (!existsSync(portFile)) await new Promise((r) => setTimeout(r, 100));
  })();
  try {
    await Promise.race([ready, failed]);
  } catch (e) {
    console.error(`gallery: ${e.message}`);
    if (stderr.trim()) console.error(`Chromium said:\n${stderr.trim()}`);
    throw e;
  } finally {
    stop();
    failed.catch(() => {});
  }
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('could not connect to the DevTools socket'));
  });
  let id = 0;
  const pending = new Map();
  let gone = null;
  const listeners = new Set();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id !== undefined) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (p) (msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result));
    } else for (const l of listeners) l(msg);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      if (gone) return reject(gone);
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params, sessionId }));
    });
  cdpConn = { close: () => ws.close() };
  /** Reject every request still waiting on this browser (it is being replaced) and refuse new ones. */
  const abort = (err) => {
    gone = err;
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };
  return { send, listeners, abort, close: () => ws.close() };
}

/** Render one state in its own browser context (fresh storage). Returns { errors }. */
async function render(cdp, base, s, file, ctl) {
  const { browserContextId } = await cdp.send('Target.createBrowserContext');
  const errors = [];
  let sessionId;
  let targetId;
  let on = null;
  ctl.cleanup = async () => {
    if (on) cdp.listeners.delete(on);
    try {
      if (targetId) await cdp.send('Target.closeTarget', { targetId });
      await cdp.send('Target.disposeBrowserContext', { browserContextId });
    } catch {
      /* the page is gone already */
    }
  };
  try {
    ({ targetId } = await cdp.send('Target.createTarget', { url: 'about:blank', browserContextId }));
    ({ sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }));
    on = (msg) => {
      if (msg.sessionId !== sessionId) return;
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params.exceptionDetails;
        errors.push(d.exception?.description?.split('\n')[0] ?? d.text);
      } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        errors.push(`console.error: ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200)}`);
      }
    };
    cdp.listeners.add(on);
    const to = (method, params) => cdp.send(method, params, sessionId);
    await to('Page.enable');
    await to('Runtime.enable');
    await to('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await to('Emulation.setTimezoneOverride', { timezoneId: TZ });
    await to('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await to('Page.navigate', { url: `${base}?${s.query}` });
    await new Promise((r) => setTimeout(r, SETTLE_MS));
    if (s.name.startsWith('sky proof')) {
      // The pixel proof pairs are taken at two moments: page animations are stopped the player's progress row (a clock that ticks in real time) the rail's icons and Meet's countdown ring (both drew differently from one capture to the next) are hidden, so only the layers can differ.
      await to('Runtime.evaluate', { expression: `(() => { const st = document.createElement('style'); st.textContent = '*,*::before,*::after{animation:none!important;transition:none!important} .u-progress,.rail .rb svg,.meet-ring svg{visibility:hidden!important}'; document.head.appendChild(st); })()` });
      await new Promise((r) => setTimeout(r, 400));
    }
    for (const step of [s.click ?? []].flat().flatMap((c) => c.split(' >> '))) {
      // A state shown just after a click (a task tick's Undo window). A string may chain steps with ` >> `.
      // `ctx:<selector>` right-clicks (opens the key picker), `hover:` moves the real pointer onto
      // the element, `press:` also holds the button down there, `focus:` focuses it, `grow` opens the music card's tall view, `kbd:` presses
      // Tab (so focus-visible applies) and then focuses it, `enter:` focuses a field and presses Enter, anything else clicks.
      const pointer = /^(hover|press):/.exec(step);
      // watt drive-in: `drag:<selector>@x,y` presses on the element, carries it to (x, y) and lets go.
      const drag = /^drag:(.+)@(\d+),(\d+)$/.exec(step);
      if (drag) {
        const at = await to('Runtime.evaluate', { expression: `(() => { const r = document.querySelector(${JSON.stringify(drag[1])})?.getBoundingClientRect(); return r ? [r.left + r.width / 2, r.top + r.height / 2] : null; })()`, returnByValue: true });
        const [x0, y0] = at.result.value ?? [0, 0];
        const [x1, y1] = [Number(drag[2]), Number(drag[3])];
        await to('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
        await to('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1 });
        for (let i = 1; i <= 8; i++) await to('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + ((x1 - x0) * i) / 8, y: y0 + ((y1 - y0) * i) / 8, button: 'left', buttons: 1 });
        await to('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', buttons: 0, clickCount: 1 });
        await to('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2500, y: 40 });
      } else if (step === 'grow') {
        // The music card grows when the pointer rests on it: here the pointer is put on it (it stays there) and the empty part of the top row, the instant way in, is pressed.
        const grown = await to('Runtime.evaluate', { expression: `(() => { const c = document.querySelector('.sp-card'); const t = c && c.querySelector('.sp-top'); if (!t) return false; c.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })); t.click(); return true; })()`, returnByValue: true });
        if (!grown.result.value) throw new Error('grow: .sp-card or .sp-top is missing');
      } else if (step === 'bare') {
        // bare: is a real press and release on empty page: the first spot of the main area that holds no control (the one hover: lands on first).
        const spot = await to('Runtime.evaluate', { expression: `(() => { const m = document.querySelector('.main'); if (!m) return null; for (let y = 40; y < innerHeight - 40; y += 40) for (let x = 40; x < innerWidth - 40; x += 40) { const a = document.elementFromPoint(x, y); if (a && (a === m || a.classList.contains('top'))) return [x, y]; } return null; })()`, returnByValue: true });
        if (!spot.result.value) throw new Error('bare: no empty spot on the page');
        const [bx, by] = spot.result.value;
        await to('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bx, y: by });
        await to('Input.dispatchMouseEvent', { type: 'mousePressed', x: bx, y: by, button: 'left', buttons: 1, clickCount: 1 });
        await to('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bx, y: by, button: 'left', buttons: 0, clickCount: 1 });
      } else if (step.startsWith('is:')) {
        // is:<selector> fails the state unless that element is on the page (a state that page text cannot tell apart, such as the tall music card).
        const found = await to('Runtime.evaluate', { expression: `!!document.querySelector(${JSON.stringify(step.slice(3))})`, returnByValue: true });
        if (!found.result.value) throw new Error(`is: ${step.slice(3)} is not on the page`);
      } else if (step.startsWith('scrollend:')) {
        // scrollend:<selector> scrolls that element to its bottom and lets the fade settle.
        await to('Runtime.evaluate', { expression: `(() => { const el = document.querySelector(${JSON.stringify(step.slice(10))}); if (el) el.scrollTop = el.scrollHeight; })()` });
        await new Promise((r) => setTimeout(r, 400));
      } else if (step.startsWith('wait:')) {
        // wait:<ms> pauses (a timer the page runs on its own, such as the music card's 0.75 s rest).
        await new Promise((r) => setTimeout(r, Number(step.slice(5))));
      } else if (step.startsWith('enter:')) {
        // `enter:<selector>` focuses a field and presses Enter in it (Ask about this thread only fills the field; the owner sends it).
        await to('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(step.slice(6))})?.focus()` });
        await to('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
        await to('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
      } else if (step.startsWith('kbd:')) {
        await to('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await to('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        await to('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(step.slice(4))})?.focus()` });
      } else if (step.startsWith('focus:')) {
        await to('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(step.slice(6))})?.focus({ focusVisible: true })` });
      } else if (step.startsWith('type:')) {
        const [selector, value = ''] = step.slice(5).split('=');
        await to('Runtime.evaluate', { expression: `(() => { const el=document.querySelector(${JSON.stringify(selector)}); if (!el) return; const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')?.set; set?.call(el,${JSON.stringify(value)}); el.dispatchEvent(new Event('input',{bubbles:true})); })()` });
      } else if (pointer) {
        const sel = JSON.stringify(step.slice(pointer[0].length));
        const centre = `(() => { const r = document.querySelector(${sel})?.getBoundingClientRect(); return r ? [r.left + r.width - 12, r.top + r.height / 2] : null; })()`;
        if (pointer[1] === 'hover') {
          // A real pointer reaches a control from elsewhere on the wall: it lands on a neutral spot first (a spot of the main
          // area that holds no control), so the one hover lifts Unwind's bottom row, and once the lift has settled it goes to
          // where the control is now. The pointer does not follow the control after that last move.
          const neutral = await to('Runtime.evaluate', { expression: `(() => { const m = document.querySelector('.main'); if (!m) return null; for (let y = 40; y < innerHeight - 40; y += 40) for (let x = 40; x < innerWidth - 40; x += 40) { const a = document.elementFromPoint(x, y); if (a && (a === m || a.classList.contains('top'))) return [x, y]; } return null; })()`, returnByValue: true });
          const [px, py] = neutral.result.value ?? [W / 2, H / 2];
          await to('Input.dispatchMouseEvent', { type: 'mouseMoved', x: px, y: py });
          await new Promise((r) => setTimeout(r, 400));
        }
        const at = await to('Runtime.evaluate', { expression: centre, returnByValue: true });
        const [x, y] = at.result.value ?? [0, 0];
        await to('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        if (pointer[1] === 'press') await to('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      } else {
        const ctx = step.startsWith('ctx:');
        const sel = JSON.stringify(ctx ? step.slice(4) : step);
        await to('Runtime.evaluate', {
          expression: ctx ? `document.querySelector(${sel})?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))` : `document.querySelector(${sel})?.click()`,
        });
      }
      await new Promise((r) => setTimeout(r, 900));
    }
    const read = async () => {
      const check = await to('Runtime.evaluate', {
        expression: `JSON.stringify({ root: !!document.querySelector('.shell'), emptyRoot: !document.getElementById('root')?.childElementCount, boundary: /something went wrong|error boundary/i.test(document.body.textContent || ''), text: document.body.textContent || '', w: innerWidth, h: innerHeight, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight })`,
        returnByValue: true,
      });
      return JSON.parse(check.result.value);
    };
    const wants = [s.expect ?? []].flat().map((want) => (want.startsWith('!') ? { needle: want.slice(1), absent: true } : { needle: want, absent: false }));
    const missed = (text, absentToo = true) => wants.filter(({ needle, absent }) => text.includes(needle) === absent && (absentToo || !absent));
    // On a loaded machine the first data can land after the settle time: read again for up to
    // EXPECT_GRACE_MS before calling text that must appear missing (a wrong text still fails, only
    // later). The grace is only for text that must appear. Text that must NOT be shown is judged
    // on the first read, as before the grace: waiting would let an unwanted text pass by
    // disappearing within the wait, and a state that shows it for a moment is wrong.
    let info = await read();
    const firstText = info.text;
    for (const until = Date.now() + EXPECT_GRACE_MS; missed(info.text, false).length && Date.now() < until && !ctl.cancelled; ) {
      await new Promise((r) => setTimeout(r, 500));
      info = await read();
    }
    if (!info.root || info.emptyRoot) errors.push('the app did not render (no .shell; a render error unmounts the root)');
    if (process.env.WALL_GALLERY_TEXT_DIR) writeFileSync(join(process.env.WALL_GALLERY_TEXT_DIR, basename(file).replace('.png', '.txt')), info.text);
    if (info.boundary) errors.push('an error fallback is showing');
    const failed = [...missed(info.text, false), ...missed(firstText).filter((w) => w.absent)];
    for (const { needle, absent } of failed) errors.push(`${absent ? 'unexpected' : 'expected'} text ${absent ? 'shown' : 'not shown'}: "${needle}"`);
    // Elements that must be on the page whether or not their words show (a label the fit rule drops, an icon-only chip): by selector.
    for (const sel of s.expectDom ?? []) {
      const got = await to('Runtime.evaluate', { expression: `!!document.querySelector(${JSON.stringify(sel)})`, returnByValue: true });
      if (!got.result.value) errors.push(`expected element not on the page: ${sel}`);
    }
    for (const [sel, want] of Object.entries(OPACITY[`${s.screen}|${s.name}`] ?? {})) {
      const got = await to('Runtime.evaluate', { expression: `(() => { const el = document.querySelector(${JSON.stringify(sel)}); return el ? Number(getComputedStyle(el).opacity) : null; })()`, returnByValue: true });
      const v = got.result.value;
      if (v === null || Math.abs(v - want) > 0.05) errors.push(`${sel} opacity ${v}, wanted ${want}`);
    }
    const fit = FIT[`${s.screen}|${s.name}`];
    if (fit) {
      const got = await to('Runtime.evaluate', {
        expression: `(() => { const i = document.querySelector('.u-nu-info'), b = document.querySelector('.u-nu-big'); return i && b ? { info: i.clientWidth, sw: b.scrollWidth, cw: b.clientWidth, ellipsis: getComputedStyle(b).textOverflow === 'ellipsis' } : null; })()`,
        returnByValue: true,
      });
      const v = got.result.value;
      if (!v) errors.push('.u-nu-info or .u-nu-big not found');
      else {
        if (v.info < fit.info) errors.push(`.u-nu-info is ${v.info}px wide, wanted at least ${fit.info}`);
        if (v.sw > v.cw && !v.ellipsis) errors.push(`.u-nu-big overflows (${v.sw} > ${v.cw}) and is not ellipsized`);
      }
    }
    if (info.w !== W || info.h !== H) errors.push(`viewport ${info.w} x ${info.h}`);
    if (ctl.cancelled) throw new Error('cancelled');
    const shot = await to('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
    if (ctl.cancelled) throw new Error('cancelled');
    writeFileSync(file, Buffer.from(shot.data, 'base64'));
  } finally {
    await ctl.cleanup();
  }
  return { errors };
}

const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function writeIndex(manifest) {
  const screens = [...new Set(manifest.map((m) => m.screen))];
  const sections = screens
    .map((sc) => {
      const items = manifest.filter((m) => m.screen === sc);
      const cards = items
        .map(
          (m) => `<figure id="${esc(m.file.replace('.png', ''))}"><a href="${esc(m.file)}"><img loading="lazy" src="${esc(m.file)}" width="${m.width}" height="${m.height}" alt="${esc(sc)}: ${esc(m.state)}"></a><figcaption><b>${esc(m.state)}</b>${m.error ? ` <em>FAILED: ${esc(m.error)}</em>` : ''}<code>?${esc(m.url)}</code></figcaption></figure>`,
        )
        .join('\n');
      return `<section id="${esc(sc)}"><h2>${esc(sc)} <small>${items.length}</small></h2>\n${cards}</section>`;
    })
    .join('\n');
  const nav = screens.map((sc) => `<a href="#${esc(sc)}">${esc(sc)}</a>`).join(' ');
  writeFileSync(
    join(outDir, 'index.html'),
    `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Wall 2 state gallery</title>
<style>
body{margin:0;background:#14161b;color:#d8dce4;font:15px/1.4 system-ui,sans-serif}
header{position:sticky;top:0;background:#14161bee;padding:10px 20px;border-bottom:1px solid #2a2f3a;z-index:1}
header a{color:#8fb4ff;margin-right:14px;text-decoration:none}
h1{font-size:16px;margin:0 0 6px}
section{padding:10px 20px}
h2{text-transform:capitalize;margin:24px 0 8px}h2 small{color:#7b8394;font-weight:400}
figure{margin:0 0 22px}
img{width:100%;max-width:1280px;height:auto;display:block;border:1px solid #2a2f3a;background:#000}
figcaption{padding-top:6px;max-width:1280px}
code{display:block;color:#7b8394;font-size:12px;word-break:break-all}
em{color:#ff8a8a}
</style></head><body>
<header><h1>Wall 2 state gallery: ${manifest.length} stills at ${W} x ${H}</h1>${nav}</header>
${sections}
</body></html>
`,
  );
}

try {
  console.log('gallery: building the development bundle');
  const base = await buildBundle();
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  let cdp = await launch();
  let relaunching = null;
  /** A state timed out on `dead`: kill that browser tree and start a new one (once, however many states ask). */
  async function relaunch(dead) {
    if (cdp !== dead) return;
    relaunching ??= (async () => {
      console.log('  retry: the browser did not answer, restarting it');
      dead.abort(new Error(RESTARTED));
      try {
        dead.close();
      } catch {
        /* already closed */
      }
      const old = chromeProc;
      killTree(old);
      if (old) await new Promise((r) => (old.exitCode !== null || old.signalCode !== null ? r() : old.once('exit', r)));
      if (old) await reapGroup(old);
      cdp = await launch();
    })().finally(() => {
      relaunching = null;
    });
    await relaunching;
  }
  const manifest = new Array(selected.length);
  let failures = 0;
  let next = 0;
  const used = new Set();
  const names = selected.map((s) => {
    let f = `${slug(s.screen)}--${slug(s.name)}`;
    while (used.has(f)) f += '-2';
    used.add(f);
    return `${f}.png`;
  });
  async function worker() {
    while (next < selected.length) {
      const i = next++;
      const s = selected[i];
      const file = names[i];
      let error = null;
      let timer;
      for (let attempt = 1, restarts = 0; ; ) {
        error = null;
        const ctl = { cancelled: false, cleanup: async () => {} };
        const via = cdp;
        try {
          const r = await Promise.race([
            render(via, base, s, join(outDir, file), ctl),
            new Promise((_, rej) => {
              timer = setTimeout(() => rej(new Error('timed out')), STATE_TIMEOUT_MS);
            }),
          ]);
          if (r.errors.length) error = [...new Set(r.errors)].slice(0, 3).join(' | ');
        } catch (e) {
          error = e instanceof Error ? e.message : String(e);
          // Stop the late work: no screenshot write, target and listeners closed (a dead browser never answers: 5 s at most).
          ctl.cancelled = true;
          await Promise.race([ctl.cleanup(), new Promise((r) => setTimeout(r, 5000))]);
        } finally {
          clearTimeout(timer);
        }
        if (error === RESTARTED && restarts++ < 3) {
          // Another state's timeout replaced the browser: retry on the new one without using up this state's own retry.
          await relaunching;
          continue;
        }
        if (error !== 'timed out' || attempt++ === 2) break;
        await relaunch(via);
      }
      if (error) failures++;
      manifest[i] = { screen: s.screen, state: s.name, url: s.query, ...(s.expect ? { expect: s.expect } : {}), ...(s.expectNote ? { expectNote: s.expectNote } : {}), file, width: W, height: H, ...(error ? { error } : {}) };
      console.log(`${error ? 'FAIL' : 'ok  '} ${s.screen.padEnd(7)} ${s.name.padEnd(36)} ${file}${error ? `  ${error}` : ''}`);
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  cdp.close();
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  writeIndex(manifest);
  const stills = readdirSync(outDir).filter((f) => f.endsWith('.png')).length;
  console.log(`gallery: ${stills} stills, ${failures} failed. ${join(outDir, 'index.html')}`);
  process.exitCode = failures ? 1 : 0;
} finally {
  await shutdown();
}
