import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HoverTipLayer, resetTip, TIP_DELAY_MS } from '../../ui/HoverTip';
import { HISTORY_KEY, noteHistory, readHistory, resetHistory, useHistory, type HistoryEntry } from './history';
import { HistoryPanel, playedWhen, rowTip, stoppedLine } from './HistoryPanel';
import { resetArtFailed } from './pinArtModel';
import type { SavedItem } from './saved';
import { resetWatch, useWatchStore } from './store';

/** Wednesday, November 11, 2026, 10:30 PM, on this computer's clock. */
const NOW = new Date(2026, 10, 11, 22, 30).getTime();
const at = (day: number, h: number, m: number) => new Date(2026, 10, day, h, m).getTime();
const LIST = 'PLplayedRows0001';
const SONG = 'playedsong1';
const COVER = `https://i.ytimg.com/s_p/${LIST}/sddefault.jpg`;
const FRAME = `https://i.ytimg.com/vi/${SONG}/mqdefault.jpg`;
const LOOK = { icon: 'music', bg: 'ocean' } as const;
const played = (extra: Partial<HistoryEntry> = {}): HistoryEntry => ({ kind: 'playlist', id: LIST, label: 'Celestial Electronic', playedAt: at(11, 14, 34), index: 67, count: 102, video: SONG, at: 61, ...extra });
const kept = (extra: Partial<SavedItem> = {}): SavedItem => ({ kind: 'playlist', id: LIST, label: 'Celestial Electronic', ...extra });
const play = vi.fn();
const playPinned = vi.fn(() => true);

const show = (entries: HistoryEntry[], saved: SavedItem[] = []) => {
  resetHistory(entries);
  useWatchStore.setState({ saved, play, playPinned });
  return render(
    <>
      <HistoryPanel field={{ current: null }} />
      <HoverTipLayer />
    </>,
  );
};
const row = () => document.querySelector<HTMLElement>('button.wh-play')!;
/** What the row's picture is drawn from, and the address of it if it has one. */
const pic = () => {
  const thumb = row().querySelector('.wh-thumb')!;
  return [thumb.getAttribute('data-pic') ?? 'note', thumb.querySelector<HTMLImageElement>('img:not(.w-sqfill)')?.getAttribute('src') ?? null];
};
const art = () => row().querySelector<HTMLImageElement>('.wh-thumb img:not(.w-sqfill)')!;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  localStorage.clear();
  resetWatch();
  resetArtFailed();
  resetTip();
  play.mockClear();
  playPinned.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the picture of a played playlist', () => {
  it('is the cover kept with the saved list, whatever song it stopped on', () => {
    show([played()], [kept({ cover: COVER, look: LOOK })]);
    expect(pic()).toEqual(['cover', COVER]);
  });

  it('is the picture of the song it stopped on when the list has no cover, or is not saved', () => {
    show([played()], [kept({ look: LOOK })]);
    expect(pic()).toEqual(['song', FRAME]);
    cleanup();
    show([played()]);
    expect(pic()).toEqual(['song', FRAME]);
  });

  it('is the look of the saved list when no song is known, else the music note', () => {
    show([played({ video: undefined, at: undefined })], [kept({ look: LOOK })]);
    expect(pic()).toEqual(['look', null]);
    cleanup();
    show([played({ video: undefined, at: undefined })]);
    expect(pic()).toEqual(['note', null]);
    expect(row().querySelector('.wh-thumb svg')).toBeTruthy();
  });

  it('gives way to the next one each time it does not load', () => {
    show([played()], [kept({ cover: COVER, look: LOOK })]);
    fireEvent.error(art());
    expect(pic()).toEqual(['song', FRAME]);
    fireEvent.error(art());
    expect(pic()).toEqual(['look', null]);
  });

  it('gives way when YouTube answers with its grey 120 by 90 stand-in, for the cover and for the song, not for a real picture', () => {
    show([played()], [kept({ cover: COVER, look: LOOK })]);
    const size = (w: number, h: number) => {
      Object.defineProperty(art(), 'naturalWidth', { configurable: true, value: w });
      Object.defineProperty(art(), 'naturalHeight', { configurable: true, value: h });
    };
    size(544, 544);
    fireEvent.load(art());
    expect(pic()).toEqual(['cover', COVER]);
    size(120, 90);
    fireEvent.load(art());
    expect(pic()).toEqual(['song', FRAME]);
    size(320, 180);
    fireEvent.load(art());
    expect(pic()).toEqual(['song', FRAME]);
    size(120, 90);
    fireEvent.load(art());
    expect(pic()).toEqual(['look', null]);
  });

  it('is never an address the existing checks refuse', () => {
    show([played({ video: undefined })], [kept({ cover: 'https://pictures.example/cover.jpg' })]);
    expect(pic()).toEqual(['note', null]);
  });

  it('is found as the row is drawn: nothing is written to the history or the saved list', () => {
    localStorage.setItem(HISTORY_KEY, 'as it was');
    show([played()], [kept()]);
    fireEvent.error(art());
    expect(localStorage.getItem(HISTORY_KEY)).toBe('as it was');
    expect(useHistory.getState().items).toEqual([played()]);
    expect(useWatchStore.getState().saved).toEqual([kept()]);
  });

  it('has nothing written over it', () => {
    show([played()], [kept({ cover: COVER })]);
    expect(row().querySelector('.wh-pic')!.textContent).toBe('');
    expect(row().querySelector('.wh-badge')).toBeNull();
  });
});

describe('the text of a played playlist', () => {
  it('says which song it stopped on, as far as that is known', () => {
    expect(stoppedLine(played())).toBe('Stopped on song 67 of 102');
    expect(stoppedLine(played({ index: 1, count: 1 }))).toBe('Stopped on song 1 of 1');
    expect(stoppedLine(played({ count: undefined }))).toBe('Stopped on song 67');
    expect(stoppedLine(played({ index: undefined, count: undefined }))).toBe('Resumes where it stopped');
    expect(stoppedLine(played({ index: undefined, count: undefined, video: undefined, at: undefined }))).toBe('No place saved, starts from the top');
  });

  it('is the title and that line, with the day over the time in the column on the right', () => {
    show([played()]);
    expect(row().querySelector('.wh-text')!.textContent).toBe('Celestial ElectronicStopped on song 67 of 102');
    expect([...row().querySelectorAll('.wh-right > span')].map((s) => s.textContent)).toEqual(['Today', '2:34 PM']);
  });

  it('names the day: Today, Yesterday, the weekday within the week, then the date', () => {
    const day = (ms: number) => playedWhen(ms, NOW).day;
    expect([day(at(11, 0, 1)), day(at(10, 23, 59)), day(at(9, 12, 0)), day(at(5, 0, 1)), day(at(4, 23, 59))]).toEqual(['Today', 'Yesterday', 'Mon', 'Thu', 'Nov 4']);
    expect(playedWhen(at(4, 23, 59), NOW).time).toBe('11:59 PM');
  });

  it('turns Today into Yesterday, and a weekday into a date, at midnight while the panel stays open', async () => {
    show([played(), played({ id: 'PLplayedRows0002', playedAt: at(5, 14, 34) })]);
    const days = () => [...document.querySelectorAll('.wh-day')].map((d) => d.textContent);
    expect(days()).toEqual(['Today', 'Thu']);
    // 10:30 PM to just past midnight, with nothing else on the wall changing.
    await act(async () => void (await vi.advanceTimersByTimeAsync(91 * 60_000)));
    expect(days()).toEqual(['Yesterday', 'Nov\u00a05']);
  });

  it('says a list was played to the end, as the history keeps one, also after a restart', () => {
    resetHistory([played({ index: 102 })]);
    expect(stoppedLine(useHistory.getState().items[0]!)).toBe('Stopped on song 102 of 102');
    noteHistory({ kind: 'playlist', id: LIST }, { index: 101, count: 102, place: { video: SONG, at: 200 }, ended: true });
    const [now] = useHistory.getState().items;
    const [later] = readHistory(localStorage.getItem(HISTORY_KEY), NOW);
    for (const e of [now!, later!]) {
      expect(stoppedLine(e)).toBe('Played to the end');
      expect(rowTip(e, NOW).replaceAll('\u00a0', ' ')).toBe('Plays from the top. Played to the end, started today 2:34 PM');
    }
    show([later!]);
    expect(row().querySelector('.wh-meta')!.textContent).toBe('Played to the end');
    expect(row().getAttribute('aria-label')).toMatch(/^Celestial Electronic\. Played to the end, started today 2:34\sPM\./);
    act(() => row().click());
    expect(playPinned).toHaveBeenCalledWith({ kind: 'playlist', id: LIST }, 'Celestial Electronic', null, true);
  });

  it("leaves a video's row as it was: the time on its second line, the time left on the right", () => {
    show([{ kind: 'video', id: 'glassharbor', label: 'Glass Harbor', channel: 'Mira Vale', playedAt: at(9, 15, 0), at: 900, duration: 1658 }]);
    expect(row().querySelector('.wh-meta')!.textContent).toBe('Mira Vale, Mon 3:00 PM');
    expect(row().querySelector('.wh-right')!.textContent).toBe('12:38 left');
    expect(row().querySelector('.wh-day')).toBeNull();
  });
});

describe('the tip and the press of a played playlist', () => {
  const plain = (e: HistoryEntry) => rowTip(e, NOW).replaceAll(' ', ' ');

  it('says the song and the full time, and whether it resumes', () => {
    expect(plain(played())).toBe('Resume at song 67 of 102, today 2:34 PM');
    expect(plain(played({ playedAt: at(10, 21, 10), count: undefined }))).toBe('Resume at song 67, yesterday 9:10 PM');
    expect(plain(played({ playedAt: at(9, 21, 10), index: undefined, count: undefined }))).toBe('Resume where it stopped, Mon 9:10 PM');
    expect(plain(played({ playedAt: at(2, 21, 10), video: undefined }))).toBe('Plays from the top. Stopped on song 67 of 102, Nov 2, 9:10 PM');
    expect(plain(played({ index: undefined, count: undefined, video: undefined }))).toBe('Plays from the top. Played today 2:34 PM');
  });

  it('shows that tip on a rest of the pointer, and has the same facts for a screen reader', async () => {
    show([played()]);
    fireEvent.mouseEnter(row());
    await act(async () => void (await vi.advanceTimersByTimeAsync(TIP_DELAY_MS + 20)));
    expect(screen.getByText(/^Resume at song 67 of 102, today 2:34\sPM$/)).toBeTruthy();
    expect(row().getAttribute('aria-label')).toMatch(/^Celestial Electronic\. Stopped on song 67 of 102, today 2:34\sPM\. Press Enter to play\.$/);
  });

  it('still resumes at the song on a press, saved or not', () => {
    const place = { video: SONG, at: 61, shuffle: false };
    show([played()], [kept({ cover: COVER })]);
    act(() => row().click());
    expect(play).toHaveBeenCalledWith({ kind: 'playlist', id: LIST }, place, true);
    cleanup();
    show([played()]);
    act(() => row().click());
    expect(playPinned).toHaveBeenCalledWith({ kind: 'playlist', id: LIST }, 'Celestial Electronic', place, true);
  });
});
