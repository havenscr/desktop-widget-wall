import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { YtmRow } from '../../music/youtube';
import { TALL_OPEN_MS } from '../spotify/model';
import { resetYoutubeStatus, useYoutubeStatus } from '../ytmusic/status';
import { libraryMounted, loadPlaylistHits, resetLibrary, useYtLibrary } from '../ytmusic/store';
import { useYtmSearch } from '../ytmusic/ytmSearchStore';
import { LISTVIEW_KEY, resetListView } from './listViewStore';
import { PinArtSquare } from './PinArt';
import { resetArtFailed } from './pinArtModel';
import { displayPins, resetPins, usePins } from './pins';
import { resetYtCovers } from './PlaylistCover';
import { relinkSaved } from './rowMenuModel';
import { addSaved, goodCover, LEGACY_MAX, lookSaved, MAX_LABEL, MAX_PLAYS, MAX_SAVED, MAX_SECONDS, MAX_VIEWS, noteCovers, notePlay, OLD_BUILD_MAX, oldShape, parseSaved, renameSaved, saveSaved, SAVED_KEY, tagSaved, type SavedItem } from './saved';
import { pinRef, savePlaylist } from './searchPin';
import { closeWatchSearch, runWatchSearch } from './searchStore';
import { resetWatch, useWatchStore } from './store';
import { WatchCard } from './WatchCard';

vi.setConfig({ testTimeout: 20_000 });

const ID = 'RDCLAK5uy_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const ALBUM = 'OLAK5uy_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PL = 'PLmockPlaylist0001';
const artOf = (id: string) => `https://i.ytimg.com/s_p/${id}/sddefault.jpg`;
const ART = artOf(ID);
const KEY = `playlist:${ID}`;
const item = (over: Partial<SavedItem> = {}): SavedItem => ({ kind: 'playlist', id: ID, label: 'Electronic Euphoria', ...over });
const saved = () => useWatchStore.getState().saved;
const stored = () => parseSaved(localStorage.getItem(SAVED_KEY));

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const FRAMES = [1, 2, 3, 4].map((n) => `https://i.ytimg.com/vi/mockvideo0${n}/mqdefault.jpg`);
let reads: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  reads = [];
  resetYoutubeStatus();
  resetYtCovers();
  resetArtFailed();
  resetPins();
  resetListView();
  resetWatch();
  closeWatchSearch();
  resetLibrary();
  useYtmSearch.setState({ health: null, results: {} });
  mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 50 }));
  mocks.set('wall2_youtube_items', (args) => {
    reads.push(String((args as { playlistId: string }).playlistId));
    return { items: [1, 2, 3, 4].map((n) => ({ id: `mockvideo0${n}`, title: `Video ${n}`, channel: 'Quiet Hours', seconds: 600, thumb: null, playable: 'yes' })), next: null };
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  mocks.clear();
  localStorage.clear();
  resetArtFailed();
  resetYtCovers();
  resetYoutubeStatus();
  resetListView();
});

/** The picture loaded at this size; YouTube's grey stand-in is 120 by 90. */
const loadedAt = (img: Element, w: number, h: number) => {
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: w });
  Object.defineProperty(img, 'naturalHeight', { configurable: true, value: h });
  fireEvent.load(img);
};

describe('the stored cover', () => {
  it('is kept only for YouTube Music lists and only as their own checked art; a bad one is dropped and the item stays', () => {
    expect(goodCover(ID, ART)).toBe(ART);
    expect(goodCover(ALBUM, artOf(ALBUM))).toBe(artOf(ALBUM));
    expect(goodCover(PL, artOf(PL))).toBeUndefined();
    for (const bad of [FRAMES[0], `${ART}?x=1`, 'https://evil.example/a.jpg', ART.replace('https', 'http'), '', 7, null]) expect(goodCover(ID, bad), String(bad)).toBeUndefined();
    const read = parseSaved(JSON.stringify([item({ cover: ART }), item({ id: ALBUM, cover: 'https://evil.example/a.jpg' }), { kind: 'playlist', id: PL, label: 'P', cover: artOf(PL) }, { kind: 'video', id: 'Abcdefghij1', label: 'V', cover: ART }]));
    expect(read).toHaveLength(4);
    expect(read.map((i) => i.cover)).toEqual([ART, undefined, undefined, undefined]);
  });

  it('is checked on write as well', () => {
    saveSaved([item({ cover: 'https://evil.example/a.jpg' }), item({ id: ALBUM, cover: artOf(ALBUM) })]);
    expect(localStorage.getItem(SAVED_KEY)).not.toContain('evil');
    expect(stored()[1]!.cover).toBe(artOf(ALBUM));
    const added = addSaved([], { kind: 'playlist', id: ID }, { cover: FRAMES[0] });
    expect(added.ok && 'cover' in added.added).toBe(false);
  });

  it('survives a rename, tags, a look and a play; a relink to another list drops it', () => {
    let items: readonly SavedItem[] = [item({ cover: ART })];
    items = renameSaved(items, KEY, 'Mine');
    items = tagSaved(items, KEY, ['focus']);
    items = lookSaved(items, KEY, { icon: 'moon', bg: 'night' });
    items = notePlay(items, KEY, Date.now());
    saveSaved(items);
    expect(stored()[0]).toMatchObject({ label: 'Mine', tags: ['focus'], look: { icon: 'moon', bg: 'night' }, cover: ART });
    const moved = relinkSaved(items, KEY, `https://www.youtube.com/playlist?list=${ALBUM}`);
    expect(JSON.stringify(moved)).toContain(ALBUM);
    expect(JSON.stringify(moved)).not.toContain(ART);
  });

  it('keeps 200 covers under the cap, and the copy for older builds keeps its shape', () => {
    const many = Array.from({ length: MAX_SAVED }, (_, i) => { const id = `RDCLAK5uy_${String(i).padStart(32, '0')}`; return item({ id, label: `List ${i}`, cover: artOf(id) }); });
    saveSaved(many);
    expect(localStorage.getItem(SAVED_KEY)!.length).toBeLessThan(256_000);
    expect(stored()).toEqual(many);
    expect(oldShape(many)).not.toContain('cover');
  });

  it('leaves the covers out rather than write a short list an older build cannot read, and keeps 200 of the largest items readable', () => {
    // The longest address the check takes, on items with every other field at its largest.
    const long = `https://yt3.ggpht.com/${['a'.repeat(200), 'a'.repeat(200), 'a'.repeat(88)].join('/')}`;
    expect(goodCover(ID, long)).toBe(long);
    const now = Date.now();
    const tags = Array.from({ length: 8 }, (_, t) => `${t}`.padEnd(24, '"'));
    const full = (n: number): SavedItem[] =>
      Array.from({ length: n }, (_, i) => item({ id: `RDCLAK5uy_${String(i).padStart(54, '0')}`, label: '"'.repeat(MAX_LABEL), named: true, addedAt: now, lastPlayedAt: now, plays: MAX_PLAYS, seconds: MAX_SECONDS, views: MAX_VIEWS, uploaded: '2024-01-01', tags, look: { icon: 'headphones', bg: 'synth' }, cover: long }));
    const short = full(LEGACY_MAX);
    expect(JSON.stringify(short).length).toBeGreaterThan(OLD_BUILD_MAX);
    saveSaved(short);
    expect(localStorage.getItem(SAVED_KEY)!.length).toBeLessThanOrEqual(OLD_BUILD_MAX);
    expect(stored()).toEqual(short.map(({ cover: _c, ...r }) => r));
    saveSaved(full(MAX_SAVED));
    expect(stored()).toHaveLength(MAX_SAVED);
  });
});

describe('where the cover comes from', () => {
  it('a save and a pin from a result keep its cover', () => {
    expect(savePlaylist(ID, 'Electronic Euphoria', ART)).toBeNull();
    expect(stored()[0]).toMatchObject({ id: ID, label: 'Electronic Euphoria', cover: ART });
    pinRef(0, { kind: 'playlist', id: ALBUM }, 'Album', artOf(ALBUM), () => savePlaylist(ALBUM, 'Album', artOf(ALBUM)));
    expect(saved().find((i) => i.id === ALBUM)!.cover).toBe(artOf(ALBUM));
    expect(displayPins(usePins.getState().places, saved())[0]).toMatchObject({ id: ALBUM, cover: artOf(ALBUM) });
  });

  it('pinning a list saved without one fills it in', () => {
    useWatchStore.setState({ saved: [item()] });
    pinRef(0, { kind: 'playlist', id: ID }, 'x', ART, () => null);
    expect(stored()[0]!.cover).toBe(ART);
  });

  it.each(['Save to Watch list', 'Pin under the clock'])('the menu on a YouTube Music row keeps its cover: %s', async (label) => {
    const row: YtmRow = { kind: 'playlist', id: ID, title: 'Electronic Euphoria', by: 'YouTube Music', count: 75, year: null, thumb: ART };
    mocks.set('wall2_ytmusic_search', () => ({ items: [row], state: 'ok', left: 50 }));
    mocks.set('wall2_youtube_search_mixed', () => ({ channel: null, playlists: [], videos: [], searchesLeft: 9 }));
    render(<WatchCard />);
    fireEvent.change(screen.getByLabelText('Search or paste a link'), { target: { value: 'euphoria' } });
    fireEvent.click(document.querySelector('.w-add')!);
    for (let i = 0; i < 4; i++) await flush();
    fireEvent.click(screen.getByRole('button', { name: /Save or pin the playlist.*Electronic Euphoria/ }));
    await flush();
    fireEvent.click(screen.getByText(label));
    await flush();
    expect(stored().find((i) => i.id === ID)!.cover).toBe(ART);
  });

  it('a search answer fills a list saved without a cover: one write for all, none when nothing changes', async () => {
    const row = (id: string): YtmRow => ({ kind: 'playlist', id, title: 'T', by: 'YouTube Music', count: 1, year: null, thumb: artOf(id) });
    useWatchStore.setState({ saved: [item(), item({ id: ALBUM }), { kind: 'playlist', id: PL, label: 'P' }] });
    mocks.set('wall2_ytmusic_search', () => ({ items: [row(ID), row(ALBUM), row(PL)], state: 'ok', left: 50 }));
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const writes = () => write.mock.calls.filter((c) => c[0] === SAVED_KEY).length;
    await useYtmSearch.getState().search('lofi', 'all', 'listen');
    expect(saved().map((i) => i.cover)).toEqual([ART, artOf(ALBUM), undefined]);
    expect(writes()).toBe(1);
    const before = saved();
    await useYtmSearch.getState().search('lofi', 'all', 'watch');
    expect(saved()).toBe(before);
    expect(writes()).toBe(1);
    expect(noteCovers(before, [{ id: ID, thumb: artOf(ALBUM) }])).toBe(before);
  });

  it('the official search fills it too', async () => {
    useWatchStore.setState({ saved: [item()] });
    mocks.set('wall2_ytmusic_search', () => ({ items: [], state: 'ok', left: 50 }));
    mocks.set('wall2_youtube_search_mixed', () => ({ channel: null, playlists: [{ id: ID, title: 'E', count: 75, thumb: ART, channel: 'YouTube Music', channelId: null }], videos: [], searchesLeft: 9 }));
    await runWatchSearch('euphoria');
    expect(saved()[0]!.cover).toBe(ART);
  });
});

describe('the Listen tab', () => {
  it('its playlist search fills a saved list too', async () => {
    useWatchStore.setState({ saved: [item()] });
    mocks.set('wall2_youtube_search_playlists', () => ({ playlists: [{ id: ID, title: 'E', count: 75, thumb: ART }], searchesLeft: 9 }));
    useYoutubeStatus.setState({ status: { setup: true, signedIn: true, reason: null, searchesLeft: 50 } });
    useYtLibrary.setState({ query: 'euphoria', playlistHits: null });
    const gone = libraryMounted();
    await loadPlaylistHits();
    gone();
    expect(stored()[0]!.cover).toBe(ART);

    // The same list saved again without a cover: the kept answer, read with no call, fills it too.
    localStorage.setItem(SAVED_KEY, JSON.stringify([item()]));
    resetWatch();
    expect(useWatchStore.getState().saved[0]!.cover).toBeUndefined();
    useYtLibrary.setState({ playlistHits: null });
    const again = libraryMounted();
    await loadPlaylistHits();
    again();
    expect(stored()[0]!.cover).toBe(ART);
  });
});

describe('the row', () => {
  const show = async (items: SavedItem[], mode: 'small' | 'large') => {
    localStorage.setItem(SAVED_KEY, JSON.stringify(items));
    localStorage.setItem(LISTVIEW_KEY, JSON.stringify({ hover: mode, library: mode }));
    resetListView();
    resetWatch();
    useWatchStore.getState().setTab('watch');
    useYoutubeStatus.setState({ status: { setup: true, signedIn: true, reason: null, searchesLeft: 50 } });
    render(<WatchCard />);
    fireEvent.pointerEnter(document.querySelector('.w-card')!);
    await flush(TALL_OPEN_MS + 50);
    await flush();
  };
  const row = (id = ID) => document.querySelector<HTMLElement>(`.w-list li[data-key="playlist:${id}"]`)!;

  it('draws the whole cover over its blurred copy; the small view reads nothing', async () => {
    await show([item({ cover: ART })], 'small');
    expect(row().querySelector('.w-sqart')!.getAttribute('src')).toBe(ART);
    expect(row().querySelector('.w-sqfill')!.getAttribute('src')).toBe(ART);
    expect(row().querySelector('.w-mosaic')).toBeNull();
    expect(reads).toEqual([]);
  });

  it('keeps the video count of the large view', async () => {
    await show([item({ cover: ART })], 'large');
    expect(row().querySelector('.w-sqart')).not.toBeNull();
    expect(reads).toHaveLength(1);
    expect(row().querySelector('.w-cbadge')!.textContent).toBe('4 videos');
  });

  it('an ordinary playlist keeps the mosaic', async () => {
    await show([{ kind: 'playlist', id: PL, label: 'P' }], 'small');
    expect(row(PL).querySelector('.w-mosaic')).not.toBeNull();
    expect(row(PL).querySelector('.w-sqcover')).toBeNull();
  });

  it('falls back to the mosaic when the cover does not load, and does not try it again', async () => {
    await show([item({ cover: ART })], 'small');
    fireEvent.error(row().querySelector('.w-sqart')!);
    await flush();
    await flush();
    expect(row().querySelector('.w-sqcover')).toBeNull();
    expect(row().querySelectorAll('.w-mosaic .w-cell')).toHaveLength(4);
    act(() => useWatchStore.getState().rename(KEY, 'Again'));
    await flush();
    expect(row().querySelector('.w-sqcover')).toBeNull();
    expect(reads).toHaveLength(1);
  });

  it("falls back to the mosaic when the cover is YouTube's grey stand-in; a real cover stays", async () => {
    await show([item({ cover: ART })], 'small');
    loadedAt(row().querySelector('.w-sqart')!, 544, 544);
    expect(row().querySelector('.w-sqart')).not.toBeNull();
    loadedAt(row().querySelector('.w-sqart')!, 120, 90);
    await flush();
    await flush();
    expect(row().querySelector('.w-sqcover')).toBeNull();
    expect(row().querySelectorAll('.w-mosaic .w-cell')).toHaveLength(4);
  });

  it('a look goes first and its reset brings the cover back', async () => {
    await show([item({ cover: ART, look: { icon: 'moon', bg: 'night' } })], 'small');
    expect(row().querySelector('.w-look')).not.toBeNull();
    expect(row().querySelector('.w-sqcover')).toBeNull();
    act(() => useWatchStore.getState().setLook(KEY, null));
    await flush();
    expect(row().querySelector('.w-sqart')!.getAttribute('src')).toBe(ART);
  });
});

describe("a pin whose kept cover is YouTube's grey stand-in", () => {
  it("gives way to the pin's own art, which may itself be a real 120 by 90 picture", async () => {
    const own = FRAMES[2]!;
    const p = displayPins([{ kind: 'playlist', id: ID, name: 'E', art: own }, null, null], [item({ cover: ART })])[0]!;
    const { container } = render(<PinArtSquare shown={p} />);
    const src = () => container.querySelector('img')!.getAttribute('src');
    loadedAt(container.querySelector('img')!, 544, 544);
    expect(src()).toBe(ART);
    loadedAt(container.querySelector('img')!, 120, 90);
    await flush();
    expect(src()).toBe(own);
    loadedAt(container.querySelector('img')!, 120, 90);
    await flush();
    expect(src()).toBe(own);
  });
});

describe('the pin', () => {
  const pin = (items: SavedItem[]) => displayPins([KEY, null, null], items)[0]!;
  const draw = async (items: SavedItem[]) => {
    useYoutubeStatus.setState({ status: { setup: true, signedIn: true, reason: null, searchesLeft: 50 } });
    const r = render(<PinArtSquare shown={pin(items)} />);
    await flush();
    await flush();
    return r.container;
  };

  it('draws the saved cover with no read, and a look before it', async () => {
    const box = await draw([item({ cover: ART })]);
    expect(box.querySelector('img')!.getAttribute('src')).toBe(ART);
    expect(reads).toEqual([]);
    cleanup();
    const looked = await draw([item({ cover: ART, look: { icon: 'moon', bg: 'night' } })]);
    expect(looked.querySelector('img')).toBeNull();
  });

  it('a failed cover falls back to the first video picture', async () => {
    const box = await draw([item({ cover: ART })]);
    fireEvent.error(box.querySelector('img')!);
    await flush();
    await flush();
    expect(box.querySelector('img')!.getAttribute('src')).toBe(FRAMES[0]);
    expect(reads).toHaveLength(1);
  });

  it('a library pin of a saved list uses its cover, then its own art', async () => {
    const own = FRAMES[2]!;
    const p = displayPins([{ kind: 'playlist', id: ID, name: 'E', art: own }, null, null], [item({ cover: ART })])[0]!;
    const { container } = render(<PinArtSquare shown={p} />);
    expect(container.querySelector('img')!.getAttribute('src')).toBe(ART);
    fireEvent.error(container.querySelector('img')!);
    await flush();
    expect(container.querySelector('img')!.getAttribute('src')).toBe(own);
  });
});
