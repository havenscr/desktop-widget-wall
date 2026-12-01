import { IconChevronDown, IconMusic } from '@tabler/icons-react';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { readSonosFavorites, type SonosFavorite } from '../bridge/sonosFavorites';
import { tip } from '../ui/HoverTip';
import { SAFE_VOLUME } from './soundModel';

/** Arrow keys settle for this long before the one change is sent. */
export const KEY_SETTLE_MS = 400;

/** The parts of the Sound block that Unwind's Office popover uses too: one write per deliberate click, the favorites picker and the volume slider. */

/**
 * One deliberate action, one write: the second click of a double click and the repeats of
 * a held key never reach the handler.
 */
export function once(fn: () => void) {
  return {
    onClick: (e: ReactMouseEvent) => {
      if (e.detail > 1) return;
      fn();
    },
    onKeyDown: (e: ReactKeyboardEvent) => {
      if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
    },
  };
}

/**
 * The Sonos favorites picker: a closed dropdown that reads the list each time it is opened (the list already shown stays
 * while it loads). A long name ends in an ellipsis (its whole name is in the hover text). Choosing one plays it on the
 * current group. Escape inside the list closes only the list and puts focus back on its button.
 */
export function Favorites({ disabled, onPlay }: { disabled: boolean; onPlay: (f: SonosFavorite) => void }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<SonosFavorite[] | null>(null);
  const [failed, setFailed] = useState(false);
  const asking = useRef(0);
  const opener = useRef<HTMLButtonElement>(null);
  const load = () => {
    const mine = ++asking.current;
    readSonosFavorites()
      .then((l) => mine === asking.current && setList(l))
      .catch(() => mine === asking.current && setFailed(true));
  };
  const toggle = () => {
    if (!open) {
      setFailed(false);
      load();
    }
    setOpen(!open);
  };
  const esc = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    setOpen(false);
    opener.current?.focus();
  };
  return (
    <div className="sound-fav" onKeyDown={open ? esc : undefined}>
      <button ref={opener} type="button" className={open ? 'sound-fav-btn open' : 'sound-fav-btn'} aria-expanded={open} onClick={toggle}>
        <span>Choose a favorite</span>
        <IconChevronDown size={22} stroke={2} aria-hidden="true" />
      </button>
      {open && (
        <div className="sound-fav-list">
          {list === null && <div className="sound-fav-note s">{failed ? 'Favorites did not load. Close this and open it again.' : 'Loading favorites'}</div>}
          {list !== null && failed && <div className="sound-fav-note s">Favorites did not refresh. Close this and open it again.</div>}
          {list !== null && list.length === 0 && <div className="sound-fav-note s">The Sonos service lists no favorites.</div>}
          {list !== null && list.length > 0 && (
            <div role="group" aria-label="Sonos favorites" className="sound-fav-rows">
              {list.map((f) => (
                <button key={f.id} type="button" className="sound-fav-row" disabled={disabled} {...tip(f.name)} {...once(() => onPlay(f))}>
                  <IconMusic size={20} stroke={1.8} aria-hidden="true" />
                  <span>{f.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * A slider that sends one change when the pointer lets go (or the arrow keys settle),
 * never while dragging, and never the same level twice. It holds the pointer while
 * dragging, so a release outside the window still finishes it; a cancelled pointer, a
 * window blur or the slider turning off mid-drag puts it back.
 */
export function VolumeSlider({
  value,
  sync,
  label,
  title,
  disabled,
  className,
  onCommit,
}: {
  value: number;
  /** Changes with every read; the slider takes the read's value then, unless it is held. */
  sync: number;
  label: string;
  title: string;
  disabled: boolean;
  className?: string;
  onCommit: (level: number, undo: () => void) => void;
}) {
  const [v, setV] = useState(value);
  const vRef = useRef(value);
  const sent = useRef(value);
  const held = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;
  const keyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(keyTimer.current), []);
  const revert = useCallback(() => {
    held.current = false;
    vRef.current = valueRef.current;
    sent.current = valueRef.current;
    setV(valueRef.current);
  }, []);
  // A new read moves the slider to what the speakers say, but never under a held pointer.
  useEffect(() => {
    if (held.current) return;
    vRef.current = value;
    sent.current = value;
    setV(value);
  }, [value, sync]);
  // Turned off mid-drag, or the window loses focus mid-drag: put it back.
  useEffect(() => {
    if (disabled && held.current) revert();
  }, [disabled, revert]);
  useEffect(() => {
    const blur = () => {
      if (held.current) revert();
    };
    window.addEventListener('blur', blur);
    return () => window.removeEventListener('blur', blur);
  }, [revert]);
  const commit = () => {
    clearTimeout(keyTimer.current);
    const level = vRef.current;
    if (level === sent.current) return;
    sent.current = level;
    onCommit(level, () => {
      sent.current = valueRef.current;
      vRef.current = valueRef.current;
      setV(valueRef.current);
    });
  };
  const finish = () => {
    held.current = false;
    commit();
  };
  return (
    <label className={`sound-slider ${className ?? ''}`} {...tip(title)}>
      <span className="sound-slider-lb">{label}</span>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={v}
        disabled={disabled}
        aria-label={label ? `Volume, ${label}` : title}
        style={{ '--fill': `${v}%` } as CSSProperties}
        onChange={(e) => {
          vRef.current = Number(e.target.value);
          setV(vRef.current);
        }}
        onPointerDown={(e) => {
          held.current = true;
          try {
            e.currentTarget.setPointerCapture?.(e.pointerId);
          } catch {
            /* capture is a convenience; release still finishes the drag */
          }
        }}
        onPointerUp={finish}
        onLostPointerCapture={() => {
          if (held.current) finish();
        }}
        onPointerCancel={revert}
        onKeyUp={() => {
          clearTimeout(keyTimer.current);
          keyTimer.current = setTimeout(commit, KEY_SETTLE_MS);
        }}
        onBlur={() => {
          if (!held.current) commit();
        }}
      />
      <b className={v > SAFE_VOLUME ? 'sound-slider-v loud' : 'sound-slider-v'}>{v}</b>
    </label>
  );
}
