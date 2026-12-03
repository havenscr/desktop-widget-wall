import { act, renderHook } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { NOW_KEY, NOW_MAX, addNow, parseNow, pruneNow, readNow, removeNow, useNowSlots } from './nowStore';

beforeEach(() => localStorage.clear());

it('adds up to three and refuses a fourth', () => {
  let ids: string[] = [];
  for (const id of ['a', 'b', 'c', 'd']) ids = addNow(ids, id);
  expect(ids).toEqual(['a', 'b', 'c']);
  expect(NOW_MAX).toBe(3);
});

it('adding a task already in a slot changes nothing', () => {
  expect(addNow(['a', 'b'], 'a')).toEqual(['a', 'b']);
});

it('removes one and the freed slot takes the next', () => {
  const full = ['a', 'b', 'c'];
  const after = removeNow(full, 'b');
  expect(after).toEqual(['a', 'c']);
  expect(addNow(after, 'd')).toEqual(['a', 'c', 'd']);
});

it('prunes ids that are no longer open', () => {
  expect(pruneNow(['a', 'b', 'c'], ['a', 'c', 'z'])).toEqual(['a', 'c']);
  expect(pruneNow(['a'], [])).toEqual([]);
});

it('reads a bad stored value as empty and keeps at most three clean ids', () => {
  expect(parseNow(null)).toEqual([]);
  expect(parseNow('not json')).toEqual([]);
  expect(parseNow('{"a":1}')).toEqual([]);
  expect(parseNow('["a","a",1,"","b","c","d"]')).toEqual(['a', 'b', 'c']);
});

it('keeps the ids in localStorage, only ids', () => {
  const { result } = renderHook(() => useNowSlots());
  act(() => result.current.add('a'));
  act(() => result.current.add('b'));
  expect(JSON.parse(localStorage.getItem(NOW_KEY) ?? 'null')).toEqual(['a', 'b']);
  expect(readNow()).toEqual(['a', 'b']);
  const again = renderHook(() => useNowSlots());
  expect(again.result.current.ids).toEqual(['a', 'b']);
});

it('the hook refuses a fourth, removes, and prunes on a read', () => {
  const { result } = renderHook(() => useNowSlots());
  act(() => ['a', 'b', 'c', 'd'].forEach((id) => result.current.add(id)));
  expect(result.current.ids).toEqual(['a', 'b', 'c']);
  act(() => result.current.remove('a'));
  expect(result.current.ids).toEqual(['b', 'c']);
  act(() => result.current.prune(['c']));
  expect(result.current.ids).toEqual(['c']);
  expect(readNow()).toEqual(['c']);
});
