import { IconCheck, IconX } from '@tabler/icons-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { tip } from '../../ui/HoverTip';
import { POST_SLOTS, type PostSlot } from '../ytpost';
import { useYtLive } from '../ytliveStore';
import { avatarTile } from './Comments';
import { capLeft, errorLine, isNew, NEW_TARGET, left, mention, NOT_ALLOWED_HINT, SLOT_NAMES, UNDO_MS, useYtPost, WARN_LEFT, whyLine } from './ytpostStore';

/** How often the bar reads the accounts again while it is up. */
export const ACCOUNTS_REFRESH_MS = 60_000;

/** Each account's badge colour: Analytic Endeavors teal, Havens Consulting blue, and a warm copper for the personal channel. */
export const SLOT_FILL: Record<PostSlot, string> = {
  ae: '#007777',
  hc: '#204a95',
  personal: '#a8501f',
};

/** The round tile beside an account: the first letter of its channel title (the native status carries no picture) on its account colour. */
function Face({ name, slot }: { name: string; slot: PostSlot }) {
  const t = avatarTile(name);
  return (
    <span className="oa2-rb-av" aria-hidden="true" style={{ background: SLOT_FILL[slot] }}>
      {t.letter}
    </span>
  );
}

/**
 * The compose row at the foot of the comments card: who is being answered, the three accounts, the text box with its counter,
 * and, once Send is pressed, an undo bar that fills across the row for the 5 s native hold. Enter sends, Esc cancels (and undoes
 * a send still held).
 */
export function ReplyBar() {
  const s = useYtPost();
  const ownerTitle = useYtLive((x) => x.channel?.title ?? null);
  const box = useRef<HTMLInputElement | null>(null);
  const undoBtn = useRef<HTMLButtonElement | null>(null);
  const doneBox = useRef<HTMLDivElement | null>(null);
  const lastTarget = useRef<string | null>(null);
  // True while the bar holds focus (or placed it on the posted line); false once the user moved off it, so the close never steals it back.
  // Cleared only by a pointer press or a focus move outside the bar, never by a blur: Chromium blurs a focused node that unmounts.
  const ownsFocus = useRef(false);
  useEffect(() => {
    const away = (e: Event) => {
      const t = e.target as Element | null;
      if (t && t.closest && t.closest('.oa2-rb')) return;
      if (e.type === 'focusin' && (!t || t === document.body)) return;
      ownsFocus.current = false;
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('focusin', away, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('focusin', away, true);
    };
  }, []);
  // The comments card unmounts this bar the moment the reply closes, so the close effect below never runs there: hand focus to the
  // row's Reply button from the unmount itself, once the row has drawn it again.
  useEffect(
    () => () => {
      const id = lastTarget.current;
      if (!ownsFocus.current || id === null || useYtPost.getState().target !== null) return;
      ownsFocus.current = false;
      lastTarget.current = null;
      const row = Array.from(document.querySelectorAll<HTMLElement>('[data-reply-id]')).find((b) => b.dataset.replyId === id);
      const el = row ?? document.querySelector<HTMLElement>('.oa2-cms');
      if (el && !row) el.tabIndex = -1;
      el?.focus();
    },
    [],
  );
  // The bar is always up while live: load the accounts once when it first shows.
  useEffect(() => {
    void useYtPost.getState().loadAccounts();
  }, []);
  // A sign-in or sign-out in Tools shows here without a reload: read again when the window regains focus and once a minute.
  useEffect(() => {
    const again = () => void useYtPost.getState().loadAccounts();
    window.addEventListener('focus', again);
    const t = setInterval(again, ACCOUNTS_REFRESH_MS);
    return () => {
      window.removeEventListener('focus', again);
      clearInterval(t);
    };
  }, []);
  const whyId = useId();
  const [now, setNow] = useState(() => Date.now());
  const target = s.target ?? NEW_TARGET;
  const replying = !isNew(s.target);
  useEffect(() => {
    if (s.phase !== 'pending') return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, [s.phase, s.ticket]);
  const prevPhase = useRef(s.phase);
  useEffect(() => {
    const was = prevPhase.current;
    prevPhase.current = s.phase;
    // New-comment mode never grabs focus on its own, only when the box returns after an undo.
    // After a new comment posts, focus returns to the box, but only when focus was in the bar and the post was not a reply.
    const afterNewPost = was === 'posted' && lastTarget.current === null && ownsFocus.current;
    if (s.phase !== 'compose' || (!replying && was !== 'pending' && !afterNewPost)) return;
    const el = box.current;
    if (el) {
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(end, end);
    }
    // Focus once per comment, and again when the box returns after an undo.
  }, [target.id, s.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  // Focus follows the screen: Undo while a send is held, then the row's Reply button (or the list) once it posts or closes.
  useEffect(() => {
    if (s.phase === 'pending') {
      undoBtn.current?.focus();
      return;
    }
    const id = replying ? target.id : lastTarget.current;
    if (replying) lastTarget.current = target.id;
    if (!(s.phase === 'posted' || !replying) || id === null) return;
    if (!ownsFocus.current) return;
    // Posted: the row's Reply button is still hidden (display:none while replying), so focus waits on the status line and
    // moves to the button once the bar is back in new-comment mode and the button is back.
    if (replying) {
      doneBox.current?.focus();
      return;
    }
    ownsFocus.current = false;
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-reply-id]')).find((b) => b.dataset.replyId === id);
    const el = row ?? document.querySelector<HTMLElement>('.oa2-cms');
    if (el && !row) el.tabIndex = -1;
    el?.focus();
    lastTarget.current = null;
  }, [s.phase, target.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const accounts = s.accounts?.accounts ?? [];
  const slotName = s.slot ? (accounts.find((a) => a.slot === s.slot)?.channelTitle ?? SLOT_NAMES[s.slot]) : '';
  // The refused slot's channel against the channel the wall watches (the broadcast's owner); both must be known to show the hint.
  const refusedTitle = s.errorSlot ? (accounts.find((a) => a.slot === s.errorSlot)?.channelTitle ?? null) : null;
  const notOwner = refusedTitle !== null && ownerTitle !== null && refusedTitle !== ownerTitle;
  const room = left(s.text);
  const fresh = isNew(target);
  const bare = fresh ? false : s.text.trim() === mention(target.name).trim();
  const slotOn = s.slot !== null && accounts.find((a) => a.slot === s.slot)?.signedIn === true;
  const canSend = s.phase === 'compose' && slotOn && room >= 0 && !bare && s.text.trim() !== '';
  const ons = POST_SLOTS.filter((x) => accounts.find((a) => a.slot === x)?.signedIn === true);
  const firstOn = ons[0];
  const bucket = room <= 0 ? 'zero' : room <= WARN_LEFT ? 'warn' : 'ok';
  const cap = capLeft(s.used);
  // The tip on Send: why it is off, and the posts-left note once the daily cap is close.
  const sendTip = [!slotOn ? 'Pick an account first' : null, cap !== null ? `${cap} ${cap === 1 ? 'post' : 'posts'} left today` : null].filter(Boolean).join(' · ');
  const onFocusIn = () => {
    ownsFocus.current = true;
  };
  const onKey = (e: KeyboardEvent) => {
    // A held Enter must not fall through to Undo once focus has moved there.
    if (e.key === 'Enter' && e.repeat) {
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape') {
      // Nothing to cancel in an empty new-comment box: leave Esc to whatever else listens for it.
      if (!replying && s.phase === 'compose' && s.text === '') return;
      e.preventDefault();
      e.stopPropagation();
      if (s.phase === 'pending') void s.undo();
      else if (replying) s.close();
      else s.setText('');
    } else if (e.key === 'Enter' && e.target === box.current && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (canSend) void s.send();
    }
  };

  if (s.phase === 'posted') {
    return (
      <div className="oa2-rb" data-phase="posted" onKeyDown={onKey} onFocus={onFocusIn}>
        <div className="oa2-rb-done" tabIndex={-1} ref={doneBox}>
          <IconCheck size={22} aria-hidden="true" />
          <span role="status">Posted as {slotName}</span>
        </div>
      </div>
    );
  }
  const pending = s.phase === 'pending';
  const elapsed = Math.min(UNDO_MS, Math.max(0, now - s.sentAt));
  const secs = Math.max(1, Math.ceil((UNDO_MS - elapsed) / 1000));
  return (
    <div className="oa2-rb" data-phase={s.phase} onKeyDown={onKey} onFocus={onFocusIn}>
      {replying && (
        <div className="oa2-rb-top">
          <span className="oa2-rb-to">
            <span className="oa2-rb-lead">Replying to</span>
            <b>{target.name}</b>
          </span>
          <button type="button" className="oa2-rb-x" aria-label="Cancel reply" onClick={() => s.close()} {...tip('Cancel reply (Esc)')}>
            <IconX size={20} aria-hidden="true" />
          </button>
        </div>
      )}
      <span className="oa2-sr" role="status">
        {bucket === 'zero' ? '0 characters left' : bucket === 'warn' ? '20 characters left' : ''}
      </span>
      <div className="oa2-rb-chips" role="radiogroup" aria-label="Post as">
        {POST_SLOTS.map((slot: PostSlot) => {
          const a = accounts.find((x) => x.slot === slot);
          const on = a?.signedIn === true;
          const tab = on && (s.slot === slot || (s.slot === null && slot === firstOn));
          const label = on ? (a?.channelTitle ?? SLOT_NAMES[slot]) : SLOT_NAMES[slot];
          return (
            <button
              key={slot}
              type="button"
              role="radio"
              aria-checked={s.slot === slot}
              aria-disabled={!on || pending}
              tabIndex={tab ? 0 : -1}
              onKeyDown={(e) => {
                const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
                if (!dir || pending || ons.length === 0) return;
                e.preventDefault();
                const at = ons.indexOf(slot);
                const next = ons[((at < 0 ? (dir > 0 ? -1 : 0) : at) + dir + ons.length) % ons.length];
                s.pick(next);
                document.querySelector<HTMLElement>(`[data-chip="${next}"]`)?.focus();
              }}
              data-chip={slot}
              data-off={on ? undefined : 'true'}
              className="oa2-rb-chip"
              onClick={() => {
                if (on && !pending) s.pick(slot);
              }}
            >
              <Face name={label} slot={slot} />
              <span className="oa2-rb-cn">{label}</span>
              {!on && <span className="oa2-rb-si">Sign in in Tools</span>}
            </button>
          );
        })}
      </div>
      {pending ? (
        <div className="oa2-rb-undo" data-undo="true" style={{ ['--p' as string]: `${(elapsed / UNDO_MS) * 100}%` }}>
          <span className="oa2-rb-ut" role="status">
            {s.undoAsked ? (
              'Undoing'
            ) : (
              <>
                Posting as {slotName}
                <span aria-hidden="true"> in {secs} s.</span>
              </>
            )}
          </span>
          <button
            ref={undoBtn}
            type="button"
            className="oa-btn sm fill"
            aria-disabled={s.undoAsked || undefined}
            onClick={() => void s.undo()}
          >
            Undo
          </button>
        </div>
      ) : (
        <div className="oa2-rb-in">
          <div className="oa2-rb-field" data-over={room <= 0 ? 'true' : undefined}>
            <input
              ref={box}
              className="oa2-rb-text"
              type="text"
              aria-label={fresh ? 'New comment' : `Reply to ${target.name}`}
              value={s.text}
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => s.setText(e.target.value)}
            />
            {s.clipped && <span className="oa2-rb-max">200 max</span>}
            <span className="oa2-rb-ct" data-amber={room <= WARN_LEFT ? 'true' : undefined}>
              {room} left
            </span>
          </div>
          <button type="button" className="oa-btn cy oa2-rb-send" aria-disabled={!canSend} aria-describedby={sendTip ? whyId : undefined} onClick={() => canSend && void s.send()} {...(sendTip ? tip(sendTip) : {})}>
            Send
          </button>
          {sendTip && (
            <span id={whyId} className="oa2-sr">
              {sendTip}
            </span>
          )}
        </div>
      )}
      {s.error && !pending && (
        <div className="oa2-rb-err" role="alert">
          {errorLine(s.error)}
          {s.error === 'not-allowed' && notOwner && <div className="oa2-rb-sub">{NOT_ALLOWED_HINT}</div>}
          {s.why && <div className="oa2-rb-sub oa2-rb-why">{whyLine(s.why)}</div>}
        </div>
      )}
    </div>
  );
}
