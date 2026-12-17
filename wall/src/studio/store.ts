import { create } from 'zustand';
import { usePlaceStore } from '../state/places';
import { chooseBackend, currentInfo, resetSeam, isLight, isQuiet, readStatus, wordOf, type KeyLightBackend, type Light, type Pair, type Patch, type Reading, type Side, type Target, type Word } from './keyLights';
import { notTaken, SIDES, sideReading, type Snapshot } from './model';

/** The amber line after a write a light did not take stays this long. */
export const NOTE_MS = 5000;
/** Reads while On Air or the drawer is visible. */
export const READ_EVERY_MS = 30_000;
/** After an answer that only said "not now" for a side, the lights are read once more this long after. */
export const QUIET_READ_MS = 1000;

/** What the wall moved on the key lights since the preset was set (the wall may reach them directly, so the home app may not know). */
export interface Moved {
  /** On, off or brightness. */
  keys: boolean;
  warmth: boolean;
}
const NOT_MOVED: Moved = { keys: false, warmth: false };
type Part = keyof Moved;
/** Per light and part: when it was moved, as a place in `clock`; 0 while it was not. `Moved` is what is left of it for the pages. */
type Moves = Record<Side, Record<Part, number>>;
const noMoves = (): Moves => ({ left: { keys: 0, warmth: 0 }, right: { keys: 0, warmth: 0 } });

interface KeyLightState extends Snapshot {
  /** Which sides have an address saved on this PC (what Tools shows); `status` is what the pages show, which also counts a side the home app can set. */
  saved: Snapshot['status'];
  /** The drawer (Fine tune) is open. */
  drawer: boolean;
  /** The Linked switch: one pair of sliders for both lights. */
  linked: boolean;
  /** One amber line for a write a light did not take. */
  note: string | null;
  /** A new object after every move, so a reader can tell that something moved since it looked. */
  moved: Moved;
  /** Writes in flight or waiting. */
  busy: number;
  /** The same count per light: a write to both lights counts for each. A slider waits only on its own lights. */
  busySides: Record<Side, number>;
  /** Counts finished runs of writes (the answer is in). */
  settled: number;
  setDrawer: (open: boolean) => void;
  setLinked: (linked: boolean) => void;
  /**
   * The preset was set: nothing has moved since. With a `moment`, what was moved after it stays. `asSet`: the lights are
   * as it set them now, so a read once they have settled says what moving it back means.
   */
  clearMoved: (asSet: boolean, moment?: number) => void;
  /** The saved sides, then both lights. */
  refresh: () => Promise<void>;
  /** Both lights, read now. */
  read: () => Promise<void>;
  /** Writes (coalesced here to the latest value for a target) and shows what the lights report after. */
  set: (target: Target, patch: Patch) => Promise<void>;
}

/** Tests only: a fixed back end. Otherwise the seam chooses on every read and write. */
let override: KeyLightBackend | null = null;
let noteTimer: ReturnType<typeof setTimeout> | undefined;
/** Counts the owner's moves and link choices, so a read can tell which of them came after it started. */
let clock = 0;
let linkAt = 0;
let moves = noMoves();
/** How each light was when the preset was set or saved, where a read since then has said so. */
let base: Record<Side, Light | null> = { left: null, right: null };
/** The lights that can still get a `base`: nothing was sent to them since the preset was set. */
let baseOpen: Record<Side, boolean> = { left: false, right: false };
/** A light can still report how it was before the preset this long after it was set: only a read that starts later gives `base`. */
export const BASE_AFTER_MS = 2500;
let baseReady = false;
let baseTimer: ReturnType<typeof setTimeout> | undefined;
let quietTimer: ReturnType<typeof setTimeout> | undefined;
/** The sides the pending follow-up read was asked for by a quiet answer. */
const quietPending = new Set<Side>();
const waiting = new Map<Target, Patch>();
const running = new Set<Target>();
/** Set while the home app reads the lights for a save: no key light write goes out until it is done. */
let held: Promise<void> | null = null;
/**
 * Which answer may land. Per side, a read answers only if no newer read, write start or write answer
 * has happened since it began (`readGen`); a write answers only if no newer write for that side has
 * started (`writeGen`). So an older answer never lands after a newer one, whichever target it came from.
 */
const readGen: Record<Side, number> = { left: 0, right: 0 };
const writeGen: Record<Side, number> = { left: 0, right: 0 };

/** Tests only: another back end. */
export function setBackend(b: KeyLightBackend): void {
  override = b;
}

const PARTS: readonly Part[] = ['keys', 'warmth'];
const movedOf = (): Moved => ({ keys: SIDES.some((x) => moves[x].keys > 0), warmth: SIDES.some((x) => moves[x].warmth > 0) });

/** Drops the follow-up read a quiet answer asked for: a newer write brings its own read back, and with nothing showing the lights there is no one to read for. */
export function cancelQuietRead(): void {
  clearTimeout(quietTimer);
  quietTimer = undefined;
  quietPending.clear();
}

let pollUsers = 0;
/** The polling hook's users: when the last one goes, a waiting follow-up read is dropped with it. */
export function pollUserChange(by: 1 | -1): void {
  pollUsers = Math.max(0, pollUsers + by);
  if (pollUsers === 0) cancelQuietRead();
}

const fresh = (): Snapshot & { saved: Snapshot['status'] } => ({ status: null, saved: null, left: null, right: null });
const sidesOf = (target: Target): readonly Side[] => (target === 'both' ? SIDES : [target]);
const bump = (counts: Record<Side, number>, sides: readonly Side[], by: number): Record<Side, number> => {
  const next = { ...counts };
  for (const side of sides) next[side] = Math.max(0, next[side] + by);
  return next;
};

export const useKeyLights = create<KeyLightState>((set, get) => {
  /** The back end now: which sides have an address, what the direct one has answered, what the home app can set. */
  const backend = {
    read: () => (override ?? choose()).read(),
    set: (target: Target, patch: Patch) => (override ?? choose()).set(target, patch),
  };
  function choose(): KeyLightBackend {
    const st = get().saved ?? get().status;
    return chooseBackend(currentInfo(st && st !== 'failed' ? { left: st.left, right: st.right } : null));
  }
  /**
   * What the pages may treat as usable: a side with a saved address, or any side while the last good studio
   * answer says the home app can set the key lights (then the seam reads and writes through it).
   */
  const effective = (raw: Snapshot['status']): Snapshot['status'] => {
    if (raw === null || raw === 'failed' || !currentInfo().homeCanSet) return raw;
    return { left: true, right: true, unreadable: raw.unreadable };
  };
  const raise = (text: string) => {
    clearTimeout(noteTimer);
    set({ note: text });
    noteTimer = setTimeout(() => set({ note: null }), NOTE_MS);
  };
  const failedPair = (target: Target, word: Word): Pair => ({
    left: target === 'right' ? null : word,
    right: target === 'left' ? null : word,
  });

  /** Both lights from the back end. Applies each side only while it is still the newest answer; always returns what was read. */
  const fetchRead = async (): Promise<Pair | null> => {
    const raw = get().saved ?? get().status;
    const status = effective(raw);
    if (status !== get().status) set({ status });
    if (status === null || status === 'failed') return null;
    if (!status.left && !status.right) {
      set({ left: null, right: null });
      return null;
    }
    const token = { left: ++readGen.left, right: ++readGen.right };
    const settled = baseReady;
    let pair: Pair;
    try {
      pair = await backend.read();
    } catch (e) {
      const w = wordOf(e);
      pair = { left: status.left ? w : null, right: status.right ? w : null };
    }
    const next: Partial<Snapshot> = {};
    for (const side of SIDES) {
      const r: Reading | null = pair[side];
      // A word that only says "not now" never replaces what is shown; the next read corrects it.
      if (r !== null && !isQuiet(r) && readGen[side] === token[side]) {
        next[side] = r;
        if (baseOpen[side] && settled && baseReady && isLight(r)) {
          base[side] = r;
          baseOpen[side] = false;
        }
      }
    }
    set(next);
    return pair;
  };

  /** One run for a target: send what is waiting, again while more arrived, then show what the lights say. */
  const drain = async (target: Target) => {
    running.add(target);
    const sides = sidesOf(target);
    const state = get();
    const before: Partial<Record<Side, Light>> = {};
    for (const side of sides) {
      const r = sideReading(state, side);
      if (isLight(r)) before[side] = r;
    }
    const asked: Patch = {};
    const failedSides = new Set<Side>();
    // Sides whose newest write answered only "not now": what is shown for them may be old.
    const quietSides = new Set<Side>();
    let last: Pair = { left: null, right: null };
    try {
      for (let patch = waiting.get(target); patch; patch = waiting.get(target)) {
        if (held) {
          // Still waiting while it is held: a newer value for this target takes its place.
          await held;
          continue;
        }
        waiting.delete(target);
        Object.assign(asked, patch);
        const token = { left: 0, right: 0 };
        // This write brings its own read back; one that an earlier quiet answer asked for this side (or both) would land in
        // its middle. A write to the other light leaves it alone.
        if (sides.some((side) => quietPending.has(side))) cancelQuietRead();
        for (const side of sides) {
          token[side] = ++writeGen[side];
          baseOpen[side] = false;
          // Reads that began before this write cannot know its result.
          readGen[side]++;
        }
        let pair: Pair;
        try {
          pair = await backend.set(target, patch);
        } catch (e) {
          pair = failedPair(target, wordOf(e));
        }
        last = pair;
        const next: Partial<Snapshot> = {};
        for (const side of sides) {
          const r = pair[side];
          if (r !== null && isQuiet(r)) {
            if (writeGen[side] === token[side]) quietSides.add(side);
            continue;
          }
          if (r === null) continue;
          if (isLight(r)) {
            failedSides.delete(side);
            if (writeGen[side] === token[side]) quietSides.delete(side);
            // Only the newest write for a side shows its answer.
            if (writeGen[side] === token[side]) {
              next[side] = r;
              readGen[side]++;
            }
          } else {
            failedSides.add(side);
          }
        }
        set(next);
      }
    } finally {
      running.delete(target);
    }
    // A write the light took in words but not in fact: the read back still equals what it was before.
    const refused = new Set<Side>();
    for (const side of sides) {
      const r = last[side];
      const b = before[side];
      if (isLight(r) && b && !failedSides.has(side) && notTaken(b, asked, r)) refused.add(side);
    }
    clock++;
    for (const side of sides) {
      const r = last[side];
      if (!isLight(r) || refused.has(side)) continue;
      const was = base[side];
      if (was) {
        // Moved back to how it was set is not moved.
        if (asked.on !== undefined || asked.brightness !== undefined) moves[side].keys = r.on !== was.on || r.brightness !== was.brightness ? clock : 0;
        if (asked.kelvin !== undefined) moves[side].warmth = r.kelvin !== was.kelvin ? clock : 0;
        continue;
      }
      // How it was set is not known, and what was shown may be older than the preset: any move counts.
      if (asked.on !== undefined || asked.brightness !== undefined) moves[side].keys = clock;
      if (asked.kelvin !== undefined) moves[side].warmth = clock;
    }
    set({ moved: movedOf() });
    if (failedSides.size > 0) {
      // The follow-up read still runs when another target is busy, and what it read decides the line.
      const pair = await fetchRead();
      for (const side of failedSides) if (isLight(pair?.[side])) refused.add(side);
    }
    // One more read soon, so a side that kept an old value after a quiet answer is corrected before the next poll.
    // Nothing is armed with no one polling: no screen shows the lights, so there is no one to read for.
    if (quietSides.size > 0 && pollUsers > 0) {
      for (const side of quietSides) quietPending.add(side);
      if (quietTimer === undefined) {
        quietTimer = setTimeout(() => {
          quietTimer = undefined;
          quietPending.clear();
          void fetchRead();
        }, QUIET_READ_MS);
      }
    }
    if (refused.size === 2) raise('The key lights did not take that change');
    else if (refused.size === 1) raise(`The ${[...refused][0]} key light did not take that change`);
    set((s) => ({ busy: Math.max(0, s.busy - 1), busySides: bump(s.busySides, sides, -1), settled: s.settled + 1 }));
  };

  return {
    ...fresh(),
    drawer: false,
    linked: true,
    note: null,
    moved: NOT_MOVED,
    busy: 0,
    busySides: { left: 0, right: 0 },
    settled: 0,
    setDrawer: (open) => set({ drawer: open }),
    setLinked: (linked) => {
      linkAt = ++clock;
      set({ linked });
    },
    clearMoved: (asSet, moment = clock) => {
      clearTimeout(baseTimer);
      baseReady = false;
      base = { left: null, right: null };
      for (const side of SIDES) {
        for (const part of PARTS) if (moves[side][part] <= moment) moves[side][part] = 0;
        baseOpen[side] = asSet && PARTS.every((part) => moves[side][part] === 0) && get().busySides[side] === 0;
      }
      set({ moved: movedOf() });
      if (!baseOpen.left && !baseOpen.right) return;
      baseTimer = setTimeout(() => {
        baseReady = true;
        // With no screen showing the lights, the next one that does reads them anyway.
        if (pollUsers > 0 && (baseOpen.left || baseOpen.right)) void fetchRead();
      }, BASE_AFTER_MS);
    },
    async refresh() {
      try {
        const raw = await readStatus();
        set({ saved: raw, status: effective(raw) });
      } catch {
        set({ saved: 'failed', status: 'failed' });
        return;
      }
      await get().read();
    },
    async read() {
      await fetchRead();
    },
    async set(target, patch) {
      const merged = { ...waiting.get(target), ...patch };
      waiting.set(target, merged);
      if (running.has(target)) return;
      set((s) => ({ busy: s.busy + 1, busySides: bump(s.busySides, sidesOf(target), 1) }));
      await drain(target);
    },
  };
});

/** Longer than a key light takes to answer or give up: 10 s for its turn, then two calls of 3 s at most. */
export const IDLE_WAIT_MS = 17_000;

/** What was moved, and from what, for a save that may be undone. */
export interface KeptMoves {
  moves: Moves;
  base: Record<Side, Light | null>;
}
export const keepMoves = (): KeptMoves => ({ moves: structuredClone(moves), base });
/** A save was undone: what was moved before it counts again, beside what was moved since. */
export function joinMoves(old: KeptMoves): void {
  clearTimeout(baseTimer);
  base = { ...old.base };
  baseOpen = { left: false, right: false };
  for (const side of SIDES) for (const part of PARTS) moves[side][part] = Math.max(moves[side][part], old.moves[side][part]);
  useKeyLights.setState({ moved: movedOf() });
}

/** This moment, for `clearMoved` and `linkedSince`. */
export const momentNow = (): number => clock;
/** The link was chosen after that moment. */
export const linkedSince = (moment: number): boolean => linkAt > moment;

/** Resolves true once no key light write is out, or false when one has still not settled after `IDLE_WAIT_MS`. */
export function keyLightsIdle(): Promise<boolean> {
  if (useKeyLights.getState().busy === 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (idle: boolean) => {
      clearTimeout(timer);
      stop();
      resolve(idle);
    };
    const timer = setTimeout(() => done(false), IDLE_WAIT_MS);
    const stop = useKeyLights.subscribe((s) => {
      if (s.busy === 0) done(true);
    });
  });
}

/** Keeps key light writes that have not gone out yet waiting until the answer is called. */
export function holdKeyLights(): () => void {
  let release = () => {};
  const mine = new Promise<void>((resolve) => (release = resolve));
  held = mine;
  return () => {
    if (held === mine) held = null;
    release();
  };
}

// Leaving the place a drawer was opened on closes it: its host is a different one on each place.
usePlaceStore.subscribe((s, prev) => {
  if (s.active !== prev.active && useKeyLights.getState().drawer) useKeyLights.getState().setDrawer(false);
});

/** Tests only: back to nothing known. */
export function resetKeyLights(): void {
  clearTimeout(noteTimer);
  cancelQuietRead();
  pollUsers = 0;
  waiting.clear();
  running.clear();
  running.clear();
  held = null;
  clearTimeout(baseTimer);
  baseReady = false;
  clock = linkAt = 0;
  moves = noMoves();
  base = { left: null, right: null };
  baseOpen = { left: false, right: false };
  readGen.left = readGen.right = writeGen.left = writeGen.right = 0;
  override = null;
  resetSeam();
  useKeyLights.setState({ ...fresh(), drawer: false, linked: true, note: null, moved: NOT_MOVED, busy: 0, busySides: { left: 0, right: 0 }, settled: 0 });
}
