import { useCallback, useEffect, useRef, useState } from 'react';
import { platform } from '../platform/index.ts';
import type { LocationProblem } from '../platform/types.ts';
import type { Trip } from '../trip/route.ts';
import { bookings, type Nudge, parseRide, type Ride, type RideEvent, startRide, step } from '../trip/tracker.ts';

const KEY = 'metro-lines:ride';

export type RideControls = {
  ride: Ride | null;
  /** The clock the ride was last drawn for. */
  now: number;
  /** The latest nudge, until dismissed. */
  alert: Nudge | null;
  location: 'searching' | 'ok' | LocationProblem;
  nudgesAllowed: boolean;
  start: (trip: Trip) => void;
  send: (e: { type: 'depart' | 'end' } | { type: 'confirm'; stop: number }) => void;
  dismiss: () => void;
  /** Clears a finished ride. */
  close: () => void;
};

/** Runs the ride: feeds it time and location, saves it, and delivers its nudges. */
export function useRide(): RideControls {
  const [ride, setRide] = useState<Ride | null>(null);
  const current = useRef<Ride | null>(null);
  const [now, setNow] = useState(Date.now);
  const [alert, setAlert] = useState<Nudge | null>(null);
  const [location, setLocation] = useState<RideControls['location']>('searching');
  const [nudgesAllowed, setNudgesAllowed] = useState(true);

  const put = useCallback((next: Ride | null) => {
    const prev = current.current;
    current.current = next;
    setRide(next);
    // Ticks only move the estimate; what's saved and booked follows from the rest.
    if (prev && next && prev.anchor === next.anchor && prev.status === next.status && prev.nudged === next.nudged) return;
    const live = next?.status === 'waiting' || next?.status === 'riding';
    platform.save(KEY, live ? JSON.stringify(next) : null);
    platform.book(live ? bookings(next, Date.now()) : []);
  }, []);

  const apply = useCallback(
    (e: RideEvent) => {
      if (!current.current) return;
      const { ride: next, fire } = step(current.current, e);
      // Deliver before rebooking, so the platform still knows what was booked.
      for (const n of fire) platform.fire(n);
      if (fire.length) setAlert(fire[fire.length - 1]);
      put(next);
      setNow(e.now);
    },
    [put],
  );

  // Pick up a ride that a reload or a restart interrupted.
  useEffect(() => {
    void platform.load(KEY).then((raw) => {
      const saved = parseRide(raw);
      if (!saved || current.current) return;
      put(saved);
      apply({ type: 'tick', now: Date.now() });
      addEventListener('pointerdown', () => void platform.prepareNudges(), { once: true });
    });
  }, [put, apply]);

  const active = ride?.status === 'waiting' || ride?.status === 'riding';
  useEffect(() => {
    if (!active) return;
    const tick = () => apply({ type: 'tick', now: Date.now() });
    const id = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    const unwatch = platform.watch((r) => {
      setLocation('ok');
      apply({ type: 'reading', now: Date.now(), ...r });
    }, setLocation);
    platform.keepAwake(true);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
      unwatch();
      platform.keepAwake(false);
    };
  }, [active, apply]);

  const start = useCallback(
    async (trip: Trip) => {
      setAlert(null);
      setLocation('searching');
      // Finish this before the ride asks for location: Android drops a second permission request made during the first.
      setNudgesAllowed(await platform.prepareNudges().catch(() => false));
      setNow(Date.now());
      put(startRide(trip, Date.now()));
    },
    [put],
  );
  const send = useCallback<RideControls['send']>((e) => apply({ ...e, now: Date.now() }), [apply]);
  const dismiss = useCallback(() => setAlert(null), []);
  const close = useCallback(() => {
    setAlert(null);
    put(null);
  }, [put]);

  return { ride, now, alert, location, nudgesAllowed, start, send, dismiss, close };
}
