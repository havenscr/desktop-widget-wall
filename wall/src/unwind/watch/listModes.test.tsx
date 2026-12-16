// @ts-ignore node's own file call; the stylesheet rules are read as text.
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, getByRole, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { TALL_CLOSE_MS, TALL_OPEN_MS } from '../spotify/model';
import { CARD_COLLAPSE_MS } from './useListGrow';
import { ROW_H } from './ListRows';
import { LISTVIEW_KEY, parseListView, resetListView, useListView } from './listViewStore';
import { ownThumb } from './OwnParts';
import { SAVED_KEY, type SavedItem } from './saved';
import { resetWatch, useWatchStore } from './store';
import { useWatchSearch } from './searchStore';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const ITEMS: SavedItem[] = [
  { kind: 'video', id: 'Abcdefghij1', label: 'Night drive mix', seconds: 125, views: 12_400 },
  { kind: 'live', id: 'Abcdefghij2', label: 'Lofi radio' },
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
/** Grown in the list view (a row at rest shows no date or count). */
const growList = async () => {
  act(() => useListView.getState().setHover('list'));
  await grow();
};
const cell = (name: string) => document.querySelector<HTMLButtonElement>(`.w-modes button[aria-label="${name}"]`)!;
const realThumb = ownThumb.url;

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
  ownThumb.url = realThumb;
  resetListView();
});

describe('the grown card view switch', () => {
  it('is in the head at rest and grown, with three named cells', async () => {
    render(<WatchCard />);
    const names = () => [...document.querySelectorAll('.w-modes button')].map((b) => b.getAttribute('aria-label'));
    expect(names()).toEqual(['List', 'Small pictures', 'Large pictures']);
    await grow();
    expect(card().classList.contains('grown')).toBe(true);
    expect([...document.querySelectorAll('.w-modes button')].map((b) => b.getAttribute('aria-label'))).toEqual(['List', 'Small pictures', 'Large pictures']);
    expect(cell('Small pictures').getAttribute('aria-pressed')).toBe('true');
  });

  it('draws the chosen view only while grown: at rest the card keeps its own view, the plain list at first', async () => {
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ hover: 'large', library: 'large' }));
    resetListView();
    render(<WatchCard />);
    expect(document.querySelector('.w-list.m-large')).toBeNull();
    expect(document.querySelector('.w-thumbpic')).toBeNull();
    await grow();
    expect(document.querySelector('.w-list.m-large')).not.toBeNull();
    expect(cell('Large pictures').getAttribute('aria-pressed')).toBe('true');
    fireEvent.pointerLeave(card());
    await flush(5000);
    expect(card().classList.contains('grown')).toBe(false);
    await flush(CARD_COLLAPSE_MS + 50);
    expect(document.querySelector('.w-list.m-large')).toBeNull();
    expect(document.querySelector('.w-thumbpic')).toBeNull();
  });

  it('keeps the chosen view in wall2-watch-listview', async () => {
    render(<WatchCard />);
    await grow();
    fireEvent.click(cell('Small pictures'));
    expect(JSON.parse(localStorage.getItem('wall2-watch-listview')!).hover).toBe('small');
    expect(document.querySelector('.w-list.m-small')).not.toBeNull();
  });

  it('starts each size at its own view, and ignores a stored value that is not one, the old shared view included', () => {
    const sizes = (v: unknown) => {
      const { rest, hover, library } = parseListView(typeof v === 'string' ? v : JSON.stringify(v));
      return [rest, hover, library];
    };
    const defaults = ['list', 'small', 'large'];
    expect(sizes('not json')).toEqual(defaults);
    expect(sizes({ rest: 'huge', hover: 7, library: null })).toEqual(defaults);
    // Large tiles do not fit the card at rest.
    expect(sizes({ rest: 'large' })).toEqual(defaults);
    expect(sizes({ rest: 'small', hover: 'large', library: 'list' })).toEqual(['small', 'large', 'list']);
    expect(parseListView(JSON.stringify({ mode: 'list', chip: 'live', group: 'tag' }))).toMatchObject({ rest: 'list', hover: 'small', library: 'large', chip: 'live', group: 'tag' });
  });

  it('keeps the rest view chosen in the sort menu apart from the hover view, with no date or count on the row', async () => {
    render(<WatchCard />);
    await grow();
    fireEvent.click(document.querySelector('.w-sortchip')!);
    fireEvent.click([...document.querySelectorAll<HTMLElement>('.w-sortrest [role="menuitemradio"]')].find((b) => b.textContent === 'Small pictures')!);
    expect(useListView.getState()).toMatchObject({ rest: 'small', hover: 'small', library: 'large' });
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!)).toMatchObject({ rest: 'small', hover: 'small', library: 'large' });
    cleanup();
    render(<WatchCard />);
    expect(document.querySelector('.w-list.m-small')).not.toBeNull();
    expect(document.querySelector('.w-list :is(.w-sub, .w-count)')).toBeNull();
  });
});

describe('the small and large views', () => {
  it('shows a picture for a video and a live stream, and the kind glyph tile for Twitch and a playlist', async () => {
    ownThumb.url = (id) => `data:image/svg+xml;utf8,${id}`;
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ hover: 'small', library: 'small' }));
    resetListView();
    render(<WatchCard />);
    await grow();
    const rows = [...document.querySelectorAll<HTMLElement>('.w-list li.w-item')];
    expect(rows).toHaveLength(4);
    const pic = (i: number) => rows[i]!.querySelector('.w-thumbpic')!;
    expect(pic(0).tagName).toBe('IMG');
    expect(pic(1).tagName).toBe('IMG');
    for (const i of [0, 1]) {
      expect(pic(i).getAttribute('alt')).toBe('');
      expect(pic(i).getAttribute('loading')).toBe('lazy');
    }
    expect(pic(2).tagName).toBe('SPAN');
    expect(pic(2).classList.contains('tile')).toBe(true);
    expect(pic(3).classList.contains('tile')).toBe(true);
    expect(pic(2).querySelector('svg')).not.toBeNull();
  });

  it('asks the real picture host for the id, only for a valid video id', async () => {
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ hover: 'large', library: 'large' }));
    resetListView();
    render(<WatchCard />);
    await grow();
    const imgs = [...document.querySelectorAll('img.w-thumbpic')].map((i) => i.getAttribute('src'));
    expect(imgs).toEqual(['https://i.ytimg.com/vi/Abcdefghij1/mqdefault.jpg', 'https://i.ytimg.com/vi/Abcdefghij2/mqdefault.jpg']);
  });

  it.each(['small', 'large'] as const)('keeps the row actions and names working in the %s view', async (mode) => {
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ hover: mode, library: mode }));
    resetListView();
    render(<WatchCard />);
    await grow();
    // the name of a row stays its accessible name, with no picture text added
    const play = document.querySelector<HTMLButtonElement>('.w-list li[data-key="video:Abcdefghij1"] .w-play')!;
    expect(play.getAttribute('aria-label')).toBe('Night drive mix');
    expect(getByRole(document.body, 'button', { name: 'Night drive mix' })).toBe(play);
    expect(play.querySelector('img')!.getAttribute('alt')).toBe('');
    // rename, add to a playlist, row menu, remove, play
    expect(document.querySelector('button[aria-label="Rename Night drive mix"]')).not.toBeNull();
    fireEvent.click(document.querySelector('button[aria-label="Add Night drive mix to a playlist"]')!);
    await flush();
    expect(document.querySelector('.watt-menu, [role="menu"]')).not.toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.contextMenu(play.parentElement!);
    await flush();
    expect(document.querySelector('.w-rowmenu')).not.toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await flush();
    fireEvent.click(document.querySelector('button[aria-label="Rename Night drive mix"]')!);
    await flush();
    expect(useWatchStore.getState().editing).toBe('video:Abcdefghij1');
    useWatchStore.getState().setEditing(null);
    await flush();
    fireEvent.click(document.querySelector('.w-list li[data-key="twitch:pixel_harbor"] .w-play')!);
    expect(useWatchStore.getState().playing?.id).toBe('pixel_harbor');
    fireEvent.click(document.querySelector('button[aria-label="Remove Lofi radio"]')!);
    expect(useWatchStore.getState().saved.map((i) => i.id)).not.toContain('Abcdefghij2');
  });

  it('shows the length and views at the right of a small row and under the large picture', async () => {
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ hover: 'small', library: 'small' }));
    resetListView();
    render(<WatchCard />);
    await grow();
    expect(document.querySelector('.w-sub')!.textContent).toBe('2:05 · 12K views');
    fireEvent.click(cell('Large pictures'));
    expect(document.querySelector('.w-len')!.textContent).toBe('2:05');
    expect(document.querySelector('.w-sub')!.textContent).toBe('12K views');
  });
});

describe('the saved date on a row', () => {
  const DAY = 86_400_000;
  const dated = (fresh: boolean) => {
    const base = Date.now();
    const items: SavedItem[] = [
      { kind: 'video', id: 'Abcdefghij1', label: 'Night drive mix', seconds: 125, views: 12_400, ...(fresh ? { addedAt: base - 2 * DAY } : {}) },
      { kind: 'playlist', id: 'PLmockPlaylist0001', label: 'Weekend list', addedAt: base - 21 * DAY },
    ];
    localStorage.setItem(SAVED_KEY, JSON.stringify(items));
    resetWatch();
    useWatchStore.getState().setTab('watch');
  };
  it('trails the list row, in the slot of the YouTube tag', async () => {
    dated(true);
    render(<WatchCard />);
    expect(document.querySelector('.w-when')).toBeNull();
    await growList();
    const whens = [...document.querySelectorAll('.w-row .w-when')].map((e) => e.textContent);
    expect(whens).toEqual(['saved 2d ago', 'saved 3w ago']);
  });
  it('shows no date for an item without addedAt', async () => {
    dated(false);
    render(<WatchCard />);
    expect(document.querySelector('.w-when')).toBeNull();
    await growList();
    expect([...document.querySelectorAll('.w-row .w-when')].map((e) => e.textContent)).toEqual(['saved 3w ago']);
  });
  it('puts the date in the row button\'s accessible name, spelled out', async () => {
    dated(true);
    render(<WatchCard />);
    const names = [...document.querySelectorAll('.w-row .w-play')].map((e) => e.getAttribute('aria-label'));
    expect(names).toEqual(['Night drive mix, saved 2 days ago', 'Weekend list, saved 3 weeks ago']);
  });
  it('keeps the plain title for a row with no date', async () => {
    dated(false);
    render(<WatchCard />);
    expect(document.querySelector('.w-row .w-play')!.getAttribute('aria-label')).toBe('Night drive mix');
  });
  it('replaces the YouTube tag of a playlist with the date, and shows the tag when no date shows', async () => {
    dated(true);
    const { unmount } = render(<WatchCard />);
    await growList();
    expect([...document.querySelectorAll('.w-row .w-count')].map((e) => e.textContent)).toEqual(['saved 2d ago', 'saved 3w ago']);
    unmount();
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'playlist', id: 'PLmockPlaylist0001', label: 'Weekend list' }]));
    resetWatch();
    useWatchStore.getState().setTab('watch');
    render(<WatchCard />);
    await growList();
    expect([...document.querySelectorAll('.w-row .w-count')].map((e) => e.textContent)).toEqual(['YouTube']);
  });
  it('drops the year from the small view sub line only', async () => {
    const old = new Date(2025, 5, 3).getTime();
    localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: 'Abcdefghij1', label: 'Old one', addedAt: old }]));
    resetWatch();
    useWatchStore.getState().setTab('watch');
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ hover: 'small', library: 'small' }));
    resetListView();
    render(<WatchCard />);
    await grow();
    expect(document.querySelector('.w-sub')!.textContent).toBe('saved Jun 3');
    expect(document.querySelector('.w-play')!.getAttribute('aria-label')).toBe('Old one, saved June 3, 2025');
  });
  it('goes in the sub line of the small and large views, before the length (small) or views (large)', async () => {
    dated(true);
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ hover: 'small', library: 'small' }));
    resetListView();
    render(<WatchCard />);
    await grow();
    expect(document.querySelector('.w-when')).toBeNull();
    expect(document.querySelector('.w-sub')!.textContent).toBe('saved 2d ago · 2:05');
    fireEvent.click(cell('Large pictures'));
    expect(document.querySelector('.w-sub')!.textContent).toBe('saved 2d ago · 12K views');
  });
});

describe('the view while the card shrinks back', () => {
  it('keeps the chosen view until the collapse is over, then shows the list (the switch never leaves)', async () => {
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ hover: 'large', library: 'large' }));
    resetListView();
    render(<WatchCard />);
    await grow();
    fireEvent.pointerLeave(card());
    await flush(TALL_CLOSE_MS + 50);
    expect(card().classList.contains('grown')).toBe(false);
    expect(card().classList.contains('closing')).toBe(true);
    expect(document.querySelector('.w-list.m-large')).not.toBeNull();
    expect(document.querySelector('.w-modes')).not.toBeNull();
    await flush(CARD_COLLAPSE_MS + 50);
    expect(card().classList.contains('closing')).toBe(false);
    expect(document.querySelector('.w-list.m-large')).toBeNull();
    expect(document.querySelector('.w-modes')).not.toBeNull();
  });
});

describe('the view switch by keyboard', () => {
  it('grows the card when focus arrives by keyboard, and the switch is reachable after New playlist', async () => {
    render(<WatchCard />);
    const nu = document.querySelector<HTMLButtonElement>('.w-new')!;
    await act(async () => nu.focus());
    await flush();
    expect(card().classList.contains('grown')).toBe(true);
    const order = [...card().querySelectorAll('button')];
    expect(order.indexOf(cell('List'))).toBe(order.indexOf(document.querySelector<HTMLButtonElement>('.w-new')!) + 1);
    expect(document.querySelector('.w-new')!.getAttribute('aria-label')).toBe('New playlist');
    expect(document.querySelector('.w-new')!.textContent).toBe('');
  });

  it('Enter and Space on a cell choose its view: the key events are left to the button, which a browser turns into the click', async () => {
    render(<WatchCard />);
    await act(async () => document.querySelector<HTMLButtonElement>('.w-new')!.focus());
    await flush();
    // jsdom does not turn a key into a click as a browser does; the keys must reach the button unhandled (not default-prevented), then the click they make is sent.
    const press = (el: HTMLElement, key: string) => {
      const down = fireEvent.keyDown(el, { key });
      const up = fireEvent.keyUp(el, { key });
      expect(down && up).toBe(true);
      fireEvent.click(el);
    };
    const small = cell('Small pictures');
    await act(async () => small.focus());
    expect(document.activeElement).toBe(small);
    press(small, 'Enter');
    expect(small.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.w-list.m-small')).not.toBeNull();
    const large = cell('Large pictures');
    await act(async () => large.focus());
    press(large, ' ');
    expect(large.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.w-list.m-large')).not.toBeNull();
  });

  it('the row heights in ROW_H are the heights the stylesheet gives each view', () => {
    const sheet = (readFileSync('src/styles/ownlists.css', 'utf8') as string).replace(/\r\n/g, '\n');
    const block = (sel: string) => sheet.slice(sheet.indexOf(`\n${sel} {`)).split('}')[0]!;
    expect(block('.w-list.m-small .w-play')).toContain(`height: ${ROW_H.small}px`);
    expect(block('.w-list.m-large .w-row')).toContain(`height: ${ROW_H.large}px`);
    expect(block('.w-list.m-large .w-play')).toContain(`height: ${ROW_H.large}px`);
    expect(ROW_H.list).toBe(40);
  });

  it('puts focus in the card, not on the page, when the switch goes away with focus on a cell', async () => {
    render(<WatchCard />);
    await act(async () => document.querySelector<HTMLButtonElement>('.w-new')!.focus());
    await flush();
    const small = cell('Small pictures');
    await act(async () => small.focus());
    expect(document.activeElement).toBe(small);
    // search takes the card over: the switch goes with focus on it
    await act(async () => useWatchSearch.setState({ open: true }));
    await flush(CARD_COLLAPSE_MS + 50);
    expect(document.querySelector('.w-modes')).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(card().contains(document.activeElement)).toBe(true);
  });
});

describe('one header, rest and grown', () => {
  const head = () => [...document.querySelectorAll<HTMLElement>('.u-card-head > *')].map((e) => `${e.tagName}.${e.className}|${e.getAttribute('aria-label') ?? ''}|${e.textContent}`);
  const chipRow = () => [...document.querySelectorAll<HTMLElement>('.w-chiprow button')].map((e) => `${e.className.replace(' on', '')}|${e.getAttribute('aria-label')}`);

  it('draws the same head controls and the same chip row at rest and grown', async () => {
    render(<WatchCard />);
    const restHead = head();
    const restChips = chipRow();
    expect(restHead.length).toBe(5);
    expect(restChips.length).toBeGreaterThanOrEqual(5);
    expect(document.querySelector('.w-new')!.getAttribute('aria-label')).toBe('New playlist');
    expect(document.querySelector('.w-new')!.textContent).toBe('');
    expect(document.querySelector('.w-gseg')).toBeNull();
    await grow();
    expect(card().classList.contains('grown')).toBe(true);
    expect(head()).toEqual(restHead);
    expect(chipRow()).toEqual(restChips);
    expect(document.querySelector('.w-gseg')).toBeNull();
  });

  it('a view chosen at rest grows the card so the chosen view shows', async () => {
    render(<WatchCard />);
    expect(card().classList.contains('grown')).toBe(false);
    fireEvent.click(cell('Large pictures'));
    await flush();
    expect(card().classList.contains('grown')).toBe(true);
    expect(document.querySelector('.w-list.m-large')).not.toBeNull();
  });

  it('Group by in the sort menu groups the list, grows the card, and None shows no groups', async () => {
    render(<WatchCard />);
    const open = () => fireEvent.click(document.querySelector<HTMLButtonElement>('.w-sortchip')!);
    const by = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.w-sortmenu .w-sortgroup [role="menuitemradio"]')].find((b) => b.textContent === name)!;
    open();
    expect(by('Type')).toBeDefined();
    fireEvent.click(by('Type'));
    await flush();
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!).group).toBe('type');
    expect(card().classList.contains('grown')).toBe(true);
    expect([...document.querySelectorAll('.w-ghead')].map((h) => h.getAttribute('aria-label'))).toEqual(['Live, 1', 'Videos, 1', 'Playlists, 1', 'Twitch, 1']);
    open();
    expect(by('Type').getAttribute('aria-checked')).toBe('true');
    expect(by('None').getAttribute('aria-checked')).toBe('false');
    fireEvent.click(by('None'));
    await flush();
    expect(document.querySelectorAll('.w-ghead')).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!).group).toBe('none');
  });
});
