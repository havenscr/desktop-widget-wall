import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { TALL_CLOSE_MS, TALL_OPEN_MS } from '../spotify/model';
import { SAVED_KEY, type SavedItem } from './saved';
import { resetWatch, useWatchStore } from './store';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

// The search row sits right under the card head; a click there opens the history in place, so resting on it must not grow the card.
const ITEMS: SavedItem[] = Array.from({ length: 12 }, (_, i) => ({ kind: 'twitch', id: `channel_${i}`, label: `Channel ${i}` }) as SavedItem);
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const card = () => document.querySelector<HTMLElement>('.w-card')!;
const grown = () => card().classList.contains('grown');
const input = () => screen.getByLabelText('Search or paste a link') as HTMLInputElement;
const save = () => document.querySelector<HTMLElement>('.w-field .w-add')!;
const row = () => document.querySelector<HTMLElement>('.w-card .w-row')!;
/** The pointer moves onto `to` (from `from`, or from outside the card): pointerover bubbles, and React makes the enter and leave events from it. */
const point = (to: Element, from: Element | null = null) => fireEvent.pointerOver(to, { relatedTarget: from });
const leaveCard = (from: Element) => fireEvent.pointerOut(from, { relatedTarget: document.body });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify(ITEMS));
  resetWatch();
  resetTip();
  useWatchStore.getState().setTab('watch');
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
  localStorage.clear();
});

describe('the Watch search row is calm', () => {
  it('a pointer resting on the field never grows the card', async () => {
    render(<WatchCard />);
    point(input());
    await flush(TALL_OPEN_MS * 4);
    expect(grown()).toBe(false);
  });

  it('a pointer resting on the Save button never grows the card', async () => {
    render(<WatchCard />);
    point(save());
    await flush(TALL_OPEN_MS * 4);
    expect(grown()).toBe(false);
  });

  it('resting on the list still grows the card after the usual wait', async () => {
    render(<WatchCard />);
    point(row());
    await flush(TALL_OPEN_MS - 50);
    expect(grown()).toBe(false);
    await flush(50);
    expect(grown()).toBe(true);
  });

  it('moving from the list onto the field before the wait ends cancels it, and back onto the list starts it again', async () => {
    render(<WatchCard />);
    point(row());
    await flush(TALL_OPEN_MS - 100);
    point(input(), row());
    await flush(TALL_OPEN_MS * 4);
    expect(grown()).toBe(false);
    point(row(), input());
    await flush(TALL_OPEN_MS);
    expect(grown()).toBe(true);
  });

  it('a card already grown stays grown on the field, and shrinks as usual once the pointer leaves the card', async () => {
    render(<WatchCard />);
    point(row());
    await flush(TALL_OPEN_MS);
    expect(grown()).toBe(true);
    point(input(), row());
    await flush(TALL_CLOSE_MS * 4);
    expect(grown()).toBe(true);
    leaveCard(input());
    await flush(TALL_CLOSE_MS - 50);
    expect(grown()).toBe(true);
    await flush(50);
    expect(grown()).toBe(false);
  });

  it('a grown card left and re-entered straight onto the field within the close wait stays grown', async () => {
    render(<WatchCard />);
    point(row());
    await flush(TALL_OPEN_MS);
    expect(grown()).toBe(true);
    leaveCard(row());
    await flush(TALL_CLOSE_MS - 200);
    point(input());
    await flush(TALL_CLOSE_MS * 4);
    expect(grown()).toBe(true);
  });

  it('the same holds when the pointer comes back in on Save', async () => {
    render(<WatchCard />);
    point(row());
    await flush(TALL_OPEN_MS);
    leaveCard(row());
    await flush(TALL_CLOSE_MS - 200);
    point(save());
    await flush(TALL_CLOSE_MS * 4);
    expect(grown()).toBe(true);
  });

  it('a mouse click in a field that holds text does not grow the card', async () => {
    render(<WatchCard />);
    fireEvent.change(input(), { target: { value: 'night drive' } });
    await flush();
    point(input());
    fireEvent.pointerDown(input());
    act(() => input().focus());
    fireEvent.click(input());
    await flush(TALL_OPEN_MS * 4);
    expect(document.activeElement).toBe(input());
    expect(grown()).toBe(false);
  });

  it('keyboard focus arriving in the field still grows the card at once', async () => {
    render(<WatchCard />);
    fireEvent.change(input(), { target: { value: 'night drive' } });
    await flush();
    act(() => input().focus());
    await flush();
    expect(grown()).toBe(true);
  });

  it('a click on the empty field still opens the history', async () => {
    render(<WatchCard />);
    point(input());
    fireEvent.click(input());
    await flush();
    expect(card().classList.contains('own-tall')).toBe(true);
  });
});

// jsdom draws nothing, so the box's place is its place among the card's rows: the same node, second, right under the head.
const fieldPlace = () => {
  const field = document.querySelector('.w-card > .w-field')!;
  return { field, index: [...card().children].indexOf(field), above: field.previousElementSibling?.className };
};

describe('the Watch search row stays under the card head', () => {
  it('keeps its node and its place when a click on the empty field opens the history', async () => {
    render(<WatchCard />);
    const before = fieldPlace();
    expect(before.index).toBe(1);
    expect(before.above).toBe('u-card-head');
    point(input());
    fireEvent.click(input());
    await flush();
    expect(document.querySelector('.w-card .wh')).not.toBeNull();
    expect(fieldPlace()).toEqual(before);
  });
});

describe('the Watch search field has no tip', () => {
  it('shows no hover card and reads Search YouTube, or paste any link', async () => {
    render(
      <>
        <WatchCard />
        <HoverTipLayer />
      </>,
    );
    expect(input().placeholder).toBe('Search YouTube, or paste any link');
    expect(input().getAttribute('title')).toBeNull();
    fireEvent.mouseEnter(input());
    await flush(1000);
    expect(document.querySelector('.hover-tip')).toBeNull();
    fireEvent.focus(input());
    await flush(1000);
    expect(document.querySelector('.hover-tip')).toBeNull();
  });
});
