import { useState } from 'react';
// @ts-ignore node's own file calls; this test reads the stylesheet as text.
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TaskItem } from '../model';
import { TALL_CLOSE_MS, TALL_OPEN_MS } from '../../unwind/spotify/model';
import { BoardLane } from './BoardLane';
import type { Lane } from './model';
import { LANE_GROW_PX } from './useLaneGrow';

const ROW = 67;
const REST = 430;
const HEAD = 60;
const task = (id: string): TaskItem => ({ id, title: `Task ${id}`, due_at: null, due_is_all_day: true, quadrant: 'q4', est: null, tags: [] });
const lane = (id: string, n: number): Lane => ({ id, title: id, tasks: Array.from({ length: n }, (_, i) => task(`${id}-${i}`)), minutes: 0 }) as unknown as Lane;
const LONG = lane('q3', 26);
const ALSO = lane('q4', 9);
const FITS = lane('q1', 5);
const NONE = new Set<string>();
const MARKS = {};

/** The board: three lanes, one grown at a time, with what is open over it. */
function Board({ held = null, covered = false, long = LONG, first = FITS }: { held?: string | null; covered?: boolean; long?: Lane; first?: Lane }) {
  const [grown, setGrown] = useState<string | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  return (
    <div className="tb-lanes">
      {[first, long, ALSO].map((l) => (
        <BoardLane key={l.id} lane={l} now={0} marks={MARKS} pendingIds={NONE} onOpen={() => {}} onDone={() => {}} onUndo={() => {}} grow={{ grown, setGrown, pointed, setPointed, held, covered }} />
      ))}
    </div>
  );
}

const el = (id: string) => document.querySelector<HTMLElement>(`.tb-lane[data-lane="${id}"]`)!;
const grownNow = () => [...document.querySelectorAll<HTMLElement>('.tb-lane.grown')].map((l) => l.dataset.lane);
const listOf = (id: string) => el(id).querySelector<HTMLElement>('.tb-list')!;
const tallOf = (id: string) => el(id).offsetHeight;
/** Blank room drawn under the lane's last row. */
const blank = (id: string) => Math.max(0, listOf(id).clientHeight - (listOf(id).children.length * ROW - listOf(id).scrollTop));
/** The scroll offset of a list at the end of its rows, `n` of them, in a lane at rest. */
const endOf = (n: number) => n * ROW - (REST - HEAD);
const scrollTo = (id: string, y: number) => {
  listOf(id).scrollTop = y;
  fireEvent.scroll(listOf(id));
};
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  // jsdom lays nothing out: a lane is 430 px at rest and as much taller as it was told, its rows 67 px each under a 60 px head.
  const tall = (e: HTMLElement) => REST + (parseFloat(e.style.getPropertyValue('--grow')) || 0);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('tb-lanes')) return REST;
    if (this.classList.contains('tb-list')) return tall(this.closest<HTMLElement>('.tb-lane')!) - HEAD;
    return 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('tb-lane')) return tall(this);
    return this.classList.contains('tb-row') ? ROW : 0;
  });
  // As the browser does it: the scroll offset never passes the rows less the list's height.
  const at = new WeakMap<Element, number>();
  const full = (e: Element) => Math.max(e.children.length * ROW, e.clientHeight);
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    return this.classList.contains('tb-list') ? full(this) : 0;
  });
  vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(function (this: Element) {
    const top = Math.min(at.get(this) ?? 0, full(this) - this.clientHeight);
    at.set(this, top);
    return top;
  });
  vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(function (this: Element, y: number) {
    at.set(this, y);
  });
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('tb-row') ? [...this.parentElement!.children].indexOf(this) * ROW : 0;
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('a lane with more rows than fit grows after the Watch card’s wait and shrinks after its hold', () => {
  render(<Board />);
  fireEvent.pointerEnter(el('q3'));
  wait(TALL_OPEN_MS - 1);
  expect(grownNow()).toEqual([]);
  wait(1);
  expect(grownNow()).toEqual(['q3']);
  fireEvent.pointerLeave(el('q3'));
  wait(TALL_CLOSE_MS - 1);
  expect(grownNow()).toEqual(['q3']);
  wait(1);
  expect(grownNow()).toEqual([]);
});

it('a lane whose rows all fit stays still, and one whose rows only fit once grown stays grown', () => {
  render(<Board />);
  fireEvent.pointerEnter(el('q1'));
  wait(5000);
  expect(grownNow()).toEqual([]);
  fireEvent.pointerLeave(el('q1'));
  // Seven rows would fit a grown lane, not a resting one.
  cleanup();
  LONG.tasks.splice(7);
  render(<Board />);
  fireEvent.pointerEnter(el('q3'));
  wait(5000);
  expect(grownNow()).toEqual(['q3']);
  LONG.tasks.push(...lane('q3', 26).tasks.slice(7));
});

it('keyboard focus inside grows a lane at once and holds it; only one lane is grown when the pointer rests on another', () => {
  render(<Board />);
  const button = el('q3').querySelector<HTMLElement>('.tb-main')!;
  act(() => button.focus());
  expect(grownNow()).toEqual(['q3']);
  wait(5000);
  expect(grownNow()).toEqual(['q3']);
  fireEvent.pointerEnter(el('q4'));
  wait(TALL_OPEN_MS);
  expect(grownNow()).toEqual(['q4']);
  fireEvent.pointerLeave(el('q4'));
  wait(TALL_CLOSE_MS);
  // The pointer has let go, and keyboard focus still holds the first lane.
  expect(grownNow()).toEqual(['q3']);
  act(() => button.blur());
  wait(TALL_CLOSE_MS);
  expect(grownNow()).toEqual([]);
});

it('the pointer moving on from a grown lane to a third one grows that one, and the lane with keyboard focus waits', () => {
  render(<Board first={lane('q1', 9)} />);
  act(() => el('q3').querySelector<HTMLElement>('.tb-main')!.focus());
  fireEvent.pointerEnter(el('q4'));
  wait(TALL_OPEN_MS);
  expect(grownNow()).toEqual(['q4']);
  fireEvent.pointerLeave(el('q4'));
  fireEvent.pointerEnter(el('q1'));
  const seen = new Set<string>();
  for (let t = 0; t < TALL_OPEN_MS; t += 10) {
    wait(10);
    grownNow().forEach((l) => seen.add(l!));
  }
  expect(grownNow()).toEqual(['q1']);
  expect([...seen]).toEqual(['q4', 'q1']);
  // The pointer lets go of the third lane, so keyboard focus grows its own again.
  fireEvent.pointerLeave(el('q1'));
  wait(TALL_CLOSE_MS);
  expect(grownNow()).toEqual(['q3']);
});

it('the lane with keyboard focus grows again when the pointer leaves the third lane before that one grew', () => {
  render(<Board first={lane('q1', 9)} />);
  act(() => el('q3').querySelector<HTMLElement>('.tb-main')!.focus());
  fireEvent.pointerEnter(el('q4'));
  wait(TALL_OPEN_MS);
  fireEvent.pointerLeave(el('q4'));
  fireEvent.pointerEnter(el('q1'));
  wait(TALL_CLOSE_MS + 50);
  expect(grownNow()).toEqual([]);
  fireEvent.pointerLeave(el('q1'));
  expect(grownNow()).toEqual(['q3']);
});

it('the lane with keyboard focus grows again when the third lane loses the rows it would have grown for', () => {
  const { rerender } = render(<Board first={lane('q1', 9)} />);
  act(() => el('q3').querySelector<HTMLElement>('.tb-main')!.focus());
  fireEvent.pointerEnter(el('q4'));
  wait(TALL_OPEN_MS);
  fireEvent.pointerLeave(el('q4'));
  fireEvent.pointerEnter(el('q1'));
  wait(TALL_CLOSE_MS + 50);
  expect(grownNow()).toEqual([]);
  rerender(<Board first={FITS} />);
  expect(grownNow()).toEqual(['q3']);
});

it('keyboard focus growing one lane does not cancel the wait of the lane the pointer has just come to rest on', () => {
  render(<Board />);
  fireEvent.pointerEnter(el('q4'));
  wait(TALL_OPEN_MS - 300);
  act(() => el('q3').querySelector<HTMLElement>('.tb-main')!.focus());
  expect(grownNow()).toEqual(['q3']);
  wait(300);
  expect(grownNow()).toEqual(['q4']);
});

it('grows by what is hidden below: 158 px in the middle of its rows, less near their end, nothing at the end', () => {
  for (const [up, grow] of [[1000, 158], [158, 158], [100, 100], [ROW, ROW], [0, 0]] as const) {
    render(<Board />);
    scrollTo('q3', endOf(26) - up);
    fireEvent.pointerEnter(el('q3'));
    wait(TALL_OPEN_MS);
    expect(tallOf('q3')).toBe(REST + grow);
    expect(grownNow()).toEqual(grow > 0 ? ['q3'] : []);
    expect(listOf('q3').scrollTop).toBe(endOf(26) - up);
    expect(blank('q3')).toBe(0);
    fireEvent.pointerLeave(el('q3'));
    wait(TALL_CLOSE_MS);
    expect(tallOf('q3')).toBe(REST);
    expect(listOf('q3').scrollTop).toBe(endOf(26) - up);
    cleanup();
  }
});

it('a lane at the end of its rows takes no grown place: the other lane stays grown, until there is something to grow by', () => {
  render(<Board />);
  scrollTo('q4', endOf(9));
  const button = el('q3').querySelector<HTMLElement>('.tb-main')!;
  act(() => button.focus());
  expect(grownNow()).toEqual(['q3']);
  fireEvent.pointerEnter(el('q4'));
  wait(TALL_OPEN_MS + TALL_CLOSE_MS);
  expect(grownNow()).toEqual(['q3']);
  expect(tallOf('q3')).toBe(REST + LANE_GROW_PX);
  // Its rows scrolled up under the pointer: now it has rows hidden below, and takes the place.
  scrollTo('q4', endOf(9) - ROW);
  expect(grownNow()).toEqual(['q4']);
  expect(tallOf('q4')).toBe(REST + ROW);
});

it('while it is held, a lane grows further as its rows are scrolled up and never gets shorter as they are scrolled down', () => {
  render(<Board />);
  scrollTo('q3', 99999);
  fireEvent.pointerEnter(el('q3'));
  wait(TALL_OPEN_MS);
  expect(tallOf('q3')).toBe(REST);
  scrollTo('q3', endOf(26) - 60);
  expect(tallOf('q3')).toBe(REST + 60);
  scrollTo('q3', 99999);
  expect(tallOf('q3')).toBe(REST + 60);
  expect(blank('q3')).toBe(0);
  scrollTo('q3', 0);
  expect(tallOf('q3')).toBe(REST + LANE_GROW_PX);
  fireEvent.pointerLeave(el('q3'));
  wait(TALL_CLOSE_MS);
  // The next hold starts from what is hidden then, not from the last height.
  scrollTo('q3', 99999);
  fireEvent.pointerEnter(el('q3'));
  wait(TALL_OPEN_MS);
  expect(tallOf('q3')).toBe(REST);
});

it('one row too many grows a lane by that row, with no blank under it', () => {
  render(<Board long={lane('q3', 6)} />);
  fireEvent.pointerEnter(el('q3'));
  wait(TALL_OPEN_MS);
  expect(tallOf('q3')).toBe(REST + endOf(6));
  expect(blank('q3')).toBe(0);
});

it('rows that go away while a lane is held leave its height; rows that arrive may raise it', () => {
  const r = render(<Board long={lane('q3', 6)} />);
  fireEvent.pointerEnter(el('q3'));
  wait(TALL_OPEN_MS);
  r.rerender(<Board long={lane('q3', 7)} />);
  expect(tallOf('q3')).toBe(REST + endOf(7));
  r.rerender(<Board long={lane('q3', 6)} />);
  expect(tallOf('q3')).toBe(REST + endOf(7));
});

it('a refresh that leaves rows that fit keeps a grown lane under its open menu, and lets it go when the menu closes', () => {
  const r = render(<Board />);
  fireEvent.pointerEnter(el('q3'));
  wait(TALL_OPEN_MS);
  r.rerender(<Board held="q3" />);
  r.rerender(<Board held="q3" long={lane('q3', 4)} />);
  wait(5000);
  expect(grownNow()).toEqual(['q3']);
  r.rerender(<Board long={lane('q3', 4)} />);
  expect(grownNow()).toEqual([]);
});

it('a focused row that is removed lets its lane go after the usual wait', () => {
  const r = render(<Board />);
  act(() => el('q3').querySelector<HTMLElement>('.tb-main')!.focus());
  expect(grownNow()).toEqual(['q3']);
  // The browser sends no blur for a removed element (jsdom does), so it is stopped here.
  const stop = (e: Event) => e.stopImmediatePropagation();
  for (const type of ['blur', 'focusout']) window.addEventListener(type, stop, true);
  r.rerender(<Board long={{ ...LONG, tasks: LONG.tasks.slice(1) }} />);
  for (const type of ['blur', 'focusout']) window.removeEventListener(type, stop, true);
  expect(document.activeElement).toBe(document.body);
  wait(TALL_CLOSE_MS - 1);
  expect(grownNow()).toEqual(['q3']);
  wait(1);
  expect(grownNow()).toEqual([]);
});

it('rows that change leave a lane grown while the pointer or keyboard focus is still on it', () => {
  const r = render(<Board />);
  fireEvent.pointerEnter(el('q3'));
  wait(TALL_OPEN_MS);
  r.rerender(<Board long={{ ...LONG, tasks: LONG.tasks.slice(1) }} />);
  wait(5000);
  expect(grownNow()).toEqual(['q3']);
});

it('its open row menu or checklist holds a grown lane, and no other lane grows under it; the editor sends every lane to rest', () => {
  const r = render(<Board />);
  fireEvent.pointerEnter(el('q3'));
  wait(TALL_OPEN_MS);
  r.rerender(<Board held="q3" />);
  fireEvent.pointerLeave(el('q3'));
  fireEvent.pointerEnter(el('q4'));
  wait(5000);
  expect(grownNow()).toEqual(['q3']);
  r.rerender(<Board />);
  wait(TALL_OPEN_MS);
  expect(grownNow()).toEqual(['q4']);
  r.rerender(<Board covered />);
  expect(grownNow()).toEqual([]);
});

it('a menu opened before the lane grew leaves it at rest, so the row stays under its menu', () => {
  const r = render(<Board />);
  fireEvent.pointerEnter(el('q3'));
  wait(TALL_OPEN_MS - 200);
  r.rerender(<Board held="q3" />);
  wait(5000);
  expect(grownNow()).toEqual([]);
});

it('grows to 588 px at most with the Watch card’s ease, and with none under reduced motion', () => {
  expect(REST + LANE_GROW_PX).toBe(588);
  const css = readFileSync('src/styles/tasks.css', 'utf8');
  expect(/\.tb-lane\.grown \{([^}]*)\}/.exec(css)?.[1] ?? '').toMatch(/height: calc\(100% \+ var\(--grow\)\);[\s\S]*height 240ms ease-out/);
  expect(css).toMatch(/transition: height 400ms ease-out/);
  expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.tb-lane,\s*\.tb-lane\.grown \{\s*transition: none;/);
});
