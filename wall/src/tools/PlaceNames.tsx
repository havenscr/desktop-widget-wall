import { IconHome } from '@tabler/icons-react';
import { useEffect, useState } from 'react';
import { cleanPlaceName, DEFAULT_SETTINGS } from '../settings/settings';
import { choosePlaceNames, usePlaceNames } from '../settings/placeNames';
import { hover } from './hover';

export const PLACE_NAMES_HELP = "The two words over the Home tab's moods. Empty: Home and Office.";
const BAD = 'A name is 1 to 24 characters';

/** Place names: the two words over the Home tab's moods (labels only; the choice and the lights are unchanged). */
export function PlaceNames() {
  const saved = usePlaceNames();
  const [home, setHome] = useState(saved.home);
  const [office, setOffice] = useState(saved.office);
  // Follow the store when the saved names change (this block or another writer), so Save never compares against stale fields.
  useEffect(() => {
    setHome(saved.home);
    setOffice(saved.office);
  }, [saved.home, saved.office]);
  // An empty field means the default; a filled one must be valid.
  const resolve = (v: string, def: string) => (v.trim() === '' ? def : cleanPlaceName(v));
  const h = resolve(home, DEFAULT_SETTINGS.placeNames.home);
  const o = resolve(office, DEFAULT_SETTINGS.placeNames.office);
  const ok = h !== null && o !== null;
  const same = ok && h === saved.home && o === saved.office;
  const save = () => {
    if (!ok || same) return;
    const next = choosePlaceNames({ home: h, office: o });
    setHome(next.home);
    setOffice(next.office);
  };
  const field = (label: string, value: string, set: (v: string) => void) => (
    <input
      className="tools-input kl-field dt-field"
      placeholder={label}
      aria-label={`${label} name`}
      aria-describedby="place-names-help"
      autoComplete="off"
      spellCheck={false}
      maxLength={40}
      value={value}
      onChange={(e) => set(e.target.value)}
      onKeyDown={(e) => e.key === 'Enter' && save()}
      {...hover(PLACE_NAMES_HELP)}
    />
  );
  return (
    <div className="tools-block" data-section="placenames">
      <div className="tools-head kl-top">
        <span className="tools-k sm">
          <IconHome size={16} aria-hidden="true" /> Place names
        </span>
        <span className="tools-faint">
          {saved.home} and {saved.office}
        </span>
      </div>
      <div className="dt-row">
        {field('Home', home, setHome)}
        {field('Office', office, setOffice)}
        <button type="button" className="tools-btn kl-btn cy" disabled={!ok || same} onClick={save}>
          Save
        </button>
      </div>
      <div id="place-names-help" className="tools-note kl-note dt-note">
        {PLACE_NAMES_HELP}
      </div>
      {!ok && (
        <div className="tools-note bad kl-note dt-note" role="alert">
          {BAD}
        </div>
      )}
    </div>
  );
}
