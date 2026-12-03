import { IconCheck } from '@tabler/icons-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { MENU_FLOOR, placeMenu } from './MoveMenu';
import { readTagList, tagKey } from './tagsTask';
import { tagVars } from '../tagStyle';
import { TagGlyph } from '../tagIcons';
import type { TaskTag } from '../model';

const STAGE_W = 2560;
/** The menu is never taller than this; a longer list scrolls inside it. */
const MENU_MAX_H = 330;
/** The gap kept between the menu and its button, and between the menu and the stage edge. */
const GAP = 6;
const EDGE = 8;

/** The tag list is kept this long (ms) so a second open shows it at once. */
const LIST_KEEP_MS = 60_000;
let kept: { at: number; list: TaskTag[] } | null = null;

/** Drops the kept tag list (a test starts each case without one). */
export function forgetTagList(): void {
  kept = null;
}

/**
 * The Tags menu of an open row: every tag the task app has, in its order, each with its icon and colour as rows show them and a tick when
 * the task carries it. A pick writes at once and the menu stays open, so several tags can be changed in a row. Tags the task carries that the
 * app's list lacks are listed too, so each can be cleared. Arrow keys, Home and End walk the items, Enter or Space toggles, Escape closes the
 * menu only, a press elsewhere closes it. There is no free text: tags are made in the task app.
 */
export function TagsMenu({
  anchor,
  current,
  busy,
  onToggle,
  onClose,
}: {
  anchor: HTMLElement;
  current: TaskTag[];
  /** A write is running: the items wait. */
  busy: boolean;
  onToggle: (tag: TaskTag) => void;
  onClose: (restore: boolean) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const [list, setList] = useState<TaskTag[] | null>(() => (kept && Date.now() - kept.at < LIST_KEEP_MS ? kept.list : null));
  const [failed, setFailed] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const placed = useRef<{ left: number; top: number } | null>(null);
  const stage = anchor.closest('.stage') as HTMLElement | null;

  useEffect(() => {
    if (kept && Date.now() - kept.at < LIST_KEEP_MS) return;
    let live = true;
    readTagList().then(
      (l) => {
        kept = { at: Date.now(), list: l };
        if (live) setList(l);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);

  // The app's list, then the task's own tags the list lacks.
  const own = current.filter((t) => !(list ?? []).some((l) => tagKey(l) === tagKey(t)));
  const items = [...(list ?? []), ...own];
  const ticked = new Set(current.map(tagKey));

  // Places the menu by its button. It runs again when the button moves (a first tag makes the row taller, so the button drops), because this
  // menu stays open while its picks change the row; the menu is closed instead when the button has gone out of its lane's window.
  const place = useCallback(() => {
    const el = menu.current;
    const a = anchor.getBoundingClientRect();
    const s = stage?.getBoundingClientRect();
    const scale = s && s.width > 0 ? s.width / STAGE_W : 1;
    const ox = s?.left ?? 0;
    const oy = s?.top ?? 0;
    const rib = document.querySelector('.rib');
    const floorPx = rib ? Math.min(510, (rib.getBoundingClientRect().top - oy) / scale - 8) : MENU_FLOOR;
    placed.current = { left: a.left, top: a.top };
    // The menu's height is limited to the room above or below the button before it is placed, so it never covers its button; it scrolls inside.
    const aTop = (a.top - oy) / scale;
    const aBottom = (a.bottom - oy) / scale;
    const natural = el ? Math.min(MENU_MAX_H, el.scrollHeight + (el.offsetHeight - el.clientHeight)) : 0;
    const below = floorPx - (aBottom + GAP);
    const above = aTop - GAP - EDGE;
    const room = natural > below && natural > above ? Math.max(0, Math.min(MENU_MAX_H, Math.max(below, above))) : MENU_MAX_H;
    const height = Math.min(natural, room);
    const width = el?.offsetWidth ? el.offsetWidth : 280;
    setAt({ ...placeMenu({ left: (a.left - ox) / scale, top: aTop, bottom: aBottom }, height, floorPx, width), maxHeight: room });
  }, [anchor, stage]);
  const placeRef = useRef(place);
  placeRef.current = place;

  const shape = `${items.length}:${list === null ? (failed ? 'x' : 'l') : 'r'}`;
  useLayoutEffect(() => {
    place();
  }, [place, shape]);

  useEffect(() => {
    const row = anchor.closest('.tb-row');
    if (!row || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => placeRef.current());
    ro.observe(row);
    return () => ro.disconnect();
  }, [anchor]);

  const placedOnce = at !== null;
  useEffect(() => {
    if (!placedOnce) return;
    const first = menu.current?.querySelector<HTMLButtonElement>('[role="menuitemcheckbox"]');
    if (first) {
      if (!menu.current?.contains(document.activeElement)) first.focus();
    } else if (menu.current && !menu.current.contains(document.activeElement)) {
      // The last item went (the task's only tag cleared with no usable list): the menu itself takes focus, so Escape still closes it.
      menu.current.focus();
    }
  }, [placedOnce, shape]);

  useEffect(() => {
    const outside = (e: Event) => {
      const t = e.target as Node | null;
      return !(t && menu.current?.contains(t));
    };
    const wheel = (e: Event) => {
      if (outside(e)) closeRef.current(false);
    };
    const scroll = (e: Event) => {
      if (!outside(e)) return;
      const a = anchor.getBoundingClientRect();
      const p = placed.current;
      if (p && Math.abs(a.left - p.left) <= 0.5 && Math.abs(a.top - p.top) <= 0.5) return;
      const win = anchor.closest('.tb-list')?.getBoundingClientRect();
      if (!win || a.bottom < win.top || a.top > win.bottom) closeRef.current(false);
      else placeRef.current();
    };
    document.addEventListener('scroll', scroll, true);
    document.addEventListener('wheel', wheel, true);
    return () => {
      document.removeEventListener('scroll', scroll, true);
      document.removeEventListener('wheel', wheel, true);
    };
  }, [anchor]);

  useEffect(() => {
    const away = (e: Event) => {
      const t = e.target as Node | null;
      if (t && (menu.current?.contains(t) || anchor.contains(t))) return;
      closeRef.current(false);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [anchor]);

  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      // The row's own Escape closes the row; this one only closes the menu.
      e.stopPropagation();
      e.preventDefault();
      onClose(true);
      return;
    }
    const buttons = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]') ?? []);
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (e.key === 'ArrowDown') next = (i + 1) % buttons.length;
    else if (e.key === 'ArrowUp') next = (i - 1 + buttons.length) % buttons.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = buttons.length - 1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    buttons[next]?.focus();
  };

  const style = at ? { left: at.left, top: at.top, maxHeight: at.maxHeight } : { left: 0, top: 0, visibility: 'hidden' as const };
  return createPortal(
    <div ref={menu} className="tb-menu tb-tags-menu" role="menu" aria-label="Tags" tabIndex={-1} aria-busy={busy ? true : undefined} style={style} onKeyDown={keys}>
      {items.map((tag) => {
        const on = ticked.has(tagKey(tag));
        return (
          <button
            key={tagKey(tag)}
            type="button"
            role="menuitemcheckbox"
            aria-checked={on}
            aria-disabled={busy ? true : undefined}
            className={`tb-mi tb-mi-tag${on ? ' here' : ''}`}
            style={tagVars(tag)}
            data-tag={tagKey(tag)}
            onClick={busy ? undefined : () => onToggle(tag)}
          >
            <span className="tb-mi-ck" aria-hidden="true">
              {on && <IconCheck size={18} stroke={3} />}
            </span>
            <TagGlyph name={tag.icon} size={18} />
            <span className="tb-mi-name">{tag.label}</span>
          </button>
        );
      })}
      {list === null && !failed && (
        <p className="tb-mi-note" role="status">
          Loading tags
        </p>
      )}
      {failed && list === null && (
        <p className="tb-mi-note" role="status">
          Could not read the tag list
        </p>
      )}
      {list !== null && items.length === 0 && (
        <p className="tb-mi-note" role="status">
          No tags yet
        </p>
      )}
    </div>,
    stage ?? document.body,
  );
}
