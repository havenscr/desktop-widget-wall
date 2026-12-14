import { PinArtSquare } from './PinArt';
import { displayPins, usePins } from './pins';
import { useWatchStore } from './store';

/**
 * The three places a pin can go, as menu rows: a title naming what is pinned, then Pin 1, 2 and 3, each with its art and
 * name or "Empty". Shared by the library menu and the Watch list row menu; the menu around it adds the `u-lib-chooser` class.
 */
export function PinPlaceRows({ name, onPick }: { name: string; onPick: (index: number) => void }) {
  const places = usePins((s) => s.places);
  const saved = useWatchStore((s) => s.saved);
  const shown = displayPins(places, saved);
  return (
    <>
      <div className="u-pin-menu-title" title={name}>
        Pin {name} in place of
      </div>
      {shown.map((s, i) => (
        <button key={i} type="button" role="menuitem" onClick={() => onPick(i)}>
          <span className="u-lib-chooser-label">Pin {i + 1}</span>
          {s ? <PinArtSquare shown={s} badge={false} /> : <i className="u-lib-empty" aria-hidden="true" />}
          <span>{s ? s.name : 'Empty'}</span>
        </button>
      ))}
    </>
  );
}
