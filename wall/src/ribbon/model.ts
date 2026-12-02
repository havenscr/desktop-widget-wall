/**
 * Day ribbon layout, as in the concept (`v3.src.html`, the ribbon script). Pure: the
 * component draws what these functions return.
 *
 * The ribbon runs 6 AM to 12 AM on the local clock, 128 px an hour from x 72, inside a
 * ribbon 2416 px wide (the stage minus the shell inset, rail and gap).
 */
import { dayKey, sessionsOn, type FocusSession } from '../focus/day';
import type { TaskItem } from '../tasks/model';
import type { SunTimes } from './sun';
import { busyPeak, workingSpans } from './busy';
import { readCategory, type EventCategory } from './tones';

export const RIBBON_WIDTH = 2416;
export const START_HOUR = 6;
export const END_HOUR = 24;
export const HOUR_PX = 128;
/** Hour labels hide this close to the needle (the sun markers stand on their own row and never hide for it). */
export const HOUR_LABEL_GAP = 70;
/** Narrowest calendar chip, so a 5 minute event still shows. */
export const MIN_CHIP_PX = 12;
/** A chip narrower than this shows no title (it keeps a tooltip and an accessible name). */
export const NARROW_CHIP_PX = 44;

/** x of local hour `h` (6 to 24). */
export const RX = (h: number) => 72 + (h - START_HOUR) * HOUR_PX;

const clampHour = (h: number) => Math.min(END_HOUR, Math.max(START_HOUR, h));

/** One event from `wall2_meet_day` (the fields the ribbon reads). */
export interface DayEvent {
  key: string;
  title: string;
  /** UTC, `2026-11-11T17:00:00Z`. */
  start: string;
  end: string;
  isLive?: boolean;
  /** Which configured account the event is from (its id, never an address). */
  accountId?: string;
  /** Rust holds a link that opens the event in Outlook (`wall2_open_event`). */
  canOpen?: boolean;
  /** Rust holds a join link (`wall2_meet_join`). */
  canJoin?: boolean;
  /** The Outlook category the event takes its colour from: a name and a fixed tone token. */
  category?: { name?: unknown; tone?: unknown } | null;
}

/**
 * Local wall-clock hour of `ms` on the day holding `now`: 0 to 24 on that day, -1 for
 * any earlier day and 25 for any later one. Wall clock, so a DST day still lines up.
 */
export function wallHour(ms: number, now: number): number {
  const today = dayKey(now);
  const key = dayKey(ms);
  if (key < today) return -1;
  if (key > today) return 25;
  const d = new Date(ms);
  return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
}

/** `h:mm` with no AM or PM, as the concept writes the needle and sun times. */
export function shortTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** `6 AM`, `12 PM`, `12 AM` (for 24). */
export function hourText(h: number): string {
  return `${h % 12 || 12} ${h < 12 || h === 24 ? 'AM' : 'PM'}`;
}

/** The needle: clamped to the ribbon before 6 AM, always showing the real time. */
export function needle(now: number): { x: number; text: string } {
  return { x: RX(clampHour(wallHour(now, now))), text: shortTime(now) };
}

/** A tick every hour, 6 AM to 12 AM. */
export function ticks(): number[] {
  const out: number[] = [];
  for (let h = START_HOUR; h <= END_HOUR; h++) out.push(RX(h));
  return out;
}

/** Labels every two hours, leaving out any within 70 px of the needle. */
export function hourLabels(needleX: number): { x: number; text: string }[] {
  const out: { x: number; text: string }[] = [];
  for (let h = START_HOUR; h <= END_HOUR; h += 2) {
    const x = RX(h);
    if (Math.abs(x - needleX) > HOUR_LABEL_GAP) out.push({ x, text: hourText(h) });
  }
  return out;
}

/** The sun row: its own row on the horizon above the ribbon, 22 px tall, top 26 px above the ribbon's top edge. */
export const SUN_ROW_TOP = -26;
export const SUN_ROW_H = 22;
/** The ribbon's own labels (hour labels, the needle's pill) sit inside y 6 to 28, so the row never touches them. */
export const RIBBON_LABEL_TOP = 6;
/** The marker pill: 7 px padding, an 18 px icon, a 4 px gap and "h:mm" at 16 px; 78 px is its widest. */
export const SUN_MARKER_W = 78;

export interface SunMarker {
  x: number;
  kind: 'rise' | 'set';
  /** `4:28` */
  text: string;
  /** `Sunset 4:28 PM` */
  tip: string;
}

/** The marker's box in ribbon coordinates (y is negative: above the ribbon). */
export function sunMarkerBox(x: number): { left: number; right: number; top: number; bottom: number } {
  return { left: x - SUN_MARKER_W / 2, right: x + SUN_MARKER_W / 2, top: SUN_ROW_TOP, bottom: SUN_ROW_TOP + SUN_ROW_H };
}

/**
 * Sunrise and sunset markers for the sun row, at the exact minute. They sit on their own row, so
 * no hour label or needle pill can be near them; nothing to hide.
 */
export function sunLabels(sun: SunTimes, now: number): SunMarker[] {
  const out: SunMarker[] = [];
  for (const [ms, kind] of [
    [sun.rise, 'rise'],
    [sun.set, 'set'],
  ] as const) {
    if (ms === null) continue;
    const h = wallHour(ms, now);
    if (h < START_HOUR || h > END_HOUR) continue;
    // Rounded to the nearest minute, as almanacs print them.
    const rounded = Math.round(ms / 60_000) * 60_000;
    const pm = new Date(rounded).getHours() >= 12;
    out.push({ x: RX(h), kind, text: shortTime(rounded), tip: `${kind === 'rise' ? 'Sunrise' : 'Sunset'} ${shortTime(rounded)} ${pm ? 'PM' : 'AM'}` });
  }
  return out;
}

/** The concept's sky stops, placed around sunrise and sunset as percentages of the ribbon. */
const SKY_COLORS = ['#0d0a2c', '#1a1446', '#e08f7a', '#7c7ab8', '#3f86b8', '#2f9bc0', '#5a8fb0', '#ff9a52', '#ff4d8a', '#8a2a8a', '#221456', '#0b0826'];
const CONCEPT_SKY = [0, 5, 9, 13, 17, 35, 53, 59.5, 62, 64.5, 72, 100];

/** The sky gradient behind the ribbon. The concept's stops sit on 7:08 and 4:40; here they follow the real day. */
export function skyGradient(sun: SunTimes, now: number): string {
  let stops = CONCEPT_SKY;
  if (sun.rise !== null && sun.set !== null) {
    const pct = (ms: number) => (RX(clampHour(wallHour(ms, now))) / RIBBON_WIDTH) * 100;
    const r = pct(sun.rise);
    const s = pct(sun.set);
    if (s - r > 20) {
      stops = [0, r - 4, r, r + 4, r + 8, (r + 8 + s - 6.5) / 2, s - 6.5, s, s + 2.5, s + 5, s + 12.5, 100].map((p) => Math.min(100, Math.max(0, p)));
    }
  }
  const parts = SKY_COLORS.map((c, i) => `${c} ${+stops[i].toFixed(2)}%`);
  return `linear-gradient(90deg,${parts.join(',')})`;
}

export type ChipState = 'past' | 'now' | 'next';

export interface Chip {
  key: string;
  title: string;
  x: number;
  width: number;
  state: ChipState;
  live: boolean;
  /** Its lane in its group of overlapping events, from 0 (`chipLayout`). */
  lane: number;
  /** How many lanes its group stacks in the row: 1, or 2 or 3 at a reduced height. */
  lanes: number;
  /** Too narrow for its title. */
  narrow: boolean;
  /** Width of the title written beside a narrow chip, or null when there is no room (hover only). */
  beside: number | null;
  start: number;
  end: number;
  accountId: string | null;
  canOpen: boolean;
  /** The calendar holds a join link for it. */
  canJoin?: boolean;
  /** Events of its group that had no room for a "+N" chip, named in its hover (`chipLayout`). */
  hidden?: Chip[];
  /** The Outlook category it is coloured by (a livestream keeps its own pink), or null. */
  category: EventCategory | null;
}

const DAY_MS = 86_400_000;

/** Local midnight at the start of the day holding `ms`. */
function midnight(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** An all-day event: a day or more long, or midnight to a later midnight on the local clock. */
export function isAllDay(start: number, end: number): boolean {
  if (end - start >= DAY_MS - 60_000) return true;
  return end > start && midnight(start) === start && midnight(end) === end;
}

function toChip(e: DayEvent, start: number, end: number, x: number, width: number, now: number): Chip {
  return {
    key: e.key,
    title: e.title,
    x,
    width,
    state: end <= now ? 'past' : start <= now ? 'now' : 'next',
    live: e.isLive === true,
    lane: 0,
    lanes: 1,
    narrow: false,
    beside: null,
    start,
    end,
    accountId: typeof e.accountId === 'string' ? e.accountId : null,
    canOpen: e.canOpen === true,
    canJoin: e.canJoin === true,
    category: readCategory(e.category),
  };
}

/**
 * Calendar chips for row 1: today's timed events between 6 AM and 12 AM, clipped to that
 * span (all-day events fold into one chip, `allDayChips`). An event that has ended is
 * `past`; one under the needle is `now`. Lanes come from `chipLayout`.
 */
export function chips(events: readonly DayEvent[], now: number): Chip[] {
  const out: Chip[] = [];
  for (const e of events) {
    const start = Date.parse(e.start);
    const end = Date.parse(e.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    if (isAllDay(start, end)) continue;
    const sh = clampHour(wallHour(start, now));
    const eh = clampHour(wallHour(end, now));
    if (eh <= sh) continue;
    const x = RX(sh);
    out.push(toChip(e, start, end, x, Math.max(MIN_CHIP_PX, RX(eh) - x), now));
  }
  out.sort((a, b) => a.x - b.x);
  for (const c of out) c.narrow = c.width < NARROW_CHIP_PX;
  return out;
}

/** Today's all-day events, in start order, for the one "N all day" chip (its hover lists them). */
export function allDayChips(events: readonly DayEvent[], now: number): Chip[] {
  const dayStart = midnight(now);
  const out: Chip[] = [];
  for (const e of events) {
    const start = Date.parse(e.start);
    const end = Date.parse(e.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !isAllDay(start, end)) continue;
    if (end <= dayStart || start >= dayStart + DAY_MS) continue;
    out.push(toChip(e, start, end, RX(START_HOUR), 0, now));
  }
  return out.sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
}

/** "1 all day", "2 all day". */
export function allDayText(n: number): string {
  return `${n} all day`;
}

/** The all-day chip's width at the start of the calendar row, from its words. */
export function allDayWidth(n: number): number {
  return Math.round(24 + allDayText(n).length * 8.6);
}

/** Most lanes a group of overlapping events stacks in; a fourth at once goes into a "+N" chip. */
export const CHIP_LANES = 3;
/** Width of a "+N" chip. */
export const MORE_CHIP_PX = 44;
/** The narrowest a "+N" chip ever gets (room for "+9"), even when the room after its group is smaller. */
export const MORE_MIN_PX = 16;
/** Gap between a "+N" chip and the chips beside it. */
export const MORE_GAP = 4;
/** Gap between a narrow chip and the title written beside it, and before the next chip. */
const BESIDE_GAP = 6;
/** A title beside its chip needs at least this much room, else it is in the hover only. */
export const BESIDE_MIN_PX = 60;
/** The widest a title beside its chip runs. */
export const BESIDE_MAX_PX = 260;

/** A "+N" chip: the events that did not fit, listed on hover, picked from on click. Full row height. */
export interface MoreChip {
  key: string;
  x: number;
  width: number;
  items: Chip[];
}

/** The "N all day" chip's place: the start of the calendar row, in lane `lane` of `lanes`. */
export interface AllDayBox {
  x: number;
  width: number;
  lane: number;
  lanes: number;
}

/** Estimated width of a title in the chip type: 17 px in a single lane, 13 px when stacked. */
function titleWidth(title: string, lanes: number): number {
  return Math.ceil(title.length * (lanes > 1 ? 6.8 : 8.6)) + 4;
}

/** Most hidden titles a hover or label names; the rest are counted ("and 6 more"). */
export const HIDDEN_NAMED = 6;
/** Longest title in that list. */
const HIDDEN_TITLE_CHARS = 60;

/** The hidden events' titles for a hover: at most six, each cut at 60 characters with an ellipsis, then how many more. */
export function hiddenNames(hidden: readonly Chip[]): { titles: string[]; more: number } {
  const cut = (t: string) => (t.length > HIDDEN_TITLE_CHARS ? `${t.slice(0, HIDDEN_TITLE_CHARS - 1).trimEnd()}\u2026` : t);
  return { titles: hidden.slice(0, HIDDEN_NAMED).map((h) => cut(h.title)), more: Math.max(0, hidden.length - HIDDEN_NAMED) };
}

const ALL_DAY_KEY = '\u0000all-day';

/**
 * Lanes for the day's chips, so no chip is ever drawn over another. Events that overlap in
 * time (an event that ends exactly when the next begins does not) form a group; a group of
 * one keeps the full row, a group needing two or three lanes stacks them at a reduced
 * height. When more than three overlap at once, the group keeps two lanes of real chips and
 * the rest go into one full-height "+N" chip that covers no chip: at the end of the group's
 * span (the chips there drawn shorter), else just after it. `allDay` is the width of the "N all day" chip, which takes the first
 * lane at the start of the row. A narrow chip gets its title written beside it when the
 * row has room before the next chip.
 */
export function chipLayout(all: readonly Chip[], allDay = 0): { shown: Chip[]; more: MoreChip[]; allDay: AllDayBox | null } {
  const items = [...all].sort((a, b) => a.x - b.x).map((c) => ({ ...c }));
  const pseudo = allDay > 0 ? ({ key: ALL_DAY_KEY, x: RX(START_HOUR), width: allDay } as Chip) : null;
  if (pseudo) items.unshift(pseudo);
  // Groups of chips whose spans overlap, directly or through another.
  const groups: Chip[][] = [];
  let reach = -Infinity;
  for (const c of items) {
    if (groups.length > 0 && c.x < reach) {
      groups[groups.length - 1].push(c);
      reach = Math.max(reach, c.x + c.width);
    } else {
      groups.push([c]);
      reach = c.x + c.width;
    }
  }
  const groupOf = new Map<Chip, number>();
  groups.forEach((g, i) => g.forEach((c) => groupOf.set(c, i)));
  const shown: Chip[] = [];
  const more: MoreChip[] = [];
  let box: AllDayBox | null = null;
  for (const g of groups) {
    const place = (lanes: number) => {
      const ends = Array.from({ length: lanes }, () => -Infinity);
      const over: Chip[] = [];
      for (const c of g) {
        const lane = ends.findIndex((e) => c.x >= e);
        if (lane < 0) over.push(c);
        else {
          c.lane = lane;
          ends[lane] = c.x + c.width;
        }
      }
      return over;
    };
    let over = place(CHIP_LANES);
    let lanes = over.length === 0 ? Math.max(...g.map((c) => c.lane)) + 1 : 2;
    const kept: Chip[] = [];
    const groupMore: MoreChip[] = [];
    if (over.length > 0) {
      // Two lanes of real chips; one full-height "+N" chip holds every other meeting of the group
      // and sits where it covers no chip: inside the group's span at its end (the chips there are
      // drawn shorter to make room), else just after the group, narrower if it must be.
      over = place(2);
      const end = Math.max(...g.map((c) => c.x + c.width));
      const next = groups[groups.indexOf(g) + 1]?.[0]?.x ?? RX(END_HOUR) + 40;
      // The chip ends at least MORE_GAP before the next group, also when it stands inside its own group.
      const nx = Math.min(end, next - MORE_GAP) - MORE_CHIP_PX;
      const limit = nx - MORE_GAP;
      // A chip fits inside the chip's place when it ends before it, or can be drawn shorter and still be a chip.
      const fitsBefore = (c: Chip) => c.x + c.width <= limit || (c !== pseudo && c.x + MIN_CHIP_PX <= limit);
      // Where the "+N" chip can stand without touching or covering anything: at the end of the group's span (the chips
      // there drawn shorter), else just after it, at most as wide as the room before the next group and never under
      // MORE_MIN_PX. Null when neither has room.
      const placeMore = () => {
        const inGroup = g.filter((c) => !over.includes(c));
        if (inGroup.every(fitsBefore)) return { mx: nx, mw: MORE_CHIP_PX, inside: inGroup };
        const room = next - MORE_GAP - (end + MORE_GAP);
        return room >= MORE_MIN_PX ? { mx: end + MORE_GAP, mw: Math.min(MORE_CHIP_PX, room), inside: [] as Chip[] } : null;
      };
      let spot = placeMore();
      // No room: only the items that cannot fit before the chip's place are not drawn (the chip counts them), as long as
      // that leaves one drawn and no item that cannot be dropped is in the way; the rest stay.
      if (!spot) {
        const blocking = g.filter((c) => !over.includes(c) && !fitsBefore(c));
        const staying = g.filter((c) => c !== pseudo && !over.includes(c) && fitsBefore(c));
        if (staying.length > 0 && blocking.every((c) => c !== pseudo)) {
          over.push(...blocking);
          spot = placeMore();
        }
      }
      if (spot) {
        for (const c of spot.inside) if (c.x + c.width > spot.mx - MORE_GAP) c.width = spot.mx - MORE_GAP - c.x;
        groupMore.push({ key: `more-${over[0].key}`, x: spot.mx, width: spot.mw, items: [...over] });
      } else {
        // No room for a chip: none is drawn, and the last shown item's hover names what is hidden.
        const holder = g.filter((c) => c !== pseudo && !over.includes(c)).sort((a, b) => a.x - b.x || a.key.localeCompare(b.key)).pop();
        if (holder) holder.hidden = [...over].sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));
      }
    }
    kept.push(...g.filter((c) => !over.includes(c)));
    if (kept.length > 0 && over.length === 0) lanes = Math.max(...kept.map((c) => c.lane)) + 1;
    for (const c of kept) {
      c.lanes = lanes;
      if (c === pseudo) box = { x: c.x, width: c.width, lane: c.lane, lanes };
      else {
        // Three stacked lanes are too thin for a title: it is in the hover only.
        if (lanes >= 3) c.narrow = true;
        shown.push(c);
      }
    }
    for (const m of groupMore) m.items.sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));
    more.push(...groupMore);
  }
  // Titles beside narrow chips, where the row has room before the next thing in their lane.
  const ribbonEnd = RX(END_HOUR) + 40;
  const others = [...shown.map((c) => ({ c, x: c.x, w: c.width })), ...more.map((m) => ({ c: null, x: m.x, w: m.width })), ...(box ? [{ c: null, x: box.x, w: box.width }] : [])];
  for (const c of shown) {
    if (!c.narrow || c.lanes >= 3) continue;
    const from = c.x + c.width;
    let room = ribbonEnd - from;
    for (const o of others) {
      if (o.c === c || o.x < from) continue;
      // Within its own stacked group only the chip's own lane blocks it.
      if (o.c && c.lanes > 1 && groupOf.get(o.c) === groupOf.get(c) && o.c.lane !== c.lane) continue;
      room = Math.min(room, o.x - from);
    }
    // The title takes the room up to the next chip (cut with an ellipsis only when it is longer).
    const free = Math.floor(room - 2 * BESIDE_GAP);
    c.beside = free >= Math.min(titleWidth(c.title, c.lanes), BESIDE_MIN_PX) ? Math.min(free, BESIDE_MAX_PX) : null;
  }
  return { shown, more, allDay: box };
}

/** True after 9 PM local time: the agent bars and the focus line draw at 40 percent. */
export function isLate(now: number): boolean {
  return new Date(now).getHours() >= 21;
}

/** Focus bars: today's sessions up to now, inside 6 AM to 12 AM. */
export function focusBars(sessions: readonly FocusSession[], now: number): { x: number; width: number }[] {
  const out: { x: number; width: number }[] = [];
  for (const s of sessionsOn(sessions, now)) {
    if (s.start >= now) continue;
    const sh = clampHour(wallHour(s.start, now));
    const eh = clampHour(wallHour(Math.min(s.end, now), now));
    if (eh <= sh) continue;
    out.push({ x: RX(sh), width: Math.max(2, RX(eh) - RX(sh)) });
  }
  return out;
}

export interface DueMark {
  key: string;
  title: string;
  /** `3:00`, as the concept writes times on the ribbon. */
  time: string;
  x: number;
}

/**
 * Due marks for row 2: one for each of the next three tasks that is due at a time today
 * (not all day, not undated), at that hour. A time before 6 AM sits at the ribbon start.
 */
export function dueMarks(tasks: readonly TaskItem[], now: number): DueMark[] {
  const out: DueMark[] = [];
  for (const task of tasks.slice(0, 3)) {
    if (task.due_is_all_day || !task.due_at) continue;
    const ms = Date.parse(task.due_at);
    if (!Number.isFinite(ms) || dayKey(ms) !== dayKey(now)) continue;
    out.push({ key: task.id, title: task.title, time: shortTime(ms), x: RX(clampHour(wallHour(ms, now))) });
  }
  return out;
}

/** Milliseconds until the next whole minute, so the needle moves on the minute. */
export function msToNextMinute(now: number): number {
  return 60_000 - (now % 60_000) + 50;
}

/** "1 h 36 m" or "12 min" until a time (at least 1 min). */
export function untilText(ms: number, now: number): string {
  const mins = Math.max(1, Math.round((ms - now) / 60_000));
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  return mins % 60 === 0 ? `${h} h` : `${h} h ${mins % 60} m`;
}

/**
 * The needle's tooltip: the time and the countdown to the next meeting today ("4:10. Next
 * meeting in 1 h 36 m: Weekly planning"), "in progress" for one under the needle when no
 * other is coming, or "No more meetings today" after a good read; just the time otherwise.
 */
export function needleTip(chipsToday: readonly Chip[], now: number, known: boolean): string {
  const head = shortTime(now);
  const next = chipsToday.filter((c) => c.start > now).sort((a, b) => a.start - b.start)[0];
  if (next) return `${head}. Next meeting in ${untilText(next.start, now)}: ${next.title}`;
  const current = chipsToday.find((c) => c.state === 'now');
  if (current) return `${head}. In ${current.title} until ${shortTime(current.end)}, nothing after it today`;
  return known ? `${head}. No more meetings today` : head;
}

/** "10:30 to 11:30" for a chip's hover card, with AM or PM on the end. */
export function spanText(start: number, end: number): string {
  const ampm = (ms: number) => (new Date(ms).getHours() < 12 ? 'AM' : 'PM');
  return `${shortTime(start)} to ${shortTime(end)} ${ampm(end)}`;
}

/** A due mark's label (diamond, title, time) as an x span, from its title's length. */
export function dueLabelSpan(m: DueMark): { x: number; width: number } {
  return { x: m.x - 6, width: 19 + Math.min(180, m.title.length * 8.6) + 52 };
}

/** True when the span overlaps any of `boxes`. */
export function overlapsAny(a: { x: number; width: number }, boxes: readonly { x: number; width: number }[]): boolean {
  return boxes.some((b) => a.x < b.x + b.width && b.x < a.x + a.width);
}

// The calm strip (Work and Meet): overlapping meetings fold into one chip, agents into one line.

/** A run of overlapping timed meetings drawn as one chip: "3 at 1:30" and the titles. */
export interface FoldChip {
  key: string;
  x: number;
  width: number;
  /** "3 at 1:30": how many, and the latest start in the run (when they all have begun). */
  count: string;
  items: Chip[];
  /** The hour the run starts (local, 0 to 24), for the Day drawer to scroll to. */
  hour: number;
}

/** Room the folded chip's count needs, so it is never cut. */
export function foldCountWidth(count: string): number {
  return Math.ceil(count.length * 9.6) + 20;
}

/**
 * The calm strip's calendar row: a meeting alone keeps its chip (titles of narrow chips go
 * beside them when there is room before the next thing); a run of meetings that overlap in
 * time folds into one chip from the run's start to its end (at least wide enough for its
 * count). Chips are in time order; nothing is stacked.
 */
export function calmLayout(all: readonly Chip[], now: number): { singles: Chip[]; folds: FoldChip[] } {
  const items = [...all].sort((a, b) => a.start - b.start || a.x - b.x).map((c) => ({ ...c }));
  const groups: Chip[][] = [];
  let reach = -Infinity;
  for (const c of items) {
    if (groups.length > 0 && c.start < reach) {
      groups[groups.length - 1].push(c);
      reach = Math.max(reach, c.end);
    } else {
      groups.push([c]);
      reach = c.end;
    }
  }
  const singles: Chip[] = [];
  const folds: FoldChip[] = [];
  for (const g of groups) {
    if (g.length === 1) {
      singles.push(g[0]);
      continue;
    }
    const x = Math.min(...g.map((c) => c.x));
    const end = Math.max(...g.map((c) => c.x + c.width));
    const latest = Math.max(...g.map((c) => c.start));
    const count = `${g.length} at ${shortTime(latest)}`;
    const start = Math.min(...g.map((c) => c.start));
    folds.push({ key: `fold-${g[0].key}`, x, width: Math.max(end - x - 8, foldCountWidth(count)), count, items: g, hour: Math.max(0, wallHour(start, now)) });
  }
  // A narrow single's title goes beside it when the row has room before the next chip.
  const next = [...singles.map((c) => c.x), ...folds.map((f) => f.x)];
  for (const c of singles) {
    if (!c.narrow) continue;
    const from = c.x + c.width;
    const room = Math.min(RX(END_HOUR) + 40, ...next.filter((x) => x >= from)) - from;
    const free = Math.floor(room - 2 * BESIDE_GAP);
    c.beside = free >= Math.min(titleWidth(c.title, 1), BESIDE_MIN_PX) ? Math.min(free, BESIDE_MAX_PX) : null;
  }
  return { singles, folds };
}

/** "All day · Team offsite week" for the thin bar over the calendar row. */
export function allDayBarText(items: readonly Chip[]): string {
  return `All day \u00b7 ${items.map((c) => c.title).join(', ')}`;
}

/** The activity bar's cells: 12 minutes each. */
export const CELL_MIN = 12;

/** One cell of the thin activity bar: the most sessions working at once in it, and whether one waited on the owner. */
export interface ActivityCell {
  x: number;
  width: number;
  start: number;
  end: number;
  busy: number;
  waits: boolean;
}

/**
 * The thin activity bar: 12 minute cells from 6 AM to `until` (now, or the stale cut), each
 * with the most sessions WORKING at once in it (`busy`: run spans, open or finished, as
 * `busy.ts` counts them; the caller passes only parent and standalone sessions) and whether
 * any of them waited on the owner. Cells with no span of any kind are left out.
 */
export function activityCells(spans: readonly { lane: string; kind: string; start: number; end: number }[], now: number, until: number = now): ActivityCell[] {
  const d = new Date(now);
  d.setHours(START_HOUR, 0, 0, 0);
  const from = d.getTime();
  const out: ActivityCell[] = [];
  for (let t = from; t < until; t += CELL_MIN * 60_000) {
    const end = Math.min(until, t + CELL_MIN * 60_000);
    const inCell = spans.filter((g) => g.start < end && g.end > t);
    if (inCell.length === 0) continue;
    const busy = busyPeak(workingSpans(inCell, new Set(inCell.map((g) => g.lane))), t, end);
    const x = RX(clampHour(wallHour(t, now)));
    const x1 = RX(clampHour(wallHour(end, now)));
    out.push({ x, width: Math.max(1, x1 - x - 1), start: t, end, busy, waits: inCell.some((g) => g.kind === 'wait') });
  }
  return out;
}


/** The agents line's counts: open sessions, how many need the owner, work, or sit idle. */
export interface AgentCounts {
  total: number;
  need: number;
  working: number;
  throughHelpers?: number;
  idle: number;
}

/** "12 sessions: 2 need you, 5 working" or, with none needing him, "3 sessions: 2 working, 1 idle". */
export function agentsLineParts(c: AgentCounts): { head: string; need: string | null; tail: string } {
  const head = `${c.total} session${c.total === 1 ? '' : 's'}: `;
  const throughHelpers = c.throughHelpers ?? 0;
  const helper = throughHelpers > 0 ? ` (${throughHelpers} through helpers)` : '';
  if (c.need > 0) return { head, need: `${c.need} need${c.need === 1 ? 's' : ''} you`, tail: `, ${c.working} working${helper}` };
  return { head, need: null, tail: `${c.working} working${helper}, ${c.idle} idle` };
}

/**
 * The agents line over the limit: a red marker "7 of 4 open" in place of the head, then the rest
 * of the words ("2 need you, 3 working (1 through helpers)" or "3 working, 4 idle").
 */
export function agentsOverParts(c: AgentCounts, limit: number): { marker: string; need: string | null; tail: string } {
  const p = agentsLineParts(c);
  return { marker: `${c.total} of ${limit} open`, need: p.need, tail: p.tail };
}

/** Space the red marker takes beyond its words: padding, border and the gap after it. */
export const OVER_MARKER_EXTRA_PX = 26;

/** Width the agents line takes, estimated from its words (16 px type). */
export function agentsLineWidth(text: string, over = false): number {
  return Math.ceil(textWidth(text, 16, 500)) + 4 + (over ? OVER_MARKER_EXTRA_PX : 0);
}

const widthCache = new Map<string, number>();
let measureCtx: CanvasRenderingContext2D | null | undefined;
let bodyFamily: string | null = null;

/**
 * The real width of `text` in the wall's body type at `px` and `weight`, measured on a canvas.
 * Where there is no canvas (a test run) or the fonts are still loading, the width is estimated
 * at half the size a character, with 5 percent to spare.
 */
export function textWidth(text: string, px: number, weight = 400): number {
  const guess = Math.ceil(text.length * px * 0.53);
  if (typeof document === 'undefined' || /jsdom/i.test(globalThis.navigator?.userAgent ?? '')) return guess;
  if (measureCtx === undefined) measureCtx = document.createElement('canvas').getContext('2d');
  if (!measureCtx) return guess;
  if (bodyFamily === null) bodyFamily = getComputedStyle(document.documentElement).getPropertyValue('--body').trim() || 'sans-serif';
  const family = bodyFamily;
  const font = `${weight} ${px}px ${family}`;
  const key = `${font}|${text}`;
  const hit = widthCache.get(key);
  if (hit !== undefined) return hit;
  measureCtx.font = font;
  const w = measureCtx.measureText(text).width;
  // Kept only once the fonts have loaded, so a measure made on a fallback face is made again.
  if (document.fonts?.status === 'loaded') widthCache.set(key, w);
  return w;
}

/** A title too long for its chip: written beside the chip over empty track ("side"), or dropped to a second row under the chips ("row"). */
export interface Spill {
  mode: 'side' | 'row';
  /** Where the text starts (beside the chip for "side", the chip's x plus its padding for "row") and how wide it runs. */
  x: number;
  width: number;
}

/** Gap kept between a carried-on title and whatever comes next. */
export const SPILL_GAP = 10;
/** Gap between a chip's right edge and its title written beside it (the same as a narrow chip's). */
export const SIDE_GAP = 6;
/** The collapsed corner button ("Hide screen") takes the last 36 px of the ribbon's width. */
export const CORNER_LEFT = RIBBON_WIDTH - 36;
/** The chip's own type, and the second row's. */
const CHIP_PX = 17;
const ROW_PX = 16;

/**
 * For each single-lane chip whose title does not fit inside it: write the name beside the chip
 * when the track after it is empty, else put it on a short second row under the chips when that
 * row is clear, else leave it faded (the hover has it whole). `blockers` are the x of everything
 * else on the chip row. `keepOff` are boxes no title may touch (the needle); `avoid` the boxes the
 * second row also keeps off (the agent bar and line). Nothing runs past `limit` (the corner button's edge).
 */
export function spillTitles(
  shown: readonly Chip[],
  blockers: readonly number[],
  avoid: readonly { x: number; width: number }[],
  keepOff: readonly { x: number; width: number }[] = [],
  limit = CORNER_LEFT - SPILL_GAP,
): Map<string, Spill> {
  const out = new Map<string, Spill>();
  let rowEnd = -Infinity;
  for (const c of [...shown].sort((a, b) => a.x - b.x)) {
    if (c.narrow || c.lanes > 1) continue;
    const w = Math.ceil(textWidth(c.title, CHIP_PX));
    if (w <= c.width - 22) continue;
    const x = c.x + 11;
    const next = Math.min(...blockers.filter((b) => b >= c.x + c.width - 1));
    // Beside the chip: the label starts after the chip's right edge plus the gap, so no text crosses the chip.
    const side = { x: c.x + c.width + SIDE_GAP, width: w };
    if (side.x + w + SPILL_GAP <= next && side.x + w <= limit && !overlapsAny(side, keepOff)) {
      out.set(c.key, { mode: 'side', ...side });
      continue;
    }
    const row = { x, width: Math.ceil(textWidth(c.title, ROW_PX)) };
    if (x >= rowEnd + SPILL_GAP && row.x + row.width <= limit && !overlapsAny(row, avoid) && !overlapsAny(row, keepOff)) {
      out.set(c.key, { mode: 'row', ...row });
      rowEnd = row.x + row.width;
    }
  }
  return out;
}

/** Fewer than this many pixels right of the needle and the agents line goes before it. */
export const LINE_ROOM_PX = 360;

/** Where the agents line sits: just after the needle, or right-aligned before it late in the day. */
export function agentsLineX(needleX: number, width: number): number {
  return RIBBON_WIDTH - (needleX + 14) < LINE_ROOM_PX ? needleX - 14 - width : needleX + 14;
}

/** "2 h 05 m", as the panels write durations. */
export function hm(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} m`;
}

/** The Day drawer handle's hit area on the strip: 80 by 26 at the top edge, above the all-day bar (y 27). */
export const HANDLE_W = 80;
export const HANDLE_H = 26;

/**
 * Where the handle's hit area starts: centred on the strip, or the nearest place either side
 * (in 40 px steps) where it covers none of `blocks` (the hour labels and the needle's
 * time pill; the sun markers are on their own row), so it never sits on a label.
 */
export function handleX(blocks: readonly { x: number; width: number }[]): number {
  const centre = Math.round(RIBBON_WIDTH / 2 - HANDLE_W / 2);
  const free = (x: number) => !blocks.some((b) => x < b.x + b.width + 4 && b.x - 4 < x + HANDLE_W);
  for (let k = 0; k <= 12; k++) {
    for (const x of [centre - k * 40, centre + k * 40]) if (free(x)) return x;
  }
  return centre;
}

/** The x span a label centred on `x` takes in the hour row (15 px type, wide letter spacing). */
export function labelBox(x: number, text: string, px = 10): { x: number; width: number } {
  const width = Math.ceil(text.length * px) + 8;
  return { x: x - width / 2, width };
}
