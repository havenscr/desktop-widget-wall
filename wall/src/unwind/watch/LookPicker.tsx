import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MutableRefObject } from 'react';
import { createPortal } from 'react-dom';
import { IconArrowBackUp } from '@tabler/icons-react';
import { tip } from '../../ui/HoverTip';
import { kindName, refKey } from './links';
import { FIRST_LOOK, LOOK_BG_IDS, LOOK_BGS, LOOK_ICON_IDS, LOOK_ICONS, lookCss, type LookBg, type LookIcon } from './rowLook';
import { MAX_LABEL, type SavedItem } from './saved';
import { useWatchStore } from './store';

/** The popover's width and its gap from the row, in stage px. */
export const LOOK_PICKER_W = 440;
const GAP = 12;
const EDGE = 8;

/**
 * Where the popover goes inside `host`: beside the row (right of it when it fits, else left), its top level with the row's top, kept
 * 8 px inside the host. Coordinates are the host's own (a scaled stage is divided back out).
 */
export function lookPlace(host: HTMLElement, row: HTMLElement, height: number, width = LOOK_PICKER_W): { left: number; top: number } {
  const h = host.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  const scale = host.offsetWidth > 0 && h.width > 0 ? h.width / host.offsetWidth : 1;
  const hw = host.offsetWidth || h.width / scale;
  const hh = host.offsetHeight || h.height / scale;
  let left = (r.right - h.left) / scale + GAP;
  if (left + width > hw - EDGE) left = (r.left - h.left) / scale - GAP - width;
  left = Math.max(EDGE, Math.min(left, hw - EDGE - width));
  const top = Math.max(EDGE, Math.min((r.top - h.top) / scale, hh - EDGE - height));
  return { left, top };
}

/**
 * The look popover of a saved playlist or own playlist, opened by its row's pencil: the name field, 16 icons, 8 gradients, "Reset to
 * default" and Done. An icon or a colour applies at once (the row and its pin show it while the popover is open); a first pick takes the
 * other half from `FIRST_LOOK`. Reset to default removes the look, so the cover shows again. Done, Enter in the name field and a press
 * outside and a second press on the pencil keep the typed name; Escape closes without it. Focus goes back to the pencil, except after
 * a press outside that focused something else. An own playlist's popover also
 * has "Edit videos" too, the editor its pencil opened before this popover.
 */
export function LookPicker({
  item,
  anchor,
  host,
  onClose,
  onEditVideos,
  closer,
}: {
  item: SavedItem;
  anchor: HTMLElement;
  host: HTMLElement;
  onClose: () => void;
  /** Own playlists: the pencil used to open the videos editor, so the popover keeps a way there. */
  onEditVideos?: () => void;
  /** Filled with the popover's own close (the typed name kept, focus back to the pencil), so a second press on the pencil closes it like Done. */
  closer?: MutableRefObject<(() => void) | null>;
}) {
  const key = refKey(item);
  const live = useWatchStore((s) => s.saved.find((i) => refKey(i) === key)) ?? item;
  const look = live.look;
  const [name, setName] = useState(item.label);
  const box = useRef<HTMLDivElement | null>(null);
  const field = useRef<HTMLInputElement | null>(null);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const nameRef = useRef(name);
  nameRef.current = name;
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  /**
   * Close, keeping the typed name or not. `focus` says where the close came from: 'pencil' (Done, Enter, Escape, the pencil again)
   * always puts focus back on the pencil; 'press' (a press outside) does so only when nothing took focus (it is on the page body or
   * was inside the popover), so a press on another field keeps it; 'none' leaves focus where the next view puts it.
   */
  const finish = (keepName: boolean, focus: 'pencil' | 'press' | 'none') => {
    const st = useWatchStore.getState();
    const now = st.saved.find((i) => refKey(i) === key);
    if (keepName && now && nameRef.current !== now.label) st.rename(key, nameRef.current);
    closeRef.current();
    if (focus === 'none') return;
    setTimeout(() => {
      const at = document.activeElement;
      if (focus === 'press' && at && at !== document.body && at.isConnected && !box.current?.contains(at)) return;
      // A rename that moved the row (the Library sorted by name) drew a new pencil: find it by the item's key.
      const pencil = anchor.isConnected ? anchor : (host.querySelector<HTMLElement>(`li[data-key="${key}"] button.w-mini[aria-haspopup="dialog"]`) ?? host.querySelector<HTMLElement>(`li[data-key="${key}"] .w-play`));
      pencil?.focus();
    }, 0);
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  useLayoutEffect(() => {
    const row = anchor.closest<HTMLElement>('.w-row') ?? anchor;
    const put = () => {
      const p = lookPlace(host, row, box.current?.offsetHeight ?? 0);
      setAt((was) => (was && was.left === p.left && was.top === p.top ? was : p));
    };
    put();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(put);
    watch.observe(host);
    return () => watch.disconnect();
  }, [host, anchor]);

  useEffect(() => {
    field.current?.focus();
    field.current?.select();
    const away = (e: PointerEvent) => {
      const t = e.target;
      if (!(t instanceof Node) || box.current?.contains(t) || anchor.contains(t)) return;
      finishRef.current(true, 'press');
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [anchor]);

  useEffect(() => {
    if (!closer) return;
    closer.current = () => finishRef.current(true, 'pencil');
    return () => {
      closer.current = null;
    };
  }, [closer]);

  const setIcon = (icon: LookIcon) => useWatchStore.getState().setLook(key, { icon, bg: look?.bg ?? FIRST_LOOK.bg });
  const setBg = (bg: LookBg) => useWatchStore.getState().setLook(key, { icon: look?.icon ?? FIRST_LOOK.icon, bg });
  // Escape is the popover's own and stops here; every other key goes on (Tab reaches the Library's focus wrap).
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish(false, 'pencil');
    }
  };
  const what = kindName(item.kind).toLowerCase();
  const style = at ? { left: at.left, top: at.top, width: LOOK_PICKER_W } : { left: 0, top: 0, width: LOOK_PICKER_W, visibility: 'hidden' as const };

  return createPortal(
    <div ref={box} className="w-lookpop" role="dialog" aria-label={`Look for ${live.label}`} style={style} onKeyDown={onKey}>
      <input
        ref={field}
        className="w-lookname"
        value={name}
        maxLength={MAX_LABEL}
        aria-label={`Name for this ${what}`}
        {...tip(`The name of this ${what}; Enter keeps it`)}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            finish(true, 'pencil');
          }
        }}
      />
      <div className="w-looklb" id={`lookicons-${key}`}>
        Icon
      </div>
      <div className="w-lookicons" role="group" aria-labelledby={`lookicons-${key}`}>
        {LOOK_ICON_IDS.map((id) => {
          const { Icon, name: label } = LOOK_ICONS[id];
          const on = look?.icon === id;
          return (
            <button key={id} type="button" className={`w-lookicon${on ? ' on' : ''}`} aria-pressed={on} aria-label={label} data-icon={id} {...tip(`${label} icon`)} onClick={() => setIcon(id)}>
              <Icon size={24} stroke={2} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <div className="w-looklb" id={`lookbgs-${key}`}>
        Colour
      </div>
      <div className="w-lookbgs" role="group" aria-labelledby={`lookbgs-${key}`}>
        {LOOK_BG_IDS.map((id) => {
          const on = look?.bg === id;
          const label = LOOK_BGS[id].name;
          return (
            <button key={id} type="button" className={`w-lookbg${on ? ' on' : ''}`} aria-pressed={on} aria-label={`${label} colour`} data-bg={id} {...tip(`${label} colour`)} onClick={() => setBg(id)}>
              <i style={{ background: lookCss(id) }} aria-hidden="true" />
            </button>
          );
        })}
      </div>
      <div className="w-lookfoot">
        <button
          type="button"
          className="w-lookreset"
          disabled={!look}
          {...tip(look ? `Take the look away: the ${what}'s cover shows again` : `This ${what} shows its own cover`)}
          onClick={() => useWatchStore.getState().setLook(key, null)}
        >
          <IconArrowBackUp size={20} aria-hidden="true" />
          <span>Reset to default</span>
        </button>
        {onEditVideos ? (
          <button
            type="button"
            className="w-lookvids"
            {...tip('Add, order and remove the videos of this playlist')}
            onClick={() => {
              finish(true, 'none');
              onEditVideos();
            }}
          >
            Edit videos
          </button>
        ) : null}
        <button type="button" className="w-lookdone" {...tip('Keep the name and the look, and close')} onClick={() => finish(true, 'pencil')}>
          Done
        </button>
      </div>
    </div>,
    host,
  );
}
