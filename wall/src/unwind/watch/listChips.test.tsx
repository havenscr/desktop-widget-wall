import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { useSignalStore } from '../../signals/store';
import { resetTip } from '../../ui/HoverTip';
import { resetYoutubeStatus } from '../ytmusic/status';
import { WatchCard } from './WatchCard';
import { fitChips } from './ListChips';
import { useToolsStore } from '../../tools/store';
import { resetOwnLists } from './ownLists';
import { closeWatchSearch, openChannelPage } from './searchStore';
import { SAVED_KEY } from './saved';
import { resetWatch } from './store';
import { LISTVIEW_KEY, resetListView, useListView } from './listViewStore';
import { asMixed } from './testMixed';

vi.setConfig({ testTimeout: 20_000 });

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const type = async (text: string) => {
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Search or paste a link'), { target: { value: text } });
  });
};
const click = async (el: Element) => {
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const chip = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.w-chip')].find((b) => b.querySelector('.w-chip-name')?.textContent === name)!;
const labels = () => [...document.querySelectorAll('.w-list .w-label')].map((e) => e.textContent);
const count = () => document.querySelector('.u-card-head .u-xs')?.textContent;

const ITEMS = [
  { kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix', tags: ['lofi'], plays: 2, lastPlayedAt: 1_760_000_000_000 },
  { kind: 'live', id: 'Lofi_Live01', label: 'Rain radio', tags: ['lofi', 'sleep'], plays: 7, lastPlayedAt: 1_770_000_000_000 },
  { kind: 'twitch', id: 'pixel_harbor', label: 'Harbor channel' },
  { kind: 'video', id: 'Zz9yXxWw8vU', label: 'Apple orchard', seconds: 600 },
];

function seed(items: unknown[] = ITEMS) {
  localStorage.setItem(SAVED_KEY, JSON.stringify(items));
  resetWatch();
  resetOwnLists();
  resetListView();
  closeWatchSearch();
}

let search: ReturnType<typeof vi.fn<(args?: unknown) => unknown>>;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetYoutubeStatus();
  useToolsStore.setState({ open: false });
  useSignalStore.setState({ call: null });
  search = vi.fn<(args?: unknown) => unknown>(() => ({ items: [], next: null }));
  mocks.set('wall2_youtube_search_mixed', asMixed(search));
  mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 87 }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
  resetTip();
  localStorage.clear();
  closeWatchSearch();
});

describe('the chip row', () => {
  it('sits under the search row, which sits right under the card head; the list follows', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    expect([...document.querySelector('.w-card')!.children].map((e) => e.className.split(' ')[0])).toEqual(['u-card-head', 'w-field', 'w-chiprow', 'w-list']);
  });

  it('gives way to the results while the search row keeps its node and its place under the head', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    const field = document.querySelector('.w-card > .w-field')!;
    await type('night drive');
    await click(document.querySelector('.w-add')!);
    expect(document.querySelector('.w-card .ws')).not.toBeNull();
    expect(document.querySelector('.w-chiprow')).toBeNull();
    expect(document.querySelector('.w-card > .w-field')).toBe(field);
    expect(field.previousElementSibling?.className).toBe('u-card-head');
    expect([...document.querySelector('.w-card')!.children].indexOf(field)).toBe(1);
  });

  it('keeps the search box, and the focus on it, across the list, the results, the history and a channel page', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    const input = screen.getByLabelText('Search or paste a link') as HTMLInputElement;
    act(() => input.focus());
    expect(document.activeElement).toBe(input);
    await type('night drive');
    await act(async () => void fireEvent.submit(input.form!));
    await flush();
    expect(document.querySelector('.w-card .ws')).not.toBeNull();
    expect(document.activeElement).toBe(input);
    act(() => void openChannelPage({ id: 'UCmockChannel00000000001', name: 'Lofi Harbor' }));
    await flush();
    // The channel page takes the focus as it opens, by design (Escape and Tab start there); the box keeps its node, and the
    // focus put back on it stays there while the page loads.
    expect(document.querySelector('.w-card > .wcp')).not.toBeNull();
    expect(screen.getByLabelText('Search or paste a link')).toBe(input);
    act(() => input.focus());
    await flush(500);
    expect(document.activeElement).toBe(input);
    act(() => closeWatchSearch());
    await type('');
    await flush();
    expect(document.querySelector('.w-card .w-list')).not.toBeNull();
    await click(input);
    expect(document.querySelector('.w-card .wh')).not.toBeNull();
    expect(screen.getByLabelText('Search or paste a link')).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it('puts the error line and the paste offer between the search box and the chip row', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    const kids = () => [...document.querySelector('.w-card')!.children].map((e) => e.className.split(' ')[0]);
    const input = screen.getByLabelText('Search or paste a link') as HTMLInputElement;
    await type('a'.repeat(101));
    await act(async () => void fireEvent.submit(input.form!));
    expect(kids()).toEqual(['u-card-head', 'w-field', 'w-err', 'w-chiprow', 'w-list']);
    await type('https://www.youtube.com/watch?v=Qq1wErTy2uI&list=PLmockPlaylist0002&index=2');
    await act(async () => void fireEvent.submit(input.form!));
    expect(document.querySelector('.w-offer')).not.toBeNull();
    expect(kids()).toEqual(['u-card-head', 'w-field', 'w-offer', 'w-chiprow', 'w-list']);
  });

  it('shows All, Live, Videos, Playlists, Twitch while one is saved, then tags by use, with counts', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    expect([...document.querySelectorAll('.w-chip')].map((b) => b.textContent)).toEqual(['All4', 'Live1', 'Videos2', 'Playlists0', 'Twitch1', 'Lofi2', 'Sleep1']);
    expect(count()).toBe('4 saved');
    expect(chip('All').getAttribute('aria-pressed')).toBe('true');
  });
  it('has no Twitch chip without a Twitch channel and no chip row on the empty card', async () => {
    seed(ITEMS.slice(0, 2));
    render(<WatchCard />);
    await flush();
    expect(chip('Twitch')).toBeUndefined();
    cleanup();
    seed([]);
    render(<WatchCard />);
    await flush();
    expect(document.querySelector('.w-chiprow')).toBeNull();
  });
  it('a chip narrows the list and the count reads "n of total"', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    await click(chip('Videos'));
    expect(labels()).toEqual(['Night drive mix', 'Apple orchard']);
    expect(count()).toBe('2 of 4');
    await click(chip('Lofi'));
    expect(labels()).toEqual(['Night drive mix', 'Rain radio']);
    await click(chip('All'));
    expect(count()).toBe('4 saved');
  });
  it('says so when a chip holds nothing', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    await click(chip('Playlists'));
    expect(labels()).toEqual([]);
    expect(screen.getByRole('status').textContent).toBe('Nothing saved under this chip.');
  });
  it('keeps the choice for this viewer and reads it back', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    await click(chip('Live'));
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!)).toEqual({ chip: 'live', sort: 'recent', rest: 'list', hover: 'small', library: 'large', group: 'none' });
    cleanup();
    resetListView();
    render(<WatchCard />);
    await flush();
    expect(labels()).toEqual(['Rain radio']);
  });
  it('falls back to All when the chosen tag is gone', async () => {
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ chip: 'tag:gone', sort: 'recent' }));
    seed();
    render(<WatchCard />);
    await flush();
    expect(labels()).toHaveLength(4);
    expect(chip('All').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('the chip row at its width', () => {
  // jsdom has no layout: every chip is 100 px wide, the "+N" chip 44 px, and the strip's width is set per test.
  let strip = 412;
  let proto: PropertyDescriptor | undefined;
  let clientProto: PropertyDescriptor | undefined;
  beforeEach(() => {
    proto = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
    clientProto = Object.getOwnPropertyDescriptor(Element.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('w-more') ? 44 : this.classList.contains('w-chip') ? 100 : 0;
      },
    });
    Object.defineProperty(Element.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains('w-chips') ? strip : 0;
      },
    });
  });
  afterEach(() => {
    if (proto) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', proto);
    else delete (HTMLElement.prototype as unknown as Record<string, unknown>).offsetWidth;
    if (clientProto) Object.defineProperty(Element.prototype, 'clientWidth', clientProto);
    else delete (Element.prototype as unknown as Record<string, unknown>).clientWidth;
    strip = 412;
  });
  const shown = () => [...document.querySelectorAll('.w-chips > .w-chip:not(.w-more)')].map((b) => b.querySelector('.w-chip-name')!.textContent);
  const more = () => document.querySelector<HTMLButtonElement>('.w-chips > .w-more');

  it('at rest shows the chips that fit whole, then one "+N" chip naming the rest, and no chip is cut or faded', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    expect(shown()).toEqual(['All', 'Live', 'Videos']);
    expect(more()!.textContent).toBe('+4');
    expect(more()!.getAttribute('aria-label')).toBe('4 more types: Playlists, Twitch, Lofi, Sleep');
    expect(document.querySelectorAll('[data-part]')).toHaveLength(0);
    for (const b of document.querySelectorAll<HTMLElement>('.w-chips > .w-chip')) expect(b.style.opacity).toBe('');
  });
  it('tapping "+N" grows the card: every chip shows and the "+N" is gone', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    expect(document.querySelector('.w-card.grown')).toBeNull();
    await click(more()!);
    expect(document.querySelector('.w-card.grown')).not.toBeNull();
    expect(shown()).toEqual(['All', 'Live', 'Videos', 'Playlists', 'Twitch', 'Lofi', 'Sleep']);
    expect(more()).toBeNull();
  });
  it('shows no "+N" when every chip fits', async () => {
    strip = 900;
    seed();
    render(<WatchCard />);
    await flush();
    expect(shown()).toHaveLength(7);
    expect(more()).toBeNull();
  });
  it('keeps the chosen chip among the shown ones: it takes the last shown place', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    act(() => useListView.getState().setChip('tag:sleep'));
    await flush();
    expect(shown()).toEqual(['All', 'Live', 'Sleep']);
    expect(document.querySelector('.w-chips .w-chip.on .w-chip-name')!.textContent).toBe('Sleep');
    expect(more()!.getAttribute('aria-label')).toBe('4 more types: Videos, Playlists, Twitch, Lofi');
  });
  it('fitChips: all when they fit, a prefix and the "+N" otherwise, the chosen one last', () => {
    expect(fitChips([100, 100], 44, 300, 0)).toEqual([0, 1]);
    expect(fitChips([100, 100, 100, 100], 44, 300, 0)).toEqual([0, 1]);
    expect(fitChips([100, 100, 100, 100], 44, 300, 3)).toEqual([0, 3]);
    expect(fitChips([100, 100, 100], 44, 0, 0)).toEqual([0, 1, 2]);
  });
});

describe('a chip that is gone', () => {
  it('is forgotten, so a tag made again later does not filter the list', async () => {
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ chip: 'tag:gone', sort: 'recent' }));
    seed();
    render(<WatchCard />);
    await flush();
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!).chip).toBe('all');
    cleanup();
    seed([...ITEMS, { kind: 'video', id: 'Qq1wWe2rTy3', label: 'Fresh', tags: ['gone'] }]);
    render(<WatchCard />);
    await flush();
    expect(labels()).toHaveLength(5);
    expect(chip('All').getAttribute('aria-pressed')).toBe('true');
  });
  it('a chip label reads its name and count', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    expect(chip('Live').getAttribute('aria-label')).toBe('Live, 1');
  });
});

const ORDERS = '.w-sortmenu [role="group"][aria-label="Order"] [role="menuitemradio"]';

describe('the sort chip', () => {
  it('opens a menu of three radio groups, seven orders and the groupings, marks the current one and reorders the list', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    const button = document.querySelector('.w-sortchip') as HTMLButtonElement;
    expect(button.textContent).toBe('Saved');
    await click(button);
    const opts = [...document.querySelectorAll(ORDERS)];
    expect(opts.map((o) => o.textContent)).toEqual(['Newest saved', 'Newest uploaded', 'Last played', 'Most played', 'Name, A to Z', 'Longest first', 'Most viewed']);
    // Each radio group has exactly one checked item, and nothing in the menu is aria-selected.
    expect(opts.filter((o) => o.getAttribute('aria-checked') === 'true')).toHaveLength(1);
    expect(document.querySelectorAll('.w-sortmenu [aria-selected]')).toHaveLength(0);
    expect(document.querySelector('.w-sortmenu')!.getAttribute('role')).toBe('menu');
    const groups = [...document.querySelectorAll('.w-sortmenu [role="group"]')];
    // Order is named by aria-label (its seven rows keep the menu as tall as before); Group by shows its name.
    expect(groups.map((g) => g.getAttribute('aria-label') ?? document.getElementById(g.getAttribute('aria-labelledby')!)!.textContent)).toEqual(['Order', 'Group by', 'When not hovering']);
    const by = [...document.querySelectorAll('.w-sortmenu .w-sortby [role="menuitemradio"]')];
    expect(by.map((o) => o.textContent)).toEqual(['None', 'Type', 'Tag', 'Playlist']);
    expect(by.filter((o) => o.getAttribute('aria-checked') === 'true').map((o) => o.textContent)).toEqual(['None']);
    await click(opts[3]!);
    expect(document.querySelector('.w-sortmenu')).toBeNull();
    expect(labels()).toEqual(['Rain radio', 'Night drive mix', 'Harbor channel', 'Apple orchard']);
    expect((document.querySelector('.w-sortchip') as HTMLElement).textContent).toBe('Plays');
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!).sort).toBe('plays');
  });
  it('Escape closes the menu and hands the focus back to the chip', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    const button = document.querySelector('.w-sortchip') as HTMLButtonElement;
    await click(button);
    const menu = document.querySelector('.w-sortmenu') as HTMLElement;
    await act(async () => {
      fireEvent.keyDown(menu, { key: 'Escape' });
    });
    expect(document.querySelector('.w-sortmenu')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

describe('the sort menu by keyboard and touch', () => {
  const open = async () => {
    seed();
    render(<WatchCard />);
    await flush();
    const button = document.querySelector('.w-sortchip') as HTMLButtonElement;
    await click(button);
    const menu = document.querySelector('.w-sortmenu') as HTMLElement;
    const opts = () => [...document.querySelectorAll<HTMLElement>(ORDERS)];
    const groupBy = () => [...document.querySelectorAll<HTMLElement>('.w-sortmenu .w-sortby [role="menuitemradio"]')];
    const key = async (k: string) => {
      await act(async () => {
        fireEvent.keyDown(document.activeElement ?? menu, { key: k });
      });
    };
    return { button, opts, groupBy, key };
  };
  it('opens on the current order; Up and Down, Home and End move and wrap inside the Order column', async () => {
    const { opts, key } = await open();
    expect(document.activeElement).toBe(opts()[0]);
    await key('ArrowDown');
    expect(document.activeElement).toBe(opts()[1]);
    await key('ArrowUp');
    await key('ArrowUp');
    // Up from the first order wraps to the last order, never into the Group by column.
    expect(document.activeElement).toBe(opts()[6]);
    await key('Home');
    expect(document.activeElement).toBe(opts()[0]);
    await key('End');
    expect(document.activeElement).toBe(opts()[6]);
  });
  it('Left and Right jump between the Order and Group by columns, landing on the checked item', async () => {
    const { opts, groupBy, key } = await open();
    await key('ArrowDown');
    await key('ArrowRight');
    expect(document.activeElement).toBe(groupBy()[0]);
    await key('End');
    expect(document.activeElement!.textContent).toBe('Edit tags...');
    await key('ArrowUp');
    expect(document.activeElement).toBe(groupBy()[3]);
    await key('End');
    await key('ArrowDown');
    expect(document.activeElement).toBe(groupBy()[0]);
    await key('ArrowLeft');
    expect(document.activeElement).toBe(opts()[0]);
  });
  it('Escape from the Group by column returns the focus to the sort button', async () => {
    const { button, groupBy, key } = await open();
    await key('ArrowRight');
    expect(document.activeElement).toBe(groupBy()[0]);
    await key('Escape');
    expect(document.querySelector('.w-sortmenu')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
  it('None is a visible choice: it clears the grouping and the chip label says so', async () => {
    useListView.getState().setGroup('tag');
    const { button, groupBy, key } = await open();
    expect(button.getAttribute('aria-label')).toBe('Sort: Newest saved. Grouped by tag when the list is open. Change the order or the grouping');
    expect(groupBy()[2]!.getAttribute('aria-checked')).toBe('true');
    await key('ArrowRight');
    expect(document.activeElement).toBe(groupBy()[2]);
    await key('Home');
    expect(document.activeElement!.textContent).toBe('None');
    await click(document.activeElement!);
    expect(JSON.parse(localStorage.getItem(LISTVIEW_KEY)!).group).toBe('none');
    expect(button.getAttribute('aria-label')).toBe('Sort: Newest saved. No grouping. Change the order or the grouping');
  });
  it('a pick (what Enter and Space do on a button) sorts, closes and returns the focus', async () => {
    const { button, opts, key } = await open();
    await key('ArrowDown');
    await click(document.activeElement!);
    expect(document.querySelector('.w-sortmenu')).toBeNull();
    expect(button.textContent).toBe('Uploaded');
    expect(document.activeElement).toBe(button);
    expect(opts()).toHaveLength(0);
  });
  it('Tab hands the focus back to the chip and closes the menu', async () => {
    const { button, key } = await open();
    await key('Tab');
    expect(document.querySelector('.w-sortmenu')).toBeNull();
    expect(document.activeElement).toBe(button);
  });
  it('a press outside closes it without a pick', async () => {
    const { button } = await open();
    await act(async () => {
      fireEvent.pointerDown(document.body);
    });
    expect(document.querySelector('.w-sortmenu')).toBeNull();
    expect(button.textContent).toBe('Saved');
  });
});

describe('the list under a filter', () => {
  it('filters and sorts 200 saved items', async () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ kind: 'video', id: `V${String(i).padStart(10, '0')}`, label: `Clip ${i}`, tags: i % 4 === 0 ? ['four'] : [], plays: i }));
    seed(many);
    render(<WatchCard />);
    await flush();
    expect(count()).toBe('200 saved');
    await click(chip('four'));
    expect(labels()).toHaveLength(50);
    expect(count()).toBe('50 of 200');
    await type('clip 19');
    expect(labels()).toEqual(['Clip 192', 'Clip 196']);
    await type('clip 196');
    expect(labels()).toEqual(['Clip 196']);
    await click(document.querySelector('.w-sortchip')!);
    await click(document.querySelectorAll(ORDERS)[4]!);
    await type('');
    expect(labels()[0]).toBe('Clip 0');
    expect(labels()[1]).toBe('Clip 4');
    expect(labels()[49]).toBe('Clip 196');
  });
  it('keeps the row being renamed while a filter hides its neighbours', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    await click(document.querySelector('button[aria-label="Rename Apple orchard"]')!);
    await type('rain');
    expect(labels()).toEqual(['Rain radio']);
    expect(document.querySelector('.w-row.editing input')).not.toBeNull();
  });
  it('a lone # is no filter: the count stays "n saved"', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    await type('#');
    expect(count()).toBe('4 saved');
  });
  it('the empty card has no chip row while a new playlist draft is open', async () => {
    seed([]);
    render(<WatchCard />);
    await flush();
    await click([...document.querySelectorAll('button')].find((b) => /New playlist/.test(b.textContent ?? ''))!);
    expect(document.querySelector('.own-draft')).not.toBeNull();
    expect(document.querySelector('.w-chiprow')).toBeNull();
  });
});

describe('typing in the field', () => {
  it('filters the list as words are typed and reads "n of total"', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    await type('rain');
    expect(labels()).toEqual(['Rain radio']);
    expect(count()).toBe('1 of 4');
    await type('#sleep');
    expect(labels()).toEqual(['Rain radio']);
    await type('zzz');
    expect(screen.getByRole('status').textContent).toBe('Nothing in the list matches those words.');
    await type('');
    expect(labels()).toHaveLength(4);
    expect(count()).toBe('4 saved');
  });
  it('Enter still searches YouTube with the words typed', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    await type('rain');
    await act(async () => {
      fireEvent.submit(document.querySelector('.w-field')!);
    });
    await flush();
    expect(search).toHaveBeenCalledTimes(1);
  });
  it('a link is never a filter and still saves', async () => {
    seed();
    render(<WatchCard />);
    await flush();
    await type('https://youtu.be/Qk3mPz7aXy1');
    expect(labels()).toHaveLength(4);
    await act(async () => {
      fireEvent.submit(document.querySelector('.w-field')!);
    });
    await flush();
    expect(search).not.toHaveBeenCalled();
    expect(count()).toBe('5 saved');
  });
});
