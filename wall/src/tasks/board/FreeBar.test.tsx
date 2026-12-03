import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { FreeBar, freeText } from './FreeBar';

afterEach(cleanup);

it('says the free time against the time on the board, in the thin bar', () => {
  expect(freeText(135, 210)).toBe('2h 15m free, 3h 30m on the board');
  const { container } = render(<FreeBar free={240} planned={60} />);
  expect(container.textContent).toBe('4h free, 1h on the board');
  expect((container.querySelector('.tp-free-bar > i') as HTMLElement).style.width).toBe('25%');
  expect(container.querySelector('.tp-free.over')).toBeNull();
});

it('is full and marked over when the board needs more than the day has', () => {
  const { container } = render(<FreeBar free={60} planned={180} />);
  expect((container.querySelector('.tp-free-bar > i') as HTMLElement).style.width).toBe('100%');
  expect(container.querySelector('.tp-free.over')).not.toBeNull();
});
