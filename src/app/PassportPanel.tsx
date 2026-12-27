import { type Passport, progress } from '../trip/passport.ts';
import type { City } from '../types.ts';

export function PassportPanel({ city, passport, onClose }: { city: City; passport: Passport; onClose: () => void }) {
  const p = progress(city, passport);
  const name = new Map(city.stations.map((s) => [s.id, s.name]));
  return (
    <div className="passport">
      <div className="card-head">
        <h2>
          Passport{' '}
          <span className="muted">
            {p.done} of {p.total} stations
          </span>
        </h2>
        <button className="x" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      <p className="hint">{p.done ? 'Stamped stations are filled in on the map.' : 'Ride through a station to stamp it.'} Saved on this device; Metro Lines never uploads it.</p>
      {city.lines.map((l, i) => (
        <details key={l.id}>
          <summary>
            <span>{l.name}</span>
            <progress max={p.lines[i].total} value={p.lines[i].done} style={{ color: l.colour }} aria-hidden="true" />
            <span className="muted">
              {p.lines[i].done}/{p.lines[i].total}
            </span>
          </summary>
          <ul className="stamps">
            {[...new Set(l.paths.flat())].map((id) => (
              <li key={id} className={id in passport ? 'on' : ''} style={{ borderColor: id in passport ? l.colour : undefined }} title={passport[id]}>
                {name.get(id)}
                {id in passport && <span className="sr"> (stamped)</span>}
              </li>
            ))}
          </ul>
        </details>
      ))}
    </div>
  );
}
