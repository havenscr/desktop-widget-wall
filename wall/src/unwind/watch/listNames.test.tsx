import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { resetNowPlaying } from '../../music/store';
import { useSignalStore } from '../../signals/store';
import { usePlaceStore } from '../../state/places';
import { resetLastPlayed } from '../lastPlayed';
import { resetQueue } from '../ytmusic/queue';
import { TALL_OPEN_MS } from '../spotify/model';
import { resetOwnDetails } from './ownDetails';
import { resetLiveNow } from './liveNow';
import { readYoutubeStatus, resetYoutubeStatus } from '../ytmusic/status';
import { useListView } from './listViewStore';
import { OWN_KEY, resetOwnLists } from './ownLists';
import { resetOwnPlay } from './ownPlay';
import { framePoster } from './PlayerFrame';
import { defaultLabel, kindName } from './links';
import { SAVED_KEY } from './saved';
import { resetWatch, useWatchStore } from './store';
import { UnwindView } from './testView';

vi.setConfig({ testTimeout: 20_000 });

/** The grown card in the list view: a row at rest is its name alone, the count, date and badge show while the card is hovered. */
const growList = async () => {
  act(() => useListView.getState().setHover('list'));
  fireEvent.pointerEnter(document.querySelector('.w-card')!);
  await flush(TALL_OPEN_MS + 50);
};
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const SINGLE = 'Ab3dEfGh1jK';
const LIVE = 'Lofi_Live01';
const PL = 'PLmockPlaylist0001';
const w = () => useWatchStore.getState();

function seed(saved: unknown[]) {
  localStorage.setItem(SAVED_KEY, JSON.stringify(saved));
  localStorage.setItem(OWN_KEY, JSON.stringify({ v: 1, lists: { ownlist00001: { items: [], shuffle: false, repeat: false } } }));
  resetWatch();
  resetOwnLists();
  resetOwnPlay();
  resetQueue();
  resetOwnDetails();
  w().setTab('watch');
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetTip();
  resetYoutubeStatus();
  resetLiveNow();
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  useSignalStore.setState({ call: null });
  mocks.set('get_now_playing', () => null);
  mocks.set('wall2_youtube_status', () => ({ setup: false, signedIn: false, reason: 'not set up', searchesLeft: null }));
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
  resetNowPlaying();
  resetLastPlayed();
  localStorage.clear();
  framePoster.render = null;
});

describe('the empty Watch list', () => {
  it('draws no line of link patterns; the field says in plain words which links work', async () => {
    seed([]);
    render(
      <>
        <UnwindView />
        <HoverTipLayer />
      </>,
    );
    await flush();
    expect(document.querySelector('.w-forms')).toBeNull();
    expect(document.body.textContent).not.toContain('youtu.be/');
    expect(screen.getByText(/Save the videos, playlists, live streams and Twitch channels/)).toBeTruthy();
    expect(screen.getByPlaceholderText('Search YouTube, or paste any link')).toBeTruthy();
  });
});

describe('every row has its own icon and names its kind', () => {
  it('a single video, a live stream, a YouTube playlist, a wall playlist and a Twitch channel show five different icons, each with a kind tip', async () => {
    seed([
      { kind: 'video', id: SINGLE, label: 'A video' },
      { kind: 'live', id: LIVE, label: 'A stream' },
      { kind: 'playlist', id: PL, label: 'A playlist' },
      { kind: 'own', id: 'ownlist00001', label: 'Mine' },
      { kind: 'twitch', id: 'pixel_harbor', label: 'A channel' },
    ]);
    render(
      <>
        <UnwindView />
        <HoverTipLayer />
      </>,
    );
    await flush();
    const kinds = [...document.querySelectorAll('.w-list .w-kind')];
    expect(kinds).toHaveLength(5);
    const looks = kinds.map((k) => k.innerHTML);
    expect(new Set(looks).size).toBe(5);
    const expected = ['video', 'live', 'playlist', 'own', 'twitch'] as const;
    for (const [i, kind] of expected.entries()) {
      fireEvent.mouseEnter(kinds[i]!);
      await flush(400);
      expect(document.querySelector('.hover-tip')?.textContent).toContain(kindName(kind));
      fireEvent.mouseLeave(kinds[i]!);
      await flush(100);
    }
  });
});

describe('a saved item shows its real name as soon as the wall knows it', () => {
  it('YouTube details name an unnamed video and live stream, and never overwrite a name that was typed', async () => {
    seed([
      { kind: 'video', id: SINGLE, label: defaultLabel({ kind: 'video', id: SINGLE }) },
      { kind: 'live', id: LIVE, label: defaultLabel({ kind: 'live', id: LIVE }) },
      { kind: 'video', id: 'Zz9dEfGh1jK', label: 'My own name' },
    ]);
    mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 100 }));
    mocks.set('wall2_youtube_videos', (a) => (a as { ids: string[] }).ids.map((id) => ({ id, title: `Real title ${id.slice(0, 4)}`, channel: 'Chan', seconds: 60 })));
    render(<UnwindView />);
    await flush();
    await flush();
    const labels = Object.fromEntries(w().saved.map((i) => [i.id, i.label]));
    expect(labels[SINGLE]).toBe('Real title Ab3d');
    expect(labels[LIVE]).toBe('Real title Lofi');
    expect(labels['Zz9dEfGh1jK']).toBe('My own name');
    expect(JSON.parse(localStorage.getItem(SAVED_KEY)!).map((i: { label: string }) => i.label)).toContain('Real title Ab3d');
  });

  it('a pasted link saved with its default name takes the length and views the details call sends', async () => {
    seed([{ kind: 'video', id: SINGLE, label: defaultLabel({ kind: 'video', id: SINGLE }) }]);
    mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 100 }));
    mocks.set('wall2_youtube_videos', (a) => (a as { ids: string[] }).ids.map((id) => ({ id, title: 'Pasted title', channel: 'Chan', seconds: 90, views: 12345 })));
    render(<UnwindView />);
    await flush();
    await flush();
    expect(w().saved[0]).toMatchObject({ label: 'Pasted title', seconds: 90, views: 12345 });
    expect(JSON.parse(localStorage.getItem(SAVED_KEY)!)[0].views).toBe(12345);
  });

  describe('upload day back-fill', () => {
    const named = () => seed([{ kind: 'video', id: SINGLE, label: 'My own name' }, { kind: 'video', id: 'Zz9dEfGh1jK', label: 'Other', uploaded: '2022-02-02' }]);
    const answer = (calls: string[][]) => mocks.set('wall2_youtube_videos', (a) => { calls.push((a as { ids: string[] }).ids); return (a as { ids: string[] }).ids.map((id) => ({ id, title: 'T', channel: 'C', seconds: 60, published: '2023-03-14' })); });
    it('asks only when the sort is Newest uploaded, for items lacking a day, and fills it', async () => {
      const calls: string[][] = [];
      named();
      mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 100 }));
      answer(calls);
      render(<UnwindView />);
      await flush();
      await flush();
      expect(calls).toEqual([]);
      act(() => useListView.getState().setSort('uploaded'));
      await flush();
      await flush();
      try {
        expect(calls).toEqual([[SINGLE]]);
        expect(w().saved.find((i) => i.id === SINGLE)).toMatchObject({ label: 'My own name', uploaded: '2023-03-14' });
      } finally {
        useListView.getState().setSort('recent');
      }
    });
    it('asks nothing while signed out', async () => {
      const calls: string[][] = [];
      named();
      answer(calls);
      useListView.getState().setSort('uploaded');
      try {
        render(<UnwindView />);
        await flush();
        await flush();
        expect(calls).toEqual([]);
        expect(w().saved.find((i) => i.id === SINGLE)!.uploaded).toBeUndefined();
      } finally {
        useListView.getState().setSort('recent');
      }
    });
  });

  describe('Newest uploaded, signing in and rendering', () => {
    const signedIn = () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 100 });
    it('back-fills when YouTube sign-in becomes ready while the sort is already picked', async () => {
      const calls: string[][] = [];
      seed([{ kind: 'video', id: SINGLE, label: 'My own name' }]);
      mocks.set('wall2_youtube_videos', (a) => { calls.push((a as { ids: string[] }).ids); return (a as { ids: string[] }).ids.map((id) => ({ id, title: 'T', channel: 'C', seconds: 60, published: '2023-03-14' })); });
      useListView.getState().setSort('uploaded');
      try {
        render(<UnwindView />);
        await flush();
        await flush();
        expect(calls).toEqual([]);
        mocks.set('wall2_youtube_status', signedIn);
        await act(async () => { await readYoutubeStatus(); });
        await flush();
        await flush();
        expect(calls).toEqual([[SINGLE]]);
        expect(w().saved[0]).toMatchObject({ uploaded: '2023-03-14' });
      } finally {
        useListView.getState().setSort('recent');
      }
    });
    it('a video that is live now sorts first and reads Live; an archived /live/ link sorts by its upload day', async () => {
      seed([
        { kind: 'video', id: SINGLE, label: 'Plain upload', uploaded: '2024-05-05' },
        { kind: 'live', id: LIVE, label: 'Archived broadcast', uploaded: '2022-01-01' },
        { kind: 'video', id: 'Zz9dEfGh1jK', label: 'Streaming now' },
      ]);
      mocks.set('wall2_youtube_status', signedIn);
      mocks.set('wall2_youtube_videos', (a) => (a as { ids: string[] }).ids.map((id) => ({ id, title: 'T', channel: 'C', seconds: null, published: '2025-06-06', live: id === 'Zz9dEfGh1jK' })));
      useListView.getState().setSort('uploaded');
      try {
        render(<UnwindView />);
        await flush();
        await growList();
        const rows = [...document.querySelectorAll('.w-list li')].map((li) => li.textContent ?? '');
        const at = (label: string) => rows.findIndex((r) => r.includes(label));
        expect(at('Streaming now')).toBeLessThan(at('Plain upload'));
        expect(at('Plain upload')).toBeLessThan(at('Archived broadcast'));
        expect(rows[at('Streaming now')]).toContain('Live');
        expect(rows[at('Archived broadcast')]).not.toContain('Live');
        expect(rows[at('Archived broadcast')]).toContain('Jan 1, 2022');
      } finally {
        useListView.getState().setSort('recent');
      }
    });
    it('keeps a non-current year on an upload date in the picture views too', async () => {
      seed([{ kind: 'video', id: SINGLE, label: 'Old upload', uploaded: '2023-03-05' }]);
      useListView.getState().setSort('uploaded');
      try {
        for (const mode of ['small', 'large'] as const) {
          useListView.getState().setHover(mode);
          const { unmount } = render(<UnwindView />);
          await flush();
          fireEvent.pointerEnter(document.querySelector('.w-card')!);
          await flush(TALL_OPEN_MS + 50);
          expect(document.querySelector(`.w-list.m-${mode}`)).not.toBeNull();
          expect(document.querySelector('.w-list .w-sub')!.textContent).toContain('Mar 5, 2023');
          unmount();
        }
      } finally {
        useListView.getState().setHover('small');
        useListView.getState().setSort('recent');
      }
    });
  });

  it('the same id saved as a video and as a live stream: each unnamed row is filled by its own key', async () => {
    seed([
      { kind: 'video', id: SINGLE, label: defaultLabel({ kind: 'video', id: SINGLE }) },
      { kind: 'live', id: SINGLE, label: defaultLabel({ kind: 'live', id: SINGLE }) },
    ]);
    mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 100 }));
    mocks.set('wall2_youtube_videos', (a) => (a as { ids: string[] }).ids.map((id) => ({ id, title: 'Shared id title', channel: 'Chan', seconds: 60 })));
    render(<UnwindView />);
    await flush();
    await flush();
    expect(w().saved.map((i) => [i.kind, i.label])).toEqual([['video', 'Shared id title'], ['live', 'Shared id title']]);
  });

  it('with the details unavailable the kind name stays until the player reports the title', async () => {
    seed([{ kind: 'video', id: SINGLE, label: defaultLabel({ kind: 'video', id: SINGLE }) }]);
    render(<UnwindView />);
    await flush();
    expect(w().saved[0]!.label).toBe('YouTube video');
    expect(w().fillLabel(`video:${SINGLE}`, 'Title from the player')).toBe(true);
    expect(w().fillLabel(`video:${SINGLE}`, 'Another title')).toBe(false);
  });
});

describe('a single video can always be saved on its own', () => {
  it('the add menu has a plain Watch list row: it saves the video by itself with its title, shows a check, and takes it out again', async () => {
    seed([{ kind: 'own', id: 'ownlist00001', label: 'Mine' }]);
    render(<UnwindView />);
    await flush();
    act(() => void w().playMusic(SINGLE, 'Library name'));
    act(() => w().setReport({ title: 'Reported title' }));
    await flush();
    await act(async () => screen.getByRole('button', { name: 'Add to a playlist' }).click());
    const pick = () => within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Save to Watch list' });
    expect(pick().querySelector('.w-pop-check')).toBeNull();
    expect(w().saved.some((i) => i.kind === 'video')).toBe(false);
    // The plain choice saves it by itself, named by the title the menu knows.
    await act(async () => pick().click());
    expect(w().saved.find((i) => i.kind === 'video' && i.id === SINGLE)?.label).toBe('Reported title');
    expect(pick().querySelector('.w-pop-check')).not.toBeNull();
    // A second click takes it out again (it is not the video playing from the list, so playing goes on).
    await act(async () => pick().click());
    expect(w().saved.some((i) => i.kind === 'video' && i.id === SINGLE)).toBe(false);
  });

  it('unticking "Save to Watch list" only takes it out of the list: the video playing from the list keeps playing', async () => {
    seed([{ kind: 'own', id: 'ownlist00001', label: 'Mine' }, { kind: 'video', id: SINGLE, label: 'Kept name' }]);
    render(<UnwindView />);
    await flush();
    act(() => w().play({ kind: 'video', id: SINGLE }));
    await flush();
    expect(w().playing?.id).toBe(SINGLE);
    await act(async () => screen.getByRole('button', { name: 'Add to a playlist' }).click());
    await act(async () => within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Save to Watch list' }).click());
    expect(w().saved.some((i) => i.kind === 'video')).toBe(false);
    expect(w().playing?.id).toBe(SINGLE);
  });
});
