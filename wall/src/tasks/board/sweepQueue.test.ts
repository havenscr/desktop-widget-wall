import { describe, expect, it } from "vitest";
import type { TaskItem } from "../model";
import {
  laterOrder,
  isStale,
  isSweepDay,
  keepTask,
  nextWeekLine,
  overdueFact,
  readKept,
  sweepChip,
  sweepQueue,
  sweepWeek,
  untouchedFact,
} from "./sweepQueue";

const FRI = new Date(2026, 10, 13, 10, 24); // Friday 13 Nov 2026, local
const WED = new Date(2026, 10, 11, 10, 24);
const iso = (daysAgo: number) =>
  new Date(2026, 10, 13 - daysAgo, 9).toISOString();
const day = (n: number) => {
  const d = new Date(2026, 10, 13 + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}T00:00:00Z`;
};
const task = (id: string, o: Partial<TaskItem> = {}): TaskItem => ({
  id,
  title: id,
  due_at: null,
  due_is_all_day: false,
  quadrant: "q1",
  ...o,
});
const mem = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
  };
};

describe("stale", () => {
  it("overdue is stale, due today is not", () => {
    expect(
      isStale(task("a", { due_at: day(-1), due_is_all_day: true }), FRI),
    ).toBe(true);
    expect(
      isStale(
        task("a", { due_at: day(0), due_is_all_day: true, updated_at: iso(0) }),
        FRI,
      ),
    ).toBe(false);
  });
  it("not updated in 21 days is stale, 20 is not, no date is not", () => {
    expect(isStale(task("a", { updated_at: iso(21) }), FRI)).toBe(true);
    expect(isStale(task("a", { updated_at: iso(20) }), FRI)).toBe(false);
    expect(isStale(task("a"), FRI)).toBe(false);
    expect(isStale(task("a", { updated_at: "nonsense" }), FRI)).toBe(false);
  });
});

describe("the Friday chip", () => {
  const stale = [
    task("a", { updated_at: iso(30) }),
    task("b", { updated_at: iso(2) }),
  ];
  it("shows on Friday with the count of stale tasks", () => {
    expect(sweepChip(stale, new Set(), FRI)).toBe(1);
  });
  it("never shows on another day", () => {
    expect(isSweepDay(WED)).toBe(false);
    expect(sweepChip(stale, new Set(), WED)).toBeNull();
  });
  it("is gone when nothing is stale or every stale task was kept", () => {
    expect(sweepChip([stale[1]!], new Set(), FRI)).toBeNull();
    expect(sweepChip(stale, new Set(["a"]), FRI)).toBeNull();
  });
  it("follows local time, not UTC", () => {
    expect(isSweepDay(new Date(2026, 10, 13, 23, 59))).toBe(true);
    expect(isSweepDay(new Date(2026, 10, 14, 0, 1))).toBe(false);
  });
});

describe("the queue", () => {
  it("puts the most overdue first, then the longest untouched", () => {
    const q = sweepQueue(
      [
        task("old", { updated_at: iso(60) }),
        task("late2", { due_at: day(-2), due_is_all_day: true }),
        task("late9", { due_at: day(-9), due_is_all_day: true }),
        task("older", { updated_at: iso(90) }),
      ],
      new Set(),
      FRI,
    );
    expect(q.map((t) => t.id)).toEqual(["late9", "late2", "older", "old"]);
  });
});

describe("kept this week", () => {
  it("is remembered by id for the sweep week and forgotten the week after", () => {
    const s = mem();
    keepTask("a", FRI, s);
    keepTask("b", FRI, s);
    expect([...readKept(FRI, s)].sort()).toEqual(["a", "b"]);
    expect([...readKept(new Date(2026, 10, 14), s)].sort()).toEqual(["a", "b"]);
    expect(readKept(new Date(2026, 10, 16), s).size).toBe(0);
  });
  it("week starts on Monday", () => {
    expect(sweepWeek(FRI)).toBe("2026-11-09");
    expect(sweepWeek(new Date(2026, 10, 15))).toBe("2026-11-09");
    expect(sweepWeek(new Date(2026, 10, 16))).toBe("2026-11-16");
  });
  it("survives bad storage", () => {
    expect(readKept(FRI, { getItem: () => "{bad" }).size).toBe(0);
    expect(() =>
      keepTask("a", FRI, {
        getItem: () => null,
        setItem: () => {
          throw new Error("blocked");
        },
      }),
    ).not.toThrow();
  });
});

describe("card words", () => {
  it("names overdue days and the due date", () => {
    expect(
      overdueFact(task("a", { due_at: day(-9), due_is_all_day: true }), FRI),
    ).toBe("Overdue 9 days, due Nov 4");
    expect(
      overdueFact(task("a", { due_at: day(-1), due_is_all_day: true }), FRI),
    ).toBe("Overdue 1 day, due Nov 12");
    expect(
      overdueFact(task("a", { due_at: day(0), due_is_all_day: true }), FRI),
    ).toBeNull();
  });
  it("names weeks untouched", () => {
    expect(untouchedFact(task("a", { updated_at: iso(35) }), FRI)).toBe(
      "Not touched in 5 weeks",
    );
    expect(untouchedFact(task("a", { updated_at: iso(5) }), FRI)).toBeNull();
  });
  it("names the coming Monday", () => {
    expect(nextWeekLine(FRI)).toBe("Due Mon, Nov 16");
  });
});

describe("laterOrder", () => {
  const q = ["a", "b", "c", "d"].map((id) => ({ id }));
  it("keeps the order with nothing skipped", () => {
    expect(laterOrder(q, []).map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
  });
  it("puts tasks skipped once after the rest, in the order they were skipped", () => {
    expect(laterOrder(q, ["c", "a"]).map((t) => t.id)).toEqual(["b", "d", "c", "a"]);
  });
  it("ignores skipped ids no longer open", () => {
    expect(laterOrder(q.slice(1), ["a", "b"]).map((t) => t.id)).toEqual(["c", "d", "b"]);
  });
});
