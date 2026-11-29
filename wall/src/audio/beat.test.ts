// @ts-ignore node's own file calls; this test reads the shared fixture as text.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BEAT_BANDS, BEAT_GAP_TOLERANCE_MS, MIN_BEAT_GAP_MS, TEMPO_TOL_MS, createBeatDetector } from './beat';
import { createSourceClock } from './sourceTime';

/*
 * A port of the Rust analyser's band maths (`src-tauri/src/audio_analysis.rs`) for the low
 * bands only: 48 kHz mono, 1024 point Hann window, 32 log bands from 20 Hz to 16 kHz with the
 * narrow-band rule (a band narrower than one 47 Hz bin borrows the bin its centre falls in,
 * scaled by the fraction it covers), dB mapped to 0..255 over -70..-10 and normalised to 0..1
 * as the store does. Events every 33 ms, each analysing the newest 1024 samples.
 */
const N = 1024;
const HOP_S = 0.033;
const WIN = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
const NORM = 2 / (N * WIN.reduce((s, w) => s + w * w, 0));

interface Frame {
  t: number; // ms
  bands: number[]; // normalised 0..1, 32 entries (the high ones zero)
}

/** The low-band analyser at one sample rate: the narrow-band rule maps bands to bins differently at 44.1 and 48 kHz. */
function analyser(rate: number) {
  const binHz = rate / N;
  const ranges: { start: number; end: number; scale: number }[] = [];
  const ratio = Math.pow(16000 / 20, 1 / 32);
  let lo = 20;
  for (let b = 0; b < BEAT_BANDS; b++) {
    const hi = lo * ratio;
    const start = Math.max(1, Math.ceil(lo / binHz));
    const end = Math.max(1, Math.ceil(hi / binHz));
    if (end > start) ranges.push({ start, end, scale: 1 });
    else {
      const bin = Math.max(1, Math.round(Math.sqrt(lo * hi) / binHz));
      ranges.push({ start: bin, end: bin + 1, scale: Math.min(1, (hi - lo) / binHz) });
    }
    lo = hi;
  }
  const maxBin = Math.max(...ranges.map((r) => r.end));
  const cos = Array.from({ length: maxBin }, (_, k) => Float64Array.from({ length: N }, (_, i) => Math.cos((2 * Math.PI * k * i) / N)));
  const sin = Array.from({ length: maxBin }, (_, k) => Float64Array.from({ length: N }, (_, i) => Math.sin((2 * Math.PI * k * i) / N)));
  return (signal: Float64Array): Frame[] => {
    const frames: Frame[] = [];
    const hop = Math.round(rate * HOP_S);
    const power = new Float64Array(maxBin);
    for (let end = N; end <= signal.length; end += hop) {
      for (let k = 1; k < maxBin; k++) {
        let re = 0;
        let im = 0;
        for (let i = 0; i < N; i++) {
          const v = signal[end - N + i] * WIN[i];
          re += v * cos[k][i];
          im -= v * sin[k][i];
        }
        power[k] = re * re + im * im;
      }
      const bands = new Array<number>(32).fill(0);
      ranges.forEach((r, b) => {
        let p = 0;
        for (let k = r.start; k < r.end; k++) p += power[k];
        const db = 20 * Math.log10(Math.max(Math.sqrt(p * NORM * r.scale), 1e-9));
        bands[b] = Math.round(Math.min(1, Math.max(0, (db + 70) / 60)) * 255) / 255;
      });
      frames.push({ t: (end / rate) * 1000, bands });
    }
    return frames;
  };
}

const RATES = [44_100, 48_000] as const;
/** Stray beats on the fixed pink noise runs below; see the test. */
const STRAYS_ON_PINK = 3;
/** Beats are stamped on 33 ms frames, so spacing is checked to 35 ms. */
const SPACING_MS = 35;

/** Seeded random numbers, so every run sees the same noise. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Pink noise (Paul Kellet's filter over seeded white noise), `seconds` long, scaled by `amp`. */
function pink(rate: number, seconds: number, amp: number, seed = 7): Float64Array {
  const r = rng(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const out = new Float64Array(Math.round(seconds * rate));
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < out.length; i++) {
    const w = gauss();
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852;
    b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.016898;
    out[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * amp * 0.11;
    b6 = w * 0.115926;
  }
  return out;
}

/** A synthetic kick drum at `bpm`: a sine sweeping 120 Hz down to 50 Hz, decaying over about 0.2 s. */
function kicks(rate: number, seconds: number, bpm: number, amp: number, offset = 0): Float64Array {
  const out = new Float64Array(Math.round(seconds * rate));
  const period = 60 / bpm;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate - offset;
    if (t < 0) continue;
    const tk = t % period;
    const phase = 2 * Math.PI * (50 * tk + 70 * 0.03 * (1 - Math.exp(-tk / 0.03)));
    out[i] = amp * Math.exp(-tk / 0.18) * Math.sin(phase) * Math.min(1, tk / 0.002);
  }
  return out;
}

const mix = (a: Float64Array, b: Float64Array) => a.map((v, i) => v + b[i]);

/** A held sub bass note, like a synth bed: two sines near 45 Hz, steady in level. */
function bed(rate: number, seconds: number, amp: number): Float64Array {
  const out = new Float64Array(Math.round(seconds * rate));
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    out[i] = amp * (Math.sin(2 * Math.PI * 45 * t) + 0.5 * Math.sin(2 * Math.PI * 55 * t + 1));
  }
  return out;
}

/** A bass line: a sine whose note (41 to 98 Hz) changes every 0.3 to 1.5 s at seeded random, with a 10 ms attack on each note. */
function bassLine(rate: number, seconds: number, amp: number, seed: number): Float64Array {
  const notes = [41.2, 49, 55, 65.4, 73.4, 82.4, 98];
  const r = rng(seed);
  const out = new Float64Array(Math.round(seconds * rate));
  let next = 0;
  let start = 0;
  let f = notes[0];
  let ph = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / rate;
    if (t >= next) {
      f = notes[Math.floor(r() * notes.length)];
      start = t;
      next = t + 0.3 + r() * 1.2;
    }
    ph += (2 * Math.PI * f) / rate;
    out[i] = amp * Math.sin(ph) * Math.min(1, (t - start) / 0.01);
  }
  return out;
}

/** Single kick-shaped bumps at the given times (seconds). */
function bumps(rate: number, seconds: number, times: number[], amp: number): Float64Array {
  const out = new Float64Array(Math.round(seconds * rate));
  for (const at of times) {
    const first = Math.round(at * rate);
    for (let i = first; i < Math.min(out.length, first + Math.round(0.4 * rate)); i++) {
      const tk = (i - first) / rate;
      const phase = 2 * Math.PI * (50 * tk + 70 * 0.03 * (1 - Math.exp(-tk / 0.03)));
      out[i] += amp * Math.exp(-tk / 0.18) * Math.sin(phase) * Math.min(1, tk / 0.002);
    }
  }
  return out;
}

/** Signed distance in ms from `ms` to the nearest point of the grid `offset + k * period` (seconds). */
function offGrid(ms: number, offset: number, period: number): number {
  let d = (((ms / 1000 - offset) % period) + period) % period;
  if (d > period / 2) d -= period;
  return d * 1000;
}

/** Feed frames; collect every beat with its strength and whether the tempo lock made it. */
function runWeak(frames: Frame[]) {
  const d = createBeatDetector();
  const beats: { at: number; strength: number; weak: boolean }[] = [];
  let weak = 0;
  for (const f of frames) {
    if (!d.push(f.bands, f.t)) continue;
    const w = d.tempo().weakBeats;
    beats.push({ at: d.lastBeatAt, strength: d.strength, weak: w > weak });
    weak = w;
  }
  return { beats, tempo: d.tempo() };
}

const SOFT_BPM = 100;
const SOFT_PERIOD = 60 / SOFT_BPM;
const SOFT_OFFSET = 0.37;
/** Bed and kick levels at which a soft kick rises about 4 dB over the median: under the 7 dB onset bar. */
const BED_AMP = 0.09;
const SOFT_AMP = 0.25;

function run(frames: Frame[]): number[] {
  const d = createBeatDetector();
  for (const f of frames) d.push(f.bands, f.t);
  const out: number[] = [];
  // `beats()` keeps the newest eight; replay to collect all of them.
  const d2 = createBeatDetector();
  for (const f of frames) if (d2.push(f.bands, f.t)) out.push(d2.lastBeatAt);
  expect(out.length).toBe(d.count);
  return out;
}

describe('beat detector', () => {
  for (const rate of RATES) {
    const analyse = analyser(rate);

    it(`finds a 120 BPM kick over a quiet pink noise bed at ${rate} Hz: a beat per kick (one miss allowed), 0.5 s apart within 35 ms`, () => {
      const offset = 0.37; // the first kick lands after the warm-up
      const beats = run(analyse(mix(kicks(rate, 12, 120, 0.6, offset), pink(rate, 12, 0.15))));
      const expected = Math.floor((12 - offset) / 0.5);
      expect(beats.length).toBeGreaterThanOrEqual(expected - 1);
      expect(beats.length).toBeLessThanOrEqual(expected + 1);
      // Every gap is one kick period, or (at most once: the 7 dB margin can miss a kick under the bed) two.
      const gaps = beats.slice(1).map((b, i) => b - beats[i]);
      for (const g of gaps) expect(Math.min(Math.abs(g - 500), Math.abs(g - 1000))).toBeLessThanOrEqual(SPACING_MS);
      expect(gaps.filter((g) => g > 750).length).toBeLessThanOrEqual(1);
      // Each beat sits just after a kick onset (one event period plus the window, at most).
      for (const b of beats) expect(((b / 1000 - offset) % 0.5) * 1000).toBeLessThanOrEqual(33 + 25);
    });

    it(`finds a clean 120 BPM kick with no bed at ${rate} Hz`, () => {
      const beats = run(analyse(kicks(rate, 8, 120, 0.6, 0.37)));
      expect(beats.length).toBeGreaterThanOrEqual(14);
      for (let i = 1; i < beats.length; i++) expect(Math.abs(beats[i] - beats[i - 1] - 500)).toBeLessThanOrEqual(SPACING_MS);
    });

    it(`gives almost no beats from pink noise at ${rate} Hz, quiet to loud, two seeds each`, () => {
      // Fixed seeds. At 7 dB a lone stray beat can land on pure noise, measured at about 0.65 a minute (one every 90 s or so):
      // exactly 3 in these six 45 s runs (4.5 minutes) at both rates. Pinned, so a change that raises it fails, and one that lowers it is noticed.
      let strays = 0;
      for (const amp of [0.05, 0.2, 1]) {
        for (const seed of [24, 73]) strays += run(analyse(pink(rate, 45, amp, seed))).length;
      }
      expect(strays).toBe(STRAYS_ON_PINK);
    });

    it(`adds no stray beat from pink noise over a changing bass line at ${rate} Hz (the kick band is one noisy bin)`, () => {
      // Notes land on bin 1 and bin 2 at random times; the kick band jumps with them and with the noise, but without a steady
      // period the lock places nothing: the tempo lock adds no beat over the onset bar alone.
      let added = 0;
      let weak = 0;
      for (const seed of [5, 19]) {
        const frames = analyse(mix(pink(rate, 30, 0.2, seed), bassLine(rate, 30, 0.08, seed)));
        const off = createBeatDetector({ tempo: false });
        const barOnly = frames.filter((f) => off.push(f.bands, f.t)).length;
        const { beats, tempo } = runWeak(frames);
        added += beats.length - barOnly;
        weak += tempo.weakBeats;
      }
      expect(weak).toBe(0);
      expect(added).toBeLessThanOrEqual(0);
    });

    it(`locks onto a soft 100 BPM kick under a sustained 45 Hz bed at ${rate} Hz: half the kicks after 6 s, 600 ms apart, period within 3 ms`, () => {
      const frames = analyse(mix(kicks(rate, 30, SOFT_BPM, SOFT_AMP, SOFT_OFFSET), bed(rate, 30, BED_AMP)));
      // The onset bar alone finds only some of them; the tempo lock more than doubles that.
      const off = createBeatDetector({ tempo: false });
      const barOnly = frames.filter((f) => off.push(f.bands, f.t)).length;
      const { beats, tempo } = runWeak(frames);
      expect(beats.length).toBeGreaterThanOrEqual(barOnly + 15);
      const late = beats.filter((b) => b.at > 6000);
      const kicksAfter = Math.floor((30 - 6 - SOFT_OFFSET) / SOFT_PERIOD);
      expect(late.length).toBeGreaterThanOrEqual(Math.ceil(kicksAfter / 2));
      expect(late.filter((b) => b.weak).length).toBeGreaterThan(0);
      // Each gap is a whole number of periods: one to within 40 ms (a frame and a half), a missed kick or two (a soft kick can miss) to within two frames.
      const gaps = late.slice(1).map((b, i) => b.at - late[i].at);
      for (const g of gaps) {
        const k = Math.round(g / 600);
        expect(k).toBeGreaterThanOrEqual(1);
        expect(k).toBeLessThanOrEqual(4);
        expect(Math.abs(g - k * 600)).toBeLessThanOrEqual(k === 1 ? 40 : 70);
      }
      expect(gaps.filter((g) => Math.abs(g - 600) <= 40).length).toBeGreaterThanOrEqual(gaps.length * 0.6);
      expect(Math.abs(tempo.period - 600)).toBeLessThanOrEqual(3);
      // A weak beat reads a strength above zero (the vibe layer scales its hit by it).
      for (const b of beats.filter((x) => x.weak)) expect(b.strength).toBeGreaterThan(0);
    });

    it(`stops beating within two periods once the kicks stop and the bed carries on at ${rate} Hz`, () => {
      const lastKick = SOFT_OFFSET + SOFT_PERIOD * Math.floor((15 - SOFT_OFFSET) / SOFT_PERIOD);
      const kickSig = kicks(rate, 30, SOFT_BPM, SOFT_AMP, SOFT_OFFSET).map((v, i) => (i / rate < lastKick + 0.4 ? v : 0));
      const { beats } = runWeak(analyse(mix(kickSig, bed(rate, 30, BED_AMP))));
      expect(beats.filter((b) => b.at < lastKick * 1000).length).toBeGreaterThan(5);
      for (const b of beats) expect(b.at).toBeLessThanOrEqual(lastKick * 1000 + 2 * 600 + TEMPO_TOL_MS);
    });

    it(`puts no beat more than 60 ms off the grid when random off-beat bumps ride with a soft kick at ${rate} Hz`, () => {
      const rand = rng(11);
      const times: number[] = [];
      for (let t = 1; t < 29; t += 0.5 + rand() * 1.3) {
        const d = ((t - SOFT_OFFSET) % SOFT_PERIOD + SOFT_PERIOD) % SOFT_PERIOD;
        if (d > 0.15 && d < SOFT_PERIOD - 0.15) times.push(t);
      }
      const sig = mix(mix(kicks(rate, 30, SOFT_BPM, SOFT_AMP, SOFT_OFFSET), bumps(rate, 30, times, SOFT_AMP)), bed(rate, 30, BED_AMP));
      const { beats } = runWeak(analyse(sig));
      expect(beats.filter((b) => b.at > 6000).length).toBeGreaterThan(5);
      for (const b of beats) expect(Math.abs(offGrid(b.at, SOFT_OFFSET, SOFT_PERIOD))).toBeLessThanOrEqual(60);
    });

    it(`locks onto a weak 200 BPM kick (300 ms) under a sustained bed at ${rate} Hz and confirms weak beats`, () => {
      const frames = analyse(mix(kicks(rate, 30, 200, SOFT_AMP, 0.21), bed(rate, 30, BED_AMP)));
      const { beats, tempo } = runWeak(frames);
      expect(Math.abs(tempo.period - 300)).toBeLessThanOrEqual(3);
      expect(beats.filter((b) => b.weak).length).toBeGreaterThan(0);
    });

    it(`gives at most one weak beat in total from a loud bed with random bumps and no kick (12 seeds) at ${rate} Hz`, { timeout: 120_000 }, () => {
      let weak = 0;
      for (let seed = 1; seed <= 12; seed++) {
        const rand = rng(seed);
        const times: number[] = [];
        const amps: number[] = [];
        for (let t = 0.8; t < 29; t += 0.35 + rand() * 1.3) {
          times.push(t);
          amps.push(0.15 + rand() * 0.45);
        }
        let sig = bed(rate, 30, BED_AMP);
        times.forEach((t, i) => (sig = mix(sig, bumps(rate, 30, [t], amps[i]))));
        weak += runWeak(analyse(sig)).tempo.weakBeats;
      }
      expect(weak).toBeLessThanOrEqual(1);
    });
  }

  describe('a kick with a short body (the hold rule)', () => {
    // Band frames at the 33 ms event rate: a floor, then every `period` frames a hit that reads 8.1, 6.8 and 0.8 dB over the
    // floor (a drum and bass kick: it clears the 7 dB bar but its second hold frame drops under the 4 dB hold).
    const floor = 0.3;
    const frame = (db: number) => new Array(32).fill(floor + db / 60);
    function hits(period: number, reps: number, extra: number[] = []): number[][] {
      const out: number[][] = [];
      for (let i = 0; i < 12; i++) out.push(frame(0));
      for (let r = 0; r < reps; r++) {
        for (let f = 0; f < period; f++) out.push(frame([8.1, 6.8, 0.8][f] ?? 0));
      }
      for (const at of extra) [8.1, 6.8, 0.8].forEach((db, j) => (out[at + j] = frame(db)));
      return out;
    }
    const feed = (frames: number[][], tuning = {}) => {
      const d = createBeatDetector(tuning);
      const beats: number[] = [];
      frames.forEach((f, i) => {
        if (d.push(f, i * 33.333333333333336)) beats.push(d.lastBeatAt);
      });
      return beats;
    };

    it('is confirmed after one hold frame once the kick sits on a locked grid, and not before', () => {
      const frames = hits(15, 24);
      expect(feed(frames, { tempo: false })).toHaveLength(0);
      const beats = feed(frames);
      expect(beats.length).toBeGreaterThanOrEqual(18);
      // Every beat is a hit onset: frame 12 + 15 k.
      for (const b of beats) {
        const r = (((b / 33.333333333333336 - 12) % 15) + 15) % 15;
        expect(Math.min(r, 15 - r)).toBeLessThan(1e-6);
      }
    });

    it('is not confirmed early off the grid', () => {
      // Hits 4 to 10 frames after a grid hit: none of them becomes a beat.
      const off = [123, 155, 182, 214, 246, 273];
      const beats = feed(hits(15, 24, off));
      for (const at of off) expect(beats.some((b) => Math.abs(b / 33.333333333333336 - at) < 1)).toBe(false);
    });

    it('needs two hold frames for a short transient on the old grid once ten seconds of bed have passed', () => {
      const lead = hits(15, 24);
      const bedOnly = Array.from({ length: 300 }, () => frame(0));
      const tail = [frame(8.1), frame(6.8), frame(0.8), frame(0), frame(0)];
      // Straight on from the kicks the transient is on a fresh grid: one hold frame confirms it.
      const fastBeats = feed([...lead, ...tail]);
      expect(fastBeats.length).toBeGreaterThanOrEqual(1);
      const t0 = fastBeats.filter((b) => b >= lead.length * 33.333333333333336 - 1);
      expect(t0).toHaveLength(1);
      // Ten seconds on, the lock is stale: the second hold frame drops under 4 dB, so no beat.
      const staleBeats = feed([...lead, ...bedOnly, ...tail]);
      expect(staleBeats.filter((b) => b >= lead.length * 33.333333333333336 - 1)).toHaveLength(0);
    });

    it('refreshes the tempo statistics when a stronger rise merges into the newest candidate', () => {
      const d = createBeatDetector();
      const t = (i: number) => i * 33.333333333333336;
      const frames = hits(15, 12);
      let i = 0;
      for (; i < frames.length; i++) d.push(frames[i], t(i));
      // A quiet stretch, then a 6 dB rise (a candidate: over the 5.5 dB bar) followed at once by a 9 dB one: the second merges into the first.
      for (let k = 0; k < 6; k++) d.push(frame(0), t(i++));
      d.push(frame(6), t(i++));
      const before = d.tempo();
      d.push(frame(9), t(i++));
      const after = d.tempo();
      expect(after.z).not.toBe(before.z);
    });

    it('wraps its candidate ring past 48 entries and keeps the true period', () => {
      const d = createBeatDetector();
      // Every 9 frames (300 ms) a 6.5 dB rise and, 4 frames on, a 6 dB one (both over the 5.5 dB candidate bar).
      const t = (i: number) => i * 33.333333333333336;
      const rise = (i: number) => i % 9 === 0 || i % 9 === 4;
      for (let i = 0; i < 400; i++) d.push(frame(i % 9 === 0 ? 6.5 : i % 9 === 4 ? 6 : 0), t(i));
      // More rises inside the 10 s horizon than the 48 slots, so the ring is full and evicted by count.
      let inHorizon = 0;
      for (let i = 12; i < 400; i++) if (rise(i) && t(i) >= t(399) - 10000) inHorizon++;
      expect(inHorizon).toBeGreaterThan(48);
      expect(d.tempo().candidates).toBe(48);
      expect(Math.abs(d.tempo().period - 300)).toBeLessThanOrEqual(3);
    });

    it('drops the lock after a gap over 500 ms and after the clock runs backwards', () => {
      const lockedAt = () => {
        const d = createBeatDetector();
        const frames = hits(15, 24);
        frames.forEach((f, i) => d.push(f, i * 33.333333333333336));
        expect(d.tempo().period).toBeGreaterThan(0);
        return { d, end: frames.length * 33.333333333333336 };
      };
      const a = lockedAt();
      a.d.push(frame(0), a.end + 600);
      expect(Number.isNaN(a.d.tempo().period)).toBe(true);
      const b = lockedAt();
      b.d.push(frame(0), b.end - 5000);
      expect(Number.isNaN(b.d.tempo().period)).toBe(true);
    });

    it('does not lock on three perfectly periodic weak candidates (the minimum candidate count)', () => {
      // Three weak rises (6.5 dB: over the 5.5 dB candidate bar, under the 7 dB onset bar) exactly 500 ms apart give a Rayleigh statistic of exactly 3, the fast confirm bar.
      // Only the candidate count (4) keeps that from being a lock, so a short strong kick on the next
      // slot still needs two hold frames and its second one drops: no beat, no weak beat.
      const d = createBeatDetector();
      const beats: number[] = [];
      let tail = 0;
      for (let i = 0; i < 100; i++) {
        const t = i * 25;
        const db = i === 20 || i === 40 || i === 60 ? 6.5 : i === 80 ? 8.1 : i === 81 ? 6.8 : i === 82 ? 0.8 : 0;
        if (i === 79) tail = d.tempo().z;
        if (d.push(frame(db), t)) beats.push(t);
      }
      expect(tail).toBeGreaterThanOrEqual(3);
      expect(beats).toEqual([]);
      expect(d.tempo().weakBeats).toBe(0);
    });

    // Weak rises (one frame, 6.5 dB: over the 5.5 dB candidate bar, under the 7 dB onset bar) every 15 frames, and a short strong kick (8.1, 6.8, 0.8 dB) after them. A long first
    // kick (12, 9, 6) makes an earlier beat when `first` is false. `skip` lists weak rises, counted back from the kick, left out.
    const edge = (weak: number, long: boolean, skip: number[] = []) => {
      const lead = 12;
      const ev = new Map<number, number[]>();
      if (long) ev.set(lead, [12, 9, 6]);
      const start = long ? 1 : 0;
      for (let k = start; k < start + weak; k++) if (!skip.includes(start + weak - k)) ev.set(lead + 15 * k, [6.5]);
      const kick = lead + 15 * (start + weak);
      ev.set(kick, [8.1, 6.8, 0.8]);
      const frames = Array.from({ length: kick + 6 }, () => frame(0));
      ev.forEach((dbs, at) => dbs.forEach((db, j) => (frames[at + j] = frame(db))));
      const d = createBeatDetector();
      const beats: number[] = [];
      frames.forEach((f, i) => {
        if (d.push(f, i * 33.333333333333336)) beats.push(i);
      });
      return { beats, kick, tempo: d.tempo() };
    };

    it('restarts a lapsed lock on a strong kick with two echoes, and not with one', () => {
      const two = edge(14, true, [3]);
      expect(two.tempo.z).toBeGreaterThan(6);
      expect(two.beats).toEqual([14, two.kick + 1]);
      const one = edge(14, true, [2, 3]);
      expect(one.beats).toEqual([14]);
    });

    it('needs a lock at the full z bar to restart a lapsed lock', () => {
      // Five weak rises: z about 5, over the fast bar (3) but under the full one (6). The last beat was long ago, so no fast confirm.
      const r = edge(5, true);
      expect(r.tempo.z).toBeGreaterThanOrEqual(3);
      expect(r.tempo.z).toBeLessThan(6);
      expect(r.beats).toEqual([14]);
    });

    it('lets the first lock confirm fast at the fast z bar, with no earlier beat', () => {
      const r = edge(5, false);
      expect(r.tempo.z).toBeGreaterThanOrEqual(3);
      expect(r.tempo.z).toBeLessThan(6);
      expect(r.beats).toEqual([r.kick + 1]);
    });

    it('beats again at once when the clock restarts at zero after a long run (a backward clock)', () => {
      const kick = (n: number) => {
        const out: number[][] = [];
        for (let i = 0; i < 12; i++) out.push(frame(0));
        for (let r = 0; r < n; r++) for (let f = 0; f < 15; f++) out.push(frame([12, 9, 6][f] ?? 0));
        return out;
      };
      const d = createBeatDetector();
      const run = (frames: number[][], base: number) => {
        const at: number[] = [];
        frames.forEach((f, i) => {
          if (d.push(f, base + i * 33.333333333333336)) at.push(d.lastBeatAt);
        });
        return at;
      };
      expect(run(kick(12), 100000).length).toBeGreaterThanOrEqual(8);
      const before = d.count;
      // The clock jumps back to 0: within the first 3 s the beats resume.
      const after = run(kick(6), 0);
      expect(after.length).toBeGreaterThanOrEqual(4);
      expect(after[0]).toBeLessThan(1500);
      expect(d.count).toBe(before + after.length);
      expect(d.beats().every((b) => Number.isFinite(b))).toBe(true);
    });
  });

  describe('the sub band candidate signal (bands 0 to 5, one FFT bin)', () => {
    const T = 33.333333333333336;
    /** Bands at `base`, the sub band (0 to 5) `sub` dB over it. */
    const at = (base: number, sub: number) => {
      const f = new Array<number>(32).fill(base);
      for (let i = 0; i < 6; i++) f[i] = base + sub / 60;
      return f;
    };
    const quiet = at(0.3, 0);
    /** Twelve quiet frames, then `reps` times (every 15 frames, 500 ms) the frames of `shape`, then quiet. */
    const periodic = (reps: number, shape: number[][]) => {
      const out: number[][] = [];
      for (let i = 0; i < 12; i++) out.push(quiet);
      for (let r = 0; r < reps; r++) for (let f = 0; f < 15; f++) out.push(shape[f] ?? quiet);
      return out;
    };
    const feed = (frames: number[][]) => {
      const d = createBeatDetector();
      frames.forEach((f, i) => d.push(f, i * T));
      return d;
    };

    it('keeps a sub band rise as a candidate only once it holds 3 dB on the next two frames', () => {
      const held = feed(periodic(24, [at(0.3, 8), at(0.3, 3.2), at(0.3, 3.2)])).tempo();
      expect(held.candidates).toBeGreaterThan(10);
      expect(Math.abs(held.period - 500)).toBeLessThanOrEqual(3);
      // The second hold frame drops under 3 dB, or the rise holds one frame only: no candidate.
      expect(feed(periodic(24, [at(0.3, 8), at(0.3, 3.2), at(0.3, 2.8)])).tempo().candidates).toBe(0);
      expect(feed(periodic(24, [at(0.3, 8), at(0.3, 3.2)])).tempo().candidates).toBe(0);
    });

    /** Lock on held 8 dB sub band rises, then one more rise of `db` on the next slot followed by the frames of `hold`. */
    const weak = (db: number, hold: number[]) => {
      const frames = periodic(20, [at(0.3, 8), at(0.3, 3.2), at(0.3, 3.2)]);
      const before = feed(frames).tempo().weakBeats;
      frames.push(at(0.3, db), ...hold.map((h) => at(0.3, h)), quiet);
      return feed(frames).tempo().weakBeats - before;
    };

    it('places a sub band rise as a weak beat only when the broad level rises 4 dB with it', () => {
      // A 6.5 dB sub band rise lifts the broad level 4.4 dB, a 6 dB one 3.96 dB.
      expect(weak(6.5, [3.2, 3.2])).toBe(1);
      expect(weak(6, [3.2, 3.2])).toBe(0);
    });

    it('places a sub band weak beat only once it holds 3 dB on the next two frames, as a candidate must', () => {
      expect(weak(6.5, [3.2, 2.8])).toBe(0);
      expect(weak(6.5, [3.2])).toBe(0);
      expect(weak(6.5, [2, 2])).toBe(0);
    });

    /** Bands at 0.3, the sub band `sub` dB and the kick band (6 and 7) `kick` dB over it. */
    const both = (sub: number, kick: number) => {
      const f = at(0.3, sub);
      f[6] = f[7] = 0.3 + kick / 60;
      return f;
    };

    /** Twelve quiet frames, a sub band onset, a kick band rise `gap` ms on, the sub band hold done 33 ms after that. */
    const lateSub = (gap: number) => {
      const d = createBeatDetector();
      for (let i = 0; i < 12; i++) d.push(quiet, i * T);
      const t0 = 12 * T;
      d.push(both(8, 0), t0);
      d.push(both(3.2, 8), t0 + gap);
      d.push(both(3.2, 0), t0 + gap + T);
      d.push(quiet, t0 + gap + 2 * T);
      return d.tempo().candidates;
    };

    it('merges a held sub band onset into a kick band candidate that entered the ring after it, within the merge reach', () => {
      expect(lateSub(T)).toBe(1);
    });

    it('keeps a held sub band onset more than the merge reach before the newest candidate as its own', () => {
      // Frames may stall: the kick band candidate 150 ms after the sub band onset is a separate kick.
      expect(lateSub(150)).toBe(2);
    });
  });

  describe('the kick band candidate signal (bands 6 and 7, one FFT bin)', () => {
    // Band frames at the 33 ms event rate. `kick` is the dB of bands 6 and 7 over `base`, `rest` the dB of the other bands.
    const T = 33.333333333333336;
    const at = (base: number, kick: number, rest: number) => {
      const f = new Array<number>(32).fill(base + rest / 60);
      f[6] = f[7] = base + kick / 60;
      return f;
    };
    /** Twelve quiet frames, then `reps` rises every 15 frames (500 ms), each one frame from `rise` and back to `quiet`. */
    const periodic = (reps: number, quiet: number[], rise: number[]) => {
      const out: number[][] = [];
      for (let i = 0; i < 12; i++) out.push(quiet);
      for (let r = 0; r < reps; r++) for (let f = 0; f < 15; f++) out.push(f === 0 ? rise : quiet);
      return out;
    };
    const feed = (frames: number[][]) => {
      const d = createBeatDetector();
      frames.forEach((f, i) => d.push(f, i * T));
      return d;
    };

    it('keeps a kick band rise of 5.5 dB as a candidate and drops one of 5 dB', () => {
      const under = feed(periodic(24, at(0.3, 0, 0), at(0.3, 5, 5))).tempo();
      expect(under.candidates).toBe(0);
      expect(Number.isNaN(under.period)).toBe(true);
      const over = feed(periodic(24, at(0.3, 0, 0), at(0.3, 6, 6))).tempo();
      expect(over.candidates).toBeGreaterThan(10);
      expect(Math.abs(over.period - 500)).toBeLessThanOrEqual(3);
    });

    it('places a 3 dB kick band rise on a confident lock as a weak beat, and not a 2.5 dB one', () => {
      // Lock on 6.5 dB rises (one frame each: their own hold frame drops, so none of them is a weak beat), then one more rise
      // on the next slot with a 1.5 dB hold frame after it.
      const weak = (db: number) => {
        const frames = periodic(20, at(0.3, 0, 0), at(0.3, 6.5, 6.5));
        frames.push(at(0.3, db, db), at(0.3, 1.5, 1.5), at(0.3, 0, 0));
        const d = feed(frames);
        return d.tempo().weakBeats;
      };
      expect(weak(3)).toBe(1);
      expect(weak(2.5)).toBe(0);
    });

    it('holds a weak beat on the kick band, not on the broad level', () => {
      const weak = (hold: number[]) => {
        const frames = periodic(20, at(0.3, 0, 0), at(0.3, 6.5, 6.5));
        frames.push(at(0.3, 4, 4), hold, at(0.3, 0, 0));
        return feed(frames).tempo().weakBeats;
      };
      // The kick band holds 1.5 dB while the rest drops under its median: a weak beat.
      expect(weak(at(0.3, 1.5, -3))).toBe(1);
      // The rest holds 4 dB while the kick band falls back: none.
      expect(weak(at(0.3, 0, 4))).toBe(0);
    });

    it('caps a weak beat strength at the capped rise', () => {
      // Lock on 10 dB kick band rises, then one of 20 dB: the other ten bands, 10 dB over the kick band, keep the broad
      // level 4.8 dB up, under the onset bar.
      const frames = periodic(20, at(0.2, 0, 10), at(0.2, 10, 10));
      frames.push(at(0.2, 20, 10), at(0.2, 2, 10), at(0.2, 0, 10));
      const d = createBeatDetector();
      let strength = NaN;
      frames.forEach((f, i) => {
        if (d.push(f, i * T)) strength = d.strength;
      });
      expect(d.tempo().weakBeats).toBe(1);
      // (12 - 3) / 12: the 12 dB cap over the 3 dB weak bar.
      expect(strength).toBeCloseTo(0.75, 9);
    });

    it('rejects a kick band rise left far under a rising broad level (the share gate)', () => {
      // The kick band rises 6.5 dB every 500 ms, but the other bands sit 20 dB over it and rise with it.
      const gated = feed(periodic(24, at(0.3, 0, 20), at(0.3, 6.5, 26.5))).tempo();
      expect(gated.candidates).toBe(0);
      expect(Number.isNaN(gated.period)).toBe(true);
      // The same kick band rises with the other bands level with it: candidates and a lock.
      const level = feed(periodic(24, at(0.3, 0, 0), at(0.3, 6.5, 6.5))).tempo();
      expect(level.candidates).toBeGreaterThan(10);
      expect(Math.abs(level.period - 500)).toBeLessThanOrEqual(3);
    });

    it('rejects a kick band rise that stays near its floor', () => {
      // Everything at the -70 dB floor, the kick band rising 6.5 dB: it holds the low energy but sits under 12 dB over its floor.
      const quiet = feed(periodic(24, at(0, 0, 0), at(0, 6.5, 0))).tempo();
      expect(quiet.candidates).toBe(0);
      // The same rises 18 dB up: candidates.
      expect(feed(periodic(24, at(0.3, 0, 0), at(0.3, 6.5, 0))).tempo().candidates).toBeGreaterThan(10);
    });

    it('caps a candidate weight, so one loud rise off the grid does not break the lock', () => {
      // Steady 10 dB kick band rises every 500 ms (weight 5.5 each) and one 30 dB rise 233 ms after the sixth, as loud as the
      // first kicks after a reset read against a median still at the floor. Capped at 12 dB it weighs 7.5 and the lock holds;
      // uncapped it would weigh 25.5 and pull the resultant length down to about 0.45.
      const quiet = at(0.2, 0, 10);
      const frames = periodic(12, quiet, at(0.2, 10, 10));
      frames[12 + 15 * 6 + 7] = at(0.2, 30, 10);
      const t = feed(frames).tempo();
      expect(Math.abs(t.period - 500)).toBeLessThanOrEqual(3);
      expect(t.r).toBeGreaterThan(0.7);
    });
  });

  it('yields no beats from silence or a steady tone', () => {
    const d = createBeatDetector();
    const steady = new Array(32).fill(0.6);
    let beats = 0;
    for (let t = 0; t < 5000; t += 33) if (d.push(steady, t)) beats++;
    const silent = new Array(32).fill(0);
    for (let t = 5000; t < 8000; t += 33) if (d.push(silent, t)) beats++;
    expect(beats).toBe(0);
    expect(d.count).toBe(0);
  });

  it('keeps beats at least 340 ms apart and backdates each to its onset frame', () => {
    const d = createBeatDetector();
    const quiet = new Array(32).fill(0.3);
    const loud = new Array(32).fill(0.6); // +18 dB in every band
    const seen: number[] = [];
    let t = 0;
    for (; t < 600; t += 33) d.push(quiet, t);
    // Two hits 132 ms apart: the second is inside the gap.
    for (let k = 0; k < 2; k++) {
      for (let i = 0; i < 3; i++, t += 33) if (d.push(loud, t)) seen.push(d.lastBeatAt);
      t += 33;
      d.push(quiet, t);
    }
    expect(seen).toHaveLength(1);
    expect(d.lag).toBe(66); // confirmed two frames after the onset
  });

  it('starts afresh after a gap in events, so the first frame back is never a beat', () => {
    const d = createBeatDetector();
    const quiet = new Array(32).fill(0.2);
    const loud = new Array(32).fill(0.7);
    for (let t = 0; t < 1000; t += 33) d.push(quiet, t);
    let beats = 0;
    for (let t = 3000; t < 3100; t += 33) if (d.push(loud, t)) beats++;
    expect(beats).toBe(0);
  });

  it('never gives more than three beats in any one second, whatever the cadence (the calm limit)', () => {
    const quiet = new Array(32).fill(0.3);
    const loud = new Array(32).fill(0.65);
    let fastest = Infinity;
    for (let hits = 1; hits <= 4; hits++) {
      for (let rest = 1; rest <= 14; rest++) {
        const d = createBeatDetector();
        const beats: number[] = [];
        let t = 0;
        for (let i = 0; i < 20; i++, t += 33) d.push(quiet, t); // warm up
        for (let cycle = 0; cycle < 40; cycle++) {
          for (let i = 0; i < hits; i++, t += 33) if (d.push(loud, t)) beats.push(d.lastBeatAt);
          for (let i = 0; i < rest; i++, t += 33) if (d.push(quiet, t)) beats.push(d.lastBeatAt);
        }
        for (let i = 0; i < beats.length; i++) {
          const inWindow = beats.filter((b) => b >= beats[i] && b < beats[i] + 1000).length;
          expect(inWindow).toBeLessThanOrEqual(3);
          if (i > 0) fastest = Math.min(fastest, beats[i] - beats[i - 1]);
        }
      }
    }
    expect(fastest).toBeGreaterThanOrEqual(MIN_BEAT_GAP_MS - BEAT_GAP_TOLERANCE_MS);
    expect(fastest).toBeLessThan(MIN_BEAT_GAP_MS); // the fastest pattern really does reach the slack
  });

  it('keeps beats 340 ms apart on the arrival clock too: repeated stalls near that cadence never give four in a real second', () => {
    const quiet = new Array(32).fill(0.3);
    const loud = new Array(32).fill(0.65);
    // A hit every 10 frames (330 ms of capture). Every 7 frames the web view stalls for three
    // frames, which then arrive in one burst, and the frames after it come 50 ms apart. The source
    // clock spreads each burst ahead of the arrival clock, so source time leads by a changing amount.
    const n = 600;
    const arrivals: number[] = [];
    let a = 0;
    for (let i = 0; i < n; i++) {
      const ph = i % 7;
      a += ph === 0 ? 3 * 33 : ph <= 3 ? 0 : 50;
      arrivals.push(a);
    }
    const replay = (withArrival: boolean) => {
      const d = createBeatDetector();
      const clock = createSourceClock();
      const confirmed: number[] = [];
      for (let i = 0; i < n; i++) {
        const t = clock.stamp(arrivals[i]);
        if (t === null) continue;
        const bands = i > 20 && i % 10 < 3 ? loud : quiet;
        if (withArrival ? d.push(bands, t, arrivals[i]) : d.push(bands, t)) confirmed.push(arrivals[i]);
      }
      return confirmed;
    };
    const mostInASecond = (beats: number[]) => Math.max(...beats.map((b) => beats.filter((x) => x >= b && x < b + 1000).length));
    // Spaced in source time only (the old rule), the pattern lands four beats inside one real second.
    expect(mostInASecond(replay(false))).toBe(4);
    const beats = replay(true);
    expect(beats.length).toBeGreaterThan(20);
    expect(mostInASecond(beats)).toBeLessThanOrEqual(3);
    for (let i = 1; i < beats.length; i++) expect(beats[i] - beats[i - 1]).toBeGreaterThanOrEqual(MIN_BEAT_GAP_MS - BEAT_GAP_TOLERANCE_MS);
  });

  it('a steady 170 BPM kick (353 ms) loses no beats, with or without 15 ms of arrival jitter', () => {
    const period = 60_000 / 170;
    for (const jitter of [0, 15]) {
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
        const r = rng(seed);
        const d = createBeatDetector();
        const clock = createSourceClock();
        const quiet = new Array(32).fill(0.3);
        let beats = 0;
        const frames = 900;
        for (let i = 0; i < frames; i++) {
          const t = i * 33;
          // A kick body decaying over about 90 ms, from 700 ms on (after the warm-up).
          const since = t < 700 ? Infinity : (t - 700) % period;
          const v = 0.3 + 0.4 * Math.exp(-since / 90);
          const bands = quiet.map((q, k) => (k < 12 ? v : q));
          const arrival = t + (r() * 2 - 1) * jitter;
          const st = clock.stamp(arrival);
          if (st !== null && d.push(bands, st, arrival)) beats++;
        }
        expect(beats).toBe(Math.floor((frames * 33 - 700) / period));
      }
    }
  });

  it('reports the plain low level as bass, and reset clears the count', () => {
    const d = createBeatDetector();
    d.push([0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 1, 1, 1, 1, 1, 1], 0);
    expect(d.bass).toBeCloseTo(0.5, 9);
    d.reset();
    expect(d.count).toBe(0);
    expect(d.bass).toBe(0);
    expect(d.lastBeatAt).toBe(-Infinity);
    expect(d.beats()).toEqual([]);
  });
});

describe('the ?audio=demo levels', () => {
  it('carry 32 band bytes with a kick the detector finds at the demo rate', async () => {
    const { DEMO_KICK_HZ, demoPayload } = await import('./capture');
    const d = createBeatDetector();
    const beats: number[] = [];
    for (let ms = 0; ms < 10_000; ms += 33) {
      const p = demoPayload(ms);
      expect(p.bands).toHaveLength(32);
      for (const b of p.bands!) expect(Number.isInteger(b) && b >= 0 && b <= 255).toBe(true);
      if (d.push(p.bands!.map((b) => b / 255), ms)) beats.push(d.lastBeatAt);
    }
    const period = 1000 / DEMO_KICK_HZ;
    expect(beats.length).toBeGreaterThanOrEqual(Math.floor(10 * DEMO_KICK_HZ) - 2);
    for (let i = 1; i < beats.length; i++) expect(Math.abs(beats[i] - beats[i - 1] - period)).toBeLessThanOrEqual(SPACING_MS);
  });
});

describe('shared beat fixture', () => {
  // The Rust detector (`src-tauri/src/wall2_lightsync/beat.rs`) reads the same file and must give the same beat indexes.
  const text: string = readFileSync('../src-tauri/tests/fixtures/beat-frames.json', 'utf8');
  const fixture = JSON.parse(text) as { bands: number; cases: { name: string; frameMs: number; frames: number[][]; beats: number[] }[] };

  it('uses as many bands as the detector reads', () => {
    expect(fixture.bands).toBe(BEAT_BANDS);
    expect(fixture.cases.length).toBeGreaterThanOrEqual(5);
  });

  for (const c of fixture.cases) {
    it(`finds the expected beat frames: ${c.name}`, () => {
      const d = createBeatDetector();
      const beats: number[] = [];
      c.frames.forEach((f, i) => {
        if (d.push(f, i * c.frameMs)) beats.push(i);
      });
      expect(beats).toEqual(c.beats);
    });
  }
});
