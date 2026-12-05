import { IconArrowBackUp, IconClock, IconMessageCircle, IconStarFilled } from '@tabler/icons-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { tip } from '../../ui/HoverTip';
import { chatStale, scheduleView, statusStale, type LiveChat, type LiveMessage } from '../ytlive';
import { useYtLive } from '../ytliveStore';
import { youtube } from '../../music/youtube';
import { ChannelLine, ChannelPicker } from './ChannelField';
import { ReplyBar } from './ReplyBar';
import { Head } from './Tiles';
import { clockText } from './time';
import { useYtPost } from './ytpostStore';

type View = 'reading' | 'signed-out-card' | 'nochannel' | 'refused' | 'unread' | 'none' | 'scheduled' | 'chatoff' | 'live';

/** The plain reason a status read failed, one true sentence for each of the native side's fixed words. */
export function unreadText(word: string): string {
  const head = 'Could not check for a broadcast: ';
  if (word === 'sign in again' || word === 'signed-out') return `${head}signed out of YouTube.`;
  if (word === 'quota' || word === 'quota-all') return `${head}today's YouTube reads are used up.`;
  if (word === 'down') return `${head}no network.`;
  if (word === 'answered-error') return `${head}YouTube answered with an error.`;
  if (word === 'refused' || word === 'setup broken') return `${head}YouTube refused the read; check the channel's API access in Tools.`;
  if (word === 'busy') return `${head}YouTube asked the wall to slow down; trying again in a minute.`;
  return `${head}the wall could not run the check.`;
}

/** The Check again button, or a plain note in its place once today's extra checks are used up. */
function CheckAgain({ used, onClick, small }: { used: boolean; onClick: () => void; small?: boolean }) {
  const cls = small ? 'oa-btn sm' : 'oa-btn cy';
  if (used) {
    return (
      <button type="button" className={cls} disabled {...tip("Today's extra checks are used up. The wall still checks every minute.")}>
        Extra checks used up
      </button>
    );
  }
  return (
    <button type="button" className={cls} onClick={onClick} {...tip('Ask YouTube again now')}>
      Check again
    </button>
  );
}

function readAgo(readAt: number | null, now: number): string {
  if (readAt === null) return 'YouTube';
  const s = Math.max(0, Math.round((now - readAt) / 1000));
  return `YouTube · read ${s < 60 ? `${s} s` : `${Math.floor(s / 60)} min`} ago`;
}

const graphemes = (text: string): string[] =>
  typeof Intl !== 'undefined' && 'Segmenter' in Intl
    ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((p) => p.segment)
    : Array.from(text);

/** The letter and colour of the tile shown when a picture is missing or fails: the first letter or digit of the handle (a whole grapheme, so a flag or joined emoji is never cut), and a hue taken from the whole handle. */
export function avatarTile(name: string): { letter: string; hue: number } {
  const parts = graphemes(name.replace(/^@/, ''));
  const letter = (parts.find((c) => /[\p{L}\p{N}]/u.test(c)) ?? parts[0] ?? '?').toUpperCase();
  let h = 0;
  for (const c of name) h = (h * 31 + (c.codePointAt(0) ?? 0)) % 360;
  return { letter, hue: h };
}

/** A round 40 px picture that fades in when it has loaded; a missing or broken one is a round tile with the handle's first letter. The picture's state lives in a child keyed by its address, so a new address always starts at waiting. */
export function Avatar({ name, src }: { name: string; src: string | null | undefined }) {
  const tile = avatarTile(name);
  const letter = (
    <span className="oa2-cm-av oa2-cm-tile" aria-hidden="true" style={{ background: `hsl(${tile.hue} 45% 32%)` }}>
      {tile.letter}
    </span>
  );
  if (!src) return letter;
  return <AvatarImage key={src} src={src} fallback={letter} />;
}

function AvatarImage({ src, fallback }: { src: string; fallback: ReactNode }) {
  const [state, setState] = useState<'wait' | 'ok' | 'bad'>('wait');
  const img = useRef<HTMLImageElement | null>(null);
  // A cached picture can finish before React attaches onLoad; catch it here.
  useLayoutEffect(() => {
    const el = img.current;
    if (el && el.complete && el.naturalWidth > 0) setState('ok');
  }, []);
  if (state === 'bad') return fallback;
  return (
    <span className="oa2-cm-av" aria-hidden="true">
      <img ref={img} src={src} alt="" width={40} height={40} decoding="async" loading="lazy" referrerPolicy="no-referrer" data-loaded={state === 'ok' ? 'true' : 'false'} onLoad={() => setState('ok')} onError={() => setState('bad')} />
    </span>
  );
}

/** Rows keep their place while the pointer is on the list; newest at the bottom. The list scrolls and stays on the newest row unless the viewer scrolled up; while rows are hidden above, the top edge fades (never a hard cut), so a row taller than the list is readable in full by scrolling. Long handles and long unbroken text wrap in full. */
function Rows({ messages, dim, replyId, canReply }: { messages: LiveMessage[]; dim: boolean; replyId: string | null; canReply: boolean }) {
  const list = useRef<HTMLDivElement | null>(null);
  const pinned = useRef(true);
  const [over, setOver] = useState(false);
  const [held, setHeld] = useState<LiveMessage[] | null>(null);
  const replying = replyId !== null;
  // While a reply is open the list also stays put, so the comment being answered does not move.
  const shown = (over || replying) && held ? held : messages;
  useLayoutEffect(() => {
    if (replying) setHeld(messages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [replying]);
  const mark = () => {
    const el = list.current;
    if (!el) return;
    el.toggleAttribute('data-above', el.scrollTop > 0.5);
  };
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    if (pinned.current) el.scrollTop = el.scrollHeight;
    mark();
  });
  // Fonts and the card's own size settle after the first paint; keep the newest row in view while pinned.
  useEffect(() => {
    const el = list.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (pinned.current) el.scrollTop = el.scrollHeight;
      mark();
    });
    ro.observe(el);
    for (const row of el.children) ro.observe(row);
    return () => ro.disconnect();
  }, [shown]);
  return (
    <div
      ref={list}
      className="oa2-cms"
      aria-label="Comments"
      role="log"
      data-dim={dim ? 'true' : 'false'}
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.clientHeight - el.scrollTop < 2;
        mark();
      }}
      onPointerEnter={() => {
        setHeld(messages);
        setOver(true);
      }}
      onPointerLeave={() => setOver(false)}
    >
      {shown.map((m) => (
        <div key={m.id} className="oa2-cm" data-super={m.superChat ? 'true' : undefined} data-replying={m.id === replyId ? 'true' : undefined} {...tip(`${m.name}: ${m.text}${m.superChat ? ` (Super Chat ${m.superChat})` : ''}`)}>
          <Avatar name={m.name} src={m.avatar} />
          <div className="oa2-cm-b">
            <span className="oa2-cm-n">{m.name}</span>
            {m.superChat && (
              <span className="oa2-cm-sc">
                <IconStarFilled size={14} aria-hidden="true" />
                {m.superChat}
              </span>
            )}
            <span className="oa2-cm-t">{m.text}</span>
          </div>
          {canReply && (
            <button type="button" className="oa2-cm-reply" aria-label={`Reply to ${m.name}`} data-reply-id={m.id} onClick={() => useYtPost.getState().open({ id: m.id, name: m.name })}>
              <IconArrowBackUp size={20} aria-hidden="true" />
              Reply
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function Quiet({ icon, line, button }: { icon: React.ReactNode; line: string; button?: React.ReactNode }) {
  return (
    <div className="oa2-cq">
      {icon}
      <span className="oa2-cq-t" role="status">
        {line}
      </span>
      {button}
    </div>
  );
}

function pick(channelSet: boolean | null, state: string | null, chat: LiveChat | null, chatOn: boolean, word: string | null, stale: boolean): View {
  if (state === null) return 'reading';
  if (state === 'signed-out') return 'signed-out-card';
  if (state === 'not-set-up' || channelSet === false) return 'nochannel';
  // A failed last read never reads as "no broadcast": the card says why and offers a fresh read.
  if (word !== null && (state === 'none' || (state === 'scheduled' && stale))) return 'unread';
  if (state === 'none') return 'none';
  if (state === 'scheduled') return 'scheduled';
  if (!chatOn) return 'chatoff';
  if (chat && chat.state === 'off' && chat.word !== null) return 'refused';
  return 'live';
}

/**
 * The compose bar under the list. A stale, ended or quota chat hides it only while it sits idle and empty in new-comment mode; a held
 * send, an open reply, typed text or an error line keeps it (and Undo) up. It reads the post state itself so the card does not redraw on every phase change.
 */
function BarSlot({ dim }: { dim: boolean }) {
  const busy = useYtPost((s) => s.phase !== 'compose' || s.target !== null || s.error !== null || s.text.trim() !== '');
  return !dim || busy ? <ReplyBar /> : null;
}

/**
 * The comments card: the read-only YouTube chat while a show is live, and one quiet solid card with one line and one button when
 * it cannot be read (no channel, signed out, refused). The channel field lives here, not in Tools. Chat text is shown from memory
 * and never written anywhere.
 */
export function Comments({ now, style, action }: { now: number; style?: React.CSSProperties; action?: React.ReactNode }) {
  const channel = useYtLive((s) => s.channel);
  const status = useYtLive((s) => s.status);
  const chat = useYtLive((s) => s.chat);
  const readStatus = useYtLive((s) => s.readStatus);
  const readChat = useYtLive((s) => s.readChat);
  const [editing, setEditing] = useState(false);
  const replyId = useYtPost((s) => s.target?.id ?? null);
  // Leaving the card cancels a held post and drops the draft.
  useEffect(() => () => useYtPost.getState().close(), []);
  // A show more than an hour past its scheduled time reads as no broadcast, as the native late window does.
  const gone = status?.state === 'scheduled' && status.scheduledAt !== null && scheduleView(status.scheduledAt, now) === 'gone';
  const view = pick(channel === null ? null : channel.set, gone ? 'none' : (status?.state ?? null), chat, status?.chat === true, status?.word ?? null, status !== null && statusStale(status, now));
  const noShow = view !== 'live';
  const named = channel?.set === true;

  let body: React.ReactNode;
  let right: string | undefined;
  if (view === 'reading') {
    body = <Quiet icon={<IconClock size={22} aria-hidden="true" />} line="Reading YouTube" />;
  } else if (view === 'nochannel') {
    body = (
      <Quiet
        icon={<IconMessageCircle size={22} aria-hidden="true" />}
        line="Name your YouTube channel to show its comments here."
        button={
          <ChannelPicker label="Name channel" className="oa-btn cy" tipText="Pick the channel your shows go out on" open={editing} setOpen={setEditing} below />
        }
      />
    );
  } else if (view === 'signed-out-card') {
    body = (
      <Quiet
        icon={<IconMessageCircle size={22} aria-hidden="true" />}
        line="Sign in to YouTube to show comments here."
        button={
          <button type="button" className="oa-btn cy" onClick={() => void youtube.signIn().then(() => readStatus(true), () => {})} {...tip('Opens the YouTube sign-in for reading comments. Replying uses its own sign-ins in Tools.')}>
            Sign in
          </button>
        }
      />
    );
  } else if (view === 'refused') {
    body = (
      <Quiet
        icon={<IconMessageCircle size={22} aria-hidden="true" />}
        line="YouTube would not let the wall read this chat."
        button={
          <button type="button" className="oa-btn cy" onClick={() => void readChat()} {...tip('Ask YouTube again')}>
            Check again
          </button>
        }
      />
    );
  } else if (view === 'unread') {
    body = (
      <Quiet
        icon={<IconMessageCircle size={22} aria-hidden="true" />}
        line={unreadText(status?.word ?? '')}
        button={<CheckAgain used={status?.freshUsedUp === true} onClick={() => void readStatus(true).then(readChat)} />}
      />
    );
  } else if (view === 'none') {
    body = (
      <Quiet
        icon={<IconMessageCircle size={22} aria-hidden="true" />}
        line="No YouTube broadcast found. Comments show here when one goes live."
        button={<CheckAgain used={status?.freshUsedUp === true} onClick={() => void readStatus(true).then(readChat)} />}
      />
    );
  } else if (view === 'scheduled') {
    const at = status?.scheduledAt ?? null;
    const late = at !== null && scheduleView(at, now) === 'late';
    const when = at === null ? '' : late ? ` Starting late (scheduled ${clockText(at)}).` : ` Scheduled for ${clockText(at)} on YouTube.`;
    // Past its start time, Check again looks for the live broadcast at once (the native side finds on it).
    body = (
      <Quiet
        icon={<IconClock size={22} aria-hidden="true" />}
        line={`Chat opens with the broadcast.${when} Comments show here once it is live.`}
        button={late ? <CheckAgain used={status?.freshUsedUp === true} onClick={() => void readStatus(true).then(readChat)} /> : undefined}
      />
    );
  } else if (view === 'chatoff') {
    body = <Quiet icon={<IconMessageCircle size={22} aria-hidden="true" />} line="Chat is off for this broadcast" />;
  } else {
    const messages = chat?.messages ?? [];
    const stale = chat !== null && chatStale(chat, now);
    const quota = chat?.state === 'quota';
    const ended = chat?.state === 'ended';
    const dim = stale || quota || ended;
    right = quota && chat?.stoppedAt != null ? `YouTube · stopped ${clockText(chat.stoppedAt)}` : stale && chat?.readAt != null ? `YouTube · last read ${clockText(chat.readAt)}` : readAgo(chat?.readAt ?? null, now);
    let foot = 'YouTube only, read every 10 seconds.';
    let amber = false;
    if (quota) {
      foot = `Today's YouTube reads are used up. Comments stopped here${chat?.stoppedAt != null ? ` at ${clockText(chat.stoppedAt)}` : ''}.`;
      amber = true;
    } else if (ended) {
      foot = 'The broadcast ended. These are the last comments read.';
    } else if (stale && chat?.readAt != null) {
      const min = Math.max(1, Math.round((now - chat.readAt) / 60_000));
      foot = `YouTube has not answered for ${min} min. These are the last comments read.`;
      amber = true;
    }
    body = (
      <>
        {chat === null ? (
          <div className="oa2-cms oa2-cms-empty">Reading the chat</div>
        ) : messages.length === 0 && !dim ? (
          <div className="oa2-cms oa2-cms-empty">No comments yet. They show here within about 10 seconds of being posted.</div>
        ) : (
          <Rows messages={messages} dim={dim} replyId={replyId} canReply={!dim} />
        )}
        {(dim || replyId === null) && (
          <div className="oa2-cfoot">
            <span className={`oa2-fine${amber ? ' amber' : ''}`} role="status">
              {foot}
            </span>
            {stale && !quota && <CheckAgain small used={status?.freshUsedUp === true} onClick={() => void useYtLive.getState().readStatus(true).then(readChat)} />}
          </div>
        )}
        <BarSlot dim={dim} />
      </>
    );
  }
  const showLine = noShow && named && view !== 'signed-out-card' && view !== 'reading';
  return (
    <section className="panel oa2-b oa2-comments" data-view={view} aria-label="Comments" style={style}>
      <Head label="Comments" right={right} icon={<IconMessageCircle size={20} aria-hidden="true" />} action={action} />
      {body}
      {showLine && <ChannelLine title={channel?.title ?? null} open={editing} setOpen={setEditing} />}
    </section>
  );
}
