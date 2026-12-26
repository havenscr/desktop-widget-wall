import { withChange, type Hit, type KeyboardChange, type KeyboardState, type Option, type OptionValue } from '../../studio/keyboard/model';
import { mocks } from '../tauri';
import { knob } from './long';

/**
 * Dev only: the `wall2_keyboard_*` commands, as the native side answers them for a keyboard with its light program running.
 *
 *   ?kb=off      set up, no music on it (the Keyboard chip shows; without `kb` it is not set up and stays hidden)
 *   ?kb=on       the music plays on it
 *   ?kb=down     set up, but the light program does not answer
 *   ?kb=paused   the light program is paused by hand
 *   ?kbhits=none a light program from before the hit settings and the Tools page
 *   ?kblook=<id>, ?kbmusic=<id>   the look and the music effect it starts with
 */
const KEYS: [number, number, number][] = [
  [0, 0, 1], [1.5, 0, 1], [2.5, 0, 1], [3.5, 0, 1], [4.5, 0, 1], [5.75, 0, 1], [6.75, 0, 1], [7.75, 0, 1], [8.75, 0, 1], [10, 0, 1], [11, 0, 1], [12, 0, 1],
  [13, 0, 1], [15.4, 0, 1], [16.4, 0, 1], [17.4, 0, 1], [18.65, 0, 1], [19.65, 0, 1], [20.65, 0, 1], [21.65, 0, 1], [0, 1.25, 1], [1, 1.25, 1], [2, 1.25, 1], [3, 1.25, 1],
  [4, 1.25, 1], [5, 1.25, 1], [6, 1.25, 1], [7, 1.25, 1], [8, 1.25, 1], [9, 1.25, 1], [10, 1.25, 1], [11, 1.25, 1], [12, 1.25, 1], [13, 1.25, 2], [15.35, 1.25, 1], [16.35, 1.25, 1],
  [17.35, 1.25, 1], [18.6, 1.25, 1], [19.6, 1.25, 1], [20.6, 1.25, 1], [21.6, 1.25, 1], [0, 2.25, 1.5], [1.5, 2.25, 1], [2.5, 2.25, 1], [3.5, 2.25, 1], [4.5, 2.25, 1], [5.5, 2.25, 1], [6.5, 2.25, 1],
  [7.5, 2.25, 1], [8.5, 2.25, 1], [9.5, 2.25, 1], [10.5, 2.25, 1], [11.5, 2.25, 1], [12.5, 2.25, 1], [13.5, 2.25, 1.5], [15.35, 2.25, 1], [16.35, 2.25, 1], [17.35, 2.25, 1], [18.6, 2.25, 1], [19.6, 2.25, 1],
  [20.6, 2.25, 1], [21.6, 2.25, 1], [0, 3.25, 1.75], [1.75, 3.25, 1], [2.75, 3.25, 1], [3.75, 3.25, 1], [4.75, 3.25, 1], [5.75, 3.25, 1], [6.75, 3.25, 1], [7.75, 3.25, 1], [8.75, 3.25, 1], [9.75, 3.25, 1],
  [10.75, 3.25, 1], [11.75, 3.25, 1], [12.75, 3.25, 2.25], [18.6, 3.25, 1], [19.6, 3.25, 1], [20.6, 3.25, 1], [0, 4.25, 2.25], [2.25, 4.25, 1], [3.25, 4.25, 1], [4.25, 4.25, 1], [5.25, 4.25, 1], [6.25, 4.25, 1],
  [7.25, 4.25, 1], [8.25, 4.25, 1], [9.25, 4.25, 1], [10.25, 4.25, 1], [11.25, 4.25, 1], [12.25, 4.25, 2.75], [16.35, 4.25, 1], [18.6, 4.25, 1], [19.6, 4.25, 1], [20.6, 4.25, 1], [21.6, 4.25, 1], [0, 5.25, 1.25],
  [1.25, 5.25, 1.25], [2.5, 5.25, 1.25], [3.75, 5.25, 6.25], [10, 5.25, 1.25], [11.25, 5.25, 1.25], [12.5, 5.25, 1.25], [13.75, 5.25, 1.25], [15.35, 5.25, 1], [16.35, 5.25, 1], [17.35, 5.25, 1], [18.6, 5.25, 2], [20.6, 5.25, 1],
];
const ROUTINES = [
  ['sunset', 'Sunset grid', 'Dark sky, bright ground, grid lines rolling toward you.'],
  ['aurora', 'Aurora', 'Slow drifting clouds of color.'],
  ['arcade', 'Arcade chase', 'Yellow muncher eats dots, three ghosts behind.'],
  ['rain', 'Pixel rain', 'Bright pixels fall over a soft glow.'],
  ['ripple', 'Neon ripple', 'Rings spread out from a new spot.'],
  ['breathe', 'Soft breathing', 'Your own colors. The whole board slowly dims and brightens.'],
  ['a', 'My colors', 'Violet, cyan, amber and pink. What you set up.'],
  ['b', 'Quiet', 'Warm white, special keys pink.'],
  ['c', 'Landmarks', 'Deep blue, the keys you hunt for in cyan and pink.'],
  ['d', 'Blend', 'Cyan on the left to pink on the right.'],
];
const MUSIC = [
  ['rings', 'Rings', 'A ring bursts from a new spot on every beat.'],
  ['bars', 'Bars', 'A sound meter. Bass left, highs right.'],
  ['flood', 'Flood', 'Every beat sweeps a new color over the board.'],
  ['muncher', 'Muncher', 'Arcade chase, one step per beat.'],
];

const PALETTES = [
  ['synthwave', 'Synthwave', [[129, 215, 255], [182, 225, 255], [233, 215, 255], [12, 230, 230]]],
  ['lava', 'Lava', [[30, 235, 255], [248, 235, 255], [12, 245, 255], [4, 245, 230]]],
  ['ocean', 'Ocean', [[126, 170, 255], [160, 235, 255], [108, 190, 255], [142, 235, 230]]],
  ['forest', 'Forest', [[60, 190, 255], [100, 230, 255], [84, 215, 255], [44, 220, 220]]],
  ['candy', 'Candy', [[140, 125, 255], [190, 115, 255], [236, 125, 255], [14, 130, 245]]],
  ['moonlight', 'Moonlight', [[148, 50, 255], [165, 130, 255], [28, 35, 255], [24, 130, 235]]],
];
const OPTIONS: Record<string, readonly Option[]> = {
  sunset: [
    ['line', 'Grid line color', 'color', 1],
  ],
  aurora: [
    ['size', 'Cloud size', 'range', 1, 0.4, 2.5, 0.05],
  ],
  arcade: [
    ['rest', 'Resting color', 'color', 5],
    ['dots', 'Dot color', 'color', 6],
    ['muncher', 'Muncher color', 'color', [40, 255, 255]],
    ['ghosts', 'Ghosts', 'range', 3, 0, 3, 1],
  ],
  rain: [
    ['rest', 'Resting color', 'color', 5],
    ['amount', 'Amount of rain', 'range', 1, 0.3, 2.5, 0.1],
    ['trail', 'Trail length', 'range', 4, 0, 6, 0.5],
  ],
  ripple: [
    ['rest', 'Resting color', 'color', 5],
    ['every', 'Seconds between rings', 'range', 2, 0.8, 6, 0.1],
    ['width', 'Ring width', 'range', 1.5, 0.8, 4, 0.1],
  ],
  rings: [
    ['kick', 'Kick', 'switch', true],
    ['kick_sens', 'Kick sensitivity', 'range', 50, 0, 100, 1],
    ['snare', 'Snare', 'switch', false],
    ['snare_sens', 'Snare sensitivity', 'range', 50, 0, 100, 1],
    ['highs', 'Highs', 'switch', false],
    ['highs_sens', 'Highs sensitivity', 'range', 50, 0, 100, 1],
    ['rest', 'Resting color', 'color', 5],
    ['width', 'Ring width', 'range', 1.7, 0.8, 4, 0.1],
  ],
  bars: [
    ['sens', 'Sensitivity', 'range', 50, 0, 100, 1],
    ['rest', 'Resting color', 'color', 5],
  ],
  flood: [
    ['kick', 'Kick', 'switch', true],
    ['kick_sens', 'Kick sensitivity', 'range', 50, 0, 100, 1],
    ['snare', 'Snare', 'switch', false],
    ['snare_sens', 'Snare sensitivity', 'range', 50, 0, 100, 1],
    ['highs', 'Highs', 'switch', false],
    ['highs_sens', 'Highs sensitivity', 'range', 50, 0, 100, 1],
  ],
  muncher: [
    ['kick', 'Kick', 'switch', true],
    ['kick_sens', 'Kick sensitivity', 'range', 50, 0, 100, 1],
    ['snare', 'Snare', 'switch', false],
    ['snare_sens', 'Snare sensitivity', 'range', 50, 0, 100, 1],
    ['highs', 'Highs', 'switch', false],
    ['highs_sens', 'Highs sensitivity', 'range', 50, 0, 100, 1],
    ['rest', 'Resting color', 'color', 5],
    ['dots', 'Dot color', 'color', 6],
    ['muncher', 'Muncher color', 'color', [40, 255, 255]],
    ['ghosts', 'Ghosts', 'range', 3, 0, 3, 1],
  ],
  breathe: [
    ['low', 'Dimmest point', 'range', 0.35, 0.1, 1, 0.05],
  ],
  backspace: [
    ['color', 'Color', 'color', [4, 245, 255]],
    ['strength', 'Strength', 'range', 1, 0.1, 1, 0.05],
  ],
  escape: [
    ['color', 'Color', 'color', [0, 240, 255]],
    ['strength', 'Strength', 'range', 1, 0.1, 1, 0.05],
  ],
  blast: [
    ['color', 'Color', 'color', [233, 210, 255]],
    ['strength', 'Strength', 'range', 1, 0.1, 1, 0.05],
  ],
  camera: [
    ['color', 'Color', 'color', [30, 25, 255]],
    ['strength', 'Strength', 'range', 1, 0.1, 1, 0.05],
  ],
};
const VALUES: Record<string, Record<string, OptionValue>> = {
  sunset: { line: '#28faff' },
  aurora: { size: 1 },
  arcade: { rest: '#9678ff', dots: '#af783e', muncher: '#ffef00', ghosts: 3 },
  rain: { rest: '#19c5ff', amount: 1, trail: 4 },
  ripple: { rest: '#9678ff', every: 2, width: 1.5 },
  rings: { kick: true, kick_sens: 50, snare: false, snare_sens: 50, highs: false, highs_sens: 50, rest: '#9678ff', width: 1.7 },
  bars: { sens: 50, rest: '#9678ff' },
  flood: { kick: true, kick_sens: 50, snare: false, snare_sens: 50, highs: false, highs_sens: 50 },
  muncher: { kick: true, kick_sens: 50, snare: false, snare_sens: 50, highs: false, highs_sens: 50, rest: '#9678ff', dots: '#af783e', muncher: '#ffef00', ghosts: 3 },
  breathe: { low: 0.35 },
  backspace: { color: '#ff210a', strength: 1 },
  escape: { color: '#ff0f0f', strength: 1 },
  blast: { color: '#ff2d9e', strength: 1 },
  camera: { color: '#fff8e6', strength: 1 },
};
const EGGS = [
  ['backspace', 'Backspace heat', 'Every Backspace. A small fire that grows the more you delete.', true],
  ['escape', 'Escape ring', 'Every Escape. One red ring from the Escape key.', true],
  ['blast', 'Delete blast', 'Press Ctrl+Delete. A shock wave bursts from the Delete key.', true],
  ['camera', 'Camera flash', 'Press Print Screen. One soft white flash.', true],
  ['code', 'Secret code', 'Press up, up, down, down, left, right, left, right, B, A. The arcade chase runs once.', true, 'plays Arcade chase once'],
  ['surprise', 'Surprise', 'The blast, flash or arcade plays by itself, every 15 to 40 minutes.', false, 'every 15 to 40 minutes'],
];
const EGGS_NOTE = 'Backspace heat and Escape ring work over every look. The others play over the still looks only.';

/** A still picture: rings on the resting color with music, falling pixels without. */
function frame(playing: boolean): [number, number, number][] {
  return KEYS.map(([x, y, w]) => {
    const far = Math.abs(Math.hypot(x + w / 2 - 14, (y - 2.5) * 1.25) - 4);
    if (playing) return far < 1 ? [235, 240, 255] : far < 2 ? [205, 235, 255] : [172, 250, 255];
    const fall = Math.floor(x) * 7 + Math.round(y) * 5;
    return fall % 11 === 0 ? [235, 245, 255] : fall % 11 < 3 ? [130, 245, 255] : [139, 250, 255];
  });
}

export function registerKeyboardMocks(): void {
  const kb = knob('kb');
  let on = kb === 'on';
  const old = knob('kbhits') === 'none';
  const state = { look: knob('kblook') ?? 'rain', palette: 'synthwave', music: knob('kbmusic') ?? 'rings', speed: 1.5, tone: 50, bright: 1, depth: 1, eggs_on: true, paused: kb === 'paused', problem: '' };
  let more: Pick<KeyboardState, 'eggs' | 'options'> = { eggs: { backspace: true, escape: true, blast: true, camera: true, code: true, surprise: false }, options: VALUES };
  const three = (snare: boolean): Hit[] => [['kick', 'Kick', true, 50], ['snare', 'Snare', snare, 70], ['highs', 'Highs', false, 30]];
  let hits: Record<string, readonly Hit[]> = { rings: three(true), bars: [['sens', 'Sensitivity', null, 50]], flood: three(false), muncher: three(false) };
  mocks.set('wall2_keyboard_status', () => ({
    setUp: kb !== null,
    on,
    state: kb === null || kb === 'down' ? null : { ...state, playing: on, frame: frame(on), ...(old ? { bright: undefined, depth: undefined } : { ...more, hits, hearing: on ? { kick: 0.64, snare: 0.38, highs: 0.22, sens: 0.7 } : {} }) },
  }));
  mocks.set('wall2_keyboard_about', () => (kb === null ? Promise.reject('not-set-up') : { keys: KEYS, routines: ROUTINES, music: MUSIC, ...(old ? {} : { palettes: PALETTES, options: OPTIONS, eggs: EGGS, eggs_note: EGGS_NOTE }) }));
  mocks.set('wall2_keyboard_set', (args) => {
    const change = args?.change as KeyboardChange;
    if (change.opt || change.eggs) {
      const next = withChange({ ...state, ...more, playing: on, frame: [], hits }, change);
      hits = next.hits ?? hits;
      more = { eggs: next.eggs, options: next.options };
    } else Object.assign(state, change);
  });
  mocks.set('wall2_keyboard_music', (args) => {
    if (kb === null) throw 'not-set-up';
    if (kb === 'down' && args?.on) throw 'not-answering';
    on = args?.on === true;
  });
}
