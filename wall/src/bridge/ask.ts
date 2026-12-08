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

export interface AskAllAnswer {
  a: string;
  model: AskModel;
  sources: AskSource[];
}

export const askAnything = (q: string, turns: AskTurn[], key: string | null): Promise<AskAllAnswer> => invoke<AskAllAnswer>('wall2_ask', { q, turns, key });
