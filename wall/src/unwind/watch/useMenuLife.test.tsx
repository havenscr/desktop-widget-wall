import { cleanup, fireEvent, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMenuLife } from './useMenuLife';

function Menu({ onClose }: { onClose: (restore: boolean) => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const onKeyDown = useMenuLife(ref, onClose, false, 'root');
  return (
    <div ref={ref} role="menu" onKeyDown={onKeyDown}>
      <button type="button">Row</button>
    </div>
  );
}

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-drawer-open');
});

describe('the menu life', () => {
  it('a press on an overlay shield never closes the menu, even after the shield closed the overlay', () => {
    const onClose = vi.fn();
    render(
      <>
        <Menu onClose={onClose} />
        <div className="drawer-scrim closing" data-testid="shield" />
        <p data-testid="page">Page</p>
      </>,
    );
    // The shield stays a moment after its first press closed the overlay; nothing behind is inert any more.
    document.documentElement.setAttribute('data-drawer-open', '');
    fireEvent.pointerDown(document.querySelector('[data-testid="shield"]')!);
    expect(onClose).not.toHaveBeenCalled();
    document.documentElement.removeAttribute('data-drawer-open');
    fireEvent.pointerDown(document.querySelector('[data-testid="page"]')!);
    expect(onClose).toHaveBeenCalledWith(false);
  });

  it('a menu behind an open overlay stays quiet on Escape and on presses; a live one closes', () => {
    const onClose = vi.fn();
    const { container } = render(<Menu onClose={onClose} />);
    document.documentElement.setAttribute('data-drawer-open', '');
    container.setAttribute('inert', '');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    fireEvent.pointerDown(document.body);
    expect(onClose).not.toHaveBeenCalled();
    container.removeAttribute('inert');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledWith(true);
  });
});
