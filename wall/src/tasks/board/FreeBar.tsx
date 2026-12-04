import { minutesText, type LaneId } from './model';

/** The words in the time bar card: free calendar time against the summed estimates of today's board tasks. */
export const freeText = (free: number, planned: number) => `${minutesText(free)} free, ${minutesText(planned)} on the board`;

/** The words once the working day is over. */
export const dayOverText = (planned: number) => `Day over, ${minutesText(planned)} on the board`;

/** The words while the calendar cannot be read. */
export const noCalendarText = (planned: number) => `Calendar not read, ${minutesText(planned)} on the board`;

/**
 * The time bar card: the free time as a line of words over a bar split by lane (Both, Urgent, Important, Neither), then a facts line
 * (due tomorrow, no estimate). The bar's full width is the free time, or the board's time when that is more (amber words) or when
 * `free` is null (`dayOver` says whether the working day is over; otherwise the calendar cannot be read). Counts are null until the board has been read.
 */
export function FreeBar({
  free,
  dayOver,
  lanes,
  facts,
}: {
  free: number | null;
  dayOver: boolean;
  lanes: readonly { id: LaneId; minutes: number }[];
  facts: { tomorrow: number; noEstimate: number } | null;
}) {
  const planned = lanes.reduce((sum, l) => sum + l.minutes, 0);
  const over = free !== null && planned > free;
  const total = Math.max(free ?? 0, planned);
  return (
    <div className={`tp-free${over ? ' over' : ''}`} role="group" aria-label="Free today">
      <span className="tp-free-txt">
        {free === null ? (
          <>
            {dayOver ? 'Day over, ' : 'Calendar not read, '}
            <b>{minutesText(planned)}</b> on the board
          </>
        ) : (
          <>
            <b>{minutesText(free)}</b> free, <b className="tp-free-plan">{minutesText(planned)}</b> on the board
          </>
        )}
      </span>
      <span className="tp-free-bar" aria-hidden="true">
        {lanes
          .filter((l) => l.minutes > 0)
          .map((l) => (
            <i key={l.id} data-lane={l.id} style={{ width: `${(l.minutes / total) * 100}%` }} />
          ))}
      </span>
      <span className="tp-free-facts">
        <span>
          <b>{facts === null ? '–' : facts.tomorrow}</b> due tomorrow
        </span>
        <span>
          <b>{facts === null ? '–' : facts.noEstimate}</b> with no estimate
        </span>
      </span>
    </div>
  );
}
