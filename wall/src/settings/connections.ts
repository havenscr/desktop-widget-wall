import { create } from 'zustand';
import { invoke, isTauri } from '../bridge/tauri';
import { useToolsStore } from '../tools/store';

/**
 * Which private connectors are set up, as `wall2_connections` reports them (booleans only). Unknown counts as set up:
 * until the first answer, and after any failed read, every connector reads true, so a hiccup never hides anything.
 * The last good answer is cached in localStorage (`wall2-connections`, a cache and not a switch) and seeds the store at load,
 * so only the very first start of a new install shows the old cards for a moment.
 */
export const CONNECTION_IDS = ['tasks', 'home', 'agents', 'brief', 'calendar', 'sonos', 'keylights', 'share', 'stagepop'] as const;
export type ConnectionId = (typeof CONNECTION_IDS)[number];
export type Connections = Record<ConnectionId, boolean>;

export const CONNECTIONS_KEY = 'wall2-connections';

const ALL_SET = (): Connections => Object.fromEntries(CONNECTION_IDS.map((id) => [id, true])) as Connections;

/** Accepts only an object with all nine booleans; anything else is not an answer. */
function parse(raw: unknown): Connections | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  const out = {} as Connections;
  for (const id of CONNECTION_IDS) {
    if (typeof o[id] !== 'boolean') return null;
    out[id] = o[id] as boolean;
  }
  return out;
}

function cached(): Connections {
  // Only the real app seeds from the cache: a dev or gallery run (`?fresh=1`) must never leak into a later normal load.
  if (!isTauri()) return ALL_SET();
  try {
    const text = window.localStorage.getItem(CONNECTIONS_KEY);
    return (text && parse(JSON.parse(text))) || ALL_SET();
  } catch {
    return ALL_SET();
  }
}

function remember(c: Connections): void {
  try {
    window.localStorage.setItem(CONNECTIONS_KEY, JSON.stringify(c));
  } catch {
    /* blocked or full storage: the answer still holds for this run */
  }
}

interface ConnectionsState {
  connections: Connections;
  /** Reads again; a failed or malformed answer keeps the last one. */
  read: () => Promise<void>;
}

// Reads are numbered when they start; an answer older than one already applied is dropped (state and cache), so a slow
// boot read can never overwrite what a later read found.
let started = 0;
let applied = 0;

export const useConnectionsStore = create<ConnectionsState>((set) => ({
  connections: cached(),
  read: async () => {
    const id = ++started;
    try {
      const next = parse(await invoke<unknown>('wall2_connections'));
      if (!next || id < applied) return;
      applied = id;
      remember(next);
      set({ connections: next });
    } catch {
      /* keep the last answer */
    }
  },
}));

/** One connector's answer, for a component. */
export function useConnected(id: ConnectionId): boolean {
  return useConnectionsStore((s) => s.connections[id]);
}

/** One connector's answer, for code outside React. */
export function isConnected(id: ConnectionId): boolean {
  return useConnectionsStore.getState().connections[id];
}

/** Reads at once, again when Tools closes and when the window regains focus. Returns the cleanup. */
export function startConnections(): () => void {
  const read = () => void useConnectionsStore.getState().read();
  read();
  const unsubscribe = useToolsStore.subscribe((s, prev) => {
    if (prev.open && !s.open) read();
  });
  window.addEventListener('focus', read);
  return () => {
    unsubscribe();
    window.removeEventListener('focus', read);
  };
}

/** The places that can hide, and the connectors each one shows; a place hides when every one of them is not set up. */
export const PLACE_NEEDS = {
  home: ['home', 'tasks', 'sonos'],
  meet: ['calendar', 'brief', 'tasks'],
  tasks: ['tasks'],
} as const satisfies Record<string, readonly ConnectionId[]>;

/** True when `place` is one that can hide and none of its connectors is set up. */
export function placeHidden(place: string, c: Connections): boolean {
  const needs = (PLACE_NEEDS as Record<string, readonly ConnectionId[] | undefined>)[place];
  return !!needs && needs.every((id) => !c[id]);
}

export function usePlaceHidden(place: string): boolean {
  return useConnectionsStore((s) => placeHidden(place, s.connections));
}

export function isPlaceHidden(place: string): boolean {
  return placeHidden(place, useConnectionsStore.getState().connections);
}
