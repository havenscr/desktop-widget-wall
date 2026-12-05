import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { PostAccounts } from '../ytpost';
import { HoverTipLayer, TIP_DELAY_MS } from '../../ui/HoverTip';
import { Comments } from './Comments';
import { ReplyBar } from './ReplyBar';
import { useYtLive } from '../ytliveStore';
import { POST_CAP, useYtPost } from './ytpostStore';

const ACCOUNTS: PostAccounts = {
  setup: true,
  reason: null,
  accounts: [
    { slot: 'ae', signedIn: true, channelTitle: 'Sample Studio', reason: null },
    { slot: 'hc', signedIn: false, channelTitle: null, reason: null },
    { slot: 'personal', signedIn: true, channelTitle: 'Sample Workshop', reason: null },
  ],
};
let answer = 'pending';
let sent: unknown[][] = [];

beforeEach(() => {
  vi.useFakeTimers();
  answer = 'pending';
  sent = [];
  mocks.set('wall2_ytpost_accounts', () => ACCOUNTS);
  mocks.set('wall2_ytpost_queue', (a) => {
    sent.push([a?.slot, a?.replyTo, a?.text]);
    return 't1';
  });
  mocks.set('wall2_ytpost_cancel', () => true);
  mocks.set('wall2_ytpost_result', () => answer);
  useYtPost.getState().reset();
});
afterEach(() => {
  cleanup();
  useYtPost.getState().reset();
  vi.useRealTimers();
});

/** The words of the tooltip on Send, read by hovering it with the tip layer drawn. */
const sendTip = async (): Promise<string> => {
  const b = screen.getByRole('button', { name: 'Send' });
  fireEvent.mouseEnter(b);
  await act(() => vi.advanceTimersByTimeAsync(TIP_DELAY_MS + 20));
  const words = screen.queryByRole('tooltip')?.textContent ?? '';
  fireEvent.mouseLeave(b);
  await act(() => vi.advanceTimersByTimeAsync(20));
  return words;
};

const openBar = async () => {
  render(
    <>
      <ReplyBar />
      <HoverTipLayer />
    </>,
  );
  act(() => useYtPost.getState().open({ id: 'm1', name: 'Rowan' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
};

it('is always up in new-comment mode with no header line until a comment is picked for a reply', async () => {
  render(<ReplyBar />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(document.querySelector('.oa2-rb')).not.toBeNull();
  expect(document.querySelector('.oa2-rb-top')).toBeNull();
  expect(screen.queryByText('New comment', { selector: 'span' })).toBeNull();
  expect(screen.queryByText(/Esc to cancel/)).toBeNull();
  // The only "Pick an account" words are the visually hidden reason for Send.
  expect(screen.queryAllByText(/Pick an account/).every((n) => n.classList.contains('oa2-sr'))).toBe(true);
  expect(screen.queryByRole('button', { name: /Cancel/ })).toBeNull();
  expect(document.querySelectorAll('[data-chip]').length).toBe(3);
  expect(useYtPost.getState().target).toBeNull();
});

it('Send says why it is off while no account is picked, and Esc in new-comment mode clears only the text', async () => {
  render(
    <>
      <ReplyBar />
      <HoverTipLayer />
    </>,
  );
  await act(() => vi.advanceTimersByTimeAsync(0));
  const send = screen.getByRole('button', { name: 'Send' });
  expect(send.getAttribute('aria-disabled')).toBe('true');
  expect(await sendTip()).toBe('Pick an account first');
  const box = screen.getByLabelText('New comment') as HTMLInputElement;
  fireEvent.change(box, { target: { value: 'half typed' } });
  fireEvent.keyDown(box, { key: 'Escape' });
  expect(box.value).toBe('');
  expect(document.querySelector('.oa2-rb')).not.toBeNull();
});

it('names who is answered, greys a signed-out account, and starts with no account picked', async () => {
  await openBar();
  expect(screen.getByText('Rowan')).toBeTruthy();
  expect(screen.getByText('Sign in in Tools')).toBeTruthy();
  expect(await sendTip()).toBe('Pick an account first');
  expect((screen.getByLabelText('Reply to Rowan') as HTMLInputElement).value).toBe('@Rowan ');
  const off = document.querySelector('[data-chip="hc"]') as HTMLElement;
  expect(off.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(off);
  expect(useYtPost.getState().slot).toBeNull();
  expect(screen.getByText('193 left')).toBeTruthy();
});

it('the counter turns amber at 20 left and the box stops at 0', async () => {
  await openBar();
  const box = screen.getByLabelText('Reply to Rowan') as HTMLInputElement;
  fireEvent.change(box, { target: { value: 'x'.repeat(180) } });
  const ct = screen.getByText('20 left');
  expect(ct.getAttribute('data-amber')).toBe('true');
  fireEvent.change(box, { target: { value: 'x'.repeat(179) } });
  expect(screen.getByText('21 left').getAttribute('data-amber')).toBeNull();
  fireEvent.change(box, { target: { value: 'x'.repeat(260) } });
  expect(screen.getByText('0 left')).toBeTruthy();
});

it('Enter sends once an account is picked and an undo bar names the account; Undo returns the text', async () => {
  await openBar();
  const box = screen.getByLabelText('Reply to Rowan');
  fireEvent.keyDown(box, { key: 'Enter' });
  expect(sent).toEqual([]);
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  fireEvent.change(box, { target: { value: '@Rowan hi there' } });
  await act(async () => {
    fireEvent.keyDown(box, { key: 'Enter' });
  });
  expect(sent).toEqual([['ae', 'm1', '@Rowan hi there']]);
  expect(document.querySelector('.oa2-rb-ut')?.textContent).toBe('Posting as Sample Studio in 5 s.');
  expect(document.querySelector('.oa2-rb-ut [aria-hidden="true"]')).not.toBeNull();
  fireEvent.click(screen.getByText('Undo'));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect((screen.getByLabelText('Reply to Rowan') as HTMLInputElement).value).toBe('@Rowan hi there');
});

it('a bare mention is not sent', async () => {
  await openBar();
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  fireEvent.keyDown(screen.getByLabelText('Reply to Rowan'), { key: 'Enter' });
  expect(sent).toEqual([]);
});

it('Posted as <account> shows, then the bar closes after 3 s', async () => {
  await openBar();
  fireEvent.click(document.querySelector('[data-chip="personal"]') as HTMLElement);
  fireEvent.change(screen.getByLabelText('Reply to Rowan'), { target: { value: '@Rowan hello' } });
  await act(async () => {
    fireEvent.click(screen.getByText('Send'));
  });
  answer = 'posted';
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.getByText('Posted as Sample Workshop')).toBeTruthy();
  await act(() => vi.advanceTimersByTimeAsync(3100));
  // The bar does not hide: it returns to new-comment mode with the last account still picked.
  expect(document.querySelector('.oa2-rb-done')).toBeNull();
  expect(document.querySelector('.oa2-rb-top')).toBeNull();
  expect((screen.getByLabelText('New comment') as HTMLInputElement).value).toBe('');
  expect(useYtPost.getState().slot).toBe('personal');
});

it('an error shows one line and the text stays in the box', async () => {
  await openBar();
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  fireEvent.change(screen.getByLabelText('Reply to Rowan'), { target: { value: '@Rowan keep this' } });
  await act(async () => {
    fireEvent.click(screen.getByText('Send'));
  });
  answer = 'too-fast';
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.getByRole('alert').textContent).toBe('Too fast for YouTube. Wait a moment, then send.');
  expect((screen.getByLabelText('Reply to Rowan') as HTMLInputElement).value).toBe('@Rowan keep this');
});

it('Esc cancels the reply, and undoes a send that is still held first', async () => {
  await openBar();
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  fireEvent.change(screen.getByLabelText('Reply to Rowan'), { target: { value: '@Rowan one' } });
  await act(async () => {
    fireEvent.click(screen.getByText('Send'));
  });
  expect(document.activeElement?.textContent).toBe('Undo');
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(useYtPost.getState().phase).toBe('compose');
  expect(useYtPost.getState().target).not.toBeNull();
  expect(document.activeElement).toBe(screen.getByLabelText('Reply to Rowan'));
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
  // Esc in reply mode returns to new-comment mode; the bar stays.
  expect(useYtPost.getState().target).toBeNull();
  expect(document.querySelector('.oa2-rb')).not.toBeNull();
});

it('shows the remaining posts only when 5 or fewer are left', async () => {
  await openBar();
  expect(await sendTip()).not.toMatch(/left today/);
  act(() => useYtPost.setState({ used: POST_CAP - 4 }));
  expect(await sendTip()).toMatch(/4 posts left today/);
});

it('Enter repeat and a double click send once', async () => {
  await openBar();
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  fireEvent.change(screen.getByLabelText('Reply to Rowan'), { target: { value: '@Rowan once' } });
  const box = screen.getByLabelText('Reply to Rowan');
  await act(async () => {
    fireEvent.keyDown(box, { key: 'Enter' });
    fireEvent.keyDown(box, { key: 'Enter', repeat: true });
  });
  expect(sent).toHaveLength(1);
  // A held Enter lands on Undo (focus moved there) and must not undo.
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Enter', repeat: true });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(useYtPost.getState().phase).toBe('pending');
});

it('a double click on Send sends once', async () => {
  await openBar();
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  fireEvent.change(screen.getByLabelText('Reply to Rowan'), { target: { value: '@Rowan twice' } });
  const send = screen.getByText('Send');
  await act(async () => {
    fireEvent.click(send);
    fireEvent.click(send);
  });
  expect(sent).toHaveLength(1);
});

it('focus returns to the Reply button once the post lands', async () => {
  render(
    <div>
      <button data-reply-id="m1">Reply</button>
      <ReplyBar />
    </div>,
  );
  act(() => useYtPost.getState().open({ id: 'm1', name: 'Rowan' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Reply to Rowan'), { target: { value: '@Rowan hi' } });
    fireEvent.click(screen.getByText('Send'));
  });
  answer = 'posted';
  await act(() => vi.advanceTimersByTimeAsync(500));
  await act(() => vi.advanceTimersByTimeAsync(3100));
  expect((document.activeElement as HTMLElement).dataset.replyId).toBe('m1');
});

it('focus stays in the bar while posted, then lands on a Reply button that is visible again', async () => {
  // The real row hides its Reply button (display:none) for as long as the reply is open.
  function Row() {
    const open = useYtPost((x) => x.target !== null);
    return <button data-reply-id="m1" style={{ display: open ? 'none' : 'inline-flex' }}>Reply</button>;
  }
  render(
    <div>
      <Row />
      <ReplyBar />
    </div>,
  );
  act(() => useYtPost.getState().open({ id: 'm1', name: 'Rowan' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Reply to Rowan'), { target: { value: '@Rowan hi' } });
    fireEvent.click(screen.getByText('Send'));
  });
  answer = 'posted';
  await act(() => vi.advanceTimersByTimeAsync(500));
  const done = document.querySelector('.oa2-rb-done') as HTMLElement;
  expect(done).toBeTruthy();
  expect(document.activeElement).toBe(done);
  const btn = document.querySelector('[data-reply-id="m1"]') as HTMLElement;
  const seen: Array<{ el: HTMLElement; display: string }> = [];
  const spy = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement) {
    seen.push({ el: this, display: getComputedStyle(this).display });
  });
  await act(() => vi.advanceTimersByTimeAsync(3100));
  spy.mockRestore();
  const onBtn = seen.filter((c) => c.el === btn);
  expect(onBtn.length).toBeGreaterThan(0);
  for (const c of seen) expect(c.display).not.toBe('none');
  expect(done.getAttribute('role')).toBeNull();
  expect(done.querySelector('[role="status"]')).toBeTruthy();
});

it('does not pull focus back to Reply when the user pressed outside the bar while posted', async () => {
  render(
    <div>
      <button data-reply-id="m1">Reply</button>
      <input aria-label="elsewhere" />
      <ReplyBar />
    </div>,
  );
  act(() => useYtPost.getState().open({ id: 'm1', name: 'Rowan' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Reply to Rowan'), { target: { value: '@Rowan hi' } });
    fireEvent.click(screen.getByText('Send'));
  });
  answer = 'posted';
  await act(() => vi.advanceTimersByTimeAsync(500));
  const done = document.querySelector('.oa2-rb-done') as HTMLElement;
  expect(document.activeElement).toBe(done);
  act(() => {
    fireEvent.pointerDown(document.body);
    done.blur();
  });
  expect(document.activeElement).toBe(document.body);
  await act(() => vi.advanceTimersByTimeAsync(3100));
  expect(document.activeElement).toBe(document.body);
});

it('does not steal focus when focus moved outside the bar', async () => {
  render(
    <div>
      <button data-reply-id="m1">Reply</button>
      <input aria-label="elsewhere" />
      <ReplyBar />
    </div>,
  );
  act(() => useYtPost.getState().open({ id: 'm1', name: 'Rowan' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Reply to Rowan'), { target: { value: '@Rowan hi' } });
    fireEvent.click(screen.getByText('Send'));
  });
  answer = 'posted';
  await act(() => vi.advanceTimersByTimeAsync(500));
  const done = document.querySelector('.oa2-rb-done') as HTMLElement;
  expect(document.activeElement).toBe(done);
  const other = screen.getByLabelText('elsewhere');
  other.focus();
  await act(() => vi.advanceTimersByTimeAsync(3100));
  expect(document.activeElement).toBe(screen.getByLabelText('elsewhere'));
});

it('a blur from the focused node being removed does not clear ownership', async () => {
  render(
    <div>
      <button data-reply-id="m1">Reply</button>
      <input aria-label="elsewhere" />
      <ReplyBar />
    </div>,
  );
  act(() => useYtPost.getState().open({ id: 'm1', name: 'Rowan' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Reply to Rowan'), { target: { value: '@Rowan hi' } });
    fireEvent.click(screen.getByText('Send'));
  });
  answer = 'posted';
  await act(() => vi.advanceTimersByTimeAsync(500));
  const done = document.querySelector('.oa2-rb-done') as HTMLElement;
  expect(document.activeElement).toBe(done);
  // Chromium blurs a focused node that unmounts; the bar must not read that as the user moving away.
  act(() => {
    done.blur();
  });
  expect(document.activeElement).toBe(document.body);
  await act(() => vi.advanceTimersByTimeAsync(3100));
  expect(document.activeElement).toBe(document.querySelector('[data-reply-id="m1"]'));
});

it('focus lands on Reply when a parent unmounts the bar on close', async () => {
  function Card() {
    const open = useYtPost((x) => x.target !== null);
    return (
      <div>
        <button data-reply-id="m1" style={{ display: open ? 'none' : 'inline-flex' }}>
          Reply
        </button>
        {open ? <ReplyBar /> : null}
      </div>
    );
  }
  render(<Card />);
  act(() => useYtPost.getState().open({ id: 'm1', name: 'Rowan' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Reply to Rowan'), { target: { value: '@Rowan hi' } });
    fireEvent.click(screen.getByText('Send'));
  });
  answer = 'posted';
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(document.activeElement).toBe(document.querySelector('.oa2-rb-done'));
  await act(() => vi.advanceTimersByTimeAsync(3100));
  expect(document.activeElement).toBe(document.querySelector('[data-reply-id="m1"]'));
});

it('focus falls back to the comments list when the row is gone as the bar unmounts', async () => {
  function Card() {
    const open = useYtPost((x) => x.target !== null);
    return <div className="oa2-cms">{open ? <ReplyBar /> : null}</div>;
  }
  render(<Card />);
  act(() => useYtPost.getState().open({ id: 'm1', name: 'Rowan' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  await act(async () => {
    fireEvent.change(screen.getByLabelText('Reply to Rowan'), { target: { value: '@Rowan hi' } });
    fireEvent.click(screen.getByText('Send'));
  });
  answer = 'posted';
  await act(() => vi.advanceTimersByTimeAsync(500));
  await act(() => vi.advanceTimersByTimeAsync(3100));
  expect(document.activeElement).toBe(document.querySelector('.oa2-cms'));
});

it('account chips are a roving radio group: one tab stop, arrows move and select, skipping signed-out', async () => {
  await openBar();
  const chip = (n: string) => document.querySelector(`[data-chip="${n}"]`) as HTMLElement;
  expect([chip('ae').tabIndex, chip('hc').tabIndex, chip('personal').tabIndex]).toEqual([0, -1, -1]);
  chip('ae').focus();
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowRight' });
  expect(useYtPost.getState().slot).toBe('personal');
  expect(document.activeElement).toBe(chip('personal'));
  expect([chip('ae').tabIndex, chip('personal').tabIndex]).toEqual([-1, 0]);
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowRight' });
  expect(useYtPost.getState().slot).toBe('ae');
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowLeft' });
  expect(useYtPost.getState().slot).toBe('personal');
});

it('the counter has no live region of its own; a hidden one speaks only at 20 and 0', async () => {
  await openBar();
  const box = screen.getByLabelText('Reply to Rowan');
  const sr = () => document.querySelector('.oa2-sr')?.textContent;
  expect(document.querySelector('.oa2-rb-ct')?.getAttribute('aria-live')).toBeNull();
  fireEvent.change(box, { target: { value: 'x'.repeat(150) } });
  expect(sr()).toBe('');
  fireEvent.change(box, { target: { value: 'x'.repeat(185) } });
  expect(sr()).toBe('20 characters left');
  fireEvent.change(box, { target: { value: 'x'.repeat(300) } });
  expect(sr()).toBe('0 characters left');
  expect(screen.getByText('200 max')).toBeTruthy();
});

it('unmounting the Comments card cancels a held ticket and stops polling', async () => {
  const cancelled: string[] = [];
  mocks.set('wall2_ytpost_cancel', (a) => {
    cancelled.push(String(a?.ticket));
    return true;
  });
  let polls = 0;
  mocks.set('wall2_ytpost_result', () => {
    polls++;
    return 'pending';
  });
  const view = render(<Comments now={0} />);
  act(() => useYtPost.getState().open({ id: 'm1', name: 'Rowan' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  act(() => useYtPost.getState().pick('ae'));
  await act(() => useYtPost.getState().send());
  await act(() => vi.advanceTimersByTimeAsync(900));
  const before = polls;
  view.unmount();
  expect(cancelled).toEqual(['t1']);
  await act(() => vi.advanceTimersByTimeAsync(3000));
  expect(polls).toBe(before);
  expect(useYtPost.getState().target).toBeNull();
});

// ---- a new message in the live chat (no comment being answered) ----------------------------------------------------------
const LIVE_STATUS = { state: 'live', startedAt: 1, scheduledAt: null, viewers: 3, chat: true, readAt: 1000, stale: false, word: null, statusLeft: 1000, chatLeft: 1000, freshUsedUp: false } as const;
const LIVE_CHAT = { state: 'ok', messages: [], readAt: 1000, stale: false, stoppedAt: null, word: null } as const;
const showCard = (status: object | null, chat: object | null) => {
  useYtLive.setState({ channel: { set: true, title: 'Sample Studio' }, status: status as never, chat: chat as never });
  return render(<Comments now={1000} />);
};

it('a live card with no comments yet shows the comment bar with no Comment button', async () => {
  showCard(LIVE_STATUS, LIVE_CHAT);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByText(/No comments yet/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Comment' })).toBeNull();
  expect(screen.queryByText(/Replying to/)).toBeNull();
  expect(document.querySelector('.oa2-rb-top')).toBeNull();
  expect((screen.getByLabelText('New comment') as HTMLInputElement).value).toBe('');
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  expect(useYtPost.getState().slot).toBe('ae');
  expect(document.querySelector('.oa2-rb-top')).toBeNull();
});

it('the comment bar is hidden when nothing is live, the chat is off, or the chat is stale or ended', () => {
  for (const [status, chat] of [
    [null, null],
    [{ ...LIVE_STATUS, state: 'none' }, null],
    [{ ...LIVE_STATUS, state: 'scheduled', scheduledAt: 5000 }, null],
    [{ ...LIVE_STATUS, chat: false }, null],
    [LIVE_STATUS, { ...LIVE_CHAT, state: 'ended' }],
    [LIVE_STATUS, { ...LIVE_CHAT, state: 'quota', stoppedAt: 900 }],
  ] as const) {
    const v = showCard(status, chat);
    expect(document.querySelector('.oa2-rb')).toBeNull();
    v.unmount();
  }
});

it('an aged chat hides the comment bar, and the same chat read a moment ago shows it', () => {
  useYtLive.setState({ channel: { set: true, title: 'Sample Studio' }, status: LIVE_STATUS as never, chat: { ...LIVE_CHAT, readAt: 1000 } as never });
  const fresh = render(<Comments now={1000 + 30_000} />);
  expect(document.querySelector('.oa2-rb')).not.toBeNull();
  fresh.unmount();
  const aged = render(<Comments now={1000 + 120_000} />);
  expect(document.querySelector('.oa2-rb')).toBeNull();
  aged.unmount();
  useYtLive.setState({ chat: { ...LIVE_CHAT, stale: true } as never });
  render(<Comments now={1000} />);
  expect(document.querySelector('.oa2-rb')).toBeNull();
});

it('a new message sends with no target, shows the same hold, and an error keeps the text with the reply sentence', async () => {
  showCard(LIVE_STATUS, LIVE_CHAT);
  await act(() => vi.advanceTimersByTimeAsync(0));
  act(() => useYtPost.getState().pick('ae'));
  fireEvent.change(screen.getByLabelText('New comment'), { target: { value: 'Welcome in' } });
  await act(() => useYtPost.getState().send());
  expect(sent).toEqual([['ae', null, 'Welcome in']]);
  expect(screen.getByText(/Posting as Sample Studio/)).toBeTruthy();
  answer = 'chat-ended';
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.getByRole('alert').textContent).toBe('The broadcast ended, so chat is closed.');
  expect((screen.getByLabelText('New comment') as HTMLInputElement).value).toBe('Welcome in');
});

it('an empty new message cannot be sent', async () => {
  showCard(LIVE_STATUS, LIVE_CHAT);
  await act(() => vi.advanceTimersByTimeAsync(0));
  act(() => useYtPost.getState().pick('ae'));
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(sent).toEqual([]);
});

it('a not-allowed refusal for a non owner account shows the chat settings hint and what YouTube said', async () => {
  useYtLive.setState({ channel: { set: true, title: 'Sample Studio' } });
  mocks.set('wall2_ytpost_why', () => ({ reason: 'forbidden', status: 403 }));
  await openBar();
  act(() => useYtPost.getState().pick('personal'));
  await act(() => useYtPost.getState().send());
  answer = 'not-allowed';
  await act(() => vi.advanceTimersByTimeAsync(500));
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toContain('YouTube would not let that channel post here.');
  expect(screen.getByText('Check who can chat in YouTube Studio')).toBeTruthy();
  expect(screen.getByText('YouTube said: forbidden (403)').className).toContain('oa2-rb-sub');
});

it('the hint follows the broadcast owner channel, not the slot name', async () => {
  // the watched channel is the personal account's channel: a refusal for it gets no hint, a refusal for ae does
  useYtLive.setState({ channel: { set: true, title: 'Sample Workshop' } });
  await openBar();
  act(() => useYtPost.getState().pick('personal'));
  await act(() => useYtPost.getState().send());
  answer = 'not-allowed';
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.queryByText(/who can chat in YouTube Studio/)).toBeNull();
  answer = 'pending';
  act(() => useYtPost.getState().pick('ae'));
  await act(() => useYtPost.getState().send());
  answer = 'not-allowed';
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.getByText('Check who can chat in YouTube Studio')).toBeTruthy();
});

it('the stream own account gets no chat settings hint', async () => {
  useYtLive.setState({ channel: { set: true, title: 'Sample Studio' } });
  await openBar();
  act(() => useYtPost.getState().pick('ae'));
  await act(() => useYtPost.getState().send());
  answer = 'not-allowed';
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(screen.queryByText(/who can chat in YouTube Studio/)).toBeNull();
});

it('each account badge carries its own brand fill, whatever the channel is called', async () => {
  await openBar();
  const fill = (slot: string) => (document.querySelector(`[data-chip="${slot}"] .oa2-rb-av`) as HTMLElement).style.background;
  expect(fill('ae')).toBe('rgb(0, 119, 119)');
  expect(fill('hc')).toBe('rgb(32, 74, 149)');
  expect(fill('personal')).toBe('rgb(168, 80, 31)');
});

// ---- review fixes: dim chat, accounts refresh, focus after a new post, Esc, Send reason ----------------------------------------
it('a held send keeps Undo up when the chat turns stale, and Undo still works', async () => {
  const view = showCard(LIVE_STATUS, LIVE_CHAT);
  await act(() => vi.advanceTimersByTimeAsync(0));
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  await act(async () => {
    fireEvent.change(screen.getByLabelText('New comment'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByText('Send'));
  });
  expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  // The chat goes stale while the post is held.
  act(() => useYtLive.setState({ chat: { ...LIVE_CHAT, stale: true } as never }));
  view.rerender(<Comments now={1000} />);
  expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(useYtPost.getState().phase).toBe('compose');
  // Undo gives the text back, so the bar stays while it holds text.
  expect(document.querySelector('.oa2-rb')).not.toBeNull();
  // Idle and empty in new-comment mode on a dim chat: now the bar hides.
  act(() => useYtPost.getState().setText(''));
  expect(document.querySelector('.oa2-rb')).toBeNull();
});

it('signing out the picked account drops the pick and disables Send; a new sign-in enables its chip', async () => {
  let accounts: PostAccounts = ACCOUNTS;
  mocks.set('wall2_ytpost_accounts', () => accounts);
  await openBar();
  act(() => useYtPost.getState().pick('ae'));
  act(() => useYtPost.getState().setText('@Rowan hi'));
  expect(screen.getByRole('button', { name: 'Send' }).getAttribute('aria-disabled')).toBe('false');
  accounts = { ...ACCOUNTS, accounts: [{ ...ACCOUNTS.accounts[0]!, signedIn: false }, { slot: 'hc', signedIn: true, channelTitle: 'Havens Consulting', reason: null }, ACCOUNTS.accounts[2]!] };
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(useYtPost.getState().slot).toBeNull();
  expect(screen.getByRole('button', { name: 'Send' }).getAttribute('aria-disabled')).toBe('true');
  expect((document.querySelector('[data-chip="hc"]') as HTMLElement).getAttribute('aria-disabled')).toBe('false');
});

it('a sign-out is also read once a minute and on close, and close does not restore a signed-out last account', async () => {
  let accounts: PostAccounts = ACCOUNTS;
  mocks.set('wall2_ytpost_accounts', () => accounts);
  await openBar();
  act(() => useYtPost.setState({ lastSlot: 'ae', slot: 'ae' }));
  accounts = { ...ACCOUNTS, accounts: ACCOUNTS.accounts.map((a) => (a.slot === 'ae' ? { ...a, signedIn: false } : a)) };
  act(() => useYtPost.getState().close());
  expect(useYtPost.getState().slot).toBe('ae');
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(useYtPost.getState().slot).toBeNull();
  expect(useYtPost.getState().lastSlot).toBeNull();
  act(() => useYtPost.setState({ slot: 'personal' }));
  accounts = { ...ACCOUNTS, accounts: ACCOUNTS.accounts.map((a) => (a.slot === 'personal' ? { ...a, signedIn: false } : a)) };
  await act(() => vi.advanceTimersByTimeAsync(60_100));
  expect(useYtPost.getState().slot).toBeNull();
});

it('a signed-out slot can never send, even when it is set directly', async () => {
  await openBar();
  act(() => useYtPost.setState({ slot: 'hc', text: '@Rowan hi' }));
  const send = screen.getByRole('button', { name: 'Send' });
  expect(send.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(send);
  expect(sent).toHaveLength(0);
});

it('after a new comment posts, focus returns to the text box only when it was in the bar', async () => {
  render(
    <div>
      <button id="other">Other</button>
      <ReplyBar />
    </div>,
  );
  await act(() => vi.advanceTimersByTimeAsync(0));
  const post = async () => {
    fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
    await act(async () => {
      fireEvent.change(screen.getByLabelText('New comment'), { target: { value: 'hi' } });
      fireEvent.click(screen.getByText('Send'));
    });
    answer = 'posted';
    await act(() => vi.advanceTimersByTimeAsync(500));
    await act(() => vi.advanceTimersByTimeAsync(3100));
  };
  (screen.getByText('Send') as HTMLElement).focus();
  await post();
  expect(document.activeElement).toBe(screen.getByLabelText('New comment'));
  // Second post: the user moves to another control while it is held; focus stays there.
  answer = 'pending';
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  await act(async () => {
    fireEvent.change(screen.getByLabelText('New comment'), { target: { value: 'again' } });
    fireEvent.click(screen.getByText('Send'));
  });
  const other = document.getElementById('other') as HTMLElement;
  fireEvent.pointerDown(other);
  other.focus();
  answer = 'posted';
  await act(() => vi.advanceTimersByTimeAsync(500));
  await act(() => vi.advanceTimersByTimeAsync(3100));
  expect(document.activeElement).toBe(other);
});

it('Esc in an empty new-comment box is left alone, and clears text when there is some', async () => {
  render(<ReplyBar />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  const box = screen.getByLabelText('New comment');
  const empty = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => void box.dispatchEvent(empty));
  expect(empty.defaultPrevented).toBe(false);
  act(() => useYtPost.getState().setText('abc'));
  const full = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  act(() => void box.dispatchEvent(full));
  expect(full.defaultPrevented).toBe(true);
  expect(useYtPost.getState().text).toBe('');
});

it('Send names its reason to a screen reader through aria-describedby', async () => {
  render(<ReplyBar />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  const send = screen.getByRole('button', { name: 'Send' });
  const id = send.getAttribute('aria-describedby') as string;
  expect(document.getElementById(id)?.textContent).toBe('Pick an account first');
  expect(document.getElementById(id)?.className).toContain('oa2-sr');
  fireEvent.click(document.querySelector('[data-chip="ae"]') as HTMLElement);
  expect(screen.getByRole('button', { name: 'Send' }).getAttribute('aria-describedby')).toBeNull();
});

it('a failed accounts read keeps the accounts shown and the picked account', async () => {
  await openBar();
  act(() => useYtPost.getState().pick('ae'));
  mocks.set('wall2_ytpost_accounts', () => {
    throw new Error('offline');
  });
  await act(() => useYtPost.getState().loadAccounts());
  expect(useYtPost.getState().slot).toBe('ae');
  expect(useYtPost.getState().accounts?.accounts.length).toBe(3);
});
