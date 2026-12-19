import { IconAlertTriangle, IconChartBar, IconDots, IconExternalLink } from '@tabler/icons-react';
import { useEffect, useRef } from 'react';
import { useConnected } from '../settings/connections';
import { tip } from '../ui/HoverTip';
import {
  AUTO_HINT,
  LEVELS,
  STREAM_NOTE,
  failText,
  levelLine,
  levelOf,
  pillModel,
  statusLine,
  switchChange,
  switchOn,
  type MusicLightsView,
} from './musicLightsModel';
import { shownView, useMusicLights, useMusicLightsPoll } from './musicLightsStore';

function Switch({ checked, label, tipText, blocked, busy, onFlip, onBlocked, part }: { checked: boolean; label: string; tipText: string; blocked: boolean; busy: boolean; onFlip: (next: boolean) => void; onBlocked?: () => void; part: string }) {
  return (
    <button
      type="button"
      role="switch"
      className="ml-switch"
      data-part={part}
      aria-checked={checked}
      aria-label={label}
      aria-disabled={blocked || busy ? 'true' : undefined}
      aria-busy={busy || undefined}
      {...tip(tipText)}
      onClick={(e) => {
        e.stopPropagation();
        // A switch this PC may not use opens the popup instead, where the reason is written out.
        if (blocked) onBlocked?.();
        if (blocked || busy) return;
        onFlip(!checked);
      }}
    >
      <span className="ml-knob" aria-hidden="true" />
    </button>
  );
}

const switchTip = (v: MusicLightsView, blocked: string | null): string => {
  if (blocked) return failText(blocked);
  return switchOn(v) ? 'Turns music lights off, Auto too. The lights go back to how they were.' : 'Turns music lights on now. They take the house Hue stream from Gaming Desk sync.';
};

function Popup({ v, blocked, busy }: { v: MusicLightsView; blocked: string | null; busy: boolean }) {
  const st = useMusicLights.getState();
  const writeFail = useMusicLights((s) => s.writeFail);
  const status = statusLine(v);
  const level = levelOf(v.presetId);
  return (
    <div className="ml-pop" role="dialog" aria-label="Music lights" data-part="music-lights-pop">
      <div className="ml-head">
        <span className="ml-k">Music lights</span>
        <Switch part="ml-pop-switch" checked={switchOn(v)} label="Music lights on or off" tipText={switchTip(v, blocked)} blocked={blocked !== null} busy={busy} onFlip={(next) => void st.change(switchChange(next))} />
      </div>
      <div className={`ml-status ${status.kind}`} data-part="ml-status" role="status">
        {status.kind === 'down' ? <IconAlertTriangle size={20} stroke={2} aria-hidden="true" /> : status.kind === 'wait' ? <IconDots size={20} stroke={2} aria-hidden="true" /> : <IconChartBar size={20} stroke={2.2} aria-hidden="true" />}
        {status.song ? (
          <span>
            Following <b>{status.song.title || status.song.artist}</b>
            {status.song.title && status.song.artist ? `, ${status.song.artist}` : ''}
          </span>
        ) : (
          <span>{status.text}</span>
        )}
      </div>
      <div className="ml-seg" role="radiogroup" aria-label="Level">
        {LEVELS.map((l) => (
          <button
            key={l.id}
            type="button"
            role="radio"
            className={`ml-seg-btn${level?.id === l.id ? ' on' : ''}`}
            data-level={l.id}
            aria-checked={level?.id === l.id}
            aria-disabled={blocked !== null || busy ? 'true' : undefined}
            {...tip(blocked ? failText(blocked) : l.line)}
            onClick={() => {
              if (blocked !== null || busy || level?.id === l.id) return;
              void st.change({ presetId: l.id });
            }}
          >
            {l.name}
          </button>
        ))}
      </div>
      <p className="ml-line" data-part="ml-level-line">
        {levelLine(v.presetId)}
      </p>
      <div className="ml-row" data-part="ml-auto">
        <span className="ml-row-text">
          <span className="ml-row-name">Start when Sonos plays</span>
          <span className="ml-hint">{AUTO_HINT}</span>
        </span>
        <Switch
          part="ml-auto-switch"
          checked={v.auto}
          label="Start when Sonos plays"
          tipText={blocked ? failText(blocked) : v.auto ? 'Auto is on: music lights start with music played through Music Assistant and stop 20 seconds after it ends. Click to turn Auto off.' : 'Auto: music lights start with music played through Music Assistant and stop 20 seconds after it ends. Click to turn it on.'}
          blocked={blocked !== null}
          busy={busy}
          onFlip={(next) => void st.change({ auto: next })}
        />
      </div>
      <button type="button" className="ml-more" data-part="ml-more" {...tip('Opens Music lights in the home app: presets, pulse strength, color speed and more')} onClick={() => void st.openSettings()}>
        More settings
        <IconExternalLink size={18} stroke={2} aria-hidden="true" />
      </button>
      {(writeFail || blocked) && (
        <p className="ml-fail" role="alert" data-part="ml-fail">
          {failText(writeFail ?? blocked ?? 'failed')}
        </p>
      )}
      <p className="ml-note" data-part="ml-note">
        {v.running && v.stoppedOther ? `Took the house Hue stream from ${v.stoppedOther} sync. It starts again when you turn it back on.` : STREAM_NOTE}
      </p>
    </div>
  );
}

/**
 * The Lights pill beside the play button in the Sound card: a switch for music lights (the house Hue lights following
 * the music), and a click on the pill opens the popup with the level, Auto and a link to the home app. Hidden while the home
 * app is not set up or has no music lights. Reads every 5 seconds while it is on screen.
 */
export function MusicLightsPill() {
  const home = useConnected('home');
  useMusicLightsPoll(home);
  const view = useMusicLights((s) => s.view);
  const pending = useMusicLights((s) => s.pending);
  const v = shownView({ view, pending });
  const open = useMusicLights((s) => s.open);
  const busy = pending !== null;
  const stale = useMusicLights((s) => s.readFail !== null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useMusicLights.getState().setOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && !ref.current?.contains(t)) useMusicLights.getState().setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [open]);
  if (!home || !v) return null;
  const m = pillModel(v);
  const blocked = v.canWrite ? null : (v.writeBlock ?? 'not-set-up');
  const toggleOpen = () => useMusicLights.getState().setOpen(!open);
  return (
    <div className="ml-anchor" ref={ref}>
      <div
        className={`ml-pill${open ? ' open' : ''}${stale ? ' stale' : ''}`}
        data-state={m.state}
        data-part="ml-pill"
        onClick={toggleOpen}
      >
        <button type="button" className="ml-main" aria-expanded={open} aria-haspopup="dialog" aria-label={`Music lights: ${m.word}. Level, Auto and more`} {...tip(stale ? `${m.tip} The home app has not answered lately.` : m.tip)}>
          {m.state === 'down' ? (
            <IconAlertTriangle className="ml-ico warn" size={20} stroke={2} aria-hidden="true" />
          ) : m.state === 'waiting' ? (
            <IconDots className="ml-ico" size={20} stroke={2.4} aria-hidden="true" />
          ) : (
            <IconChartBar className="ml-ico" size={20} stroke={2.2} aria-hidden="true" />
          )}
          <span className="ml-word">{m.word}</span>
        </button>
        <Switch part="ml-pill-switch" checked={m.checked} label="Music lights on or off" tipText={switchTip(v, blocked)} blocked={blocked !== null} busy={busy} onFlip={(next) => void useMusicLights.getState().change(switchChange(next))} onBlocked={() => useMusicLights.getState().setOpen(true)} />
      </div>
      {open && <Popup v={v} blocked={blocked} busy={busy} />}
    </div>
  );
}
