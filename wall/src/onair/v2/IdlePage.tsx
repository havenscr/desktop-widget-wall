import { IconBookmark, IconCheck, IconCircleDashed, IconClockPause, IconNotes, IconPlayerRecordFilled, IconPresentation, IconBroadcast } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { StudioBlock } from '../../studio/StudioBlock';
import { anyOn, summaryLine, viewOf, type Snapshot } from '../../studio/model';
import { canChange, homeView, useHome } from '../../studio/homeStore';
import type { Preset } from '../../studio/home';
import { useKeyLights } from '../../studio/store';
import { tip } from '../../ui/HoverTip';
import { useNextMeeting } from '../../work/useNextMeeting';
import { NotesCard } from '../NotesCard';
import { lengthLine, marksLine, whenLine, type LastOnAir } from '../lastOnAir';
import { clockText, elapsedMs, formatShowTime, startedLine } from '../model';
import { MODE_LABEL, type PageMode } from '../modes';
import { useOnAirStore } from '../store';
import { scheduleView, type LiveStatus } from '../ytlive';
import { useYtLive } from '../ytliveStore';
import { useRecorder, useRecorderSync } from './recorderStore';
import { Head } from './Tiles';

/** The home app's preset names for each page (matched against the shown name, without case, spaces or punctuation). */
const PRESET_NAME: Record<PageMode, string> = { live: 'On air', rec: 'Recording', meet: 'Presenting' };

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The preset the home app lists under this name, or undefined: the Get ready button is drawn only for one that exists. */
export function findPreset(presets: readonly Preset[] | undefined, mode: PageMode): Preset | undefined {
  const want = norm(PRESET_NAME[mode]);
  return presets?.find((p) => norm(p.label) === want);
}

/** The show timer with nothing on: its time (00:00 unless a stopped timer still holds one) and why it is not running. */
function IdleTimer({ now }: { now: number }) {
  const saved = useOnAirStore((s) => s.saved);
  const ms = elapsedMs(saved, now);
  const time = formatShowTime(ms);
  const nothing = !saved.running && ms === 0 && saved.firstStartAt === null;
  const sub = nothing ? 'Not started. It starts with a broadcast, a recording or a call.' : startedLine(saved, now);
  return (
    <div className="oa2-b oa2-timer oa2-idletimer" role="group" aria-label="Show timer">
      <Head label="Show timer" />
      <div className="oa-time-row">
        <span className="oa-time" data-running="false" role="timer" aria-label={`Show time ${time}`} {...tip('The timer is not running')}>
          {time}
        </span>
      </div>
      <div className="oa2-sub" {...tip(sub)}>
        {sub}
      </div>
    </div>
  );
}

/** The last time something was on air: how long, and how many marks, with Open marks.txt. */
function LastTime({ last, now }: { last: LastOnAir | null; now: number }) {
  const open = useOnAirStore((s) => s.open);
  return (
    <div className="oa2-b oa2-lastair" role="group" aria-label="Last time on air">
      <Head label="Last time on air" right={last ? whenLine(last.endedAt, now) : undefined} icon={<IconClockPause size={20} aria-hidden="true" />} />
      <div className="oa2-rows">
        {last ? (
          <>
            <div className="oa2-row" {...tip(`${MODE_LABEL[last.mode]} ended ${whenLine(last.endedAt, now)}`)}>
              <span className="oa2-row-t">
                <b>{lengthLine(last)}</b>
              </span>
            </div>
            <div className="oa2-row">
              <IconBookmark size={20} aria-hidden="true" />
              <span className="oa2-row-t">{marksLine(last.marks)}</span>
            </div>
          </>
        ) : (
          <div className="oa2-row">
            <span className="oa2-row-t">Nothing yet. It fills in when a show ends.</span>
          </div>
        )}
      </div>
      <button type="button" className="oa-btn sm oa2-open" onClick={() => void open('marks')} {...tip('Open marks.txt in the default editor: one line a mark, with the local time and the show time')}>
        Open marks.txt
      </button>
    </div>
  );
}

/** What is next for a page on one line: `text` shortens when it is long, `time` after it never does, and `full` is the hover. */
interface Next {
  text: string;
  time?: string;
  full: string;
}

const nextOnly = (text: string): Next => ({ text, full: text });

/** The Live card's line. A broadcast an hour past its time is no longer next; a late one keeps its time and the hover says it is late. */
function nextBroadcast(status: LiveStatus | null, now: number): Next {
  const at = status?.state === 'scheduled' ? status.scheduledAt : null;
  const view = at === null ? 'gone' : scheduleView(at, now);
  if (at === null || view === 'gone') return { text: 'No broadcast scheduled', full: 'No broadcast scheduled on YouTube' };
  const text = `Next: ${clockText(at)} on YouTube`;
  return { text, full: view === 'late' ? `Starting late on YouTube (scheduled ${clockText(at)})` : text };
}

/** One Get ready card: the page's name, what is next for it, then the lights its button sets, with the button when the home app has the preset. */
function ReadyCard({ mode, icon, next, onHold, className }: { mode: PageMode; icon: ReactNode; next: Next; onHold: (m: PageMode) => void; className: string }) {
  const studio = useHome((s) => s.studio);
  const readWord = useHome((s) => s.readWord);
  const readDone = useHome((s) => s.readDone);
  const applying = useHome((s) => s.applying);
  const preset = findPreset(studio?.presets, mode);
  const may = canChange({ studio, readWord, readDone });
  const name = PRESET_NAME[mode];
  const label = MODE_LABEL[mode];
  // "Not set up" is only said once the home app has listed its presets without this one.
  const lights = preset ? preset.label : studio ? 'not set up' : 'not known';
  const why = preset
    ? `Sets the lights to ${preset.label}.`
    : studio
      ? `Needs a home app preset named ${name}.`
      : homeView({ studio, readWord, readDone }) === 'absent'
        ? 'No home app gives the wall its lights presets.'
        : 'The home app has not answered, so its lights presets are not known.';
  return (
    <section className={`panel oa2-b oa2-ready ${className}`} aria-label={`Get ready for ${label}`}>
      <Head label={label === 'Live' ? 'Live on StreamYard' : label} icon={icon} />
      <div className="oa2-ready-next" {...tip(next.full)}>
        {/* The comma belongs to the text, so a shortened title reads "Title… 10:14 AM". */}
        <span className="oa2-ready-text">{next.time === undefined ? next.text : `${next.text},`}</span>
        {next.time !== undefined && <span className="oa2-ready-time"> {next.time}</span>}
      </div>
      <div className="oa2-ready-foot">
        <span className="oa2-ready-does" {...tip(why)}>
          Lights: {lights}
        </span>
        {preset && (
          <button
            type="button"
            className="oa-btn cy oa2-ready-go"
            aria-disabled={!may}
            aria-busy={applying === preset.id || undefined}
            onClick={
              may
                ? () => {
                    onHold(mode);
                    void useHome.getState().applyPreset(preset.id);
                  }
                : undefined
            }
            {...tip(may ? `Set the lights to ${preset.label} and hold the ${label} page until you click Auto` : 'The home app is not answering, so the lights cannot be set from here')}
          >
            Get ready
          </button>
        )}
      </div>
    </section>
  );
}

function Row({ ok, children, action }: { ok: boolean; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={`oa2-row${ok ? ' ok' : ''}`}>
      {ok ? <IconCheck size={20} aria-hidden="true" /> : <IconCircleDashed size={20} aria-hidden="true" />}
      <span className="oa2-row-t">{children}</span>
      {action}
    </div>
  );
}

/** Key lights and the lights preset: the two checks the wall can answer. The prompter and Do not disturb rows are not drawn. */
function Checklist({ onHold }: { onHold: (m: PageMode) => void }) {
  const left = useKeyLights((s) => s.left);
  const right = useKeyLights((s) => s.right);
  const status = useKeyLights((s) => s.status);
  const snap: Snapshot = { status, left, right };
  const studio = useHome((s) => s.studio);
  const readWord = useHome((s) => s.readWord);
  const readDone = useHome((s) => s.readDone);
  const may = canChange({ studio, readWord, readDone });
  const keys = summaryLine(snap);
  const keysOk = viewOf(snap) === 'live' && anyOn(snap);
  const active = studio?.presets.find((p) => p.active) ?? null;
  const onair = findPreset(studio?.presets, 'live');
  const showBtn = !active && onair !== undefined;
  return (
    <div className="oa2-b oa2-checklist" role="group" aria-label="Checklist">
      <Head label="Checklist" />
      <div className="oa2-rows">
        <Row ok={keysOk}>
          <span {...tip(keys.text)}>{keys.text}</span>
        </Row>
        <Row
          ok={active !== null}
          action={
            showBtn ? (
              <button
                type="button"
                className="oa-btn sm"
                aria-disabled={!may}
                onClick={
                  may
                    ? () => {
                        onHold('live');
                        void useHome.getState().applyPreset(onair.id);
                      }
                    : undefined
                }
                {...tip(may ? `Set the lights to ${onair.label} and hold the Live page until you click Auto` : 'The home app is not answering, so the lights cannot be set from here')}
              >
                {onair.label}
              </button>
            ) : undefined
          }
        >
          {!studio ? 'Lights preset: not known' : `Lights preset: ${active ? active.label : 'none'}`}
        </Row>
      </div>
    </div>
  );
}

/**
 * The page for nothing on air: the show timer idle, the last time on air, three Get ready cards,
 * the notes, the checklist and the studio lights. The cards are short so the notes under them show five lines.
 */
export function IdlePage({ now, last, onHold }: { now: number; last: LastOnAir | null; onHold: (m: PageMode) => void }) {
  const status = useYtLive((s) => s.status);
  const meeting = useNextMeeting().joinable;
  useRecorderSync();
  const recorderOpen = useRecorder((s) => s.open);
  const recorder = recorderOpen === null ? 'Recorder not known' : recorderOpen ? 'Recorder open' : 'Recorder not open';
  const recNext = nextOnly(recorder);
  const liveNext = nextBroadcast(status, now);
  const meetAt = meeting ? clockText(Date.parse(meeting.start)) : '';
  const meetNext: Next = meeting ? { text: meeting.title, time: meetAt, full: `Next: ${meeting.title}, ${meetAt}` } : nextOnly('No meeting with a join link');
  return (
    <>
      <IdleTimer now={now} />
      <LastTime last={last} now={now} />
      <ReadyCard mode="live" icon={<IconBroadcast size={20} aria-hidden="true" />} next={liveNext} onHold={onHold} className="oa2-ready-1" />
      <ReadyCard mode="rec" icon={<IconPlayerRecordFilled size={20} aria-hidden="true" />} next={recNext} onHold={onHold} className="oa2-ready-2" />
      <ReadyCard mode="meet" icon={<IconPresentation size={20} aria-hidden="true" />} next={meetNext} onHold={onHold} className="oa2-ready-3" />
      <NotesCard title="Next show notes" icon={<IconNotes size={20} aria-hidden="true" />} className="oa2-idlenotes" />
      <Checklist onHold={onHold} />
      <div className="oa2-b oa2-lights-idle">
        <StudioBlock />
      </div>
    </>
  );
}
