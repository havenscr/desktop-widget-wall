import { IconActivity, IconAlertTriangle, IconDeviceSpeaker, IconMusic, IconPlayerPauseFilled, IconPlayerSkipBackFilled, IconPlayerSkipForwardFilled, IconVolume } from '@tabler/icons-react';
import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { invoke } from '../bridge/tauri';
import { playSonosFavorite, type SonosFavorite } from '../bridge/sonosFavorites';
import { loudAsk } from '../home/pcSpeaker';
import { Favorites, VolumeSlider, once } from '../home/soundParts';
import { failureSentence, loudText, musicPlaying, NEEDS_CONFIRM, needsConfirm, wherePlaces, type SonosPreset, type SonosSpeaker } from '../home/soundModel';
import type { SonosState } from '../home/useSonos';
import { tip } from '../ui/HoverTip';
import { escapeOnButton, usePopover } from './popover';

/** The service needs a moment after a command before its status shows the change. */
const SETTLE_MS = 1500;
/** How long a line about what just happened stays. */
const RESULT_MS = 4000;

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The Office pill: the speaker named "Office" in the Sonos read, in the room the Snooze pill freed. */
export const OfficePill = forwardRef<HTMLButtonElement, { open: boolean; playing: boolean; onToggle: () => void; onClose: () => void }>(function OfficePill({ open, playing, onToggle, onClose }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className={`u-office${open ? ' open' : ''}`}
      aria-haspopup="dialog"
      aria-expanded={open}
      {...tip(() => (
        <div className="sp-tipline">
          <b>Office speaker</b>
          <span>{playing ? 'Playing now. ' : ''}Volume, Pause all, where it plays and your Sonos favorites</span>
        </div>
      ))}
      {...escapeOnButton(open, onClose)}
      onClick={onToggle}
    >
      <IconDeviceSpeaker size={20} aria-hidden="true" />
      <span>Office</span>
    </button>
  );
});

interface Confirm {
  text: string;
  yes: string;
  go: () => void;
  no?: () => void;
}

/**
 * What the card says is playing: the PC on line in, the music with its track, or that it is quiet. The service gives a track,
 * back and next only for the current group, so they show only when the speaker is in it.
 */
function nowView(sp: SonosSpeaker, s: NonNullable<SonosState['summary']>, inCurrent: boolean) {
  if (sp.input === 'lineIn') return { pc: true, music: false, title: 'PC audio', sub: 'Line in from this PC' };
  const np = inCurrent ? s.nowPlaying : null;
  const on = sp.state === 'playing';
  // The header names this speaker, so the artist line names a speaker only when the music plays somewhere else (a group).
  const where = np?.speaker && np.speaker !== sp.name ? np.speaker : '';
  if (on && np?.track) return { pc: false, music: true, title: np.track, sub: [np.artist, where && `on ${where}`].filter(Boolean).join(' ') };
  if (on) return { pc: false, music: true, title: 'Music', sub: `Playing on ${sp.name}` };
  return { pc: false, music: false, title: 'Nothing playing', sub: `${sp.name} is quiet` };
}

const STATE_WORD: Record<string, string> = { playing: 'Playing', paused: 'Paused', stopped: 'Quiet', transitioning: 'Starting', unknown: 'Unknown' };

/**
 * The card that hangs from the Office pill. It reads once when it opens (a skeleton until the read answers), then shows what
 * plays, the speaker's own volume (a level above 40 asks first), Pause all, back and next when the service has them, Where
 * and the Sonos favorites. Every write is one tap by the person, goes only to the commands Home uses, and is refused while the
 * read is not live (then the card says so and offers Try now).
 */
export function OfficePopover({ sonos, office, anchor, onClose }: { sonos: SonosState; office: SonosSpeaker; anchor: RefObject<HTMLElement | null>; onClose: (restore: boolean) => void }) {
  const { summary: s, status, failure, stale, reading: busyReading, refresh } = sonos;
  const confirmRef = useRef<Confirm | null>(null);
  // Any close while a loud level is being asked about answers it as Cancel first, so the slider goes back.
  const closeAll = useCallback(
    (restore: boolean) => {
      const c = confirmRef.current;
      confirmRef.current = null;
      c?.no?.();
      onClose(restore);
    },
    [onClose],
  );
  const { root, onKeyDown } = usePopover(anchor, closeAll);
  const [caret, setCaret] = useState(361);
  // Reading only until the read this opening asked for (or one already running) has first ended (a read already running, or one that never answers,
  // counts). Later reads (the poll, the follow-up to a write) leave the card as it is, so a slider or a question stays.
  const [asked, setAsked] = useState(false);
  const answered = useRef(false);
  const reading = !answered.current && (!asked || busyReading);
  if (!reading) answered.current = true;
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  confirmRef.current = confirm;
  const [result, setResult] = useState<{ text: string; warn: boolean } | null>(null);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const resultTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // The caret sits under the middle of the Office pill, measured (the wall may be scaled, so in the card's own pixels).
  useLayoutEffect(() => {
    const card = root.current;
    const pill = anchor.current;
    if (!card || !pill) return;
    const c = card.getBoundingClientRect();
    const p = pill.getBoundingClientRect();
    if (!c.width || !p.width || !card.offsetWidth) return;
    const scale = c.width / card.offsetWidth;
    const x = (p.left + p.width / 2 - c.left) / scale;
    if (Number.isFinite(x)) setCaret(Math.round(Math.min(Math.max(x, 16), card.offsetWidth - 16)) - 7);
  }, [anchor, root, reading]);

  useEffect(() => {
    mounted.current = true;
    const list = timers.current;
    void refresh().finally(() => mounted.current && setAsked(true));
    return () => {
      mounted.current = false;
      list.forEach(clearTimeout);
      clearTimeout(resultTimer.current);
    };
    // One read per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const show = useCallback((text: string, warn = false) => {
    setResult({ text, warn });
    clearTimeout(resultTimer.current);
    resultTimer.current = setTimeout(() => mounted.current && setResult(null), RESULT_MS);
  }, []);

  const run = useCallback(
    async (id: string, call: (confirmed: boolean) => Promise<unknown>, ok: string, opts: { confirmed?: boolean; ask?: string; yes?: string; undo?: () => void } = {}) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(id);
      setConfirm(null);
      try {
        await call(opts.confirmed ?? false);
        if (!mounted.current) return;
        show(ok);
        void refresh();
        timers.current.push(setTimeout(() => void refresh(), SETTLE_MS));
      } catch (e) {
        if (!mounted.current) return;
        const text = errText(e);
        if (text === NEEDS_CONFIRM) {
          setConfirm({ text: opts.ask ?? 'This sets a speaker above 40. Go ahead?', yes: opts.yes ?? 'Yes', go: () => void run(id, call, ok, { ...opts, confirmed: true }), no: opts.undo });
        } else {
          opts.undo?.();
          show(text || 'Could not reach Sonos', true);
          void refresh();
        }
      } finally {
        busyRef.current = false;
        if (mounted.current) setBusy(null);
      }
    },
    [refresh, show],
  );

  // The favorites list opens below its button and fills in when the Sonos read answers, so whenever the open block
  // changes (opened, loading, then its rows) it is brought fully into view: the rows above scroll away and about six
  // favorites show at once. A mutation observer answers after each commit, without waiting for a frame.
  const [favsEl, setFavsEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!favsEl) return;
    const mo = new MutationObserver(() => {
      if (favsEl.querySelector('.sound-fav-btn.open')) favsEl.scrollIntoView?.({ block: 'nearest' });
    });
    mo.observe(favsEl, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    return () => mo.disconnect();
  }, [favsEl]);

  // A question left open when the read goes stale is dropped (its slider goes back).
  useEffect(() => {
    if (!stale || !confirm) return;
    setConfirm(null);
    confirm.no?.();
  }, [stale, confirm]);

  const title = /speaker$/i.test(office.name) ? office.name : `${office.name} Speaker`;
  const head = (dot: string, word: string) => (
    <div className="u-op-head">
      <IconDeviceSpeaker size={22} aria-hidden="true" />
      <span className="u-op-title">{title}</span>
      <span className={`u-op-dot ${dot}`} aria-hidden="true" />
      <span className="u-op-stat" role="status">
        {result ? <span className={result.warn ? 'warn' : undefined}>{result.text}</span> : word}
      </span>
    </div>
  );

  let body;
  if (reading) {
    body = (
      <>
        {head('dim', 'Reading')}
        <div className="u-op-skel" aria-hidden="true">
          <span className="a" />
          <span className="b" />
          <span className="c" />
          <span className="c" />
          <span className="c" />
        </div>
      </>
    );
  } else if (!s || stale || status === 'error') {
    body = (
      <>
        {head('red', 'Offline')}
        <div className="u-op-off">
          <IconAlertTriangle size={22} aria-hidden="true" />
          <span>{`${failureSentence(failure ?? 'no-answer')}. Checks again every 30 seconds.`}</span>
        </div>
        <div className="u-op-line">
          <button type="button" className="u-op-btn grow" {...tip('Read the Sonos service again now')} onClick={() => void refresh()}>
            Try now
          </button>
        </div>
      </>
    );
  } else {
    // Back, next, the track and Favorites all act on the current group: Office has them only while it is in that group.
    const inCurrent = office.group !== null && office.group === s.currentGroup;
    const view = nowView(office, s, inCurrent);
    const locked = busy !== null;
    const places = wherePlaces(s.presets);
    const level = office.volume;
    const setLevel = (next: number, undo: () => void) => {
      const ask = loudAsk(office.name, next);
      const target = { kind: 'speaker', id: office.name };
      const go = (confirmed: boolean) =>
        void run('vol', (c) => invoke('wall2_sonos_volume', c ? { target, level: next, confirm: true } : { target, level: next }), `${office.name} volume ${next}`, { confirmed, ask, yes: `Set ${next}`, undo });
      if (needsConfirm([next])) setConfirm({ text: ask, yes: `Set ${next}`, go: () => go(true), no: undo });
      else go(false);
    };
    const pauseAll = () => void run('pause', () => invoke('wall2_sonos_pause_all'), 'Paused every speaker');
    const skip = (direction: 'next' | 'previous') => void run('skip', () => invoke('wall2_sonos_skip', { direction }), direction === 'next' ? 'Next track' : 'Previous track');
    const preset = (p: SonosPreset, label: string) => {
      const ask = loudText(p.loud, 'Apply');
      const go = (confirmed: boolean) =>
        void run(`preset:${p.id}`, (c) => invoke('wall2_sonos_preset', c ? { presetId: p.id, confirm: true } : { presetId: p.id }), `Speakers set to ${label}`, { confirmed, ask, yes: 'Apply' });
      if (p.loud.length > 0) setConfirm({ text: ask, yes: 'Apply', go: () => go(true) });
      else go(false);
    };
    const favorite = (f: SonosFavorite) => {
      const ask = `${f.name} plays on the current group, above volume 40 or at a level the service does not report. Start it?`;
      void run(`fav:${f.id}`, (c) => playSonosFavorite(f.id, c), `Playing ${f.name}`, { ask, yes: 'Start' });
    };
    body = (
      <>
        {head(office.online && office.state === 'playing' ? 'mint' : office.online ? 'dim' : 'red', office.online ? (STATE_WORD[office.state] ?? 'Quiet') : 'Offline')}
        <div className="u-op-now">
          <span className={`u-op-art${view.pc ? ' pc' : ''}`} aria-hidden="true">
            {view.pc ? <IconActivity size={28} /> : <IconMusic size={26} />}
          </span>
          <div className="u-op-nowtx">
            <span className="u-op-k">Now playing</span>
            <span className="u-op-t">{view.title}</span>
            {view.sub ? <span className="u-op-a">{view.sub}</span> : null}
          </div>
        </div>
        <div className="u-op-line">
          <IconVolume className="u-op-vicon" size={22} aria-hidden="true" />
          <VolumeSlider
            sync={s.readAtMs}
            className="u-op-slider"
            label=""
            title={`Volume of ${office.name} itself, ${level ?? 0} percent. Above 40 asks first`}
            value={level ?? 0}
            disabled={locked || level === null}
            onCommit={setLevel}
          />
        </div>
        {confirm ? (
          <div className="u-op-confirm" role="alertdialog" aria-label="Confirm a loud level">
            <span className="u-op-prose">{confirm.text}</span>
            <button type="button" className="u-op-cbtn yes" {...tip('Go ahead and set it')} onClick={confirm.go}>
              {confirm.yes}
            </button>
            <button
              type="button"
              className="u-op-cbtn"
              {...tip('Leave it as it is')}
              onClick={() => {
                setConfirm(null);
                confirm.no?.();
              }}
            >
              Cancel
            </button>
          </div>
        ) : null}
        <div className="u-op-line">
          {s.canSkip && inCurrent ? (
            <button type="button" className="u-op-btn sq" aria-label="Previous track" disabled={locked} {...tip('Back one track')} {...once(() => skip('previous'))}>
              <IconPlayerSkipBackFilled size={20} aria-hidden="true" />
            </button>
          ) : null}
          <button type="button" className={`u-op-btn grow${view.music && musicPlaying(s).length > 0 ? ' cy' : ''}`} disabled={locked} {...tip('Pause every Sonos speaker. The service cannot resume it from here.')} {...once(pauseAll)}>
            <IconPlayerPauseFilled size={20} aria-hidden="true" />
            <span>Pause all</span>
          </button>
          {s.canSkip && inCurrent ? (
            <button type="button" className="u-op-btn sq" aria-label="Next track" disabled={locked} {...tip('Next track')} {...once(() => skip('next'))}>
              <IconPlayerSkipForwardFilled size={20} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        {places.length > 0 ? (
          <div className="u-op-where" role="radiogroup" aria-label="Where">
            {places.map(({ label, preset: p }) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={p.active}
                className={`u-op-wseg${p.active ? ' on' : ''}`}
                disabled={locked}
                {...tip(p.active ? `${p.name}: the speakers are grouped this way now` : `Group the speakers as ${p.name}`)}
                {...once(() => preset(p, label))}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
        <div ref={setFavsEl} className="u-op-favs">
          {inCurrent ? <Favorites disabled={locked} onPlay={favorite} /> : <span className="u-op-note">{`Favorites play on the current group, and ${office.name} is not in it.`}</span>}
        </div>
      </>
    );
  }
  return (
    <div ref={root} className="u-pop u-pop-office" role="dialog" aria-label={title} tabIndex={-1} onKeyDown={onKeyDown}>
      <span className="u-pop-caret" style={{ left: caret }} aria-hidden="true" />
      <div className="u-pop-body u-op">{body}</div>
    </div>
  );
}
