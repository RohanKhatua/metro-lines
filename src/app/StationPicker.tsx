import { useEffect, useMemo, useRef, useState } from 'react';
import { platform } from '../platform/index.ts';
import type { LocationProblem } from '../platform/types.ts';
import { nearestStation } from '../trip/route.ts';
import type { City } from '../types.ts';
import { matchStations } from './search.ts';

type Props = { city: City; title: string; onPick: (id: string) => void; onClose: () => void };

/** A dialog to choose a station: search, or the nearest one. */
export function StationPicker({ city, title, onPick, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
    // Ready to type with a keyboard; on a phone, leave the list in view instead.
    if (matchMedia('(pointer: fine)').matches) ref.current?.querySelector('input')?.focus();
  }, []);

  const stations = useMemo(
    () =>
      city.stations
        .map((s) => ({ ...s, lines: city.lines.filter((l) => l.paths.some((p) => p.includes(s.id))) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [city],
  );
  const shown = query.trim() ? matchStations(stations, query) : stations;

  const nearest = async () => {
    setNote('Finding you…');
    try {
      const here = await platform.locateOnce();
      const { id, metres } = nearestStation(city, here.lat, here.lon);
      if (metres > 30_000) setNote(`You seem to be far from ${city.city}. Search for a station instead.`);
      else onPick(id);
    } catch (why) {
      setNote((why as LocationProblem) === 'denied' ? 'Location is turned off for this page. Search for a station instead.' : 'Couldn’t find your location. Search for a station instead.');
    }
  };

  return (
    <dialog ref={ref} className="picker" aria-label={title} onClose={onClose} onClick={(e) => e.target === ref.current && onClose()}>
      <div className="picker-body">
        <div className="card-head">
          <h2>{title}</h2>
          <button className="x" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <input
          type="search"
          placeholder="Search stations"
          aria-label="Search stations"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && query.trim() && shown[0] && onPick(shown[0].id)}
        />
        <button className="quiet" onClick={() => void nearest()}>
          Use the nearest station
        </button>
        <p className="hint" role="status">
          {note || (shown.length ? '' : 'No station matches that.')}
        </p>
        <ul className="stations">
          {shown.map((s) => (
            <li key={s.id}>
              <button onClick={() => onPick(s.id)}>
                <span className="dots">
                  {s.lines.map((l) => (
                    <i key={l.id} style={{ background: l.colour }} title={l.name} />
                  ))}
                </span>
                {s.name}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}
