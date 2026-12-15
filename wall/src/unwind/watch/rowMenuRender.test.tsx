import { Profiler } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RowMenu } from './RowMenu';
import type { SavedItem } from './saved';

const item = { kind: 'channel', id: 'channel_1', label: 'Channel 1' } as unknown as SavedItem;

afterEach(() => vi.unstubAllGlobals());

describe('the row menu while the card grows', () => {
  it('renders again only when its place changes, not on every observer tick', () => {
    const ticks: Array<() => void> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          ticks.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );
    const host = document.createElement('div');
    const anchor = document.createElement('div');
    host.appendChild(anchor);
    document.body.appendChild(host);
    let commits = 0;
    render(
      <Profiler id="m" onRender={() => (commits += 1)}>
        <RowMenu item={item} anchor={anchor} host={host} onEdit={() => {}} onEditTags={() => {}} onOpen={() => {}} onClose={() => {}} />
      </Profiler>,
    );
    const settled = commits;
    expect(ticks.length).toBeGreaterThan(0);
    for (let i = 0; i < 5; i += 1) act(() => ticks.forEach((t) => t()));
    // React may render once more to learn that a same-state update changes nothing; five ticks must not make five renders.
    expect(commits - settled).toBeLessThanOrEqual(1);
  });
});
