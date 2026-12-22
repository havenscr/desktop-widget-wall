import { useState } from 'react';
// @ts-ignore node's own file calls; this test reads the stylesheet as text.
import { readFileSync } from 'node:fs';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TaskItem } from '../model';
import { TALL_CLOSE_MS, TALL_OPEN_MS } from '../../unwind/spotify/model';
import { BoardLane } from './BoardLane';
import type { Lane } from './model';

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
function Board({ held = null, covered = false }: { held?: string | null; covered?: boolean }) {
  const [grown, setGrown] = useState<string | null>(null);
  return (
    <div className="tb-lanes">
      {[FITS, LONG, ALSO].map((l) => (
        <BoardLane key={l.id} lane={l} now={0} marks={MARKS} pendingIds={NONE} onOpen={() => {}} onDone={() => {}} onUndo={() => {}} grow={{ grown, setGrown, held, covered }} />
      ))}
    </div>
  );
}

const el = (id: string) => document.querySelector<HTMLElement>(`.tb-lane[data-lane="${id}"]`)!;
const grownNow = () => [...document.querySelectorAll<HTMLElement>('.tb-lane.grown')].map((l) => l.dataset.lane);
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  // jsdom lays nothing out: a lane is 430 px at rest and 588 grown, its rows 67 px each under a 60 px head.
  const tall = (e: HTMLElement) => (e.classList.contains('grown') ? 588 : REST);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('tb-lanes')) return REST;
    if (this.classList.contains('tb-list')) return tall(this.closest<HTMLElement>('.tb-lane')!) - HEAD;
    return 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.classList.contains('tb-lane')) return tall(this);
    return this.classList.contains('tb-row') ? ROW : 0;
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
  expect(grownNow()).toEqual([]);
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

it('grows to 588 px with the Watch card’s ease, and with none under reduced motion', () => {
  const css = readFileSync('src/styles/tasks.css', 'utf8');
  expect(/\.tb-lane\.grown \{([^}]*)\}/.exec(css)?.[1] ?? '').toMatch(/height: 588px;[\s\S]*height 240ms ease-out/);
  expect(css).toMatch(/transition: height 400ms ease-out/);
  expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.tb-lane,\s*\.tb-lane\.grown \{\s*transition: none;/);
});
