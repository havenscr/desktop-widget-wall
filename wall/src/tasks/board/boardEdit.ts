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

/**
 * The board's check of an edited draft: the editor's own rules, but a field the owner left as it was never blocks Save (an
 * overdue date, more tags than a new task may carry, a list the lists read has not named yet).
 */
export function boardProblem(initial: TaskDraft, known: KnownSets, now: Date): (d: TaskDraft) => string | null {
  return (d) => {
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

/** Only the fields that changed, each as the write that sets it. A list set back to the default is not written (no command clears it). */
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
