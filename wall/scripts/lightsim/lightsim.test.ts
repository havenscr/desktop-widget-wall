import { describe, expect, it } from 'vitest';
import { Engine, levelsFromBands, tuningFor } from './engine';
import { newPreview, stepPreview } from '../../src/studio/lightsync/preview';
import { INTENSITY_IDS, SYNTHWAVE } from '../../src/studio/lightsync/model';
import { SONG_MAKERS } from './songs';
import { capture as captureSong, FRAME_MS } from './sim';
import { audioBeats, audioDrops, ingestLevels, resetAudio, tickAudio } from '../../src/audio/store';
import { useVibeStore, vibeSettings } from '../../src/horizon/vibeSettings';
import { createBeatDetector } from '../../src/audio/beat';
import { counterAdvanced, createVibeState, noteBeatHit, noteDrop } from '../../src/vibe/mix';

/** Each song is captured once per file; every test only reads the capture. */
const captures = new Map<string, ReturnType<typeof captureSong>>();
function capture(song: ReturnType<(typeof SONG_MAKERS)[string]>) {
  let c = captures.get(song.id);
  if (!c) {
    c = captureSong(song);
    captures.set(song.id, c);
  }
  return c;
}

/** Slow tests: the whole song is simulated, so a loaded machine needs room. */
const SLOW_MS = 60_000;

/** The page's drop detector alone, fed the captured frames as the page ticks them, at one Drops sensitivity: when each drop fired (s). */
function dropTimes(song: ReturnType<(typeof SONG_MAKERS)[string]>, sensitivity: number): number[] {
  const cap = capture(song);
  const out: number[] = [];
  try {
    useVibeStore.getState().setVibe({ dropSensitivity: sensitivity });
    resetAudio();
    let seen = 0;
    let next = 0;
    for (let t = 0; t <= song.seconds * 1000; t += FRAME_MS) {
      while (next < cap.at.length && cap.at[next] <= t) {
        const f = cap.frames[next];
        ingestLevels(f.silent ? { bass: 0, mid: 0, high: 0, bands: [], waveform: [] } : { bass: f.bass, mid: f.mid, high: f.high, bands: f.bands, waveform: [0] }, cap.at[next]);
        tickAudio(cap.at[next]);
        next++;
      }
      const d = audioDrops();
      if (d.count > seen) {
        out.push(d.lastAt / 1000);
        seen = d.count;
      }
    }
  } finally {
    useVibeStore.getState().reset();
  }
  return out;
}

describe('light sync sandbox', () => {
  it('the engine port gives the page preview frames on a row of five panels', () => {
    const row = [0, 1, 2, 3, 4].map((x) => [x, 0] as const);
    for (const id of INTENSITY_IDS) {
      const t = tuningFor(id, SYNTHWAVE);
      const eng = new Engine(t.s.floor);
      const pre = newPreview(t.s.floor);
      let seed = 3;
      const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
      let count = 0;
      for (let i = 0; i < 900; i++) {
        const beat = rnd() < 0.08;
        if (beat) count++;
        const input = { bass: rnd(), high: rnd(), dtMs: 15 + rnd() * 10 };
        const a = eng.step(t, { ...input, beat }, 4, row);
        const b = stepPreview(pre, t.s, t.ui, SYNTHWAVE, { ...input, beatCount: count });
        a.plays.forEach((c, k) => c.forEach((v, j) => expect(v).toBeCloseTo(b.plays[k][j], 9)));
        a.panels.forEach((c, k) => c.forEach((v, j) => expect(v).toBeCloseTo(b.panels[k][j], 9)));
      }
    }
  });

  it('levels come from bytes 0 to 5 and 20 to 31, as the native side reads them', () => {
    const b = Array.from({ length: 32 }, (_, i) => (i < 6 ? 255 : i >= 20 ? 51 : 0));
    const [lo, hi] = levelsFromBands(b);
    expect(lo).toBe(1);
    expect(hi).toBeCloseTo(0.2, 12);
    expect(levelsFromBands([])).toEqual([0, 0]);
  });

  it('the synthetic house track puts its kicks in the low bands, one frame after each kick', () => {
    const song = SONG_MAKERS.house120();
    const cap = capture(song);
    const k = song.kicks[20] * 1000;
    const i = cap.at.findIndex((a) => a > k + 20);
    const low = (j: number) => cap.frames[j].bands.slice(0, 6).reduce((s, v) => s + v, 0) / 6;
    expect(low(i)).toBeGreaterThan(low(i - 1) + 40);
  });

  /** The beat detector alone, fed as the native loop feeds it (50 Hz ticks, newest frame): hits on true kicks and false beats. */
  function detect(id: keyof typeof SONG_MAKERS) {
    const song = SONG_MAKERS[id]();
    const cap = capture(song);
    const det = createBeatDetector();
    const hit = new Set<number>();
    let falses = 0;
    let next = 0;
    for (let t = 0; t <= song.seconds * 1000; t += 20) {
      let fresh = -1;
      while (next < cap.at.length && cap.at[next] <= t) fresh = next++;
      if (fresh < 0) continue;
      const b = cap.frames[fresh].bands;
      if (!det.push(Array.from({ length: 12 }, (_, i) => (i < b.length ? b[i] / 255 : 0)), t, t)) continue;
      const k = song.kicks.findIndex((kt, i) => det.lastBeatAt - kt * 1000 >= -60 && det.lastBeatAt - kt * 1000 <= 150 && !hit.has(i));
      if (k < 0) falses++;
      else hit.add(k);
    }
    return { hits: hit.size / song.kicks.length, falsesPerMin: (falses * 60) / song.seconds };
  }

  it('the tempo lock finds synthwave kicks the onset bar misses, without false beats on the other songs', () => {
    expect(detect('synthwave').hits).toBeGreaterThanOrEqual(0.25);
    expect(detect('house120').hits).toBeGreaterThanOrEqual(0.97);
    expect(detect('ballad70').falsesPerMin).toBe(0);
    expect(detect('edm-drop').falsesPerMin).toBeLessThanOrEqual(1.4);
  }, SLOW_MS);

  it('the edm-drop song fires its drop within 1.5 s at Drops sensitivity 4 to 8, and steady songs fire none up to 10', () => {
    for (const level of [4, 5, 6, 7, 8]) {
      const edm = SONG_MAKERS['edm-drop']();
      const fired = dropTimes(edm, level);
      expect(fired.some((x) => Math.abs(x - edm.drops[0]) <= 1.5)).toBe(true);
    }
    for (const level of [5, 10]) {
      expect(dropTimes(SONG_MAKERS.synthwave(), level)).toEqual([]);
      expect(dropTimes(SONG_MAKERS.house120(), level)).toEqual([]);
    }
  }, SLOW_MS);
});

/** Beat hits per minute the page would fire on a song, with Mix of all four looks, Drops 10, Beat hits on, Normal length and strength. */
function beatHitsPerMin(song: ReturnType<(typeof SONG_MAKERS)[string]>): number {
  const cap = capture(song);
  const s = createVibeState();
  let hits = 0;
  try {
    useVibeStore.getState().setVibe({ dropGlitch: 'mix', dropSensitivity: 10, beatHits: 'light', glitchLength: 'normal', glitchStrength: 'normal' });
    const settings = vibeSettings();
    resetAudio();
    let lastDrops = audioDrops().count;
    let lastBeats = audioBeats().count;
    for (let i = 0; i < cap.frames.length; i++) {
      const f = cap.frames[i];
      const at = cap.at[i];
      ingestLevels(f.silent ? { bass: 0, mid: 0, high: 0, bands: [], waveform: [] } : { bass: f.bass, mid: f.mid, high: f.high, bands: f.bands, waveform: [0] }, at);
      tickAudio(at);
      if (counterAdvanced(audioDrops().count, lastDrops)) noteDrop(s, at / 1000, audioDrops().strength, settings);
      lastDrops = audioDrops().count;
      const beats = audioBeats().count;
      if (counterAdvanced(beats, lastBeats) && noteBeatHit(s, at / 1000, audioBeats().strength, settings)) hits++;
      lastBeats = beats;
    }
  } finally {
    useVibeStore.getState().reset();
    resetAudio();
  }
  return hits / (song.seconds / 60);
}

describe('beat hits on real-shaped music', () => {
  it('fire at least once a minute and at most 15 on synthwave and house120', () => {
    for (const name of ['synthwave', 'house120']) {
      const perMin = beatHitsPerMin(SONG_MAKERS[name]());
      expect(perMin, name).toBeGreaterThanOrEqual(1);
      expect(perMin, name).toBeLessThanOrEqual(15);
    }
  }, SLOW_MS);
});
