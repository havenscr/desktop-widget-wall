import { IconMessageSparkle } from '@tabler/icons-react';
import { useEffect, useRef } from 'react';
import { useOnAirLive } from '../onair/useOnAirLiveReport';
import { usePlaceStore } from '../state/places';
import { AskChat } from './AskChat';
import { useAskStore } from './store';

/**
 * The chat on any tab but Meet: a panel the size of Meet's Today card at the right edge, opened by the rail's Ask key.
 * Escape or the key closes it, and so do another tab and On Air going live (unknown counts as live). No meeting key goes:
 * the box uses the meeting in progress, if any.
 */
export function AskOverlay() {
  const open = useAskStore((s) => s.overlay);
  const setOverlay = useAskStore((s) => s.setOverlay);
  const active = usePlaceStore((s) => s.active);
  const onAir = useOnAirLive();
  const shown = open && active !== 'meet' && !onAir;

  // Another tab or On Air live closes it, so it never comes back by itself.
  const place = useRef(active);
  useEffect(() => {
    if (place.current !== active) {
      place.current = active;
      setOverlay(false);
    }
  }, [active, setOverlay]);
  useEffect(() => {
    if (onAir && open) setOverlay(false);
  }, [onAir, open, setOverlay]);

  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // This Escape is the panel's: it must not also leave fullscreen (src/ui/fullscreen.ts listens on window).
      e.preventDefault();
      e.stopPropagation();
      setOverlay(false);
      document.querySelector<HTMLButtonElement>('.rail .rb-ask')?.focus();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [shown, setOverlay]);

  if (!shown) return null;
  return (
    <section className="panel ask-overlay" aria-label="Ask">
      <AskChat
        meetingKey={null}
        head={
          <span className="ask-title">
            <IconMessageSparkle size={26} stroke={1.8} aria-hidden="true" />
            Ask
          </span>
        }
      />
    </section>
  );
}
