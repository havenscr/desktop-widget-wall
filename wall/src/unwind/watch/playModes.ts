import { create } from 'zustand';
import { nextRepeat, type RepeatMode } from '../PlayModeButtons';
import { refKey, type WatchRef } from './links';
import { useOwnLists } from './ownLists';
import { isOwnActive, setOwnRepeatOne, useOwnPlay, type OwnView } from './ownPlay';
import { playerLink } from './playerLink';
import { useWatchStore, type WatchState } from './store';
import { cycleQueueRepeat, queueReplaysAtEnd, setQueueShuffle } from '../ytmusic/queue';

/**
 * Shuffle and repeat on the Watch row.
 *
 * - A YouTube playlist or a single video in the frame: the modes live here, for this play only (a new item, or the
 *   same one started again, starts with both off; only a playlist's shuffle is kept, in the play history, for a
 *   resume: `restoreShuffle`). A playlist's shuffle and whole-list repeat are the embed's own `setShuffle` and
 *   `setLoop`; a mode changes only when the command reached a loaded frame.
 * - A playlist made on the wall: shuffle and the whole-list repeat are its saved switches (the same ones its card
 *   shows); "this one" is `ownPlay`'s session flag, and only ever on with the saved repeat on.
 * - Repeat "this one" replays the item when it ends (`replaysAtEnd`, read by the frame at the end).
 * - The YouTube library's queue playing in Watch: the queue's own shuffle and repeat (`ytmusic/queue.ts`), the same
 *   ones the top player and the player bar show.
 * - Nothing for a live stream or Twitch.
 */

interface EmbedModes {
  /** The play these modes belong to (`kind:id#restart`), or null. */
  key: string | null;
  shuffle: boolean;
  repeat: RepeatMode;
}

const OFF = { shuffle: false, repeat: 'off' as RepeatMode };

export const useEmbedModes = create<EmbedModes>(() => ({ key: null, ...OFF }));

/** The frame's play this belongs to: only a Watch play (not the library queue, not a playlist made on the wall). */
function playKey(w: Pick<WatchState, 'playing' | 'source' | 'restart'>): string | null {
  return w.playing && w.source === 'watch' ? `${refKey(w.playing)}#${w.restart}` : null;
}

useWatchStore.subscribe((w) => {
  const key = playKey(w);
  if (key !== useEmbedModes.getState().key) useEmbedModes.setState({ key, ...OFF });
  // A playlist that turns out to hold one video cannot repeat the whole list: repeat stays on as "this one", and the
  // player's own loop is turned off with it, so the row, the player and the end all agree.
  const e = useEmbedModes.getState();
  if (key !== null && e.key === key && w.playing?.kind === 'playlist' && w.report.count === 1 && e.repeat === 'all') {
    useEmbedModes.setState({ repeat: 'one' });
    playerLink.send('setLoop', [false]);
  }
});

export function resetPlayModes(): void {
  useEmbedModes.setState({ key: playKey(useWatchStore.getState()), ...OFF });
}

/** What the row shows: null for a button that is not there. */
export interface PlayModes {
  shuffle: boolean | null;
  repeat: RepeatMode | null;
  /** More than one item: repeat offers the whole list. */
  list: boolean;
}

const NONE: PlayModes = { shuffle: null, repeat: null, list: false };

/**
 * The row's buttons for what is on (pure). `queued` is the YouTube library's queue playing in Watch: its own modes
 * (`queueModes`), or null when the queue is not what plays.
 */
export function playModesFor(item: WatchRef, own: Pick<OwnView, 'count' | 'shuffle' | 'repeat' | 'repeatOne'> | null, queued: PlayModes | null, count: number, embed: Pick<EmbedModes, 'shuffle' | 'repeat'>): PlayModes {
  if (item.kind === 'twitch' || item.kind === 'live') return NONE;
  if (own) {
    const list = own.count > 1;
    return { shuffle: list ? own.shuffle : null, repeat: own.repeatOne ? 'one' : own.repeat ? (list ? 'all' : 'one') : 'off', list };
  }
  if (queued) return queued;
  if (item.kind === 'playlist') {
    // A playlist is a list until the player says it holds one video; then the whole list is this one.
    const list = count !== 1;
    const repeat = !list && embed.repeat === 'all' ? 'one' : embed.repeat;
    return { shuffle: list ? embed.shuffle : null, repeat, list };
  }
  return { shuffle: null, repeat: embed.repeat === 'all' ? 'off' : embed.repeat, list: false };
}

/** Shuffle pressed (`queued`: the library's queue plays). */
export function toggleShuffle(item: WatchRef, own: Pick<OwnView, 'listId' | 'shuffle'> | null, on: boolean, queued = false): void {
  if (queued) {
    setQueueShuffle(!on);
    return;
  }
  if (own) {
    useOwnLists.getState().setShuffle(own.listId, !on);
    return;
  }
  if (item.kind !== 'playlist') return;
  if (playerLink.send('setShuffle', [!on])) useEmbedModes.setState({ shuffle: !on });
}

/** The frame's own shuffle for this play (a Watch play only), or null when the modes held belong to another one. */
export function embedShuffle(w: Pick<WatchState, 'playing' | 'source' | 'restart'>): boolean | null {
  const e = useEmbedModes.getState();
  return e.key !== null && e.key === playKey(w) ? e.shuffle : null;
}

/** A playlist taken up again with shuffle on: the same command as a press, and the row shows it only when it reached the frame. */
export function restoreShuffle(): void {
  if (playerLink.send('setShuffle', [true])) useEmbedModes.setState({ shuffle: true });
}

/** Repeat pressed: the next state of the cycle (`queued`: the library's queue plays). */
export function cycleRepeat(item: WatchRef, own: Pick<OwnView, 'listId'> | null, modes: PlayModes, queued = false): void {
  if (modes.repeat === null) return;
  if (queued) {
    cycleQueueRepeat();
    return;
  }
  const to = nextRepeat(modes.repeat, modes.list);
  if (own) {
    // "This one" stands on the saved repeat; turning repeat off clears both.
    useOwnLists.getState().setRepeat(own.listId, to !== 'off');
    setOwnRepeatOne(to === 'one');
    return;
  }
  if (item.kind === 'playlist' && !playerLink.send('setLoop', [to === 'all'])) return;
  useEmbedModes.setState({ repeat: to });
}

/** True while the frame should play its item again when it ends (repeat "this one"). */
export function replaysAtEnd(): boolean {
  const w = useWatchStore.getState();
  if (isOwnActive(w)) return useOwnPlay.getState().repeatOne;
  if (w.source === 'music') return queueReplaysAtEnd();
  const e = useEmbedModes.getState();
  return e.key !== null && e.key === playKey(w) && e.repeat === 'one';
}

/** True while the frame's playlist starts again after its last item (repeat the whole list). */
export function loopsAtEnd(): boolean {
  const w = useWatchStore.getState();
  const e = useEmbedModes.getState();
  return w.playing?.kind === 'playlist' && e.key !== null && e.key === playKey(w) && e.repeat === 'all';
}
