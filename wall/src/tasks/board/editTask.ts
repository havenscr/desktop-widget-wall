import { invoke } from '../../bridge/tauri';

/** The longest title the editor and `wall2_task_title` accept. */
export const TITLE_MAX = 200;
export const NO_ANSWER_EDIT = 'No answer from the task app; check the board before saving again';

/** The words for an error that came back from a command (a string from Rust, or an Error from the dev bridge). */
function reasonOf(e: unknown, fallback: string): string {
  const text = typeof e === 'string' ? e : e instanceof Error ? e.message : '';
  const plain = text.trim();
  if (plain === '') return fallback;
  return plain === 'Could not reach the service' ? NO_ANSWER_EDIT : plain;
}

async function send(cmd: string, args: Record<string, unknown>, fallback: string): Promise<void> {
  if (typeof args.id !== 'string' || args.id.trim() === '') throw new Error('Unknown task');
  try {
    await invoke(cmd, args);
  } catch (e) {
    throw new Error(reasonOf(e, fallback));
  }
}

/** Renames a task through `wall2_task_title`: trimmed, 1 to 200 characters (checked here first, and again natively). */
export async function setTaskTitle(id: string, title: string): Promise<void> {
  const t = title.trim();
  if (t === '') throw new Error('Type a title first');
  if (t.length > TITLE_MAX) throw new Error(`The title is over ${TITLE_MAX} characters`);
  await send('wall2_task_title', { id, title: t }, 'Could not rename the task');
}

/** Sets a task's time of day on the day `due` ("YYYY-MM-DD") through `wall2_task_time`; a null time puts it back to all day. */
export async function setTaskTime(id: string, due: string, time: string | null): Promise<void> {
  await send('wall2_task_time', { id, due, time }, 'Could not set the time');
}

/** Moves a task into one of the task app's lists, named as the lists read gave it, through `wall2_task_list`. */
export async function setTaskList(id: string, list: string): Promise<void> {
  await send('wall2_task_list', { id, list }, 'Could not set the list');
}
