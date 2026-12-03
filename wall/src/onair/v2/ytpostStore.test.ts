import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../../bridge/tauri';
import type { PostAccounts } from '../ytpost';
import { capLeft, clip, codePoints, errorLine, left, LOST_MS, mention, NOT_ALLOWED_HINT, POLL_MS, POSTED_MS, POST_CAP, useYtPost, whyLine } from './ytpostStore';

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
let cancelAnswer: boolean | 'throw';
let resultImpl: (() => Promise<string>) | null;

beforeEach(() => {
  vi.useFakeTimers();
  queued = [];
  cancelled = [];
  answer = 'pending';
  queueError = null;
  cancelAnswer = true;
  resultImpl = null;
  mocks.set('wall2_ytpost_accounts', () => ACCOUNTS);
  mocks.set('wall2_ytpost_queue', (a) => {
    if (queueError) throw queueError;
    queued.push([a?.slot, a?.replyTo, a?.text]);
    return 't1';
  });
  mocks.set('wall2_ytpost_cancel', (a) => {
    cancelled.push(String(a?.ticket));
    if (cancelAnswer === 'throw') throw 'gone';
    return cancelAnswer;
  });
  mocks.set('wall2_ytpost_result', () => (resultImpl ? resultImpl() : answer));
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
  for (const word of ['signed-out', 'chat-ended', 'chat-off', 'not-allowed', 'too-fast', 'blocked', 'members-only', 'slow-mode', 'quota', 'too-long', 'gone', 'down', 'failed', 'unknown', 'expired']) {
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

const sendOne = async () => {
  useYtPost.getState().open(TARGET);
  await settle();
  useYtPost.getState().pick('ae');
  useYtPost.getState().setText('@Rowan keep');
  await useYtPost.getState().send();
};

it('undo stays pending when cancel says false, and shows the real outcome', async () => {
  await sendOne();
  cancelAnswer = false;
  await useYtPost.getState().undo();
  expect(useYtPost.getState().phase).toBe('pending');
  answer = 'posted';
  await vi.advanceTimersByTimeAsync(POLL_MS + 10);
  expect(useYtPost.getState().phase).toBe('posted');
  expect(useYtPost.getState().used).toBe(1);
});

it('undo stays pending when cancel is rejected, and shows the error line', async () => {
  await sendOne();
  cancelAnswer = 'throw';
  await useYtPost.getState().undo();
  expect(useYtPost.getState().phase).toBe('pending');
  answer = 'too-fast';
  await vi.advanceTimersByTimeAsync(POLL_MS + 10);
  const s = useYtPost.getState();
  expect([s.phase, s.error, s.text]).toEqual(['compose', 'too-fast', '@Rowan keep']);
});

it('undo returns to compose only after cancel resolves true, and stops polling', async () => {
  await sendOne();
  await useYtPost.getState().undo();
  expect(useYtPost.getState().phase).toBe('compose');
  let calls = 0;
  resultImpl = async () => {
    calls++;
    return 'posted';
  };
  await vi.advanceTimersByTimeAsync(2000);
  expect(calls).toBe(0);
});

const slowQueue = () => {
  const r: { release: (t: string) => void; fail: (e: string) => void } = { release: () => {}, fail: () => {} };
  mocks.set(
    'wall2_ytpost_queue',
    () =>
      new Promise<string>((res, rej) => {
        r.release = res;
        r.fail = rej;
      }),
  );
  return r;
};
const startSend = async () => {
  useYtPost.getState().open(TARGET);
  await settle();
  useYtPost.getState().pick('ae');
  return { sending: useYtPost.getState().send() };
};

it('undo while the queue call is out stays pending, then composes when the late cancel is held', async () => {
  const q = slowQueue();
  const { sending } = await startSend();
  await useYtPost.getState().undo();
  expect([useYtPost.getState().phase, useYtPost.getState().undoAsked]).toEqual(['pending', true]);
  q.release('t9');
  await sending;
  expect(cancelled).toEqual(['t9']);
  const s = useYtPost.getState();
  expect([s.phase, s.undoAsked, s.ticket]).toEqual(['compose', false, null]);
});

it('undo while the queue call is out, then cancel false, posts and shows Posted', async () => {
  const q = slowQueue();
  cancelAnswer = false;
  const { sending } = await startSend();
  await useYtPost.getState().undo();
  q.release('t9');
  await sending;
  expect(useYtPost.getState().phase).toBe('pending');
  expect(useYtPost.getState().undoAsked).toBe(false);
  answer = 'posted';
  await vi.advanceTimersByTimeAsync(POLL_MS + 10);
  expect(useYtPost.getState().phase).toBe('posted');
});

it('undo while the queue call is out, then the queue fails: compose with the error and the text kept', async () => {
  const q = slowQueue();
  const { sending } = await startSend();
  useYtPost.getState().setText('@Rowan keep');
  await useYtPost.getState().undo();
  q.fail('too-fast');
  await sending;
  const s = useYtPost.getState();
  expect([s.phase, s.error, s.text, s.undoAsked]).toEqual(['compose', 'too-fast', '@Rowan keep', false]);
});

it('a hung cancel does not leave Undo dead after close, open and a new send', async () => {
  await sendOne();
  mocks.set('wall2_ytpost_cancel', () => new Promise<boolean>(() => {}));
  void useYtPost.getState().undo();
  await settle();
  useYtPost.getState().close();
  mocks.set('wall2_ytpost_cancel', (a) => {
    cancelled.push(String(a?.ticket));
    return true;
  });
  cancelled = [];
  useYtPost.getState().open(TARGET);
  await settle();
  useYtPost.getState().pick('ae');
  await useYtPost.getState().send();
  expect(useYtPost.getState().phase).toBe('pending');
  await useYtPost.getState().undo();
  expect(cancelled).toEqual(['t1']);
  expect(useYtPost.getState().phase).toBe('compose');
});

it('a queue that resolves after close is cancelled', async () => {
  let release: (t: string) => void = () => {};
  mocks.set('wall2_ytpost_queue', () => new Promise<string>((r) => (release = r)));
  useYtPost.getState().open(TARGET);
  await settle();
  useYtPost.getState().pick('ae');
  const sending = useYtPost.getState().send();
  useYtPost.getState().close();
  release('t7');
  await sending;
  expect(cancelled).toEqual(['t7']);
  expect(useYtPost.getState().phase).toBe('compose');
  expect(useYtPost.getState().ticket).toBeNull();
});

it('reopening any comment while a post is pending changes nothing', async () => {
  await sendOne();
  useYtPost.getState().open(TARGET);
  useYtPost.getState().open({ id: 'm2', name: 'Tess' });
  await settle();
  const s = useYtPost.getState();
  expect([s.phase, s.ticket, s.target?.id, s.text]).toEqual(['pending', 't1', 'm1', '@Rowan keep']);
  expect(cancelled).toEqual([]);
});

it('polls never overlap: a slow answer holds the next poll back', async () => {
  await sendOne();
  let active = 0;
  let peak = 0;
  let calls = 0;
  resultImpl = async () => {
    calls++;
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 1500));
    active--;
    return 'pending';
  };
  await vi.advanceTimersByTimeAsync(4000);
  expect(peak).toBe(1);
  expect(calls).toBeLessThan(4);
});

it('a delayed final word and a duplicate count the post once', async () => {
  await sendOne();
  resultImpl = async () => {
    await new Promise((r) => setTimeout(r, 800));
    return 'posted';
  };
  await vi.advanceTimersByTimeAsync(POLL_MS + 900);
  expect(useYtPost.getState().phase).toBe('posted');
  await vi.advanceTimersByTimeAsync(2000);
  expect(useYtPost.getState().used).toBe(1);
});

it('a duplicate final word that arrives late does not count twice', async () => {
  await sendOne();
  const late: Array<(w: string) => void> = [];
  resultImpl = () => new Promise<string>((r) => late.push(r));
  await vi.advanceTimersByTimeAsync(POLL_MS + 5);
  expect(late).toHaveLength(1);
  late[0]('posted');
  late[0]('posted');
  await vi.advanceTimersByTimeAsync(1);
  expect(useYtPost.getState().used).toBe(1);
  await vi.advanceTimersByTimeAsync(POSTED_MS + 500);
  expect(useYtPost.getState().used).toBe(1);
});

it('persistent rejection past 15 s shows the uncertain line and keeps the text', async () => {
  await sendOne();
  resultImpl = async () => {
    throw 'down';
  };
  await vi.advanceTimersByTimeAsync(LOST_MS - 1000);
  expect(useYtPost.getState().phase).toBe('pending');
  await vi.advanceTimersByTimeAsync(2000);
  const s = useYtPost.getState();
  expect([s.phase, s.error, s.text, s.ticket]).toEqual(['compose', 'unknown', '@Rowan keep', null]);
  expect(errorLine('unknown')).toMatch(/may have posted/);
});

it('a paste cut to 200 code points sets the clipped flag; a short edit clears it', () => {
  useYtPost.getState().open(TARGET);
  useYtPost.getState().setText('x'.repeat(250));
  expect(useYtPost.getState().clipped).toBe(true);
  useYtPost.getState().setText('short');
  expect(useYtPost.getState().clipped).toBe(false);
});

it('a refused post keeps the account and shows what YouTube said', async () => {
  mocks.set('wall2_ytpost_why', () => ({ reason: 'forbidden', status: 403 }));
  useYtPost.getState().open(TARGET);
  await settle();
  useYtPost.getState().pick('hc');
  await useYtPost.getState().send();
  answer = 'not-allowed';
  await vi.advanceTimersByTimeAsync(500);
  const s = useYtPost.getState();
  expect([s.error, s.errorSlot, s.why]).toEqual(['not-allowed', 'hc', { reason: 'forbidden', status: 403 }]);
  expect(whyLine(s.why!)).toBe('YouTube said: forbidden (403)');
  expect(NOT_ALLOWED_HINT).toBe('Check who can chat in YouTube Studio');
  useYtPost.getState().setText('@Rowan again');
  expect(useYtPost.getState().why).toBeNull();
});

it('a failing why call leaves the plain error', async () => {
  mocks.set('wall2_ytpost_why', () => {
    throw 'gone';
  });
  useYtPost.getState().open(TARGET);
  await settle();
  useYtPost.getState().pick('ae');
  await useYtPost.getState().send();
  answer = 'not-allowed';
  await vi.advanceTimersByTimeAsync(500);
  expect([useYtPost.getState().error, useYtPost.getState().why]).toEqual(['not-allowed', null]);
});

it('a new send clears the old refusal, so a local failure shows no YouTube said line', async () => {
  mocks.set('wall2_ytpost_why', () => ({ reason: 'forbidden', status: 403 }));
  useYtPost.getState().open(TARGET);
  await settle();
  useYtPost.getState().pick('hc');
  await useYtPost.getState().send();
  answer = 'not-allowed';
  await vi.advanceTimersByTimeAsync(500);
  expect([useYtPost.getState().why !== null, useYtPost.getState().errorSlot]).toEqual([true, 'hc']);
  queueError = 'too-fast';
  await useYtPost.getState().send();
  const s = useYtPost.getState();
  expect([s.error, s.why, s.errorSlot]).toEqual(['too-fast', null, null]);
});
