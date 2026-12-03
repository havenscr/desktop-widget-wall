import { invoke } from '../../bridge/tauri';
import type { TaskItem } from '../model';

/** An estimate choice: the only values the command takes. `clear` removes the estimate. */
export type EstimateChoice = '15' | '30' | '45' | '60plus' | 'clear';

/** The choices a menu offers, in order, with their words. */
export const ESTIMATES: { id: Exclude<EstimateChoice, 'clear'>; label: string }[] = [
  { id: '15', label: '15 min' },
  { id: '30', label: '30 min' },
  { id: '45', label: '45 min' },
  { id: '60plus', label: '1 hr or more' },
];

/** True for a value the command accepts. */
export function isEstimateChoice(choice: unknown): choice is EstimateChoice {
  return choice === '15' || choice === '30' || choice === '45' || choice === '60plus' || choice === 'clear';
}

/** The estimate a choice sets, as the board holds it: a size, or null for clear. Undefined when the choice is not valid. */
export function estimateField(choice: string): TaskItem['est'] | undefined {
  if (!isEstimateChoice(choice)) return undefined;
  return choice === 'clear' ? null : choice;
}

/** What a screen reader hears when an estimate is picked: "Estimate 30 minutes", "Estimate 1 hour or more", "Estimate cleared". */
export function estimateAnnouncement(choice: string): string {
  if (choice === 'clear') return 'Estimate cleared';
  if (choice === '60plus') return 'Estimate 1 hour or more';
  return isEstimateChoice(choice) ? `Estimate ${choice} minutes` : '';
}

/** The reason shown when the task app did not answer; the change may still have landed. */
export const NO_ANSWER_ESTIMATE = 'No answer from the task app; check the board before setting it again';

/** The words for an error that came back from the command (a string from Rust, or an Error from the dev bridge). */
function reasonOf(e: unknown): string {
  const text = typeof e === 'string' ? e : e instanceof Error ? e.message : '';
  const plain = text.trim();
  if (plain === '') return 'Could not set the estimate';
  return plain === 'Could not reach the service' ? NO_ANSWER_ESTIMATE : plain;
}

/**
 * Sets or clears a task's estimate through `wall2_task_estimate`. Checks the id and the choice first, so a bad value never
 * reaches the command. Resolves when the task app accepted it; rejects with an Error whose message is the plain reason.
 */
export async function setTaskEstimate(id: string, choice: string): Promise<void> {
  if (typeof id !== 'string' || id.trim() === '') throw new Error('Unknown task');
  if (!isEstimateChoice(choice)) throw new Error('Invalid estimate');
  try {
    await invoke('wall2_task_estimate', { id, estimate: choice });
  } catch (e) {
    throw new Error(reasonOf(e));
  }
}
