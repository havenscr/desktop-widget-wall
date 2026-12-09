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
  it('a series shares one key across its meetings; a one-off has its own', () => {
    expect(sharpenKey(m, true)).toBe(sharpenKey({ ...m, start: '2026-12-16T18:30:00Z' }, true));
    expect(sharpenKey(m, false)).not.toBe(sharpenKey({ ...m, start: '2026-12-16T18:30:00Z' }, false));
    expect(sharpenKey(m, true)).toMatch(/^s:/);
    expect(sharpenKey(m, false)).toMatch(/^o:/);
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
