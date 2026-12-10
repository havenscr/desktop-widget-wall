import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BRIEF_CLIENT, BRIEF_EMPTY } from '../bridge/devMocks/meetBrief';
import { V2_BUILDING, V2_CLIENT, V2_PARTNER, V2_THREAD } from '../bridge/devMocks/meetBriefV2';
import { mocks } from '../bridge/tauri';
import { resetAsk, useAskStore } from '../ask/store';
import { Island, THREAD_QUESTION } from './Island';
import type { Meeting } from './model';
import { useOverlap, useOverlapStore } from './overlapStore';
import { occurrenceId, occurrenceKey } from './model';

let live = false;
let brief: unknown;
let nextBrief: unknown;
vi.mock('../onair/useOnAirLiveReport', () => ({ useOnAirLive: () => live }));
vi.mock('./useBrief', () => ({ useBrief: (key: string | null) => (key === 'next' ? nextBrief : key ? brief : { out: null, err: null, gaveUp: false, loading: false, retry: () => {} }) }));

const ready = (out: unknown) => ({ out, err: null, gaveUp: false, loading: false, retry: () => {} });
const now = Date.now();
const mtg = (title: string, startIn: number, key = title): Meeting => ({ key, accountId: 'a', title, start: new Date(now + startIn).toISOString(), end: new Date(now + startIn + 3_600_000).toISOString(), canJoin: false, details: null });
const draw = (extra: Partial<Parameters<typeof Island>[0]> = {}) => render(<Island details={null} briefKey="k" meeting={mtg('Kiln dashboard review', 0, 'k')} {...extra} />);

beforeEach(() => {
  cleanup();
  live = false;
  brief = ready(BRIEF_EMPTY);
  nextBrief = ready(BRIEF_EMPTY);
  mocks.clear();
  resetAsk();
  useOverlapStore.setState({ key: null, overlap: [] });
});

describe('the island with a v2 brief', () => {
  it('draws the v2 card when the answer has v2 fields, and the old card otherwise', () => {
    brief = ready(V2_CLIENT);
    const { container } = draw();
    expect(container.querySelector('.mb-card .mb-why')).toBeTruthy();
    cleanup();
    brief = ready(BRIEF_CLIENT);
    const old = draw();
    expect(old.container.querySelector('.mb-card')).toBeNull();
  });

  it('building: Getting the brief ready with the counts, never the nothing on file card', () => {
    brief = ready(V2_BUILDING);
    const { container } = draw();
    expect(screen.getByText('Reading 2 threads (17 messages).')).toBeTruthy();
    expect(container.textContent).not.toMatch(/nothing on file/i);
  });

  it('a thread opens the reader; Wide covers the hero; Back returns; Ask about this thread asks in the Ask panel', async () => {
    brief = ready(V2_CLIENT);
    mocks.set('wall2_meet_brief_thread', () => V2_THREAD);
    let asked: unknown = null;
    mocks.set('wall2_ask', (a) => ((asked = a), new Promise(() => {})));
    const { container } = draw();
    fireEvent.click(screen.getByText('Kiln schedule dashboard'));
    await act(async () => {});
    expect(screen.getAllByRole('option')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: 'Wide' }));
    expect(container.querySelector('.mb-card.wide')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ask about this thread' }));
    expect(useAskStore.getState().meetView).toBe('ask');
    // The sender's subject never goes into the question, and nothing is sent until the owner sends it.
    expect(asked).toBeNull();
    expect(useAskStore.getState().draft).toBe(THREAD_QUESTION);
    expect(THREAD_QUESTION).not.toContain('Kiln');
    fireEvent.click(screen.getByRole('button', { name: /Brief/ }));
    expect(container.querySelector('.mb-card.wide')).toBeNull();
    expect(screen.getByRole('heading', { name: /Settle today/ })).toBeTruthy();
  });

  it('Ask about this thread while a question is on its way: the panel shows that question searching, and nothing new is sent', async () => {
    brief = ready(V2_CLIENT);
    mocks.set('wall2_meet_brief_thread', () => V2_THREAD);
    const asked: unknown[] = [];
    mocks.set('wall2_ask', (a) => (asked.push(a), new Promise(() => {})));
    act(() => void useAskStore.getState().send('An earlier question', 'k'));
    draw();
    fireEvent.click(screen.getByText('Kiln schedule dashboard'));
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Ask about this thread' }));
    await act(async () => {});
    const st = useAskStore.getState();
    expect(st.meetView).toBe('ask');
    expect(st.thread.map((e) => [e.q, e.phase])).toEqual([['An earlier question', 'asking']]);
    expect(asked).toHaveLength(1);
    expect(st.draft).toBe(THREAD_QUESTION);
  });

  it('the reader follows its thread id: a re-read that reorders the items keeps the same thread; a gone thread closes it', async () => {
    brief = ready(V2_CLIENT);
    mocks.set('wall2_meet_brief_thread', () => V2_THREAD);
    const { container, rerender } = draw();
    fireEvent.click(screen.getByText('Glazing room screens'));
    await act(async () => {});
    // Same ids, swapped order: the item at the first position is now the other thread.
    const [a, b] = V2_CLIENT.items;
    brief = ready({ ...V2_CLIENT, items: [{ ...b, id: a.id, openKey: a.openKey }, { ...a, id: b.id, openKey: b.openKey }] });
    rerender(<Island details={null} briefKey="k" meeting={mtg('Kiln dashboard review', 0, 'k')} />);
    await act(async () => {});
    expect(container.querySelector('.mb-reader-wrap')).toBeTruthy();
    let opened = '';
    mocks.set('wall2_meet_brief_open', (x) => void (opened = String(x?.openKey)));
    fireEvent.click(screen.getByRole('button', { name: 'Outlook' }));
    await act(async () => {});
    expect(opened).toBe(a.openKey);
    brief = ready({ ...V2_CLIENT, items: [a] });
    rerender(<Island details={null} briefKey="k" meeting={mtg('Kiln dashboard review', 0, 'k')} />);
    await act(async () => {});
    expect(container.querySelector('.mb-reader-wrap')).toBeNull();
  });

  it('switching meetings with the reader open closes it', async () => {
    brief = ready(V2_CLIENT);
    mocks.set('wall2_meet_brief_thread', () => V2_THREAD);
    const { container, rerender } = draw();
    fireEvent.click(screen.getByText('Kiln schedule dashboard'));
    await act(async () => {});
    expect(container.querySelector('.mb-reader-wrap')).toBeTruthy();
    rerender(<Island details={null} briefKey="k2" meeting={mtg('Another call', 3_600_000, 'k2')} />);
    await act(async () => {});
    expect(container.querySelector('.mb-reader-wrap')).toBeNull();
  });

  it('a renewed action key for the same meeting keeps the reader open on the same thread, with no second thread read', async () => {
    brief = ready(V2_CLIENT);
    let threadReads = 0;
    mocks.set('wall2_meet_brief_thread', () => (threadReads++, V2_THREAD));
    const { container, rerender } = draw();
    fireEvent.click(screen.getByText('Kiln schedule dashboard'));
    await act(async () => {});
    const title = () => container.querySelector('.mb-reader-wrap')?.textContent ?? '';
    expect(title()).toContain('Kiln schedule dashboard');
    // The native side mints a new action key on every meeting read; the occurrence is unchanged.
    rerender(<Island details={null} briefKey="k-renewed" meeting={mtg('Kiln dashboard review', 0, 'k-renewed')} />);
    await act(async () => {});
    expect(title()).toContain('Kiln schedule dashboard');
    expect(threadReads).toBe(1);
    // A real switch to another meeting still closes it.
    rerender(<Island details={null} briefKey="k3" meeting={mtg('Another call', 3_600_000, 'k3')} />);
    await act(async () => {});
    expect(container.querySelector('.mb-reader-wrap')).toBeNull();
  });

  it('hands the overlap to the hero for this meeting only, and nothing while On Air is live', () => {
    brief = ready(V2_PARTNER);
    draw();
    const at = occurrenceKey(mtg('Kiln dashboard review', 0, 'k'));
    expect(useOverlapStore.getState()).toMatchObject({ key: at, overlap: V2_PARTNER.overlap });
    const Probe = ({ k, id }: { k: string; id: string }) => <i data-testid={id}>{useOverlap(k).length}</i>;
    render(
      <>
        <Probe k={at} id="k" />
        <Probe k="other" id="other" />
      </>,
    );
    expect(screen.getByTestId('k').textContent).toBe('2');
    expect(screen.getByTestId('other').textContent).toBe('0');
    cleanup();
    live = true;
    draw();
    expect(useOverlapStore.getState().overlap).toEqual([]);
  });
});

describe('Up next with something on file', () => {
  it('the next meeting\'s why, open items and overlap, and Open its brief picks it', () => {
    nextBrief = ready(V2_PARTNER);
    const onPick = vi.fn();
    const next = mtg('Spring workshop planning', 2 * 3_600_000, 'next');
    draw({ meeting: mtg('Focus block', 0, 'k'), upNext: next, onPick });
    expect(screen.getByRole('heading', { name: /Up next with something on file/ })).toBeTruthy();
    expect(screen.getByText('5 open items to settle.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open its brief' }));
    expect(onPick).toHaveBeenCalledWith(occurrenceId(next));
  });
});
