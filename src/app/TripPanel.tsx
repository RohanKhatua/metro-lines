import { useState } from 'react';
import { platform } from '../platform/index.ts';
import type { Trip } from '../trip/route.ts';
import type { City } from '../types.ts';
import { StationPicker } from './StationPicker.tsx';
import { aboutMinutes, count } from './time.ts';

export type Ends = { from: string | null; to: string | null };

type Props = { city: City; ends: Ends; trip: Trip | null; onEnds: (e: Ends) => void; onStart: (t: Trip) => void };

export function TripPanel({ city, ends, trip, onEnds, onStart }: Props) {
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const name = (id: string | null) => city.stations.find((s) => s.id === id)?.name;
  const colour = (line: string) => city.lines.find((l) => l.id === line)?.colour;

  return (
    <div className="trip">
      <div className="ends">
        <button className="end" onClick={() => setPicking('from')}>
          <span>From</span> <b className={ends.from ? '' : 'empty'}>{name(ends.from) ?? 'Choose a station'}</b>
        </button>
        <button className="end" onClick={() => setPicking('to')}>
          <span>To</span> <b className={ends.to ? '' : 'empty'}>{name(ends.to) ?? 'Choose a station'}</b>
        </button>
        <button className="swap" onClick={() => onEnds({ from: ends.to, to: ends.from })} disabled={!ends.from && !ends.to} aria-label="Swap from and to">
          ⇅
        </button>
      </div>
      {ends.from && ends.from === ends.to && <p className="hint">Those are the same station. Choose another one.</p>}

      {trip && (
        <>
          <p className="sum">
            <b>{aboutMinutes(trip.seconds)}</b>, excluding waiting · {count(trip.stops.length - 1, 'stop')} · {count(trip.legs.length - 1, 'change')}
          </p>
          <ol className="legs">
            {trip.legs.map((leg) => {
              const between = trip.stops.slice(leg.from + 1, leg.to);
              return (
                <li key={leg.from} style={{ borderColor: colour(leg.line) }}>
                  <p>
                    <b>{leg.lineName}</b> toward {leg.toward}
                  </p>
                  {between.length > 0 && (
                    <details>
                      <summary>{count(leg.to - leg.from, 'stop')}</summary>
                      {between.map((s) => s.name).join(', ')}
                    </details>
                  )}
                  <p>
                    {leg === trip.legs[trip.legs.length - 1] ? 'Get off at' : 'Change at'} <b>{trip.stops[leg.to].name}</b>
                  </p>
                </li>
              );
            })}
          </ol>
          <div className="actions">
            <button className="primary" onClick={() => onStart(trip)}>
              Start ride
            </button>
            <button className="quiet" onClick={() => onEnds({ from: null, to: null })}>
              Clear
            </button>
          </div>
          <p className="hint">
            Uses your location to follow the train and nudge you one stop early. It never leaves your device.
            {platform.kind === 'web' && ' Keep this page open: a browser can’t nudge you with the phone locked.'}
          </p>
        </>
      )}

      {picking && (
        <StationPicker
          city={city}
          title={picking === 'from' ? 'From' : 'To'}
          onClose={() => setPicking(null)}
          onPick={(id) => {
            onEnds({ ...ends, [picking]: id });
            setPicking(null);
          }}
        />
      )}
    </div>
  );
}
