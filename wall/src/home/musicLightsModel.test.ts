import { describe, expect, it } from 'vitest';
import { CUSTOM_LINE, failText, followText, hidesPill, holdsStream, levelLine, pillModel, statusLine, switchChange, switchOn, tookDeskStream, waitLine, type MusicLightsView } from './musicLightsModel';

const base: MusicLightsView = {
  on: false,
  auto: false,
  presetId: 'balanced',
  running: false,
  waiting: null,
  outside: false,
  song: null,
  stoppedOther: null,
  engineUp: true,
  canWrite: true,
  writeBlock: null,
};
const v = (p: Partial<MusicLightsView>): MusicLightsView => ({ ...base, ...p });
const song = { title: 'Night Drive', artist: 'Neon Coast' };

describe('the switch', () => {
  it('reads on when on by hand or with Auto armed', () => {
    expect(switchOn(base)).toBe(false);
    expect(switchOn(v({ on: true }))).toBe(true);
    expect(switchOn(v({ auto: true }))).toBe(true);
  });
  it('sends a manual On, and Off turns Auto off too', () => {
    expect(switchChange(true)).toEqual({ on: true });
    expect(switchChange(false)).toEqual({ on: false, auto: false });
  });
});

describe('the pill', () => {
  it('off, running, waiting and engine down', () => {
    expect(pillModel(base)).toMatchObject({ state: 'off', checked: false, word: 'Lights' });
    expect(pillModel(v({ on: true, auto: true, running: true, song }))).toMatchObject({ state: 'running', checked: true, word: 'Lights' });
    expect(pillModel(v({ auto: true, waiting: 'no-music' }))).toMatchObject({ state: 'waiting', checked: true, word: 'Waiting' });
    expect(pillModel(v({ auto: true, waiting: 'engine-down', engineUp: false }))).toMatchObject({ state: 'down', checked: true, word: 'Lights' });
  });
  it('the running tip names the song', () => {
    expect(pillModel(v({ on: true, running: true, song })).tip).toBe('Following Night Drive, Neon Coast. Click for the level and Auto.');
  });
});

describe('the popup lines', () => {
  it('follows the song, or the music when the song is unknown', () => {
    expect(followText(v({ running: true, song }))).toBe('Following Night Drive, Neon Coast');
    expect(followText(v({ running: true, song: { title: 'Night Drive', artist: '' } }))).toBe('Following Night Drive');
    expect(followText(v({ running: true }))).toBe('Following the music');
  });
  it('says what is waited for', () => {
    expect(waitLine(v({ auto: true, waiting: 'no-music' }))).toBe('Waiting for music');
    expect(waitLine(v({ auto: true, waiting: 'desk-sync' }))).toBe('Waiting for Gaming Desk sync to end');
    expect(waitLine(v({ auto: true, waiting: 'engine-down' }))).toBe('The music lights engine is not running');
    expect(waitLine(v({ auto: true, waiting: 'no-music', outside: true }))).toBe("Sonos is playing something music lights can't hear");
  });
  it('status kinds', () => {
    expect(statusLine(base).kind).toBe('off');
    expect(statusLine(v({ on: true, running: true, song }))).toEqual({ kind: 'follow', text: 'Following Night Drive, Neon Coast', song });
    expect(statusLine(v({ auto: true, waiting: 'no-music' })).kind).toBe('wait');
    expect(statusLine(v({ auto: true, waiting: 'engine-down' })).kind).toBe('down');
  });
  it('a level has its line; a custom preset says so', () => {
    expect(levelLine('balanced')).toBe('Balanced: lights move with the beat and the room stays easy to read in.');
    expect(levelLine('ambient')).toMatch(/^Ambient: /);
    expect(levelLine('spotlight')).toMatch(/^Spotlight: /);
    expect(levelLine('c1a2b3c')).toBe(CUSTOM_LINE);
    expect(levelLine(null)).toBe(CUSTOM_LINE);
  });
});

describe('the Hue stream', () => {
  it('is held only while the show runs', () => {
    expect(holdsStream(null)).toBe(false);
    expect(holdsStream(v({ auto: true, waiting: 'desk-sync' }))).toBe(false);
    expect(holdsStream(v({ on: true, running: true }))).toBe(true);
  });
  it('was taken from the Gaming Desk only when the home app says so', () => {
    expect(tookDeskStream(v({ on: true, running: true }))).toBe(false);
    expect(tookDeskStream(v({ on: true, running: true, stoppedOther: 'Gaming Desk' }))).toBe(true);
    expect(tookDeskStream(v({ on: false, running: false, stoppedOther: 'Gaming Desk' }))).toBe(false);
  });
});

describe('words', () => {
  it('a home app without music lights hides the pill; other failures do not', () => {
    expect(hidesPill('absent')).toBe(true);
    expect(hidesPill('not-configured')).toBe(true);
    expect(hidesPill('unreachable')).toBe(false);
    expect(hidesPill('failed')).toBe(false);
  });
  it('every word reads as a sentence, an unknown one too', () => {
    for (const w of ['not-set-up', 'needs-private-address', 'forbidden', 'home-not-set-up', 'unknown', 'busy', 'unreachable', 'absent', 'something-new']) {
      expect(failText(w)).toMatch(/^[A-Z].*\.$/);
    }
  });
});
