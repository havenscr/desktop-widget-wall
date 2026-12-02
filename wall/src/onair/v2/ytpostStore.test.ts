import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { PostAccounts } from '../ytpost';
import { capLeft, clip, codePoints, errorLine, left, mention, POSTED_MS, POST_CAP, useYtPost } from './ytpostStore';

const ACCOUNTS: PostAccounts = {
  setup: true,
  reason: null,
  accounts: [
    { slot: 'ae', signedIn: true, channelTitle: 'Sample Studio', reason: null },
    { slot: 'hc', signedIn: true, channelTitle: 'Sample Advisory', reason: null },
    { slot: 'personal', signedIn: false, channelTitle: null, reason: null },
  ],
};
const TARGET = { id: 'm1', name: 'Rowan' };

let queued: unknown[][];
let cancelled: string[];
let answer: string;
let queueError: string | null;

beforeEach(() => {
  vi.useFakeTimers();
  queued = [];
  cancelled = [];
  answer = 'pending';
  queueError = null;
  mocks.set('wall2_ytpost_accounts', () => ACCOUNTS);
  mocks.set('wall2_ytpost_queue', (a) => {
    if (queueError) throw queueError;
    queued.push([a?.slot, a?.replyTo, a?.text]);
    return 't1';
  });
  mocks.set('wall2_ytpost_cancel', (a) => {
    cancelled.push(String(a?.ticket));
    return true;
  });
  mocks.set('wall2_ytpost_result', () => answer);
  useYtPost.getState().reset();
});
afterEach(() => {
  useYtPost.getState().reset();
  vi.useRealTimers();
});

const settle = () => vi.advanceTimersByTimeAsync(0);

it('counts code points, so an emoji is one and the limit is 200', () => {
  expect(codePoints('a😀b')).toBe(3);
  expect(left('x'.repeat(143))).toBe(57);
  expect(codePoints(clip('😀'.repeat(250)))).toBe(200);
  expect(clip('short')).toBe('short');
  expect(mention('@Rowan')).toBe('@Rowan ');
  expect(mention('Ada K.')).toBe('@Ada K. ');
});

it('opens with the mention filled in and no account on first use', async () => {
  useYtPost.getState().open(TARGET);
  await settle();
  const s = useYtPost.getState();
  expect([s.text, s.slot, s.phase]).toEqual(['@Rowan ', null, 'compose']);
  expect(s.accounts?.accounts).toHaveLength(3);
});

it('does not send without an account, then sends the picked one and shows the undo bar', async () => {
  useYtPost.getState().open(TARGET);
  await settle();
  await useYtPost.getState().send();
  expect(queued).toEqual([]);
  useYtPost.getState().pick('hc');
  useYtPost.getState().setText('@Rowan thanks');
  await useYtPost.getState().send();
  expect(queued).toEqual([['hc', 'm1', '@Rowan thanks']]);
  expect(useYtPost.getState().phase).toBe('pending');
  expect(useYtPost.getState().ticket).toBe('t1');
});

it('posted: shows for 3 s, remembers the account for the next reply, then closes', async () => {
  useYtPost.getState().open(TARGET);
  await settle();
  useYtPost.getState().pick('ae');
  await useYtPost.getState().send();
  answer = 'posted';
  await vi.advanceTimersByTimeAsync(500);
  expect(useYtPost.getState().phase).toBe('posted');
  expect(useYtPost.getState().used).toBe(1);
  await vi.advanceTimersByTimeAsync(POSTED_MS + 10);
  expect(useYtPost.getState().target).toBeNull();
  useYtPost.getState().open({ id: 'm2', name: 'Tess' });
  await settle();
  expect(useYtPost.getState().slot).toBe('ae');
});

it('the last account used is dropped when that account has signed out', async () => {
  useYtPost.setState({ lastSlot: 'personal' });
  useYtPost.getState().open(TARGET);
  await settle();
  expect(useYtPost.getState().slot).toBeNull();
});

it('undo cancels the ticket and keeps the text', async () => {
  useYtPost.getState().open(TARGET);
  await settle();
  useYtPost.getState().pick('ae');
  useYtPost.getState().setText('@Rowan hello');
  await useYtPost.getState().send();
  await useYtPost.getState().undo();
  expect(cancelled).toEqual(['t1']);
  const s = useYtPost.getState();
  expect([s.phase, s.text, s.error]).toEqual(['compose', '@Rowan hello', null]);
  answer = 'posted';
  await vi.advanceTimersByTimeAsync(2000);
  expect(useYtPost.getState().phase).toBe('compose');
});

it('every fixed word shows one line, and the text stays in the box', async () => {
  for (const word of ['signed-out', 'chat-ended', 'chat-off', 'not-allowed', 'too-fast', 'quota', 'too-long', 'gone', 'down', 'failed', 'unknown', 'expired']) {
    useYtPost.getState().reset();
    useYtPost.getState().open(TARGET);
    await settle();
    useYtPost.getState().pick('ae');
    useYtPost.getState().setText('@Rowan keep me');
    await useYtPost.getState().send();
    answer = word;
    await vi.advanceTimersByTimeAsync(500);
    const s = useYtPost.getState();
    expect([word, s.phase, s.text, s.error]).toEqual([word, 'compose', '@Rowan keep me', word]);
    if (word !== 'failed') expect(errorLine(word)).not.toBe(errorLine('nonsense-word'));
  }
  expect(errorLine('nonsense-word')).toBe(errorLine('failed'));
});

it('a refused queue call shows its word; an unknown word reads as failed', async () => {
  useYtPost.getState().open(TARGET);
  await settle();
  useYtPost.getState().pick('ae');
  queueError = 'too-fast';
  await useYtPost.getState().send();
  expect(useYtPost.getState().error).toBe('too-fast');
  queueError = 'weird';
  await useYtPost.getState().send();
  expect(useYtPost.getState().error).toBe('failed');
  expect(useYtPost.getState().phase).toBe('compose');
});

it('closing while held cancels the ticket', async () => {
  useYtPost.getState().open(TARGET);
  await settle();
  useYtPost.getState().pick('ae');
  await useYtPost.getState().send();
  useYtPost.getState().close();
  expect(cancelled).toEqual(['t1']);
  expect(useYtPost.getState().target).toBeNull();
});

it('the text is cut at 200 code points', () => {
  useYtPost.getState().open(TARGET);
  useYtPost.getState().setText('😀'.repeat(230));
  expect(codePoints(useYtPost.getState().text)).toBe(200);
});

it('the cap shows only when 5 posts or fewer remain; a quota word spends it', async () => {
  expect(capLeft(0)).toBeNull();
  expect(capLeft(POST_CAP - 6)).toBeNull();
  expect(capLeft(POST_CAP - 5)).toBe(5);
  expect(capLeft(POST_CAP + 3)).toBe(0);
  useYtPost.getState().open(TARGET);
  await settle();
  useYtPost.getState().pick('ae');
  await useYtPost.getState().send();
  answer = 'quota';
  await vi.advanceTimersByTimeAsync(500);
  expect(capLeft(useYtPost.getState().used)).toBe(0);
});
