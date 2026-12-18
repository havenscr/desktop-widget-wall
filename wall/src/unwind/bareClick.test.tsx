import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mocks } from '../bridge/tauri';
import { resetYoutubeStatus } from './ytmusic/status';
import { resetWatch } from './watch/store';
import { resetWatchSearch, useWatchSearch } from './watch/searchStore';
import { WatchCard } from './watch/WatchCard';
import { LONG_PRESS_MS, useBareClick } from './bareClick';

vi.setConfig({ testTimeout: 20_000 });

const flush = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const press = (el: Element, type: 'pointerdown' | 'pointerup', x = 10, y = 10) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y });
  Object.assign(e, { pointerId: 1, isPrimary: true });
  act(() => void fireEvent(el, e));
};
const click = (el: Element) => {
  press(el, 'pointerdown');
  press(el, 'pointerup');
};

function Probe({ on, active = true }: { on: () => void; active?: boolean }) {
  const host = document.querySelector<HTMLElement>('#host');
  useBareClick(active, host, on);
  return null;
}

let page: HTMLElement;
let host: HTMLElement;
let hit: ReturnType<typeof vi.fn<() => void>>;
beforeEach(() => {
  vi.useFakeTimers();
  page = document.body.appendChild(document.createElement('div'));
  host = document.body.appendChild(document.createElement('div'));
  host.id = 'host';
  hit = vi.fn<() => void>();
});
afterEach(() => {
  cleanup();
  page.remove();
  host.remove();
  document.querySelectorAll('.w-rowmenu, button.pb').forEach((n) => n.remove());
  vi.useRealTimers();
});

describe('useBareClick', () => {
  it('a click on bare page calls back once; inside the host does not', () => {
    render(<Probe on={hit} />);
    click(host);
    expect(hit).not.toHaveBeenCalled();
    click(page);
    expect(hit).toHaveBeenCalledTimes(1);
  });

  it('inactive: never', () => {
    render(<Probe on={hit} active={false} />);
    click(page);
    expect(hit).not.toHaveBeenCalled();
  });

  it('a drag does not', () => {
    render(<Probe on={hit} />);
    press(page, 'pointerdown', 10, 10);
    press(page, 'pointerup', 40, 10);
    expect(hit).not.toHaveBeenCalled();
  });

  it('moving past the drag distance and back does not', () => {
    render(<Probe on={hit} />);
    press(page, 'pointerdown');
    const m = new MouseEvent('pointermove', { bubbles: true, clientX: 60, clientY: 10 });
    Object.assign(m, { pointerId: 1 });
    act(() => void fireEvent(page, m));
    press(page, 'pointerup');
    expect(hit).not.toHaveBeenCalled();
  });

  it('a menu that closes itself on its own document press handler still keeps the page', () => {
    render(<Probe on={hit} />);
    const menu = document.body.appendChild(document.createElement('div'));
    menu.className = 'mu-sortmenu ws-menu';
    menu.setAttribute('role', 'listbox');
    const closeSelf = () => menu.remove();
    document.addEventListener('pointerdown', closeSelf, true);
    click(page);
    document.removeEventListener('pointerdown', closeSelf, true);
    expect(menu.isConnected).toBe(false);
    expect(hit).not.toHaveBeenCalled();
  });

  it('a long press does not', async () => {
    render(<Probe on={hit} />);
    press(page, 'pointerdown');
    await flush(LONG_PRESS_MS + 100);
    press(page, 'pointerup');
    expect(hit).not.toHaveBeenCalled();
  });

  it('a context menu between press and release does not', () => {
    render(<Probe on={hit} />);
    press(page, 'pointerdown');
    act(() => void fireEvent.contextMenu(page));
    press(page, 'pointerup');
    expect(hit).not.toHaveBeenCalled();
  });

  it('with a menu open the first click only closes the menu', () => {
    render(<Probe on={hit} />);
    const menu = document.body.appendChild(document.createElement('div'));
    menu.className = 'w-rowmenu';
    menu.setAttribute('role', 'menu');
    click(page);
    expect(hit).not.toHaveBeenCalled();
    menu.remove();
    click(page);
    expect(hit).toHaveBeenCalledTimes(1);
  });

  it('a click on a button does not', () => {
    render(<Probe on={hit} />);
    const b = document.body.appendChild(document.createElement('button'));
    b.className = 'pb';
    b.setAttribute('role', 'tab');
    click(b);
    expect(hit).not.toHaveBeenCalled();
  });
});

describe('the Watch card', () => {
  beforeEach(() => {
    localStorage.clear();
    resetWatch();
    resetWatchSearch();
    resetYoutubeStatus();
    mocks.set('wall2_youtube_status', () => ({ setup: true, signedIn: true, reason: null, searchesLeft: 87 }));
    mocks.set('wall2_youtube_items', () => ({ items: [], next: null }));
    mocks.set('wall2_youtube_channel', () => ({ items: [], next: null }));
  });
  afterEach(() => {
    mocks.clear();
    resetWatchSearch();
    localStorage.clear();
  });

  it('a songs page and a channel page close to the resting list on a bare click, not on a click in the card', async () => {
    render(<WatchCard />);
    await flush();
    const songs = { kind: 'playlist' as const, id: 'PLabcdefghijklmnop', name: 'Mix', cover: null, count: null, from: 'list' as const, opener: null };
    act(() => useWatchSearch.setState({ songs }));
    await flush();
    click(document.querySelector('.w-card')!);
    expect(useWatchSearch.getState().songs).not.toBeNull();
    click(page);
    expect(useWatchSearch.getState().songs).toBeNull();
    act(() => useWatchSearch.setState({ page: { id: 'UCabcdefghijklmnopqrstuv', name: 'Chan', pic: null, from: 'list', opener: null } }));
    await flush();
    click(page);
    expect(useWatchSearch.getState().page).toBeNull();
  });

  it('a library songs page is left to the library', async () => {
    render(<WatchCard />);
    act(() => useWatchSearch.setState({ songs: { kind: 'playlist', id: 'PLabcdefghijklmnop', name: 'Mix', cover: null, count: null, from: 'library', opener: null } }));
    await flush();
    click(page);
    expect(useWatchSearch.getState().songs).not.toBeNull();
  });

  it('with a row menu open the first click closes only the menu and the page stays', async () => {
    render(<WatchCard />);
    act(() => useWatchSearch.setState({ songs: { kind: 'playlist', id: 'PLabcdefghijklmnop', name: 'Mix', cover: null, count: null, from: 'list', opener: null } }));
    await flush();
    const menu = document.body.appendChild(document.createElement('div'));
    menu.className = 'w-rowmenu';
    menu.setAttribute('role', 'menu');
    click(page);
    menu.remove();
    expect(useWatchSearch.getState().songs).not.toBeNull();
    click(page);
    expect(useWatchSearch.getState().songs).toBeNull();
  });
});
