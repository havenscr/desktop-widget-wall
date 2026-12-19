import {
  IconBrandSpotify,
  IconChevronRight,
  IconDeviceSpeaker,
  IconDeviceTv,
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconPlayerSkipBackFilled,
  IconPlayerSkipForwardFilled,
  IconPlayerStopFilled,
  IconRadio,
} from '@tabler/icons-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { invoke } from '../bridge/tauri';
import { usePlaceStore } from '../state/places';
import { tip } from '../ui/HoverTip';
import { useVisible } from '../ui/useVisible';
import { artSrc, clockMs, musicView, type ArtImage, type HouseTrack, type MusicView, type NowPlaying, type Slot, type SonosSummary } from './soundModel';
import { clock } from './useSonos';
import { timeOf, useWallVideo, wallVideoControls, type WallVideoView } from './wallVideo';

/** The cross-fade between layouts. */
export const NP_FADE_MS = 200;
/** How long the line "Open Watch to control this" stays after a message the frame did not take. */
export const NP_HINT_MS = 4000;
/** A cover that has not come after a change of cover is not held over for longer than this: then the glyph shows. */
export const NP_HOLD_MS = 2000;
/** A cover fetch that failed is asked for once more after this (Rust refuses a sooner one). */
export const NP_ART_RETRY_MS = 31_000;
/** Shown (and said on hover) when the player frame did not take a back or next message. */
export const OPEN_WATCH_TO_CONTROL = 'Open Watch to control this';

type Layout = 'quiet' | 'music' | 'video' | 'both';

export interface NowBlockProps {
  s: SonosSummary;
  /** The page's clock as of the last Sonos read (it ticks every 15 seconds). */
  now: number;
  /** False while the read is not live (stale): the time bar stops. */
  live: boolean;
  /** A Spotify track on a house speaker, and when the read carrying its position landed. */
  track: HouseTrack | null;
  trackAt: number;
  /** The play this wall started (its name and art), while the music it started still plays. */
  activeSlot: Slot | null;
  activeName: string | null;
  locked: boolean;
  pauseAll: () => void;
  skip: (direction: 'next' | 'previous') => void;
  /** A skip is running or inside its 800 ms latch: its buttons show busy (a click then does nothing). */
  skipBusy?: boolean;
  /** The quiet block's "Play <word>" button, and the suggested play's art. */
  playSuggested: ReactNode;
  suggestedSlot: Slot | null;
  /** The play art tile (Sound.tsx draws it) at an icon size. */
  playArt: (slot: Slot, size: number) => ReactNode;
  /** The Home tab's short form: one 64 px line (cover, title and where it plays, the controls) with `below` under it. */
  compact?: boolean;
  below?: ReactNode;
  /** The Lights pill for music lights (`MusicLights.tsx`), beside the play controls; it draws nothing while it is not set up. */
  lights?: ReactNode;
}

const reducedMotion = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The cover Rust fetched for the playing track (null while there is none: the glyph tile shows). Keyed by `np.art`, the opaque
 * key Rust computes from the cover's address, so a new cover is fetched when the address changes whatever the title is. A fetch
 * that failed is asked for once more after `NP_ART_RETRY_MS`. The previous cover stays while the new one is on its way, for
 * `NP_HOLD_MS` at most, so the tile does not flash the glyph between tracks.
 */
function useCover(np: NowPlaying | null): string | null {
  const key = np ? np.art : null;
  const [got, setGot] = useState<{ key: string; src: string | null } | null>(null);
  const [expiredFor, setExpiredFor] = useState<string | null>(null);
  const last = useRef<{ key: string; src: string } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const ask = (again: boolean) =>
      invoke<ArtImage | null>('wall2_sonos_art')
        .then((a) => artSrc(a))
        .catch(() => null)
        .then((src) => {
          if (!live) return;
          setGot({ key, src });
          if (src === null && again) retry = setTimeout(() => void ask(false), NP_ART_RETRY_MS);
        });
    void ask(true);
    return () => {
      live = false;
      clearTimeout(retry);
    };
  }, [key]);
  useEffect(() => {
    if (!key || (last.current && last.current.key === key)) return;
    const id = setTimeout(() => setExpiredFor(key), NP_HOLD_MS);
    return () => clearTimeout(id);
  }, [key]);
  const current = got && got.key === key ? got.src : null;
  useEffect(() => {
    if (key && current) last.current = { key, src: current };
  }, [key, current]);
  if (!key) return null;
  if (current) return current;
  return last.current && last.current.key !== key && expiredFor !== key ? last.current.src : null;
}

/** The clock, each second while `on` and the page shows (the time bar moves between reads); otherwise the last value. */
function useSecond(on: boolean): number {
  const visible = useVisible();
  const [t, setT] = useState(() => clock());
  useEffect(() => {
    if (!on || !visible) return;
    setT(clock());
    const id = setInterval(() => setT(clock()), 1000);
    return () => clearInterval(id);
  }, [on, visible]);
  return t;
}

/**
 * Keeps the layout that just went away on screen for `NP_FADE_MS` (fading out under the new one fading in), so the
 * block changes between layouts without a jump. Under reduced motion the change is at once. The held layer is
 * the last render's, drawn inert and hidden from assistive technology.
 */
function useCrossfade(kind: Layout, node: ReactNode): { leaving: { kind: Layout; node: ReactNode } | null } {
  const last = useRef<{ kind: Layout; node: ReactNode }>({ kind, node });
  const [leaving, setLeaving] = useState<{ kind: Layout; node: ReactNode } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  useLayoutEffect(() => {
    const prev = last.current;
    last.current = { kind, node };
    if (prev.kind === kind || reducedMotion()) return;
    setLeaving(prev);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setLeaving(null), NP_FADE_MS);
  }, [kind, node]);
  return { leaving: leaving && leaving.kind !== kind ? leaving : null };
}

function Rd({ label, tipText, big = false, disabled = false, busy = false, onClick, children }: { label: string; tipText: string; big?: boolean; disabled?: boolean; busy?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      className={`np-rd${big ? ' big' : ''}${busy ? ' busy' : ''}`}
      aria-label={label}
      aria-busy={busy || undefined}
      disabled={disabled}
      {...tip(tipText)}
      onClick={(e) => {
        if (e.detail > 1) return;
        onClick();
      }}
      onKeyDown={noRepeat}
    >
      {children}
    </button>
  );
}

/** A held Enter or Space never repeats a press. */
const noRepeat = (e: ReactKeyboardEvent) => {
  if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
};

/** The 6 px time bar with its two times. */
function TimeBar({ posMs, durMs }: { posMs: number; durMs: number }) {
  return (
    <div className="np-prog" {...tip(() => `${clockMs(posMs)} of ${clockMs(durMs)}`)}>
      <span>{clockMs(posMs)}</span>
      <div>
        <i style={{ width: `${Math.round((posMs / durMs) * 100)}%` }} />
      </div>
      <span>{clockMs(durMs)}</span>
    </div>
  );
}

function Where({ text, tipText }: { text: string; tipText: string }) {
  return (
    <span className="np-where" {...tip(tipText)}>
      <IconDeviceSpeaker size={18} stroke={1.8} aria-hidden="true" />
      <span>{text}</span>
    </span>
  );
}

/** The glyph tile (no cover): the speaker, or the play this wall started. */
function MusicTile({ m, size, playArt }: { m: MusicView; size: number; playArt: NowBlockProps['playArt'] }) {
  const icon = size === 136 ? 57 : size === 92 ? 38 : 28;
  if (m.cover && size === 64) {
    // The short form: the cover with a small round badge for where it plays (the speaker), in the corner.
    return (
      <span className="np-tile-b">
        <img className="np-cover" src={m.cover} alt="" />
        <span className="np-badge" data-source={m.source ?? 'speaker'} {...tip(m.source === 'spotify' ? 'Playing from Spotify' : m.source === 'radio' ? 'Playing from a station' : 'Playing on the speakers')}>
          {m.source === 'spotify' ? <IconBrandSpotify size={16} stroke={1.9} aria-hidden="true" /> : m.source === 'radio' ? <IconRadio size={16} stroke={1.9} aria-hidden="true" /> : <IconDeviceSpeaker size={16} stroke={1.9} aria-hidden="true" />}
        </span>
      </span>
    );
  }
  if (m.cover) return <img className="np-cover" style={size === 92 ? { width: 92, height: 92, borderRadius: 18 } : undefined} src={m.cover} alt="" />;
  if (m.slot) return <span className={`np-slot${size === 136 ? '' : ' sm'}`}>{playArt(m.slot, icon)}</span>;
  return (
    <span className={`np-cover blank${size === 136 ? '' : ' sm'}`} aria-hidden="true">
      <IconDeviceSpeaker size={icon} stroke={1.5} />
    </span>
  );
}

function VideoTile({ size, tipText }: { size: number; tipText: string }) {
  return (
    <button type="button" className={`np-tile${size === 136 ? '' : ' sm'}`} aria-label="Open Watch" {...tip(tipText)} onClick={wallVideoControls.openWatch} onKeyDown={noRepeat}>
      <IconDeviceTv size={size === 136 ? 57 : size === 92 ? 38 : 28} stroke={1.5} aria-hidden="true" />
    </button>
  );
}

function MusicFull({ m, p }: { m: MusicView; p: NowBlockProps }) {
  return (
    <>
      <div className="np-top">
        <MusicTile m={m} size={136} playArt={p.playArt} />
        <div className="np-meta">
          <span className="np-k">Now playing</span>
          <b className="np-title" {...tip(m.title)}>
            {m.title}
          </b>
          {m.artist && (
            <span className="np-artist" {...tip(m.artist)}>
              {m.artist}
            </span>
          )}
          {/* A station has no time row: where it plays sits right under the artist, so the top reads as one group. */}
          {!m.clock && <Where text={m.where} tipText={m.whereTip} />}
        </div>
      </div>
      {m.clock && <TimeBar posMs={m.clock.posMs} durMs={m.clock.durMs} />}
      <div className="np-foot">
        {m.canSkip && (
          <Rd label="Previous track" tipText="Previous track" disabled={p.locked} busy={p.skipBusy} onClick={() => p.skip('previous')}>
            <IconPlayerSkipBackFilled size={20} aria-hidden="true" />
          </Rd>
        )}
        <Rd label="Pause" tipText="Pause every Sonos speaker" big disabled={p.locked} onClick={p.pauseAll}>
          <IconPlayerPauseFilled size={24} aria-hidden="true" />
        </Rd>
        {m.canSkip && (
          <Rd label="Next track" tipText="Next track" disabled={p.locked} busy={p.skipBusy} onClick={() => p.skip('next')}>
            <IconPlayerSkipForwardFilled size={20} aria-hidden="true" />
          </Rd>
        )}
        {p.lights}
        {m.clock && <Where text={m.where} tipText={m.whereTip} />}
      </div>
    </>
  );
}

/** One video control row: back, pause or play, next (playlist only), stop; with `open`, "Open Watch" at the right. */
function VideoButtons({ v, cut, setCut, open }: { v: WallVideoView; cut: boolean; setCut: () => void; open: boolean }) {
  const skip = (go: () => boolean) => () => {
    if (!go()) setCut();
  };
  const noPause = v.needsClick || !v.youtube;
  return (
    <>
      {v.youtube && v.list && (
        <Rd label="Previous video" tipText={cut ? OPEN_WATCH_TO_CONTROL : `Previous video. Item ${v.list.index + 1} of ${v.list.count}`} disabled={cut} onClick={skip(wallVideoControls.previous)}>
          <IconPlayerSkipBackFilled size={20} aria-hidden="true" />
        </Rd>
      )}
      {!noPause && (
        <Rd label={v.paused ? 'Play' : 'Pause'} tipText={v.paused ? 'Play the video' : 'Pause the video'} big onClick={wallVideoControls.togglePause}>
          {v.paused ? <IconPlayerPlayFilled size={24} aria-hidden="true" /> : <IconPlayerPauseFilled size={24} aria-hidden="true" />}
        </Rd>
      )}
      {v.youtube && v.list && (
        <Rd label="Next video" tipText={cut ? OPEN_WATCH_TO_CONTROL : `Next video. Item ${v.list.index + 1} of ${v.list.count}`} disabled={cut} onClick={skip(wallVideoControls.next)}>
          <IconPlayerSkipForwardFilled size={20} aria-hidden="true" />
        </Rd>
      )}
      <Rd label="Stop" tipText="Stop and remove the video" onClick={wallVideoControls.stop}>
        <IconPlayerStopFilled size={20} aria-hidden="true" />
      </Rd>
      {open && (
        <button type="button" className="np-open" {...tip('Open the Watch tab')} onClick={wallVideoControls.openWatch} onKeyDown={noRepeat}>
          Open Watch
          <IconChevronRight size={18} aria-hidden="true" />
        </button>
      )}
    </>
  );
}

const CLICK_LINE = 'Click the video on Watch to start it';

function VideoFull({ v, hint, cut, setCut }: { v: WallVideoView; hint: boolean; cut: boolean; setCut: () => void }) {
  return (
    <>
      <div className="np-top">
        <VideoTile size={136} tipText="Open Watch" />
        <div className="np-meta">
          <span className="np-k wall">On the wall</span>
          <b className="np-title" {...tip(v.title)}>
            {v.title}
          </b>
          <span className={`np-artist${v.sub.length > 18 ? ' long' : ''}`}>{v.sub}</span>
        </div>
      </div>
      {hint ? (
        <div className="np-mid note" role="status">
          {OPEN_WATCH_TO_CONTROL}
        </div>
      ) : v.needsClick ? (
        <div className="np-mid note" role="status">
          {CLICK_LINE}
        </div>
      ) : v.time ? (
        <TimeBar posMs={v.time.pos * 1000} durMs={v.time.dur * 1000} />
      ) : null}
      <div className="np-foot">
        <VideoButtons v={v} cut={cut} setCut={setCut} open />
      </div>
    </>
  );
}

function Split({ v, m, p }: { v: WallVideoView; m: MusicView; p: NowBlockProps }) {
  const sub = v.sub.length <= 16 ? v.sub : v.shortSub;
  const line1 = v.needsClick ? 'Click the video on Watch' : v.time ? timeOf(v.time.pos, v.time.dur) : sub;
  const line2 = v.needsClick || v.time ? sub : '';
  const videoBtns = v.needsClick || !v.youtube ? 1 : 2;
  return (
    <>
      <div className="np-half" data-half="video">
        <VideoTile size={92} tipText="Open Watch" />
        <span className="np-k wall">On the wall</span>
        <b className="np-title" {...tip(v.title)}>
          {v.title}
        </b>
        <span className="np-l1" style={{ right: videoBtns * 50 }}>
          {line1}
        </span>
        {line2 && (
          <span className="np-l2" style={{ right: videoBtns * 50 }}>
            {line2}
          </span>
        )}
        <div className="np-btns">
          {!(v.needsClick || !v.youtube) && (
            <Rd label={v.paused ? 'Play' : 'Pause'} tipText={v.paused ? 'Play the video' : 'Pause the video'} big onClick={wallVideoControls.togglePause}>
              {v.paused ? <IconPlayerPlayFilled size={22} aria-hidden="true" /> : <IconPlayerPauseFilled size={22} aria-hidden="true" />}
            </Rd>
          )}
          <Rd label="Stop" tipText="Stop and remove the video" onClick={wallVideoControls.stop}>
            <IconPlayerStopFilled size={20} aria-hidden="true" />
          </Rd>
        </div>
      </div>
      <div className="np-hair" aria-hidden="true" />
      <div className="np-half" data-half="music">
        <MusicTile m={m} size={92} playArt={p.playArt} />
        <span className="np-k">Now playing</span>
        <b className="np-title" {...tip(m.title)}>
          {m.title}
        </b>
        <span className="np-l1" style={{ right: 50 }} {...tip(m.artist ?? m.whereTip)}>
          {m.artist ?? m.where}
        </span>
        {m.artist && (
          <span className="np-l2" style={{ right: 50 }} {...tip(m.whereTip)}>
            {m.where}
          </span>
        )}
        <div className="np-btns">
          <Rd label="Pause" tipText="Pause every Sonos speaker" big disabled={p.locked} onClick={p.pauseAll}>
            <IconPlayerPauseFilled size={22} aria-hidden="true" />
          </Rd>
        </div>
      </div>
    </>
  );
}

function Quiet({ p }: { p: NowBlockProps }) {
  return (
    <>
      <div className="np-top">
        {p.suggestedSlot ? (
          <span className="np-slot">{p.playArt(p.suggestedSlot, 57)}</span>
        ) : (
          <span className="np-cover blank" aria-hidden="true">
            <IconDeviceSpeaker size={57} stroke={1.5} />
          </span>
        )}
        <div className="np-meta">
          <span className="np-k">Sound</span>
          <b className="np-title">Nothing playing</b>
        </div>
      </div>
      <div className="np-mid note">{p.suggestedSlot ? 'Suggested for this hour' : 'Pick a play beside this'}</div>
      <div className="np-foot">{p.playSuggested}</div>
    </>
  );
}

/** The short form of the music layout: a 64 px cover with its source badge, the title, the artist and where it plays. The controls are `CompactControls`, under it. */
function MusicLine({ m, p, video }: { m: MusicView; p: NowBlockProps; video: WallVideoView | null }) {
  return (
    <div className="np-line">
      <MusicTile m={m} size={64} playArt={p.playArt} />
      <div className="np-meta">
        <b className="np-title" {...tip(m.artist ? `${m.title}, ${m.artist}` : m.title)}>
          {m.title}
        </b>
        {m.artist && (
          <span className="np-artist" {...tip(m.artist)}>
            {m.artist}
          </span>
        )}
        {video ? (
          <span className="np-where" {...tip(`${video.title} is on the wall. Open Watch to see it.`)}>
            <IconDeviceTv size={18} stroke={1.8} aria-hidden="true" />
            <span>{video.title}</span>
          </span>
        ) : (
          <Where text={m.where} tipText={m.clock ? `${m.whereTip}. ${clockMs(m.clock.posMs)} of ${clockMs(m.clock.durMs)}` : m.whereTip} />
        )}
      </div>
    </div>
  );
}

/**
 * The controls row under the short form's line: every button the layout offers, equal in width, filling the row. Music: back,
 * pause, next (back and next only when the sound service has them). With the wall's video: its pause or play and stop join them.
 */
function CompactControls({ m, p, video }: { m: MusicView | null; p: NowBlockProps; video: WallVideoView | null }) {
  const noPause = !video || video.needsClick || !video.youtube;
  return (
    <div className="np-ctl" role="group" aria-label="Playback controls">
      {m ? (
        <>
          {m.canSkip && (
            <Rd label="Previous track" tipText="Previous track" disabled={p.locked} busy={p.skipBusy} onClick={() => p.skip('previous')}>
              <IconPlayerSkipBackFilled size={20} aria-hidden="true" />
            </Rd>
          )}
          <Rd label="Pause" tipText="Pause every Sonos speaker" big disabled={p.locked} onClick={p.pauseAll}>
            <IconPlayerPauseFilled size={22} aria-hidden="true" />
          </Rd>
          {m.canSkip && (
            <Rd label="Next track" tipText="Next track" disabled={p.locked} busy={p.skipBusy} onClick={() => p.skip('next')}>
              <IconPlayerSkipForwardFilled size={20} aria-hidden="true" />
            </Rd>
          )}
        </>
      ) : video ? null : (
        p.playSuggested
      )}
      {video && !noPause && (
        <Rd label={video.paused ? 'Play video' : 'Pause video'} tipText={video.paused ? 'Play the video on the wall' : 'Pause the video on the wall'} big={!m} onClick={wallVideoControls.togglePause}>
          {video.paused ? <IconPlayerPlayFilled size={20} aria-hidden="true" /> : <IconPlayerPauseFilled size={20} aria-hidden="true" />}
        </Rd>
      )}
      {video && (
        <Rd label="Stop the video" tipText="Stop and remove the video on the wall" onClick={wallVideoControls.stop}>
          <IconPlayerStopFilled size={20} aria-hidden="true" />
        </Rd>
      )}
      {p.lights}
    </div>
  );
}

/** The short form of the wall's own video: the tile, "On the wall" and the title, pause or play, and stop. */
function VideoLine({ v }: { v: WallVideoView }) {
  return (
    <div className="np-line">
      <VideoTile size={64} tipText="Open Watch" />
      <div className="np-meta">
        <b className="np-title" {...tip(v.title)}>
          {v.title}
        </b>
        <span className="np-where" {...tip(v.sub)}>
          <span>{v.needsClick ? CLICK_LINE : `On the wall. ${v.sub}`}</span>
        </span>
      </div>
    </div>
  );
}

/** The short form of the quiet block: the suggestion's art, "Nothing playing", and the play button. */
function QuietLine({ p }: { p: NowBlockProps }) {
  return (
    <div className="np-line">
      {p.suggestedSlot ? (
        <span className="np-slot sm">{p.playArt(p.suggestedSlot, 28)}</span>
      ) : (
        <span className="np-cover blank sm" aria-hidden="true">
          <IconDeviceSpeaker size={28} stroke={1.5} />
        </span>
      )}
      <div className="np-meta">
        <b className="np-title">Nothing playing</b>
        <span className="np-where">
          <span>{p.suggestedSlot ? 'Suggested for this hour' : 'Pick a play beside this'}</span>
        </span>
      </div>
    </div>
  );
}

/**
 * Now playing at the left of the Sound card: one block with three layouts that cross-fade. Music alone (a Spotify
 * track on a house speaker, or what the Sonos read knows): cover, title, artist, a time bar when a length is
 * known, and the controls at the foot. The wall's own video alone: the same block with its own controls and
 * "Open Watch". Both at once: two halves, the video above the music. Nothing playing: the quiet block with the
 * hour's suggestion. The block's box is the same in every layout (its layers fill it).
 */
export function NowBlock(p: NowBlockProps) {
  const video = useWallVideo();
  const cover = useCover(p.s.nowPlaying);
  const args = { s: p.s, track: p.track, trackAt: p.trackAt, activeName: p.activeName, activeSlot: p.activeSlot, art: cover, live: p.live };
  const probe = musicView({ ...args, now: p.now });
  // The per-second clock runs only while a music time bar is on screen (never in the split view or beside the wall's video).
  const showsBar = !video && !!probe?.clock;
  const tick = useSecond(showsBar && p.live);
  const music = showsBar ? musicView({ ...args, now: Math.max(p.now, tick) }) : probe;
  // A back or next the frame did not take: both buttons stop, saying why. They come back when another video is on (the item
  // changes, by identity), when the player talks (its report changes: it has started, or the frame has loaded and answers),
  // and when Home is shown again.
  const place = usePlaceStore((s) => s.active);
  const [cut, setCut] = useState(false);
  const [hint, setHint] = useState(false);
  const clearCut = () => {
    setCut(false);
    setHint(false);
  };
  const item = video?.item ?? null;
  const report = video?.report ?? null;
  useEffect(clearCut, [item, report]);
  useEffect(() => {
    if (place === 'home') clearCut();
  }, [place]);
  useEffect(() => {
    if (!hint) return;
    const id = setTimeout(() => setHint(false), NP_HINT_MS);
    return () => clearTimeout(id);
  }, [hint]);
  const cutNow = video !== null && cut;
  const hintNow = video !== null && hint;
  const markCut = () => {
    setCut(true);
    setHint(true);
  };

  const kind: Layout = video && music ? 'both' : video ? 'video' : music ? 'music' : 'quiet';
  let node: ReactNode;
  if (p.compact) {
    if (music) node = <MusicLine m={music} p={p} video={video} />;
    else if (video) node = <VideoLine v={video} />;
    else node = <QuietLine p={p} />;
  } else if (video && music) node = <Split v={video} m={music} p={p} />;
  else if (video) node = <VideoFull v={video} hint={hintNow} cut={cutNow} setCut={markCut} />;
  else if (music) node = <MusicFull m={music} p={p} />;
  else node = <Quiet p={p} />;

  const { leaving } = useCrossfade(kind, node);
  const stage = (
    <div className={`sound-np ${kind}${p.compact ? ' compact' : ''}`} aria-label="Now playing" data-layout={kind}>
      {leaving && (
        <div key={`out-${leaving.kind}`} className={`np-layer out np-${leaving.kind}`} aria-hidden="true" inert>
          {leaving.node}
        </div>
      )}
      <div key={kind} className={`np-layer np-${kind}${leaving ? ' in' : ''}`}>
        {node}
      </div>
    </div>
  );
  if (!p.compact) return stage;
  return (
    <div className="np-col">
      {stage}
      <CompactControls m={music} p={p} video={video} />
      {p.below}
    </div>
  );
}
