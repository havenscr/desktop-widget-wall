import { useState } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useHoverHold } from './useHoverHold';

function Probe({ enabled = true, openMs = 0, closeMs = 1500, focusOpens = false }: { enabled?: boolean; openMs?: number; closeMs?: number; focusOpens?: boolean }) {
  const h = useHoverHold(null, { openMs, closeMs, enabled, focusOpens });
  return (
    <div data-testid="z" data-on={h.active ? 'y' : 'n'} {...h.handlers}>
      <button type="button">b</button>
    </div>
  );
}
function Opener({ enabled = true, openMs = 0, closeMs = 1500 }: { enabled?: boolean; openMs?: number; closeMs?: number }) {
  const h = useHoverHold(null, { openMs, closeMs, enabled });
  return (
    <div data-testid="z" data-on={h.active ? 'y' : 'n'} {...h.handlers}>
      <button type="button" data-testid="open" onClick={h.open}>
        open
      </button>
    </div>
  );
}
function Boxed() {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const h = useHoverHold(el, { openMs: 0, closeMs: 1500, enabled: true });
  return (
    <div ref={setEl} data-testid="z" data-on={h.active ? 'y' : 'n'} {...h.handlers}>
      <button type="button">tab</button>
    </div>
  );
}
function Held({ held }: { held: boolean }) {
  const h = useHoverHold(null, { openMs: 0, closeMs: 1500, enabled: true, held });
  return (
    <div data-testid="z" data-on={h.active ? 'y' : 'n'} {...h.handlers}>
      <button type="button" data-testid="open" onClick={h.open}>
        open
      </button>
    </div>
  );
}
const on = (r: ReturnType<typeof render>) => r.getByTestId('z').getAttribute('data-on');
const flush = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useHoverHold', () => {
  it('shows at once on pointer enter and hides closeMs after it leaves', async () => {
    const r = render(<Probe />);
    expect(on(r)).toBe('n');
    fireEvent.pointerEnter(r.getByTestId('z'));
    expect(on(r)).toBe('y');
    fireEvent.pointerLeave(r.getByTestId('z'));
    await flush(1400);
    expect(on(r)).toBe('y');
    await flush(150);
    expect(on(r)).toBe('n');
  });
  it('coming back inside cancels the hide', async () => {
    const r = render(<Probe />);
    fireEvent.pointerEnter(r.getByTestId('z'));
    fireEvent.pointerLeave(r.getByTestId('z'));
    await flush(1000);
    fireEvent.pointerEnter(r.getByTestId('z'));
    await flush(2000);
    expect(on(r)).toBe('y');
  });
  it('with focusOpens, keyboard focus shows it at once even when openMs is long, and pointer hover still waits', async () => {
    const r = render(<Probe openMs={750} focusOpens />);
    fireEvent.pointerEnter(r.getByTestId('z'));
    await flush(700);
    expect(on(r)).toBe('n');
    await flush(100);
    expect(on(r)).toBe('y');
    fireEvent.pointerLeave(r.getByTestId('z'));
    await flush(2000);
    expect(on(r)).toBe('n');
    await act(async () => r.getByRole('button').focus());
    expect(on(r)).toBe('y');
  });
  it('without focusOpens, keyboard focus does not show it', async () => {
    const r = render(<Probe openMs={750} />);
    await act(async () => r.getByRole('button').focus());
    await flush(2000);
    expect(on(r)).toBe('n');
  });
  it('waits openMs when asked to', async () => {
    const r = render(<Probe openMs={750} />);
    fireEvent.pointerEnter(r.getByTestId('z'));
    await flush(700);
    expect(on(r)).toBe('n');
    await flush(100);
    expect(on(r)).toBe('y');
  });
  it('stays off and clears when disabled', async () => {
    const r = render(<Probe />);
    fireEvent.pointerEnter(r.getByTestId('z'));
    r.rerender(<Probe enabled={false} />);
    expect(on(r)).toBe('n');
  });
  it('a mouse click leaves focus on a button inside, and the layer still hides after the pointer leaves', async () => {
    const real = Element.prototype.matches;
    // A mouse click's focus is not :focus-visible.
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, q: string) {
      return q === ':focus-visible' ? false : real.call(this, q);
    });
    const r = render(<Boxed />);
    fireEvent.pointerEnter(r.getByTestId('z'));
    const b = r.getByText('tab');
    act(() => b.focus());
    expect(document.activeElement).toBe(b);
    fireEvent.pointerLeave(r.getByTestId('z'));
    await flush(1600);
    expect(on(r)).toBe('n');
    vi.restoreAllMocks();
  });
  it('keyboard focus inside still holds it open after the pointer leaves', async () => {
    const real = Element.prototype.matches;
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, q: string) {
      return q === ':focus-visible' ? true : real.call(this, q);
    });
    const r = render(<Boxed />);
    fireEvent.pointerEnter(r.getByTestId('z'));
    act(() => r.getByText('tab').focus());
    fireEvent.pointerLeave(r.getByTestId('z'));
    await flush(3000);
    expect(on(r)).toBe('y');
    vi.restoreAllMocks();
  });
  it('held keeps it on with the pointer away (a wait already running is dropped), and lets go closeMs after the hold ends', async () => {
    const r = render(<Held held={false} />);
    fireEvent.click(r.getByTestId('open'));
    expect(on(r)).toBe('y');
    // open() with the pointer away started the wait to close; the hold arriving next drops it.
    r.rerender(<Held held />);
    await flush(5000);
    expect(on(r)).toBe('y');
    r.rerender(<Held held={false} />);
    await flush(1400);
    expect(on(r)).toBe('y');
    await flush(150);
    expect(on(r)).toBe('n');
  });
  it('open() is a no-op while disabled', async () => {
    const r = render(<Opener enabled={false} />);
    fireEvent.click(r.getByTestId('open'));
    await flush(3000);
    expect(on(r)).toBe('n');
  });
  it('open() turns it on and the close is armed once the pointer is outside', async () => {
    const r = render(<Opener />);
    fireEvent.click(r.getByTestId('open'));
    expect(on(r)).toBe('y');
    await flush(1400);
    expect(on(r)).toBe('y');
    await flush(150);
    expect(on(r)).toBe('n');
  });
  it('open() while the pointer is inside holds it until the pointer leaves, then closes closeMs later', async () => {
    const r = render(<Opener />);
    fireEvent.pointerEnter(r.getByTestId('z'));
    fireEvent.click(r.getByTestId('open'));
    await flush(5000);
    expect(on(r)).toBe('y');
    fireEvent.pointerLeave(r.getByTestId('z'));
    await flush(1600);
    expect(on(r)).toBe('n');
  });
  it('open() while the open timer is pending cancels the wait and shows it now, without a second show later', async () => {
    const r = render(<Opener openMs={750} />);
    fireEvent.pointerEnter(r.getByTestId('z'));
    await flush(300);
    expect(on(r)).toBe('n');
    fireEvent.click(r.getByTestId('open'));
    expect(on(r)).toBe('y');
    // Pointer still inside: stays on past the old timer and is not re-armed to close.
    await flush(3000);
    expect(on(r)).toBe('y');
  });
});
