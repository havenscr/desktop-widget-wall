import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { useFocusStore } from '../focus/store';
import { HoverTipLayer, resetTip, TIP_DELAY_MS } from '../ui/HoverTip';
import { RX, SIDE_GAP } from './model';
import { Ribbon } from './Ribbon';
import { useFixedClock, usePacificTime } from './testZone';
import { summary } from '../agents/fixtures';
import { resetAgents } from '../agents/useAgents';

usePacificTime();

const t = (hm: string) => Date.parse(`2026-11-11T${hm}:00-08:00`);
useFixedClock(t('10:24'));
const iso = (hm: string) => new Date(t(hm)).toISOString().replace('.000Z', 'Z');

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

afterEach(() => {
  resetTip();
  resetAgents();
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  vi.useRealTimers();
  mocks.clear();
  useFocusStore.setState({ sessions: [] });
});

const day = {
  accounts: [{ id: 'work', label: 'Work', state: 'ok' }],
  events: [
    { key: 'd-0', accountId: 'work', title: 'AE sync', start: iso('09:00'), end: iso('09:45'), canJoin: true, isLive: false },
    { key: 'd-1', accountId: 'work', title: 'Design review', start: iso('10:00'), end: iso('11:00'), canJoin: true, isLive: false },
    { key: 'd-2', accountId: 'work', title: 'Livestream: Fabric Apps', start: iso('18:30'), end: iso('20:30'), canJoin: false, isLive: true },
  ],
};

it('draws today\'s calendar with past, now and live chips, and the needle with the time', async () => {
  mocks.set('wall2_meet_day', () => day);
  const r = render(<Ribbon kind="work" />);
  await flush();
  const chips = [...r.container.querySelectorAll('.ev')];
  expect(chips.map((c) => [c.textContent, c.className])).toEqual([
    ['AE sync', 'ev past'],
    ['', 'ev now'],
    ['Livestream: Fabric Apps', 'ev next live'],
  ]);
  // A title too long for its chip is written beside the chip (clear of the needle), never inside it.
  const side = [...r.container.querySelectorAll('.ev-side')] as HTMLElement[];
  expect(side.map((e) => e.textContent)).toEqual(['Design review']);
  const rightEdge = parseFloat((chips[1] as HTMLElement).style.left) + parseFloat((chips[1] as HTMLElement).style.width);
  expect(parseFloat(side[0].style.left)).toBe(rightEdge + SIDE_GAP);
  expect((chips[0] as HTMLElement).style.left).toBe(`${RX(9)}px`);
  const ndl = r.container.querySelector('.ndl') as HTMLElement;
  expect(ndl.textContent).toBe('10:24');
  expect(ndl.style.left).toBe(`${RX(10.4)}px`);
  expect(r.container.querySelectorAll('.tk')).toHaveLength(19);
  expect([...r.container.querySelectorAll('.sunm')].map((e) => e.textContent)).toEqual(['7:09', '4:37']);
  expect([...r.container.querySelectorAll('.sunm-hit')].map((e) => e.getAttribute('title'))).toEqual(['Sunrise 7:09 AM', 'Sunset 4:37 PM']);
  // Outside the clipped ribbon.
  expect(r.container.querySelector('.rib .sunm')).toBeNull();
});

it('moves the needle on the minute', async () => {
  mocks.set('wall2_meet_day', () => day);
  const r = render(<Ribbon kind="work" />);
  await flush(61_000);
  expect(r.container.querySelector('.ndl')!.textContent).toBe('10:25');
});

it('leaves row 1 empty with no error text when Meet is not set up', async () => {
  mocks.set('wall2_meet_day', () => {
    throw new Error('not-configured');
  });
  const r = render(<Ribbon kind="work" />);
  await flush();
  expect(r.container.querySelectorAll('.ev')).toHaveLength(0);
  expect(r.container.textContent).not.toMatch(/set up|error|unavailable/i);
});

it('keeps the last good calendar when a later read fails', async () => {
  let fail = false;
  mocks.set('wall2_meet_day', () => {
    if (fail) throw new Error('failed');
    return day;
  });
  const r = render(<Ribbon kind="work" />);
  await flush();
  fail = true;
  await flush(5 * 60_000);
  expect(r.container.querySelectorAll('.ev')).toHaveLength(3);
});

it('draws the focus bar from today\'s sessions up to now', async () => {
  mocks.set('wall2_meet_day', () => ({ accounts: [], events: [] }));
  useFocusStore.setState({ sessions: [{ start: t('10:00'), end: t('10:45') }] });
  const r = render(<Ribbon kind="work" />);
  await flush();
  const fo = r.container.querySelector('.fo') as HTMLElement;
  expect(fo.style.left).toBe(`${RX(10)}px`);
  expect(parseFloat(fo.style.width)).toBeCloseTo(RX(10.4) - RX(10));
});

it('uses the home icon for row 2 on Home, with no focus bar', async () => {
  mocks.set('wall2_meet_day', () => ({ accounts: [], events: [] }));
  useFocusStore.setState({ sessions: [{ start: t('10:00'), end: t('10:45') }] });
  const r = render(<Ribbon kind="home" />);
  await flush();
  expect(r.container.querySelector('.rib')!.getAttribute('data-kind')).toBe('home');
  expect(r.container.querySelector('.tabler-icon-home')).not.toBeNull();
  expect(r.container.querySelector('.tabler-icon-bolt')).toBeNull();
  expect(r.container.querySelector('.fo')).toBeNull();
});

it('Home: draws overlapping events in two stacked lanes and a narrow chip with its title beside it', async () => {
  mocks.set('wall2_meet_day', () => ({
    accounts: [],
    events: [
      { key: 'a', accountId: 'work', title: 'Workshop', start: iso('11:00'), end: iso('13:00'), canJoin: false, isLive: false },
      { key: 'b', accountId: 'work', title: 'Standup', start: iso('12:00'), end: iso('12:15'), canJoin: false, isLive: false },
    ],
  }));
  const r = render(<Ribbon kind="home" />);
  await flush();
  const [a, b] = [...r.container.querySelectorAll('.ev')] as HTMLElement[];
  expect(a.className).toBe('ev next s2');
  expect(a.textContent).toBe('Workshop');
  expect(b.className).toBe('ev next s2');
  expect(b.textContent).toBe('');
  expect(b.getAttribute('aria-label')).toBe('Standup, 12:00 to 12:15 PM');
  // Two lanes that never share a pixel row.
  expect(parseFloat(a.style.top) + parseFloat(a.style.height)).toBeLessThanOrEqual(parseFloat(b.style.top));
  expect(r.container.querySelector('.ev-side')!.textContent).toBe('Standup');
});

it('a chip shows title, time and account on hover, and opens its event in Outlook on a click when Rust has a link', async () => {
  const opened: string[] = [];
  mocks.set('wall2_open_event', (args) => {
    opened.push(String(args?.key));
  });
  mocks.set('wall2_meet_day', () => ({
    accounts: [{ id: 'work', label: 'Work', state: 'ok' }],
    events: [
      { key: 'd-0', accountId: 'work', title: 'Design review', start: iso('10:00'), end: iso('11:00'), canJoin: true, canOpen: true, isLive: false },
      { key: 'd-1', accountId: 'work', title: 'Lunch', start: iso('12:00'), end: iso('13:00'), canJoin: false, canOpen: false, isLive: false },
    ],
  }));
  const r = render(
    <>
      <Ribbon kind="work" />
      <HoverTipLayer />
    </>,
  );
  await flush();
  const [a, b] = [...r.container.querySelectorAll('.ev')] as HTMLElement[];
  expect(a.className).toContain('open');
  expect(a.getAttribute('role')).toBe('button');
  // A chip that cannot open still names itself to a screen reader.
  expect(b.getAttribute('role')).toBe('img');
  expect(b.getAttribute('aria-label')).toContain('Lunch');
  expect(b.tabIndex).toBe(-1);
  fireEvent.mouseEnter(a);
  await flush(TIP_DELAY_MS);
  expect(document.querySelector('.hover-tip')!.textContent).toBe('Design review10:00 to 11:00 AM, WorkClick to open it in Outlook');
  fireEvent.mouseLeave(a);
  fireEvent.click(a);
  fireEvent.keyDown(a, { key: 'Enter' });
  fireEvent.click(b);
  await flush();
  expect(opened).toEqual(['d-0', 'd-0']);
});

it('the needle\'s hover counts down to the next meeting', async () => {
  mocks.set('wall2_meet_day', () => day);
  const r = render(
    <>
      <Ribbon kind="work" />
      <HoverTipLayer />
    </>,
  );
  await flush();
  fireEvent.mouseEnter(r.container.querySelector('.ndl b')!);
  await flush(TIP_DELAY_MS);
  expect(document.querySelector('.hover-tip')!.textContent).toBe('10:24. Next meeting in 8 h 6 m: Livestream: Fabric Apps');
});

it('stops reading the calendar and moving the needle while hidden, and catches up on return', async () => {
  let reads = 0;
  mocks.set('wall2_meet_day', () => {
    reads++;
    return day;
  });
  const r = render(<Ribbon kind="work" />);
  await flush();
  expect(reads).toBe(1);
  Object.defineProperty(document, 'hidden', { configurable: true, value: true });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await flush(11 * 60_000);
  expect(reads).toBe(1);
  expect(r.container.querySelector('.ndl')!.textContent).toBe('10:24');
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await flush();
  expect(reads).toBe(2);
  expect(r.container.querySelector('.ndl')!.textContent).toBe('10:35');
  await flush(61_000);
  expect(r.container.querySelector('.ndl')!.textContent).toBe('10:36');
});

it('clears its timers and stops reading on unmount', async () => {
  let reads = 0;
  mocks.set('wall2_meet_day', () => {
    reads++;
    return day;
  });
  const r = render(<Ribbon kind="work" />);
  await flush();
  r.unmount();
  expect(vi.getTimerCount()).toBe(0);
  await flush(30 * 60_000);
  expect(reads).toBe(1);
});

const emptyDay = { accounts: [], next: [], remaining: 0, dueTomorrow: { count: 0, estMinutes: 0 } };
const labels = (c: HTMLElement) => [...c.querySelectorAll('.li-empty')].map((l) => l.textContent);

it('names each row on its icon and says a row is empty only after good reads', async () => {
  mocks.set('wall2_meet_day', () => ({ accounts: [{ id: 'work', label: 'Work', state: 'ok' }], events: [] }));
  mocks.set('wall2_tasks_summary', () => emptyDay);
  mocks.set('wall2_omni_summary', () => summary({ lanes: [], day: [] }));
  const work = render(<Ribbon kind="work" />);
  await flush();
  const icons = [...work.container.querySelectorAll('.li')].map((i) => i.getAttribute('title'));
  expect(icons).toEqual(["Today's calendar", 'Agent activity and tasks due today']);
  expect(labels(work.container)).toEqual(['No meetings today', 'No agent activity yet']);
  work.unmount();
  const home = render(<Ribbon kind="home" />);
  await flush();
  expect(home.container.querySelectorAll('.li')[1].getAttribute('title')).toBe('Home tasks due today');
  expect(labels(home.container)).toEqual(['No meetings today', 'Nothing scheduled at home']);
});

it('says nothing about a row it does not know: before a read, after a failed read, or not set up', async () => {
  mocks.set('wall2_meet_day', () => {
    throw new Error('failed');
  });
  mocks.set('wall2_tasks_summary', () => {
    throw new Error('failed');
  });
  mocks.set('wall2_omni_summary', () => {
    throw new Error('not-configured');
  });
  const work = render(<Ribbon kind="work" />);
  // Before the first answers land.
  expect(labels(work.container)).toEqual([]);
  await flush();
  expect(labels(work.container)).toEqual([]);
  work.unmount();
  mocks.set('wall2_meet_day', () => {
    throw new Error('not-configured');
  });
  const home = render(<Ribbon kind="home" />);
  await flush();
  expect(labels(home.container)).toEqual([]);
});

it('says the calendar is not available when no account can be read', async () => {
  mocks.set('wall2_meet_day', () => ({ accounts: [{ id: 'work', label: 'Work', state: 'signed-out' }], events: [] }));
  mocks.set('wall2_tasks_summary', () => emptyDay);
  const r = render(<Ribbon kind="home" />);
  await flush();
  expect(labels(r.container)).toEqual(['Calendar not available', 'Nothing scheduled at home']);
});

it('says nothing about agent activity while the helper has not answered or the tasks are unknown', async () => {
  mocks.set('wall2_meet_day', () => day);
  mocks.set('wall2_omni_summary', () => summary({ lanes: [], day: [] }));
  mocks.set('wall2_tasks_summary', () => {
    throw new Error('failed');
  });
  const r = render(<Ribbon kind="work" />);
  await flush();
  expect(labels(r.container)).toEqual([]);
});

it('drops the empty label once the row has something on it', async () => {
  mocks.set('wall2_meet_day', () => day);
  mocks.set('wall2_tasks_summary', () => emptyDay);
  const r = render(<Ribbon kind="home" />);
  await flush();
  expect(labels(r.container)).toEqual(['Nothing scheduled at home']);
});

it('drops an older day answer that arrives after a newer one, and the empty-row label still follows the newer one', async () => {
  let calls = 0;
  let releaseOld: (v: unknown) => void = () => undefined;
  mocks.set('wall2_tasks_summary', () => emptyDay);
  mocks.set('wall2_meet_day', () => {
    calls += 1;
    if (calls === 1) return new Promise((r) => (releaseOld = r));
    return { ...day, seq: 7 };
  });
  const r = render(<Ribbon kind="work" />);
  await flush();
  await flush(5 * 60_000);
  expect(r.container.querySelectorAll('.ev')).toHaveLength(3);
  releaseOld({ accounts: [{ id: 'work', label: 'Work', state: 'signed-out' }], events: [], seq: 3 });
  await flush();
  expect(r.container.querySelectorAll('.ev')).toHaveLength(3);
  expect(labels(r.container)).not.toContain('Calendar not available');
});

it('an older answer cannot turn an empty good day into "not available" either', async () => {
  let calls = 0;
  let releaseOld: (v: unknown) => void = () => undefined;
  mocks.set('wall2_tasks_summary', () => emptyDay);
  mocks.set('wall2_meet_day', () => {
    calls += 1;
    if (calls === 1) return new Promise((r) => (releaseOld = r));
    return { accounts: [{ id: 'work', label: 'Work', state: 'ok' }], events: [], seq: 9 };
  });
  const r = render(<Ribbon kind="home" />);
  await flush();
  await flush(5 * 60_000);
  expect(labels(r.container)).toContain('No meetings today');
  releaseOld({ accounts: [{ id: 'work', label: 'Work', state: 'signed-out' }], events: [], seq: 2 });
  await flush();
  expect(labels(r.container)).toContain('No meetings today');
  expect(labels(r.container)).not.toContain('Calendar not available');
});

it('Home: three meetings at once stack in three thin lanes with no title drawn', async () => {
  mocks.set('wall2_meet_day', () => ({
    accounts: [],
    events: ['a', 'b', 'c'].map((k) => ({ key: `d-${k}`, accountId: 'work', title: `Meeting ${k}`, start: iso('13:00'), end: iso('14:00'), canJoin: false, isLive: false })),
  }));
  const r = render(<Ribbon kind="home" />);
  await flush();
  const evs = [...r.container.querySelectorAll('.ev')] as HTMLElement[];
  expect(evs.map((e) => [e.className, e.textContent])).toEqual([
    ['ev next s3', ''],
    ['ev next s3', ''],
    ['ev next s3', ''],
  ]);
  expect(new Set(evs.map((e) => e.style.top)).size).toBe(3);
  expect(r.container.querySelector('.ev.more')).toBeNull();
});

it('Home: four meetings at once: two real chips and a "+2" chip; a click on it lists the other two to open in Outlook', async () => {
  const opened: string[] = [];
  mocks.set('wall2_open_event', (args) => {
    opened.push(String(args?.key));
  });
  mocks.set('wall2_meet_day', () => ({
    accounts: [{ id: 'work', label: 'Work', state: 'ok' }],
    events: ['a', 'b', 'c', 'd'].map((k) => ({ key: `d-${k}`, accountId: 'work', title: `Meeting ${k}`, start: iso('13:00'), end: iso('14:00'), canJoin: false, canOpen: true, isLive: false })),
  }));
  const r = render(
    <>
      <Ribbon kind="home" />
      <HoverTipLayer />
    </>,
  );
  await flush();
  expect([...r.container.querySelectorAll('.ev:not(.more)')].map((c) => c.textContent)).toEqual(['Meeting a', 'Meeting b']);
  const more = r.container.querySelector('.ev.more') as HTMLElement;
  expect(more.textContent).toBe('+2');
  fireEvent.mouseEnter(more);
  await flush(TIP_DELAY_MS);
  expect(document.querySelector('.hover-tip')!.textContent).toContain('2 more at this time');
  fireEvent.mouseLeave(more);
  fireEvent.click(more);
  const picks = [...document.querySelectorAll('.hover-tip.pinned .tip-pick')] as HTMLElement[];
  expect(picks.map((p) => p.textContent)).toEqual(['c', 'd'].map((k) => `Meeting ${k}, 1:00 to 2:00 PM, Work`));
  fireEvent.click(picks[0]);
  await flush();
  expect(opened).toEqual(['d-c']);
  expect(document.querySelector('.hover-tip')).toBeNull();
});

it('Home: folds all-day events into one "1 all day" chip at the row start that lists them on hover', async () => {
  mocks.set('wall2_meet_day', () => ({
    accounts: [{ id: 'work', label: 'Work', state: 'ok' }],
    events: [
      { key: 'all', accountId: 'work', title: 'Company offsite', start: '2026-11-11T08:00:00Z', end: '2026-11-12T08:00:00Z', canJoin: false, isLive: false },
      { key: 'd-1', accountId: 'work', title: 'Design review', start: iso('10:00'), end: iso('11:00'), canJoin: true, isLive: false },
    ],
  }));
  const r = render(
    <>
      <Ribbon kind="home" />
      <HoverTipLayer />
    </>,
  );
  await flush();
  const chip = r.container.querySelector('.ev.allday') as HTMLElement;
  expect(chip.textContent).toBe('1 all day');
  expect(chip.style.left).toBe(`${RX(6)}px`);
  // The timed event keeps the full lane.
  const review = [...r.container.querySelectorAll('.ev:not(.allday)')] as HTMLElement[];
  expect(review.map((e) => [e.textContent, e.className])).toEqual([['', 'ev now']]);
  fireEvent.mouseEnter(chip);
  await flush(TIP_DELAY_MS);
  expect(document.querySelector('.hover-tip')!.textContent).toContain('Company offsite, Work');
});

it('marks the ribbon late after 9 PM, so the agent bars and focus line dim', async () => {
  mocks.set('wall2_meet_day', () => day);
  const early = render(<Ribbon kind="work" now={() => t('20:30')} />);
  await flush();
  expect(early.container.querySelector('.rib')!.className).toBe('rib');
  early.unmount();
  const late = render(<Ribbon kind="work" now={() => t('21:15')} />);
  await flush();
  expect(late.container.querySelector('.rib')!.className).toBe('rib late');
});

it('a chip with an Outlook category takes its tone, names the category on hover and in its label, and a livestream or an uncategorised event does not', async () => {
  mocks.set('wall2_meet_day', () => ({
    accounts: [{ id: 'work', label: 'Work', state: 'ok' }],
    events: [
      { key: 'd-0', accountId: 'work', title: 'Planning', start: iso('13:00'), end: iso('14:00'), canJoin: false, canOpen: false, isLive: false, category: { name: 'Sample blue', tone: 'preset7' } },
      { key: 'd-1', accountId: 'work', title: 'Lunch', start: iso('14:30'), end: iso('15:30'), canJoin: false, canOpen: false, isLive: false },
      { key: 'd-2', accountId: 'work', title: 'Livestream: build', start: iso('16:00'), end: iso('17:00'), canJoin: false, canOpen: false, isLive: true, category: { name: 'Sample red', tone: 'preset0' } },
      { key: 'd-3', accountId: 'work', title: 'Odd', start: iso('18:00'), end: iso('19:00'), canJoin: false, canOpen: false, isLive: false, category: { name: 'Free text', tone: '#ff0000' } },
    ],
  }));
  const r = render(
    <>
      <Ribbon kind="work" />
      <HoverTipLayer />
    </>,
  );
  await flush();
  const [a, b, c, d] = [...r.container.querySelectorAll('.ev')] as HTMLElement[];
  expect(a.getAttribute('data-tone')).toBe('preset7');
  expect(a.style.getPropertyValue('--tone-fill')).toMatch(/^rgba\(/);
  expect(a.style.getPropertyValue('--tone-text')).toMatch(/^rgba\(/);
  expect(a.getAttribute('aria-label')).toContain('Category: Sample blue');
  expect(b.getAttribute('data-tone')).toBeNull();
  expect(b.getAttribute('aria-label')).not.toContain('Category');
  // The livestream stays pink; a token that is not one of the 25 is ignored.
  expect(c.getAttribute('data-tone')).toBeNull();
  expect(d.getAttribute('data-tone')).toBeNull();
  fireEvent.mouseEnter(a);
  await flush(TIP_DELAY_MS);
  expect(document.querySelector('.hover-tip')!.textContent).toBe('Planning1:00 to 2:00 PM, WorkCategory: Sample blue');
});

it('fades the end of a title that does not fit, and leaves a title that fits alone', async () => {
  mocks.set('wall2_meet_day', () => day);
  const sw = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.textContent === 'AE sync' ? 200 : 50;
  });
  const cw = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(100);
  try {
    const r = render(<Ribbon kind="work" />);
    await flush();
    const titles = [...r.container.querySelectorAll('.ev .ev-t')];
    expect(titles.map((t) => [t.textContent, t.hasAttribute('data-cut')])).toEqual([
      ['AE sync', true],
      ['Livestream: Fabric Apps', false],
    ]);
  } finally {
    sw.mockRestore();
    cw.mockRestore();
  }
});

it('measures a title again when its width changes', async () => {
  mocks.set('wall2_meet_day', () => day);
  const callbacks: ResizeObserverCallback[] = [];
  const realRO = globalThis.ResizeObserver;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: ResizeObserverCallback) {
        callbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  let box = 100;
  const sw = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(150);
  const cw = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => box);
  const rects = vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  const fire = (width: number) => {
    act(() => callbacks.forEach((cb) => cb([{ contentRect: { width } }] as unknown as ResizeObserverEntry[], {} as ResizeObserver)));
  };
  try {
    const r = render(<Ribbon kind="work" />);
    await flush();
    const title = () => r.container.querySelector('.ev .ev-t')!;
    expect(title().hasAttribute('data-cut')).toBe(true);
    box = 200;
    fire(200);
    expect(title().hasAttribute('data-cut')).toBe(false);
    box = 100;
    fire(100);
    expect(title().hasAttribute('data-cut')).toBe(true);
  } finally {
    sw.mockRestore();
    cw.mockRestore();
    rects.mockRestore();
    vi.stubGlobal('ResizeObserver', realRO);
  }
});

it('a title beside its chip keeps the chip\'s now, live and tone colour, and the emptied chip still carries the title', async () => {
  mocks.set('wall2_meet_day', () => ({
    accounts: [{ id: 'work', label: 'Work', state: 'ok' }],
    events: [
      { key: 'a', accountId: 'work', title: 'Design review of everything', start: iso('10:00'), end: iso('10:45'), canJoin: false, canOpen: false, isLive: false },
      { key: 'b', accountId: 'work', title: 'Livestream: Fabric Apps', start: iso('13:00'), end: iso('13:40'), canJoin: false, canOpen: false, isLive: true },
      { key: 'c', accountId: 'work', title: 'Planning session with the whole team', start: iso('16:00'), end: iso('16:40'), canJoin: false, canOpen: false, isLive: false, category: { name: 'Sample blue', tone: 'preset7' } },
    ],
  }));
  const r = render(<Ribbon kind="work" />);
  await flush();
  const side = [...r.container.querySelectorAll('.ev-side')] as HTMLElement[];
  const byText = (t: string) => side.find((e) => e.textContent === t)!;
  expect(byText('Design review of everything').classList.contains('now')).toBe(true);
  expect(byText('Livestream: Fabric Apps').classList.contains('live')).toBe(true);
  const toned = byText('Planning session with the whole team');
  expect(toned.getAttribute('data-tone')).toBe('preset7');
  expect(toned.style.getPropertyValue('--tone-text')).not.toBe('');
  // Sized to its text: no fixed width to cut it.
  for (const e of side) {
    expect(e.style.width).toBe('');
    expect(e.getAttribute('aria-hidden')).toBe('true');
  }
  for (const c of [...r.container.querySelectorAll('.ev')] as HTMLElement[]) {
    expect(c.textContent).toBe('');
    expect(c.getAttribute('role')).toBe('img');
    expect(c.getAttribute('aria-label')).toMatch(/^(Design review of everything|Livestream: Fabric Apps|Planning session with the whole team), /);
  }
});

it('writes a short livestream\'s long title beside its chip with the chip\'s own classes, live included', async () => {
  mocks.set('wall2_meet_day', () => ({
    accounts: [{ id: 'work', label: 'Work', state: 'ok' }],
    events: [
      { key: 'd-l0', accountId: 'work', title: 'Livestream: weekly build', start: iso('12:00'), end: iso('12:20'), canJoin: false, canOpen: true, isLive: true },
      { key: 'd-l1', accountId: 'work', title: 'Livestream: Q and A about the new release', start: iso('15:00'), end: iso('15:20'), canJoin: false, canOpen: true, isLive: true, category: { name: 'Sample shows', tone: 'preset4' } },
    ],
  }));
  const r = render(<Ribbon kind="work" />);
  await flush();
  const sides = [...r.container.querySelectorAll('.ev-side')] as HTMLElement[];
  expect(sides.map((e) => e.textContent)).toEqual(['Livestream: weekly build', 'Livestream: Q and A about the new release']);
  for (const side of sides) {
    const chip = side.nextElementSibling as HTMLElement;
    expect(chip.classList.contains('live')).toBe(true);
    expect(side.classList.contains('live')).toBe(true);
    // A livestream keeps its pink even with a category: no tone on the label.
    expect(side.hasAttribute('data-tone')).toBe(false);
  }
});

it('writes a narrow chip\'s title beside it in full: no fixed width, no ellipsis class, and the chip keeps the name for assistive tech', async () => {
  const title = 'Quick sync about the quarterly planning numbers';
  mocks.set('wall2_meet_day', () => ({
    accounts: [{ id: 'work', label: 'Work', state: 'ok' }],
    events: [{ key: 'd-q0', accountId: 'work', title, start: iso('12:00'), end: iso('12:15'), canJoin: false, canOpen: false, isLive: false }],
  }));
  const r = render(<Ribbon kind="work" />);
  await flush();
  const side = r.container.querySelector('.ev-side') as HTMLElement;
  expect(side.textContent).toBe(title);
  expect(side.classList.contains('spill')).toBe(true);
  expect(side.style.width).toBe('');
  const chip = side.nextElementSibling as HTMLElement;
  expect(parseFloat(side.style.left)).toBe(parseFloat(chip.style.left) + parseFloat(chip.style.width) + 6);
  expect(chip.getAttribute('role')).toBe('img');
  expect(chip.getAttribute('aria-label')).toMatch(new RegExp(`^${title}, `));
});

it('a narrow chip whose title does not fit beside it shows nothing written, and keeps the title in its name and its hover', async () => {
  const title = 'A planning session with a title far too long for the gap before the next chip';
  mocks.set('wall2_meet_day', () => ({
    accounts: [{ id: 'work', label: 'Work', state: 'ok' }],
    events: [
      { key: 'd-n9', accountId: 'work', title: 'Workshop', start: iso('11:00'), end: iso('14:00'), canJoin: false, canOpen: false, isLive: false },
      { key: 'd-n0', accountId: 'work', title, start: iso('12:00'), end: iso('12:15'), canJoin: false, canOpen: false, isLive: false },
      { key: 'd-n1', accountId: 'work', title: 'Next', start: iso('12:25'), end: iso('13:30'), canJoin: false, canOpen: false, isLive: false },
    ],
  }));
  const r = render(
    <>
      <Ribbon kind="home" />
      <HoverTipLayer />
    </>,
  );
  await flush();
  expect(r.container.querySelector('.ev-side')).toBeNull();
  const chip = [...r.container.querySelectorAll('.ev')].find((e) => (e.getAttribute('aria-label') ?? '').startsWith(title)) as HTMLElement;
  expect(chip.textContent).toBe('');
  fireEvent.mouseEnter(chip);
  await flush(TIP_DELAY_MS);
  expect(document.querySelector('.hover-tip')!.textContent).toContain(title);
});

it('names every meeting the same way on Work and Home: inside when it fits, beside over empty track, else faded in the chip', async () => {
  const long = 'Farewell for the platform team with a long name';
  mocks.set('wall2_meet_day', () => ({
    accounts: [{ id: 'work', label: 'Work', state: 'ok' }],
    events: [
      { key: 'd-f0', accountId: 'work', title: long, start: iso('12:00'), end: iso('12:30'), canJoin: false, canOpen: false, isLive: false },
      { key: 'd-f1', accountId: 'work', title: 'Sync', start: iso('12:40'), end: iso('13:40'), canJoin: false, canOpen: false, isLive: false },
      { key: 'd-f2', accountId: 'work', title: `${long} again`, start: iso('14:00'), end: iso('14:30'), canJoin: false, canOpen: false, isLive: false },
    ],
  }));
  for (const kind of ['work', 'home'] as const) {
    const r = render(<Ribbon kind={kind} />);
    await flush();
    const chipOf = (title: string) => [...r.container.querySelectorAll<HTMLElement>('.ev')].find((e) => (e.getAttribute('aria-label') ?? '').startsWith(`${title}, `))!;
    expect([...r.container.querySelectorAll('.ev-side')].map((e) => e.textContent)).toEqual([`${long} again`]);
    expect(chipOf(long).textContent).toBe(long);
    expect(chipOf('Sync').textContent).toBe('Sync');
    expect(chipOf(`${long} again`).textContent).toBe('');
    // Nothing is written off the chip row.
    expect(r.container.querySelector('.ev-row')).toBeNull();
    r.unmount();
  }
});
