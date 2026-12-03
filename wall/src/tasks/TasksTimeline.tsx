import { useEffect, useState } from 'react';
import { usePlaceStore } from '../state/places';
import { useHoverHold } from '../ui/useHoverHold';
import { DayLayer } from '../unwind/work/UnwindTimeline';

/** The pointer at the bottom edge brings the short calendar up after this wait, and it goes this long after the pointer leaves. */
export const EDGE_OPEN_MS = 150;
export const EDGE_CLOSE_MS = 500;

/**
 * The Tasks tab's day line: Unwind's thin line at rest, and the short calendar sliding up over the foot of the frame while the
 * pointer is at the bottom edge (or on the calendar). A click on the line or the calendar goes to the Work tab; nothing opens full screen.
 * `onShown` tells the frame, so the line fades while the calendar is up (as on Unwind).
 */
export function TasksTimeline({ onShown }: { onShown?: (shown: boolean) => void }) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const { active, handlers } = useHoverHold(el, { openMs: EDGE_OPEN_MS, closeMs: EDGE_CLOSE_MS, enabled: true, focusOpens: true });
  useEffect(() => {
    onShown?.(active);
    return () => onShown?.(false);
  }, [active, onShown]);
  const toWork = () => usePlaceStore.getState().setActive('work');
  return (
    <div className="t-day" data-testid="t-day" ref={setEl} {...handlers}>
      <button type="button" className="t-edge" aria-label="Open Work" onClick={toWork} />
      <DayLayer
        shown={active}
        slide
        cover={
          <button type="button" className="t-cover" aria-label="Open Work" onClick={toWork} />
        }
      />
    </div>
  );
}
