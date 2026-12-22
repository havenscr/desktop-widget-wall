import { useConnected } from '../settings/connections';
import { IconAddressBook, IconAlertTriangle, IconBrandTeams, IconCalendar, IconChevronLeft, IconMail, IconMessage, IconMicrophone, IconX, type Icon } from '@tabler/icons-react';
import { AskTaskSlot } from './AskTaskCard';
import { followUpsTabLabel } from '../meet/FollowUps';
import { usePendingCount } from '../meet/followupsStore';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AskSource, AskSourceKind } from '../bridge/ask';
import { MAX_Q } from '../meet/askModel';
import { tip } from '../ui/HoverTip';
import { kindLine, MAX_ROWS, msToMidnight, PLACEHOLDER, searchingLine, UNVERIFIED } from './model';
import { useAskStore, type AskEntry, type MeetView } from './store';

const ICONS: Record<AskSourceKind, Icon> = { mail: IconMail, chat: IconBrandTeams, calendar: IconCalendar, notes: IconMicrophone, crm: IconAddressBook };

function Unverified() {
  return (
    <span className="ask-unv" {...tip('The sender could not be verified')}>
      <IconAlertTriangle size={18} stroke={1.8} aria-hidden="true" />
      {UNVERIFIED}
    </span>
  );
}

/** One source. An unverified row takes two lines, the title whole on the first, so the row that most needs reading is never
 * cut short; every other row is one line. */
function SourceRow({ s, onOpen }: { s: AskSource; onOpen: () => void }) {
  const I = ICONS[s.kind] ?? IconMail;
  return (
    <button type="button" className="ask-src" data-two={s.unverified ? 'true' : undefined} onClick={onOpen} {...tip('Show a short preview')}>
      <I size={20} stroke={1.8} aria-hidden="true" />
      <span className={s.unverified ? 'ask-src-t' : 'ask-src-t ellipsis'}>{s.title}</span>
      <span className="ask-src-k">
        {s.unverified && <Unverified />}
        <span className="ellipsis">{kindLine(s)}</span>
      </span>
    </button>
  );
}

function Preview({ s, onBack }: { s: AskSource; onBack: () => void }) {
  const I = ICONS[s.kind] ?? IconMail;
  return (
    <div className="ask-prev">
      <button type="button" className="meet-btn" onClick={onBack} {...tip('Back to the chat (Escape)')}>
        <IconChevronLeft size={20} aria-hidden="true" />
        Back
      </button>
      <div className="ask-prev-t">
        <I size={22} stroke={1.8} aria-hidden="true" />
        <span>{s.title}</span>
      </div>
      <div className="ask-prev-k">
        {s.unverified && <Unverified />}
        <span>{[s.who, kindLine(s)].filter(Boolean).join(' · ')}</span>
      </div>
      <div className="ask-prev-b">{s.preview || 'No preview'}</div>
    </div>
  );
}

function Entry({ e, newest, now, onCancel, onOpen }: { e: AskEntry; newest: boolean; now: number; onCancel: () => void; onOpen: (index: number) => void }) {
  return (
    <>
      <div className="ask-q">{e.q}</div>
      {e.phase === 'asking' && (
        <div className="ask-wait">
          <span className="meet-dimline">{searchingLine((now - e.at) / 1000)}</span>
          <button type="button" className="ask-x" onClick={onCancel} aria-label="Stop" {...tip('Stop')}>
            <IconX size={16} stroke={2} aria-hidden="true" />
          </button>
        </div>
      )}
      {e.phase === 'error' && <div className="meet-notice ask-err">{e.word}</div>}
      {e.phase === 'done' && (
        <>
          {e.s ? (
            <div className="ask-s" data-old={newest ? undefined : 'true'}>
              <div className="ask-sh">{e.s.headline}</div>
              {e.s.sections.map((sec, i) => (
                <div key={`${sec.title}-${i}`} className="ask-ssec">
                  <div className="ask-st">{sec.title}</div>
                  <ul>
                    {sec.items.map((it, k) => (
                      <li key={`${it}-${k}`}>{it}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <div className="ask-a" data-old={newest ? undefined : 'true'}>
              {e.a}
            </div>
          )}
          {e.s?.task && <AskTaskSlot answerId={`a${e.id}`} task={e.s.task} />}
          {newest && e.sources.length > 0 && (
            <div className="ask-srcs">
              {e.sources.slice(0, MAX_ROWS).map((s, i) => (
                <SourceRow key={i} s={s} onOpen={() => onOpen(i)} />
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}

/**
 * The chat: one thread for the whole app (question bubbles at the right, plain answers at the left, up to three source rows
 * under the newest answer), Clear at the top right and the "Ask anything" field at the bottom. A source row opens a short
 * preview inside the panel; Back or Escape returns. Every string is a React text node: no markup, no link.
 */
export function AskChat({ head, meetingKey }: { head: ReactNode; meetingKey: string | null }) {
  const thread = useAskStore((s) => s.thread);
  const preview = useAskStore((s) => s.preview);
  const send = useAskStore((s) => s.send);
  const cancel = useAskStore((s) => s.cancel);
  const clear = useAskStore((s) => s.clear);
  const openPreview = useAskStore((s) => s.openPreview);
  const closePreview = useAskStore((s) => s.closePreview);
  const text = useAskStore((s) => s.typed);
  const setText = useAskStore((s) => s.setTyped);
  const [now, setNow] = useState(() => Date.now());
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // A prefilled question (Ask about this thread) lands in the field for the owner to send; it is never sent on its own.
  const draft = useAskStore((s) => s.draft);
  const setDraft = useAskStore((s) => s.setDraft);
  useEffect(() => {
    if (draft === null) return;
    setText(draft);
    setDraft(null);
    field.current?.focus();
  }, [draft, setDraft, setText]);
  const backTo = useRef<number | null>(null);
  const asking = thread.some((e) => e.phase === 'asking');

  useEffect(() => {
    if (!asking) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [asking]);

  // The newest turn stays in view, read from its question down: a long answer shows its headline first, a short one sits at the
  // bottom (the browser clamps the scroll).
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const last = el.lastElementChild;
    el.scrollTop = last ? el.scrollTop + last.getBoundingClientRect().top - el.getBoundingClientRect().top : el.scrollHeight;
  }, [thread, preview]);

  const lastDone = [...thread].reverse().find((e) => e.phase === 'done');
  const shown = preview && lastDone && lastDone.id === preview.id && lastDone.phase === 'done' ? (lastDone.sources[preview.index] ?? null) : null;

  // Back (or Escape) from a preview returns focus to the row it came from.
  const back = () => {
    backTo.current = preview?.index ?? null;
    closePreview();
  };
  useEffect(() => {
    if (shown || backTo.current === null) return;
    const row = list.current?.querySelectorAll<HTMLButtonElement>('.ask-src')[backTo.current];
    backTo.current = null;
    row?.focus();
  }, [shown]);

  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        back();
      }
    };
    // Capture, so Back runs before the panel's own Escape (which closes it) whatever order they were added in.
    document.addEventListener('keydown', key, true);
    return () => document.removeEventListener('keydown', key, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown]);

  return (
    <div className="ask-chat">
      <div className="ask-hd">
        {head}
        {thread.length > 0 && (
          <button type="button" className="ask-clear" onClick={clear} {...tip('Forget this chat')}>
            Clear
          </button>
        )}
      </div>
      {shown ? (
        <Preview s={shown} onBack={back} />
      ) : (
        <div className="ask-thread" ref={list} aria-live="polite">
          {thread.map((e) => (
            <Entry key={e.id} e={e} newest={e === lastDone} now={now} onCancel={cancel} onOpen={(i) => openPreview(e.id, i)} />
          ))}
        </div>
      )}
      <label className="meet-ask ask-in">
        <IconMessage size={20} aria-hidden="true" />
        <input
          ref={field}
          type="text"
          className="meet-ask-in"
          aria-label="Ask anything"
          autoComplete="off"
          spellCheck={false}
          maxLength={MAX_Q}
          value={text}
          placeholder={PLACEHOLDER}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (send(text, meetingKey)) setText('');
            } else if (e.key === 'Escape' && text) {
              e.preventDefault();
              setText('');
            }
          }}
        />
      </label>
    </div>
  );
}

/** The Meet panel's header switch: `Today · N` and `Ask`, the one showing pressed. */
export function PanelSwitch({ view, today, onToday, onAsk }: { view: MeetView; today: string; onToday: () => void; onAsk: () => void }) {
  const pending = usePendingCount();
  const briefSet = useConnected('brief');
  const tasksSet = useConnected('tasks');
  // A toggle swaps the header this switch sits in, so the new one takes focus back onto its pressed side.
  const pressed = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (useAskStore.getState().takeFocus('switch')) pressed.current?.focus();
  }, []);
  // With neither Ask nor Follow-ups there is nothing to switch to, so no lone pressed Today button shows.
  if (!briefSet && !tasksSet) return null;
  return (
    <span className="ask-tabs" role="group" aria-label="Right panel">
      <button type="button" ref={view === 'today' ? pressed : undefined} aria-pressed={view === 'today'} onClick={onToday}>
        {today}
      </button>
      {briefSet && <button type="button" ref={view === 'ask' ? pressed : undefined} aria-pressed={view === 'ask'} onClick={onAsk} {...tip('Ask anything about your mail, chats, calls, calendar and CRM')}>
        Ask
      </button>}
      {tasksSet && <button type="button" ref={view === 'followups' ? pressed : undefined} aria-pressed={view === 'followups'} onClick={() => useAskStore.getState().setMeetView('followups', 'switch')} {...tip('Suggested tasks from your calls, waiting for Add or Drop')}>
        {followUpsTabLabel(pending)}
      </button>}
    </span>
  );
}

/** Mount once (App.tsx): the thread is cleared at local midnight. */
export function useAskMidnight(): void {
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const arm = () => {
      t = setTimeout(() => {
        useAskStore.getState().checkDay();
        arm();
      }, msToMidnight(Date.now()) + 500);
    };
    arm();
    return () => clearTimeout(t);
  }, []);
}
