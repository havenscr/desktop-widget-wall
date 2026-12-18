import { invoke } from '../bridge/tauri';

/**
 * Types and typed `invoke` wrappers for the YouTube posting accounts (`wall2_ytpost_*`). Three fixed slots, each its own Google
 * sign-in. The native side keeps every token, channel id and client value; the status below has no field for any of them.
 */
export const POST_SLOTS = ['ae', 'hc', 'personal'] as const;
export type PostSlot = (typeof POST_SLOTS)[number];

/** One slot: whether a sign-in is stored, its channel title, and one fixed word (for example `sign in again` or `signing in`). */
export interface PostAccount {
  slot: PostSlot;
  signedIn: boolean;
  channelTitle: string | null;
  /** The channel's `@handle` from the sign-in, or null (an older sign-in until the native side backfills it). */
  channelHandle?: string | null;
  reason: string | null;
  /** True when the slot signed in with the read client: sign out removes it from the wall but does not ask Google to forget it. */
  shared?: boolean;
}

/** `setup` is false only while neither a posting client nor the read client is set. `reason` is the client's own fixed word. */
export interface PostAccounts {
  setup: boolean;
  reason: string | null;
  accounts: PostAccount[];
}

/** What an unnamed slot is called until its sign-in names it. */
export const SLOT_NAMES: Record<PostSlot, string> = { ae: 'Channel 1', hc: 'Channel 2', personal: 'Channel 3' };

export interface PostWhy {
  reason: string;
  status: number;
}

export const ytpost = {
  accounts: () => invoke<PostAccounts>('wall2_ytpost_accounts'),
  setClient: (clientId: string, clientSecret: string) => invoke<null>('wall2_ytpost_set_client', { clientId, clientSecret }),
  forgetClient: () => invoke<null>('wall2_ytpost_forget_client'),
  signIn: (slot: PostSlot) => invoke<null>('wall2_ytpost_sign_in', { slot }),
  cancelSignIn: () => invoke<null>('wall2_ytpost_cancel_sign_in'),
  signOut: (slot: PostSlot) => invoke<null>('wall2_ytpost_sign_out', { slot }),
  /** Queue one reply, or a new message in the live chat when `replyTo` is null. Native holds it for 5 s, then sends it; a refusal arrives as a fixed word (a rejected promise). Resolves with the ticket. */
  queue: (slot: PostSlot, replyTo: string | null, text: string) => invoke<string>('wall2_ytpost_queue', { slot, replyTo, text }),
  /** Cancel a held ticket. True when it was still held. */
  cancel: (ticket: string) => invoke<boolean>('wall2_ytpost_cancel', { ticket }),
  /** One fixed word: `pending`, `posted`, `cancelled`, `expired`, `unknown`, or an error word (`signed-out`, `chat-ended`, ...). */
  result: (ticket: string) => invoke<string>('wall2_ytpost_result', { ticket }),
  /** Google's own reason token (letters only, or `other`) and the HTTP status of a refused post, or null. */
  why: (ticket: string) => invoke<PostWhy | null>('wall2_ytpost_why', { ticket }),
};
