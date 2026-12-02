import { HISTORY_KEY, resetHistory, type HistoryEntry } from '../../unwind/watch/history';
import { knob } from './long';
import { motif } from './youtube';

/**
 * Dev only: `?whist=34|0|long` seeds the play history the Watch card's "Recently played" panel shows (use with `watch=mock`;
 * click the empty search box, or add `whistopen=1` to open it). Every title is invented.
 *   34     34 entries: a long title, a live stream, a playlist at 4 of 24, a watched video and part-watched videos
 *   0      nothing played yet
 *   long   five entries with very long titles and channels, to check that nothing is cut
 */
const id = (n: number): string => `hist${String(n).padStart(7, '0')}`.slice(0, 11);
const MIN = 60_000;

function entries(kind: string, now: number): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  const at = (n: number) => now - n * 12 * MIN;
  if (kind === 'long') {
    const t = 'A very long title about harbour lights, night trains and the slow way home across the water, part two of the full series';
    out.push({ kind: 'video', id: id(1), label: t, channel: 'The Extremely Long Channel Name of the Harbour Film Archive', playedAt: at(1), at: 600, duration: 4000 });
    out.push({ kind: 'playlist', id: 'PLlong0000000001', label: 'Night drive mix, the very long edition with every single track and all of the interludes', playedAt: at(2), index: 14, count: 124 });
    out.push({ kind: 'live', id: id(3), label: 'Lofi beats radio, live all night long, rain on the window and a quiet street', channel: 'Harbor Lofi Radio and Friends of the Night Shift', playedAt: at(3) });
    out.push({ kind: 'video', id: id(4), label: 'Short', playedAt: at(4), done: true, duration: 90 });
    out.push({ kind: 'video', id: id(5), label: 'Supercalifragilisticexpialidocious_and_other_unbreakable_words_in_one_single_title_string', channel: 'Cinder_Reel_Archive_Unbroken_Channel_Name_Too', playedAt: at(5), at: 30, duration: 3700 });
    return out.map((e, i) => ({ ...e, label: e.label.slice(0, 60), thumb: motif(i + 1) }));
  }
  if (kind === '0') return out;
  out.push({ kind: 'video', id: id(1), label: 'Glass Harbor', channel: 'Mira Vale', playedAt: at(1), at: 1500, duration: 1658 + 0 });
  out.push({ kind: 'live', id: id(2), label: 'Lofi beats radio, live', channel: 'Harbor Lofi Radio', playedAt: at(2) });
  out.push({ kind: 'video', id: id(3), label: 'Late show replay: the full director cut with every deleted scene and the long commentary track', channel: 'Cinder Reel Archive', playedAt: at(3), at: 600, duration: 4330 });
  out.push({ kind: 'playlist', id: 'PLmock000000004', label: 'Night drive mix', playedAt: at(4), index: 4, count: 24 });
  out.push({ kind: 'video', id: id(5), label: 'Violet Hour', channel: 'Juno Park', playedAt: at(5), done: true, duration: 612 });
  for (let n = 6; n <= 34; n += 1) {
    const dur = 300 + n * 37;
    // Spread over about 28 days, newest first.
    const e: HistoryEntry = { kind: 'video', id: id(n), label: `Invented clip ${n}: ${['Static Bloom', 'Low Tide Motel', 'Paper Lanterns', 'Copper Wind'][n % 4]}`, channel: ['The Night Shift', 'Aurora Set', 'Juno Park', 'Mira Vale'][n % 4], playedAt: now - n * 19 * 60 * MIN };
    if (n % 3 === 0) {
      e.done = true;
      e.duration = dur;
    } else {
      e.at = Math.floor(dur / 3);
      e.duration = dur;
    }
    out.push(e);
  }
  // Drawn pictures, so a still looks like the approved frame; no picture is fetched.
  return out.map((e, i) => ({ ...e, label: e.label.slice(0, 60), thumb: motif(i + 1) }));
}

/** Seeds the history from `?whist=`, before the first read of the panel. */
export function registerWatchHistoryMocks(): void {
  const kind = knob('whist');
  if (kind !== '34' && kind !== '0' && kind !== 'long') return;
  const list = entries(kind, Date.now());
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch {
    /* a page without storage shows none */
  }
  resetHistory(list);
  if (knob('whistopen') === '1') {
    const open = () => document.querySelector<HTMLInputElement>('.w-paste')?.click();
    setTimeout(open, 600);
    setTimeout(open, 1500);
  }
}
