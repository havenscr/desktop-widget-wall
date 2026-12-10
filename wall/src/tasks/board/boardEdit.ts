import { draftProblem, isEstimate, ymd, type KnownSets, type TaskDraft } from '../../meet/taskDraft';
import type { TaskItem } from '../model';
import { laneOf } from './model';
import { tagKeys } from './tagsTask';

const pad = (n: number) => String(n).padStart(2, '0');

/** A board task as the editor's draft: the local day and time of its due (an all-day due is stored as midnight UTC of the day). */
export function draftOf(task: TaskItem): TaskDraft {
  let due: string | null = null;
  let time: string | null = null;
  if (task.due_at) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(task.due_at)) due = task.due_at;
    else if (task.due_is_all_day) due = task.due_at.slice(0, 10);
    else {
      const d = new Date(task.due_at);
      if (!Number.isNaN(d.getTime())) {
        due = ymd(d);
        time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
      }
    }
  }
  return {
    title: task.title,
    due,
    time,
    allDay: due !== null && time === null,
    quadrant: laneOf(task.quadrant),
    estimate: isEstimate(task.est) ? task.est : null,
    list: task.list ?? null,
    tags: tagKeys(task.tags),
  };
}

const sameTags = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((k, i) => k.toLowerCase() === b[i]!.toLowerCase());

/** Why a task in a list cannot be put back in the default list from the wall (no write clears a list). */
export const DEFAULT_LIST_HINT = 'To put it back in the default list, use AE Tasks';

/**
 * The board's check of an edited draft: the editor's own rules, but a field the owner left as it was never blocks Save (an
 * overdue date, more tags than a new task may carry, a list the lists read has not named yet). `initial` is what the task app
 * holds now (the board's read, with each write that went through folded in), so an overdue day the task already has passes
 * here as it does in `wall2_task_time`, while a new past day is refused. A task in a list cannot go back to the default list.
 */
export function boardProblem(initial: TaskDraft, known: KnownSets, now: Date): (d: TaskDraft) => string | null {
  return (d) => {
    if (d.list === null && initial.list !== null) return DEFAULT_LIST_HINT;
    const today = ymd(now);
    const probe: TaskDraft = {
      ...d,
      due: d.due !== null && d.due === initial.due && d.due < today ? today : d.due,
      list: d.list === initial.list ? null : d.list,
      tags: sameTags(d.tags, initial.tags) ? [] : d.tags,
    };
    return draftProblem(probe, known, now);
  };
}

/** One write the editor's Save makes, in the order they are sent. */
export type EditWrite =
  | { kind: 'title'; title: string }
  | { kind: 'move'; lane: TaskDraft['quadrant'] }
  | { kind: 'due'; choice: string }
  | { kind: 'time'; due: string; time: string | null }
  | { kind: 'estimate'; choice: string }
  | { kind: 'list'; list: string }
  | { kind: 'tags'; keys: string[] };

/** Only the fields that changed, each as the write that sets it. A list set back to the default is never written (no command clears
 * it); `boardProblem` blocks Save on that draft, so the editor never closes having dropped it. */
export function editWrites(initial: TaskDraft, d: TaskDraft): EditWrite[] {
  const out: EditWrite[] = [];
  const title = d.title.trim();
  if (title !== initial.title.trim()) out.push({ kind: 'title', title });
  if (d.quadrant !== initial.quadrant) out.push({ kind: 'move', lane: d.quadrant });
  const timeNow = d.due !== null && !d.allDay ? d.time : null;
  const timeWas = initial.due !== null && !initial.allDay ? initial.time : null;
  if (d.due === null) {
    if (initial.due !== null) out.push({ kind: 'due', choice: 'clear' });
  } else if (timeNow !== timeWas || (d.due !== initial.due && timeNow !== null)) out.push({ kind: 'time', due: d.due, time: timeNow });
  else if (d.due !== initial.due) out.push({ kind: 'due', choice: `date:${d.due}` });
  if (d.estimate !== initial.estimate) out.push({ kind: 'estimate', choice: d.estimate ?? 'clear' });
  if (d.list !== initial.list && d.list !== null) out.push({ kind: 'list', list: d.list });
  if (!sameTags(d.tags, initial.tags)) out.push({ kind: 'tags', keys: d.tags });
  return out;
}

/**
 * The baseline after one write went through: `base` with that write's fields taken from the draft, so the next Save compares
 * against what the task app now holds (a later write failing leaves the earlier ones counted).
 */
export function foldWrite(base: TaskDraft, d: TaskDraft, w: EditWrite): TaskDraft {
  switch (w.kind) {
    case 'title':
      return { ...base, title: w.title };
    case 'move':
      return { ...base, quadrant: w.lane };
    case 'due':
      return w.choice === 'clear' ? { ...base, due: null, time: null, allDay: false } : { ...base, due: d.due, time: null, allDay: true };
    case 'time':
      return { ...base, due: w.due, time: w.time, allDay: w.time === null };
    case 'estimate':
      return { ...base, estimate: d.estimate };
    case 'list':
      return { ...base, list: w.list };
    case 'tags':
      return { ...base, tags: [...w.keys] };
  }
}
