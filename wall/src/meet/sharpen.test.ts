import { beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_SHARPEN, MAX_ENTRIES, MAX_NOTE, SHARPEN_STORAGE, loadSharpen, prune, sharpenKey, toggleHide, togglePin, useSharpenStore, validEntry } from './sharpen';

const A = 't0123456789abcdef';
const B = 't1111111111111111';
const m = { accountId: 'work', start: '2026-12-09T18:30:00Z', end: '2026-12-09T19:00:00Z', title: 'Weekly sync' };

beforeEach(() => {
  localStorage.clear();
  useSharpenStore.setState({ all: {} });
});

describe('sharpen', () => {
  it('a series shares one key by its series tag; without one each occurrence has its own; the title plays no part', () => {
    const s = { ...m, series: 's0123456789abcdef' };
    expect(sharpenKey(s)).toBe(sharpenKey({ ...s, start: '2026-12-16T18:30:00Z', end: '2026-12-16T19:00:00Z' }));
    expect(sharpenKey(s)).toBe(`s:work|s0123456789abcdef`);
    expect(sharpenKey(m)).not.toBe(sharpenKey({ ...m, start: '2026-12-16T18:30:00Z' }));
    expect(sharpenKey(m)).toBe('o:work|2026-12-09T18:30:00Z|2026-12-09T19:00:00Z');
    expect(sharpenKey(m)).toBe(sharpenKey({ ...m, title: 'Renamed' } as typeof m));
    expect(sharpenKey(s)).not.toContain('Weekly');
  });

  it('a stored entry is checked field by field', () => {
    expect(validEntry({ type: 'Kickoff', pins: [A, 'bad', 3], hidden: [B], note: 'x'.repeat(MAX_NOTE + 50), since: false, at: 5 })).toEqual({ type: 'Kickoff', pins: [A], hidden: [B], note: 'x'.repeat(MAX_NOTE), since: false, at: 5 });
    expect(validEntry({ type: 'Party' })?.type).toBeNull();
    expect(validEntry('x')).toBeNull();
  });

  it('a bad stored value loads as empty', () => {
    localStorage.setItem(SHARPEN_STORAGE, '{not json');
    expect(loadSharpen()).toEqual({});
    localStorage.setItem(SHARPEN_STORAGE, JSON.stringify({ k: { type: 'Sales' } }));
    expect(loadSharpen().k.type).toBe('Sales');
  });

  it('prune drops empty entries and keeps the newest', () => {
    const all: Record<string, typeof EMPTY_SHARPEN> = { empty: { ...EMPTY_SHARPEN, at: 9 } };
    for (let i = 0; i < MAX_ENTRIES + 5; i++) all[`k${i}`] = { ...EMPTY_SHARPEN, note: 'n', at: i };
    const kept = prune(all);
    expect(Object.keys(kept)).toHaveLength(MAX_ENTRIES);
    expect(kept.empty).toBeUndefined();
    expect(kept.k0).toBeUndefined();
    expect(kept[`k${MAX_ENTRIES + 4}`]).toBeTruthy();
  });

  it('prune evicts one-off entries before series entries, oldest first', () => {
    const all: Record<string, typeof EMPTY_SHARPEN> = { 's:work|sold': { ...EMPTY_SHARPEN, note: 'n', at: 0 } };
    for (let i = 0; i < MAX_ENTRIES; i++) all[`o:work|${i}`] = { ...EMPTY_SHARPEN, note: 'n', at: i + 1 };
    const kept = prune(all);
    expect(Object.keys(kept)).toHaveLength(MAX_ENTRIES);
    expect(kept['s:work|sold']).toBeTruthy();
    expect(kept['o:work|0']).toBeUndefined();
    expect(kept[`o:work|${MAX_ENTRIES - 1}`]).toBeTruthy();
  });

  it('hide keeps the newest id and drops the oldest past 12, like pins', () => {
    const many = Array.from({ length: 12 }, (_, i) => `t${i.toString(16).padStart(16, '0')}`);
    const out = toggleHide({ ...EMPTY_SHARPEN, hidden: many }, A);
    expect(out.hidden).toHaveLength(12);
    expect(out.hidden![11]).toBe(A);
    expect(out.hidden).not.toContain(many[0]);
    expect(validEntry({ ...EMPTY_SHARPEN, hidden: [...many, A] })!.hidden.at(-1)).toBe(A);
  });

  it('the store saves to localStorage and sends nothing anywhere', () => {
    useSharpenStore.getState().set('k', { type: 'Status check', note: 'goal: a date' });
    const saved = JSON.parse(localStorage.getItem(SHARPEN_STORAGE)!);
    expect(saved.k).toMatchObject({ type: 'Status check', note: 'goal: a date' });
  });

  it('pin leads and un-hides; hide un-pins', () => {
    const s = { ...EMPTY_SHARPEN, hidden: [A] };
    expect(togglePin(s, A)).toEqual({ pins: [A], hidden: [] });
    expect(togglePin({ ...s, pins: [A] }, A)).toEqual({ pins: [] });
    expect(toggleHide({ ...EMPTY_SHARPEN, pins: [A, B] }, A)).toEqual({ hidden: [A], pins: [B] });
    expect(toggleHide(s, A)).toEqual({ hidden: [] });
  });
});
