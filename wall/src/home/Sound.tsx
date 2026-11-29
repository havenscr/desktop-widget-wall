import {
  IconAdjustmentsHorizontal,
  IconBook,
  IconChevronDown,
  IconCoffee,
  IconConfetti,
  IconDesk,
  IconDeviceDesktop,
  IconDeviceLaptop,
  IconDeviceSpeaker,
  IconDeviceTv,
  IconDots,
  IconHeadphones,
  IconHeart,
  IconHome,
  IconLamp,
  IconMoonStars,
  IconMusic,
  IconSofa,
  IconPlayerPauseFilled,
  IconPlayerPlayFilled,
  IconVolume,
  IconX,
  IconZzz,
} from '@tabler/icons-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { invoke } from '../bridge/tauri';
import { playSonosFavorite, readSonosFavorites, type SonosFavorite } from '../bridge/sonosFavorites';
import { tip } from '../ui/HoverTip';
import { useVisible } from '../ui/useVisible';
import { useCentreStatus } from './centreSources';
import {
  LATCH_MS,
  NEEDS_CONFIRM,
  SAFE_VOLUME,
  SLEEP_CHOICES,
  failureLine,
  failureSentence,
  PLAY_ART,
  chipLabel,
  faceTiles,
  houseTrack,
  moodTiles,
  wherePlaces,
  groupLabel,
  groupMovers,
  leftOutNote,
  groupTargets,
  groupVolume,
  loudText,
  markAfterRead,
  musicPlaying,
  needsConfirm,
  readLastPlay,
  skipSentence,
  sleepLeft,
  soonestTimer,
  speakerState,
  startedText,
  suggestedKey,
  writeLastPlay,
  type FailureKind,
  type MoodTile,
  type MusicRoutine,
  type PlayMark,
  type PlaybackRead,
  type PlayResult,
  type Slot,
  type SonosPreset,
  type SonosSpeaker,
  type SonosSummary,
} from './soundModel';
import { loudAsk } from './pcSpeaker';
import { clock, useSonos } from './useSonos';
import { NowBlock } from './NowBlock';
import { HomeStudio } from './HomeStudio';

export const RESULT_MS = 4000;
/** The service needs a moment after a command before its status shows the change. */
export const SETTLE_MS = 1500;
/** Arrow keys settle for this long before the one change is sent. */
export const KEY_SETTLE_MS = 400;
/** The line for a skip that gave no reason the wall recognises. */
const SKIP_LINE = "Skipped: this routine's own conditions say not now";

/** "Play anyway" stays on offer this long after a skip (Rust's own window). */
export const SKIP_OFFER_MS = 60_000;

type Pop = 'more' | 'speakers' | 'sleep' | null;
interface Result {
  text: string;
  warn: boolean;
}
interface Confirm {
  text: string;
  yes: string;
  go: () => void;
  no?: () => void;
}
interface Skip {
  key: string;
  name: string;
  reason: string | null;
  confirmed: boolean;
  at: number;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * One deliberate action, one write: the second click of a double click and the repeats of
 * a held key never reach the handler.
 */
function once(fn: () => void) {
  return {
    onClick: (e: ReactMouseEvent) => {
      if (e.detail > 1) return;
      fn();
    },
    onKeyDown: (e: ReactKeyboardEvent) => {
      if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
    },
  };
}

/**
 * The Sound block on Home: quick-play buttons for the Sonos service's music routines (the
 * five the owner uses: Morning, Day, Evening, Late Night, Workday; the rest under More), the hour's suggestion, a
 * Where switch for the group presets, one volume slider that moves the playing group by a
 * step, a Speakers list with a slider each, play or pause, and a sleep timer. Nothing plays
 * or changes volume without a click; a loud change asks first; a play the routine's own
 * conditions skip says why and offers "Play anyway". A read that is not live dims the
 * block and stops writes.
 */
export function Sound({ fallback = false }: { fallback?: boolean }) {
  const { status, summary, okAt, now, failure, stale, refresh } = useSonos();
  const publish = useCentreStatus((st) => st.set);
  const state = status === 'unconfigured' ? 'unconfigured' : summary ? 'ok' : status === 'error' ? 'down' : 'loading';
  useEffect(() => {
    publish('sonos', { state, okAt, check: () => void refresh() });
  }, [publish, state, okAt, refresh]);

  if (status === 'unconfigured') {
    return (
      <Shell side={null} bare>
        <div className="sound-note s">
          <IconDeviceSpeaker size={30} stroke={1.6} aria-hidden="true" />
          <span>Add sonosBaseUrl to feeds.json to control Sonos from here.</span>
        </div>
      </Shell>
    );
  }
  if (!summary && status === 'loading' && !fallback) {
    // Until Sonos answers the block holds its final size with quiet shapes, so Home's
    // centre does not resize when it arrives.
    return (
      <Shell side={null}>
        <div className="panel sound-panel sound-skel" aria-hidden="true">
          <div className="sound-skel-row sound-skel-plays">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <span key={i} />
            ))}
          </div>
          <div className="sound-skel-row sound-skel-line">
            <span />
            <span />
          </div>
          <div className="sound-skel-row sound-skel-line">
            <span />
            <span />
          </div>
        </div>
      </Shell>
    );
  }
  if (!summary) {
    const down = status === 'error';
    return (
      <Shell side={down ? { text: failureLine(failure, null, now), warn: true } : null} bare>
        <div className="sound-note s">
          <IconDeviceSpeaker size={30} stroke={1.6} aria-hidden="true" />
          <span>{down ? `${failureSentence(failure ?? 'no-answer')}. Checks again every 30 seconds.` : 'The Sonos service has not answered yet. Checks again every 30 seconds.'}</span>
        </div>
      </Shell>
    );
  }
  return <Live summary={summary} okAt={okAt} now={now} failure={failure} stale={stale} refresh={refresh} />;
}

function Shell({
  side,
  extra,
  stale = false,
  bare = false,
  children,
}: {
  side: Result | null;
  /** Shown beside the heading in place of `side` (the skip notice with "Play anyway"). */
  extra?: ReactNode;
  stale?: boolean;
  bare?: boolean;
  children: ReactNode;
}) {
  const cls = ['sound', stale ? 'stale' : '', bare ? 'bare' : ''].filter(Boolean).join(' ');
  const head: ReactNode =
    extra ??
    (side && (
      <span className={side.warn ? 'xs warn-text' : 'xs sound-result'} role="status">
        {side.text}
      </span>
    ));
  return (
    <section className={cls} aria-label="Sound">
      <div className="sound-head">
        <span className="k">Sound</span>
        {head}
      </div>
      {children}
    </section>
  );
}

function Live({
  summary: s,
  okAt,
  now,
  failure,
  stale,
  refresh,
}: {
  summary: SonosSummary;
  okAt: number | null;
  now: number;
  failure: FailureKind | null;
  stale: boolean;
  refresh: () => Promise<void>;
}) {
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirmState] = useState<Confirm | null>(null);
  const confirmRef = useRef<Confirm | null>(null);
  const [pop, setPop] = useState<Pop>(null);
  const [mark, setMark] = useState<PlayMark | null>(readLastPlay);
  const [skip, setSkip] = useState<Skip | null>(null);
  const [skipLatch, setSkipLatch] = useState(false);
  const skipLatchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const playback = usePlayback(s.readAtMs);
  const busyRef = useRef(false);
  /** Per control: clicks before this time (ms) are ignored. */
  const latch = useRef<Record<string, number>>({});
  const mounted = useRef(true);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const resultTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const setConfirm = useCallback((c: Confirm | null) => {
    confirmRef.current = c;
    setConfirmState(c);
  }, []);

  useEffect(() => {
    mounted.current = true;
    const list = timers.current;
    return () => {
      mounted.current = false;
      list.forEach(clearTimeout);
      clearTimeout(resultTimer.current);
      clearTimeout(skipLatchTimer.current);
    };
  }, []);

  const show = useCallback((text: string, warn = false) => {
    setResult({ text, warn });
    clearTimeout(resultTimer.current);
    resultTimer.current = setTimeout(() => mounted.current && setResult(null), RESULT_MS);
  }, []);

  const changeMark = useCallback((next: PlayMark | null) => {
    setMark(next);
    writeLastPlay(next);
  }, []);

  // Each read decides whether "started N min ago" still describes what plays.
  useEffect(() => {
    setMark((m) => {
      const next = markAfterRead(m, s, clock());
      if (next !== m) writeLastPlay(next);
      return next;
    });
  }, [s]);

  /** Whether a write with this id may start now: none is running and its own latch has passed. */
  const canStart = useCallback((id: string) => !busyRef.current && (latch.current[id] ?? 0) <= Date.now(), []);

  /**
   * Runs one write: busy while it runs, latched for a moment after it settles, a brief
   * result, and a fresh read at once and a moment later.
   */
  const run = useCallback(
    async <T,>(
      id: string,
      call: (confirmed: boolean) => Promise<T>,
      ok: string | ((answer: T) => string | null),
      opts: { confirmed?: boolean; ask?: string; yes?: string; done?: (answer: T) => void; undo?: () => void } = {},
    ) => {
      if (!canStart(id)) return;
      busyRef.current = true;
      setBusy(id);
      setConfirm(null);
      // Rust asking for a confirm sent nothing, so the confirmed call is not latched out.
      let sent = true;
      try {
        const answer = await call(opts.confirmed ?? false);
        if (!mounted.current) return;
        opts.done?.(answer);
        const text = typeof ok === 'function' ? ok(answer) : ok;
        if (text) show(text);
        void refresh();
        timers.current.push(setTimeout(() => void refresh(), SETTLE_MS));
      } catch (e) {
        if (!mounted.current) return;
        const text = errText(e);
        if (text === NEEDS_CONFIRM) {
          sent = false;
          setConfirm({
            text: opts.ask ?? 'This sets a speaker above 40. Go ahead?',
            yes: opts.yes ?? 'Yes',
            go: () => void run(id, call, ok, { ...opts, confirmed: true }),
            no: opts.undo,
          });
        } else {
          opts.undo?.();
          show(skipSentence(text) ?? (text || 'Could not reach Sonos'), true);
          void refresh();
        }
      } finally {
        busyRef.current = false;
        if (sent) latch.current[id] = Date.now() + LATCH_MS;
        if (mounted.current) setBusy(null);
      }
    },
    [refresh, show, setConfirm, canStart],
  );

  const locked = stale || busy !== null;
  const closePop = useCallback(() => setPop(null), []);
  // A question left open when the read goes stale is dropped (its slider goes back).
  useEffect(() => {
    if (!stale || !confirmRef.current) return;
    const c = confirmRef.current;
    setConfirm(null);
    c.no?.();
  }, [stale, setConfirm]);

  const face = faceTiles(s.music);
  const moods = moodTiles(s.music, face);
  const suggestion = suggestedKey(s.music, new Date(now));
  const playing = musicPlaying(s);
  const places = wherePlaces(s.presets);
  const offer = skip && now - skip.at < SKIP_OFFER_MS ? skip : null;

  const play = (r: MusicRoutine) => {
    // The tile's word where the routine has a tile (the ask, the skip notice and the result use it).
    const label = face.find((t) => t.routine.key === r.key)?.label ?? chipLabel(r.name);
    const ask =
      typeof r.volume === 'number' ? `${r.name} starts at volume ${r.volume}, above 40. Start it?` : `${r.name} starts at a volume the Sonos service sets. Start it?`;
    const go = (confirmed: boolean) =>
      void run<PlayResult>(
        `play:${r.key}`,
        (c) => invoke<PlayResult>('wall2_sonos_play', c ? { routineKey: r.key, confirm: true } : { routineKey: r.key }),
        (a) => (a?.started === false ? null : `Playing ${label}`),
        {
          confirmed,
          ask,
          yes: 'Start',
          done: (a) => {
            if (a?.started === false) {
              setSkip({ key: r.key, name: label, reason: a.reason ?? null, confirmed, at: clock() });
              return;
            }
            setSkip(null);
            changeMark({ key: r.key, at: clock(), group: null, seen: false });
          },
        },
      );
    setPop(null);
    if (typeof r.volume !== 'number' || r.volume > SAFE_VOLUME) setConfirm({ text: ask, yes: 'Start', go: () => go(true) });
    else go(false);
  };

  const playAnyway = (sk: Skip) =>
    void run<PlayResult>(
      `play:${sk.key}`,
      (c) => invoke<PlayResult>('wall2_sonos_play', c || sk.confirmed ? { routineKey: sk.key, confirm: true, force: true } : { routineKey: sk.key, force: true }),
      `Playing ${sk.name}`,
      {
        // A forced call the service refuses for needing the loud confirm sent nothing: ask,
        // and the Yes sends it again with the confirm, so the offer is not used up.
        ask: `${sk.name} starts at a volume the Sonos service sets. Start it?`,
        yes: 'Start',
        done: () => {
          setSkip(null);
          changeMark({ key: sk.key, at: clock(), group: null, seen: false });
        },
      },
    );

  const playFavorite = (f: SonosFavorite) => {
    // The pop-up closes only once the write can start; when another write is busy, say so and keep it open.
    if (!canStart(`fav:${f.id}`)) {
      show('Busy, try again', true);
      return;
    }
    setPop(null);
    const ask = `${f.name} plays on the current group, above volume 40 or at a level the service does not report. Start it?`;
    const go = (confirmed: boolean) =>
      void run(`fav:${f.id}`, (c) => playSonosFavorite(f.id, c), `Playing ${f.name}`, { confirmed, ask, yes: 'Start' });
    go(false);
  };

  const setSpeaker = (sp: SonosSpeaker, level: number, undo: () => void) => {
    const ask = loudAsk(sp.name, level);
    const target = { kind: 'speaker', id: sp.name };
    const go = (confirmed: boolean) =>
      void run(`vol:speaker:${sp.name}`, (c) => invoke('wall2_sonos_volume', c ? { target, level, confirm: true } : { target, level }), `${sp.name} volume ${level}`, {
        confirmed,
        ask,
        undo,
      });
    if (needsConfirm([level])) setConfirm({ text: ask, yes: `Set ${level}`, go: () => go(true), no: undo });
    else go(false);
  };

  const setGroup = (groupId: string, label: string, from: number, level: number, undo: () => void) => {
    const step = level - from;
    const targets = groupTargets(s, step);
    const loud = targets.filter((t) => t.level > SAFE_VOLUME);
    const ask = `This sets ${loud.map((t) => `${t.name} to ${t.level}`).join(', ')}, louder than 40. Go ahead?`;
    const target = { kind: 'group', id: groupId };
    const go = (confirmed: boolean) =>
      void run(`vol:group:${groupId}`, (c) => invoke('wall2_sonos_volume', c ? { target, step, confirm: true } : { target, step }), `${label} volume ${step > 0 ? 'up' : 'down'} ${Math.abs(step)}${leftOutNote(s, groupId) ? `. ${leftOutNote(s, groupId)}` : ''}`, {
        confirmed,
        ask,
        undo,
      });
    if (needsConfirm(targets.map((t) => t.level))) setConfirm({ text: ask, yes: 'Set', go: () => go(true), no: undo });
    else go(false);
  };

  const applyPreset = (p: SonosPreset, label: string) => {
    setPop(null);
    const ask = loudText(p.loud, 'Apply');
    const go = (confirmed: boolean) =>
      void run(`preset:${p.id}`, (c) => invoke('wall2_sonos_preset', c ? { presetId: p.id, confirm: true } : { presetId: p.id }), `Speakers set to ${label}`, {
        confirmed,
        ask,
        yes: 'Apply',
      });
    if (p.loud.length > 0) setConfirm({ text: ask, yes: 'Apply', go: () => go(true) });
    else go(false);
  };

  const pauseAll = () =>
    void run('pause', () => invoke('wall2_sonos_pause_all'), 'Paused every speaker', {
      done: () => changeMark(null),
    });
  // Back or next on the music (only offered when the sound service said it has the commands); the read after it shows the new track.
  const skipTrack = (direction: 'next' | 'previous') => {
    void run('skip', () => invoke('wall2_sonos_skip', { direction }), () => null).finally(() => {
      // The 800 ms latch after a write drops a second click without a sign: the buttons look busy for that time.
      if (!mounted.current) return;
      clearTimeout(skipLatchTimer.current);
      setSkipLatch(true);
      skipLatchTimer.current = setTimeout(() => mounted.current && setSkipLatch(false), LATCH_MS);
    });
  };
  const suggested = s.music.find((r) => r.key === suggestion) ?? null;
  const track = houseTrack(playback.read, s);
  // Without a track: the play this wall started (while the music it started still plays).
  const activeTile = playing.length > 0 && mark?.seen ? (face.find((t) => t.routine.key === mark.key) ?? null) : null;
  const activeSlot = activeTile?.slot ?? null;
  const activeName = activeTile?.label ?? null;

  let side: Result | null = result;
  let extra: ReactNode = null;
  if (!result && offer) {
    extra = (
      <span className="sound-skip" role="status">
        <span className="xs warn-text">{offer.reason ? `Skipped: ${offer.reason}` : SKIP_LINE}</span>
        <button type="button" className="sound-btn small" disabled={locked} {...tip("Ignores this routine's own conditions")} {...once(() => playAnyway(offer))}>
          Play anyway
        </button>
      </span>
    );
  } else if (!result && stale) {
    side = { text: failureLine(failure, okAt, now), warn: true };
  }

  // More always shows: it holds the favorites picker whether or not a mood routine exists.
  const hasMore = true;
  // One column per control, so no blank cell sits in the row; the hints take the room they name.
  const cols = face.length === 0 ? (hasMore ? 3 : 1) : face.length + (hasMore ? 1 : 0);
  const timer = soonestTimer(s.sleepTimers, now);
  const left = timer ? sleepLeft(timer, now) : null;
  const gVol = groupVolume(s);
  const gLabel = groupLabel(s);

  return (
    <Shell side={side} extra={extra} stale={stale}>
      <div className="panel sound-panel l2">
        <NowBlock
          compact
          below={<HomeStudio />}
          s={s}
          now={now}
          live={!stale}
          track={track}
          trackAt={playback.at}
          activeSlot={activeSlot}
          activeName={activeName}
          locked={locked}
          pauseAll={pauseAll}
          skip={skipTrack}
          skipBusy={busy === 'skip' || skipLatch}
          playArt={(slot, size) => <PlayArt slot={slot} size={size} />}
          playSuggested={
            <button
              type="button"
              className="sound-btn cy"
              disabled={locked || !suggested}
              {...tip(suggested ? `Start ${suggested.name}, the suggestion for this hour` : 'No routine fits this hour; pick one above')}
              {...once(() => suggested && play(suggested))}
            >
              <IconPlayerPlayFilled size={22} aria-hidden="true" />
              {suggested ? `Play ${face.find((t) => t.routine.key === suggested.key)?.label ?? chipLabel(suggested.name)}` : 'Play'}
            </button>
          }
          suggestedSlot={suggested ? (face.find((t) => t.routine.key === suggested.key)?.slot ?? null) : null}
        />
        <div className="sound-plays" role="group" aria-label="Quick play" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {face.map((t) => {
            const r = t.routine;
            const isStarted = mark?.key === r.key && mark.seen;
            const isSug = !isStarted && r.key === suggestion;
            const tag = isStarted ? <u className="sound-tag on">{startedText(mark.at, now)}</u> : null;
            const cls = ['sound-chip', isStarted ? 'on' : '', isSug ? 'sug' : '', tag ? 'has-tag' : '', busy === `play:${r.key}` ? 'working' : ''].filter(Boolean).join(' ');
            const playTip = [`Play ${r.name}`, r.favorite ? `(${r.favorite})` : '', typeof r.volume === 'number' ? `at Vol. ${r.volume}` : 'at a volume the service sets', isSug ? '. Suggested for this hour' : '']
              .filter(Boolean)
              .join(' ');
            return (
              <Chip
                key={r.key}
                className={cls}
                tipText={playTip}
                disabled={locked}
                tag={tag}
                name={t.label}
                slot={t.slot}
                action={() => play(r)}
              />
            );
          })}
          {face.length === 0 && <div className="sound-quiet s span-all" style={hasMore ? { gridColumn: '1 / span 2' } : undefined}>No Morning, Day, Evening, Late Night or Workday routine in the Sonos service yet.</div>}
          {hasMore && (
            <div className="sound-anchor">
              <button
                type="button"
                className={pop === 'more' ? 'sound-chip more open' : 'sound-chip more'}
                aria-expanded={pop === 'more'}
                onClick={() => setPop(pop === 'more' ? null : 'more')}
                {...tip(moods.length > 0 ? `${moods.map((m) => m.label).join(', ')} and your Sonos favorites` : 'Your Sonos favorites')}
              >
                <b className="sound-chip-name">
                  More <IconDots size={22} stroke={2} aria-hidden="true" />
                </b>
                <span className="sound-chip-sub">{moods.length > 0 ? `${moods.length} more` : 'favorites'}</span>
              </button>
              {pop === 'more' && (
                <Popup label="More routines" onClose={closePop} right down wide more>
                  {moods.length > 0 && <div className="k">Music</div>}
                  <div className="sound-mood-list">
                    {moods.map((m) => (
                      <MoodButton key={m.routine.key} m={m} disabled={locked} onPlay={() => play(m.routine)} />
                    ))}
                  </div>
                  <div className="k">Sonos favorites</div>
                  <Favorites disabled={locked} onPlay={playFavorite} />
                </Popup>
              )}
            </div>
          )}
        </div>

        <div className="sound-line">
          {places.length > 0 && (
            <div className="sound-where" role="radiogroup" aria-label="Where">
              <span className="sound-lbl">Where</span>
              {places.map(({ label, preset: p }) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={p.active}
                  className={p.active ? 'seg on' : 'seg'}
                  disabled={locked}
                  {...tip(p.active ? `${p.name}: the speakers are grouped this way now` : `Group the speakers as ${p.name}`)}
                  {...once(() => applyPreset(p, label))}
                >
                  {(() => {
                    const Icon = WHERE_ICONS.find(([re]) => re.test(label))?.[1];
                    return Icon ? <Icon size={20} stroke={1.8} aria-hidden="true" /> : null;
                  })()}
                  {label}
                </button>
              ))}
            </div>
          )}
          {playing.length > 0 && (
            <button type="button" className="sound-btn" disabled={locked} {...tip('Pause every Sonos speaker')} {...once(pauseAll)}>
              <IconPlayerPauseFilled size={22} aria-hidden="true" />
              Sonos Off
            </button>
          )}
        </div>

        <div className="sound-line">
          <IconVolume className="sound-vol-icon" size={26} stroke={1.8} aria-hidden="true" />
          {gLabel && gVol !== null && s.currentGroup ? (
            <VolumeSlider
              key={s.currentGroup}
              sync={s.readAtMs}
              className="sound-vol"
              label={gLabel}
              title={`Moves each speaker in the group (${groupMovers(s, s.currentGroup)
                .map((sp) => sp.name)
                .join(', ')}) by the same step from its own level`}
              value={gVol}
              disabled={locked}
              onCommit={(level, undo) => setGroup(s.currentGroup!, gLabel, gVol, level, undo)}
            />
          ) : (
            <span className="sound-vol s">No group to set; use Speakers</span>
          )}
          <div className="sound-anchor">
            <button
              type="button"
              className={pop === 'speakers' ? 'sound-btn open' : 'sound-btn'}
              aria-expanded={pop === 'speakers'}
              onClick={() => setPop(pop === 'speakers' ? null : 'speakers')}
              {...tip('Every speaker, its state and its own volume')}
            >
              <IconDeviceSpeaker size={22} stroke={1.8} aria-hidden="true" />
              Speakers {s.speakers.length}
            </button>
            {pop === 'speakers' && (
              <Popup label="Speakers" onClose={closePop} right wide>
                <div className="sound-spk-list">
                  {s.speakers.map((sp) => (
                    <SpeakerRow key={sp.name} sync={s.readAtMs} sp={sp} disabled={locked} onCommit={(level, undo) => setSpeaker(sp, level, undo)} />
                  ))}
                  {s.speakers.length === 0 && <div className="s">The Sonos service lists no speakers.</div>}
                </div>
              </Popup>
            )}
          </div>
          <div className="sound-anchor">
            {timer ? (
              <button
                type="button"
                className="sound-btn on"
                disabled={locked}
                {...tip(`Sonos sleeps ${left !== null ? `in ${left} min` : 'soon'}${timer.fadeMinutes ? `, fading over the last ${timer.fadeMinutes} min` : ''}. Click to cancel`)}
                {...once(() => void run('sleep-cancel', () => invoke('wall2_sonos_sleep_cancel', { id: timer.id }), 'Sleep timer off'))}
              >
                <IconZzz size={22} stroke={1.8} aria-hidden="true" />
                {left !== null ? `Sleep ${left} min` : 'Sleep on'}
                <IconX size={18} stroke={2} aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                className={pop === 'sleep' ? 'sound-btn open' : 'sound-btn'}
                aria-expanded={pop === 'sleep'}
                disabled={locked}
                onClick={() => setPop(pop === 'sleep' ? null : 'sleep')}
                {...tip('Pause Sonos after 30, 60 or 90 minutes, fading out')}
              >
                <IconZzz size={22} stroke={1.8} aria-hidden="true" />
                Sleep
              </button>
            )}
            {pop === 'sleep' && !timer && (
              <Popup label="Sleep timer" onClose={closePop} right>
                <div className="sound-sleep-opts">
                  {SLEEP_CHOICES.map((m) => (
                    <button
                      key={m}
                      type="button"
                      className="sound-btn"
                      disabled={locked}
                      {...tip(`Pause every speaker in ${m} minutes, fading over the last 5`)}
                      {...once(() => {
                        setPop(null);
                        void run('sleep', () => invoke('wall2_sonos_sleep', { minutes: m }), `Sleep in ${m} min`);
                      })}
                    >
                      {m} min
                    </button>
                  ))}
                </div>
              </Popup>
            )}
          </div>
        </div>

        {confirm && (
          <div className="sound-confirm" role="alertdialog" aria-label="Confirm">
            <span className="s">{confirm.text}</span>
            <button type="button" className="sound-btn cy" disabled={locked} {...once(confirm.go)}>
              {confirm.yes}
            </button>
            <button
              type="button"
              className="sound-btn"
              onClick={() => {
                const c = confirmRef.current;
                setConfirm(null);
                c?.no?.();
              }}
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </Shell>
  );
}

/**
 * A quick-play chip. Its name takes up to two lines; under a two-line name the favourite
 * line hides (it stays in the tooltip). Only a chip with a tag reserves room for it.
 */
const PLAY_ICONS = { cup: IconCoffee, headphones: IconHeadphones, lamp: IconLamp, moon: IconMoonStars, laptop: IconDeviceLaptop } as const;

/** A play's line icon on its colour wash (art A). */
export function PlayArt({ slot, size = 24 }: { slot: Slot; size?: number }) {
  const art = PLAY_ART[slot];
  const Icon = PLAY_ICONS[art.icon];
  return (
    <span className="sound-art" style={{ '--c': art.rgb } as CSSProperties} aria-hidden="true">
      <Icon size={size} stroke={1.7} />
    </span>
  );
}

const MOOD_ICONS = { confetti: IconConfetti, heart: IconHeart, book: IconBook } as const;

/** One of More's three mood tiles: the Morning to Workday look (a colour wash and a line icon on its tile); the favorite and volume are in the hover text. */
function MoodButton({ m, disabled, onPlay }: { m: MoodTile; disabled: boolean; onPlay: () => void }) {
  const Icon = MOOD_ICONS[m.icon];
  const r = m.routine;
  const text = [`Play ${r.name}`, r.favorite ? `(${r.favorite})` : '', typeof r.volume === 'number' ? `at Vol. ${r.volume}` : 'at a volume the service sets'].filter(Boolean).join(' ');
  return (
    <button type="button" className="sound-mood" disabled={disabled} style={{ '--c': m.rgb } as CSSProperties} {...tip(text)} {...once(onPlay)}>
      <span className="sound-art" aria-hidden="true">
        <Icon size={22} stroke={1.8} />
      </span>
      <b>{m.label}</b>
    </button>
  );
}

/**
 * The Sonos favorites picker: a closed dropdown that reads the list each time it is opened (the list already shown stays
 * while it loads). A long name ends in an ellipsis (its whole name is in the hover text). Choosing one plays it on the
 * current group. Escape inside the list closes only the list and puts focus back on its button.
 */
function Favorites({ disabled, onPlay }: { disabled: boolean; onPlay: (f: SonosFavorite) => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<SonosFavorite[] | null>(null);
  const [failed, setFailed] = useState(false);
  const asking = useRef(0);
  const opener = useRef<HTMLButtonElement>(null);
  const load = () => {
    const mine = ++asking.current;
    readSonosFavorites()
      .then((l) => mine === asking.current && setList(l))
      .catch(() => mine === asking.current && setFailed(true));
  };
  const toggle = () => {
    if (!open) {
      setFailed(false);
      load();
    }
    setOpen(!open);
  };
  const esc = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    setOpen(false);
    opener.current?.focus();
  };
  return (
    <div className="sound-fav" onKeyDown={open ? esc : undefined}>
      <button ref={opener} type="button" className={open ? 'sound-fav-btn open' : 'sound-fav-btn'} aria-expanded={open} onClick={toggle}>
        <span>Choose a favorite</span>
        <IconChevronDown size={22} stroke={2} aria-hidden="true" />
      </button>
      {open && (
        <div className="sound-fav-list">
          {list === null && <div className="sound-fav-note s">{failed ? 'Favorites did not load. Close this and open it again.' : 'Loading favorites'}</div>}
          {list !== null && failed && <div className="sound-fav-note s">Favorites did not refresh. Close this and open it again.</div>}
          {list !== null && list.length === 0 && <div className="sound-fav-note s">The Sonos service lists no favorites.</div>}
          {list !== null && list.length > 0 && (
            <div role="group" aria-label="Sonos favorites" className="sound-fav-rows">
              {list.map((f) => (
                <button key={f.id} type="button" className="sound-fav-row" disabled={disabled} {...tip(f.name)} {...once(() => onPlay(f))}>
                  <IconMusic size={20} stroke={1.8} aria-hidden="true" />
                  <span>{f.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const WHERE_ICONS: [RegExp, typeof IconDesk][] = [
  [/^office/i, IconDesk],
  [/^all/i, IconHome],
  [/^common/i, IconSofa],
];

function Chip({
  className,
  tipText,
  disabled,
  tag,
  name,
  slot,
  action,
}: {
  className: string;
  tipText: string;
  disabled: boolean;
  tag: ReactNode;
  name: string;
  slot: Slot;
  action: () => void;
}) {
  const nameRef = useRef<HTMLElement>(null);
  const [two, setTwo] = useState(false);
  useLayoutEffect(() => {
    const el = nameRef.current;
    if (!el) return;
    const lh = parseFloat(getComputedStyle(el).lineHeight) || 25;
    setTwo(el.scrollHeight > lh * 1.4);
  }, [name, tag]);
  return (
    <button type="button" className={two ? `${className} two` : className} disabled={disabled} style={{ '--c': PLAY_ART[slot].rgb } as CSSProperties} {...tip(tipText)} {...once(action)}>
      {tag}
      <PlayArt slot={slot} />
      <b ref={nameRef} className="sound-chip-name">
        {name}
      </b>
    </button>
  );
}

/**
 * A slider that sends one change when the pointer lets go (or the arrow keys settle),
 * never while dragging, and never the same level twice. It holds the pointer while
 * dragging, so a release outside the window still finishes it; a cancelled pointer, a
 * window blur or the slider turning off mid-drag puts it back.
 */
function VolumeSlider({
  value,
  sync,
  label,
  title,
  disabled,
  className,
  onCommit,
}: {
  value: number;
  /** Changes with every read; the slider takes the read's value then, unless it is held. */
  sync: number;
  label: string;
  title: string;
  disabled: boolean;
  className?: string;
  onCommit: (level: number, undo: () => void) => void;
}) {
  const [v, setV] = useState(value);
  const vRef = useRef(value);
  const sent = useRef(value);
  const held = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const keyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(keyTimer.current), []);
  const revert = useCallback(() => {
    held.current = false;
    vRef.current = valueRef.current;
    sent.current = valueRef.current;
    setV(valueRef.current);
  }, []);
  // A new read moves the slider to what the speakers say, but never under a held pointer.
  useEffect(() => {
    if (held.current) return;
    vRef.current = value;
    sent.current = value;
    setV(value);
  }, [value, sync]);
  // Turned off mid-drag, or the window loses focus mid-drag: put it back.
  useEffect(() => {
    if (disabled && held.current) revert();
  }, [disabled, revert]);
  useEffect(() => {
    const blur = () => {
      if (held.current) revert();
    };
    window.addEventListener('blur', blur);
    return () => window.removeEventListener('blur', blur);
  }, [revert]);
  const commit = () => {
    clearTimeout(keyTimer.current);
    const level = vRef.current;
    if (level === sent.current) return;
    sent.current = level;
    onCommit(level, () => {
      sent.current = valueRef.current;
      vRef.current = valueRef.current;
      setV(valueRef.current);
    });
  };
  const finish = () => {
    held.current = false;
    commit();
  };
  return (
    <label className={`sound-slider ${className ?? ''}`} {...tip(title)}>
      <span className="sound-slider-lb">{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={v}
        disabled={disabled}
        aria-label={label ? `Volume, ${label}` : title}
        style={{ '--fill': `${v}%` } as CSSProperties}
        onChange={(e) => {
          vRef.current = Number(e.target.value);
          setV(vRef.current);
        }}
        onPointerDown={(e) => {
          held.current = true;
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
          } catch {
            /* capture is a convenience; release still finishes the drag */
          }
        }}
        onPointerUp={finish}
        onLostPointerCapture={() => {
          if (held.current) finish();
        }}
        onPointerCancel={revert}
        onKeyUp={() => {
          clearTimeout(keyTimer.current);
          keyTimer.current = setTimeout(commit, KEY_SETTLE_MS);
        }}
        onBlur={() => {
          if (!held.current) commit();
        }}
      />
      <b className={v > SAFE_VOLUME ? 'sound-slider-v loud' : 'sound-slider-v'}>{v}</b>
    </label>
  );
}

const MIXER_TIP =
  'PC volume opens the Windows volume mixer: how loud the PC sends sound to this speaker. The slider sets the speaker itself.';
const MIXER_FAILED = 'Could not open the volume mixer, try again';

function SpeakerRow({
  sp,
  sync,
  disabled,
  onCommit,
}: {
  sp: SonosSpeaker;
  sync: number;
  disabled: boolean;
  onCommit: (level: number, undo: () => void) => void;
}) {
  const [failed, setFailed] = useState(false);
  const fromInput = sp.state === 'playing' && (sp.input === 'lineIn' || sp.input === 'tv');
  const InputIcon = sp.input === 'tv' ? IconDeviceTv : IconDeviceDesktop;
  return (
    <div className={`sound-spk${sp.online ? '' : ' off'}`}>
      <span className="sound-spk-id">
        <b className="sound-spk-name" {...(sp.name.length > 32 ? tip(sp.name) : {})}>
          {sp.name}
        </b>
        <span className={`sound-spk-state ${sp.state}`}>
          {fromInput && <InputIcon size={18} stroke={2} aria-hidden="true" />}
          {fromInput ? `Playing from ${sp.input === 'tv' ? 'TV' : 'PC'}` : speakerState(sp)}
        </span>
      </span>
      {sp.online && typeof sp.volume === 'number' ? (
        <VolumeSlider value={sp.volume} sync={sync} label="" title={`${sp.name} volume`} disabled={disabled} onCommit={onCommit} />
      ) : (
        <span className="xs">{sp.online ? 'No volume reading' : 'Not reachable'}</span>
      )}
      <span className="sound-spk-act">
        {sp.input === 'lineIn' && (
          <button
            type="button"
            className="sound-btn sound-spk-mixer"
            aria-label={failed ? MIXER_FAILED : 'PC volume'}
            {...tip(failed ? MIXER_FAILED : MIXER_TIP)}
            {...once(() =>
              void invoke('open_volume_mixer')
                .then(() => setFailed(false))
                .catch(() => setFailed(true)),
            )}
          >
            <IconAdjustmentsHorizontal size={22} stroke={2} aria-hidden="true" />
          </button>
        )}
      </span>
    </div>
  );
}

/** A small panel above its button; closes on Escape or a click outside. */
function Popup({
  label,
  onClose,
  right = false,
  down = false,
  wide = false,
  more = false,
  children,
}: {
  label: string;
  onClose: () => void;
  right?: boolean;
  down?: boolean;
  wide?: boolean;
  more?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const downOutside = (e: PointerEvent) => {
      const anchor = ref.current?.parentElement;
      const target = e.target as Node;
      // The confirm bar belongs to the action in the pop-out; a click there keeps it open.
      if (anchor && !anchor.contains(target) && !(target instanceof Element && target.closest('.sound-confirm'))) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', downOutside);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', downOutside);
      document.removeEventListener('keydown', key);
    };
  }, [onClose]);
  return (
    <div ref={ref} className={['sound-pop', right ? 'right' : '', down ? 'down' : '', wide ? 'wide' : '', more ? 'more-pop' : ''].filter(Boolean).join(' ')} role="dialog" aria-label={label}>
      {children}
    </div>
  );
}

// Section: home round two (now playing at the left)

/**
 * The Spotify playback read beside each Sonos read (Spotify is read only here, and only
 * for what the house speakers play). Any failure, Spotify not set up or signed out, is no
 * track: the strip then shows what the Sonos read knows.
 */
function usePlayback(sync: number): { read: PlaybackRead | null; at: number } {
  const visible = useVisible();
  // `at`: when this read landed, on the wall clock. The track's position is as of then.
  const [p, setP] = useState<{ read: PlaybackRead | null; at: number }>(() => ({ read: null, at: clock() }));
  useEffect(() => {
    if (!visible) return;
    let live = true;
    invoke<PlaybackRead | null>('wall2_spotify_playback')
      .then((r) => live && setP({ read: r ?? null, at: clock() }))
      .catch(() => live && setP({ read: null, at: clock() }));
    return () => {
      live = false;
    };
  }, [visible, sync]);
  return p;
}
