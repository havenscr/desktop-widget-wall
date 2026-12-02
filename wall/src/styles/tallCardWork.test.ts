// @ts-ignore node's own file call; the stylesheet is read as text.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// The tall music card hides the work layer, so it stays 624 px high. Before that, the layer cut it to 506 px, so an opened playlist's head column cannot keep its
// full-height layout. This pins the CSS; the measured proof is the tall-card-work-layer area of the browser fit check.
const css = (readFileSync('src/styles/unwind-work.css', 'utf8') as string).replace(/\r\n/g, '\n');
const shown = ".main[data-place='unwind'][data-work-shown]";

it('the tall card keeps its full height: no cut rule for the layer-shown state', () => {
  expect(css).not.toContain(`${shown} .sp-card.tall`);
  expect(css).not.toContain('height: 506px');
});

it('no compact head, no shrinking cover: a tall card never meets the layer', () => {
  expect(css).not.toContain('data-compact');
  expect(css).not.toContain('data-fading');
  expect(css).not.toContain('72px !important');
  const songs = (readFileSync('src/unwind/ytmusic/YtSongs.tsx', 'utf8') as string).replace(/\r\n/g, '\n');
  expect(songs).not.toContain('data-compact');
  expect(songs).not.toContain('data-fading');
});

it('the lifted bottom row drops with the card: the lift is off while the pointer is in the card, it is tall or it shrinks back', () => {
  expect(css).toContain(`${shown}:not(:has(.sp-card.tall, .sp-card.ptr, .sp-card.settle)) .u-foot`);
  expect(css).toContain(`${shown}:not(:has(.sp-card.tall, .sp-card.ptr, .sp-card.settle)) .u-office-slot`);
});
