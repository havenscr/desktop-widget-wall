import { IconArrowsMaximize, IconArrowsMinimize, IconChevronLeft, IconExternalLink, IconMessage } from '@tabler/icons-react';
import { useEffect, useRef, useState } from 'react';
import { openBriefItem, readThread, type BriefItem, type ThreadOut } from '../bridge/meetBrief';
import { tip } from '../ui/HoverTip';
import { NOT_CHECKED } from './briefModel';

/** `Nov 20, 1:51 PM`; empty for no date. */
export function msgWhen(when: string | null): string {
  if (!when) return '';
  const t = Date.parse(when);
  return Number.isNaN(t) ? '' : new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** The first two lines' worth of a message for the list. */
export function previewOf(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 160);
}

/** Who is in the thread, for the header, full display names (the header clips): `Dana Example and you`, `3 people and you`. */
export function whoLine(t: ThreadOut): string {
  const names = [...new Set(t.messages.filter((m) => !m.me).map((m) => m.from.trim()).filter(Boolean))];
  const you = t.messages.some((m) => m.me);
  const them = names.length > 2 ? `${names.length} people` : names.join(names.length === 2 ? ' and ' : '');
  if (!them) return you ? 'you' : '';
  return you ? (names.length === 2 ? `${names.join(', ')} and you` : `${them} and you`) : them;
}

type Read = { kind: 'wait' } | { kind: 'ok'; t: ThreadOut } | { kind: 'none' };

/**
 * The whole thread, read once when it opens: the messages newest first at the left, the one picked at the right in full
 * (plain text, line breaks kept). Wide covers the hero. When the thread cannot be read (an older helper says 404, or any
 * failure) the item's preview shows, as before.
 */
export function ThreadReader({ briefKey, item, thread, wide, onWide, onBack, onAsk }: { briefKey: string; item: BriefItem; thread: string | null; wide: boolean; onWide: () => void; onBack: () => void; onAsk: (subject: string) => void }) {
  const [read, setRead] = useState<Read>(thread ? { kind: 'wait' } : { kind: 'none' });
  const [pick, setPick] = useState<number | null>(null);
  const [fail, setFail] = useState(false);
  // The action key is renewed on every meeting read; a renewed key for the same meeting never reads the thread again.
  const keyRef = useRef(briefKey);
  keyRef.current = briefKey;
  useEffect(() => {
    if (!thread) return;
    let dead = false;
    readThread(keyRef.current, thread).then(
      (t) => !dead && setRead(t.messages.length > 0 ? { kind: 'ok', t } : { kind: 'none' }),
      () => !dead && setRead({ kind: 'none' }),
    );
    return () => {
      dead = true;
    };
  }, [thread]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onBack();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [onBack]);
  const open = () => {
    if (!item.openKey) return;
    setFail(false);
    openBriefItem(item.openKey).catch(() => setFail(true));
  };
  const t = read.kind === 'ok' ? read.t : null;
  const subject = t?.subject || item.title;
  const n = t ? t.messages.length : (item.messages ?? 0);
  const sub = [n > 0 ? `${n} ${n === 1 ? 'message' : 'messages'}` : null, t ? whoLine(t) : item.who].filter(Boolean).join(' · ');
  const i = t ? Math.min(pick ?? t.messages.length - 1, t.messages.length - 1) : 0;
  const msg = t ? t.messages[i] : null;
  return (
    <div className="mb-reader-wrap">
      <div className="meet-isl-hd mb-hd">
        <button type="button" className="meet-btn mb-back" onClick={onBack} {...tip('Back to the brief (Escape)')}>
          <IconChevronLeft size={18} aria-hidden="true" />
          Brief
        </button>
        <span className="meet-brief-strip ellipsis" {...tip(subject)}>
          {subject}
          {sub && <span className="meet-brief-dim">{` · ${sub}`}</span>}
        </span>
        {item.unverifiedSender && <span className="meet-brief-tag mb-hd-tag">{NOT_CHECKED}</span>}
        <span className="mb-hd-r">
          <button type="button" className="meet-btn" onClick={onWide} aria-pressed={wide} {...tip(wide ? 'Back to the card size' : 'Widen over the meeting')}>
            {wide ? <IconArrowsMinimize size={16} aria-hidden="true" /> : <IconArrowsMaximize size={16} aria-hidden="true" />}
            {wide ? 'Narrow' : 'Wide'}
          </button>
          <button type="button" className="meet-btn" onClick={() => onAsk(subject)} {...tip('Ask about this thread in the Ask panel')}>
            <IconMessage size={16} aria-hidden="true" />
            Ask about this thread
          </button>
          {item.openKey && (
            <button type="button" className="meet-btn cy" onClick={open} {...tip('Open it in Outlook')}>
              <IconExternalLink size={16} aria-hidden="true" />
              Outlook
            </button>
          )}
        </span>
      </div>
      {fail && <span className="meet-notice meet-xs">Could not open it</span>}
      {t && msg ? (
        <div className="mb-reader">
          <div className="mb-rlist" role="listbox" aria-label="Messages, newest first">
            {t.messages
              .map((m, k) => ({ m, k }))
              .reverse()
              .map(({ m, k }) => (
                <button key={k} type="button" role="option" aria-selected={k === i} className="mb-rl" data-on={k === i ? 'true' : undefined} onClick={() => setPick(k)}>
                  <span className="mb-rl-a">
                    <span className="ellipsis" data-me={m.me ? 'true' : undefined}>
                      {m.me ? 'You' : m.from}
                    </span>
                    {m.unverified && <span className="meet-brief-tag">{NOT_CHECKED}</span>}
                    <span className="mb-rl-d">{msgWhen(m.when)}</span>
                  </span>
                  <span className="mb-rl-p">{previewOf(m.text)}</span>
                </button>
              ))}
          </div>
          <div className="mb-rmsg">
            <div className="mb-mh">
              <b>{msg.me ? 'You' : msg.from}</b>
              {msg.unverified && <span className="meet-brief-tag">{NOT_CHECKED}</span>}
              <span>{msgWhen(msg.when)}</span>
            </div>
            <div className="mb-txt">{msg.text}</div>
            <div className="mb-earlier">Quoted history and signatures are hidden; each message shows only what it adds.{i > 0 ? ' Older messages are in the list on the left.' : ''}</div>
          </div>
        </div>
      ) : (
        <div className="mb-rmsg mb-rfallback" aria-busy={read.kind === 'wait'}>
          {read.kind === 'wait' ? <div className="mb-quiet">Reading the thread...</div> : item.preview && <div className="mb-txt">{item.preview}</div>}
          {read.kind === 'none' && item.actions.length > 0 && (
            <ul className="meet-brief-acts">
              {item.actions.map((a, k) => (
                <li key={`${a}-${k}`}>{a}</li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
