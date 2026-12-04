import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { FreeBar, freeText, dayOverText, noCalendarText } from './FreeBar';

afterEach(cleanup);

const lanes = [
  { id: 'q1', minutes: 45 },
  { id: 'q2', minutes: 60 },
  { id: 'q3', minutes: 30 },
  { id: 'q4', minutes: 30 },
] as const;

it('says the free time against the time on the board, with the bar split by lane and the facts line', () => {
  expect(freeText(135, 210)).toBe('2h 15m free, 3h 30m on the board');
  expect(noCalendarText(165)).toBe('Calendar not read, 2h 45m on the board');
  expect(dayOverText(165)).toBe('Day over, 2h 45m on the board');
  const { container } = render(<FreeBar free={330} dayOver={false} lanes={lanes} facts={{ tomorrow: 3, noEstimate: 8 }} />);
  expect(container.querySelector('.tp-free-txt')?.textContent).toBe('5h 30m free, 2h 45m on the board');
  const widths = Array.from(container.querySelectorAll<HTMLElement>('.tp-free-bar > i')).map((i) => Math.round(parseFloat(i.style.width)));
  expect(widths).toEqual([14, 18, 9, 9]);
  expect(container.querySelector('.tp-free-facts')?.textContent).toBe('3 due tomorrow8 with no estimate');
  expect(container.querySelector('.tp-free.over')).toBeNull();
});

it('reads Day over with the lane split filling the bar when there is no free time to count', () => {
  const { container } = render(<FreeBar free={null} dayOver lanes={lanes} facts={{ tomorrow: 0, noEstimate: 0 }} />);
  expect(container.querySelector('.tp-free-txt')?.textContent).toBe('Day over, 2h 45m on the board');
  const sum = Array.from(container.querySelectorAll<HTMLElement>('.tp-free-bar > i')).reduce((a, i) => a + parseFloat(i.style.width), 0);
  expect(Math.round(sum)).toBe(100);
  expect(container.querySelector('.tp-free-facts')?.textContent).toBe('0 due tomorrow0 with no estimate');
});

it('is full and marked over when the board needs more than the day has', () => {
  const { container } = render(<FreeBar free={60} dayOver={false} lanes={[{ id: 'q1', minutes: 180 }]} facts={null} />);
  expect(container.querySelector('.tp-free.over')).not.toBeNull();
  expect(container.querySelector('.tp-free-txt')?.textContent).toBe('1h free, 3h on the board');
  expect(container.querySelector('.tp-free-plan')?.textContent).toBe('3h');
  expect((container.querySelector('.tp-free-bar > i') as HTMLElement).style.width).toBe('100%');
  expect(container.querySelector('.tp-free-facts')?.textContent).toBe('\u2013 due tomorrow\u2013 with no estimate');
});

it('says the calendar was not read, not that the day is over, when free is null before the day ends', () => {
  const { container } = render(<FreeBar free={null} dayOver={false} lanes={lanes} facts={{ tomorrow: 1, noEstimate: 2 }} />);
  expect(container.querySelector('.tp-free-txt')?.textContent).toBe('Calendar not read, 2h 45m on the board');
  const sum = Array.from(container.querySelectorAll<HTMLElement>('.tp-free-bar > i')).reduce((a, i) => a + parseFloat(i.style.width), 0);
  expect(Math.round(sum)).toBe(100);
});

it('draws each lane segment at its true share, with no flex shrink, so the 2 px gaps never add to the width', () => {
  const { container } = render(<FreeBar free={400} dayOver={false} lanes={lanes} facts={null} />);
  const widths = Array.from(container.querySelectorAll<HTMLElement>('.tp-free-bar > i')).map((i) => parseFloat(i.style.width));
  expect(widths[0]).toBeCloseTo((45 / 400) * 100, 5);
  expect(widths.reduce((a, b) => a + b, 0)).toBeCloseTo((165 / 400) * 100, 5);
});
