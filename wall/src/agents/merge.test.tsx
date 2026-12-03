import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { useFocusStore } from '../focus/store';
import type { WeatherState } from '../weather/useWeather';
import { CentreSlot } from './CentreSlot';
import { lane, summary } from './fixtures';
import { HOLD_MERGE_MS, HOLD_MOVE_PX, HOLD_MS, normalizeSummary, prWhyNot, type Lane, type LanePr } from './model';
import { MERGE_NOTE_MS, mergeWords, resetMerges, seedMerge, useMergeStore, type MergeEntry } from './merge';
import { resetAgents, retryAgents } from './useAgents';
import { resetSnooze } from './snooze';
import { resetTip } from '../ui/HoverTip';

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const weather: WeatherState = { reading: null, failed: false, now: 0 };
const ID = 'a1b2c3d4-0003';
const HEAD = '0123456789ab';
let answer: () => unknown;
let opened: string[] = [];
let merges: unknown[] = [];
let mergeAnswer: () => unknown | Promise<unknown>;
let reads = 0;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 10, 11, 10, 24));
  useFocusStore.getState().dispose();
  localStorage.clear();
  opened = [];
  merges = [];
  reads = 0;
  answer = () => summary({ merge: true, lanes: [ready()] });
  mergeAnswer = () => ({ result: 'merged', reason: null });
  mocks.set('wall2_omni_summary', () => {
    reads += 1;
    return answer();
  });
  mocks.set('wall2_focus_omnigent', (args) => {
    opened.push(String(args?.id));
  });
  mocks.set('wall2_omni_merge', (args) => {
    merges.push(args);
    return mergeAnswer();
  });
  mocks.set('get_do_not_disturb', () => false);
  resetAgents();
  resetMerges();
});
afterEach(() => {
  resetSnooze();
  resetTip();
  resetAgents();
  resetMerges();
  useFocusStore.getState().dispose();
  vi.useRealTimers();
  mocks.clear();
});

const readyPr = (over: Partial<LanePr> = {}): LanePr => ({ number: 561, ci: 'passing', ready: true, head: HEAD, gate: 'ok', draft: false, ...over });
const ready = (over: Partial<Lane> = {}, pr: Partial<LanePr> = {}): Lane =>
  lane({ id: ID, title: 'Admin pill polish', stage: 'pr', state: 'review', line: 'Checks passed. Ready when you are.', pr: readyPr(pr), ...over });

const mount = async () => {
  const r = render(<CentreSlot weather={weather} />);
  await flush();
  return r;
};
const btn = (r: { container: HTMLElement }) => r.container.querySelector('.hold') as HTMLElement;
const lm = (r: { container: HTMLElement }) => r.container.querySelector('.lane:not(.slim) .lm') as HTMLElement;

it('shows the merge button only on a card the helper says can merge', async () => {
  const r = await mount();
  expect(btn(r).textContent).toBe('Hold to merge');
  expect(btn(r).getAttribute('aria-label')).toBe('Hold for 1.5 seconds to merge PR 561');
  // No head: no button (the helper would refuse it).
  answer = () => summary({ merge: true, lanes: [ready({}, { head: undefined })] });
  r.unmount();
  const r2 = await mount();
  expect(btn(r2)).toBeNull();
});

it('an older helper keeps the open-chat hold and never calls the merge command', async () => {
  answer = () => summary({ lanes: [lane({ id: ID, stage: 'pr', state: 'review', pr: { number: 561, ci: 'passing', ready: true } })] });
  const r = await mount();
  expect(btn(r).textContent).toBe('Hold to merge');
  fireEvent.pointerDown(btn(r));
  await flush(HOLD_MS);
  expect(opened).toEqual([ID]);
  expect(merges).toEqual([]);
});

it('a hold of 1499 ms does nothing; 1500 ms merges once with the card id, PR and head', async () => {
  const r = await mount();
  fireEvent.pointerDown(btn(r), { pointerId: 1 });
  await flush(HOLD_MERGE_MS - 1);
  expect(merges).toEqual([]);
  fireEvent.pointerUp(btn(r), { pointerId: 1 });
  await flush(2000);
  expect(merges).toEqual([]);
  fireEvent.pointerDown(btn(r), { pointerId: 1 });
  await flush(HOLD_MERGE_MS);
  expect(merges).toEqual([{ id: ID, pr: 561, head: HEAD }]);
  expect(opened).toEqual([]);
});

it('a 13 px move, a pointer leave and a pointer cancel make no merge call', async () => {
  const r = await mount();
  fireEvent.pointerDown(btn(r), { pointerId: 1, clientX: 100, clientY: 100 });
  await flush(500);
  fireEvent.pointerMove(btn(r), { pointerId: 1, clientX: 100 + HOLD_MOVE_PX + 1, clientY: 100 });
  await flush(2000);
  fireEvent.pointerDown(btn(r), { pointerId: 1 });
  await flush(500);
  fireEvent.pointerLeave(btn(r), { pointerId: 1 });
  await flush(2000);
  fireEvent.pointerDown(btn(r), { pointerId: 1 });
  await flush(500);
  fireEvent.pointerCancel(btn(r), { pointerId: 1 });
  await flush(2000);
  expect(merges).toEqual([]);
});

it('the keyboard needs the full hold: Enter held merges once, a tap and key repeat do not', async () => {
  const r = await mount();
  fireEvent.keyDown(btn(r), { key: 'Enter' });
  await flush(500);
  fireEvent.keyUp(btn(r), { key: 'Enter' });
  await flush(2000);
  expect(merges).toEqual([]);
  fireEvent.keyDown(btn(r), { key: ' ' });
  await flush(700);
  fireEvent.keyDown(btn(r), { key: ' ', repeat: true });
  await flush(HOLD_MERGE_MS - 700 - 1);
  expect(merges).toEqual([]);
  await flush(1);
  expect(merges).toHaveLength(1);
  await flush(3000);
  expect(merges).toHaveLength(1);
});

it('a second hold while one merge runs makes no second call, and the button is gone', async () => {
  let release: (v: unknown) => void = () => undefined;
  mergeAnswer = () => new Promise((res) => (release = res));
  answer = () => summary({ merge: true, lanes: [ready(), ready({ id: 'a1b2c3d4-0004' }, { number: 570 })] });
  const r = await mount();
  const [first] = [...r.container.querySelectorAll('.hold')] as HTMLElement[];
  fireEvent.pointerDown(first, { pointerId: 1 });
  await flush(HOLD_MERGE_MS);
  expect(merges).toHaveLength(1);
  const lanes = r.container.querySelectorAll('.lane:not(.slim)');
  expect(lanes[0].querySelector('.hold')).toBeNull();
  expect(lanes[0].querySelector('[role=status]')!.textContent).toBe('Merging PR 561...');
  const other = lanes[1].querySelector('.hold') as HTMLElement;
  fireEvent.pointerDown(other, { pointerId: 1 });
  await flush(HOLD_MERGE_MS);
  expect(merges).toHaveLength(1);
  // The second card says why nothing happened, and the note goes by itself.
  const note = r.container.querySelectorAll('.lane:not(.slim)')[1].querySelector('[role=status]')!;
  expect(note.textContent).toBe('Another merge is running');
  await flush(MERGE_NOTE_MS);
  expect(r.container.querySelectorAll('.lane:not(.slim)')[1].querySelector('[role=status]')).toBeNull();
  release({ result: 'merged', reason: null });
  await flush();
});

it('a merged answer says Merged, reads the summary again, and the note goes when the card is live', async () => {
  const r = await mount();
  const before = reads;
  fireEvent.pointerDown(btn(r), { pointerId: 1 });
  await flush(HOLD_MERGE_MS);
  const status = lm(r).querySelector('[role=status]')!;
  expect(status.textContent).toBe('Merged');
  expect(status.getAttribute('aria-live')).toBe('polite');
  expect(status.className).toContain('t-mint');
  expect(reads).toBeGreaterThan(before);
  // The next summary no longer shows the card at the PR stage.
  answer = () => summary({ merge: true, lanes: [ready({ stage: 'live', pr: null })] });
  await flush(15_000);
  expect(lm(r).querySelector('[role=status]')).toBeNull();
});

const phases: [string, { result: string; reason: string | null; failing?: number; total?: number }, string, string][] = [
  ['refused ci-failing', { result: 'refused', reason: 'ci-failing', failing: 2, total: 6 }, 'Not merged: 2 of 6 checks failing', 't-amber'],
  ['refused ci-running', { result: 'refused', reason: 'ci-running' }, 'Not merged: checks still running', 't-amber'],
  ['refused ci-unknown', { result: 'refused', reason: 'ci-unknown' }, 'Not merged: checks could not be read', 't-amber'],
  ['refused changes-requested', { result: 'refused', reason: 'changes-requested' }, 'Not merged: a reviewer asked for changes', 't-amber'],
  ['refused draft', { result: 'refused', reason: 'draft' }, 'Not merged: still a draft', 't-amber'],
  ['refused conflicted', { result: 'refused', reason: 'conflicted' }, 'Not merged: conflicts with its base', 't-amber'],
  ['refused blocked', { result: 'refused', reason: 'blocked' }, 'Not merged: a branch rule blocks it', 't-amber'],
  ['refused behind', { result: 'refused', reason: 'behind' }, 'Not merged: behind its base branch', 't-amber'],
  ['refused checking', { result: 'refused', reason: 'checking' }, 'Not merged: GitHub still checking, try in a minute', 't-amber'],
  ['refused head-moved', { result: 'refused', reason: 'head-moved' }, 'Not merged: the PR changed, look again', 't-amber'],
  ['refused changed', { result: 'refused', reason: 'changed' }, 'Not merged: the PR changed, look again', 't-amber'],
  ['refused not-ready', { result: 'refused', reason: 'not-ready' }, 'Not merged: the PR changed, look again', 't-amber'],
  ['refused stale', { result: 'refused', reason: 'stale' }, 'Not merged: the PR changed, look again', 't-amber'],
  ['refused already-merged', { result: 'refused', reason: 'already-merged' }, 'Already merged', 't-amber'],
  ['refused closed', { result: 'refused', reason: 'closed' }, 'Not merged: the PR is closed', 't-amber'],
  ['refused github-refused', { result: 'refused', reason: 'github-refused' }, 'GitHub refused; open the chat for why', 't-amber'],
  ['refused not-admin', { result: 'refused', reason: 'not-admin' }, "Not merged: the box's sign-in is not an admin", 't-amber'],
  ['refused not-allowed', { result: 'refused', reason: 'not-allowed' }, 'Not merged: this PC is not allowed to merge from the box', 't-amber'],
  ['refused busy', { result: 'refused', reason: 'busy' }, 'Another merge is running', 't-amber'],
  ['refused too-many', { result: 'refused', reason: 'too-many' }, 'Not merged: too many merges this hour', 't-amber'],
  ['failed signed-out', { result: 'failed', reason: 'signed-out' }, 'Merge failed: the box must sign in to OmniGent again', 't-red'],
  ['failed github-down', { result: 'failed', reason: 'github-down' }, 'Merge failed: GitHub did not answer', 't-red'],
  ['failed unreachable', { result: 'failed', reason: 'unreachable' }, 'Merge failed: could not reach the box', 't-red'],
  ['failed upstream', { result: 'failed', reason: 'upstream' }, 'Merge failed: could not reach the box', 't-red'],
  ['failed bad-answer', { result: 'failed', reason: 'bad-answer' }, 'Merge failed: could not reach the box', 't-red'],
  ['unknown', { result: 'unknown', reason: null }, 'Not sure it merged; tap to check', 't-cyan'],
];

for (const [name, out, line, tone] of phases) {
  it(`says "${line}" for ${name}`, async () => {
    mergeAnswer = () => out;
    const r = await mount();
    fireEvent.pointerDown(btn(r), { pointerId: 1 });
    await flush(HOLD_MERGE_MS);
    const status = lm(r).querySelector('[role=status]')!;
    expect(status.textContent).toBe(line);
    expect(status.className).toContain(tone);
    expect(status.className).toContain('merge-status');
  });
}

it('a word from Rust that refused before any request is shown as refused or failed', async () => {
  for (const [word, line] of [['stale', 'Not merged: the PR changed, look again'], ['busy', 'Another merge is running'], ['not-configured', 'Merge failed: could not reach the box'], ['forbidden', 'Merge failed: could not reach the box']]) {
    mergeAnswer = () => Promise.reject(new Error(word));
    const r = await mount();
    fireEvent.pointerDown(btn(r), { pointerId: 1 });
    await flush(HOLD_MERGE_MS);
    expect(lm(r).querySelector('[role=status]')!.textContent).toBe(line);
    r.unmount();
    resetMerges();
    resetAgents();
  }
});

it('a merge call that never answers is unknown after 60 seconds', async () => {
  mergeAnswer = () => new Promise(() => undefined);
  const r = await mount();
  fireEvent.pointerDown(btn(r), { pointerId: 1 });
  await flush(HOLD_MERGE_MS);
  expect(lm(r).querySelector('[role=status]')!.textContent).toBe('Merging PR 561...');
  await flush(60_000);
  expect(lm(r).querySelector('[role=status]')!.textContent).toBe('Not sure it merged; tap to check');
});

it('tapping an unknown note opens the chat', async () => {
  mergeAnswer = () => ({ result: 'unknown', reason: null });
  const r = await mount();
  fireEvent.pointerDown(btn(r), { pointerId: 1 });
  await flush(HOLD_MERGE_MS);
  fireEvent.click(lm(r).querySelector('[role=status]')!);
  await flush();
  expect(opened).toEqual([ID]);
});

it('a refusal and a failure clear after 12 seconds; the button comes back', async () => {
  mergeAnswer = () => ({ result: 'refused', reason: 'draft' });
  const r = await mount();
  fireEvent.pointerDown(btn(r), { pointerId: 1 });
  await flush(HOLD_MERGE_MS);
  expect(lm(r).querySelector('[role=status]')).not.toBeNull();
  await flush(MERGE_NOTE_MS - 1);
  expect(lm(r).querySelector('[role=status]')).not.toBeNull();
  await flush(1);
  expect(lm(r).querySelector('[role=status]')).toBeNull();
  expect(btn(r)).not.toBeNull();
});

it('retries the summary read after every outcome', async () => {
  for (const out of [{ result: 'merged', reason: null }, { result: 'refused', reason: 'busy' }, { result: 'failed', reason: 'upstream' }, { result: 'unknown', reason: null }]) {
    mergeAnswer = () => out;
    const r = await mount();
    const before = reads;
    fireEvent.pointerDown(btn(r), { pointerId: 1 });
    await flush(HOLD_MERGE_MS);
    expect(reads).toBeGreaterThan(before);
    r.unmount();
    resetMerges();
    resetAgents();
  }
});

it('a card with a PR that cannot merge says why, with no button', async () => {
  const why: [Partial<LanePr>, string][] = [
    [{ ready: false, gate: 'draft', draft: true }, 'Draft PR'],
    [{ ready: false, ci: 'failing', gate: 'ci-failing', failing: 2, total: 6 }, '2 of 6 failing'],
    [{ ready: false, ci: 'pending', gate: 'ci-running' }, 'Checks running'],
    [{ ready: false, gate: 'ci-unknown' }, 'Checks unknown'],
    [{ ready: false, gate: 'changes-requested' }, 'Changes asked'],
    [{ ready: false, gate: 'conflicted' }, 'Conflicts'],
    [{ ready: false, gate: 'blocked' }, 'Blocked by a rule'],
    [{ ready: false, gate: 'behind' }, 'Behind base'],
    [{ ready: false, gate: 'checking' }, 'GitHub checking'],
  ];
  for (const [pr, text] of why) {
    answer = () => summary({ merge: true, lanes: [ready({}, pr)] });
    const r = await mount();
    expect(btn(r), text).toBeNull();
    expect(lm(r).textContent).toBe(text);
    r.unmount();
    resetAgents();
  }
});

it('a stale answer says it waits for fresh data and shows no button', async () => {
  answer = () => summary({ merge: true, stale: true, lanes: [ready()] });
  const r = await mount();
  expect(btn(r)).toBeNull();
  expect(lm(r).textContent).toBe('Waits for fresh data');
});

it('prWhyNot has the full sentence for a tip, and nothing for a card that is ready or not at PR', () => {
  expect(prWhyNot(ready({}, { ready: false, gate: 'draft', draft: true }))).toEqual({ text: 'Draft PR', tip: 'Not ready to merge: it is still a draft.' });
  expect(prWhyNot(ready({}, { ready: false, ci: 'failing', gate: 'ci-failing', failing: 2, total: 6 }))?.text).toBe('2 of 6 failing');
  expect(prWhyNot(ready({}, { ready: false, ci: 'failing', gate: 'ci-failing', failing: 2, total: 6 }))?.tip).toBe('Not ready to merge: 2 of 6 checks are failing.');
  expect(prWhyNot(ready())).toBeNull();
  expect(prWhyNot(lane({ stage: 'build', pr: null }))).toBeNull();
  // An older helper (no gate): draft and checks only.
  const old = (pr: LanePr) => prWhyNot(lane({ stage: 'pr', pr }));
  expect(old({ number: 1, ci: 'pending', ready: false, draft: true })?.text).toBe('Draft PR');
  expect(old({ number: 1, ci: 'pending', ready: false })?.text).toBe('Checks running');
  expect(old({ number: 1, ci: 'failing', ready: false })?.text).toBe('Checks failing');
  expect(old({ number: 1, ci: 'passing', ready: false })).toBeNull();
});

it('a ready card whose gate is not ok is not merge-ready (an older helper has no gate)', async () => {
  answer = () => summary({ merge: true, lanes: [ready({}, { gate: 'behind' })] });
  const r = await mount();
  expect(btn(r)).toBeNull();
});

it('the summary keeps the merge flag and the new card facts, and drops wrong ones', () => {
  const s = normalizeSummary({ ...summary({ merge: true, lanes: [ready()] }) });
  expect(s?.merge).toBe(true);
  expect(s?.lanes[0].pr).toEqual(readyPr());
  const bad = normalizeSummary({ ...summary({ lanes: [ready({}, { head: 'ABC', gate: 'sudo' as never, draft: 'yes' as never })] }), merge: 'true' });
  expect(bad?.merge).toBe(false);
  expect(bad?.lanes[0].pr).toEqual({ number: 561, ci: 'passing', ready: true });
});

it('mergeWords covers the seeded states', () => {
  const e = (over: Partial<MergeEntry>): MergeEntry => ({ phase: 'refused', reason: null, failing: null, total: null, pr: 553, at: 0, ...over });
  expect(mergeWords(e({ phase: 'merging' }))).toBe('Merging PR 553...');
  expect(mergeWords(e({ reason: 'ci-failing' }))).toBe('Not merged: checks are failing');
  seedMerge({ id: ID, pr: 561 }, { phase: 'merged', reason: null, failing: null, total: null });
  expect(useMergeStore.getState().entries[`${ID}#561`].phase).toBe('merged');
});

it('only the primary button starts a hold: a right or middle click held for 1.5 s never merges', async () => {
  const r = await mount();
  for (const button of [1, 2, 3, 4]) {
    fireEvent.pointerDown(btn(r), { pointerId: 1, button, pointerType: 'mouse' });
    await flush(HOLD_MERGE_MS * 2);
    fireEvent.pointerUp(btn(r), { pointerId: 1, button, pointerType: 'mouse' });
    await flush(10);
  }
  // A second finger (not the primary pointer) does not start one either.
  fireEvent.pointerDown(btn(r), { pointerId: 2, button: 0, pointerType: 'touch', isPrimary: false });
  await flush(HOLD_MERGE_MS * 2);
  expect(merges).toEqual([]);
  expect(btn(r).className).not.toContain('holding');
  // The primary button, by mouse, touch and pen, does.
  fireEvent.pointerDown(btn(r), { pointerId: 1, button: 0, pointerType: 'pen', isPrimary: true });
  await flush(HOLD_MERGE_MS);
  expect(merges).toHaveLength(1);
});

it('a modern helper shows Hold to merge only for gate ok; no or unknown gate says why', async () => {
  for (const gate of [undefined, 'zzz-new-word']) {
    answer = () => summary({ merge: true, lanes: [ready({}, {})] });
    const raw = (): unknown => {
      const sm = summary({ merge: true, lanes: [ready({}, {})] }) as unknown as { lanes: { pr: Record<string, unknown> }[]; sessionsList?: { pr: Record<string, unknown> }[] };
      for (const l of [...sm.lanes, ...(sm.sessionsList ?? [])]) {
        if (gate === undefined) delete l.pr.gate;
        else l.pr.gate = gate;
      }
      return sm;
    };
    answer = raw;
    const r = await mount();
    expect(btn(r), String(gate)).toBeNull();
    expect(lm(r).textContent).toBe('Cannot merge yet');
    r.unmount();
    resetAgents();
  }
});

it('the hold reads the card as it is when it ends, not as it was when it began', async () => {
  const r = await mount();
  fireEvent.pointerDown(btn(r), { pointerId: 1 });
  await flush(500);
  // The PR gets a new head mid hold; the card stays ready.
  answer = () => summary({ merge: true, lanes: [ready({}, { head: 'fedcba987654' })] });
  retryAgents();
  await flush(0);
  await flush(HOLD_MERGE_MS - 500);
  expect(merges).toEqual([{ id: ID, pr: 561, head: 'fedcba987654' }]);
});
