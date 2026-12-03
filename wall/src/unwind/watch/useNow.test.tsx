import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useNow } from './useNow';

describe('useNow', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('refreshes at least hourly', () => {
    vi.setSystemTime(new Date(2026, 11, 2, 8, 0, 0));
    const { result } = renderHook(() => useNow());
    const first = result.current;
    act(() => void vi.advanceTimersByTime(3_600_000 + 10));
    expect(result.current - first).toBeGreaterThanOrEqual(3_600_000);
  });
  it('refreshes at local midnight', () => {
    vi.setSystemTime(new Date(2026, 11, 2, 23, 59, 30));
    const { result } = renderHook(() => useNow());
    expect(new Date(result.current).getDate()).toBe(2);
    act(() => void vi.advanceTimersByTime(31_000));
    expect(new Date(result.current).getDate()).toBe(3);
  });
  it('stops its timer on unmount', () => {
    const { unmount } = renderHook(() => useNow());
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
