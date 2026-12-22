import { IconCalendarPlus, IconPlayerPlay } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';
import { invoke } from '../bridge/tauri';
import { formatClock } from '../clock/format';
import { minutesLeft } from '../focus/model';
import { useFocusStore } from '../focus/store';
import { tip } from '../ui/HoverTip';
import { KeyIcon } from '../work/keyIcons';
import { ActionKey, DashedKey } from './Hero';
import { CAMERA_CHECK_FAILED, CAMERA_CHECK_LABEL, CAMERA_CHECK_NOTE_MS, CAMERA_CHECK_TIP, KEY_NOTE_MS, TEAMS_NOT_FOUND, type LaterKeySpec } from './heroModel';
import { MeetLights, useLightsNotice } from './MeetLights';
import { clockText } from './model';
import { NOTHING_AHEAD, untilWord, type Ahead } from './nextDayModel';
import { HeroChip } from './parts';
import { daysAhead } from './todayModel';
import type { MeetState } from './useMeet';

export const FOCUS_MINUTES = 50;
const FOCUS_KEY: LaterKeySpec = { label: `Focus ${FOCUS_MINUTES} min`, icon: 'play', tint: 'teams' };
const NEW_KEY: LaterKeySpec = { label: 'New meeting', icon: 'calendar', tint: 'invite' };
const DND_KEY: LaterKeySpec = { label: 'Do Not Disturb', icon: 'moon', tint: 'you' };
const CAMERA_KEY: LaterKeySpec = { label: CAMERA_CHECK_LABEL, icon: 'camera', tint: 'you' };
/** Focus switches Do Not Disturb a moment after it starts or stops, so the key reads the state again this much later. */
const DND_SETTLE_MS = 1000;

/** Starts a 50 minute focus session; while one runs it shows the minutes left and a press ends it (the focus card offers the undo). A paused one says so, and a press goes on with it. */
function FocusKey({ now }: { now: number }) {
  const state = useFocusStore((s) => s.state);
  const running = state.status === 'running';
  const paused = state.status === 'paused';
  const left = `${minutesLeft(state, Math.max(now, Date.now()))} min left`;
  const press = () => {
    const f = useFocusStore.getState();
    if (running) return f.stop();
    if (paused) return f.resume();
    f.setMinutes(FOCUS_MINUTES);
    f.start();
  };
  return (
    <button
      type="button"
      className={running ? 'meet-key lit' : 'meet-key'}
      aria-label={running ? `Focus, ${left}` : paused ? `Focus paused, ${left}` : FOCUS_KEY.label}
      aria-pressed={running}
      data-tint={FOCUS_KEY.tint}
      data-role="focus"
      onClick={press}
      {...tip(running ? 'Focus is on. Press to end it.' : paused ? 'Focus is paused. Press to go on.' : `Starts a ${FOCUS_MINUTES} minute focus session`)}
    >
      <IconPlayerPlay size={26} stroke={1.8} aria-hidden="true" />
      <span>{running ? `Focus, ${left}` : paused ? `Paused, ${left}` : FOCUS_KEY.label}</span>
    </button>
  );
}

/**
 * Windows Do Not Disturb, on or off. The busy day's key sets Teams until a meeting's end, and here there is no meeting to
 * end it. Dim when Windows will not say whether it is on, so a press can never do the opposite of what it says.
 */
function WindowsDndKey({ now }: { now: number }) {
  const focus = useFocusStore((s) => s.state.status);
  const [on, setOn] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(true);
  const read = useRef(() => {
    if (busy.current) return;
    invoke<unknown>('get_do_not_disturb').then(
      (v) => mounted.current && !busy.current && setOn(typeof v === 'boolean' ? v : null),
      () => mounted.current && setOn(null),
    );
  }).current;
  const note = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(note.current);
    };
  }, []);
  useEffect(read, [read, now]);
  useEffect(() => {
    const id = setTimeout(read, DND_SETTLE_MS);
    return () => clearTimeout(id);
  }, [read, focus]);
  if (on === null) return <DashedKey k={DND_KEY} tipText="Windows does not say whether Do Not Disturb is on" />;
  const press = () => {
    if (busy.current) return;
    busy.current = true;
    const want = !on;
    // Through focus's queue: a press by hand is never undone when focus ends.
    useFocusStore.getState().setDndByHand(want).then(
      () => {
        busy.current = false;
        if (mounted.current) setOn(want);
      },
      () => {
        busy.current = false;
        if (!mounted.current) return;
        setFailed(true);
        clearTimeout(note.current);
        note.current = setTimeout(() => setFailed(false), KEY_NOTE_MS);
      },
    );
  };
  const label = failed ? 'Did not change' : on ? 'Do Not Disturb on' : DND_KEY.label;
  return (
    <button
      type="button"
      className={failed ? 'meet-key failed' : on ? 'meet-key lit' : 'meet-key'}
      aria-label={DND_KEY.label}
      aria-pressed={on}
      data-tint={DND_KEY.tint}
      data-role="windows-dnd"
      onClick={press}
      {...tip(on ? 'Windows Do Not Disturb is on. Press to turn it off.' : 'Turns on Windows Do Not Disturb, until you turn it off')}
    >
      <KeyIcon name={DND_KEY.icon} size={26} />
      <span>{label}</span>
    </button>
  );
}

/** The left third on a day with nothing in the next 24 hours: what is next and when, four keys and the lights. */
export function ClearHero({ m, ahead }: { m: MeetState; ahead: Ahead }) {
  const clock = formatClock(new Date(m.now));
  const first = ahead.meetings[0];
  const lightsNote = useLightsNotice();
  const headline = first ? `Nothing until ${untilWord(Date.parse(first.start), m.now)}` : NOTHING_AHEAD;
  return (
    <div className="meet-hero deck meet-clear" aria-label="Next meeting" data-tone="clear">
      <div className="meet-hero-st">
        <span className="meet-st-wrap">
          <span className="meet-st" data-tone="clear">
            <i aria-hidden="true" />
            Clear
          </span>
        </span>
        <HeroChip />
        <span className="meet-time" {...tip('The time now')}>
          {clock.time}
          <small>{clock.meridiem}</small>
        </span>
      </div>
      <div className="meet-clear-words">
        <div className="meet-clear-title">{headline}</div>
        {first && (
          <div className="meet-clear-sub">
            <span className="meet-clear-first" {...tip(first.title)}>
              {`${first.title} at ${clockText(Date.parse(first.start))}.`}
            </span>
            {daysAhead(Date.parse(first.start), m.now) > 0 && <span>The rest of today is yours.</span>}
          </div>
        )}
      </div>
      <div className="meet-keys" aria-label="Quiet day keys">
        <FocusKey now={m.now} />
        <ActionKey k={NEW_KEY} icon={<IconCalendarPlus size={26} stroke={1.8} aria-hidden="true" />} role="new-meeting" tipText="Opens a new meeting in Teams" fail={() => TEAMS_NOT_FOUND} noteMs={KEY_NOTE_MS} run={() => invoke('wall2_meet_new_meeting')} />
        <WindowsDndKey now={m.now} />
        <ActionKey k={CAMERA_KEY} role="camera-check" tipText={CAMERA_CHECK_TIP} fail={() => CAMERA_CHECK_FAILED} noteMs={CAMERA_CHECK_NOTE_MS} run={() => invoke('wall2_open_camera')} />
      </div>
      <MeetLights />
      {(lightsNote || m.notice) && (
        <div className="meet-hero-line">
          <span className={lightsNote ? 'meet-notice meet-xxs amber' : 'meet-notice meet-xxs'} role="status" {...tip(lightsNote ?? m.notice ?? '')}>
            {lightsNote ?? m.notice}
          </span>
        </div>
      )}
    </div>
  );
}
