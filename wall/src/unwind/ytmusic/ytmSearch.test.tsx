import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { YtmHealth, YtmRow, YtMixedSearch } from '../../music/youtube';
import { useSignalStore } from '../../signals/store';
import { resetTools, useToolsStore } from '../../tools/store';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { usePins } from '../watch/pins';
import { SAVED_KEY } from '../watch/saved';
import { closeWatchSearch, loadSort, loadView, useWatchSearch } from '../watch/searchStore';
import { resetWatch, useWatchStore } from '../watch/store';
import { WatchCard } from '../watch/WatchCard';
import { resetYoutubeStatus } from './status';
import { YtmDownChip } from './YtmDownChip';
import { healthLine, shelfLine, useYtmSearch } from './ytmSearchStore';

vi.setConfig({ testTimeout: 20_000 });

const LIST: YtmRow = { kind: 'playlist', id: 'RDCLAK5uy_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', title: 'Shelf List', by: 'YouTube Music', count: 76, year: null, thumb: null };
const ALBUM: YtmRow = { kind: 'album', id: 'OLAK5uy_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', title: 'Shelf Album', by: 'Some Band', count: null, year: 2021, thumb: null };
const AT = 1_765_000_000;
const health = (over: Partial<YtmHealth> = {}): YtmHealth => ({ state: 'ok', since: null, reason: null, lastOk: AT, canaryAt: AT, on: true, left: 50, until: null, back: null, ...over });
const mixed = (): YtMixedSearch => ({ channel: null, playlists: [], videos: [], searchesLeft: 19 });

const flush = async () => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
};
const settle = async (n = 4) => {
  for (let i = 0; i < n; i++) await flush();
};
const click = async (el: Element) => {
  await act(async () => (el as HTMLElement).click());
  await flush();
};
const watchSearch = async () => {
  render(
    <>
      <WatchCard />
      <HoverTipLayer />
    </>,
  );
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Search or paste a link'), { target: { value: 'lofi beats' } });
  });
  await click(document.querySelector('.w-add')!);
  await settle();
};
const shelf = () => document.querySelector<HTMLElement>('.ytm-shelf');

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  localStorage.setItem(SAVED_KEY, JSON.stringify([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]));
  resetWatch();
  resetTools();
  usePins.setState({ places: [null, null, null] });
  closeWatchSearch();
  useWatchSearch.setState({ view: loadView(), sort: loadSort() });
  resetYoutubeStatus();
  useToolsStore.setState({ open: false });
  useSignalStore.setState({ call: null });
  useYtmSearch.setState({ health: null, healthAt: 0, results: {} });
  mocks.set('wall2_youtube_search_mixed', () => mixed());
  mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 19 }));
  mocks.set('wall2_ytmusic_health', () => health());
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  mocks.clear();
  resetTip();
  localStorage.clear();
  closeWatchSearch();
});

describe('the Watch shelf', () => {
  it('every state that has no tiles shows its stated line, never an empty shelf', async () => {
    const cases: Array<[string, () => unknown, YtmHealth, string]> = [
      ['empty', () => ({ items: [], state: 'ok', left: 50 }), health(), 'No YouTube Music lists for these words.'],
      ['down', () => { throw new Error('down'); }, health({ state: 'down', since: AT, reason: 'canary' }), 'YouTube Music search is down. Your YouTube results still work.'],
      ['shape', () => { throw new Error('shape'); }, health({ state: 'down', since: AT, reason: 'shape' }), 'YouTube Music search is down. Your YouTube results still work.'],
      ['limited', () => { throw new Error('limited'); }, health({ state: 'limited', until: AT + 3600 }), 'YouTube Music search is resting until'],
      ['spent', () => { throw new Error('spent'); }, health({ left: 0 }), 'YouTube Music searches for today are used up. They come back at midnight Pacific.'],
      ['off', () => { throw new Error('off'); }, health({ state: 'off', on: false }), 'YouTube Music search is off. Turn it on in Tools, Unofficial extras.'],
    ];
    for (const [name, answer, h, line] of cases) {
      mocks.set('wall2_ytmusic_search', answer);
      mocks.set('wall2_ytmusic_health', () => h);
      useYtmSearch.setState({ health: h, healthAt: Date.now(), results: {} });
      await watchSearch();
      const s = shelf();
      expect(s, name).toBeTruthy();
      expect(s!.querySelector('.ytm-line')?.textContent, name).toContain(line);
      expect(s!.querySelectorAll('.ytm-item').length, name).toBe(0);
      // Down and off point at Tools; the down line is drawn as down.
      const link = s!.querySelector('.ytm-link');
      expect(!!link, name).toBe(name === 'down' || name === 'shape' || name === 'off');
      expect(s!.querySelector('.ytm-line')!.classList.contains('down'), name).toBe(name === 'down' || name === 'shape');
      cleanup();
      closeWatchSearch();
    }
  });

  it('the stated lines are worded for every state, and null only where tiles show', () => {
    expect(shelfLine('ok', null)).toBeNull();
    expect(shelfLine('loading', null)).toBeNull();
    expect(shelfLine('limited', null)).toBe('YouTube Music search is resting for a while.');
    for (const s of ['empty', 'down', 'limited', 'spent', 'off'] as const) expect(shelfLine(s, health())).toBeTruthy();
  });

  it('shows playlists first, then albums, above the Playlists section, each tagged YT Music', async () => {
    mocks.set('wall2_ytmusic_search', () => ({ items: [ALBUM, LIST], state: 'ok', left: 50 }));
    await watchSearch();
    const titles = [...shelf()!.querySelectorAll('.ytm-item .wsp-title')].map((t) => t.textContent);
    expect(titles).toEqual(['Shelf List', 'Shelf Album']);
    expect(shelf()!.querySelector('.ytm-tag')?.textContent).toBe('YT Music');
    expect(shelf()!.querySelectorAll('.ytm-item .wsp-meta')[0]!.textContent).toBe('Playlist · YouTube Music · 76 songs');
  });

  it('a tile plays, saves and pins through the same calls as a found playlist', async () => {
    mocks.set('wall2_ytmusic_search', () => ({ items: [LIST], state: 'ok', left: 50 }));
    await watchSearch();
    const play = vi.spyOn(useWatchStore.getState(), 'playPinned');
    await click(shelf()!.querySelector('.ytm-item .wsp-play')!);
    expect(play).toHaveBeenCalledWith({ kind: 'playlist', id: LIST.id }, 'Shelf List');
    play.mockRestore();
    expect(useWatchStore.getState().playing).toMatchObject({ kind: 'playlist', id: LIST.id });
    const plus = shelf()!.querySelector<HTMLElement>('.ytm-item .wsp-add')!;
    expect(plus.getAttribute('aria-label')).toBe('Save or pin the playlist Shelf List');
    await click(plus);
    const menu = document.querySelector<HTMLElement>('.wpm')!;
    const rows = () => [...menu.querySelectorAll<HTMLElement>('.wpm-row')];
    expect(rows().map((r) => r.querySelector('b')!.textContent)).toEqual(['Save to Watch list', 'Pin under the clock', 'Open in Firefox']);
    await click(rows()[0]!);
    expect(useWatchStore.getState().saved.find((i) => i.kind === 'playlist')).toMatchObject({ kind: 'playlist', id: LIST.id, label: 'Shelf List' });
    await click(rows()[1]!);
    expect(usePins.getState().places).toContain(`playlist:${LIST.id}`);
  });
});

describe('the Unwind chip', () => {
  it('shows only while the search is down, and opens Tools on Health', async () => {
    const states: Array<[YtmHealth | null, boolean]> = [
      [null, false],
      [health(), false],
      [health({ state: 'degraded' }), false],
      [health({ state: 'limited', until: AT + 3600 }), false],
      [health({ state: 'off', on: false }), false],
      [health({ state: 'down', since: AT, reason: 'canary' }), true],
    ];
    for (const [h, shown] of states) {
      useYtmSearch.setState({ health: h });
      render(<YtmDownChip />);
      expect(!!screen.queryByRole('button', { name: /YT Music search down/ }), JSON.stringify(h?.state ?? null)).toBe(shown);
      cleanup();
    }
    useYtmSearch.setState({ health: health({ state: 'down', since: AT, reason: 'canary' }) });
    render(<YtmDownChip />);
    await click(screen.getByRole('button', { name: /YT Music search down/ }));
    expect(useToolsStore.getState().open).toBe(true);
    expect(useToolsStore.getState().focus).toBe('health');
  });
});

describe('the Health row', () => {
  it('words each state with its tone', () => {
    expect(healthLine(null)).toEqual({ text: 'Not read yet.', tone: 'none' });
    expect(healthLine(health()).tone).toBe('ok');
    expect(healthLine(health()).text).toMatch(/^Reading normally\. Last check /);
    expect(healthLine(health({ back: AT })).text).toMatch(/^Back since /);
    expect(healthLine(health({ state: 'degraded' }))).toEqual({ text: "Working, but YouTube's answer has parts the wall does not know.", tone: 'warn' });
    expect(healthLine(health({ state: 'limited', until: AT })).tone).toBe('warn');
    expect(healthLine(health({ state: 'limited', until: AT })).text).toMatch(/^YouTube asked the wall to slow down\. It tries again at /);
    const canary = healthLine(health({ state: 'down', since: AT, reason: 'canary' }));
    expect(canary.tone).toBe('down');
    expect(canary.text).toMatch(/^Down since .+: YouTube changed its answer \(daily check failed\)\.$/);
    expect(healthLine(health({ state: 'down', since: AT, reason: 'refused' })).text).toMatch(/^Down since .+: YouTube refused the request\.$/);
    expect(healthLine(health({ state: 'down', since: null, reason: 'down' })).text).toBe('Down: not answering.');
    expect(healthLine(health({ state: 'off', on: false }))).toEqual({ text: 'Turned off here.', tone: 'none' });
  });

  it('off because the state file could not be read says so, and which press fixes it', () => {
    expect(healthLine(health({ state: 'off', on: false, reason: 'file' }))).toEqual({ text: 'Off: its saved settings could not be read. Press On in Tools, Unofficial extras to use it again.', tone: 'warn' });
  });
});

describe('the switch while results show', () => {
  const switched = () => {
    let on = true;
    const asked: string[] = [];
    mocks.set('wall2_ytmusic_set_on', (a) => {
      on = a?.on === true;
      return health(on ? {} : { state: 'off', on: false });
    });
    mocks.set('wall2_ytmusic_health', () => health(on ? {} : { state: 'off', on: false }));
    mocks.set('wall2_ytmusic_search', (a) => {
      if (!on) throw new Error('off');
      asked.push(`${String(a?.kind)} ${String(a?.query)}`);
      return { items: [LIST], state: 'ok', left: 50 };
    });
    return asked;
  };
  const flip = async (on: boolean) => {
    await act(async () => useYtmSearch.getState().setOn(on));
    await settle();
  };

  it('off puts the stated line in the open shelf, and on asks the words on show again', async () => {
    const asked = switched();
    await watchSearch();
    expect(shelf()!.querySelectorAll('.ytm-item').length).toBe(1);
    await flip(false);
    expect(shelf()?.querySelector('.ytm-line')?.textContent).toContain('YouTube Music search is off. Turn it on in Tools, Unofficial extras.');
    expect(shelf()!.querySelectorAll('.ytm-item').length).toBe(0);
    await flip(true);
    expect(shelf()!.querySelectorAll('.ytm-item').length).toBe(1);
    expect(asked).toEqual(['all lofi beats', 'all lofi beats']);
  });

  it('on asks nothing for results that no longer show', async () => {
    const asked = switched();
    await watchSearch();
    await act(async () => closeWatchSearch());
    await flip(false);
    await flip(true);
    expect(asked).toEqual(['all lofi beats']);
  });

  it('an answer still on its way when the switch goes off never replaces the off line', async () => {
    switched();
    let answer: (v: unknown) => void = () => undefined;
    mocks.set('wall2_ytmusic_search', () => new Promise((r) => { answer = r; }));
    await watchSearch();
    expect(shelf()!.textContent).toContain('Searching YouTube Music');
    await flip(false);
    answer({ items: [LIST], state: 'ok', left: 50 });
    await settle();
    expect(shelf()!.dataset.state).toBe('off');
  });
});

describe('the words an answer is for', () => {
  it('the shelf never states a line for words that were not asked, and asks for the words on show', async () => {
    const asked: string[] = [];
    let answer: (v: unknown) => void = () => undefined;
    mocks.set('wall2_ytmusic_search', () => ({ items: [LIST], state: 'ok', left: 50 }));
    await watchSearch();
    mocks.set('wall2_ytmusic_search', (a) => { asked.push(String(a?.query)); return new Promise((r) => { answer = r; }); });
    await act(async () => useYtmSearch.setState({ results: { 'watch:all': { query: 'other words', status: 'empty', items: [] } } }));
    await settle();
    expect(shelf()!.textContent).not.toContain('No YouTube Music lists for these words.');
    expect(shelf()!.textContent).toContain('Searching YouTube Music');
    expect(asked).toEqual(['lofi beats']);
    answer({ items: [LIST], state: 'ok', left: 50 });
    await settle();
    expect(shelf()!.querySelectorAll('.ytm-item').length).toBe(1);
  });

  it('a search on Listen leaves the Watch shelf as it is', async () => {
    mocks.set('wall2_ytmusic_search', () => ({ items: [LIST], state: 'ok', left: 50 }));
    await watchSearch();
    await act(async () => useYtmSearch.getState().search('rain', 'all', 'listen'));
    await settle();
    expect(shelf()!.querySelectorAll('.ytm-item').length).toBe(1);
    expect(useYtmSearch.getState().results['watch:all']?.query).toBe('lofi beats');
  });
});
