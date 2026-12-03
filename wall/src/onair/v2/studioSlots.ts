/** The eight studio keys: which action each slot holds, its label, and how a label is fitted to a key. */
export type SlotAction = 'scene1' | 'scene2' | 'scene3' | 'scene4' | 'mute' | 'camera' | 'share' | 'golive' | 'solo' | 'two' | 'mark' | 'snip' | 'hide';
/** What a key can show: a slot's action, or End show, which only ever stands in for Go live while the show is live. */
export type ShownAction = SlotAction | 'end';

export interface Slot {
  a: SlotAction;
  /** A label the user typed; only scene keys take one. */
  l?: string;
}

export interface SlotInfo {
  /** The short name drawn on the key. */
  label: string;
  /** The full name, for the tooltip and the picker. */
  full: string;
  group: 'streamyard' | 'wall';
  /** A scene key: its label can be edited. */
  scene?: true;
  /** The colour kind of the key; keys of no kind keep the base key colour. */
  kind?: StudioKind;
}

/** The colour kinds of the studio keys. The stylesheet colours each kind by data-skind. */
export type StudioKind = 'scene' | 'mic' | 'camera' | 'mark' | 'golive';

export const SLOT_INFO: Record<ShownAction, SlotInfo> = {
  scene1: { label: 'Full speaker', full: 'Full Screen Speaker', group: 'streamyard', scene: true, kind: 'scene' },
  scene2: { label: 'Presenter', full: 'Presenter View', group: 'streamyard', scene: true, kind: 'scene' },
  scene3: { label: '2 Person', full: '2 Person Presenter View', group: 'streamyard', scene: true, kind: 'scene' },
  scene4: { label: 'Screenshare', full: 'Screenshare', group: 'streamyard', scene: true, kind: 'scene' },
  mute: { label: 'Mute mic', full: 'Mute mic', group: 'streamyard', kind: 'mic' },
  camera: { label: 'Camera off', full: 'Camera off', group: 'streamyard', kind: 'camera' },
  share: { label: 'Share', full: 'Share', group: 'streamyard' },
  golive: { label: 'Go live', full: 'Go live', group: 'streamyard', kind: 'golive' },
  end: { label: 'End show', full: 'End show', group: 'streamyard', kind: 'golive' },
  solo: { label: 'Solo', full: 'Solo', group: 'streamyard' },
  two: { label: 'Two up', full: 'Two up', group: 'streamyard' },
  mark: { label: 'Mark a moment', full: 'Mark a moment', group: 'wall', kind: 'mark' },
  snip: { label: 'Snip', full: 'Snip', group: 'wall' },
  hide: { label: 'Hide screen', full: 'Hide screen', group: 'wall' },
};

/** The picker's order: the StreamYard group, then the Wall group. */
export const PICKER_ORDER: Record<'streamyard' | 'wall', SlotAction[]> = {
  streamyard: ['scene1', 'scene2', 'scene3', 'scene4', 'mute', 'camera', 'share', 'golive', 'solo', 'two'],
  wall: ['mark', 'snip', 'hide'],
};

/** The wall's studio command for each key that goes through the Stage Pop-out add-on. */
export const ADDON_ACTION: Partial<Record<ShownAction, 'scene' | 'mute' | 'camera'>> = {
  scene1: 'scene',
  scene2: 'scene',
  scene3: 'scene',
  scene4: 'scene',
  mute: 'mute',
  camera: 'camera',
};

export const SLOT_COUNT = 8;
export const SLOTS_KEY = 'wall2-studio-slots';
export const MAX_LABEL = 16;

export const DEFAULT_SLOTS: readonly Slot[] = [
  { a: 'scene1' },
  { a: 'scene2' },
  { a: 'scene3' },
  { a: 'scene4' },
  { a: 'mute' },
  { a: 'camera' },
  { a: 'mark' },
  { a: 'golive' },
];

/** The face of a toggle key from the last known state: Mute mic or Unmute mic, Camera off or Camera on. Other keys have none. */
export function toggleLabel(action: ShownAction, state: 'on' | 'off' | null): string | null {
  if (action === 'mute') return state === 'off' ? 'Unmute mic' : 'Mute mic';
  if (action === 'camera') return state === 'off' ? 'Camera on' : 'Camera off';
  return null;
}

export const slotLabel = (s: { a: ShownAction; l?: string }): string => (SLOT_INFO[s.a].scene && s.l ? s.l : SLOT_INFO[s.a].label);

/** The stored slots, or the defaults when nothing valid is stored. One bad entry throws the whole value away. */
export function parseSlots(raw: string | null): Slot[] {
  const defaults = DEFAULT_SLOTS.map((s) => ({ ...s }));
  if (!raw) return defaults;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return defaults;
    // Migration: seven keys were stored before Full Screen Speaker (scene1) came back. Put it at the start of the top
    // row and keep every saved key and label in order. A seven key layout that already holds scene1 somewhere keeps
    // it where it is and gains the first default key it lacks (else Snip) at the end.
    let v: unknown[] = parsed;
    if (v.length === SLOT_COUNT - 1) {
      const has = (a: string) => v.some((e) => typeof e === 'object' && e !== null && (e as { a?: unknown }).a === a);
      if (!has('scene1')) v = [{ a: 'scene1' }, ...v];
      else {
        // Seven keys that hold scene1 cannot hold all eight defaults, so one is always missing.
        const missing = DEFAULT_SLOTS.find((d) => !has(d.a));
        if (!missing) return defaults;
        v = [...v, { a: missing.a }];
      }
    }
    if (v.length !== SLOT_COUNT) return defaults;
    const out: Slot[] = [];
    for (const e of v) {
      if (typeof e !== 'object' || e === null) return defaults;
      const { a, l } = e as { a?: unknown; l?: unknown };
      if (typeof a !== 'string' || !Object.prototype.hasOwnProperty.call(SLOT_INFO, a)) return defaults;
      // End show is not a key of its own: an old stored one becomes Go live, which shows End show while live.
      const action = (a === 'end' ? 'golive' : a) as SlotAction;
      if (l !== undefined && typeof l !== 'string') return defaults;
      const label = typeof l === 'string' ? l.trim().slice(0, MAX_LABEL) : '';
      out.push(SLOT_INFO[action].scene && label ? { a: action, l: label } : { a: action });
    }
    return out;
  } catch {
    return defaults;
  }
}

export function loadSlots(): Slot[] {
  try {
    return parseSlots(localStorage.getItem(SLOTS_KEY));
  } catch {
    return parseSlots(null);
  }
}

export function saveSlots(slots: readonly Slot[]): void {
  try {
    localStorage.setItem(SLOTS_KEY, JSON.stringify(slots));
  } catch {
    // Storage may be blocked; the keys still work for this session.
  }
}

/** Most lines a label takes on a key: the icon (22 px), the gap (4 px) and two 20 px lines fill 66 of the key's 76 px. */
export const LABEL_LINES = 2;

/**
 * Lays a label out whole: on one line if it measures within `maxPx`, else wrapped at word boundaries onto at most
 * LABEL_LINES lines. Returns null when it cannot be shown whole (too many lines, or one word wider than a line).
 * It never drops a word or a letter and never adds an ellipsis.
 */
export function wrapLabel(text: string, maxPx: number, measure: (s: string) => number): string[] | null {
  const t = text.trim().replace(/\s+/g, ' ');
  if (!t) return [];
  const lines: string[] = [];
  let cur = '';
  for (const word of t.split(' ')) {
    const next = cur ? `${cur} ${word}` : word;
    if (measure(next) <= maxPx) {
      cur = next;
      continue;
    }
    if (!cur) return null;
    lines.push(cur);
    if (measure(word) > maxPx) return null;
    cur = word;
  }
  lines.push(cur);
  return lines.length <= LABEL_LINES ? lines : null;
}

let ctx: CanvasRenderingContext2D | null | undefined;
/** Width of a label at 16 px in the wall's body font; a rough per letter guess where there is no canvas (tests). */
export function measureLabel(s: string): number {
  if (ctx === undefined) {
    try {
      ctx = /jsdom/i.test(navigator.userAgent) ? null : document.createElement('canvas').getContext('2d');
    } catch {
      ctx = null;
    }
  }
  if (!ctx) return s.length * 8.5;
  ctx.font = `500 16px ${getComputedStyle(document.body).getPropertyValue('--body') || 'sans-serif'}`;
  return ctx.measureText(s).width;
}

/** The widest a label may be on a key before the key is measured: 133 px, the key's 149 px less 8 px of padding each side. */
export const LABEL_MAX_PX = 133;
let measuredPx = LABEL_MAX_PX;
/** The key's real inner width, measured in the page; null puts the default back. */
export const setKeyInnerPx = (px: number | null): void => {
  measuredPx = px !== null && px > 0 ? px : LABEL_MAX_PX;
};
export const labelMaxPx = (_slotIndex: number): number => measuredPx;
