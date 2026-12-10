/**
 * When Catch up shows: at the first free 15 minutes before the next meeting (not inside a meeting, and 15 minutes or more
 * until the next one starts), once per free stretch, or once at 5 PM. Only while follow-ups are pending. Pure.
 */

export interface BusySpan {
  /** Epoch ms. */
  start: number;
  end: number;
}

export const FREE_MIN = 15;
export const FIVE_PM_HOUR = 17;

function dayKey(now: Date): string {
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

/**
 * The key of the Catch up moment that is due now, or null. `shown` holds the keys already shown (one per free stretch:
 * "gap:" plus the day and the start of the next meeting; one "five:" plus the day).
 */
export function catchUpDue(now: Date, busy: readonly BusySpan[], pendingCount: number, shown: ReadonlySet<string>): string | null {
  if (pendingCount <= 0) return null;
  const t = now.getTime();
  const day = dayKey(now);
  const inside = busy.some((b) => b.start <= t && t < b.end);
  if (!inside) {
    const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
    const next = busy.filter((b) => b.start > t && b.start < endOfDay).sort((a, b) => a.start - b.start)[0];
    const free = (next ? next.start : endOfDay) - t;
    if (free >= FREE_MIN * 60_000) {
      const key = `gap:${day}:${next ? next.start : 'end'}`;
      if (!shown.has(key)) return key;
    }
  }
  const five = `five:${day}`;
  if (now.getHours() >= FIVE_PM_HOUR && !shown.has(five)) return five;
  return null;
}

/** "2 calls since 9 AM · 7 suggestions · 5 ticked as most important". */
export function catchUpHead(calls: number, since: Date | null, suggestions: number, ticked: number): string {
  const parts: string[] = [];
  const h = since ? since.getHours() : null;
  const at = since && h !== null ? `${h % 12 === 0 ? 12 : h % 12}${since.getMinutes() ? `:${String(since.getMinutes()).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}` : null;
  parts.push(`${calls} ${calls === 1 ? 'call' : 'calls'}${at ? ` since ${at}` : ''}`);
  parts.push(`${suggestions} ${suggestions === 1 ? 'suggestion' : 'suggestions'}`);
  if (ticked > 0) parts.push(`${ticked} ticked as most important`);
  return parts.join(' · ');
}
