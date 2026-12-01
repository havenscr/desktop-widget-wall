import { IconCheck } from '@tabler/icons-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { tip } from '../../ui/HoverTip';
import { useYtLive } from '../ytliveStore';

/** The two channels the shows go out on. Public YouTube handles; the lead confirms them. */
export const AE_CHANNEL = '@AnalyticEndeavors';
export const HC_CHANNEL = '@HavensConsulting';

export const CHANNEL_CHIPS = [
  { name: 'Analytic Endeavors', handle: AE_CHANNEL },
  { name: 'Havens Consulting', handle: HC_CHANNEL },
] as const;

const FIELD_TIP =
  'The YouTube channel your StreamYard shows go out on. Tap one to read its live state and chat with your YouTube sign-in; nothing is posted.';

/** The tapped handle, kept on this PC so the right chip lights whatever the channel's YouTube title says. Not a secret. */
export const HANDLE_KEY = 'wall2-comments-channel-handle';

function readHandle(): string | null {
  try {
    return window.localStorage.getItem(HANDLE_KEY);
  } catch {
    return null;
  }
}

function writeHandle(handle: string | null): void {
  try {
    if (handle === null) window.localStorage.removeItem(HANDLE_KEY);
    else window.localStorage.setItem(HANDLE_KEY, handle);
  } catch {
    // Storage may be blocked; the title fallback still lights the chip.
  }
}

/** The index of the chip to light: the stored handle when it is one of ours, else the chip name found in the saved title. */
export function litChip(title: string | null | undefined, stored: string | null): number {
  const byHandle = CHANNEL_CHIPS.findIndex((c) => stored !== null && c.handle.toLowerCase() === stored.toLowerCase());
  if (byHandle >= 0) return byHandle;
  const t = (title ?? '').toLowerCase();
  return t === '' ? -1 : CHANNEL_CHIPS.findIndex((c) => t.includes(c.name.toLowerCase()));
}

const INITIALS: Record<string, string> = { [AE_CHANNEL]: 'AE', [HC_CHANNEL]: 'HC' };

/** The channel's logo from the native side, with the initials tile under it while it loads and when it fails. */
function Logo({ handle, src }: { handle: string; src: string | null | undefined }) {
  const [state, setState] = useState<'wait' | 'ok' | 'bad'>('wait');
  return (
    <span className="oa2-chm-av" data-tone={handle === HC_CHANNEL ? 'hc' : 'ae'} aria-hidden="true">
      <span className="oa2-chm-ini">{INITIALS[handle] ?? '?'}</span>
      {src && state !== 'bad' && (
        <img key={src} src={src} alt="" width={36} height={36} decoding="async" referrerPolicy="no-referrer" data-loaded={state === 'ok' ? 'true' : 'false'} onLoad={() => setState('ok')} onError={() => setState('bad')} />
      )}
    </span>
  );
}

/**
 * The channel menu, opened from Change (or Name channel) and anchored above that button: one row per channel with its logo, name and
 * handle, and a check on the saved one. A tap saves that channel through YouTube's check; the tapped row spins while it asks and the
 * fixed error line sits at the foot. The card behind stays as it is. Escape (and a tap outside) closes only the menu, also while a
 * channel is being checked: the check goes on and its result still applies (the saved channel, or the error shown when the menu next opens).
 */
function ChannelMenu({ onClose, onOutside, below }: { onClose: () => void; onOutside: () => void; below: boolean }) {
  const checking = useYtLive((s) => s.checking);
  const error = useYtLive((s) => s.channelError);
  const saved = useYtLive((s) => s.channel);
  const logos = useYtLive((s) => s.logos);
  const setChannel = useYtLive((s) => s.setChannel);
  const clear = useYtLive((s) => s.clearChannelError);
  const loadLogos = useYtLive((s) => s.loadLogos);
  const lit = saved?.set === true ? litChip(saved.title, readHandle()) : -1;
  const [tapped, setTapped] = useState(-1);
  const root = useRef<HTMLDivElement | null>(null);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    rows.current[lit >= 0 ? lit : 0]?.focus();
    void loadLogos();
    return () => clear();
    // Focus once, when the menu opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clear, loadLogos]);
  useEffect(() => {
    const down = (e: Event) => {
      const t = e.target as Node | null;
      // The anchor (button and menu) handles its own taps.
      if (t && root.current?.parentElement?.contains(t)) return;
      onOutside();
    };
    // Escape with focus on the page body or on the button that opened the menu closes the menu too (rows handle their own).
    const esc = (e: globalThis.KeyboardEvent) => {
      const t = e.target as Node | null;
      const onAnchor = t !== null && !root.current?.contains(t) && root.current?.parentElement?.contains(t) === true;
      if (e.key !== 'Escape' || (t !== document.body && !onAnchor)) return;
      e.stopPropagation();
      onClose();
    };
    document.addEventListener('pointerdown', down, true);
    // Capture, so the menu takes Escape before any page handler under it.
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('keydown', esc, true);
    };
  }, [onOutside, onClose]);
  const pick = async (i: number) => {
    if (checking) return;
    const handle = CHANNEL_CHIPS[i].handle;
    setTapped(i);
    // Set before the check: Change mounts the moment the store holds the channel, before this await resumes.
    focusChangeAt = Date.now();
    if (await setChannel(handle)) {
      writeHandle(handle);
      // A menu the person already closed stays closed and takes no focus.
      if (!mounted.current) {
        focusChangeAt = 0;
        return;
      }
      onClose();
    } else {
      focusChangeAt = 0;
    }
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      // Escape closes the menu only; the page stays as it is.
      e.stopPropagation();
      onClose();
      return;
    }
    const at = rows.current.findIndex((r) => r === document.activeElement);
    const n = CHANNEL_CHIPS.length;
    const to = e.key === 'ArrowDown' ? (at + 1) % n : e.key === 'ArrowUp' ? (at - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
    if (to >= 0) {
      e.preventDefault();
      rows.current[to]?.focus();
    }
  };
  return (
    <div ref={root} className="oa2-chm" role="menu" aria-label="YouTube channel" data-checking={checking ? 'true' : 'false'} data-below={below ? 'true' : 'false'} onKeyDown={onKey}>
      {CHANNEL_CHIPS.map((c, i) => (
        <button
          key={c.handle}
          ref={(el) => {
            rows.current[i] = el;
          }}
          type="button"
          role="menuitemradio"
          aria-checked={i === lit}
          aria-disabled={checking}
          className="oa2-chm-row"
          data-lit={i === lit ? 'true' : 'false'}
          data-pending={checking && i === tapped ? 'true' : 'false'}
          onClick={() => void pick(i)}
          {...tip(FIELD_TIP)}
        >
          <Logo key={`${c.handle}|${logos[c.handle] ?? ''}`} handle={c.handle} src={logos[c.handle]} />
          <span className="oa2-chm-tx">
            <span className="oa2-chm-n">{c.name}</span>
            <span className="oa2-chm-h">{c.handle}</span>
          </span>
          <span className="oa2-chm-tail">
            {checking && i === tapped ? <span className="oa2-spin" data-testid="channel-spinner" aria-hidden="true" /> : i === lit ? <IconCheck size={18} aria-hidden="true" /> : null}
          </span>
        </button>
      ))}
      {checking && (
        <div className="oa2-chm-foot" role="status">
          Checking the channel
        </div>
      )}
      {error && !checking && (
        <div className="oa2-chm-foot bad" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

/** When a pick was saved, so the Change button that mounts next takes the focus the unmounted Name channel button had. */
let focusChangeAt = 0;

/**
 * A button with the channel menu anchored to it: above by default, below where the line above the button must stay readable.
 * Focus returns to the button when the menu closes, except after a tap elsewhere.
 */
export function ChannelPicker({ label, className, tipText, open, setOpen, below = false }: { label: string; className: string; tipText: string; open: boolean; setOpen: (v: boolean) => void; below?: boolean }) {
  const btn = useRef<HTMLButtonElement | null>(null);
  // The picker that replaces Name channel may mount with the menu still open (the open flag is shared); it takes the focus once that menu is closed.
  useEffect(() => {
    if (open || focusChangeAt === 0) return;
    if (Date.now() - focusChangeAt < 3000) btn.current?.focus();
    focusChangeAt = 0;
  }, [open]);
  const close = useCallback(() => {
    setOpen(false);
    btn.current?.focus();
  }, [setOpen]);
  const outside = useCallback(() => setOpen(false), [setOpen]);
  return (
    <span className="oa2-anchor">
      <button ref={btn} type="button" className={className} aria-haspopup="menu" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))} {...tip(tipText)}>
        {label}
      </button>
      {open && <ChannelMenu onClose={close} onOutside={outside} below={below} />}
    </span>
  );
}

/** The line at the foot of the card when no show is live: the channel's name, Change and Forget. */
export function ChannelLine({ title, open, setOpen }: { title: string | null; open: boolean; setOpen: (v: boolean) => void }) {
  const forget = useYtLive((s) => s.forgetChannel);
  return (
    <div className="oa2-chl">
      <IconCheck size={18} aria-hidden="true" />
      <span className="oa2-chl-t ellipsis" {...tip(title ? `Reads live state and chat of ${title}` : 'The channel is named')}>
        {title ? `Channel: ${title}` : 'Channel named'}
      </span>
      <ChannelPicker label="Change" className="oa-btn sm" tipText="Pick a different channel" open={open} setOpen={setOpen} />
      <button type="button" className="oa-btn sm" onClick={() => void forget()} {...tip('Stops reading this channel; nothing on YouTube changes')}>
        Forget
      </button>
    </div>
  );
}
