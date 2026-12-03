import { IconCalendar, IconChevronLeft, IconChevronRight, IconX } from '@tabler/icons-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { dayKey, dayWords, dueRange, type DueChoice } from './dueTask';
import { MENU_W, placeMenu, MENU_FLOOR } from './MoveMenu';

/** The date grid's width, design pixels: seven 42 px days and the menu's padding. */
export const GRID_W = 7 * 42 + 12;
const STAGE_W = 2560;
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const HEAD = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

/** The cells of a month as Monday-first weeks: null before the 1st and after the last day, so every week has seven. */
export function monthCells(year: number, month: number): (Date | null)[] {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const count = new Date(year, month + 1, 0).getDate();
  const cells: (Date | null)[] = Array.from({ length: lead }, () => null);
  for (let d = 1; d <= count; d++) cells.push(new Date(year, month, d));
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/** `d` moved by `days`, held inside the first and last pickable day. */
export function stepDay(d: Date, days: number, min: Date, max: Date): Date {
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);
  return next < min ? min : next > max ? max : next;
}

/** The same day number one month on or back, cut to the month's length, then held inside the range. */
export function stepMonth(d: Date, months: number, min: Date, max: Date): Date {
  const target = new Date(d.getFullYear(), d.getMonth() + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  const next = new Date(target.getFullYear(), target.getMonth(), Math.min(d.getDate(), last));
  return next < min ? min : next > max ? max : next;
}

/**
 * The due menu of an open row: Today, Tomorrow, Next week, Pick a date and (only when the task has a due date) Clear due date.
 * Pick a date turns the same popup into a month grid (no free text; days before today and past two years are off; arrow keys move by
 * a day or a week, Page Up and Page Down by a month, Escape goes back to the list). It is drawn on the stage, outside the lane's
 * scrolling list, clear of the timeline and inside the screen.
 */
export function DueMenu({
  anchor,
  now,
  hasDue,
  onPick,
  onClose,
}: {
  anchor: HTMLElement;
  now: number;
  hasDue: boolean;
  onPick: (choice: DueChoice) => void;
  onClose: (restore: boolean) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<'list' | 'grid'>('list');
  const { min, max } = dueRange(new Date(now));
  const [cursor, setCursor] = useState<Date>(min);
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const placed = useRef<{ left: number; top: number } | null>(null);
  const stage = anchor.closest('.stage') as HTMLElement | null;
  const width = mode === 'grid' ? GRID_W : MENU_W;

  useLayoutEffect(() => {
    const el = menu.current;
    const a = anchor.getBoundingClientRect();
    const s = stage?.getBoundingClientRect();
    const scale = s && s.width > 0 ? s.width / STAGE_W : 1;
    const ox = s?.left ?? 0;
    const oy = s?.top ?? 0;
    const rib = document.querySelector('.rib');
    const floorPx = rib ? Math.min(510, (rib.getBoundingClientRect().top - oy) / scale - 8) : MENU_FLOOR;
    placed.current = { left: a.left, top: a.top };
    const height = el?.offsetHeight ?? 0;
    setAt(placeMenu({ left: (a.left - ox) / scale, top: (a.top - oy) / scale, bottom: (a.bottom - oy) / scale }, height, floorPx, width));
  }, [anchor, stage, mode, width, cursor.getMonth(), cursor.getFullYear()]); // eslint-disable-line react-hooks/exhaustive-deps

  // Focus: the first item of the list once placed; in the grid, the cursor day (after each move and each month change).
  const placedOnce = at !== null;
  useEffect(() => {
    if (!placedOnce) return;
    if (mode === 'list') menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [placedOnce, mode]);
  const key = dayKey(cursor);
  useEffect(() => {
    if (mode !== 'grid' || !placedOnce) return;
    menu.current?.querySelector<HTMLButtonElement>('[data-day][tabindex="0"]')?.focus();
  }, [mode, key, placedOnce]);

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
      if (!p || Math.abs(a.left - p.left) > 0.5 || Math.abs(a.top - p.top) > 0.5) closeRef.current(false);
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

  const listKeys = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.stopPropagation();
      e.preventDefault();
      onClose(true);
      return;
    }
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    let next = -1;
    if (e.key === 'ArrowDown') next = (i + 1) % items.length;
    else if (e.key === 'ArrowUp') next = (i - 1 + items.length) % items.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    items[next]?.focus();
  };

  const gridKeys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      // Back to the list; the row's own Escape and the menu's close are not for this one.
      e.stopPropagation();
      e.preventDefault();
      setMode('list');
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
      return;
    }
    const inGrid = (e.target as HTMLElement).closest('[data-day]') !== null;
    if (!inGrid) return;
    let next: Date | null = null;
    if (e.key === 'ArrowLeft') next = stepDay(cursor, -1, min, max);
    else if (e.key === 'ArrowRight') next = stepDay(cursor, 1, min, max);
    else if (e.key === 'ArrowUp') next = stepDay(cursor, -7, min, max);
    else if (e.key === 'ArrowDown') next = stepDay(cursor, 7, min, max);
    else if (e.key === 'PageUp') next = stepMonth(cursor, -1, min, max);
    else if (e.key === 'PageDown') next = stepMonth(cursor, 1, min, max);
    else if (e.key === 'Home') next = stepDay(cursor, -((cursor.getDay() + 6) % 7), min, max);
    else if (e.key === 'End') next = stepDay(cursor, 6 - ((cursor.getDay() + 6) % 7), min, max);
    if (!next) return;
    e.preventDefault();
    e.stopPropagation();
    setCursor(next);
  };

  const style = at ? { left: at.left, top: at.top, width } : { left: 0, top: 0, width, visibility: 'hidden' as const };
  const item = (label: string, choice: DueChoice, extra?: string) => (
    <button key={choice} type="button" role="menuitem" className={`tb-mi${extra ? ` ${extra}` : ''}`} data-due={choice} onClick={() => onPick(choice)}>
      {label}
    </button>
  );

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const canBack = new Date(year, month, 0) >= min;
  const canNext = new Date(year, month + 1, 1) <= max;
  const todayKey = dayKey(min);

  return createPortal(
    mode === 'list' ? (
      <div ref={menu} className="tb-menu tb-due-menu" role="menu" aria-label="Due date" style={style} onKeyDown={listKeys}>
        {item('Today', 'today')}
        {item('Tomorrow', 'tomorrow')}
        {item('Next week', 'next_week')}
        <button type="button" role="menuitem" className="tb-mi" data-due="pick" onClick={() => setMode('grid')}>
          <IconCalendar size={18} stroke={2} aria-hidden="true" />
          Pick a date
        </button>
        {hasDue && (
          <button type="button" role="menuitem" className="tb-mi tb-mi-clear" data-due="clear" onClick={() => onPick('clear')}>
            <IconX size={18} stroke={2} aria-hidden="true" />
            Clear due date
          </button>
        )}
      </div>
    ) : (
      <div ref={menu} className="tb-menu tb-due-menu tb-cal" role="dialog" aria-label="Pick a date" style={style} onKeyDown={gridKeys}>
        <div className="tb-cal-hd">
          <button type="button" className="tb-cal-nav" aria-label="Previous month" aria-disabled={canBack ? undefined : true} onClick={canBack ? () => setCursor(stepMonth(cursor, -1, min, max)) : undefined}>
            <IconChevronLeft size={20} stroke={2.5} aria-hidden="true" />
          </button>
          <span className="tb-cal-title" aria-live="polite">
            {MONTH_NAMES[month]} {year}
          </span>
          <button type="button" className="tb-cal-nav" aria-label="Next month" aria-disabled={canNext ? undefined : true} onClick={canNext ? () => setCursor(stepMonth(cursor, 1, min, max)) : undefined}>
            <IconChevronRight size={20} stroke={2.5} aria-hidden="true" />
          </button>
        </div>
        <div className="tb-cal-grid" role="grid" aria-label={`${MONTH_NAMES[month]} ${year}`}>
          <div className="tb-cal-row" role="row">
            {HEAD.map((h) => (
              <span key={h} className="tb-cal-dow" role="columnheader">
                {h}
              </span>
            ))}
          </div>
          {Array.from({ length: Math.ceil(monthCells(year, month).length / 7) }, (_, w) => (
            <div key={w} className="tb-cal-row" role="row">
              {monthCells(year, month)
                .slice(w * 7, w * 7 + 7)
                .map((d, i) => {
                  if (!d) return <span key={i} className="tb-cal-day blank" role="gridcell" aria-hidden="true" />;
                  const k = dayKey(d);
                  const off = d < min || d > max;
                  return (
                    <button
                      key={k}
                      type="button"
                      role="gridcell"
                      data-day={k}
                      className={`tb-cal-day${k === todayKey ? ' today' : ''}${off ? ' off' : ''}${k === key ? ' cur' : ''}`}
                      aria-label={`${dayWords(d)}${k === todayKey ? ', today' : ''}`}
                      aria-disabled={off ? true : undefined}
                      tabIndex={k === key ? 0 : -1}
                      onClick={off ? undefined : () => onPick(`date:${k}`)}
                    >
                      {d.getDate()}
                    </button>
                  );
                })}
            </div>
          ))}
        </div>
      </div>
    ),
    stage ?? document.body,
  );
}
