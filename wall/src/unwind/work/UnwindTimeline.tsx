import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Ribbon } from '../../ribbon/Ribbon';
import { RibbonLine } from '../../ribbon/RibbonLine';
import { useDayFeed } from '../../ribbon/useDayEvents';
import { useVisible } from '../../ui/useVisible';
import { reviewNow } from '../../ui/reviewClock';
import { useWorkLayerStore } from './layerStore';

/** The fade out lasts this long. It is the one source: written to the layer as `--u-work-out` (unwind-work.css reads it) and used for the unmount wait. */
export const LAYER_FADE_OUT_MS = 400;

/** The ribbon's drawer or panel holds the layer up while it is open (the keys row has its own flag, `held`). */
const holdLayer = (open: boolean) => useWorkLayerStore.setState({ panel: open });

/**
 * A thin day line at rest along the foot of the frame, and the full Work timeline over it while `shown` is true. The layer
 * is `inert` and invisible while hidden, so a hidden chip never takes a click or a Tab, and the full ribbon (with its
 * polls) is mounted only while it shows and for the fade out. Unwind shows it with the pointer anywhere on the wall; the
 * Tasks tab slides it up (`slide`) from the bottom edge and puts `cover` over it, so a click goes to Work.
 */
export function DayLayer({ shown, slide = false, cover, onOverlay }: { shown: boolean; slide?: boolean; cover?: ReactNode; onOverlay?: (open: boolean) => void }) {
  const [mounted, setMounted] = useState(false);
  // One calendar read for the line and the full ribbon.
  const feed = useDayFeed(useVisible());
  useEffect(() => {
    if (shown) {
      setMounted(true);
      return;
    }
    const id = setTimeout(() => setMounted(false), LAYER_FADE_OUT_MS);
    return () => clearTimeout(id);
  }, [shown]);
  // A cover over the ribbon takes its clicks, so its chips are out of the Tab order too.
  const layerRef = useRef<HTMLDivElement>(null);
  const covered = cover !== undefined;
  useEffect(() => {
    const rib = layerRef.current?.querySelector(':scope > .rib');
    if (!rib) return;
    if (covered) rib.setAttribute('inert', '');
    else rib.removeAttribute('inert');
  }, [covered, mounted]);
  return (
    <>
      <RibbonLine feed={feed} now={reviewNow} />
      <div ref={layerRef} className={`u-work${slide ? ' slide' : ''}`} data-shown={shown ? '' : undefined} inert={!shown} data-testid="u-work" style={{ ['--u-work-out' as string]: `${LAYER_FADE_OUT_MS}ms` }}>
        {mounted ? <Ribbon kind="work" now={reviewNow} compact feed={feed} onOverlay={onOverlay} /> : null}
        {mounted ? cover : null}
      </div>
    </>
  );
}

/** Unwind's timeline: the day layer, up while the work layer is up. */
export function UnwindTimeline() {
  const shown = useWorkLayerStore((s) => s.shown);
  return <DayLayer shown={shown} onOverlay={holdLayer} />;
}
