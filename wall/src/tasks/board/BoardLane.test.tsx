import { act, cleanup, render } from '@testing-library/react';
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

/** A small layout engine: rows stack at SHORT px (TINY px for an x id, OPEN px when open), the list is the lane's room tall, scrollTop is clamped. */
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
    onToggle={() => {}}
    onDone={() => {}}
    onUndo={() => {}}
    moving={new Set()}
    moveErrors={{}}
    onMove={() => {}}
    dueBusy={new Set()}
    dueErrors={{}}
    onDue={() => {}}
    estBusy={new Set()}
    estErrors={{}}
    onEstimate={() => {}}
    tagBusy={new Set()}
    tagErrors={{}}
    onTags={() => {}}
    subBusy={new Set()}
    subErrors={{}}
    onSubtask={() => {}}
  />
);

afterEach(cleanup);

it('a row that lands open below the lane foot is brought wholly into view', () => {
  const undo = layout();
  try {
    const { rerender } = render(props(lane(['a', 'b', 'c', 'd']), null));
    // The moved row lands third of five: its bottom (570) is past the lane's 426 px.
    rerender(props(lane(['a', 'b', 'm', 'c', 'd']), 'm'));
    const list = document.querySelector('.tb-list') as HTMLElement;
    const open = list.querySelector('[data-open]') as HTMLElement;
    expect(list.scrollTop).toBe(open.offsetTop);
    expect(open.offsetTop + open.offsetHeight).toBeLessThanOrEqual(list.scrollTop + list.clientHeight + 1);
  } finally {
    undo();
  }
});

it('an open row that ends inside the foot fade band, with rows below, is scrolled up so its last line is clear of the fade', () => {
  const undo = layout();
  try {
    const { rerender } = render(props(lane(['x1', 'x2', 'x3', 'm', 'c', 'd']), null));
    // The row spans 120 to 390: inside the lane's 426 px, but in the 64 px fade over its foot (362 to 426).
    rerender(props(lane(['x1', 'x2', 'x3', 'm', 'c', 'd']), 'm'));
    const list = document.querySelector('.tb-list') as HTMLElement;
    const open = list.querySelector('[data-open]') as HTMLElement;
    expect(list.scrollTop).toBe(open.offsetTop);
    expect(open.offsetTop + open.offsetHeight).toBeLessThanOrEqual(list.scrollTop + list.clientHeight - 64);
  } finally {
    undo();
  }
});

it('an open row that grows past the lane foot (an error line under it) is scrolled whole again', () => {
  const undo = layout();
  const observers: (() => void)[] = [];
  const real = globalThis.ResizeObserver;
  globalThis.ResizeObserver = class {
    constructor(cb: () => void) {
      observers.push(cb);
    }
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver;
  try {
    render(props(lane(['x1', 'm', 'b', 'c']), 'm'));
    const list = document.querySelector('.tb-list') as HTMLElement;
    const open = list.querySelector('[data-open]') as HTMLElement;
    // Whole to begin with (40 to 310, clear of the fade); then the row is 80 px taller, so its foot is past the lane's fade.
    expect(list.scrollTop).toBe(0);
    let grown = false;
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hasAttribute('data-open') ? (grown ? OPEN + 80 : OPEN) : this.getAttribute('data-task')?.startsWith('x') ? TINY : SHORT;
    });
    grown = true;
    act(() => observers.forEach((cb) => (cb as (e: unknown) => void)([{ contentRect: { width: 1 } }])));
    expect(list.scrollTop).toBe(open.offsetTop);
  } finally {
    globalThis.ResizeObserver = real;
    undo();
    vi.restoreAllMocks();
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
