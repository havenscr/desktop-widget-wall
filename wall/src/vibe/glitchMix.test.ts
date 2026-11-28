import { describe, expect, it } from 'vitest';
import type { MixLook } from '../horizon/vibeSettings';
import { BIGGEST_DROP_STRENGTH, BIG_DROP_STRENGTH, hitKindOf, newRotation, pickLooks, type HitKind, type LookPair } from './glitchMix';
import { DROP_MIN_STRENGTH } from '../audio/energy';

const T = 0, S = 1, R = 2, F = 3;
const ALL: MixLook[] = ['tear', 'split', 'roll', 'flash'];

function run(checked: MixLook[], kinds: HitKind[]): number[][] {
  const rot = newRotation();
  const out: LookPair = { a: 0, b: -1 };
  return kinds.map((k) => {
    pickLooks(checked, k, rot, out);
    return [out.a, out.b];
  });
}

describe('which look a hit gets in Mix', () => {
  it('sorts strength into light, big and biggest by the exported bars', () => {
    expect(BIG_DROP_STRENGTH).toBeGreaterThan(DROP_MIN_STRENGTH);
    expect(BIGGEST_DROP_STRENGTH).toBeGreaterThan(BIG_DROP_STRENGTH);
    expect(hitKindOf(DROP_MIN_STRENGTH)).toBe('light');
    expect(hitKindOf(BIG_DROP_STRENGTH)).toBe('big');
    expect(hitKindOf(0.74)).toBe('big');
    expect(hitKindOf(BIGGEST_DROP_STRENGTH)).toBe('biggest');
    expect(hitKindOf(1)).toBe('biggest');
  });

  it('big drops alternate Tear and Flash, light hits alternate Split and Roll, each group on its own', () => {
    expect(run(ALL, ['big', 'big', 'big', 'big']).map((x) => x[0])).toEqual([T, F, T, F]);
    expect(run(ALL, ['light', 'light', 'light', 'light']).map((x) => x[0])).toEqual([S, R, S, R]);
    expect(run(ALL, ['big', 'light', 'big', 'light']).map((x) => x[0])).toEqual([T, S, F, R]);
    expect(run(ALL, ['big', 'light']).every((x) => x[1] === -1)).toBe(true);
  });

  it('never repeats while a group has two looks checked', () => {
    const picks = run(['tear', 'flash', 'split'], Array(20).fill('big')).map((x) => x[0]);
    for (let i = 1; i < picks.length; i++) expect(picks[i]).not.toBe(picks[i - 1]);
  });

  it('a group with nothing checked borrows the other group', () => {
    expect(run(['tear', 'flash'], ['light', 'light', 'light']).map((x) => x[0])).toEqual([T, F, T]);
    expect(run(['split', 'roll'], ['big', 'big', 'big']).map((x) => x[0])).toEqual([S, R, S]);
    expect(run(['roll'], ['big', 'light'])).toEqual([[R, -1], [R, -1]]);
  });

  it('one look checked plays just that look for every hit, the biggest included', () => {
    for (const l of ALL) {
      const all = run([l], ['light', 'big', 'biggest', 'light', 'biggest']);
      for (const x of all) expect(x).toEqual([ALL.indexOf(l), -1]);
    }
  });

  it('the biggest drop pairs Tear with Flash when both are checked', () => {
    expect(run(ALL, ['biggest'])).toEqual([[T, F]]);
    expect(run(['tear', 'flash'], ['biggest'])).toEqual([[T, F]]);
  });

  it('the biggest drop pairs a lone bold look with a light one', () => {
    expect(run(['tear', 'split', 'roll'], ['biggest', 'biggest'])).toEqual([[T, S], [T, R]]);
    expect(run(['flash', 'roll'], ['biggest'])).toEqual([[F, R]]);
  });

  it('with no bold look checked the biggest drop pairs two light looks, else plays one', () => {
    expect(run(['split', 'roll'], ['biggest'])).toEqual([[S, R]]);
    expect(run(['split'], ['biggest'])).toEqual([[S, -1]]);
  });

  it('a big drop and a light hit are always one look', () => {
    for (const x of run(ALL, ['big', 'light', 'big'])) expect(x[1]).toBe(-1);
  });
});
