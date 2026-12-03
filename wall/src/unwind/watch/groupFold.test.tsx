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
/** What a browser does on a focused button: Enter clicks on keydown, Space clicks on keyup, unless the page stopped the key. jsdom has no such activation, so the test supplies it after firing the real key events. */
const press = (el: HTMLElement, key: 'Enter' | ' ') => {
  const down = fireEvent.keyDown(el, { key, code: key === ' ' ? 'Space' : 'Enter' });
  const up = fireEvent.keyUp(el, { key, code: key === ' ' ? 'Space' : 'Enter' });
  if ((key === 'Enter' && down) || (key === ' ' && up && down)) act(() => el.click());
};
/** The Group by choices live in the sort chip's menu: open it (if closed) and return the choice. */
const choice = (name: string) => {
  if (!document.querySelector('.w-sortmenu')) fireEvent.click(document.querySelector<HTMLButtonElement>('.w-sortchip')!);
  return [...document.querySelectorAll<HTMLButtonElement>('.w-sortmenu .w-sortgroup [role="menuitemradio"]')].find((b) => b.textContent === name)!;
};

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
  it('keeps the chips while grown and offers None, Type, Tag, Playlist in the sort menu', async () => {
    render(<WatchCard />);
    expect(document.querySelector('.w-chips')).not.toBeNull();
    expect(document.querySelector('.w-gseg')).toBeNull();
    await grow();
    expect(document.querySelector('.w-chips')).not.toBeNull();
    expect(document.querySelector('.w-gseg')).toBeNull();
    fireEvent.click(document.querySelector<HTMLButtonElement>('.w-sortchip')!);
    expect([...document.querySelectorAll('.w-sortmenu .w-sortgroup [role="menuitemradio"]')].map((b) => b.textContent)).toEqual(['None', 'Type', 'Tag', 'Playlist']);
    expect(heads()).toHaveLength(0);
  });

  it('groups by type, saves the choice, and None shows no groups', async () => {
    render(<WatchCard />);
    await grow();
    fireEvent.click(choice('Type'));
    expect(heads().map((h) => h.getAttribute('aria-label'))).toEqual(['Live, 1', 'Videos, 1', 'Playlists, 1', 'Twitch, 1']);
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!).group).toBe('type');
    expect(choice('Type').getAttribute('aria-checked')).toBe('true');
    fireEvent.click(choice('None'));
    expect(heads()).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!).group).toBe('none');
  });

  it('clearing a chip filter with All works while the card is grown', async () => {
    useListView.getState().setGroup('type');
    render(<WatchCard />);
    await grow();
    const chip = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.w-chips .w-chip')].find((c) => c.getAttribute('aria-label')?.startsWith(`${name},`))!;
    fireEvent.click(chip('Live'));
    expect(rows()).toEqual(['live:Abcdefghij2']);
    expect(card().classList.contains('grown')).toBe(true);
    fireEvent.click(chip('All'));
    expect(rows()).toHaveLength(4);
    expect(chip('All').getAttribute('aria-pressed')).toBe('true');
    expect(card().classList.contains('grown')).toBe(true);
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

  it('takes the keyboard: a focused header folds on Enter and unfolds on Space, with the key left to the button', async () => {
    useListView.getState().setGroup('type');
    render(<WatchCard />);
    await grow();
    const head = heads()[1]!;
    head.focus();
    expect(document.activeElement).toBe(head);
    expect(head.tabIndex).toBe(0);
    expect(head.disabled).toBe(false);
    press(head, 'Enter');
    expect(heads()[1]!.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(heads()[1]);
    press(heads()[1]!, ' ');
    expect(heads()[1]!.getAttribute('aria-expanded')).toBe('true');
    expect(rows()).toHaveLength(4);
  });

  it('opens the rename field of an item in two tags once, in its first place, and in the next place when the first is folded', async () => {
    useListView.getState().setGroup('tag');
    render(<WatchCard />);
    await grow();
    const where = () => {
      const fields = [...document.querySelectorAll('.w-name-in')];
      return fields.map((f) => {
        let el = f.closest('li')?.previousElementSibling ?? null;
        while (el && !el.classList.contains('w-gli')) el = el.previousElementSibling;
        return el?.querySelector('.w-ghead')?.getAttribute('aria-label');
      });
    };
    await act(async () => useWatchStore.getState().setEditing('video:Abcdefghij1'));
    expect(where()).toEqual(['#lofi, 2']);
    fireEvent.click(heads()[0]!);
    expect(where()).toEqual(['#focus, 1']);
  });

  it('sorts the items inside each group by the chosen order', async () => {
    localStorage.setItem(
      SAVED_KEY,
      JSON.stringify([
        { kind: 'video', id: 'Abcdefghij3', label: 'Zeta', tags: ['lofi'], plays: 9 },
        { kind: 'video', id: 'Abcdefghij4', label: 'Alpha', tags: ['lofi'], plays: 1 },
        { kind: 'video', id: 'Abcdefghij5', label: 'Mid', tags: ['lofi'], plays: 5 },
        { kind: 'live', id: 'Abcdefghij6', label: 'Beta live', tags: ['lofi'] },
      ]),
    );
    resetWatch();
    useWatchStore.getState().setTab('watch');
    useListView.getState().setGroup('type');
    useListView.getState().setSort('name');
    render(<WatchCard />);
    await grow();
    const labels = () => [...document.querySelectorAll('.w-list .w-gli, .w-list .w-item .w-label')].map((e) => (e.classList.contains('w-gli') ? '#' + e.querySelector('.w-ghead')!.getAttribute('aria-label') : e.textContent));
    expect(labels()).toEqual(['#Live, 1', 'Beta live', '#Videos, 3', 'Alpha', 'Mid', 'Zeta']);
    act(() => useListView.getState().setSort('plays'));
    expect(labels()).toEqual(['#Live, 1', 'Beta live', '#Videos, 3', 'Zeta', 'Mid', 'Alpha']);
  });

  it('keeps the chip chosen at rest pressed while grown, with no pill row', async () => {
    useListView.getState().setChip('live');
    render(<WatchCard />);
    expect(rows()).toEqual(['live:Abcdefghij2']);
    await grow();
    expect(document.querySelector('.w-chipclear')).toBeNull();
    expect(document.querySelector('.w-pillrow')).toBeNull();
    expect(document.querySelector('.w-chip.on .w-chip-name')!.textContent).toBe('Live');
    expect(rows()).toEqual(['live:Abcdefghij2']);
  });

  it('says in the sort menu which grouping is on, and the sort chip is on with it', async () => {
    useListView.getState().setGroup('tag');
    render(<WatchCard />);
    await grow();
    expect(document.querySelector('.w-sortchip')!.classList.contains('on')).toBe(true);
    expect(choice('Tag').getAttribute('aria-checked')).toBe('true');
    expect(choice('Type').getAttribute('aria-checked')).toBe('false');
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
    expect(choice('Tag').getAttribute('aria-checked')).toBe('true');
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
