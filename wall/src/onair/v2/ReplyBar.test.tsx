import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { PostAccounts } from '../ytpost';
import { ReplyBar } from './ReplyBar';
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

const openBar = async () => {
  render(<ReplyBar />);
  act(() => useYtPost.getState().open({ id: 'm1', name: 'Rowan' }));
  await act(() => vi.advanceTimersByTimeAsync(0));
};

it('shows nothing until a comment is picked', () => {
  const { container } = render(<ReplyBar />);
  expect(container.firstChild).toBeNull();
});

it('names who is answered, greys a signed-out account, and starts with no account picked', async () => {
  await openBar();
  expect(screen.getByText('Rowan')).toBeTruthy();
  expect(screen.getByText('Sign in in Tools')).toBeTruthy();
  expect(screen.getByText('Pick an account')).toBeTruthy();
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
  expect(screen.getByText('Posting as Sample Studio in 5 s.')).toBeTruthy();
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
  expect(document.querySelector('.oa2-rb')).toBeNull();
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
  fireEvent.keyDown(document.querySelector('.oa2-rb') as HTMLElement, { key: 'Escape' });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(useYtPost.getState().phase).toBe('compose');
  expect(useYtPost.getState().target).not.toBeNull();
  fireEvent.keyDown(screen.getByLabelText('Reply to Rowan'), { key: 'Escape' });
  expect(useYtPost.getState().target).toBeNull();
});

it('shows the remaining posts only when 5 or fewer are left', async () => {
  await openBar();
  expect(screen.queryByText(/left today/)).toBeNull();
  act(() => useYtPost.setState({ used: POST_CAP - 4 }));
  expect(screen.getByText(/4 posts left today/)).toBeTruthy();
});
