import { expect, it } from 'vitest';
import { pageLane, type RowBox } from './pageLane';

const MORE = 40;
const rows = (...h: number[]): RowBox[] => {
  let top = 0;
  return h.map((height) => {
    const r = { top, height };
    top += height;
    return r;
  });
};
const total = (r: RowBox[]) => r[r.length - 1]!.top + r[r.length - 1]!.height;

it('shows everything when it fits', () => {
  const r = rows(50, 50);
  expect(pageLane(r, 0, total(r), 200, MORE)).toEqual({ winH: 100, hidden: 0, nextTop: null });
});

it('cuts the window to whole rows and counts the rest', () => {
  const r = rows(50, 50, 50, 50);
  expect(pageLane(r, 0, total(r), 160, MORE)).toEqual({ winH: 100, hidden: 2, nextTop: 100 });
});

it('shows a row taller than the lane from its top and still advances past it', () => {
  const r = rows(400, 50, 50);
  const p = pageLane(r, 0, total(r), 160, MORE);
  expect(p).toEqual({ winH: 120, hidden: 2, nextTop: 400 });
  expect(p.nextTop).toBeGreaterThan(0);
});

it('a lone huge row needs no more button and takes the whole lane', () => {
  const r = rows(600);
  expect(pageLane(r, 0, 600, 160, MORE)).toEqual({ winH: 160, hidden: 0, nextTop: null });
});

it('scrolled partway into a tall row, the window stays full and more moves below it', () => {
  const r = rows(400, 50, 50);
  const p = pageLane(r, 150, total(r), 160, MORE);
  expect(p.hidden).toBe(2);
  expect(p.nextTop).toBe(400);
});

it('paging from any top always moves forward until nothing is hidden', () => {
  const r = rows(300, 30, 90, 500, 20, 20, 130);
  let top = 0;
  for (let i = 0; i < 20; i++) {
    const p = pageLane(r, top, total(r), 140, MORE);
    if (p.nextTop === null) break;
    expect(p.nextTop).toBeGreaterThan(top);
    top = p.nextTop;
  }
  expect(pageLane(r, top, total(r), 140, MORE).hidden).toBe(0);
});

it('a short row scrolled partway moves the window to the next row top', () => {
  const r = rows(67, 67, 44);
  expect(pageLane(r, 127, total(r), 310, MORE)).toEqual({ winH: 44, hidden: 0, nextTop: null });
});
