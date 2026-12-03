import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { TaskItem } from '../model';
import { BoardLane } from './BoardLane';
import type { Lane } from './model';

const task = (id: string): TaskItem => ({ id, title: `Task ${id}`, due_at: null, due_is_all_day: true, quadrant: 'q4', est: null, tags: [] });
const lane = (ids: string[]): Lane => ({ id: 'q4', title: 'Neither', tasks: ids.map(task), minutes: 0 }) as Lane;

const ROOM = 426;
const SHORT = 150;
const OPEN = 270;
/** Rows whose id starts with x are this tall, so a lane can fill its room almost exactly. */
const TINY = 40;

/** A small layout engine: rows stack at SHORT px (TINY px for an x id, OPEN px when open), the list window is its style height (the lane's room until one is set), scrollTop is clamped. */
function layout() {
  const scroll = new WeakMap<Element, number>();
  const heightOf = (el: HTMLElement) => (el.hasAttribute('data-open') ? OPEN : el.getAttribute('data-task')?.startsWith('x') ? TINY : SHORT);
  const content = (list: HTMLElement) => Array.from(list.children).reduce((n, c) => n + heightOf(c as HTMLElement), 0);
  const winOf = (el: HTMLElement) => (el.classList.contains('tb-list') ? (el.style.height ? parseFloat(el.style.height) : ROOM) : ROOM);
  const spies = [
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return winOf(this);
    }),
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return content(this);
    }),
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      const kids = Array.from(this.parentElement?.children ?? []) as HTMLElement[];
      return kids.slice(0, kids.indexOf(this)).reduce((n, c) => n + heightOf(c), 0);
    }),
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return heightOf(this);
    }),
    vi.spyOn(HTMLElement.prototype, 'scrollTop', 'get').mockImplementation(function (this: HTMLElement) {
      return scroll.get(this) ?? 0;
    }),
    vi.spyOn(HTMLElement.prototype, 'scrollTop', 'set').mockImplementation(function (this: HTMLElement, v: number) {
      scroll.set(this, Math.max(0, Math.min(v, content(this) - winOf(this))));
    }),
  ];
  return () => spies.forEach((s) => s.mockRestore());
}

const props = (l: Lane, openId: string | null) => (
  <BoardLane
    lane={l}
    now={Date.now()}
    marks={{}}
    pendingIds={new Set()}
    openId={openId}
    nowIds={new Set()}
    nowFull={false}
    onToggle={() => {}}
    onDone={() => {}}
    onUndo={() => {}}
    onNow={() => {}}
    onNowOut={() => {}}
    moving={new Set()}
    moveErrors={{}}
    onMove={() => {}}
    dueBusy={new Set()}
    dueErrors={{}}
    onDue={() => {}}
    estBusy={new Set()}
    estErrors={{}}
    onEstimate={() => {}}
  />
);

afterEach(cleanup);

it('a row that lands open below the lane window is brought wholly into view', () => {
  const undo = layout();
  try {
    const { rerender } = render(props(lane(['a', 'b', 'c', 'd']), null));
    // The moved row lands second of five: its bottom (420) is inside the lane's 426 px before the window is cut, then the window cut after the first row.
    rerender(props(lane(['a', 'm', 'b', 'c', 'd']), 'm'));
    const list = document.querySelector('.tb-list') as HTMLElement;
    const open = list.querySelector('[data-open]') as HTMLElement;
    const st = list.scrollTop;
    expect(st).toBe(open.offsetTop);
    expect(open.offsetTop).toBeGreaterThanOrEqual(st);
    expect(open.offsetTop + open.offsetHeight).toBeLessThanOrEqual(st + list.clientHeight + 1);
  } finally {
    undo();
  }
});

it('a row that lands open in a lane that fit whole is brought into view once the window is cut', () => {
  const undo = layout();
  try {
    // The lane fits its room uncut (420 of 426 px). The moved row lands second, wholly inside that uncut height, and the same commit's measure
    // cuts the window to the first row: the row must be judged against the cut window, not the old height.
    const { rerender } = render(props(lane(['a', 'b', 'x1', 'x2', 'x3']), null));
    rerender(props(lane(['a', 'm', 'b', 'x1', 'x2', 'x3']), 'm'));
    const list = document.querySelector('.tb-list') as HTMLElement;
    const open = list.querySelector('[data-open]') as HTMLElement;
    expect(list.scrollTop).toBe(open.offsetTop);
    expect(open.offsetTop + open.offsetHeight).toBeLessThanOrEqual(list.scrollTop + list.clientHeight + 1);
  } finally {
    undo();
  }
});

it('an open row the re-read sorts lower is brought into view again', () => {
  const undo = layout();
  try {
    const { rerender } = render(props(lane(['m', 'a', 'b', 'c', 'd']), 'm'));
    rerender(props(lane(['a', 'b', 'c', 'm', 'd']), 'm'));
    const list = document.querySelector('.tb-list') as HTMLElement;
    const open = list.querySelector('[data-open]') as HTMLElement;
    expect(open.offsetTop).toBeGreaterThanOrEqual(list.scrollTop);
    expect(open.offsetTop + open.offsetHeight).toBeLessThanOrEqual(list.scrollTop + list.clientHeight + 1);
  } finally {
    undo();
  }
});

it('a lane paged on from an unchanged open row is left where the reader put it', () => {
  const undo = layout();
  try {
    const l = lane(['m', 'a', 'b', 'c', 'd']);
    const { rerender } = render(props(l, 'm'));
    const list = document.querySelector('.tb-list') as HTMLElement;
    list.scrollTop = 270;
    rerender(props(lane(['m', 'a', 'b', 'c', 'd']), 'm'));
    expect(list.scrollTop).toBe(270);
  } finally {
    undo();
  }
});
