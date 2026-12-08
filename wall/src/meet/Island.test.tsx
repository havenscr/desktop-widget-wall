import { cleanup, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BRIEF_BUILDING, BRIEF_EMPTY } from '../bridge/devMocks/meetBrief';
import { Island } from './Island';

let live = false;
let brief: unknown;
vi.mock('../onair/useOnAirLiveReport', () => ({ useOnAirLive: () => live }));
vi.mock('./useBrief', () => ({ useBrief: () => brief }));

const draw = () => render(<Island details={null} checklist={{ state: 'missing', items: [], reason: null }} reloadSoon={() => {}} meetingId="m1" briefKey="k" />);

beforeEach(() => {
  live = false;
  brief = { out: BRIEF_EMPTY, err: null, gaveUp: false, retry: () => {} };
});

describe('Island brief lines', () => {
  it('empty mode names the contact until On Air is live, then only the on air line', () => {
    const { unmount } = draw();
    expect(screen.getByText(/No history yet with Northwind Outfitters/)).toBeTruthy();
    unmount();
    live = true;
    draw();
    expect(screen.queryByText(/Northwind/)).toBeNull();
    expect(screen.getByText(/Hidden while on air/)).toBeTruthy();
  });
});

describe('Island has no ask box (Ask moved to the right panel)', () => {
  const ask = () => screen.queryByLabelText('Ask about this meeting');

  it('empty mode keeps the arrows and the kinds and has no field', () => {
    brief = { out: BRIEF_EMPTY, err: null, gaveUp: false, retry: () => {} };
    render(<Island details={{ calledBy: null, people: [], peopleMore: 0, invite: 'Walk through the options.' }} checklist={{ state: 'ok', items: ['One'], reason: null }} reloadSoon={() => {}} meetingId="m1" briefKey="k" />);
    expect(ask()).toBeNull();
    expect(screen.getByRole('button', { name: 'Next' })).toBeTruthy();
    expect(screen.getByRole('tablist', { name: 'Kinds' })).toBeTruthy();
  });

  it('the how-to page has no field, and a failed refresh still shows its line', () => {
    draw();
    expect(ask()).toBeNull();
    cleanup();
    brief = { out: BRIEF_EMPTY, err: 'failed', gaveUp: false, retry: () => {} };
    render(<Island details={{ calledBy: null, people: [], peopleMore: 0, invite: 'Walk through the options.' }} checklist={{ state: 'ok', items: ['One'], reason: null }} reloadSoon={() => {}} meetingId="m1" briefKey="k" />);
    expect(ask()).toBeNull();
    expect(screen.getByText('Could not refresh')).toBeTruthy();
  });

  it('stays away while On Air is live, while the brief builds, when it is off and on an error', () => {
    live = true;
    draw();
    expect(ask()).toBeNull();
    cleanup();
    live = false;
    brief = { out: BRIEF_BUILDING, err: null, gaveUp: false, retry: () => {} };
    draw();
    expect(ask()).toBeNull();
    cleanup();
    brief = { out: null, err: 'off', gaveUp: false, retry: () => {} };
    draw();
    expect(ask()).toBeNull();
    cleanup();
    brief = { out: null, err: 'failed', gaveUp: false, retry: () => {} };
    draw();
    expect(ask()).toBeNull();
  });
});
