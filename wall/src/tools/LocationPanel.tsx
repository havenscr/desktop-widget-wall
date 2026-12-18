import { IconMapPin, IconSearch } from '@tabler/icons-react';
import { choosePlace, usePlace } from '../settings/place';
import { hover } from './hover';
import { placeLabelOf, usePlaceSearch, type FoundPlace } from './placeSearch';
import { useRailStatus } from './store';

export const STARTING_LINE = 'Seattle, the starting place';
export const STARTING_NOTE = 'Until you pick a place, weather and the sky use Seattle, the city the mountains are drawn from.';
export const FOLLOW_NOTE = 'Weather, sunrise, sunset and the sky follow this place. Search sends only the words you type to Open-Meteo.';

/** The Location group: the saved place and a town search that picks a new one. */
export function LocationPanel() {
  const place = usePlace();
  const { query, status, results, setQuery, find, clear } = usePlaceSearch();
  const line = place.starting ? STARTING_LINE : place.label || 'Saved place';
  useRailStatus('location', line, 'none');
  const use = (p: FoundPlace) => {
    choosePlace({ latitude: p.latitude, longitude: p.longitude, label: placeLabelOf(p) });
    clear();
  };
  const busy = status === 'busy';
  return (
    <div className="tools-block tools-place" data-section="location">
      <div className="tools-head kl-top">
        <span className="tools-k sm">
          <IconMapPin size={16} aria-hidden="true" /> Location
        </span>
        <span className="tools-faint" {...hover(line)}>
          {line}
        </span>
      </div>
      <div className="dt-row">
        <input
          className="tools-input kl-field dt-field"
          placeholder="Town or city"
          aria-label="Town or city"
          autoComplete="off"
          spellCheck={false}
          maxLength={60}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void find()}
        />
        <button type="button" className="tools-btn kl-btn cy" disabled={busy} onClick={() => void find()}>
          <IconSearch size={16} aria-hidden="true" /> {busy ? 'Finding' : 'Find'}
        </button>
      </div>
      {status === 'done' && results.length > 0 && (
        <ul className="tools-list" aria-label="Places found" style={{ marginTop: 6 }}>
          {results.map((p, i) => {
            const where = [p.region, p.country].filter(Boolean).join(', ');
            return (
              <li key={`${p.latitude},${p.longitude},${i}`} className="tools-row tools-acct">
                <span className="tools-ico">
                  <IconMapPin size={20} aria-hidden="true" />
                </span>
                <span className="tools-name" {...hover(p.name)}>
                  {p.name}
                </span>
                <span className="tools-line" {...hover(where)}>
                  {where}
                </span>
                <button type="button" className={i === 0 ? 'tools-btn cy' : 'tools-btn'} aria-label={`Use ${p.name}, ${where}`} onClick={() => use(p)}>
                  Use
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {status === 'done' && results.length === 0 && (
        <div className="tools-note bad kl-note dt-note" role="status">
          No town found for those words. Try a bigger town nearby or another spelling.
        </div>
      )}
      {status === 'short' && (
        <div className="tools-note kl-note dt-note" role="status">
          Type at least two letters.
        </div>
      )}
      {status === 'failed' && (
        <div className="tools-note bad kl-note dt-note" role="alert">
          The search could not be read.{' '}
          <button type="button" className="tools-btn" onClick={() => void find()}>
            Retry
          </button>
        </div>
      )}
      <div className="tools-note kl-note dt-note">{place.starting ? STARTING_NOTE : FOLLOW_NOTE}</div>
    </div>
  );
}
