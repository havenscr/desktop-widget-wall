import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRIEF_EMPTY } from '../bridge/devMocks/meetBrief';
import { mocks } from '../bridge/tauri';
import { HoverTipLayer, resetTip, TIP_DELAY_MS } from '../ui/HoverTip';
import { Island } from './Island';
import type { MeetingDetails } from './model';

let live = false;
vi.mock('../onair/useOnAirLiveReport', () => ({ useOnAirLive: () => live }));
vi.mock('./useBrief', () => ({ useBrief: () => ({ out: BRIEF_EMPTY, err: null, gaveUp: false, retry: () => {} }) }));

const ADDR = 'dana.whitfield@contoso.example';
const details: MeetingDetails = {
  calledBy: 'Casey Rowe',
  people: [
    { name: 'Dana Whitfield', reply: 'yes', key: 'p1-0' },
    { name: 'Robin Okafor', reply: 'yes', key: null },
  ],
  peopleMore: 0,
  invite: null,
};
const draw = () => render(<><HoverTipLayer /><Island details={details} checklist={{ state: 'missing', items: [], reason: null }} reloadSoon={() => {}} meetingId="m1" briefKey="k" /></>);
const flush = () => act(async () => {});

let addrCalls = 0;
let actions: string[] = [];
beforeEach(() => {
  live = false;
  addrCalls = 0;
  actions = [];
  mocks.set('wall2_meet_person_address', () => {
    addrCalls += 1;
    return { address: ADDR };
  });
  mocks.set('wall2_meet_person_action', (args) => {
    actions.push(String(args?.action));
  });
});
afterEach(() => {
  mocks.clear();
  resetTip();
});

describe('people pane contact keys', () => {
  it('draws Email and Teams on every row, dim and inert with no address', async () => {
    draw();
    await flush();
    expect(screen.getByLabelText('Email Dana Whitfield').getAttribute('data-off')).toBeNull();
    expect(screen.getByLabelText('Message Dana Whitfield on Teams')).toBeTruthy();
    const off = screen.getByLabelText('Email Robin Okafor');
    expect(off.getAttribute('data-off')).toBe('true');
    fireEvent.click(off);
    await flush();
    expect(actions).toEqual([]);
    fireEvent.click(screen.getByLabelText('Message Dana Whitfield on Teams'));
    await flush();
    expect(actions).toEqual(['teams']);
  });

  it('asks for the address only on the first hover, once', async () => {
    draw();
    await flush();
    expect(addrCalls).toBe(0);
    const name = screen.getByText('Dana Whitfield');
    fireEvent.mouseEnter(name);
    await flush();
    fireEvent.mouseLeave(name);
    fireEvent.mouseEnter(name);
    await flush();
    expect(addrCalls).toBe(1);
  });

  it('click on the name copies and says Copied', async () => {
    draw();
    fireEvent.click(screen.getByText('Dana Whitfield'));
    await flush();
    expect(actions).toEqual(['copy']);
    expect(screen.getByText('Copied')).toBeTruthy();
  });

  it('while on air asks for no address and the keys still work', async () => {
    live = true;
    draw();
    fireEvent.mouseEnter(screen.getByText('Dana Whitfield'));
    await flush();
    expect(addrCalls).toBe(0);
    expect(document.body.innerHTML).not.toContain(ADDR);
    fireEvent.click(screen.getByLabelText('Email Dana Whitfield'));
    await flush();
    expect(actions).toEqual(['email']);
  });

  it('the open tip shows the address once a slow lookup finishes', async () => {
    vi.useFakeTimers();
    try {
      let resolve: (v: { address: string }) => void = () => {};
      mocks.set('wall2_meet_person_address', () => new Promise((r) => (resolve = r)));
      draw();
      fireEvent.mouseEnter(screen.getByText('Dana Whitfield'));
      await act(async () => void vi.advanceTimersByTime(TIP_DELAY_MS + 10));
      expect(document.body.textContent).toContain('Looking up the address');
      await act(async () => resolve({ address: ADDR }));
      expect(document.body.textContent).toContain(ADDR);
      expect(document.body.textContent).not.toContain('Looking up the address');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a hover while on air does not stick: the next hover after it ends asks', async () => {
    live = true;
    const ui = draw();
    fireEvent.mouseEnter(screen.getByText('Dana Whitfield'));
    await flush();
    expect(addrCalls).toBe(0);
    live = false;
    ui.rerender(<><HoverTipLayer /><Island details={details} checklist={{ state: 'missing', items: [], reason: null }} reloadSoon={() => {}} meetingId="m1" briefKey="k" /></>);
    fireEvent.mouseLeave(screen.getByText('Dana Whitfield'));
    fireEvent.mouseEnter(screen.getByText('Dana Whitfield'));
    await flush();
    expect(addrCalls).toBe(1);
  });

  it('on air the name does not copy, and an open tip drops the address', async () => {
    vi.useFakeTimers();
    try {
      const ui = draw();
      fireEvent.mouseEnter(screen.getByText('Dana Whitfield'));
      await act(async () => void vi.advanceTimersByTime(TIP_DELAY_MS + 10));
      expect(document.body.textContent).toContain(ADDR);
      live = true;
      ui.rerender(<><HoverTipLayer /><Island details={details} checklist={{ state: 'missing', items: [], reason: null }} reloadSoon={() => {}} meetingId="m1" briefKey="k" /></>);
      await act(async () => {});
      expect(document.body.textContent).not.toContain(ADDR);
      expect(document.body.textContent).toContain('Address hidden while on air');
      fireEvent.click(screen.getByText('Dana Whitfield'));
      await act(async () => {});
      expect(actions).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});
