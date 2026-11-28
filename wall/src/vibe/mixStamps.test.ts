import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_VIBE, type VibeSettings } from '../horizon/vibeSettings';
import * as glitchMix from './glitchMix';
import { BIGGEST_DROP_STRENGTH } from './glitchMix';
import { createVibeState, noteBeatHit, noteDrop, noteTry } from './mix';

const mixOf = (looks: VibeSettings['mixLooks'], extra: Partial<VibeSettings> = {}): VibeSettings => ({ ...DEFAULT_VIBE, dropGlitch: 'mix', mixLooks: looks, ...extra });
/** The look numbers a stamp holds, newest drop last: [first look, second look]. */
const stampAt = (s: ReturnType<typeof createVibeState>, t: number): number[] => {
  const i = s.drops.indexOf(t);
  return [s.look[i], s.look2[i]];
};

describe('stamps in Mix', () => {
  it('a single look stamps itself, and no settings stamp Tear', () => {
    const s = createVibeState();
    noteDrop(s, 1, 1, { ...DEFAULT_VIBE, dropGlitch: 'roll' });
    noteDrop(s, 20, 1);
    expect(stampAt(s, 1)).toEqual([2, -1]);
    expect(stampAt(s, 20)).toEqual([0, -1]);
  });

  it('big drops step Tear then Flash; small lifts step Split then Roll', () => {
    const s = createVibeState();
    const cfg = mixOf(['tear', 'split', 'roll', 'flash']);
    noteDrop(s, 10, 0.7, cfg);
    noteDrop(s, 20, 0.7, cfg);
    noteDrop(s, 30, 0.62, cfg);
    noteDrop(s, 40, 0.62, cfg);
    expect([10, 20, 30, 40].map((t) => stampAt(s, t))).toEqual([[0, -1], [3, -1], [1, -1], [2, -1]]);
  });

  it('the biggest drop plays Tear and Flash together, one look when only one is checked', () => {
    const s = createVibeState();
    noteDrop(s, 10, BIGGEST_DROP_STRENGTH, mixOf(['tear', 'split', 'roll', 'flash']));
    noteDrop(s, 20, 1, mixOf(['tear']));
    expect(stampAt(s, 10)).toEqual([0, 3]);
    expect(stampAt(s, 20)).toEqual([0, -1]);
  });

  it('a beat hit is always a light look, even with only bold looks checked', () => {
    const s = createVibeState();
    expect(noteBeatHit(s, 10, 1, mixOf(['tear', 'split', 'roll', 'flash'], { beatHits: 'light' }))).toBe(true);
    expect(stampAt(s, 10)).toEqual([1, -1]);
    // Only bold looks checked: the light group borrows them, so the beat hit takes the next bold look, one look.
    const b = createVibeState();
    expect(noteBeatHit(b, 10, 1, mixOf(['tear', 'flash'], { beatHits: 'light' }))).toBe(true);
    expect(noteBeatHit(b, 20, 1, mixOf(['tear', 'flash'], { beatHits: 'light' }))).toBe(true);
    expect([10, 20].map((t) => stampAt(b, t))).toEqual([[0, -1], [3, -1]]);
  });

  it('a beat hit asks the picker for the light kind, and a drop for its own strength', () => {
    const kinds: string[] = [];
    const spy = vi.spyOn(glitchMix, 'pickLooks').mockImplementation((_c, kind, _r, out) => {
      kinds.push(kind);
      out.a = 0;
      out.b = -1;
      return out;
    });
    try {
      const s = createVibeState();
      noteBeatHit(s, 10, 1, mixOf(['tear', 'flash'], { beatHits: 'light' }));
      noteDrop(s, 20, 0.7, mixOf(['tear', 'flash']));
      expect(kinds).toEqual(['light', 'big']);
    } finally {
      spy.mockRestore();
    }
  });

  it('a stamp made in Mix is marked mixed, a single look is not, and Off stamps no look', () => {
    const s = createVibeState();
    noteDrop(s, 1, 1, mixOf(['tear', 'split']));
    noteDrop(s, 2, 1, { ...DEFAULT_VIBE, dropGlitch: 'roll' });
    noteDrop(s, 3, 1, { ...DEFAULT_VIBE, dropGlitch: 'off' });
    expect([1, 2, 3].map((t) => s.mixed[s.drops.indexOf(t)])).toEqual([1, 0, 0]);
    expect(stampAt(s, 3)).toEqual([-1, -1]);
  });

  it('Try it steps through every checked look, with no music', () => {
    const s = createVibeState();
    const cfg = mixOf(['tear', 'split', 'roll', 'flash']);
    for (let i = 0; i < 4; i++) noteTry(s, 10 * (i + 1), cfg);
    expect([10, 20, 30, 40].map((t) => stampAt(s, t))).toEqual([[0, -1], [1, -1], [2, -1], [3, -1]]);
  });

  it('Try it with Tear and Roll checked alternates Tear, Roll', () => {
    const s = createVibeState();
    const cfg = mixOf(['tear', 'roll']);
    for (let i = 0; i < 4; i++) noteTry(s, 10 * (i + 1), cfg);
    expect([10, 20, 30, 40].map((t) => stampAt(s, t))).toEqual([[0, -1], [2, -1], [0, -1], [2, -1]]);
  });

  it('Try it with only light looks checked borrows them, and a single look is just that look', () => {
    const s = createVibeState();
    noteTry(s, 10, mixOf(['split', 'roll']));
    noteTry(s, 20, mixOf(['split', 'roll']));
    noteTry(s, 30, { ...DEFAULT_VIBE, dropGlitch: 'flash' });
    expect([10, 20, 30].map((t) => stampAt(s, t))).toEqual([[1, -1], [2, -1], [3, -1]]);
  });

  it('Try it with no look checked falls back to Tear', () => {
    const s = createVibeState();
    noteTry(s, 10, mixOf([]));
    expect(stampAt(s, 10)).toEqual([0, -1]);
  });
});
