import { createContext, useState, type ReactNode } from 'react';
import { TasksTimeline } from '../tasks/TasksTimeline';
import { Clock } from '../clock/Clock';
import { Ribbon, type RibbonKind } from '../ribbon/Ribbon';
import type { PlaceId } from '../state/places';
import { reviewDate, reviewNow } from '../ui/reviewClock';
import { WatchStageLayer } from '../unwind/watch/StageLayer';
import { UnwindTimeline } from '../unwind/work/UnwindTimeline';
import { useWorkLayerStore } from '../unwind/work/layerStore';
import { useWorkLayer } from '../unwind/work/useWorkLayer';

/**
 * The end of the clock's date line, for a place to fill through a portal (Work puts the
 * weather there). Null until the line has mounted.
 */
export const ClockSlot = createContext<HTMLElement | null>(null);

/** Work, Home, Meet, On Air and Shelf carry the day ribbon. Unwind (it has Tomorrow instead), Zen and Tasks (a thin line, the short calendar at the bottom edge) do not. */
export function ribbonKind(place: PlaceId): RibbonKind | null {
  if (place === 'home') return 'home';
  if (place === 'work' || place === 'meet' || place === 'onair' || place === 'shelf') return 'work';
  return null;
}

/**
 * The concept frame inside the shell: the top band with the clock and the place's
 * panels, the empty band over the horizon, and the ribbon. One tree for every place, so
 * the clock and ribbon stay mounted when the place changes.
 */
export function Frame({ place, children }: { place: PlaceId; children: ReactNode }) {
  const kind = ribbonKind(place);
  // Tasks keeps the ribbon's rows (its lanes are the same height) but shows only the thin line, with the short calendar at the bottom edge.
  const tasks = place === 'tasks';
  const [tasksUp, setTasksUp] = useState(false);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const layer = useWorkLayer(place);
  // Unwind's row lifts above the timeline while the layer is up (unwind-work.css).
  const lifted = (useWorkLayerStore((s) => s.shown) && place === 'unwind') || (tasks && tasksUp);
  return (
    <div className={kind || tasks ? 'main' : 'main tall'} data-place={place} data-work-shown={lifted ? '' : undefined} ref={layer.setEl} {...layer.handlers}>
      <div className="top">
        <Clock now={reviewDate}>
          <span className="clk-slot" ref={setSlot} />
        </Clock>
        {/* The video's layer: mounted once for every place, so a video plays on when he leaves Unwind. */}
        <WatchStageLayer />
        <ClockSlot.Provider value={slot}>{children}</ClockSlot.Provider>
      </div>
      {(kind || tasks) && <div className="band" aria-hidden="true" />}
      {kind && <Ribbon kind={kind} now={reviewNow} />}
      {place === 'unwind' && <UnwindTimeline />}
      {tasks && <TasksTimeline onShown={setTasksUp} />}
    </div>
  );
}
