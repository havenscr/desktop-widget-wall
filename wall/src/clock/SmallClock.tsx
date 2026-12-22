import { tip } from '../ui/HoverTip';
import { formatClock } from './format';

/** The time now in one small line, for the pages that hide the frame clock (Meet and On Air). It keeps no timer: the page gives it the moment it already has. */
export function SmallClock({ now }: { now: number }) {
  const clock = formatClock(new Date(now));
  return (
    <span className="meet-time" {...tip('The time now')}>
      {clock.time}
      <small>{clock.meridiem}</small>
    </span>
  );
}
