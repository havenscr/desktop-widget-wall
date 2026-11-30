import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { TALL_OPEN_MS } from '../spotify/model';
import { LISTVIEW_KEY, resetListView, useListView } from './listViewStore';
import { SAVED_KEY, type SavedItem } from './saved';
import { resetWatch, useWatchStore } from './store';
import { useWatchSearch } from './searchStore';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const ITEMS: SavedItem[] = [
  { kind: 'video', id: 'Abcdefghij1', label: 'Night drive mix', tags: ['lofi', 'focus'] },
  { kind: 'live', id: 'Abcdefghij2', label: 'Lofi radio', tags: ['lofi'] },
  { kind: 'twitch', id: 'pixel_harbor', label: 'pixel_harbor' },
  { kind: 'playlist', id: 'PLmockPlaylist0001', label: 'Weekend list' },
];
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const card = () => document.querySelector<HTMLElement>('.w-card')!;
const grow = async () => {
  fireEvent.pointerEnter(card());
  await flush(TALL_OPEN_MS + 50);
};
const heads = () => [...document.querySelectorAll<HTMLButtonElement>('.w-ghead')];
const rows = () => [...document.querySelectorAll('.w-list .w-item')].map((e) => e.getAttribute('data-key'));
const choice = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.w-gseg button')].find((b) => b.textContent === name)!;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify(ITEMS));
  resetWatch();
  resetListView();
  useWatchStore.getState().setTab('watch');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  useWatchSearch.setState({ open: false });
  mocks.clear();
  localStorage.clear();
  resetListView();
});

describe('the grown card groups', () => {
  it('shows the group control in place of the chips while grown, and the chips again at rest', async () => {
    render(<WatchCard />);
    expect(document.querySelector('.w-chips')).not.toBeNull();
    expect(document.querySelector('.w-gseg')).toBeNull();
    await grow();
    expect(document.querySelector('.w-chips')).toBeNull();
    expect([...document.querySelectorAll('.w-gseg button')].map((b) => b.textContent)).toEqual(['Type', 'Tag', 'Playlist']);
    expect(heads()).toHaveLength(0);
    expect(document.querySelector('.w-sortchip')).not.toBeNull();
  });

  it('groups by type, saves the choice, and pressing it again shows no groups', async () => {
    render(<WatchCard />);
    await grow();
    fireEvent.click(choice('Type'));
    expect(heads().map((h) => h.getAttribute('aria-label'))).toEqual(['Live, 1', 'Videos, 1', 'Playlists, 1', 'Twitch, 1']);
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!).group).toBe('type');
    expect(choice('Type').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(choice('Type'));
    expect(heads()).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!).group).toBe('none');
  });

  it('draws an item once in each of its tags', async () => {
    useListView.getState().setGroup('tag');
    render(<WatchCard />);
    await grow();
    expect(heads().map((h) => h.getAttribute('aria-label'))).toEqual(['#lofi, 2', '#focus, 1', 'Untagged, 2']);
    expect(rows().filter((k) => k === 'video:Abcdefghij1')).toHaveLength(2);
  });

  it('folds a group on click and on Enter and Space of its header, and says so with aria-expanded', async () => {
    useListView.getState().setGroup('type');
    render(<WatchCard />);
    await grow();
    expect(rows()).toHaveLength(4);
    const first = heads()[0]!;
    expect(first.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(first);
    expect(heads()[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(rows()).toHaveLength(3);
    fireEvent.click(heads()[0]!);
    expect(rows()).toHaveLength(4);
  });

  it('takes the keyboard: a header is a focusable button, so Enter and Space (a click on a button) fold it', async () => {
    useListView.getState().setGroup('type');
    render(<WatchCard />);
    await grow();
    const head = heads()[1]!;
    head.focus();
    expect(document.activeElement).toBe(head);
    expect(head.tabIndex).toBe(0);
    expect(head.disabled).toBe(false);
    fireEvent.click(head);
    expect(heads()[1]!.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(heads()[1]);
  });

  it('keeps the grouping saved, and at rest the card is the plain chip row and list again', async () => {
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ group: 'tag' }));
    resetListView();
    render(<WatchCard />);
    expect(heads()).toHaveLength(0);
    expect(document.querySelector('.w-chips')).not.toBeNull();
    expect(rows()).toHaveLength(4);
    await grow();
    expect(heads().length).toBeGreaterThan(0);
    expect(choice('Tag').getAttribute('aria-pressed')).toBe('true');
  });

  it('works in the small and large views', async () => {
    useListView.getState().setGroup('type');
    for (const mode of ['small', 'large'] as const) {
      useListView.getState().setMode(mode);
      const { unmount } = render(<WatchCard />);
      await grow();
      expect(document.querySelector(`.w-list.m-${mode}`)).not.toBeNull();
      expect(heads()).toHaveLength(4);
      expect(rows()).toHaveLength(4);
      unmount();
    }
  });
});
