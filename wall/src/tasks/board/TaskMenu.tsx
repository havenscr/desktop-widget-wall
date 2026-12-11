import { IconCheck, IconChevronRight, IconClock, IconCopy, IconFileText, IconHourglass, IconLayoutGrid, IconList, IconMaximize, IconTrash } from '@tabler/icons-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { TaskItem } from '../model';
import { menuFloor, placeAtPoint, placeFlyout, placeMenu } from './MoveMenu';
import { subItems, topItems, type MenuAction, type MenuIcon, type MenuItem, type MenuSub } from './taskMenuItems';
import type { MenuOpenAt } from './useRowMenu';

const STAGE_W = 2560;
/** The root menu's width, design pixels: the mockup's 300, plus room for "Coming next" beside "Turn into note". */
export const TASK_MENU_W = 340;
/** The words on a write item while that task has a write running. */
export const SAVING = 'Saving';

const ICONS: Record<MenuIcon, (p: { size: number; stroke: number }) => ReactNode> = {
  open: (p) => <IconMaximize {...p} />,
  check: (p) => <IconCheck {...p} />,
  quad: (p) => <IconLayoutGrid {...p} />,
  clock: (p) => <IconClock {...p} />,
  est: (p) => <IconHourglass {...p} />,
  list: (p) => <IconList {...p} />,
  note: (p) => <IconFileText {...p} />,
  copy: (p) => <IconCopy {...p} />,
  trash: (p) => <IconTrash {...p} />,
};

/** A write the lock holds back while the task has one running. Open and Copy title write nothing. */
const writes = (a: MenuAction | undefined) => a !== undefined && a.kind !== 'open' && a.kind !== 'copy';

/** An item that cannot be picked now: disabled, or a write (or a flyout of writes) while one runs. */
function blocked(item: MenuItem, busy: boolean): boolean {
  return !!item.disabled || (busy && (writes(item.action) || item.sub !== undefined));
}

const enabledItems = (menu: HTMLElement | null) => Array.from(menu?.querySelectorAll<HTMLButtonElement>('[data-item]') ?? []);
/** Focuses a menu item and keeps it in view inside a flyout that scrolls. */
const focusItem = (el: HTMLElement | undefined) => {
  el?.focus();
  el?.scrollIntoView?.({ block: 'nearest' });
};

/** How long a press away that closed the menu may take to end in its click; past it the swallow is dropped. */
export const AWAY_CLICK_MS = 500;

/**
 * Swallows the next click once, in the capture phase, so a press away that closed the menu does not also press what is under it.
 * The swallow is dropped by the next pointerdown (a new press) or after `AWAY_CLICK_MS`, whichever comes first.
 */
export function swallowNextClick() {
  const drop = () => {
    clearTimeout(timer);
    document.removeEventListener('click', eat, true);
    document.removeEventListener('pointerdown', drop, true);
  };
  const eat = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    drop();
  };
  const timer = setTimeout(drop, AWAY_CLICK_MS);
  document.addEventListener('click', eat, true);
  // Added while the closing pointerdown is being sent, so that pointerdown does not reach it; the next one does.
  document.addEventListener('pointerdown', drop, true);
}

/**
 * The row menu of a Tasks board card (the approved mockup m-a): the root, and one flyout beside it at a time. Drawn on the stage,
 * so no lane clips it; it stays on the 2560 by 720 stage and above the day line, opening at the pointer (flipped or shifted near an
 * edge) or, from the keyboard, under the row. A flyout flips to the left near the right edge.
 *
 * Keys: Up, Down, Home and End walk the items (disabled ones too, as menus do); Right, Enter or Space opens a flyout on its first
 * item; Left or Escape goes back; Enter or Space picks; Escape at the root and Tab close it, and focus goes back to the row. The
 * pointer opens a flyout by resting on its item; the wheel, a lane scroll or a press anywhere else closes it.
 */
export function TaskMenu({
  task,
  lists,
  row,
  at,
  busy,
  onPick,
  onClose,
}: {
  task: TaskItem;
  /** The task app's list names (the lists read). */
  lists: readonly string[];
  /** The card's main button: the menu opens on it from the keyboard, and focus goes back to it. */
  row: HTMLElement;
  /** Where it was opened, in screen pixels; null opens it under the row. */
  at: MenuOpenAt;
  /** The task has a write running: write items say "Saving" and cannot be picked. */
  busy: boolean;
  onPick: (action: MenuAction) => void;
  /** `restore` gives focus back to the row. */
  onClose: (restore: boolean) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const fly = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [sub, setSub] = useState<{ id: MenuSub; from: HTMLElement; focus: boolean } | null>(null);
  const [flyPos, setFlyPos] = useState<{ left: number; top: number; flipped: boolean; maxHeight: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const stage = row.closest('.stage') as HTMLElement | null;
  const items = topItems(task, lists);
  const flyItems = sub ? subItems(sub.id, task, lists) : [];

  /** The stage's scale and origin, to turn screen pixels into design pixels. */
  const frame = () => {
    const s = stage?.getBoundingClientRect();
    const scale = s && s.width > 0 ? s.width / STAGE_W : 1;
    return { scale, ox: s?.left ?? 0, oy: s?.top ?? 0 };
  };

  useLayoutEffect(() => {
    const { scale, ox, oy } = frame();
    const floor = menuFloor(oy, scale);
    const height = root.current?.offsetHeight ?? 0;
    if (at) setPos(placeAtPoint({ x: (at.x - ox) / scale, y: (at.y - oy) / scale }, TASK_MENU_W, height, floor));
    else {
      const r = row.getBoundingClientRect();
      // From the keyboard it opens under the row, its left edge a little in from the row's (past the check circle).
      setPos(placeMenu({ left: (r.left - ox) / scale + 40, top: (r.top - oy) / scale, bottom: (r.bottom - oy) / scale }, height, floor, TASK_MENU_W));
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The flyout is placed each time it opens, beside the item that opened it.
  useLayoutEffect(() => {
    if (!sub || !root.current) {
      setFlyPos(null);
      return;
    }
    const { scale, ox, oy } = frame();
    const floor = menuFloor(oy, scale);
    const m = root.current.getBoundingClientRect();
    const it = sub.from.getBoundingClientRect();
    const w = fly.current?.offsetWidth ?? 0;
    const h = fly.current?.offsetHeight ?? 0;
    setFlyPos(placeFlyout({ left: (m.left - ox) / scale, right: (m.right - ox) / scale, top: (it.top - oy) / scale }, w, h, floor));
  }, [sub]); // eslint-disable-line react-hooks/exhaustive-deps

  // Once the menu is placed and shown (a hidden item cannot take focus): from the keyboard, focus goes to Open; from the pointer, to
  // the menu itself, so no item looks picked before the pointer rests on one, and Down still walks from the top.
  const shown = pos !== null;
  useEffect(() => {
    if (!shown) return;
    if (at) root.current?.focus();
    else enabledItems(root.current)[0]?.focus();
  }, [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  // A flyout opened from the keyboard takes focus on its first item once it is placed.
  const flyShown = flyPos !== null;
  useEffect(() => {
    if (flyShown && sub?.focus) focusItem(enabledItems(fly.current)[0]);
  }, [flyShown]); // eslint-disable-line react-hooks/exhaustive-deps

  // The menu is placed once, so the wheel, a lane scroll that moves the row, or a press anywhere but the menu closes it.
  useEffect(() => {
    const inside = (e: Event) => {
      const t = e.target as Node | null;
      return !!t && (!!root.current?.contains(t) || !!fly.current?.contains(t));
    };
    const away = (e: Event) => {
      if (inside(e)) return;
      // A press away only closes the menu: the click it ends in must not also open the card (or press anything) under it.
      if (e.type === 'pointerdown') swallowNextClick();
      closeRef.current(false);
    };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('wheel', away, true);
    document.addEventListener('scroll', away, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('wheel', away, true);
      document.removeEventListener('scroll', away, true);
    };
  }, []);

  const openSub = (item: MenuItem, el: HTMLElement, focus: boolean) => {
    if (!item.sub || blocked(item, busy)) return;
    if (sub?.id === item.sub) {
      if (focus) focusItem(enabledItems(fly.current)[0]);
      return;
    }
    setFlyPos(null);
    setSub({ id: item.sub, from: el, focus });
  };
  const back = () => {
    const from = sub?.from;
    setSub(null);
    from?.focus();
  };
  const pick = (item: MenuItem, el: HTMLElement, focus: boolean) => {
    if (item.sub) return openSub(item, el, focus);
    if (blocked(item, busy) || !item.action) return;
    if (item.checked) return onClose(true);
    onPick(item.action);
  };

  const keys = (e: KeyboardEvent) => {
    const inFly = !!fly.current?.contains(document.activeElement);
    const menu = inFly ? fly.current : root.current;
    const list = enabledItems(menu);
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    const all = inFly ? flyItems : items;
    const item = i >= 0 ? all.find((x) => x.id === list[i]!.dataset.item) : undefined;
    let next = -1;
    switch (e.key) {
      case 'ArrowDown':
        next = (i + 1) % list.length;
        break;
      case 'ArrowUp':
        next = i < 0 ? list.length - 1 : (i - 1 + list.length) % list.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = list.length - 1;
        break;
      case 'ArrowRight':
        if (!inFly && item?.sub) openSub(item, list[i]!, true);
        break;
      case 'ArrowLeft':
        if (inFly) back();
        break;
      case 'Escape':
        if (inFly) back();
        else onClose(true);
        break;
      case 'Tab':
        onClose(true);
        break;
      case 'Enter':
      case ' ':
        if (item) pick(item, list[i]!, true);
        break;
      default:
        return;
    }
    // The row's own keys (and the board's Escape) never hear these.
    e.preventDefault();
    e.stopPropagation();
    if (next >= 0) {
      focusItem(list[next]);
      // Walking the root away from an open flyout's item shuts the flyout.
      if (!inFly && sub && list[next] !== sub.from) setSub(null);
    }
  };

  const draw = (item: MenuItem, level: 'root' | 'fly') => {
    const isBlocked = blocked(item, busy);
    const saving = busy && !item.disabled && isBlocked;
    const radio = item.checked !== undefined;
    const open = sub !== null && level === 'root' && sub.id === item.sub;
    return [
      item.rule ? <div key={`${item.id}-rule`} className="tm-rule" role="separator" /> : null,
      <button
        key={item.id}
        type="button"
        tabIndex={-1}
        role={radio ? 'menuitemradio' : 'menuitem'}
        aria-checked={radio ? item.checked : undefined}
        aria-disabled={isBlocked ? true : undefined}
        aria-haspopup={item.sub ? 'menu' : undefined}
        aria-expanded={item.sub ? open : undefined}
        data-item={item.id}
        data-sub={item.sub}
        className={`tm-mi${item.danger ? ' danger' : ''}${open ? ' open' : ''}`}
        onClick={(e) => pick(item, e.currentTarget, false)}
        onPointerEnter={(e) => {
          if (level !== 'root') return;
          if (item.sub) openSub(item, e.currentTarget, false);
          else if (sub) setSub(null);
        }}
      >
        {level === 'root' && item.icon ? (
          <span className="tm-ic" aria-hidden="true">
            {ICONS[item.icon]({ size: 22, stroke: 2 })}
          </span>
        ) : (
          level === 'fly' && (
            <span className="tm-ck" aria-hidden="true">
              {item.checked && <IconCheck size={20} stroke={3} />}
            </span>
          )
        )}
        <span className="tm-label">{item.label}</span>
        {(saving || item.hint) && <small className="tm-hint">{saving ? SAVING : item.hint}</small>}
        {item.sub && !saving && (
          <span className="tm-chev" aria-hidden="true">
            <IconChevronRight size={18} stroke={2} />
          </span>
        )}
      </button>,
    ];
  };

  const hidden = { visibility: 'hidden' as const };
  const title = task.title.trim() === '' ? 'Untitled task' : task.title;
  return createPortal(
    <div className="tm" onKeyDown={keys}>
      <div ref={root} className="tm-menu" role="menu" tabIndex={-1} aria-label={`Actions for ${title}`} style={pos ? { left: pos.left, top: pos.top, width: TASK_MENU_W } : { left: 0, top: 0, width: TASK_MENU_W, ...hidden }}>
        {items.map((it) => draw(it, 'root'))}
      </div>
      {sub && (
        <div
          ref={fly}
          className={`tm-menu tm-fly tm-fly-${sub.id}`}
          role="menu"
          aria-label={items.find((x) => x.sub === sub.id)?.label}
          data-flipped={flyPos?.flipped ? '' : undefined}
          style={flyPos ? { left: flyPos.left, top: flyPos.top, maxHeight: flyPos.maxHeight } : { left: 0, top: 0, ...hidden }}
        >
          {flyItems.map((it) => draw(it, 'fly'))}
        </div>
      )}
    </div>,
    stage ?? document.body,
  );
}
