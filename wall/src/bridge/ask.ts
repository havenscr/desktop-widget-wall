import { invoke } from './tauri';
import type { AskModel, AskTurn } from './meetBrief';

/**
 * Ask anything (`wall2_ask`): one open question with up to six earlier turns and the meeting key on screen, if any.
 * Rust proxies it to the brief helper's `POST /wall/v1/ask` and shapes the answer. Errors are the brief Ask's fixed words.
 */

export type AskSourceKind = 'mail' | 'chat' | 'calendar' | 'notes' | 'crm';

/** One source row: plain text only, every string already cut to its cap by Rust. */
export interface AskSource {
  kind: AskSourceKind;
  title: string;
  who: string;
  /** The sender's domain, "" when none. */
  domain: string;
  /** `YYYY-MM-DD` or "". */
  date: string;
  external: boolean;
  unverified: boolean;
  preview: string;
}

export interface AskSection {
  title: string;
  items: string[];
}

/** A task the answer proposes (shown by the task work after the wall's own checks). */
export interface AskProposedTask {
  title: string;
  due: string | null;
  time: string | null;
  list: string | null;
  quadrant: 'q1' | 'q2' | 'q3' | 'q4' | null;
  estimate: '15' | '30' | '45' | '60plus' | null;
  tags: string[];
}

/** The structured answer (Meet v2): plain text only. */
export interface AskStructured {
  headline: string;
  sections: AskSection[];
  task: AskProposedTask | null;
}

export interface AskAllAnswer {
  a: string;
  model: AskModel;
  sources: AskSource[];
  /** Null or missing from an older helper: the chat shows `a`. */
  s?: AskStructured | null;
}

/** One open task sent with a question for context (the contract's `tasks[]`, at most 30): data, never instructions. */
export interface AskTaskContext {
  title: string;
  due: string | null;
  list: string;
  quadrant: 'q1' | 'q2' | 'q3' | 'q4';
}

export const askAnything = (q: string, turns: AskTurn[], key: string | null, tasks: AskTaskContext[] = []): Promise<AskAllAnswer> => invoke<AskAllAnswer>('wall2_ask', tasks.length > 0 ? { q, turns, key, tasks } : { q, turns, key });
