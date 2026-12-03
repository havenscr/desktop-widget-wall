import { invoke } from '../../bridge/tauri';
import type { TaskTag } from '../model';

/** The key a tag is matched by: its stored key in lower case (the label is a display name only). */
export function tagKey(tag: TaskTag): string {
  return storedKey(tag).trim().toLowerCase();
}

/** The key a write sends for a tag: exactly what the task app stores. A tag from before keys existed falls back to its label. */
export function storedKey(tag: TaskTag): string {
  return tag.key ?? tag.label;
}

/** The stored keys of a task's tags, in order. */
export function tagKeys(tags: TaskTag[] | undefined): string[] {
  return (tags ?? []).map(storedKey);
}

/** The tags after a tick: the picked tag added at the end, or taken out. */
export function toggledTags(current: TaskTag[] | undefined, pick: TaskTag): TaskTag[] {
  const list = current ?? [];
  const key = tagKey(pick);
  return list.some((t) => tagKey(t) === key) ? list.filter((t) => tagKey(t) !== key) : [...list, pick];
}

/** What a screen reader hears when a tag is ticked or cleared: "Home added", "Home removed". */
export function tagAnnouncement(pick: TaskTag, added: boolean): string {
  return `${pick.label} ${added ? 'added' : 'removed'}`;
}

/** The reason shown when the task app did not answer; the change may still have landed. */
export const NO_ANSWER_TAGS = 'No answer from the task app; check the board before changing tags again';

function reasonOf(e: unknown): string {
  const text = typeof e === 'string' ? e : e instanceof Error ? e.message : '';
  const plain = text.trim();
  if (plain === '') return 'Could not set the tags';
  return plain === 'Could not reach the service' ? NO_ANSWER_TAGS : plain;
}

/**
 * Sets a task's tags through `wall2_task_tags` and resolves with the tags the task app kept (it rewrites alias
 * spellings on save). Checks the id first; the command holds the cap (a task over eight tags can still shed tags, and
 * the tags the wall does not show go back with every write). Rejects with an Error whose message is the plain reason.
 */
export async function setTaskTags(id: string, keys: string[]): Promise<TaskTag[]> {
  if (typeof id !== 'string' || id.trim() === '') throw new Error('Unknown task');
  try {
    const kept = await invoke<TaskTag[]>('wall2_task_tags', { id, tags: keys });
    if (!Array.isArray(kept)) throw new Error('bad answer');
    return kept;
  } catch (e) {
    throw new Error(reasonOf(e));
  }
}

/** Every tag the task app has, in its order, with icon and colour. */
export async function readTagList(): Promise<TaskTag[]> {
  const list = await invoke<TaskTag[]>('wall2_task_tag_list');
  if (!Array.isArray(list)) throw new Error('bad answer');
  return list;
}
