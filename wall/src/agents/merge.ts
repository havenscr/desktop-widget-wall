import { create } from 'zustand';
import { invoke } from '../bridge/tauri';
import { retryAgents } from './useAgents';
import type { Lane } from './model';

/**
 * The wall's merges, one at a time. A merge is started by a 1.5 second hold on a ready
 * card (`Lane.tsx`); this keeps what it is doing and what came of it, so the card can say
 * so in plain words. The wall holds no credential: Rust sends the card's id, PR number and
 * head to the helper, which does the merge.
 */
export type MergePhase = 'merging' | 'merged' | 'refused' | 'failed' | 'unknown';

export interface MergeEntry {
  phase: MergePhase;
  /** One word from the fixed list the helper and Rust use, or null. */
  reason: string | null;
  failing: number | null;
  total: number | null;
  /** The PR number, for the "Merging PR 553..." line. */
  pr: number;
  /** When the phase began (ms, this PC's clock). */
  at: number;
}

/** A merge call that takes longer than this is `unknown` (the helper's own limit is 40 seconds). */
export const MERGE_CALL_MS = 60_000;
/** A refusal or a failure stays on the card this long. */
export const MERGE_NOTE_MS = 12_000;
/** A `merged` or `unknown` note stays at most this long when the summary never settles it. */
export const MERGE_KEEP_MS = 120_000;

export const keyOf = (id: string, pr: number): string => `${id}#${pr}`;

export const useMergeStore = create<{ entries: Record<string, MergeEntry> }>(() => ({ entries: {} }));

const REFUSED_WORDS = ['not-ready', 'stale', 'busy', 'not-allowed'];
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function put(key: string, e: MergeEntry | null): void {
  useMergeStore.setState((st) => {
    const entries = { ...st.entries };
    if (e) entries[key] = e;
    else delete entries[key];
    return { entries };
  });
}

function clearLater(key: string, ms: number, at: number): void {
  const old = timers.get(key);
  if (old) clearTimeout(old);
  timers.set(
    key,
    setTimeout(() => {
      timers.delete(key);
      // Only the note that was set then goes; a newer one stays.
      if (useMergeStore.getState().entries[key]?.at === at) put(key, null);
    }, ms),
  );
}

/** True while any merge is running on the wall. */
export function anyMerging(entries: Record<string, MergeEntry> = useMergeStore.getState().entries): boolean {
  return Object.values(entries).some((e) => e.phase === 'merging');
}

/** The entry for a card, or null. */
export function entryFor(entries: Record<string, MergeEntry>, lane: Lane): MergeEntry | null {
  return lane.pr ? (entries[keyOf(lane.id, lane.pr.number)] ?? null) : null;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let id: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    id = setTimeout(() => reject(new Error('timed out')), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(id));
}

interface Answer {
  result?: unknown;
  reason?: unknown;
  failing?: unknown;
  total?: unknown;
}

/**
 * Start the merge of a card that `canMerge` allows. While any merge is running the card
 * says "Another merge is running" and nothing is sent. After every outcome the summary is read again, so the card settles at once.
 */
export async function startMerge(lane: Lane): Promise<void> {
  const pr = lane.pr;
  if (!pr || typeof pr.head !== 'string') return;
  const key = keyOf(lane.id, pr.number);
  if (anyMerging()) {
    // Another card is merging: say so on this one, for a few seconds.
    const at = Date.now();
    put(key, { phase: 'refused', reason: 'busy', failing: null, total: null, pr: pr.number, at });
    clearLater(key, MERGE_NOTE_MS, at);
    return;
  }
  const t0 = Date.now();
  put(key, { phase: 'merging', reason: null, failing: null, total: null, pr: pr.number, at: t0 });
  let next: MergeEntry;
  try {
    const a = await withTimeout(invoke<Answer>('wall2_omni_merge', { id: lane.id, pr: pr.number, head: pr.head }), MERGE_CALL_MS);
    const phase = a?.result === 'merged' || a?.result === 'refused' || a?.result === 'failed' || a?.result === 'unknown' ? a.result : 'failed';
    next = {
      phase,
      reason: typeof a?.reason === 'string' ? a.reason : phase === 'failed' ? 'bad-answer' : null,
      failing: typeof a?.failing === 'number' ? a.failing : null,
      total: typeof a?.total === 'number' ? a.total : null,
      pr: pr.number,
      at: Date.now(),
    };
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    // A timeout may have merged: unknown. A word from Rust that refused before any request
    // is a refusal; the rest is a failure.
    next =
      text === 'timed out'
        ? { phase: 'unknown', reason: null, failing: null, total: null, pr: pr.number, at: Date.now() }
        : { phase: REFUSED_WORDS.includes(text) ? 'refused' : 'failed', reason: text, failing: null, total: null, pr: pr.number, at: Date.now() };
  }
  put(key, next);
  clearLater(key, next.phase === 'refused' || next.phase === 'failed' ? MERGE_NOTE_MS : MERGE_KEEP_MS, next.at);
  void retryAgents();
}

/**
 * Called with each new summary's cards: a `merged` or `unknown` note goes once the card
 * is no longer at the PR stage with that PR (the summary has settled it).
 */
export function settleMerges(cards: readonly Lane[]): void {
  const entries = useMergeStore.getState().entries;
  for (const [key, e] of Object.entries(entries)) {
    if (e.phase !== 'merged' && e.phase !== 'unknown') continue;
    const still = cards.some((l) => l.stage === 'pr' && l.pr !== null && keyOf(l.id, l.pr.number) === key);
    if (!still) put(key, null);
  }
}

/** Tests only. */
export function resetMerges(): void {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  useMergeStore.setState({ entries: {} }, true);
}

/** Dev only: put an entry in the store (the `?agents=merged` style review states). */
export function seedMerge(lane: { id: string; pr: number }, e: Omit<MergeEntry, 'pr' | 'at'>): void {
  put(keyOf(lane.id, lane.pr), { ...e, pr: lane.pr, at: Date.now() });
}

const REFUSED: Record<string, string> = {
  'ci-running': 'Not merged: checks still running',
  'ci-unknown': 'Not merged: checks could not be read',
  'changes-requested': 'Not merged: a reviewer asked for changes',
  draft: 'Not merged: still a draft',
  conflicted: 'Not merged: conflicts with its base',
  blocked: 'Not merged: a branch rule blocks it',
  behind: 'Not merged: behind its base branch',
  checking: 'Not merged: GitHub still checking, try in a minute',
  'head-moved': 'Not merged: the PR changed, look again',
  changed: 'Not merged: the PR changed, look again',
  'not-ready': 'Not merged: the PR changed, look again',
  stale: 'Not merged: the PR changed, look again',
  'already-merged': 'Already merged',
  closed: 'Not merged: the PR is closed',
  'github-refused': 'GitHub refused; open the chat for why',
  'not-admin': "Not merged: the box's sign-in is not an admin",
  'not-allowed': 'Not merged: this PC is not allowed to merge from the box',
  busy: 'Another merge is running',
  'too-many': 'Not merged: too many merges this hour',
};

const FAILED: Record<string, string> = {
  'signed-out': 'Merge failed: the box must sign in to OmniGent again',
  'github-down': 'Merge failed: GitHub did not answer',
};

/** The one plain line a card says for its merge entry. */
export function mergeWords(e: MergeEntry): string {
  switch (e.phase) {
    case 'merging':
      return `Merging PR ${e.pr}...`;
    case 'merged':
      return 'Merged';
    case 'unknown':
      return 'Not sure it merged; tap to check';
    case 'refused':
      if (e.reason === 'ci-failing') return e.failing !== null && e.total !== null && e.total > 0 ? `Not merged: ${e.failing} of ${e.total} checks failing` : 'Not merged: checks are failing';
      return REFUSED[e.reason ?? ''] ?? 'Not merged: the PR changed, look again';
    default:
      return FAILED[e.reason ?? ''] ?? 'Merge failed: could not reach the box';
  }
}
