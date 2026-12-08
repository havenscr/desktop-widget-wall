import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskAllAnswer, AskSource } from '../bridge/ask';
import { mocks } from '../bridge/tauri';
import { Rail } from '../rail/Rail';
import { usePlaceStore } from '../state/places';
import { AskChat, PanelSwitch } from './AskChat';
import { AskOverlay } from './AskOverlay';
import { kindLine, msToMidnight, searchingLine, shortDate } from './model';
import { resetAsk, useAskStore } from './store';

let live = false;
vi.mock('../onair/useOnAirLiveReport', () => ({ useOnAirLive: () => live }));

const flush = () => act(async () => {});
const row = (over: Partial<AskSource> = {}): AskSource => ({ kind: 'mail', title: 'Re: delivery schedule', who: 'Dana Whitlock', domain: '', date: '2026-12-02', external: false, unverified: false, preview: 'Moving it to Jan 13.', ...over });
const ANSWER: AskAllAnswer = {
  a: 'Dana moved it to Jan 13.',
  model: 'Sonnet',
  sources: [
    row({ kind: 'mail', title: 'Updated payment details', domain: 'billing.example', external: true, unverified: true, preview: 'New bank details.' }),
    row(),
    row({ kind: 'notes', title: 'Contoso weekly call', date: '2026-11-18' }),
    row({ kind: 'chat', title: 'Fourth row' }),
  ],
};

let calls: { q: string; turns: unknown; key: unknown }[] = [];
let replies: ((v: unknown) => void)[] = [];
let fails: ((e: unknown) => void)[] = [];

beforeEach(() => {
  live = false;
  calls = [];
  replies = [];
  fails = [];
  resetAsk();
  usePlaceStore.setState({ active: 'work' });
  mocks.set(
    'wall2_ask',
    (args) =>
      new Promise((resolve, reject) => {
        calls.push(args as (typeof calls)[number]);
        replies.push(resolve);
        fails.push(reject);
      }),
  );
});
afterEach(() => {
  cleanup();
  mocks.clear();
  vi.useRealTimers();
});

const chat = (key: string | null = 'k1') => render(<AskChat meetingKey={key} head={<span>Head</span>} />);
const ask = async (q: string) => {
  const box = screen.getByLabelText('Ask anything');
  fireEvent.change(box, { target: { value: q } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await flush();
};

describe('Ask model words', () => {
  it('short dates, the kind line with the domain only when external, the waiting line, midnight', () => {
    expect(shortDate('2026-12-02')).toBe('Dec 2');
    expect(shortDate('2026-13-02')).toBeNull();
    expect(shortDate('')).toBeNull();
    expect(kindLine(row())).toBe('Email · Dec 2');
    expect(kindLine(row({ domain: 'billing.example' }))).toBe('Email · Dec 2');
    expect(kindLine(row({ domain: 'billing.example', external: true }))).toBe('Email · billing.example · Dec 2');
    expect(kindLine(row({ kind: 'notes', date: '' }))).toBe('Krisp');
    // An outside source whose domain failed the check (Rust sends it empty) still says it is from outside.
    expect(kindLine(row({ domain: '', external: true }))).toBe('Email · External · Dec 2');
    expect(kindLine(row({ domain: '', external: false }))).toBe('Email · Dec 2');
    expect(searchingLine(4.7)).toBe('Searching... 4 s');
    const t = new Date(2026, 11, 7, 23, 59, 0).getTime();
    expect(msToMidnight(t)).toBe(60_000);
  });
});

describe('the thread', () => {
  it('sends the question with the meeting key, shows Searching and Cancel, then the answer and three source rows', async () => {
    chat('1-0');
    await ask('When is the delivery?');
    expect(calls).toEqual([{ q: 'When is the delivery?', turns: [], key: '1-0' }]);
    expect(screen.getByText('When is the delivery?')).toBeTruthy();
    expect(screen.getByText('Searching... 0 s')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    await act(async () => replies[0](ANSWER));
    expect(screen.queryByText(/Searching/)).toBeNull();
    expect(screen.getByText('Dana moved it to Jan 13.')).toBeTruthy();
    const rows = document.querySelectorAll('.ask-src');
    expect(rows).toHaveLength(3);
    expect(screen.queryByText('Fourth row')).toBeNull();
    // The unverified row says so in words, with its domain in the kind line.
    expect(within(rows[0] as HTMLElement).getByText('Unverified')).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getByText('Email · billing.example · Dec 2')).toBeTruthy();
    expect(within(rows[1] as HTMLElement).queryByText('Unverified')).toBeNull();
    // The unverified row takes two lines (title whole on the first); the others stay one line.
    expect(rows[0].getAttribute('data-two')).toBe('true');
    expect(rows[1].hasAttribute('data-two')).toBe(false);
    expect((rows[0] as HTMLElement).firstElementChild?.nextElementSibling?.textContent).toBe('Updated payment details');
  });

  it('an answer that comes back after midnight is dropped with the old thread', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 7, 23, 59, 50));
    resetAsk();
    chat();
    await ask('Late one?');
    vi.setSystemTime(new Date(2026, 11, 8, 0, 0, 5));
    await act(async () => replies[0](ANSWER));
    expect(screen.queryByText('Late one?')).toBeNull();
    expect(screen.queryByText('Dana moved it to Jan 13.')).toBeNull();
    expect(useAskStore.getState().thread).toEqual([]);
  });

  it('a follow up sends the earlier pair; only the newest answer has source rows', async () => {
    chat(null);
    await ask('First?');
    await act(async () => replies[0](ANSWER));
    await ask('Second?');
    expect(calls[1]).toEqual({ q: 'Second?', turns: [{ q: 'First?', a: 'Dana moved it to Jan 13.' }], key: null });
    await act(async () => replies[1]({ a: 'Not found.', model: 'Sonnet', sources: [] }));
    expect(screen.getByText('Dana moved it to Jan 13.').getAttribute('data-old')).toBe('true');
    expect(document.querySelectorAll('.ask-src')).toHaveLength(0);
  });

  it('one question at a time, and the errors use the Ask words', async () => {
    chat();
    await ask('One?');
    await ask('Two?');
    expect(calls).toHaveLength(1);
    await act(async () => fails[0]('busy'));
    expect(screen.getByText('Busy, try again')).toBeTruthy();
    await ask('Three?');
    await act(async () => fails[1]('limit'));
    expect(screen.getByText('Hourly limit')).toBeTruthy();
  });

  it('the counter and Cancel keep going through a long ask (the helper may take 40 s, the wall waits 50)', async () => {
    vi.useFakeTimers();
    chat();
    await ask('Long one?');
    await act(async () => void (await vi.advanceTimersByTimeAsync(45_000)));
    expect(screen.getByText('Searching... 45 s')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    await act(async () => replies[0](ANSWER));
    expect(screen.getByText('Dana moved it to Jan 13.')).toBeTruthy();
  });

  it('Cancel drops the question and a late answer is ignored', async () => {
    chat();
    await ask('Slow one?');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Slow one?')).toBeNull();
    await act(async () => replies[0](ANSWER));
    expect(screen.queryByText('Dana moved it to Jan 13.')).toBeNull();
    expect(useAskStore.getState().thread).toEqual([]);
  });

  it('Clear forgets the thread; it shows only once there is one', async () => {
    chat();
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    await ask('Q?');
    await act(async () => replies[0](ANSWER));
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByText('Q?')).toBeNull();
    await ask('Next?');
    expect(calls[1].turns).toEqual([]);
  });

  it('the thread lives in the store: it survives the panel unmounting, and a new day clears it', async () => {
    const { unmount } = chat();
    await ask('Kept?');
    await act(async () => replies[0](ANSWER));
    unmount();
    chat();
    expect(screen.getByText('Kept?')).toBeTruthy();
    act(() => useAskStore.getState().checkDay(Date.now() + 86_400_000));
    expect(screen.queryByText('Kept?')).toBeNull();
  });

  it('a source row opens its preview in the panel; Back and Escape return', async () => {
    chat();
    await ask('Q?');
    await act(async () => replies[0](ANSWER));
    fireEvent.click(screen.getByText('Updated payment details'));
    expect(screen.getByText('New bank details.')).toBeTruthy();
    expect(screen.getByText('Unverified')).toBeTruthy();
    expect(screen.queryByText('Dana moved it to Jan 13.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Dana moved it to Jan 13.')).toBeTruthy();
    // Focus goes back to the row the preview came from.
    expect(document.activeElement).toBe(document.querySelectorAll('.ask-src')[0]);
    fireEvent.click(screen.getByText('Contoso weekly call'));
    expect(screen.getByText('Moving it to Jan 13.')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByText('Dana moved it to Jan 13.')).toBeTruthy();
    expect(document.activeElement).toBe(document.querySelectorAll('.ask-src')[2]);
  });

  it('draws text only: no link and no markup from the answer', async () => {
    chat();
    await ask('Q?');
    await act(async () => replies[0]({ ...ANSWER, a: '<b>bold</b> <a href="x">link</a>' }));
    expect(screen.getByText('<b>bold</b> <a href="x">link</a>')).toBeTruthy();
    expect(document.querySelector('.ask-chat a, .ask-chat b')).toBeNull();
  });
});

describe('the switch', () => {
  it('shows which side is up and calls back', () => {
    const onToday = vi.fn();
    const onAsk = vi.fn();
    render(<PanelSwitch view="today" today="Today · 7" onToday={onToday} onAsk={onAsk} />);
    expect(screen.getByRole('button', { name: 'Today · 7' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Ask' }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(onAsk).toHaveBeenCalledOnce();
  });
});

describe('the rail key and the panel on other tabs', () => {
  const both = () =>
    render(
      <>
        <Rail />
        <AskOverlay />
      </>,
    );
  const panel = () => screen.queryByRole('region', { name: 'Ask' });

  it('on Work the key opens the chat at the right edge; the key or Escape closes it', async () => {
    both();
    const key = screen.getByRole('button', { name: 'Ask' });
    expect(panel()).toBeNull();
    fireEvent.click(key);
    expect(panel()).toBeTruthy();
    expect(key.getAttribute('aria-pressed')).toBe('true');
    // Opened from the key: focus is in the field.
    expect(document.activeElement).toBe(screen.getByLabelText('Ask anything'));
    // The panel sends no meeting key.
    await ask('Anything new?');
    expect(calls[0].key).toBeNull();
    fireEvent.click(key);
    expect(panel()).toBeNull();
    fireEvent.click(key);
    expect(screen.getByText('Anything new?')).toBeTruthy();
    // Escape closes the panel, is taken (so fullscreen stays on) and puts focus back on the key.
    const fullscreen = vi.fn((e: KeyboardEvent) => e.defaultPrevented || e.key);
    window.addEventListener('keydown', fullscreen);
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => void document.body.dispatchEvent(esc));
    window.removeEventListener('keydown', fullscreen);
    expect(panel()).toBeNull();
    expect(esc.defaultPrevented).toBe(true);
    expect(fullscreen).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ask' }));
  });

  it('Escape in a preview goes back first, then closes', async () => {
    both();
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    await ask('Q?');
    await act(async () => replies[0](ANSWER));
    fireEvent.click(screen.getByText('Contoso weekly call'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(panel()).toBeTruthy();
    expect(screen.getByText('Dana moved it to Jan 13.')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(panel()).toBeNull();
  });

  it('another tab closes it; on Meet the key flips the right panel instead', () => {
    both();
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    act(() => usePlaceStore.setState({ active: 'home' }));
    expect(panel()).toBeNull();
    act(() => usePlaceStore.setState({ active: 'meet' }));
    const key = screen.getByRole('button', { name: 'Ask' });
    expect(key.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(key);
    expect(useAskStore.getState().meetView).toBe('ask');
    expect(useAskStore.getState().overlay).toBe(false);
    expect(useAskStore.getState().focusTo).toBe('input');
    expect(panel()).toBeNull();
    // On Meet the key is lit while the Ask view is up.
    expect(key.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(key);
    expect(useAskStore.getState().meetView).toBe('today');
    expect(key.getAttribute('aria-pressed')).toBe('false');
  });

  it('the arrow keys reach the Ask key and stop on it without opening anything', () => {
    both();
    act(() => usePlaceStore.setState({ active: 'meet' }));
    const meet = screen.getByRole('button', { name: 'Meet' });
    meet.focus();
    fireEvent.keyDown(meet, { key: 'ArrowDown' });
    const key = screen.getByRole('button', { name: 'Ask' });
    expect(document.activeElement).toBe(key);
    expect(usePlaceStore.getState().active).toBe('meet');
    expect(useAskStore.getState().meetView).toBe('today');
    fireEvent.keyDown(key, { key: 'ArrowDown' });
    expect(usePlaceStore.getState().active).toBe('onair');
  });

  it('On Air live (or unknown) hides the key and closes the panel', () => {
    const r = both();
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(panel()).toBeTruthy();
    live = true;
    r.rerender(
      <>
        <Rail />
        <AskOverlay />
      </>,
    );
    expect(screen.queryByRole('button', { name: 'Ask' })).toBeNull();
    expect(panel()).toBeNull();
    expect(useAskStore.getState().overlay).toBe(false);
    // It stays closed when On Air ends.
    live = false;
    r.rerender(
      <>
        <Rail />
        <AskOverlay />
      </>,
    );
    expect(screen.getByRole('button', { name: 'Ask' })).toBeTruthy();
    expect(panel()).toBeNull();
  });
});
