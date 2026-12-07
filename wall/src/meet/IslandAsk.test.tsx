import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRIEF_EMPTY } from '../bridge/devMocks/meetBrief';
import { mocks } from '../bridge/tauri';
import { usePlaceStore } from '../state/places';
import { Island } from './Island';

vi.mock('../onair/useOnAirLiveReport', () => ({ useOnAirLive: () => false }));
vi.mock('./useBrief', () => ({ useBrief: () => ({ out: BRIEF_EMPTY, err: null, gaveUp: false, retry: () => {} }) }));

const flush = () => act(async () => {});
let reply: ((v: unknown) => void) | null = null;

beforeEach(() => {
  usePlaceStore.setState({ active: 'meet' });
  mocks.set('wall2_meet_brief_health', () => ({ ask: { state: 'ready', name: 'Sonnet' } }));
  mocks.set('wall2_meet_brief_ask', () => new Promise((r) => (reply = r)));
});
afterEach(() => {
  mocks.clear();
  usePlaceStore.setState({ active: 'work' });
});

const draw = (withKinds: boolean) =>
  render(
    <Island
      details={withKinds ? { calledBy: null, people: [], peopleMore: 0, invite: 'Walk through the options.' } : null}
      checklist={withKinds ? { state: 'ok', items: ['One'], reason: null } : { state: 'missing', items: [], reason: null }}
      reloadSoon={() => {}}
      meetingId="m1"
      briefKey="k"
    />,
  );

describe.each([
  ['with kinds', true],
  ['with no kinds', false],
])('empty mode ask flow, %s', (_n, withKinds) => {
  it('shows progress, the answer, Back and Clear in the island body', async () => {
    draw(withKinds);
    await flush();
    const box = screen.getByLabelText('Ask about this meeting');
    fireEvent.change(box, { target: { value: 'What did we decide?' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await flush();
    expect(screen.getByText('What did we decide?')).toBeTruthy();
    expect(screen.getByText(/Asking/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    await act(async () => reply?.({ a: 'Ship it on Friday.', model: 'Sonnet' }));
    expect(screen.getByText('Ship it on Friday.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.queryByText('Ship it on Friday.')).toBeNull();
    // Ask again, then Clear leaves the panel too.
    fireEvent.change(screen.getByLabelText(/Ask a follow up|Ask about this meeting/), { target: { value: 'And then?' } });
    fireEvent.keyDown(screen.getByLabelText(/Ask a follow up|Ask about this meeting/), { key: 'Enter' });
    await flush();
    await act(async () => reply?.({ a: 'Nothing else.', model: 'Sonnet' }));
    expect(screen.getByText('Nothing else.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByText('Nothing else.')).toBeNull();
    expect(screen.getByLabelText('Ask about this meeting')).toBeTruthy();
  });
});
