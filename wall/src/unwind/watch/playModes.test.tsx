// @ts-ignore node's own file call; the stylesheet rules are read as text.
import { readFileSync } from 'node:fs';
import { act, fireEvent, render, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import { resetNowPlaying } from '../../music/store';
import type { YtVideo } from '../../music/youtube';
import { useSignalStore } from '../../signals/store';
import { usePlaceStore } from '../../state/places';
import { HoverTipLayer, resetTip, TIP_DELAY_MS } from '../../ui/HoverTip';
import { resetLastPlayed } from '../lastPlayed';
import { nextRepeat } from '../PlayModeButtons';
import { LOAD_GAP_MS, playAll, resetQueue, useYtQueue } from '../ytmusic/queue';
import { OWN_KEY, resetOwnLists, useOwnLists } from './ownLists';
import { playOwn, resetOwnPlay, useOwnPlay } from './ownPlay';
import { framePoster } from './PlayerFrame';
import { playModesFor, resetPlayModes } from './playModes';
import { SAVED_KEY, type SavedItem } from './saved';
import { resetWatch, useWatchStore } from './store';
import { UnwindView } from './testView';
import { YOUTUBE_EMBED_ORIGIN } from './urls';

vi.setConfig({ testTimeout: 20_000 });

const V = 'Ab3dEfGh1jK';
const PL = 'PLmockPlaylist0001';
const LIVE = 'Lofi_Live01';
const FRIDAY = 'fridaywind01';
const vid = (n: number) => `mockvideo${String(n).padStart(2, '0')}`;
const ITEMS: SavedItem[] = [
  { kind: 'video', id: V, label: 'Night drive mix' },
  { kind: 'playlist', id: PL, label: 'Weekend list' },
  { kind: 'live', id: LIVE, label: 'Lofi radio' },
  { kind: 'twitch', id: 'pixel_harbor', label: 'pixel_harbor' },
  { kind: 'own', id: FRIDAY, label: 'Friday wind down' },
];

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const cmd = (func: string, args: unknown[] = []) => JSON.stringify({ event: 'command', func, args });
/** The commands posted to the frame (the handshake left out). */
const sent = (post: { mock: { calls: unknown[][] } }) => post.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('"command"'));

function seed(own: { shuffle?: boolean; repeat?: boolean } = {}) {
  localStorage.setItem(SAVED_KEY, JSON.stringify(ITEMS));
  const items = Array.from({ length: 4 }, (_, i) => ({ id: vid(i + 1), title: `Video ${i + 1}`, seconds: 600 }));
  localStorage.setItem(OWN_KEY, JSON.stringify({ v: 1, lists: { [FRIDAY]: { items, shuffle: !!own.shuffle, repeat: !!own.repeat } } }));
  resetWatch();
  resetOwnLists();
  resetOwnPlay();
  resetQueue();
  resetPlayModes();
  useWatchStore.getState().setTab('watch');
}

/** The frame on screen, loaded, with its posts caught. */
function loadedFrame() {
  const frame = document.querySelector('iframe')!;
  const win = frame.contentWindow!;
  const post = vi.spyOn(win, 'postMessage').mockImplementation(() => {});
  act(() => void fireEvent.load(frame));
  return { frame, win, post };
}

async function playing(kind: SavedItem['kind'], load = true) {
  seed();
  useWatchStore.getState().play(ITEMS.find((i) => i.kind === kind)!);
  const r = render(
    <>
      <UnwindView />
      <HoverTipLayer />
    </>,
  );
  await flush();
  return { r, ...(load && kind !== 'twitch' ? loadedFrame() : {}) };
}

function send(win: Window, info: object) {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { origin: YOUTUBE_EMBED_ORIGIN, data: JSON.stringify({ event: 'infoDelivery', info }), source: win }));
  });
}

/** Repeat is named by its state ("Repeat: off"); the helpers below read any of them as Repeat. */
const REPEAT_NAME = /^Repeat: /;
const named = (name: string) => (name === 'Repeat' ? REPEAT_NAME : name);

/** The row's buttons and its line, by name, in order (the line as `|`). */
const rowOrder = () =>
  [...document.querySelector('.w-now > .w-ctl')!.children].map((el) => (el.classList.contains('w-ctl-line') ? '|' : (el.getAttribute('aria-label')?.replace(/^Repeat: .*/, 'Repeat') ?? el.className)));

const btn = (name: string) => within(document.querySelector<HTMLElement>('.w-now > .w-ctl')!).getByRole('button', { name: named(name) });
const queryBtn = (name: string) => within(document.querySelector<HTMLElement>('.w-now > .w-ctl')!).queryByRole('button', { name: named(name) });

async function tipOf(el: HTMLElement) {
  resetTip();
  act(() => void fireEvent.mouseEnter(el));
  await flush(TIP_DELAY_MS);
  const text = document.querySelector('.hover-tip')?.textContent ?? null;
  act(() => void fireEvent.mouseLeave(el));
  return text;
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  useSignalStore.setState({ call: null });
  mocks.set('get_now_playing', () => null);
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
  resetNowPlaying();
  resetLastPlayed();
  resetOwnPlay();
  resetQueue();
  localStorage.clear();
  framePoster.render = null;
});

describe('the row', () => {
  it('a playlist: shuffle, Previous, Play, Next, repeat, the line, then mute, Open in YouTube and the gear', async () => {
    await playing('playlist');
    expect(rowOrder()).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat', '|', 'Mute', 'Open in YouTube', 'How video is shown']);
  });

  it('one video: no shuffle; repeat after Next; Add to a playlist before the gear', async () => {
    await playing('video');
    expect(rowOrder()).toEqual(['Previous', 'Pause', 'Next', 'Repeat', '|', 'Mute', 'Open in YouTube', 'Add to a playlist', 'How video is shown']);
  });

  it('a live stream has neither button; Twitch has neither, no line, and keeps its Stop', async () => {
    const { r } = await playing('live');
    expect(rowOrder()).toEqual(['Previous', 'Pause', 'Next', '|', 'Mute', 'Open in YouTube', 'How video is shown']);
    r.unmount();
    await playing('twitch');
    expect(rowOrder()).toEqual(['Stop', 'Open on Twitch', 'How video is shown']);
  });

  it('YouTube has no Stop button, and Escape still stops', async () => {
    for (const kind of ['video', 'playlist'] as const) {
      const { r } = await playing(kind);
      expect(queryBtn('Stop')).toBeNull();
      act(() => void fireEvent.keyDown(document.body, { key: 'Escape' }));
      expect(useWatchStore.getState().playing).toBeNull();
      r.unmount();
    }
  });

  it('Twitch\'s Stop stops it', async () => {
    await playing('twitch');
    await act(async () => btn('Stop').click());
    expect(useWatchStore.getState().playing).toBeNull();
  });

  it('draws Play at 52 px with a 28 px icon, and the line 1 px by 28 px in the middle of the free space', async () => {
    await playing('video');
    expect(btn('Pause').querySelector('svg')!.getAttribute('width')).toBe('28');
    const css: string = readFileSync('src/styles/unwind.css', 'utf8');
    const rule = (sel: string) => css.slice(css.indexOf(`${sel} {`), css.indexOf('}', css.indexOf(`${sel} {`)));
    expect(rule('.w-ctl .rd.w-ctl-play')).toContain('width: 52px');
    expect(rule('.w-ctl .rd.w-ctl-play')).toContain('height: 52px');
    expect(rule('.w-ctl-line')).toContain('flex: 1 1 auto');
    expect(rule('.w-ctl-line')).toContain('justify-content: center');
    expect(rule('.w-ctl-line > span')).toContain('width: 1px');
    expect(rule('.w-ctl-line > span')).toContain('height: 28px');
    expect(rule('.w-ctl-line > span')).toContain('rgba(200, 190, 255, 0.32)');
    expect(document.querySelectorAll('.w-ctl-line > span')).toHaveLength(1);
  });
});

describe('the buttons cycle, with their tips', () => {
  it('a playlist\'s shuffle: off, on, off, sending setShuffle', async () => {
    const { post } = await playing('playlist');
    post!.mockClear();
    const shuffle = btn('Shuffle');
    expect(shuffle.getAttribute('aria-pressed')).toBe('false');
    expect(await tipOf(shuffle)).toBe('Shuffle: off');
    await act(async () => shuffle.click());
    expect(shuffle.getAttribute('aria-pressed')).toBe('true');
    expect(shuffle.className).toContain(' on');
    expect(await tipOf(shuffle)).toBe('Shuffle: on');
    await act(async () => shuffle.click());
    expect(shuffle.getAttribute('aria-pressed')).toBe('false');
    expect(sent(post!)).toEqual([cmd('setShuffle', [true]), cmd('setShuffle', [false])]);
    expect(post!.mock.calls.every((c) => (c[1] as unknown) === YOUTUBE_EMBED_ORIGIN)).toBe(true);
  });

  it('a playlist\'s repeat: off, the whole list, this one (a "1"), off, sending setLoop', async () => {
    const { post } = await playing('playlist');
    post!.mockClear();
    const repeat = btn('Repeat');
    const seen: [string | null, string | null, string | null, string | null][] = [];
    for (let i = 0; i < 4; i += 1) {
      seen.push([repeat.getAttribute('aria-label'), repeat.getAttribute('aria-pressed'), await tipOf(repeat), repeat.querySelector('.pm-one')?.textContent ?? null]);
      await act(async () => repeat.click());
    }
    // The name says the state, so the whole list and this one do not sound the same.
    expect(seen).toEqual([
      ['Repeat: off', 'false', 'Repeat: off', null],
      ['Repeat: the whole list', 'true', 'Repeat: the whole list', null],
      ['Repeat: this one', 'true', 'Repeat: this one', '1'],
      ['Repeat: off', 'false', 'Repeat: off', null],
    ]);
    expect(sent(post!)).toEqual([cmd('setLoop', [true]), cmd('setLoop', [false]), cmd('setLoop', [false]), cmd('setLoop', [true])]);
  });

  it('one video\'s repeat: off and this one only, sending nothing', async () => {
    const { post } = await playing('video');
    post!.mockClear();
    const repeat = btn('Repeat');
    await act(async () => repeat.click());
    expect(await tipOf(repeat)).toBe('Repeat: this one');
    expect(repeat.getAttribute('aria-label')).toBe('Repeat: this one');
    expect(repeat.querySelector('.pm-one')).not.toBeNull();
    await act(async () => repeat.click());
    expect(await tipOf(repeat)).toBe('Repeat: off');
    expect(post!.mock.calls.some((c) => String(c[0]).includes('setLoop'))).toBe(false);
  });

  it('nothing changes while the frame has not loaded (the command reached no player)', async () => {
    await playing('playlist', false);
    await act(async () => btn('Shuffle').click());
    await act(async () => btn('Repeat').click());
    expect(btn('Shuffle').getAttribute('aria-pressed')).toBe('false');
    expect(btn('Repeat').getAttribute('aria-pressed')).toBe('false');
  });

  it('a new play starts with both off (nothing is kept)', async () => {
    await playing('playlist');
    await act(async () => btn('Shuffle').click());
    await act(async () => btn('Repeat').click());
    act(() => useWatchStore.getState().play(ITEMS[0]!));
    await flush();
    act(() => useWatchStore.getState().play(ITEMS[1]!));
    await flush();
    expect(btn('Shuffle').getAttribute('aria-pressed')).toBe('false');
    expect(btn('Repeat').getAttribute('aria-pressed')).toBe('false');
  });

  it('nextRepeat: off, all, one, off for a list; off, one, off for one item', () => {
    expect([nextRepeat('off', true), nextRepeat('all', true), nextRepeat('one', true)]).toEqual(['all', 'one', 'off']);
    expect([nextRepeat('off', false), nextRepeat('one', false)]).toEqual(['one', 'off']);
  });
});

describe('repeat this one replays at the end', () => {
  it('one video: seeks to the start and plays, and never reads as ended', async () => {
    const { win, post } = await playing('video');
    send(win!, { playerState: 1, currentTime: 10, duration: 200 });
    await act(async () => btn('Repeat').click());
    post!.mockClear();
    send(win!, { playerState: 0, currentTime: 200, duration: 200 });
    expect(sent(post!)).toEqual([cmd('seekTo', [0, true]), cmd('playVideo')]);
    expect(useWatchStore.getState().report.ended).toBe(false);
    expect(useWatchStore.getState().paused).toBe(false);
  });

  it('one video with repeat off still ends as before', async () => {
    const { win } = await playing('video');
    send(win!, { playerState: 1 });
    send(win!, { playerState: 0 });
    expect(useWatchStore.getState().report.ended).toBe(true);
    expect(useWatchStore.getState().paused).toBe(true);
  });

  it('a playlist item: the player is sent back to the item that ended', async () => {
    const { win, post } = await playing('playlist');
    send(win!, { playerState: 1, playlist: ['a', 'b', 'c'], playlistIndex: 1 });
    await act(async () => btn('Repeat').click());
    await act(async () => btn('Repeat').click());
    post!.mockClear();
    send(win!, { playerState: 0, playlist: ['a', 'b', 'c'], playlistIndex: 1 });
    expect(sent(post!)).toEqual([cmd('playVideoAt', [1])]);
  });

  it('a playlist item that the player moved past just before its end: sent back to the item that started, not the next', async () => {
    const { win, post } = await playing('playlist');
    send(win!, { playerState: 1, playlist: ['a', 'b', 'c'], playlistIndex: 1 });
    await act(async () => btn('Repeat').click());
    await act(async () => btn('Repeat').click());
    expect(btn('Repeat').getAttribute('data-repeat')).toBe('one');
    post!.mockClear();
    send(win!, { playlistIndex: 2 });
    send(win!, { playerState: 0 });
    expect(sent(post!)).toEqual([cmd('playVideoAt', [1])]);
  });

  it('a playlist that turns out to hold one video after repeat the whole list was set: repeat this one, and the loop off', async () => {
    const { win, post } = await playing('playlist');
    send(win!, { playerState: 1, currentTime: 10, duration: 200 });
    await act(async () => btn('Repeat').click());
    expect(btn('Repeat').getAttribute('data-repeat')).toBe('all');
    post!.mockClear();
    send(win!, { playlist: ['a'], playlistIndex: 0 });
    expect(sent(post!)).toEqual([cmd('setLoop', [false])]);
    const repeat = btn('Repeat');
    expect(repeat.getAttribute('data-repeat')).toBe('one');
    expect(repeat.getAttribute('aria-label')).toBe('Repeat: this one');
    expect(repeat.getAttribute('aria-pressed')).toBe('true');
    expect(queryBtn('Shuffle')).toBeNull();
    // At its end it plays again rather than reading as ended.
    post!.mockClear();
    send(win!, { playerState: 0 });
    expect(sent(post!)).toEqual([cmd('playVideoAt', [0])]);
    expect(useWatchStore.getState().report.ended).toBe(false);
  });

  it('a playlist with repeat the whole list: its last item ending is not an end (the player starts it again)', async () => {
    const { win } = await playing('playlist');
    send(win!, { playerState: 1, playlist: ['a', 'b'], playlistIndex: 1 });
    await act(async () => btn('Repeat').click());
    send(win!, { playerState: 0, playlist: ['a', 'b'], playlistIndex: 1 });
    expect(useWatchStore.getState().report.ended).toBe(false);
    expect(useWatchStore.getState().paused).toBe(false);
  });
});

describe('a playlist made on the wall', () => {
  async function ownPlaying(opts: { shuffle?: boolean; repeat?: boolean } = {}) {
    seed(opts);
    render(
      <>
        <UnwindView />
        <HoverTipLayer />
      </>,
    );
    await flush();
    act(() => void playOwn(FRIDAY, vid(2)));
    await flush();
    return loadedFrame();
  }
  const card = (name: string) => within(document.querySelector<HTMLElement>('.own-head')!).getByRole('button', { name });
  const list = () => useOwnLists.getState().lists[FRIDAY]!;

  it('the row\'s buttons drive the saved switches, and the card\'s switches stay in step both ways', async () => {
    await ownPlaying();
    expect(rowOrder().slice(0, 6)).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat', '|']);
    await act(async () => btn('Shuffle').click());
    expect(list().shuffle).toBe(true);
    expect(card('Shuffle').getAttribute('aria-pressed')).toBe('true');
    await act(async () => card('Shuffle').click());
    expect(list().shuffle).toBe(false);
    expect(btn('Shuffle').getAttribute('aria-pressed')).toBe('false');
    // Repeat: the whole list is the saved switch.
    await act(async () => btn('Repeat').click());
    expect(list().repeat).toBe(true);
    expect(card('Repeat').getAttribute('aria-pressed')).toBe('true');
    expect(btn('Repeat').getAttribute('data-repeat')).toBe('all');
    // This one: a session flag on top of the saved repeat, never saved.
    await act(async () => btn('Repeat').click());
    expect(useOwnPlay.getState().repeatOne).toBe(true);
    expect(btn('Repeat').getAttribute('data-repeat')).toBe('one');
    expect(JSON.parse(localStorage.getItem(OWN_KEY)!).lists[FRIDAY]).not.toHaveProperty('repeatOne');
    // The card's repeat turned off clears this one as well.
    await act(async () => card('Repeat').click());
    expect(list().repeat).toBe(false);
    expect(useOwnPlay.getState().repeatOne).toBe(false);
    expect(btn('Repeat').getAttribute('data-repeat')).toBe('off');
  });

  it('the cycle ends at off, with the saved repeat off', async () => {
    await ownPlaying({ repeat: true });
    expect(btn('Repeat').getAttribute('data-repeat')).toBe('all');
    await act(async () => btn('Repeat').click());
    await act(async () => btn('Repeat').click());
    expect(list().repeat).toBe(false);
    expect(useOwnPlay.getState().repeatOne).toBe(false);
  });

  it('repeat this one replays the video on at its end instead of moving on; off, it moves on', async () => {
    const { win, post } = await ownPlaying({ repeat: true });
    send(win, { playerState: 1, currentTime: 10, duration: 600 });
    await act(async () => btn('Repeat').click());
    post.mockClear();
    send(win, { playerState: 0, currentTime: 600, duration: 600 });
    await flush(LOAD_GAP_MS + 100);
    expect(useWatchStore.getState().playing?.id).toBe(vid(2));
    expect(sent(post)).toEqual([cmd('seekTo', [0, true]), cmd('playVideo')]);
    // Off again: the next end moves on.
    await act(async () => btn('Repeat').click());
    send(win, { playerState: 1, currentTime: 10, duration: 600 });
    send(win, { playerState: 0, currentTime: 600, duration: 600 });
    await flush(LOAD_GAP_MS + 100);
    expect(useWatchStore.getState().playing?.id).toBe(vid(3));
  });

  it('a new play of the playlist starts without this one', async () => {
    await ownPlaying({ repeat: true });
    await act(async () => btn('Repeat').click());
    expect(useOwnPlay.getState().repeatOne).toBe(true);
    act(() => void playOwn(FRIDAY));
    expect(useOwnPlay.getState().repeatOne).toBe(false);
  });
});

describe('the YouTube library\'s queue in Watch', () => {
  const song = (n: number): YtVideo => ({ id: `song${String(n).padStart(7, '0')}`, title: `Song ${n}`, channel: 'C', seconds: 200, thumb: '', playable: 'yes' });

  it('shows the queue\'s own shuffle and repeat around the skip buttons, and they drive the queue', async () => {
    seed();
    playAll([song(1), song(2), song(3)], false, { list: 'liked' });
    act(() => useWatchStore.getState().setTab('watch'));
    render(<UnwindView />);
    await flush(LOAD_GAP_MS + 100);
    expect(useWatchStore.getState().source).toBe('music');
    expect(rowOrder().slice(0, 5)).toEqual(['Shuffle', 'Previous', 'Pause', 'Next', 'Repeat']);
    expect(queryBtn('Stop')).toBeNull();
    await act(async () => btn('Shuffle').click());
    expect(useYtQueue.getState().shuffled).toBe(true);
    expect(btn('Shuffle').getAttribute('aria-pressed')).toBe('true');
    const names: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      await act(async () => btn('Repeat').click());
      names.push(btn('Repeat').getAttribute('aria-label')!);
    }
    expect(names).toEqual(['Repeat: the whole list', 'Repeat: this one', 'Repeat: off']);
    expect(useYtQueue.getState().repeat).toBe('off');
  });

  it('one song: no shuffle, and repeat goes between off and this one', async () => {
    seed();
    playAll([song(1)], false, { list: 'liked' });
    act(() => useWatchStore.getState().setTab('watch'));
    render(<UnwindView />);
    await flush(LOAD_GAP_MS + 100);
    expect(queryBtn('Shuffle')).toBeNull();
    await act(async () => btn('Repeat').click());
    expect(useYtQueue.getState().repeat).toBe('one');
    await act(async () => btn('Repeat').click());
    expect(useYtQueue.getState().repeat).toBe('off');
  });
});

describe('playModesFor (pure)', () => {
  const off = { shuffle: false, repeat: 'off' as const };
  it('hides both for live and Twitch, shuffle for one video and a one-item playlist', () => {
    expect(playModesFor({ kind: 'live', id: LIVE }, null, null, 0, off)).toEqual({ shuffle: null, repeat: null, list: false });
    expect(playModesFor({ kind: 'twitch', id: 'x' }, null, null, 0, off)).toEqual({ shuffle: null, repeat: null, list: false });
    expect(playModesFor({ kind: 'video', id: V }, null, null, 0, off)).toEqual({ shuffle: null, repeat: 'off', list: false });
    expect(playModesFor({ kind: 'playlist', id: PL }, null, null, 1, off)).toEqual({ shuffle: null, repeat: 'off', list: false });
    expect(playModesFor({ kind: 'playlist', id: PL }, null, null, 5, off)).toEqual({ shuffle: false, repeat: 'off', list: true });
  });
});
