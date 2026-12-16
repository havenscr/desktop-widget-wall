import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type FocusEvent, type SetStateAction, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import {
  IconBrandTwitch,
  IconBrandYoutube,
  IconChevronRight,
  IconExternalLink,
  IconInfoCircle,
  IconMovie,
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconPlayerSkipBackFilled,
  IconPlayerSkipForwardFilled,
  IconPencil,
  IconPlayerStopFilled,
  IconRotate,
  IconSettings,
  IconVolume,
  IconVolumeOff,
} from '@tabler/icons-react';
import { FitTitle } from '../../ui/FitTitle';
import { useSkyKeepClear } from '../../horizon/sky';
import { useSignalStore } from '../../signals/store';
import { useToolsStore } from '../../tools/store';
import { tip } from '../../ui/HoverTip';
import { DriveInFrame } from './DriveInFrame';
import { openList } from './songsPage';
import { kindName, validId, type WatchKind, type WatchRef } from './links';
import { lookFor } from './looks';
import { playerLink } from './PlayerFrame';
import { useWatchSky } from './StageLayer';
import { useWatchStore } from './store';
import { next as queueNext, previous as queuePrevious, useMusicView, useQueueModes } from '../ytmusic/queue';
import { AddToPlaylistButton, useAddMenuOpen } from './AddToPlaylist';
import { useHistory } from './history';
import { useOwnLists } from './ownLists';
import { openInBrowser } from './openInBrowser';
import { CTL_REST_MS, ctlTiming, keyboardFocus, restBridge, useWatchRest } from './rest';
import { next as ownNext, NO_PLAY_LINE, playAgain as ownPlayAgain, previous as ownPrevious, setFollow, useOwnFinished, useOwnView, type OwnView } from './ownPlay';
import { clock, countText } from './ownShared';
import { RepeatButton, ShuffleButton } from '../PlayModeButtons';
import { cycleRepeat, playModesFor, toggleShuffle, useEmbedModes } from './playModes';
import { openChannelPage, useWatchSearch } from './searchStore';
import { useWorkLayerStore } from '../work/layerStore';
import { canPlayLastOwn, lastPlace, playLastOwn } from '../lastOwn';
import { useLastPlayed } from '../lastPlayed';
import { findChannel, useKnowsChannel } from './channelOf';
import { readYoutubeStatus, useYoutubeStatus, youtubeReady } from '../ytmusic/status';

export { clock };

export const WATCH_PANEL_ID = 'u-panel-watch';
export const WATCH_TAB_ID = 'u-tab-watch';

/** How long "Could not open the browser" stays in the control row. */
export const OPEN_ERROR_MS = 5000;
/** What the open line says failed: the browser did not open, or the channel of the playing video could not be found. */
export type OpenFail = false | 'browser' | 'channel';
type SetOpenFail = Dispatch<SetStateAction<OpenFail>>;

/** The Open button's label for this kind. */
export function openLabel(kind: WatchKind): string {
  return kind === 'twitch' ? 'Open on Twitch' : 'Open in YouTube';
}

export { openInBrowser };

/**
 * The gear: the last button of the left block's row. It opens the settings sheet on its Looks
 * side. When the sheet closes and nothing else took the focus (Escape, its cross), the focus
 * comes back here, so the keyboard carries on from the same button.
 */
export function WatchGear() {
  const open = useWatchStore((s) => s.sheet);
  const ref = useRef<HTMLButtonElement>(null);
  const was = useRef(open);
  // Whether the focus was inside the sheet when it closed: a click on bare page, which also closes it, leaves the focus where the owner put it.
  const inside = useRef(false);
  useEffect(() => {
    if (!open) return;
    const inSheet = (t: EventTarget | null) => t instanceof Element && t.closest('.w-sheet') !== null;
    inside.current = inSheet(document.activeElement);
    const onFocus = (e: globalThis.FocusEvent) => void (inside.current = inSheet(e.target));
    const onDown = (e: globalThis.PointerEvent) => void (inside.current = inSheet(e.target));
    document.addEventListener('focusin', onFocus);
    window.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('focusin', onFocus);
      window.removeEventListener('pointerdown', onDown, true);
    };
  }, [open]);
  useEffect(() => {
    const closed = was.current && !open;
    was.current = open;
    if (!closed) return;
    const a = document.activeElement;
    if (inside.current && (!a || a === document.body || a === document.documentElement)) ref.current?.focus();
  }, [open]);
  return (
    <button
      ref={ref}
      type="button"
      className={`w-gear${open ? ' on' : ''}`}
      aria-label="How video is shown"
      aria-expanded={open}
      aria-haspopup="dialog"
      {...tip('How video is shown')}
      onClick={() => useWatchStore.getState().setSheet(!open)}
    >
      <IconSettings size={22} aria-hidden="true" />
    </button>
  );
}

/** The drive-in screen with nothing on it (the drive-in look, nothing playing). */
function EmptyDriveIn() {
  useWatchSky('drivein', null);
  return (
    <div className="w-stage w-drivein w-empty" data-look="drivein" aria-hidden="true">
      <DriveInFrame mode="empty" />
      <div className="w-screen">
        <IconMovie size={64} stroke={1.25} />
        <span>Nothing on the screen</span>
      </div>
    </div>
  );
}

/** The position: elapsed, a thin bar (a click seeks) and the length; "Live" for a stream with no length. */
function Position({ live }: { live: boolean }) {
  const time = useWatchStore((s) => s.report.time);
  const duration = useWatchStore((s) => s.report.duration);
  if (time === null) return null;
  if (live || !duration) {
    return (
      <span className="w-live" {...tip('A live stream: it has no length to show.')}>
        Live
      </span>
    );
  }
  const frac = Math.min(1, time / duration);
  const seek = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width) return;
    const at = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * duration;
    if (playerLink.send('seekTo', [Math.floor(at), true])) useWatchStore.getState().setReport({ time: Math.floor(at) });
  };
  const nudge = (e: KeyboardEvent<HTMLDivElement>) => {
    const d = e.key === 'ArrowRight' ? 10 : e.key === 'ArrowLeft' ? -10 : 0;
    if (!d) return;
    e.preventDefault();
    const at = Math.min(duration, Math.max(0, time + d));
    if (playerLink.send('seekTo', [at, true])) useWatchStore.getState().setReport({ time: at });
  };
  return (
    <>
      <span className="w-t">{clock(time)}</span>
      <div
        className="w-bar"
        role="slider"
        tabIndex={0}
        aria-label="Position"
        aria-valuemin={0}
        aria-valuemax={duration}
        aria-valuenow={time}
        aria-valuetext={`${clock(time)} of ${clock(duration)}`}
        style={{ ['--f' as string]: frac.toFixed(4) }}
        {...tip('Click to jump there; arrow keys move 10 seconds.')}
        onClick={seek}
        onKeyDown={nudge}
      >
        <b style={{ width: `${(frac * 100).toFixed(2)}%` }} />
        <i className="w-mark" aria-hidden="true" />
      </div>
      <span className="w-t">{clock(duration)}</span>
    </>
  );
}

/**
 * The wall's own controls for the video on (the player's own are hidden): shuffle (a list),
 * previous and next (a playlist the player reports), play or pause, repeat, a thin line, then
 * mute, Open in YouTube, Add to a playlist (one video) and the gear; under them the position, or
 * the line asking for a click when autoplay was refused. YouTube has no Stop button: the Escape
 * key stops. Twitch offers no messages to a frame and has no pause, so only Stop and Open show for it.
 */
function Controls({ item, openFailed, setOpenFailed }: { item: WatchRef & { label: string }; openFailed: OpenFail; setOpenFailed: SetOpenFail }) {
  const paused = useWatchStore((s) => s.paused);
  const muted = useWatchStore((s) => s.muted);
  const count = useWatchStore((s) => s.report.count);
  const index = useWatchStore((s) => s.report.index);
  const needsClick = useWatchStore((s) => s.needsClick);
  const clickHint = useWatchStore((s) => s.clickHint);
  const st = useWatchStore.getState();
  const youtube = item.kind !== 'twitch';
  const list = item.kind === 'playlist' && count > 1;
  // A pick from the YouTube library: Previous and Next are the queue's (the list it came from), not the player's.
  const music = useMusicView();
  const queued = !!music && music.state !== 'stopped';
  // A video of a playlist the owner made: Previous and Next are the playlist's own.
  const own = useOwnView();
  const duration = useWatchStore((s) => s.report.duration);
  const reportTitle = useWatchStore((s) => s.report.title);
  const reportChannel = useWatchStore((s) => s.report.channel);
  const embedShuffle = useEmbedModes((s) => s.shuffle);
  const embedRepeat = useEmbedModes((s) => s.repeat);
  const queueModes = useQueueModes();
  const modes = playModesFor(item, own, queued ? queueModes : null, count, { shuffle: embedShuffle, repeat: embedRepeat });
  const failTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(
    () => () => {
      clearTimeout(failTimer.current);
      setOpenFailed(false);
    },
    [setOpenFailed],
  );
  const open = async () => {
    clearTimeout(failTimer.current);
    setOpenFailed(false);
    if (!(await openInBrowser(item, useWatchStore.getState().report.time))) {
      setOpenFailed('browser');
      failTimer.current = setTimeout(() => setOpenFailed(false), OPEN_ERROR_MS);
    }
  };
  // Only a single YouTube video can go in a playlist: its round button joins the row.
  const canAdd = item.kind === 'video';
  const listTip = list ? `Item ${index + 1} of ${count}` : 'Only for a playlist';
  let line = null;
  if (openFailed)
    line = (
      <span className="w-open-fail" role="alert">
        {openFailed === 'channel' ? 'Could not find the channel' : 'Could not open the browser'}
      </span>
    );
  else if (youtube && needsClick)
    line = (
      <span className="w-clickline" role="status">
        Click the video to start
      </span>
    );
  else if (youtube) line = <Position live={item.kind === 'live'} />;
  else if (clickHint && needsClick)
    // Twitch never says whether it started: one quiet line while the pointer may reach it.
    line = (
      <span className="w-hintline" role="status">
        Not started? Click the video
      </span>
    );
  else if (clickHint)
    line = (
      <button type="button" className="w-hintbtn" {...tip('Lets the pointer reach the video for one click (or 10 seconds)')} onClick={() => st.setNeedsClick(true)}>
        Not started?
      </button>
    );
  return (
    <>
      <div className="w-ctl">
        {youtube ? (
          <>
            {modes.shuffle !== null ? <ShuffleButton className="rd" size={20} on={modes.shuffle} onToggle={() => toggleShuffle(item, own, modes.shuffle === true, queued)} /> : null}
            <button type="button" className="rd" aria-label="Previous" disabled={!list && !queued && !own} {...tip(own ? 'Previous in the playlist' : queued ? 'Previous in the list' : list ? `Previous. ${listTip}` : 'Previous: only for a playlist')} onClick={() => (own ? ownPrevious() : queued ? queuePrevious() : playerLink.send('previousVideo'))}>
              <IconPlayerSkipBackFilled size={20} aria-hidden="true" />
            </button>
            <button type="button" className="rd big w-ctl-play" aria-label={paused ? 'Play' : 'Pause'} {...tip(paused ? 'Play' : 'Pause')} onClick={() => st.setPaused(!paused)}>
              {paused ? <IconPlayerPlayFilled size={28} aria-hidden="true" /> : <IconPlayerPauseFilled size={28} aria-hidden="true" />}
            </button>
            <button type="button" className="rd" aria-label="Next" disabled={own ? false : queued ? !music?.hasNext : !list} {...tip(own ? (own.last && !own.repeat ? 'This is the last video' : 'Next in the playlist') : queued ? (music?.hasNext ? 'Next in the list' : 'This is the last video in the list') : list ? `Next. ${listTip}` : 'Next: only for a playlist')} onClick={() => (own ? ownNext() : queued ? queueNext() : playerLink.send('nextVideo'))}>
              <IconPlayerSkipForwardFilled size={20} aria-hidden="true" />
            </button>
            {modes.repeat !== null ? <RepeatButton className="rd" size={20} mode={modes.repeat} onCycle={() => cycleRepeat(item, own, modes, queued)} /> : null}
            {/* A thin line between the play group and the rest. */}
            <span className="w-ctl-line" aria-hidden="true">
              <span />
            </span>
            <button
              type="button"
              className="rd"
              aria-label={muted ? 'Sound on' : 'Mute'}
              aria-pressed={muted}
              {...tip(muted ? 'Sound on (the level is the volume under the clock)' : 'Mute the video')}
              onClick={() => st.setMuted(!muted)}
            >
              {muted ? <IconVolumeOff size={20} aria-hidden="true" /> : <IconVolume size={20} aria-hidden="true" />}
            </button>
          </>
        ) : null}
        {youtube ? null : (
          <button type="button" className="rd big" aria-label="Stop" {...tip('Stop and remove the video')} onClick={() => st.stop()}>
            <IconPlayerStopFilled size={20} aria-hidden="true" />
          </button>
        )}
        <button type="button" className="rd w-open" aria-label={openLabel(item.kind)} {...tip(openLabel(item.kind))} onClick={() => void open()}>
          {item.kind === 'twitch' ? <IconBrandTwitch size={20} aria-hidden="true" /> : <IconBrandYoutube size={20} aria-hidden="true" />}
          {/* No word on screen: the page text keeps the button's name (as the checks and a text read expect). */}
          <span className="w-vh">{openLabel(item.kind)}</span>
        </button>
        {canAdd ? <AddToPlaylistButton video={{ id: item.id, ...(reportTitle ? { title: reportTitle } : {}), ...(reportChannel ? { channel: reportChannel } : {}), ...(duration !== null && duration > 0 ? { seconds: duration } : {}) }} /> : null}
        <WatchGear />
      </div>
      <div className="w-time">{line}</div>
      {own?.next ? <NextLine own={own} /> : null}
    </>
  );
}

/**
 * The channel under the title. With the playing video's id known and either YouTube signed in or its channel already known this
 * session, it is a button (the name and a chevron) that opens the channel's page in the Watch card (its Open in Firefox button
 * goes on to the browser): a known channel costs no YouTube call, else one details read on the first tap (cached for the
 * session). Otherwise plain text. No tip either way.
 */
function ChannelLine({ name, videoId, setOpenFailed }: { name: string; videoId: string | null; setOpenFailed: SetOpenFail }) {
  const ready = useYoutubeStatus(youtubeReady);
  const unread = useYoutubeStatus((s) => s.status === null && !s.failed);
  const knows = useKnowsChannel(videoId);
  const drawerOpen = useToolsStore((s) => s.open);
  // The video a lookup is running for (a second tap on it waits for that one).
  const busy = useRef<string | null>(null);
  const failTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The video a lookup answers for: an answer that comes back after the video changed or the line went is dropped.
  const current = useRef<string | null>(null);
  useEffect(() => {
    current.current = videoId;
    return () => {
      current.current = null;
    };
  }, [videoId]);
  // The failure this line put up, so a change of video (or the line going) takes down that one only.
  const shown = useRef<OpenFail>(false);
  // Whether YouTube is signed in is read once if nothing has asked yet (the Listen side polls it; Watch alone may not have).
  useEffect(() => {
    if (videoId && unread) void readYoutubeStatus();
  }, [videoId, unread]);
  // A sign-in happens in the Tools drawer: read the status again when it closes, as the rest of the wall does.
  const wasOpen = useRef(drawerOpen);
  useEffect(() => {
    if (wasOpen.current && !drawerOpen && videoId && !ready) void readYoutubeStatus();
    wasOpen.current = drawerOpen;
  }, [drawerOpen, videoId, ready]);
  useEffect(
    () => () => {
      clearTimeout(failTimer.current);
      const mine = shown.current;
      shown.current = false;
      if (mine) setOpenFailed((was) => (was === mine ? false : was));
    },
    [videoId, setOpenFailed],
  );
  if (!videoId || !(ready || knows))
    return (
      <FitTitle top={24} boxH={32} lh={1.3} className="w-by">
        {name}
      </FitTitle>
    );
  const fail = (why: Exclude<OpenFail, false>) => {
    shown.current = why;
    setOpenFailed(why);
    failTimer.current = setTimeout(() => {
      shown.current = false;
      setOpenFailed((was) => (was === why ? false : was));
    }, OPEN_ERROR_MS);
  };
  const open = async () => {
    const asked = videoId;
    if (busy.current === asked) return;
    busy.current = asked;
    clearTimeout(failTimer.current);
    shown.current = false;
    setOpenFailed(false);
    try {
      const id = await findChannel(asked);
      if (current.current !== asked) return;
      if (!id || !validId('channel', id)) return fail('channel');
      // The card shows a page only over its list: a found channel leaves the playlist editor (its writes are already
      // kept) and the follow view (the playlist plays on) first, so the tap always shows the page.
      if (useOwnLists.getState().open !== null) useOwnLists.setState({ open: null });
      setFollow(false);
      openChannelPage({ id, name }, 'nowplaying');
    } finally {
      if (busy.current === asked) busy.current = null;
    }
  };
  return (
    <FitTitle as="button" type="button" top={24} boxH={32} lh={1.3} className="w-by w-by-link" data-opener="nowplaying" onClick={() => void open()}>
      <span className="w-by-name">{name}</span>
      <IconChevronRight className="w-by-chev" size="0.75em" stroke={2.25} aria-hidden="true" />
    </FitTitle>
  );
}

/** What plays, by name. A playlist's name is a button (a chevron after it, as on the channel line) that opens its songs page. */
function NowTitle({ list, children, ...rest }: { list: string | null; children: string } & Record<string, unknown>) {
  // One element for as long as the name is the same, so the title is measured only when it changes (a player reports each second).
  const link = useMemo(
    () => (
      <>
        {children.slice(0, children.lastIndexOf(' ') + 1)}
        <span className="w-title-last">
          {children.slice(children.lastIndexOf(' ') + 1)}
          <IconChevronRight className="w-by-chev" size="0.75em" stroke={2.25} aria-hidden="true" />
        </span>
      </>
    ),
    [children],
  );
  const size = { top: 48, boxH: 106, lh: 1.1 };
  if (!list)
    return (
      <FitTitle {...size} className="w-title" {...rest}>
        {children}
      </FitTitle>
    );
  return (
    <FitTitle {...size} as="button" type="button" className="w-title w-title-link" aria-label={`Songs in ${children}`} data-opener="nowplaying-list" {...rest} onClick={() => openList({ kind: 'playlist', id: list, name: children, opener: 'nowplaying-list' })}>
      {link}
    </FitTitle>
  );
}

/** "Playing <the owner's playlist>": the name opens its songs page. */
function ListLine({ listId, name }: { listId: string; name: string }) {
  return (
    <button type="button" className="own-playing w-ownlink" data-opener="nowplaying-list" aria-label={`Songs in ${name}`} {...tip('See its songs')} onClick={() => openList({ kind: 'own', id: listId, name, opener: 'nowplaying-list' })}>
      <span className="u-ell">Playing {name}</span>
      <IconChevronRight size={20} stroke={2.25} aria-hidden="true" />
    </button>
  );
}

/** The Next line (a playlist of the owner's own): "Next" and the title of the video after this one. */
function NextLine({ own }: { own: OwnView }) {
  return (
    <div className="w-next" {...tip(own.next!.title)}>
      <span className="w-next-k">Next</span>
      <b className="u-ell">{own.next!.title}</b>
    </div>
  );
}

export { CTL_REST_MS, ctlTiming };

/** True for an element that takes typed text (the list's link field, a rename field). */
function typing(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  return el.matches('input, textarea, select');
}

/** True while something that takes Escape first is open: the Watch sheet, the tools drawer, a dialog, a menu or Watt's menu. */
function somethingOpen(): boolean {
  if (useWatchStore.getState().sheet || useToolsStore.getState().open || useOwnLists.getState().open !== null || useWatchSearch.getState().open || useWatchSearch.getState().page !== null) return true;
  return document.querySelector('[role="dialog"], [role="menu"], .watt-menu') !== null;
}

/**
 * watch behaviour (5A): whether the left block's controls are at rest (faded out). They may rest
 * only while `canRest` (something plays, not paused, no notice showing, the sheet closed); then one timer puts them
 * to rest `CTL_REST_MS` after the pointer left the left block (the gear is its row's last button) and the band on the
 * video's lower edge (`peek`), and focus left the controls. Pointer, focus or a Tab press brings
 * them back at once. No timer runs while they cannot rest; the timer is cleared on unmount.
 */
export function useControlsFade(canRest: boolean, peek: boolean) {
  const [rest, setRest] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Which zones hold the controls shown: the left block ('now') and the zones beside it that report through `restZone`.
  const hold = useRef({ zones: new Set<string>(), focused: new Set<string>(), peek: false, can: false, wall: false });
  const wall = useWatchRest((s) => s.wall);
  hold.current.wall = wall;
  hold.current.peek = peek;
  hold.current.can = canRest;
  const wake = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    setRest(false);
    const h = hold.current;
    if (!h.can || h.zones.size > 0 || h.focused.size > 0 || h.peek || h.wall) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setRest(true);
    }, ctlTiming.restMs);
  }, []);
  useEffect(() => wake(), [canRest, peek, wake]);
  // The wall's hover hold ending rests the controls at once, in step with the work layer, unless something else holds them.
  const wasWall = useRef(false);
  useEffect(() => {
    const was = wasWall.current;
    wasWall.current = wall;
    if (wall) return wake();
    const h = hold.current;
    if (was && h.can && h.zones.size === 0 && h.focused.size === 0 && !h.peek) {
      clearTimeout(timer.current);
      timer.current = undefined;
      setRest(true);
    }
  }, [wall, wake]);
  useEffect(() => () => clearTimeout(timer.current), []);
  // The card and the moods row report their pointer and focus here, and read `rest` from the store.
  useEffect(() => {
    const h = hold.current;
    restBridge.current = {
      enter: (id) => {
        h.zones.add(id);
        wake();
      },
      leave: (id) => {
        if (h.zones.delete(id)) wake();
      },
      focus: (id, on) => {
        if (on) h.focused.add(id);
        else if (!h.focused.delete(id)) return;
        wake();
      },
    };
    return () => {
      restBridge.current = null;
      h.zones.clear();
      h.focused.clear();
    };
  }, [wake]);
  const resting = canRest && rest;
  useEffect(() => {
    useWatchRest.setState({ rest: resting });
    return () => useWatchRest.setState({ rest: false });
  }, [resting]);
  const zone = () => ({
    onPointerEnter: () => {
      hold.current.zones.add('now');
      wake();
    },
    onPointerLeave: (e: PointerEvent<HTMLElement>) => {
      hold.current.zones.delete('now');
      // A button the mouse clicked keeps focus after the pointer leaves; let it go so it does not hide a live control.
      const el = document.activeElement;
      if (el instanceof HTMLElement && e.currentTarget.contains(el) && !keyboardFocus(el)) el.blur();
      wake();
    },
    // Only focus that came from the keyboard holds the controls shown; a mouse click does not.
    onFocus: (e: FocusEvent<HTMLElement>) => {
      if (!keyboardFocus(e.target)) return;
      hold.current.focused.add('now');
      wake();
    },
    onBlur: (e: FocusEvent<HTMLElement>) => {
      const to = e.relatedTarget as Element | null;
      if (to && to.closest('.w-now')) return;
      hold.current.focused.delete('now');
      wake();
    },
  });
  return { rest: canRest && rest, wake, zone };
}

/**
 * The Watch tab's keys while something plays: Tab wakes the controls (and moves through them as
 * usual); Space plays or pauses when the focus is on the page, the stage or the left block outside
 * a button (a focused button keeps its own Space press), never in a field; Escape stops the video
 * unless the focus is in a field, on a link, a radio or a button outside the control row, or a
 * sheet, drawer, dialog or menu is open, or it is on the songs page (those take Escape first). The row has no Stop for
 * YouTube, so Escape on one of its buttons (Mute, Play and the rest) is how a keyboard stops. Mounted only with the Watch panel, so no key reaches the video from another place or tab.
 */
function useWatchKeys(on: boolean, youtube: boolean, wake: () => void) {
  useEffect(() => {
    if (!on) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Tab') {
        wake();
        return;
      }
      if (e.key !== ' ' && e.key !== 'Escape') return;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return;
      const t = e.target instanceof Element ? e.target : null;
      if (typing(t) || typing(document.activeElement)) return;
      // Neither key acts on a button, a link or a radio: they keep their own presses. The one exception is Escape on a
      // plain button of the control row, which stops (the row has no Stop for YouTube).
      const control = t ? t.closest('button, [role="radio"], [role="button"], a') : null;
      const rowButton = e.key === 'Escape' && control instanceof HTMLButtonElement && !control.hasAttribute('role') && control.closest('.w-ctl') !== null && control.closest('[role="menu"], [role="dialog"], [role="listbox"]') === null;
      if (control && !rowButton) return;
      if (e.key === 'Escape') {
        // On the songs page Escape is the way back: what plays beside it goes on.
        if (somethingOpen() || t?.closest('.w-songspage')) return;
        // Taken here, so the same press does not also leave fullscreen (a second Escape does).
        e.preventDefault();
        useWatchStore.getState().stop();
        return;
      }
      if (!youtube) return;
      const onPage = !t || t === document.body || t === document.documentElement;
      const inBlock = t !== null && t.closest('.w-now, .w-layer') !== null;
      if (!onPage && !inBlock) return;
      if (somethingOpen()) return;
      e.preventDefault();
      wake();
      const st = useWatchStore.getState();
      st.setPaused(!st.paused);
    };
    // Capture: read before a sheet or drawer that closes on Escape has gone from the page.
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [on, youtube, wake]);
}

/**
 * The Watch tab's centre: what is on (kind, label, the wall's own controls and the position)
 * on the left, starting at the line Listen's player starts at, with the gear (how video is shown) as the last button of its row. The video itself
 * is drawn by the stage layer (`StageLayer.tsx`), which lives on every place. With nothing on it
 * says what to do and offers the first saved item. While a video plays and he is not using them,
 * the controls fade out after `CTL_REST_MS` and only a quiet title stays (5A).
 */
export function WatchPanel() {
  const playing = useWatchStore((s) => s.playing);
  const saved = useWatchStore((s) => s.saved);
  const looks = useWatchStore((s) => s.looks);
  const paused = useWatchStore((s) => s.paused);
  const needsClick = useWatchStore((s) => s.needsClick);
  const ended = useWatchStore((s) => s.report.ended);
  const reportTitle = useWatchStore((s) => s.report.title);
  const reportChannel = useWatchStore((s) => s.report.channel);
  const fromMusic = useWatchStore((s) => s.source === 'music' || s.source === 'own');
  const own = useOwnView();
  const finished = useOwnFinished();
  const lists = useOwnLists((s) => s.lists);
  const menuOpen = useAddMenuOpen((s) => s.open);
  const stopped = useWatchStore((s) => s.stopped);
  const sheetOpen = useWatchStore((s) => s.sheet);
  const peek = useWatchStore((s) => s.peek);
  const inCall = useSignalStore((s) => s.call !== null);
  const lastOwn = useLastPlayed((s) => s.own);
  // A playlist that has a place in the history is resumed there; without one it plays again from the top.
  const resumePlace = useHistory((s) => lastPlace(lastOwn, s.items) !== null);
  const st = useWatchStore.getState();
  // sky layers: the moon keeps clear of the left block, playing or not.
  const [nowEl, setNowEl] = useState<HTMLDivElement | null>(null);
  useSkyKeepClear('watch-now', nowEl);
  const [openFailed, setOpenFailed] = useState<OpenFail>(false);
  // Notices never hide: the click line, the hint line and an open failure keep the block shown.
  // So does the sheet the gear opened: the row (and the lit gear) stays while it is open.
  // Rule for the three resting parts (controls, Watch list card, moods line): each rests unless IT is in use or held; what holds
  // one part (text in the Watch field, a moods failure) never keeps another awake.
  // The Always here keys row holds the controls up while its menu, picker or rename popover is open (`held`).
  const keysHeld = useWorkLayerStore((s) => s.held || s.panel);
  const canRest = playing !== null && !paused && !ended && !needsClick && !openFailed && !sheetOpen && !menuOpen && !keysHeld;
  const { rest, wake, zone } = useControlsFade(canRest, peek);
  useWatchKeys(playing !== null, playing !== null && playing.kind !== 'twitch', wake);

  const finishedEntry = finished ? saved.find((i) => i.kind === 'own' && i.id === finished.listId) : undefined;
  if (!playing && finished && finishedEntry) {
    // The playlist ran out (repeat off) or nothing in it could play: the frame is gone and this block says so, with the way on.
    const firstVideo = lists[finished.listId]?.items[0];
    const bye = finished.none ? NO_PLAY_LINE : finished.played === finished.total ? `All ${countText(finished.total).toLowerCase()} played` : `${finished.played} of ${countText(finished.total).toLowerCase()} played`;
    return (
      <div className="w-panel" role="tabpanel" id={WATCH_PANEL_ID} aria-labelledby={WATCH_TAB_ID} data-state="idle">
        <div className="w-now" ref={setNowEl} data-ctl="shown">
          <span className="u-k u-src">Your playlist · ended</span>
          <FitTitle top={48} boxH={106} lh={1.1} className="w-title" {...tip(finishedEntry.label)}>
            {finishedEntry.label}
          </FitTitle>
          <FitTitle top={24} boxH={32} lh={1.3} className="w-by" {...tip(bye)}>
            {bye}
          </FitTitle>
          <div className="w-sub">{finished.none ? 'Every video was skipped' : 'Stopped after the last video'}</div>
          <div className="w-ctl w-idle own-ended">
            {finished.none ? (
              <button type="button" className="own-pillbtn cy" disabled={!firstVideo} {...tip('Opens the first video on YouTube in your web browser')} onClick={() => firstVideo && void openInBrowser({ kind: 'video', id: firstVideo.id })}>
                <IconExternalLink size={18} aria-hidden="true" />
                Open in YouTube
              </button>
            ) : (
              <button type="button" className="own-pillbtn cy" disabled={inCall} {...tip(inCall ? 'Video waits until the call ends' : 'Play the playlist again from the start')} onClick={() => ownPlayAgain()}>
                <IconRotate size={18} aria-hidden="true" />
                Play again
              </button>
            )}
            <button type="button" className="own-pillbtn" {...tip(`Edit ${finishedEntry.label}`)} onClick={() => useOwnLists.getState().setOpen(finished.listId)}>
              <IconPencil size={16} aria-hidden="true" />
              Edit the playlist
            </button>
            <WatchGear />
          </div>
        </div>
      </div>
    );
  }
  if (!playing) {
    const first = saved[0];
    // What was on before a restart or a stop: offered first, from where it got to (a search result or a pin is not in the list).
    const canResume = !!lastOwn && lastOwn.from === 'watch' && canPlayLastOwn(lastOwn, saved);
    const at = canResume && lastOwn.at && lastOwn.at > 5 ? lastOwn.at : 0;
    const sameAsFirst = !!first && canResume && first.kind === lastOwn.kind && first.id === lastOwn.id;
    const kind = first?.kind ?? 'video';
    const again = canResume && (lastOwn.kind === 'playlist' ? !resumePlace : !lastOwn.at);
    const resumeText = again ? 'Play again' : at ? `Resume from ${clock(at)}` : 'Resume';
    const plain = first && !sameAsFirst ? first : null;
    return (
      <div className="w-panel" role="tabpanel" id={WATCH_PANEL_ID} aria-labelledby={WATCH_TAB_ID} data-state="idle">
        <div className="w-now" ref={setNowEl} data-ctl="shown">
          <span className="u-k">Watch</span>
          {canResume ? (
            <FitTitle top={48} boxH={106} lh={1.1} className="w-title w-rs-title" {...tip(lastOwn.label)}>
              {lastOwn.label}
            </FitTitle>
          ) : (
            <div className="w-title w-none">Nothing on</div>
          )}
          <div className="w-sub">
            {stopped ? `${stopped} ` : ''}
            {canResume ? '' : first ? 'Pick something from your list, or paste another link there.' : 'Paste a YouTube or Twitch link into the list on the right to save it here.'}
          </div>
          {canResume && plain ? <div className="w-first">First saved: {plain.label}</div> : null}
          <div className="w-ctl w-idle">
            {canResume ? (
              <button
                type="button"
                className="u-again w-start w-resume"
                disabled={inCall}
                title={inCall ? 'Video waits until the call ends' : `${resumeText}: ${lastOwn.label}`}
                onClick={() => playLastOwn(lastOwn, { resume: true })}
              >
                <IconPlayerPlayFilled size={24} aria-hidden="true" />
                {resumeText}
              </button>
            ) : null}
            {plain ? (
              <button
                type="button"
                className={canResume ? 'u-again w-start w-start-2' : 'u-again w-start'}
                disabled={inCall}
                title={inCall ? 'Video waits until the call ends' : `Play ${plain.label}`}
                onClick={() => st.play(plain)}
              >
                <IconPlayerPlayFilled size={24} aria-hidden="true" />
                {canResume ? 'Play first saved' : <span className="u-ell">Play {plain.label}</span>}
              </button>
            ) : null}
            <WatchGear />
          </div>
        </div>
        {lookFor(looks, kind) === 'drivein' ? <EmptyDriveIn /> : null}
      </div>
    );
  }

  const youtube = playing.kind !== 'twitch';
  // A single video or live stream shows what the player says it is; until then (and for a playlist or Twitch) the saved label.
  const single = playing.kind === 'video' || playing.kind === 'live';
  const byReport = single && reportTitle !== null;
  // A video of the owner's own playlist: the player's title and channel, else the ones kept on the playlist.
  const shownTitle = own ? own.title : byReport ? reportTitle! : playing.label;
  const channel = own ? own.channel || null : single ? reportChannel : null;
  const ctl = rest ? 'rest' : 'shown';
  return (
    <div className="w-panel" role="tabpanel" id={WATCH_PANEL_ID} aria-labelledby={WATCH_TAB_ID} data-state="playing" data-ctl={ctl}>
      <div className="w-now" ref={setNowEl} data-ctl={ctl} {...zone()}>
        <span className="u-k u-src">{own ? `Your playlist · ${own.place} of ${own.count}` : kindName(playing.kind)}</span>
        <NowTitle
          list={playing.kind === 'playlist' && !own ? playing.id : null}
          {...tip(
            <>
              {shownTitle}
              {byReport && !fromMusic && playing.label !== shownTitle ? (
                <>
                  <br />
                  Saved as: {playing.label}
                </>
              ) : null}
            </>,
          )}
        >
          {shownTitle}
        </NowTitle>
        {channel ? <ChannelLine name={channel} videoId={own ? own.videoId : single ? playing.id : null} setOpenFailed={setOpenFailed} /> : null}
        <div className="w-sub" title="It plays on when you go to Listen or another place. It stops by itself when the screens or the display go off, Windows locks or a call starts.">
          {own?.note ? (
            <span className="own-skip" role="status">
              <IconInfoCircle size={22} aria-hidden="true" />
              <span>{own.note}</span>
            </span>
          ) : !youtube ? (
            'Live on the wall'
          ) : needsClick ? (
            'Waiting for a click on the video'
          ) : ended ? (
            'Ended'
          ) : paused ? (
            'Paused'
          ) : own ? (
            <ListLine listId={own.listId} name={own.name} />
          ) : (
            'Playing on the wall'
          )}
        </div>
        <Controls item={playing} openFailed={openFailed} setOpenFailed={setOpenFailed} />
      </div>
    </div>
  );
}
