import type { KeyboardEvent } from 'react';
import {
  IconBriefcase,
  IconChecklist,
  IconHeadphones,
  IconHome,
  IconMessageSparkle,
  IconMoon,
  IconBroadcast,
  IconStack2,
  IconTools,
  IconUsers,
  type Icon,
} from '@tabler/icons-react';
import { useAskStore } from '../ask/store';
import { useOnAirLive } from '../onair/useOnAirLiveReport';
import { PLACES, usePlaceStore } from '../state/places';
import { alarmChipText, useOpenAlarms } from '../home/useSecurity';
import { tip } from '../ui/HoverTip';
import { useToolsStore } from '../tools/store';
import { useWatchStore } from '../unwind/watch/store';

const PLACE_ICONS: Record<'work' | 'home' | 'unwind', Icon> = {
  work: IconBriefcase,
  home: IconHome,
  unwind: IconHeadphones,
};

export function Rail() {
  const active = usePlaceStore((s) => s.active);
  const setActive = usePlaceStore((s) => s.setActive);
  const alarms = useOpenAlarms();
  const toolsOpen = useToolsStore((s) => s.open);
  const toggleTools = useToolsStore((s) => s.toggle);
  // Ask: on Meet it flips the right panel, elsewhere it opens or closes the chat panel. Hidden while On Air is live (or unknown).
  const onAir = useOnAirLive();
  const askOpen = useAskStore((s) => (active === 'meet' ? s.meetView === 'ask' : s.overlay));
  const toggleAsk = () => {
    const ask = useAskStore.getState();
    if (active === 'meet') ask.setMeetView(ask.meetView === 'ask' ? 'today' : 'ask', ask.meetView === 'ask' ? null : 'input');
    else ask.setOverlay(!ask.overlay, 'input');
  };
  // watch behaviour: a video playing out of sight (another place, or Listen) marks Unwind's button.
  const videoTab = useWatchStore((s) => s.tab);
  const video = useWatchStore((s) => s.playing?.label ?? null);
  // The mark says what the video is doing: playing, or paused (also while a YouTube video waits for a click; Twitch has no such state here); an ended video has none.
  const videoState = useWatchStore((s) => (s.playing === null || s.report.ended ? null : s.paused || (s.needsClick && s.playing.kind !== 'twitch') ? 'paused' : 'playing'));
  // The wall's music (a YouTube library pick) is heard, never seen: its mark shows whenever he is not on Unwind, and a click goes to Listen.
  const music = useWatchStore((s) => s.source === 'music');
  const videoAway = video !== null && videoState !== null && (music ? active !== 'unwind' : !(active === 'unwind' && videoTab === 'watch'));

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const buttons = Array.from(
      e.currentTarget.querySelectorAll<HTMLButtonElement>('button.rb:not(:disabled):not(.rb-tools)'),
    );
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    e.preventDefault();
    const step = e.key === 'ArrowDown' ? 1 : -1;
    const next = buttons[(index + step + buttons.length) % buttons.length];
    next.focus();
    // Ask is a toggle, not a place: the arrows stop on it without opening anything.
    if (!next.classList.contains('rb-ask')) next.click();
  };

  return (
    <nav className="rail" aria-label="Places" onKeyDown={onKeyDown}>
      {PLACES.map(({ id, label }) => {
        const Glyph = PLACE_ICONS[id as keyof typeof PLACE_ICONS];
        // An open network alarm puts a small amber dot on Home's icon, on every place.
        const alarm = id === 'home' && alarms > 0;
        const away = id === 'unwind' && videoAway;
        const goWatch = () => {
          setActive('unwind');
          useWatchStore.getState().setTab(music ? 'listen' : 'watch');
        };
        return (
          <button
            key={id}
            type="button"
            className="rb"
            aria-label={label}
            aria-description={alarm ? alarmChipText(alarms) : away ? `${video} is ${videoState}` : undefined}
            aria-current={active === id ? 'page' : undefined}
            onClick={away ? goWatch : () => setActive(id)}
            {...(alarm ? tip(`${alarmChipText(alarms)} open. Home lists them.`) : away ? tip(`${video} is ${videoState}. Click to go to it.`) : {})}
          >
            <span className="rb-ico">
              <Glyph size={30} stroke={1.8} aria-hidden="true" />
              {alarm && <i className="rb-alarm" aria-hidden="true" />}
              {away && <i className={`rb-play${videoState === 'paused' ? ' rb-paused' : ''}`} aria-hidden="true" />}
            </span>
            {label}
          </button>
        );
      })}
      <div className="rsep" role="separator" />
      <button
        type="button"
        className="rb"
        aria-label="Meet"
        aria-current={active === 'meet' ? 'page' : undefined}
        onClick={() => setActive('meet')}
      >
        <IconUsers size={30} stroke={1.8} aria-hidden="true" />
        Meet
      </button>
      {!onAir && (
        <button type="button" className="rb rb-ask" aria-label="Ask" aria-pressed={askOpen} onClick={toggleAsk} {...tip('Ask anything about your mail, chats, calls, calendar and CRM')}>
          <IconMessageSparkle size={30} stroke={1.8} aria-hidden="true" />
          Ask
        </button>
      )}
      <button
        type="button"
        className="rb"
        aria-label="On air"
        aria-current={active === 'onair' ? 'page' : undefined}
        onClick={() => setActive('onair')}
        {...tip('Show timer, run of show, marks and the recording keys')}
      >
        <IconBroadcast size={30} stroke={1.8} aria-hidden="true" />
        On air
      </button>
      <button
        type="button"
        className="rb"
        aria-label="Shelf"
        aria-current={active === 'shelf' ? 'page' : undefined}
        onClick={() => setActive('shelf')}
        {...tip('Captures, the ShareX keys and your task lists')}
      >
        <IconStack2 size={30} stroke={1.8} aria-hidden="true" />
        Shelf
      </button>
      <button
        type="button"
        className="rb"
        aria-label="Tasks"
        aria-current={active === 'tasks' ? 'page' : undefined}
        onClick={() => setActive('tasks')}
        {...tip('Every open task in four quadrant lanes')}
      >
        <IconChecklist size={30} stroke={1.8} aria-hidden="true" />
        Tasks
      </button>
      <div className="rail-spacer" />
      <button
        type="button"
        className="rb"
        aria-label="Zen"
        aria-current={active === 'zen' ? 'page' : undefined}
        onClick={() => setActive('zen')}
      >
        <IconMoon size={30} stroke={1.8} aria-hidden="true" />
        Zen
      </button>
      <button
        type="button"
        className="rb rb-tools"
        aria-label="Tools"
        aria-pressed={toolsOpen}
        onClick={toggleTools}
        {...tip('Accounts, sources, video look and the keys file')}
      >
        <IconTools size={30} stroke={1.8} aria-hidden="true" />
        Tools
      </button>
    </nav>
  );
}
