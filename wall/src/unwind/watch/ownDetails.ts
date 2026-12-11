import { youtube } from '../../music/youtube';
import { LIVE_FOR_MS } from './liveNow';
import { validId } from './links';

const MAX_ASKED = 2400;

/** What YouTube told us about one video. `live` is whether it is streaming right now (never stored by anyone: a broadcast ends). */
export interface DetailInfo { title?: string; channel?: string; /** The channel's id (`UC` and 22 more), checked here. */ channelId?: string; seconds?: number; views?: number; published?: string; live?: boolean }
type Learn = (id: string, info: DetailInfo) => void;
/** Told when an id got no answer: not signed in, a failed call, or Google sent nothing for it. */
type Miss = (id: string) => void;
interface Waiter { learn: Learn; miss?: Miss }

/** Answers by id, kept for the session so a later asker is served without a call. `null` is an id Google gave no answer for. */
const answered = new Map<string, DetailInfo | null>();
/** Ids with a request in flight, and everyone waiting on each. */
const pending = new Map<string, Waiter[]>();
/** When each live answer came in: a live answer older than LIVE_FOR_MS is asked again, since the broadcast may have ended. */
const liveAt = new Map<string, number>();

function remember(id: string, info: DetailInfo | null): void {
  answered.delete(id);
  answered.set(id, info);
  if (info?.live) liveAt.set(id, Date.now());
  else liveAt.delete(id);
  while (answered.size > MAX_ASKED) {
    const oldest = answered.keys().next().value as string;
    answered.delete(oldest);
    liveAt.delete(oldest);
  }
}

/** A cached answer still good to hand out: anything but a live answer past LIVE_FOR_MS. */
function fresh(id: string): boolean {
  if (!answered.has(id)) return false;
  const at = liveAt.get(id);
  if (at !== undefined && Date.now() - at >= LIVE_FOR_MS) {
    answered.delete(id);
    liveAt.delete(id);
    return false;
  }
  return true;
}

function forget(ids: readonly string[]): void {
  for (const id of ids) {
    const waiting = pending.get(id) ?? [];
    pending.delete(id);
    for (const w of waiting) w.miss?.(id);
  }
}

/**
 * Ask YouTube (signed in only) for what videos are missing; `learn` fills absent fields only. One request per id: an id already
 * answered this session is handed to `learn` at once, and an id already on its way adds `learn` to those waiting, so a second
 * asker (a playlist, then the Newest uploaded back-fill) gets every field, not just what the first one wanted. `miss`, when given,
 * hears of each id that got no answer (not signed in, a failed call, nothing from Google, or an id that does not pass).
 */
export function askDetails(ids: readonly string[], learn: Learn, miss?: Miss): void {
  const wanted: string[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (!validId('video', id)) {
      miss?.(String(id));
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    if (fresh(id)) {
      const info = answered.get(id);
      if (info) learn(id, info);
      else miss?.(id);
      continue;
    }
    const waiting = pending.get(id);
    if (waiting) {
      waiting.push({ learn, miss });
      continue;
    }
    pending.set(id, [{ learn, miss }]);
    wanted.push(id);
  }
  if (wanted.length === 0) return;
  void (async () => {
    try {
      const status = await youtube.status();
      if (!status.setup || !status.signedIn || status.reason !== null) {
        forget(wanted);
        return;
      }
    } catch {
      forget(wanted);
      return;
    }
    for (let start = 0; start < wanted.length; start += 50) {
      const chunk = wanted.slice(start, start + 50);
      const allowed = new Set(chunk);
      try {
        const answers = await youtube.videos(chunk);
        const got = new Set<string>();
        for (const answer of answers) {
          if (!answer || typeof answer.id !== 'string' || !allowed.has(answer.id) || got.has(answer.id)) continue;
          got.add(answer.id);
          const info: DetailInfo = { title: answer.title ?? undefined, channel: answer.channel ?? undefined, channelId: validId('channel', answer.channelId) ? answer.channelId : undefined, seconds: answer.seconds ?? undefined, views: answer.views ?? undefined, published: answer.published ?? undefined, live: typeof answer.live === 'boolean' ? answer.live : undefined };
          const waiting = pending.get(answer.id) ?? [];
          pending.delete(answer.id);
          remember(answer.id, info);
          for (const w of waiting) w.learn(answer.id, info);
        }
        // An id Google sent nothing for (private, removed) is not asked again this session.
        for (const id of chunk) {
          if (got.has(id) || !pending.has(id)) continue;
          const waiting = pending.get(id) ?? [];
          pending.delete(id);
          remember(id, null);
          for (const w of waiting) w.miss?.(id);
        }
      } catch {
        forget(chunk);
      }
    }
  })();
}

/** Tests only. */
export function resetOwnDetails(): void {
  answered.clear();
  pending.clear();
  liveAt.clear();
}
