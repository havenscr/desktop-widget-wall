import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { TALL_OPEN_MS } from '../spotify/model';
import { LISTVIEW_KEY, resetListView } from './listViewStore';
import { RowLead } from './ListRows';
import { PinArtSquare } from './PinArt';
import { displayPins } from './pins';
import { cleanLook, LOOK_BG_IDS, LOOK_ICON_IDS, LOOK_ICONS } from './rowLook';
import { BACKUP_KEY, lookSaved, MAX_SAVED, oldShape, parseSaved, saveSaved, SAVED_KEY, type SavedItem } from './saved';
import { resetWatch, useWatchStore } from './store';
import { useWatchSearch } from './searchStore';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const PL = 'PLmockPlaylist0001';
const OWN = 'coverthree01';
const ITEMS: SavedItem[] = [
  { kind: 'playlist', id: PL, label: 'Electronic Euphoria' },
  { kind: 'own', id: OWN, label: 'Friday wind down' },
  { kind: 'video', id: 'Abcdefghij1', label: 'Night drive mix' },
];

describe('the stored look', () => {
  it('has 16 icons and 8 backgrounds, every icon a real component', () => {
    expect(LOOK_ICON_IDS).toHaveLength(16);
    expect(LOOK_BG_IDS).toHaveLength(8);
    for (const id of LOOK_ICON_IDS) expect(LOOK_ICONS[id].Icon).toBeTruthy();
  });

  it('is kept on read for a playlist and an own playlist, and dropped alone when an id is unknown or the kind takes none', () => {
    const raw = JSON.stringify([
      { kind: 'playlist', id: PL, label: 'A', look: { icon: 'headphones', bg: 'synth' } },
      { kind: 'own', id: OWN, label: 'B', look: { icon: 'nope', bg: 'synth' }, tags: ['kept'] },
      { kind: 'video', id: 'Abcdefghij1', label: 'C', look: { icon: 'moon', bg: 'ocean' } },
      { kind: 'playlist', id: 'PLmockPlaylist0002', label: 'D', look: 'headphones' },
      { kind: 'playlist', id: 'PLmockPlaylist0003', label: 'E', look: { icon: 'moon', bg: 'url(x)' } },
    ]);
    const out = parseSaved(raw);
    expect(out).toHaveLength(5);
    expect(out[0]!.look).toEqual({ icon: 'headphones', bg: 'synth' });
    expect(out[1]).toEqual({ kind: 'own', id: OWN, label: 'B', tags: ['kept'] });
    expect(out[2]!.look).toBeUndefined();
    expect(out[3]!.look).toBeUndefined();
    expect(out[4]!.look).toBeUndefined();
    expect(cleanLook({ icon: 'moon', bg: 'night', extra: 1 })).toEqual({ icon: 'moon', bg: 'night' });
    expect(cleanLook({ icon: 'constructor', bg: 'night' })).toBeUndefined();
  });

  it('round-trips 200 looked playlists under the stored cap, and the rollback copy keeps its old shape', () => {
    localStorage.clear();
    const many: SavedItem[] = Array.from({ length: MAX_SAVED }, (_, i) => ({ kind: 'playlist', id: `PLmock${String(i).padStart(12, '0')}`, label: `List ${i}`, look: { icon: LOOK_ICON_IDS[i % 16]!, bg: LOOK_BG_IDS[i % 8]! } }));
    saveSaved(many);
    const text = localStorage.getItem(SAVED_KEY)!;
    expect(text.length).toBeLessThan(256_000);
    expect(parseSaved(text)).toEqual(many);
    const backup = JSON.parse(localStorage.getItem(BACKUP_KEY)!) as Record<string, unknown>[];
    expect(backup[0]).toEqual({ kind: 'playlist', id: many[0]!.id, label: 'List 0' });
    expect(oldShape(many)).not.toContain('look');
  });

  it('is set, replaced and cleared through the store, and never set on a video', () => {
    localStorage.clear();
    resetWatch();
    useWatchStore.setState({ saved: ITEMS });
    useWatchStore.getState().setLook(`playlist:${PL}`, { icon: 'headphones', bg: 'synth' });
    expect(parseSaved(localStorage.getItem(SAVED_KEY))[0]!.look).toEqual({ icon: 'headphones', bg: 'synth' });
    useWatchStore.getState().setLook(`playlist:${PL}`, { icon: 'moon', bg: 'night' });
    expect(useWatchStore.getState().saved[0]!.look).toEqual({ icon: 'moon', bg: 'night' });
    useWatchStore.getState().setLook(`playlist:${PL}`, null);
    expect('look' in useWatchStore.getState().saved[0]!).toBe(false);
    expect(parseSaved(localStorage.getItem(SAVED_KEY))[0]!.look).toBeUndefined();
    expect(lookSaved(ITEMS, 'video:Abcdefghij1', { icon: 'moon', bg: 'night' })[2]!.look).toBeUndefined();
    expect(lookSaved(ITEMS, `playlist:${PL}`, { icon: 'x', bg: 'night' } as never)[0]!.look).toBeUndefined();
  });
});

describe('drawing the look', () => {
  afterEach(() => cleanup());

  it('RowLead draws the look in the picture views and the cover again after a clear; the list view keeps its glyph', () => {
    const item: SavedItem = { ...ITEMS[0]!, look: { icon: 'headphones', bg: 'synth' } };
    const { container, rerender } = render(<RowLead item={item} mode="small" glyph={<b className="g" />} tipProps={{}} />);
    const look = container.querySelector('.w-look')!;
    expect(look.getAttribute('data-look')).toBe('headphones synth');
    expect((look as HTMLElement).style.background).toContain('linear-gradient');
    rerender(<RowLead item={item} mode="large" glyph={<b className="g" />} tipProps={{}} />);
    expect(container.querySelector('.w-look')).not.toBeNull();
    rerender(<RowLead item={ITEMS[0]!} mode="small" glyph={<b className="g" />} tipProps={{}} />);
    expect(container.querySelector('.w-look')).toBeNull();
    expect(container.querySelector('.w-thumbpic.tile .g')).not.toBeNull();
    rerender(<RowLead item={item} mode="list" glyph={<b className="g" />} tipProps={{}} />);
    expect(container.querySelector('.w-look')).toBeNull();
  });

  it('displayPins carries the look for a Watch list pin and for a library pin of a saved playlist; the pin square draws it', () => {
    const saved: SavedItem[] = [{ ...ITEMS[0]!, look: { icon: 'headphones', bg: 'synth' } }, ITEMS[2]!];
    const shown = displayPins([`playlist:${PL}`, { kind: 'playlist', id: PL, name: 'Old name' }, 'video:Abcdefghij1'], saved);
    expect(shown[0]!.look).toEqual({ icon: 'headphones', bg: 'synth' });
    expect(shown[1]!.look).toEqual({ icon: 'headphones', bg: 'synth' });
    expect(shown[1]!.name).toBe('Electronic Euphoria');
    expect(shown[2]!.look).toBeUndefined();
    const { container } = render(<PinArtSquare shown={shown[0]!} />);
    const art = container.querySelector('.u-pin-art')!;
    expect(art.classList.contains('u-pin-look')).toBe(true);
    expect(art.getAttribute('data-look')).toBe('headphones synth');
    expect(art.querySelector('img')).toBeNull();
    // Reset to default: the pin is the plain playlist again.
    const plain = displayPins([`playlist:${PL}`], ITEMS);
    expect(plain[0]!.look).toBeUndefined();
  });
});

describe('the pencil popover', () => {
  const flush = async (ms = 0) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };
  const grow = async () => {
    fireEvent.pointerEnter(document.querySelector<HTMLElement>('.w-card')!);
    await flush(TALL_OPEN_MS + 50);
  };
  const pencil = (name: string) => document.querySelector<HTMLButtonElement>(`.w-list button.w-mini[aria-label$="${name}"]`)!;
  const pop = () => document.querySelector<HTMLElement>('.w-lookpop');

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    localStorage.setItem(SAVED_KEY, JSON.stringify(ITEMS));
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ hover: 'small', library: 'small' }));
    resetWatch();
    resetListView();
    useWatchStore.getState().setTab('watch');
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useWatchSearch.setState({ open: false });
    mocks.clear();
    localStorage.clear();
    resetListView();
  });

  it('opens for a YouTube playlist: an icon and a colour apply at once, Reset to default clears, Escape closes and focus goes back', async () => {
    render(<WatchCard />);
    await grow();
    const pen = pencil('Electronic Euphoria');
    expect(pen.getAttribute('aria-haspopup')).toBe('dialog');
    fireEvent.click(pen);
    await flush();
    expect(pop()).not.toBeNull();
    expect(pop()!.querySelectorAll('.w-lookicon')).toHaveLength(16);
    expect(pop()!.querySelectorAll('.w-lookbg')).toHaveLength(8);
    expect(document.activeElement).toBe(pop()!.querySelector('.w-lookname'));
    fireEvent.click(pop()!.querySelector('[data-icon="headphones"]')!);
    expect(useWatchStore.getState().saved[0]!.look).toEqual({ icon: 'headphones', bg: 'synth' });
    fireEvent.click(pop()!.querySelector('[data-bg="ocean"]')!);
    expect(useWatchStore.getState().saved[0]!.look).toEqual({ icon: 'headphones', bg: 'ocean' });
    expect(document.querySelector('.w-list .w-look')!.getAttribute('data-look')).toBe('headphones ocean');
    fireEvent.click(pop()!.querySelector('.w-lookreset')!);
    expect(useWatchStore.getState().saved[0]!.look).toBeUndefined();
    expect(document.querySelector('.w-list .w-look')).toBeNull();
    fireEvent.change(pop()!.querySelector('.w-lookname')!, { target: { value: 'Not kept' } });
    fireEvent.keyDown(pop()!.querySelector('.w-lookname')!, { key: 'Escape' });
    await flush(10);
    expect(pop()).toBeNull();
    expect(useWatchStore.getState().saved[0]!.label).toBe('Electronic Euphoria');
    expect(document.activeElement).toBe(pencil('Electronic Euphoria'));
  });

  it('opens for an own playlist, keeps a typed name on Done and offers its videos editor', async () => {
    render(<WatchCard />);
    await grow();
    fireEvent.click(pencil('Friday wind down'));
    await flush();
    expect(pop()).not.toBeNull();
    expect(pop()!.querySelector('.w-lookvids')).not.toBeNull();
    fireEvent.click(pop()!.querySelector('[data-bg="mint"]')!);
    expect(useWatchStore.getState().saved[1]!.look).toEqual({ icon: 'headphones', bg: 'mint' });
    fireEvent.change(pop()!.querySelector('.w-lookname')!, { target: { value: 'Friday night' } });
    fireEvent.click(pop()!.querySelector('.w-lookdone')!);
    await flush(10);
    expect(pop()).toBeNull();
    expect(useWatchStore.getState().saved[1]!.label).toBe('Friday night');
  });

  it('a press outside on another field closes it, keeps the typed name and leaves focus on that field', async () => {
    render(<WatchCard />);
    await grow();
    fireEvent.click(pencil('Electronic Euphoria'));
    await flush();
    fireEvent.change(pop()!.querySelector('.w-lookname')!, { target: { value: 'Euphoria' } });
    const search = document.querySelector<HTMLInputElement>('.w-card input:not(.w-lookname)')!;
    fireEvent.pointerDown(search);
    search.focus();
    await flush(10);
    expect(pop()).toBeNull();
    expect(useWatchStore.getState().saved[0]!.label).toBe('Euphoria');
    expect(document.activeElement).toBe(search);
  });

  it('a press outside on nothing that takes focus puts focus back on the pencil', async () => {
    render(<WatchCard />);
    await grow();
    fireEvent.click(pencil('Electronic Euphoria'));
    await flush();
    fireEvent.pointerDown(document.body);
    (document.activeElement as HTMLElement | null)?.blur();
    await flush(10);
    expect(pop()).toBeNull();
    expect(document.activeElement).toBe(pencil('Electronic Euphoria'));
  });

  it('a second press on the same pencil closes it like Done: the typed name is kept and focus is on the pencil', async () => {
    render(<WatchCard />);
    await grow();
    fireEvent.click(pencil('Electronic Euphoria'));
    await flush();
    fireEvent.change(pop()!.querySelector('.w-lookname')!, { target: { value: 'Euphoric' } });
    const pen = pencil('Electronic Euphoria');
    fireEvent.pointerDown(pen);
    fireEvent.click(pen);
    await flush(10);
    expect(pop()).toBeNull();
    expect(useWatchStore.getState().saved[0]!.label).toBe('Euphoric');
    expect(document.activeElement).toBe(pencil('Euphoric'));
  });

  it('in the Library, Tab from Done stays inside the panel (its focus wrap still holds)', async () => {
    render(<WatchCard />);
    await grow();
    fireEvent.click(document.querySelector<HTMLElement>('.w-openlib')!);
    await flush(600);
    const panel = document.querySelector<HTMLElement>('.lib')!;
    fireEvent.click(panel.querySelector<HTMLElement>(`li[data-key="playlist:${PL}"] button.w-mini[aria-haspopup="dialog"]`)!);
    await flush();
    const done = pop()!.querySelector<HTMLElement>('.w-lookdone')!;
    expect(panel.contains(done)).toBe(true);
    done.focus();
    const went = fireEvent.keyDown(done, { key: 'Tab' });
    expect(went).toBe(false);
    expect(panel.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(done);
  });

  it('in the Library sorted by name, a rename that moves the row puts focus on the new pencil of that item', async () => {
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ hover: 'small', library: 'small', sort: 'name' }));
    resetListView();
    render(<WatchCard />);
    await grow();
    fireEvent.click(document.querySelector<HTMLElement>('.w-openlib')!);
    await flush(600);
    const panel = document.querySelector<HTMLElement>('.lib')!;
    const pen = panel.querySelector<HTMLElement>(`li[data-key="playlist:${PL}"] button.w-mini[aria-haspopup="dialog"]`)!;
    fireEvent.click(pen);
    await flush();
    fireEvent.change(pop()!.querySelector('.w-lookname')!, { target: { value: 'Zz last of all' } });
    fireEvent.keyDown(pop()!.querySelector('.w-lookname')!, { key: 'Enter' });
    await flush(10);
    expect(pop()).toBeNull();
    const now = panel.querySelector<HTMLElement>(`li[data-key="playlist:${PL}"] button.w-mini[aria-haspopup="dialog"]`)!;
    expect(now.getAttribute('aria-label')).toBe('Edit Zz last of all');
    expect(document.activeElement).toBe(now);
  });

  it('does not open for a video: its pencil renames in the row as before', async () => {
    render(<WatchCard />);
    await grow();
    const pen = pencil('Night drive mix');
    expect(pen.getAttribute('aria-haspopup')).toBeNull();
    fireEvent.click(pen);
    await flush();
    expect(pop()).toBeNull();
    expect(document.querySelector('.w-name-in')).not.toBeNull();
  });
});
