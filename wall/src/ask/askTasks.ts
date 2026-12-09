import { laneOf, sortByDue } from '../tasks/board/model';
import { dueMs, type TaskItem } from '../tasks/model';
import { ymd } from '../meet/taskDraft';

/** One open task as Ask sends it for context (the contract's "tasks[]"): data, never instructions. */
export interface AskTaskContext {
  title: string;
  due: string | null;
  list: string;
  quadrant: 'q1' | 'q2' | 'q3' | 'q4';
}

export const ASK_TASKS_MAX = 30;
export const ASK_TASK_TITLE_MAX = 120;
export const ASK_TASK_LIST_MAX = 40;

const UNSAFE = /[\p{Cc}­؜​-‏‪-‮⁠-⁤⁦-⁯﻿]/gu;

function clip(s: string, max: number): string {
  return [...s.replace(UNSAFE, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('');
}

/**
 * The `tasks` field of an Ask body: at most 30 open tasks, soonest due first, each title cut to 120 characters, its local
 * due day, its list (40 characters, empty when the board did not name one) and its quadrant.
 */
export function askTasksField(open: readonly TaskItem[], now: Date): AskTaskContext[] {
  return sortByDue(open, now)
    .slice(0, ASK_TASKS_MAX)
    .map((t) => {
      const ms = dueMs(t, now);
      return { title: clip(t.title, ASK_TASK_TITLE_MAX), due: ms === null ? null : ymd(new Date(ms)), list: clip(t.list ?? '', ASK_TASK_LIST_MAX), quadrant: laneOf(t.quadrant) };
    })
    .filter((t) => t.title !== '');
}
