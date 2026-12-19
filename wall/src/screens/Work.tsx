import { useContext } from 'react';
import { createPortal } from 'react-dom';
import { CentreSlot } from '../agents/CentreSlot';
import { TaskCard } from '../tasks/TaskCard';
import { useWeather } from '../weather/useWeather';
import { WeatherLine } from '../weather/WeatherCard';
import { Keys } from '../work/Keys';
import { LeftWing } from '../work/LeftWing';
import { PinnedRow } from '../work/PinnedRow';
import { useConnected } from '../settings/connections';
import { ClockSlot } from './Frame';

/**
 * The Work tab on the concept's zones (`f_work`): the left wing under the clock, the
 * centre slot, and the next three tasks on the right. One weather read feeds the line
 * after the date and the centre card.
 */
export function Work() {
  const weather = useWeather();
  const slot = useContext(ClockSlot);
  const tasks = useConnected('tasks');
  return (
    <section className="work zones" data-place="work" aria-label="Work">
      {slot && createPortal(<WeatherLine state={weather} />, slot)}
      <LeftWing />
      <CentreSlot weather={weather} />
      <div className="wing wr right-wing">
        {tasks && <TaskCard />}
        <div className="deck">
          <PinnedRow />
          <Keys />
        </div>
      </div>
    </section>
  );
}
