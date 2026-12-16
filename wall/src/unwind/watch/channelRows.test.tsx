import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TALL_OPEN_MS } from '../spotify/model';
import { mocks } from '../../bridge/tauri';
import { resetNowPlaying } from '../../music/store';
import { useSignalStore } from '../../signals/store';
import { usePlaceStore } from '../../state/places';
import { HoverTipLayer, resetTip } from '../../ui/HoverTip';
import { resetLastPlayed } from '../lastPlayed';
import { readYoutubeStatus, resetYoutubeStatus } from '../ytmusic/status';
import { resetQueue } from '../ytmusic/queue';
import { CHANNEL_BUSY_RETRY_MS, channelView, CHANNEL_PENDING_RETRY_MS, CHANNEL_REFRESH_MS, refreshChannels, resetChannels, useChannelStore } from './channelStore';
import { ChannelRow } from './ChannelRow';
import { LINK_ERRORS } from './links';
import { useListView } from './listViewStore';
import { OWN_KEY, resetOwnLists } from './ownLists';
import { resetOwnDetails } from './ownDetails';
import { resetOwnPlay } from './ownPlay';
import { framePoster } from './PlayerFrame';
import { SAVED_KEY } from './saved';
import { resetWatch, useWatchStore } from './store';
import { UnwindView } from './testView';
import { resetLiveNow } from './liveNow';

vi.setConfig({ testTimeout: 20_000 });

/** The grown card in the list view: a row at rest is its name alone, the count, date and badge show while the card is hovered. */
const growList = async () => {
  act(() => useListView.getState().setHover('list'));
  fireEvent.pointerEnter(document.querySelector('.w-card')!);
  await flush(TALL_OPEN_MS + 50);
};
const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const w = () => useWatchStore.getState();
const CH = 'UCaaaaaaaaaaaaaaaaaaaaaa';
const CH_NONE = 'UCbbbbbbbbbbbbbbbbbbbbbb';
const V1 = 'chv00000001';
const V2 = 'chv00000002';
const V3 = 'chv00000003';
const DAY = 86_400;
const signedIn = () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 100 });

function seed(saved: unknown[]) {
  localStorage.setItem(SAVED_KEY, JSON.stringify(saved));
  localStorage.setItem(OWN_KEY, JSON.stringify({ v: 1, lists: {} }));
  resetWatch();
  resetOwnLists();
  resetOwnPlay();
  resetQueue();
  resetOwnDetails();
  resetChannels();
  w().setTab('watch');
}
const channel = (extra: Record<string, unknown> = {}) => ({ kind: 'channel', id: CH, label: 'Mira Vale', seenAt: Date.now() - 6 * DAY * 1000, ...extra });
const uploads = () => {
  const now = Math.floor(Date.now() / 1000);
  return [
    { id: V1, title: 'Newest film', at: now - 2 * DAY },
    { id: V2, title: 'Second film', at: now - 4 * DAY },
    { id: V3, title: 'Old film', at: now - 9 * DAY },
  ];
};
function feeds(calls: string[][] = [], list = uploads) {
  mocks.set('wall2_youtube_channel_feeds', (a) => {
    const ids = (a as { ids: string[] }).ids;
    calls.push(ids);
    return ids.map((id) => ({ id, name: id === CH ? 'Mira Vale Channel' : 'Quiet Harbor', stale: false, uploads: id === CH ? list() : [] }));
  });
  return calls;
}
/** What the row's button says (it names the newest upload, which the list view does not draw). */
const said = (id = CH) => row(id)!.querySelector('.w-play')!.getAttribute('aria-label') ?? '';
const row = (id = CH) => document.querySelector<HTMLElement>(`li[data-key="channel:${id}"]`);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetTip();
  resetYoutubeStatus();
  resetLiveNow();
  usePlaceStore.setState({ active: 'unwind', from: 'work' });
  useSignalStore.setState({ call: null });
  mocks.set('get_now_playing', () => null);
  mocks.set('wall2_youtube_status', () => ({ setup: false, signedIn: false, reason: 'not set up', searchesLeft: null }));
});
afterEach(() => {
  vi.useRealTimers();
  mocks.clear();
  resetNowPlaying();
  resetLastPlayed();
  resetChannels();
  useListView.getState().setSort('recent');
  useListView.getState().setChip('all');
  localStorage.clear();
  framePoster.render = null;
});

const show = async () => {
  render(
    <>
      <UnwindView />
      <HoverTipLayer />
    </>,
  );
  await flush();
  await flush();
};

/** What a list row shows and says: its text (the short status word) and its hover tip (the whole sentence). */
const shown = (e: Element | null): string => `${e?.textContent ?? ''} | ${e?.querySelector('.w-play')?.getAttribute('title') ?? ''}`;

describe('a channel row', () => {
  it('shows the name, the newest upload with its age, and the count of new ones', async () => {
    seed([channel()]);
    feeds();
    await show();
    expect(row()!.querySelector('.w-newbadge')).toBeNull();
    await growList();
    const r = row()!;
    expect(r).not.toBeNull();
    expect(within(r).getByText('Mira Vale')).toBeTruthy();
    expect(r.querySelector('.w-newbadge')?.textContent).toBe('2 new');
    expect(r.querySelector('.w-chinit')?.textContent).toBe('MV');
    const play = r.querySelector<HTMLButtonElement>('.w-play')!;
    expect(play.getAttribute('aria-label')).toBe('Mira Vale, newest Newest film, 2d ago, 2 new');
    expect(play.disabled).toBe(false);
  });

  it('plays the newest upload as a video, resets the new count and is On while it plays', async () => {
    seed([channel()]);
    feeds();
    await show();
    fireEvent.click(row()!.querySelector('.w-play')!);
    await flush();
    expect(w().playing).toMatchObject({ kind: 'video', id: V1, label: 'Newest film' });
    expect(w().saved[0]!.seenAt!).toBeGreaterThan(Date.now() - 60_000);
    expect(w().saved[0]!.plays).toBe(1);
    const r = row()!;
    expect(r.querySelector('.w-newbadge')).toBeNull();
    expect(r.querySelector('.w-on')?.textContent).toBe('On');
    expect(r.querySelector('.w-play')!.getAttribute('aria-pressed')).toBe('true');
    // The channel itself is never what plays.
    expect(w().playing!.kind).toBe('video');
    w().play({ kind: 'channel', id: CH });
    expect(w().playing!.id).toBe(V1);
  });

  it('is disabled and says so when no upload was found, and is not a Channels row of the saved video kind', async () => {
    seed([channel({ id: CH_NONE, label: 'Quiet Harbor' })]);
    feeds();
    await show();
    const r = row(CH_NONE)!;
    expect(r.querySelector<HTMLButtonElement>('.w-play')!.disabled).toBe(true);
    expect(shown(r)).toContain('No uploads found');
    expect(r.querySelector('.w-newbadge')).toBeNull();
  });

  it('says it is checking until the first read has finished', async () => {
    seed([channel()]);
    mocks.set('wall2_youtube_channel_feeds', () => new Promise(() => undefined));
    await show();
    expect(shown(row()!)).toContain('Checking for uploads');
    expect(row()!.querySelector<HTMLButtonElement>('.w-play')!.disabled).toBe(true);
  });

  it('fills the label from the feed once, never over a typed name', async () => {
    seed([{ kind: 'channel', id: CH, label: 'YouTube channel', seenAt: Date.now() }, { kind: 'channel', id: CH_NONE, label: 'My name', named: true }]);
    feeds();
    await show();
    expect(w().saved.find((i) => i.id === CH)!.label).toBe('Mira Vale Channel');
    expect(w().saved.find((i) => i.id === CH_NONE)!.label).toBe('My name');
  });

  it('keeps a channel it has no copy for out of trouble when a read fails', async () => {
    seed([channel()]);
    mocks.set('wall2_youtube_channel_feeds', () => {
      throw new Error('down');
    });
    await show();
    expect(shown(row()!)).toContain('Could not check for uploads');
    expect(shown(row()!)).not.toContain('No uploads found');
    expect(row()!.querySelector<HTMLButtonElement>('.w-play')!.disabled).toBe(true);
  });

  it('says the short word in the list row and the whole sentence in its tip and spoken name', async () => {
    seed([channel()]);
    mocks.set('wall2_youtube_channel_feeds', () => {
      throw new Error('down');
    });
    await show();
    expect(row()!.querySelector('.w-count')).toBeNull();
    await growList();
    expect(row()!.querySelector('.w-count')!.textContent).toBe('Check failed');
    const play = row()!.querySelector<HTMLButtonElement>('.w-play')!;
    expect(play.title).toBe('Could not check for uploads');
    expect(play.getAttribute('aria-label')).toContain('could not check for uploads');
  });

  it('says No uploads found only when a read succeeded with none, and drops the older uploads then', async () => {
    seed([channel()]);
    let empty = false;
    mocks.set('wall2_youtube_channel_feeds', () => [{ id: CH, name: 'Mira Vale', stale: false, uploads: empty ? [] : uploads() }]);
    await show();
    expect(said()).toContain('newest Newest film');
    empty = true;
    await flush(CHANNEL_REFRESH_MS);
    expect(shown(row()!)).toContain('No uploads found');
    expect(said()).not.toContain('Newest film');
  });

  it('keeps the older uploads when a later read fails (stale, none carried)', async () => {
    seed([channel()]);
    let fail = false;
    mocks.set('wall2_youtube_channel_feeds', () => [{ id: CH, name: 'Mira Vale', stale: fail, uploads: fail ? [] : uploads() }]);
    await show();
    fail = true;
    await flush(CHANNEL_REFRESH_MS);
    expect(said()).toContain('newest Newest film');
  });

  it('says Checking for uploads, not No uploads found, for a channel the read ran out of time before', async () => {
    seed([channel()]);
    mocks.set('wall2_youtube_channel_feeds', () => [{ id: CH, name: '', stale: false, pending: true, uploads: [] }]);
    await show();
    expect(shown(row()!)).toContain('Checking for uploads');
    expect(shown(row()!)).not.toContain('No uploads found');
  });

  it('shows a long name and a long newest title whole, with no ellipsis or cut', async () => {
    const name = 'N'.repeat(10) + ' ' + 'long channel name that goes on and on and on'.padEnd(49, 'x');
    expect(name.length).toBe(60);
    const title = 'A very long newest upload title that keeps going well past one line of any row, part two of three';
    useChannelStore.setState({ feeds: { [CH]: { name, stale: false, pending: false, uploads: [{ id: V1, title, at: Math.floor(Date.now() / 1000) - 2 * DAY }] } }, loaded: true });
    for (const mode of ['list', 'small', 'large'] as const) {
      const { container, unmount } = render(
        <ul>
          <ChannelRow item={{ kind: 'channel', id: CH, label: name }} mode={mode} now={Date.now()} inCall={false} playingId={null} onMenu={() => undefined} onRename={() => undefined} onRemove={() => undefined} />
        </ul>,
      );
      const r = container.querySelector('li')!;
      expect(r.textContent, mode).toContain(name);
      if (mode !== 'list') expect(r.querySelector('.w-chsub')!.textContent, mode).toBe(`Newest: ${title}, 2d ago`);
      // No ellipsis is ever asked for on the title or the name.
      for (const e of Array.from(r.querySelectorAll<HTMLElement>('.w-chsub, .w-label'))) expect(e.style.textOverflow, mode).not.toBe('ellipsis');
      unmount();
    }
  });
});

describe('the sub line of a picture-view row', () => {
  const title = 'A very long newest upload title that keeps going well past one line of any row, part two of three';
  const draw = () =>
    render(
      <ul>
        <ChannelRow item={{ kind: 'channel', id: CH, label: 'Mira Vale' }} mode="small" now={Date.now()} inCall={false} playingId={null} onMenu={() => undefined} onRename={() => undefined} onRemove={() => undefined} />
      </ul>,
    );
  afterEach(() => vi.restoreAllMocks());
  // jsdom has no layout: the line is `line` px wide, and the words measure `words` px on the canvas. No probe is put in the page (one per row froze a
  // long list), so a width read from the page for the words is 0 here.
  let wordsPx = 0; // the one canvas is kept between the tests, so its stand-in reads the width of the moment
  const widths = (line: number, words: number) => {
    wordsPx = words;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const w = this.classList.contains('w-chsub') ? line : 0;
      return { width: w, height: 20, top: 0, left: 0, right: w, bottom: 20, x: 0, y: 0, toJSON: () => ({}) };
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ font: '', measureText: () => ({ width: wordsPx }) }) as never);
  };

  it('falls back to the short form when the whole sentence is wider than its line, with the full text in the tip and spoken name', () => {
    useChannelStore.setState({ feeds: { [CH]: { name: 'Mira Vale', stale: false, pending: false, uploads: [{ id: V1, title, at: Math.floor(Date.now() / 1000) - 2 * DAY }] } }, loaded: true });
    widths(150, 400);
    const { container } = draw();
    expect(container.querySelector('.w-chsub')!.textContent).toBe('New upload 2d ago');
    const play = container.querySelector<HTMLElement>('.w-play')!;
    expect(play.title).toContain(`Newest: ${title}, 2d ago`);
    expect(play.getAttribute('aria-label')).toContain(`newest ${title}, 2d ago`);
  });

  it('keeps the whole sentence when it fits', () => {
    useChannelStore.setState({ feeds: { [CH]: { name: 'Mira Vale', stale: false, pending: false, uploads: [{ id: V1, title: 'Short', at: Math.floor(Date.now() / 1000) - 2 * DAY }] } }, loaded: true });
    widths(300, 120);
    const { container } = draw();
    expect(container.querySelector('.w-chsub')!.textContent).toBe('Newest: Short, 2d ago');
  });
});

describe('the refresh', () => {
  it('reads on mount and every 30 minutes while a channel is saved', async () => {
    seed([channel()]);
    const calls = feeds();
    await show();
    expect(calls).toEqual([[CH]]);
    await flush(CHANNEL_REFRESH_MS);
    expect(calls.length).toBe(2);
    await flush(CHANNEL_REFRESH_MS);
    expect(calls.length).toBe(3);
  });

  it('reads nothing while no channel is saved', async () => {
    seed([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]);
    const calls = feeds();
    await show();
    await flush(CHANNEL_REFRESH_MS * 3);
    expect(calls).toEqual([]);
  });

  it('reads when a channel is added to a list that had none, and stops its timer when the last goes', async () => {
    seed([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]);
    const calls = feeds();
    await show();
    act(() => void w().addRef({ kind: 'channel', id: CH }, false));
    await flush();
    expect(calls).toEqual([[CH]]);
    act(() => w().remove(`channel:${CH}`));
    await flush(CHANNEL_REFRESH_MS * 2);
    expect(calls.length).toBe(1);
  });
});

describe('a refresh asked for while one runs', () => {
  const CH_NEW = 'UCcccccccccccccccccccccc';

  it('runs once more when the read ends, with the ids read fresh, so a channel added mid-read is read', async () => {
    seed([channel()]);
    const calls: string[][] = [];
    let release: (v: unknown[]) => void = () => undefined;
    mocks.set('wall2_youtube_channel_feeds', (a) => {
      const ids = (a as { ids: string[] }).ids;
      calls.push(ids);
      if (calls.length === 1) return new Promise((r) => (release = r as (v: unknown[]) => void));
      return ids.map((id) => ({ id, name: id === CH ? 'Mira Vale' : 'New One', stale: false, uploads: [{ id: V1, title: `Film of ${id.slice(2, 5)}`, at: Math.floor(Date.now() / 1000) - DAY }] }));
    });
    await show();
    expect(calls).toEqual([[CH]]);
    act(() => void w().addRef({ kind: 'channel', id: CH_NEW }, false));
    await flush();
    // The first read is still open: the new channel waits, it is not dropped.
    expect(calls).toHaveLength(1);
    await act(async () => {
      release([{ id: CH, name: 'Mira Vale', stale: false, uploads: uploads() }]);
      await vi.advanceTimersByTimeAsync(0);
    });
    await flush();
    expect(calls).toEqual([[CH], [CH_NEW, CH]]);
    expect(said(CH_NEW)).toContain('newest Film of ccc');
    expect(shown(row(CH_NEW)!)).not.toContain('No uploads found');
  });

  it('asks again soon when Rust says a read is already running', async () => {
    seed([channel()]);
    let n = 0;
    mocks.set('wall2_youtube_channel_feeds', (a) => {
      n += 1;
      if (n === 1) throw 'busy';
      return (a as { ids: string[] }).ids.map((id) => ({ id, name: 'Mira Vale', stale: false, uploads: uploads() }));
    });
    await show();
    expect(n).toBe(1);
    await flush(CHANNEL_BUSY_RETRY_MS);
    expect(n).toBe(2);
    expect(said()).toContain('newest Newest film');
  });

  it('asks again in two minutes while a channel is pending, then stops asking', async () => {
    seed([channel()]);
    let n = 0;
    mocks.set('wall2_youtube_channel_feeds', (a) => {
      n += 1;
      return (a as { ids: string[] }).ids.map((id) => (n === 1 ? { id, name: '', stale: false, pending: true, uploads: [] } : { id, name: 'Mira Vale', stale: false, uploads: uploads() }));
    });
    await show();
    expect(shown(row()!)).toContain('Checking for uploads');
    await flush(CHANNEL_PENDING_RETRY_MS - 1000);
    expect(n).toBe(1);
    await flush(1000);
    expect(n).toBe(2);
    expect(said()).toContain('newest Newest film');
    await flush(CHANNEL_PENDING_RETRY_MS * 2);
    expect(n).toBe(2);
  });

  it('leaves no timer behind when the card goes away', async () => {
    seed([channel()]);
    mocks.set('wall2_youtube_channel_feeds', (a) => (a as { ids: string[] }).ids.map((id) => ({ id, name: '', stale: false, pending: true, uploads: [] })));
    const view = render(<UnwindView />);
    await flush();
    await flush();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    view.unmount();
    await flush();
    expect(vi.getTimerCount()).toBe(0);
    await refreshChannels();
  });

  it('arms no retry timer when the card goes away while a read is still open', async () => {
    seed([channel()]);
    let release: (v: unknown[]) => void = () => undefined;
    mocks.set('wall2_youtube_channel_feeds', () => new Promise((r) => (release = r as (v: unknown[]) => void)));
    const view = render(<UnwindView />);
    await flush();
    await flush();
    view.unmount();
    await flush();
    expect(vi.getTimerCount()).toBe(0);
    // The read ends after the card is gone and says a channel is still pending: no retry is armed.
    await act(async () => {
      release([{ id: CH, name: '', stale: false, pending: true, uploads: [] }]);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(vi.getTimerCount()).toBe(0);
    await flush(CHANNEL_PENDING_RETRY_MS * 3);
    expect(useChannelStore.getState().busy).toBe(false);
  });

  it('a channel added after the first load reads "Checking for uploads" until its refresh lands, never "Could not check"', async () => {
    seed([channel()]);
    const calls: string[][] = [];
    let release: (v: unknown[]) => void = () => undefined;
    mocks.set('wall2_youtube_channel_feeds', (a) => {
      const ids = (a as { ids: string[] }).ids;
      calls.push(ids);
      if (calls.length === 2) return new Promise((r) => (release = r as (v: unknown[]) => void));
      return ids.map((id) => ({ id, name: 'Mira Vale', stale: false, uploads: uploads() }));
    });
    await show();
    expect(useChannelStore.getState().loaded).toBe(true);
    act(() => void w().addRef({ kind: 'channel', id: CH_NONE }, false));
    await flush();
    // The second read is open: the new channel has no feed yet and says it is being checked.
    expect(shown(row(CH_NONE)!)).toContain('Checking for uploads');
    expect(shown(row(CH_NONE)!)).not.toContain('Could not check');
    await act(async () => {
      release([{ id: CH_NONE, name: 'Quiet Harbor', stale: false, uploads: uploads() }, { id: CH, name: 'Mira Vale', stale: false, uploads: uploads() }]);
      await vi.advanceTimersByTimeAsync(0);
    });
    await flush();
    expect(shown(row(CH_NONE)!)).not.toContain('Checking for uploads');
  });

  it('channelView: a missing feed is checking while a read runs or waits, and failed only after a read finished without it', () => {
    const item = { kind: 'channel', id: CH, label: 'x' } as never;
    expect(channelView(item, undefined, {}, true, true).state).toBe('checking');
    expect(channelView(item, undefined, {}, true, false).state).toBe('failed');
    expect(channelView(item, undefined, {}, false, false).state).toBe('checking');
  });
});

describe('Shorts', () => {
  const answer = (seconds: Record<string, number>, asked: string[][] = []) =>
    mocks.set('wall2_youtube_videos', (a) => {
      const ids = (a as { ids: string[] }).ids;
      asked.push(ids);
      return ids.map((id) => ({ id, title: 'T', channel: 'C', seconds: seconds[id] ?? 600 }));
    });

  it('signed in, a 180 second upload is not new and not the one that plays; 181 is', async () => {
    seed([channel()]);
    feeds();
    mocks.set('wall2_youtube_status', signedIn);
    answer({ [V1]: 180, [V2]: 181 });
    await show();
    await flush();
    await growList();
    const r = row()!;
    // The count leaves the Short out; the row still plays and sorts by the channel's newest upload, a Short or not.
    expect(r.querySelector('.w-newbadge')?.textContent).toBe('1 new');
    fireEvent.click(r.querySelector('.w-play')!);
    await flush();
    expect(w().playing!.id).toBe(V1);
  });

  it('a channel with only Shorts plays its newest upload and shows no new count', async () => {
    seed([channel()]);
    feeds();
    mocks.set('wall2_youtube_status', signedIn);
    answer({ [V1]: 20, [V2]: 30, [V3]: 40 });
    await show();
    await flush();
    const r = row()!;
    expect(r.querySelector('.w-newbadge')).toBeNull();
    expect(r.querySelector<HTMLButtonElement>('.w-play')!.disabled).toBe(false);
    fireEvent.click(r.querySelector('.w-play')!);
    await flush();
    expect(w().playing!.id).toBe(V1);
  });

  it('signed out, every upload counts', async () => {
    seed([channel()]);
    feeds();
    const asked: string[][] = [];
    answer({ [V1]: 30 }, asked);
    await show();
    expect(asked).toEqual([]);
    await growList();
    expect(row()!.querySelector('.w-newbadge')?.textContent).toBe('2 new');
  });

  it('a length that is not known is not a Short', async () => {
    seed([channel()]);
    feeds();
    mocks.set('wall2_youtube_status', signedIn);
    mocks.set('wall2_youtube_videos', (a) => (a as { ids: string[] }).ids.map((id) => ({ id, title: 'T', channel: 'C', seconds: null })));
    await show();
    await growList();
    expect(row()!.querySelector('.w-newbadge')?.textContent).toBe('2 new');
  });
});

describe('the Channels chip and the sort', () => {
  it('has a Channels chip only while one is saved, and it shows only channels', async () => {
    seed([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]);
    feeds();
    await show();
    expect(screen.queryByRole('button', { name: /^Channels/ })).toBeNull();
    act(() => void w().addRef({ kind: 'channel', id: CH }, false));
    await flush();
    const chip = screen.getByRole('button', { name: 'Channels, 1' });
    fireEvent.click(chip);
    await flush();
    expect(document.querySelectorAll('.w-list li.w-item').length).toBe(1);
    expect(row()).not.toBeNull();
  });

  it('Newest uploaded puts a channel among the videos by its newest upload', async () => {
    const day = (ago: number) => new Date(Date.now() - ago * DAY * 1000).toISOString().slice(0, 10);
    seed([
      { kind: 'video', id: 'Ab3dEfGh1jK', label: 'Older video', uploaded: day(10) },
      channel(),
      { kind: 'video', id: 'Zz9dEfGh1jK', label: 'Newer video', uploaded: day(1) },
    ]);
    feeds();
    await show();
    act(() => useListView.getState().setSort('uploaded'));
    await flush();
    const order = [...document.querySelectorAll('.w-list li.w-item')].map((li) => li.getAttribute('data-key'));
    expect(order).toEqual(['video:Zz9dEfGh1jK', `channel:${CH}`, 'video:Ab3dEfGh1jK']);
  });
});

describe('saving a channel', () => {
  const field = () => screen.getByLabelText('Search or paste a link') as HTMLInputElement;
  const paste = async (text: string) => {
    fireEvent.change(field(), { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await flush();
    await flush();
  };

  it('saves a /channel/ link at once and leaves no name field open', async () => {
    seed([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]);
    feeds();
    await show();
    await paste(`https://www.youtube.com/channel/${CH}/videos`);
    expect(w().saved[0]).toMatchObject({ kind: 'channel', id: CH });
    expect(w().editing).toBeNull();
    expect(w().saved[0]!.seenAt).toBeDefined();
  });

  it('refuses a pasted @name while signed out, with the sign-in line, and saves nothing', async () => {
    seed([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]);
    const resolved: string[] = [];
    mocks.set('wall2_youtube_channel_resolve', (a) => (resolved.push((a as { handle: string }).handle), { id: CH, title: 'x', pic: null }));
    await show();
    await paste('https://www.youtube.com/@mira.vale');
    expect(screen.getByRole('alert').textContent).toBe(LINK_ERRORS.handle);
    expect(resolved).toEqual([]);
    expect(w().saved).toHaveLength(1);
  });

  it('looks a pasted @name up when signed in and saves the channel with its name and picture', async () => {
    seed([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]);
    feeds();
    mocks.set('wall2_youtube_status', signedIn);
    mocks.set('wall2_youtube_channel_resolve', () => ({ id: CH, title: 'Mira Vale', pic: 'https://yt3.ggpht.com/abc=s88' }));
    await show();
    await paste('youtube.com/@mira.vale');
    expect(w().saved[0]).toMatchObject({ kind: 'channel', id: CH, label: 'Mira Vale', pic: 'https://yt3.ggpht.com/abc=s88' });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so when no channel has that @name, and when the lookups are used up', async () => {
    seed([{ kind: 'video', id: 'Ab3dEfGh1jK', label: 'Night drive mix' }]);
    mocks.set('wall2_youtube_status', signedIn);
    mocks.set('wall2_youtube_channel_resolve', () => {
      throw 'not found';
    });
    await show();
    await paste('youtube.com/@nobody.here');
    expect(screen.getByRole('alert').textContent).toBe('No YouTube channel has that @name.');
    mocks.set('wall2_youtube_channel_resolve', () => {
      throw 'quota';
    });
    await paste('youtube.com/@nobody.here');
    expect(screen.getByRole('alert').textContent).toMatch(/used up/);
  });

  it('a signed-in status read late still gets the same refusal when the status says no', async () => {
    seed([]);
    await show();
    await act(async () => void (await readYoutubeStatus()));
    await paste('youtube.com/@mira.vale');
    expect(screen.getByRole('alert').textContent).toBe(LINK_ERRORS.handle);
  });
});
