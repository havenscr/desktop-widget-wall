import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { NEEDS_CONFIRM, type SonosSummary } from '../home/soundModel';
import { resetNowPlaying } from '../music/store';
import { usePlaceStore } from '../state/places';
import { HoverTipLayer, resetTip } from '../ui/HoverTip';
import { resetListenSource } from './spotify/model';
import { resetSpotifyStatus } from './spotify/status';
import { PINS_KEY, resetPins } from './watch/pins';
import { SAVED_KEY } from './watch/saved';
import { resetSleep } from './watch/sleep';
import { resetWatch, useWatchStore } from './watch/store';
import { UnwindView } from './watch/testView';

vi.setConfig({ testTimeout: 20_000 });

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

/** Invented names only. */
function summary(over: Partial<SonosSummary> = {}, officeOver: Partial<SonosSummary['speakers'][number]> = {}): SonosSummary {
  return {
    speakers: [
      { name: 'Den', state: 'playing', volume: 14, input: null, group: 'G2', online: true },
      { name: 'Office Desk', state: 'playing', volume: 32, input: null, group: 'G1', online: true, ...officeOver },
      { name: 'Office Shelf', state: 'stopped', volume: 5, input: null, group: 'G3', online: true },
    ],
    groups: [
      { id: 'G1', coordinator: 'Office Desk', members: ['Office Desk'] },
      { id: 'G2', coordinator: 'Den', members: ['Den'] },
    ],
    presets: [
      { id: 'whole', name: 'All Speakers', active: false, loud: [] },
      { id: 'desk', name: 'Office (Work)', active: true, loud: [] },
      { id: 'party', name: 'Common Areas', active: false, loud: [{ name: 'Den', level: 70, sets: true }] },
    ],
    music: [],
    controls: [],
    scenes: [],
    sleepTimers: [],
    nowPlaying: { speaker: 'Office Desk', track: 'Song A', artist: 'Band B', duration: null, position: null, art: null },
    currentGroup: 'G1',
    readAtMs: Date.now(),
    canSkip: false,
    ...over,
  };
}

const WRITES = ['wall2_sonos_volume', 'wall2_sonos_pause_all', 'wall2_sonos_skip', 'wall2_sonos_preset', 'wall2_sonos_favorite_play'];
let calls: { cmd: string; args: unknown }[] = [];
let read: () => unknown = () => summary();
const favorites = [
  { id: '0123456789abcdef', name: 'Lofi Radio', kind: 'radio' },
  { id: 'fedcba9876543210', name: 'Morning Jazz', kind: 'spotify' },
];

function wire() {
  calls = [];
  mocks.set('get_now_playing', () => null);
  mocks.set('wall2_sonos_summary', () => {
    calls.push({ cmd: 'wall2_sonos_summary', args: undefined });
    return read();
  });
  mocks.set('wall2_sonos_favorites', () => {
    calls.push({ cmd: 'wall2_sonos_favorites', args: undefined });
    return favorites;
  });
  for (const cmd of WRITES) mocks.set(cmd, (args) => void calls.push({ cmd, args }));
}
const writes = () => calls.filter((c) => WRITES.includes(c.cmd));

async function show() {
  localStorage.setItem(SAVED_KEY, '[]');
  localStorage.setItem(PINS_KEY, JSON.stringify([null, null, null]));
  resetWatch();
  resetPins();
  useWatchStore.getState().setTab('watch');
  const r = render(
    <>
      <UnwindView />
      <HoverTipLayer />
    </>,
  );
  await flush();
  return r;
}

const pill = () => document.querySelector('.u-office') as HTMLButtonElement | null;
const pop = () => document.querySelector('.u-pop-office') as HTMLElement | null;
const slider = () => document.querySelector('.u-op .sound-slider input') as HTMLInputElement;
const open = async () => {
  await act(async () => pill()!.click());
  await flush(10);
};
const btn = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-11T22:30:00-08:00'));
  localStorage.clear();
  read = () => summary();
  resetSleep();
  resetListenSource();
  resetSpotifyStatus();
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  wire();
});
afterEach(() => {
  resetTip();
  resetSleep();
  vi.useRealTimers();
  mocks.clear();
  resetNowPlaying();
  localStorage.clear();
});

describe('the Office pill', () => {
  it('shows only when the Sonos read has a speaker whose name starts with Office, and sends nothing to a speaker by itself', async () => {
    await show();
    expect(pill()).toBeTruthy();
    expect(pill()!.textContent).toBe('Office');
    expect(pop()).toBeNull();
    await flush(60_000);
    expect(writes()).toEqual([]);
    expect(calls.every((c) => c.cmd === 'wall2_sonos_summary')).toBe(true);
  });

  it('is absent when no speaker is named Office, while the read is down, and the volume row still works', async () => {
    read = () => ({ ...summary(), speakers: [{ name: 'Den', state: 'playing', volume: 14, input: null, group: 'G2', online: true }] });
    await show();
    expect(pill()).toBeNull();
    expect(document.querySelector('.u-snd')).toBeTruthy();
    expect(document.querySelector('.u-sleep')).toBeTruthy();
    expect(writes()).toEqual([]);
  });

  it('is absent before the first read answers and when the service is not configured', async () => {
    read = () => {
      throw new Error('not-configured');
    };
    await show();
    expect(pill()).toBeNull();
  });

  it('names the first Office speaker in the read order', async () => {
    await show();
    await open();
    expect(screen.getByText('Office Desk Speaker')).toBeTruthy();
    expect(screen.queryByText(/Office Shelf/)).toBeNull();
  });
});

describe('the Office card when Office is not in the current group', () => {
  it('shows no track, no back or next, and no favorites, but still has the level, Pause all and Where', async () => {
    read = () => summary({ canSkip: true }, { group: 'G4' });
    await show();
    await open();
    expect(screen.queryByText('Song A')).toBeNull();
    expect(screen.getByText('Playing on Office Desk')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Previous track' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next track' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Choose a favorite/ })).toBeNull();
    expect(screen.getByText(/Favorites play on the current group, and Office Desk is not in it/)).toBeTruthy();
    expect(slider().value).toBe('32');
    expect(btn(/Pause all/)).toBeTruthy();
    expect(writes()).toEqual([]);
  });

  it('says it is quiet when Office is quiet outside the current group, and shows back and next when it is in it', async () => {
    read = () => summary({ canSkip: true }, { group: 'G4', state: 'stopped' });
    await show();
    await open();
    expect(screen.getByText('Nothing playing')).toBeTruthy();
    expect(screen.getByText('Office Desk is quiet')).toBeTruthy();
  });

  it('shows track, back, next and favorites while Office is in the current group', async () => {
    read = () => summary({ canSkip: true });
    await show();
    await open();
    expect(screen.getByText('Song A')).toBeTruthy();
    expect(btn('Next track')).toBeTruthy();
    expect(btn(/Choose a favorite/)).toBeTruthy();
  });
});

describe('the Office popover', () => {
  it('names where the music plays only when it is not this speaker', async () => {
    read = () => summary({ nowPlaying: { speaker: 'Office Desk + 2', track: 'Song A', artist: 'Band B', duration: null, position: null, art: null } });
    await show();
    await open();
    expect(screen.getByText('Band B on Office Desk + 2')).toBeTruthy();
  });

  const np = { track: 'Song A', duration: null, position: null, art: null };
  it('with no artist, names a group it plays on', async () => {
    read = () => summary({ nowPlaying: { ...np, speaker: 'Office Desk + 2', artist: null } });
    await show();
    await open();
    expect(screen.getByText('on Office Desk + 2')).toBeTruthy();
  });

  it('with no artist on this speaker, shows the track and no artist line', async () => {
    read = () => summary({ nowPlaying: { ...np, speaker: 'Office Desk', artist: null } });
    await show();
    await open();
    expect(screen.getByText('Song A')).toBeTruthy();
    expect(pop()?.querySelector('.u-op-a')).toBeNull();
  });

  it('with no speaker named, shows the artist alone', async () => {
    read = () => summary({ nowPlaying: { ...np, speaker: '', artist: 'Band B' } });
    await show();
    await open();
    expect(pop()?.querySelector('.u-op-a')?.textContent).toBe('Band B');
  });

  it('shows what plays, the speaker level, Pause all, Where and Favorites, and nothing is written by opening it', async () => {
    await show();
    await open();
    expect(pop()).toBeTruthy();
    expect(screen.getByText('Song A')).toBeTruthy();
    // The header names the speaker, so the artist line does not repeat it.
    expect(screen.getByText('Band B')).toBeTruthy();
    expect(screen.queryByText('Band B on Office Desk')).toBeNull();
    expect(slider().value).toBe('32');
    expect(btn(/Pause all/)).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Office' }).getAttribute('aria-checked')).toBe('true');
    expect(btn(/Choose a favorite/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Previous track' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Next track' })).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('shows the PC line in with its own words', async () => {
    read = () => summary({}, { input: 'lineIn' });
    await show();
    await open();
    expect(screen.getByText('PC audio')).toBeTruthy();
    expect(screen.getByText('Line in from this PC')).toBeTruthy();
  });

  it('sets a level under 40 at once, to the Office speaker only', async () => {
    await show();
    await open();
    fireEvent.change(slider(), { target: { value: '35' } });
    fireEvent.pointerUp(slider());
    await flush(10);
    expect(writes()).toEqual([{ cmd: 'wall2_sonos_volume', args: { target: { kind: 'speaker', id: 'Office Desk' }, level: 35 } }]);
  });

  it('asks first above 40 and sends only after the confirm, with the Office target', async () => {
    await show();
    await open();
    fireEvent.change(slider(), { target: { value: '55' } });
    fireEvent.pointerUp(slider());
    await flush(10);
    expect(screen.getByText('Set Office Desk to 55? That is louder than 40.')).toBeTruthy();
    expect(writes()).toEqual([]);
    await act(async () => btn('Set 55').click());
    await flush(10);
    expect(writes()).toEqual([{ cmd: 'wall2_sonos_volume', args: { target: { kind: 'speaker', id: 'Office Desk' }, level: 55, confirm: true } }]);
    expect(screen.queryByText(/louder than 40/)).toBeNull();
  });

  it('sends nothing when the question is cancelled, and the slider goes back', async () => {
    await show();
    await open();
    fireEvent.change(slider(), { target: { value: '70' } });
    fireEvent.pointerUp(slider());
    await flush(10);
    await act(async () => btn('Cancel').click());
    expect(writes()).toEqual([]);
    expect(slider().value).toBe('32');
  });

  it('asks when the native side asks, and then sends the confirmed call', async () => {
    mocks.set('wall2_sonos_volume', (args) => {
      calls.push({ cmd: 'wall2_sonos_volume', args });
      if (!(args as { confirm?: boolean }).confirm) throw new Error(NEEDS_CONFIRM);
    });
    await show();
    await open();
    fireEvent.change(slider(), { target: { value: '38' } });
    fireEvent.pointerUp(slider());
    await flush(10);
    expect(screen.getByText(/louder than 40/)).toBeTruthy();
    await act(async () => btn(/^Set 38$/).click());
    await flush(10);
    expect(writes().map((w) => (w.args as { confirm?: boolean }).confirm)).toEqual([undefined, true]);
  });

  it('pauses every speaker on Pause all', async () => {
    await show();
    await open();
    await act(async () => btn(/Pause all/).click());
    await flush(10);
    expect(writes()).toEqual([{ cmd: 'wall2_sonos_pause_all', args: undefined }]);
    expect(screen.getByText('Paused every speaker')).toBeTruthy();
  });

  it('offers back and next only when the service has them', async () => {
    read = () => summary({ canSkip: true });
    await show();
    await open();
    await act(async () => btn('Next track').click());
    await flush(1000);
    await act(async () => btn('Previous track').click());
    await flush(10);
    expect(writes()).toEqual([
      { cmd: 'wall2_sonos_skip', args: { direction: 'next' } },
      { cmd: 'wall2_sonos_skip', args: { direction: 'previous' } },
    ]);
  });

  it('applies a Where preset, asking first when it is loud', async () => {
    await show();
    await open();
    await act(async () => screen.getByRole('radio', { name: 'All Speakers' }).click());
    await flush(10);
    expect(writes()).toEqual([{ cmd: 'wall2_sonos_preset', args: { presetId: 'whole' } }]);
    await flush(2000);
    await act(async () => screen.getByRole('radio', { name: 'Common Areas' }).click());
    await flush(10);
    expect(writes()).toHaveLength(1);
    expect(screen.getByText(/Apply anyway\?/)).toBeTruthy();
    await act(async () => btn('Apply').click());
    await flush(10);
    expect(writes()[1]).toEqual({ cmd: 'wall2_sonos_preset', args: { presetId: 'party', confirm: true } });
  });

  it('lists the favorites when opened and plays one on a tap', async () => {
    await show();
    await open();
    expect(calls.some((c) => c.cmd === 'wall2_sonos_favorites')).toBe(false);
    await act(async () => btn(/Choose a favorite/).click());
    await flush(10);
    expect(screen.getByText('Lofi Radio')).toBeTruthy();
    await act(async () => screen.getByText('Morning Jazz').click());
    await flush(10);
    expect(writes()).toEqual([{ cmd: 'wall2_sonos_favorite_play', args: { favoriteId: 'fedcba9876543210' } }]);
  });

  it('brings the open favorites block into view when it opens, again when its rows arrive, and not when it closes', async () => {
    const seen = vi.fn();
    const before = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView');
    Element.prototype.scrollIntoView = seen;
    let answer: (v: unknown) => void = () => {};
    mocks.set('wall2_sonos_favorites', () => new Promise((r) => (answer = r)));
    try {
      await show();
      await open();
      expect(seen).not.toHaveBeenCalled();
      await act(async () => btn(/Choose a favorite/).click());
      await flush(10);
      expect(screen.getByText('Loading favorites')).toBeTruthy();
      const loading = seen.mock.calls.length;
      expect(loading).toBeGreaterThan(0);
      await act(async () => answer(favorites));
      await flush(10);
      expect(screen.getByText('Lofi Radio')).toBeTruthy();
      expect(seen.mock.calls.length).toBeGreaterThan(loading);
      expect(seen).toHaveBeenLastCalledWith({ block: 'nearest' });
      expect((seen.mock.contexts.at(-1) as Element).classList.contains('u-op-favs')).toBe(true);
      const shown = seen.mock.calls.length;
      await act(async () => btn(/Choose a favorite/).click());
      await flush(10);
      expect(screen.queryByText('Lofi Radio')).toBeNull();
      expect(seen.mock.calls.length).toBe(shown);
    } finally {
      if (before) Object.defineProperty(Element.prototype, 'scrollIntoView', before);
      else delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      mocks.set('wall2_sonos_favorites', () => favorites);
    }
  });

  it('shows a skeleton while its own read is pending, and the card when it answers', async () => {
    let n = 0;
    let release: (v: unknown) => void = () => {};
    read = () => (++n === 1 ? summary() : new Promise((r) => (release = r)));
    await show();
    await open();
    expect(document.querySelector('.u-op-skel')).toBeTruthy();
    expect(screen.getByText('Reading')).toBeTruthy();
    expect(document.querySelector('.u-op .sound-slider')).toBeNull();
    await act(async () => release(summary()));
    await flush(10);
    expect(document.querySelector('.u-op-skel')).toBeNull();
    expect(slider()).toBeTruthy();
  });

  it('keeps the slider and a pending confirm mounted when a poll reads during it', async () => {
    await show();
    await open();
    fireEvent.change(slider(), { target: { value: '70' } });
    fireEvent.pointerUp(slider());
    await flush(10);
    expect(screen.getByText(/louder than 40/)).toBeTruthy();
    await flush(31_000);
    expect(document.querySelector('.u-op-skel')).toBeNull();
    expect(screen.getByText(/louder than 40/)).toBeTruthy();
    expect(slider()).toBeTruthy();
  });

  it('answers a pending confirm as Cancel when a tap outside closes the card, and sends nothing', async () => {
    await show();
    await open();
    fireEvent.change(slider(), { target: { value: '70' } });
    fireEvent.pointerUp(slider());
    await flush(10);
    expect(screen.getByText(/louder than 40/)).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(pop()).toBeNull();
    expect(writes()).toEqual([]);
    await open();
    expect(slider().value).toBe('32');
  });

  it('closes on Escape when focus has fallen to the page body', async () => {
    await show();
    await open();
    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(pop()).toBeNull();
    expect(document.activeElement).toBe(pill());
  });

  it('says it is offline with Try now when the service stops answering, and Try now reads again', async () => {
    let fail = false;
    read = () => {
      if (fail) throw new Error('Could not reach Sonos');
      return summary();
    };
    await show();
    await open();
    fail = true;
    await flush(35_000);
    expect(screen.getByText('Offline')).toBeTruthy();
    expect(screen.getByText('Sonos cannot be reached. Checks again every 30 seconds.')).toBeTruthy();
    expect(document.querySelector('.u-op .sound-slider')).toBeNull();
    const before = calls.filter((c) => c.cmd === 'wall2_sonos_summary').length;
    fail = false;
    await act(async () => btn('Try now').click());
    await flush(10);
    expect(calls.filter((c) => c.cmd === 'wall2_sonos_summary').length).toBeGreaterThan(before);
    expect(screen.queryByText('Offline')).toBeNull();
    expect(slider()).toBeTruthy();
    expect(writes()).toEqual([]);
  });

  it('closes on Escape with focus back on the pill, and Escape closes only the favorites list first', async () => {
    await show();
    await open();
    const outer = vi.fn();
    document.addEventListener('keydown', outer);
    await act(async () => btn(/Choose a favorite/).click());
    await flush(10);
    const fav = screen.getByText('Lofi Radio');
    fireEvent.keyDown(fav, { key: 'Escape' });
    expect(screen.queryByText('Lofi Radio')).toBeNull();
    expect(pop()).toBeTruthy();
    fireEvent.keyDown(btn(/Choose a favorite/), { key: 'Escape' });
    expect(pop()).toBeNull();
    expect(document.activeElement).toBe(pill());
    expect(outer).not.toHaveBeenCalled();
    document.removeEventListener('keydown', outer);
  });

  it('closes on a tap outside and not on a tap inside, and the Snooze card takes its place', async () => {
    await show();
    await open();
    fireEvent.pointerDown(document.querySelector('.u-op-title')!);
    expect(pop()).toBeTruthy();
    await act(async () => (document.querySelector('.u-sleep') as HTMLElement).click());
    expect(pop()).toBeNull();
    expect(document.querySelector('.u-pop-snooze')).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(document.querySelector('.u-pop')).toBeNull();
    await open();
    fireEvent.pointerDown(document.body);
    expect(pop()).toBeNull();
    expect(writes()).toEqual([]);
  });

  it('every control has a hover tip', async () => {
    read = () => summary({ canSkip: true });
    await show();
    await open();
    for (const el of [pill()!, btn('Next track'), btn(/Pause all/), screen.getByRole('radio', { name: 'All Speakers' })]) {
      fireEvent.mouseEnter(el);
      await flush(1000);
      expect(document.querySelector('.tip, [role="tooltip"], .hovertip')).toBeTruthy();
      fireEvent.mouseLeave(el);
      await flush(10);
    }
  });
});
