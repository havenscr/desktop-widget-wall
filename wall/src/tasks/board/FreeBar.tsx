import { minutesText } from './model';

/** The words under the bar: free calendar time against the summed estimates of today's board tasks. */
export const freeText = (free: number, planned: number) => `${minutesText(free)} free, ${minutesText(planned)} on the board`;

/**
 * "Free today" as a thin bar: the fill is the board's estimated time as a share of the free time, full (and amber) when the
 * board needs more than the day has. Hidden by the parent while the calendar cannot be read.
 */
export function FreeBar({ free, planned }: { free: number; planned: number }) {
  const over = planned > free;
  const share = free <= 0 ? (planned > 0 ? 1 : 0) : Math.min(1, planned / free);
  return (
    <div className={`tp-free${over ? ' over' : ''}`} role="group" aria-label="Free today">
      <span className="tp-free-txt">{freeText(free, planned)}</span>
      <span className="tp-free-bar" aria-hidden="true">
        <i style={{ width: `${Math.round(share * 100)}%` }} />
      </span>
    </div>
  );
}
