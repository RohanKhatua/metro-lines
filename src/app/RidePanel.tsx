import { platform } from '../platform/index.ts';
import { secondsLeft } from '../trip/tracker.ts';
import type { City } from '../types.ts';
import { aboutMinutes, count } from './time.ts';
import type { RideControls } from './useRide.ts';

const SOURCE = { gps: 'GPS', estimated: 'Estimated', confirmed: 'Confirmed by you' };

type Props = { city: City; controls: RideControls; onReplan: () => void };

export function RidePanel({ city, controls, onReplan }: Props) {
  const { ride, now, location, nudgesAllowed, send, close } = controls;
  if (!ride) return null;
  const { trip, status, at } = ride;
  const last = trip.stops.length - 1;
  const dest = trip.stops[last];
  const leg = trip.legs.find((l) => at < l.to) ?? trip.legs[trip.legs.length - 1];
  const colour = city.lines.find((l) => l.id === leg.line)?.colour;

  if (status === 'arrived' || status === 'ended') {
    return (
      <div className="ride">
        <h2>{status === 'arrived' ? `You’re at ${dest.name}` : 'Ride ended'}</h2>
        <div className="actions">
          <button className="primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    );
  }

  const confirm = (
    <select
      value=""
      aria-label="Say which station you’re at"
      onChange={(e) => send({ type: 'confirm', stop: Number(e.target.value) })}
    >
      <option value="" disabled>
        I’m at…
      </option>
      {trip.stops.map((s, i) => (
        <option key={s.id} value={i}>
          {s.name}
        </option>
      ))}
    </select>
  );
  const noLocation =
    location === 'denied'
      ? 'Location is turned off, so this ride runs on estimates. Use “I’m at…” to correct it.'
      : location === 'unavailable'
        ? 'No location signal here.'
        : '';

  return (
    <div className="ride">
      <p className="on">
        <i style={{ background: colour }} /> <b>{leg.lineName}</b> toward {leg.toward}
      </p>

      {status === 'waiting' ? (
        <>
          <h2>Waiting at {trip.stops[0].name}</h2>
          <p className="hint">
            {noLocation} Tap when your train leaves. {location === 'ok' ? 'If you forget, the ride starts once you’re seen moving.' : 'Until then, no nudge is set.'}
          </p>
          <div className="actions">
            <button className="primary" onClick={() => send({ type: 'depart' })}>
              Train has left
            </button>
            {confirm}
            <button className="quiet" onClick={() => send({ type: 'end' })}>
              End ride
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="next">
            <div>
              <span className="muted">{at >= last ? 'You should be at' : 'Next'}</span>
              <h2>{trip.stops[Math.min(last, Math.floor(at) + 1)].name}</h2>
            </div>
            <div>
              <span className="muted">{count(Math.max(0, last - Math.floor(at)), 'stop')} to go</span>
              <b>{at >= last ? 'Now' : aboutMinutes(secondsLeft(ride, now))}</b>
            </div>
          </div>
          <progress max={last} value={at} style={{ color: colour }} aria-label="Ride progress" />
          <p className="hint">
            <b>{SOURCE[ride.source]}</b> · to {dest.name}
            {noLocation && ` · ${noLocation}`}
          </p>
          {ride.offRoute && (
            <p className="warn" role="alert">
              You seem to be off this route.{' '}
              <button className="link" onClick={onReplan}>
                Plan again from the nearest station
              </button>
            </p>
          )}
          <div className="actions">
            {at >= last && (
              <button className="primary" onClick={() => send({ type: 'confirm', stop: last })}>
                I’m here
              </button>
            )}
            {confirm}
            <button className="quiet" onClick={() => send({ type: 'end' })}>
              End ride
            </button>
          </div>
        </>
      )}
      {platform.kind === 'web' && <p className="hint">Keep this page open and the screen on to be nudged.</p>}
      {!nudgesAllowed && <p className="warn">Notifications are off, so you won’t be nudged with the phone locked.</p>}
    </div>
  );
}
