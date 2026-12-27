// Follows a ride along a planned trip. Pure: time, GPS readings and taps come
// in as events, and the new state and any nudges come out.
//
// Position is one number, `at`: 3.4 is 40% of the way from stop 3 to stop 4.
// `anchor` is the last position known from GPS or a tap; between those, `at`
// moves on by the trip's estimated times.

import { metresBetween, type Trip } from './route.ts';

export type Source = 'gps' | 'estimated' | 'confirmed';

export type Ride = {
  v: 1;
  trip: Trip;
  status: 'waiting' | 'riding' | 'arrived' | 'ended';
  at: number;
  source: Source;
  offRoute: boolean;
  /** Last known position, with the trip clock (s) and the real time (ms) there. */
  anchor: { at: number; s: number; t: number };
  /** Time of the last GPS reading that was used. */
  heard: number;
  /** While waiting: where the current stretch of movement began. */
  seen: { m: number; t: number } | null;
  /** A reading too far away to believe until another agrees. */
  held: { at: number; t: number } | null;
  misses: { count: number; since: number } | null;
  /** Stops already nudged for, and whether that was only on an estimate. */
  nudged: { stop: number; estimated: boolean }[];
};

export type Reading = { lat: number; lon: number; accuracy: number; time: number };

export type RideEvent =
  | { type: 'depart' | 'tick' | 'end'; now: number }
  | ({ type: 'reading'; now: number } & Reading)
  | { type: 'confirm'; now: number; stop: number };

export type Nudge = { id: number; stop: number; at: number; title: string; body: string; estimated: boolean };

const MAX_AGE = 30_000;
const MAX_ACCURACY = 150;
/** Stations are joined by straight lines, so real track can be well off them (m). */
const ON_ROUTE = 800;
/** Within this of a station counts as being at it (m). */
const AT_STATION = 200;
/** No metro train is faster (m/s); the slack covers GPS error (m). */
const TOP_SPEED = 25;
const SLACK = 200;
const JITTER = 300;
/** GPS readings hold for this long before the estimate takes over (ms). */
const FRESH = 45_000;
/** Leaving is this much progress (m) at this speed (m/s): faster than walking. */
const LEAVE_M = 250;
const LEAVE_SPEED = 4;
/** An estimated nudge this much too early (s) is worth repeating. */
const EARLY = 60;
const GIVE_UP = 3600;

export function startRide(trip: Trip, now: number): Ride {
  return {
    v: 1,
    trip,
    status: 'waiting',
    at: 0,
    source: 'estimated',
    offRoute: false,
    anchor: { at: 0, s: 0, t: now },
    heard: 0,
    seen: null,
    held: null,
    misses: null,
    nudged: [],
  };
}

/** Seconds and metres into the trip at a position. */
function along(trip: Trip, at: number): { s: number; m: number } {
  const i = Math.min(Math.floor(at), trip.stops.length - 1);
  const a = trip.stops[i];
  const b = trip.stops[i + 1];
  if (at === i || !b) return { s: a.s, m: a.m };
  const f = at - i;
  const leave = a.s + a.changeS;
  return { s: leave + (b.s - leave) * f, m: a.m + (b.m - a.m) * f };
}

/** The position after `s` seconds of the trip. */
function atSecond(trip: Trip, s: number): number {
  const { stops } = trip;
  for (let i = 0; i + 1 < stops.length; i++) {
    const leave = stops[i].s + stops[i].changeS;
    if (s <= leave) return i;
    if (s < stops[i + 1].s) return i + (s - leave) / (stops[i + 1].s - leave);
  }
  return stops.length - 1;
}

const clock = (ride: Ride, now: number) => ride.anchor.s + (now - ride.anchor.t) / 1000;

export function secondsLeft(ride: Ride, now: number): number {
  return Math.max(0, ride.trip.seconds - (ride.status === 'waiting' ? 0 : clock(ride, now)));
}

/** Stations the ride is known to have been through: never from an estimate. */
export function reached(ride: Ride): string[] {
  if (ride.status === 'waiting') return [];
  return ride.trip.stops.slice(0, Math.floor(ride.anchor.at) + 1).map((s) => s.id);
}

/** Places a reading on the route, or returns null if it is too far from it. */
function place(ride: Ride, p: { lat: number; lon: number }): number | null {
  const { stops } = ride.trip;
  const kx = 111320 * Math.cos((p.lat * Math.PI) / 180);
  const xy = (s: { lat: number; lon: number }) => ({ x: (s.lon - p.lon) * kx, y: (s.lat - p.lat) * 110574 });
  const found: { at: number; d: number }[] = [];
  for (let i = 0; i + 1 < stops.length; i++) {
    const a = xy(stops[i]);
    const b = xy(stops[i + 1]);
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const f = Math.min(1, Math.max(0, -(a.x * dx + a.y * dy) / (dx * dx + dy * dy)));
    found.push({ at: i + f, d: Math.hypot(a.x + dx * f, a.y + dy * f) });
  }
  const nearest = Math.min(...found.map((c) => c.d));
  if (nearest > ON_ROUTE) return null;
  // Where the route doubles back near a change, take the stretch we are on.
  const { at } = found
    .filter((c) => c.d <= nearest + 100)
    .reduce((a, b) => (Math.abs(b.at - ride.at) < Math.abs(a.at - ride.at) ? b : a));
  const station = Math.round(at);
  return metresBetween(stops[station], p) <= AT_STATION ? station : at;
}

/** Fixes the ride at a known position. */
function anchorAt(ride: Ride, at: number, now: number, source: Source): Ride {
  const last = ride.trip.stops.length - 1;
  let { s } = along(ride.trip, at);
  // Still at the same change: keep the wait so far, or the next nudge slips later with every reading.
  if (at === ride.anchor.at && ride.status === 'riding' && Number.isInteger(at)) {
    s = Math.min(s + ride.trip.stops[at].changeS, Math.max(s, clock(ride, now)));
  }
  return {
    ...ride,
    status: at >= last ? 'arrived' : 'riding',
    at,
    source,
    offRoute: false,
    anchor: { at, s, t: now },
    seen: null,
    held: null,
    misses: null,
  };
}

function read(ride: Ride, e: Reading & { now: number }): Ride {
  const { now } = e;
  if (now - e.time > MAX_AGE || e.accuracy > MAX_ACCURACY) return ride;
  const at = place(ride, e);
  if (at == null) {
    if (ride.status !== 'riding') return ride;
    const misses = { count: (ride.misses?.count ?? 0) + 1, since: ride.misses?.since ?? now };
    return { ...ride, misses, offRoute: misses.count >= 3 && now - misses.since >= 60_000 };
  }
  const { m } = along(ride.trip, at);

  if (ride.status === 'waiting') {
    const begin = { ...ride, seen: { m, t: now } };
    if (!ride.seen || m < ride.seen.m) return begin;
    const moved = m - ride.seen.m;
    const dt = (now - ride.seen.t) / 1000;
    if (moved < LEAVE_M) return ride;
    if (moved / dt < LEAVE_SPEED || moved > dt * TOP_SPEED + SLACK) return begin;
    return { ...anchorAt(ride, at, now, 'gps'), heard: now };
  }

  const from = along(ride.trip, ride.anchor.at).m;
  if (Math.abs(m - from) > ((now - ride.anchor.t) / 1000) * TOP_SPEED + SLACK) {
    const agrees = ride.held && Math.abs(ride.held.at - at) <= 1;
    if (!agrees) return { ...ride, held: { at, t: now } };
    if (now - ride.held!.t < 5000) return ride;
  } else if (ride.source === 'gps' && m < from && from - m < JITTER) {
    return { ...ride, heard: now, offRoute: false, misses: null, held: null };
  }
  return { ...anchorAt(ride, at, now, 'gps'), heard: now };
}

function move(ride: Ride, e: RideEvent): Ride {
  const { now } = e;
  switch (e.type) {
    case 'end':
      return { ...ride, status: 'ended' };
    case 'depart':
      return ride.status === 'waiting' ? anchorAt(ride, 0, now, 'confirmed') : ride;
    case 'confirm':
      return ride.status === 'waiting' && e.stop === 0 ? ride : anchorAt(ride, e.stop, now, 'confirmed');
    case 'reading':
      return read(ride, e);
    case 'tick': {
      const s = clock(ride, now);
      if (s > ride.trip.seconds + GIVE_UP) return { ...ride, status: 'ended' };
      if (ride.status === 'waiting') return ride;
      if (ride.source === 'gps' && now - ride.heard < FRESH) return ride;
      const source = ride.source === 'confirmed' && now - ride.anchor.t < FRESH ? 'confirmed' : 'estimated';
      return { ...ride, at: atSecond(ride.trip, s), source };
    }
  }
}

/** When to nudge for the end of each leg: one stop before, or on leaving if it is only one stop. */
function targets(trip: Trip) {
  return trip.legs.map((leg, i) => {
    const oneStop = leg.to - leg.from === 1;
    const before = trip.stops[leg.to - 1];
    return {
      stop: leg.to,
      next: trip.legs[i + 1],
      s: before.s + (oneStop ? before.changeS : 0),
      due: (at: number) => (oneStop ? at > leg.from : at >= leg.to - 1),
    };
  });
}

function nudge(ride: Ride, t: ReturnType<typeof targets>[number], at: number, estimated: boolean, here = false): Nudge {
  const { name } = ride.trip.stops[t.stop];
  const action = t.next
    ? `Change to the ${t.next.lineName} toward ${t.next.toward}.`
    : here
      ? 'Get off here.'
      : 'Get ready to get off.';
  return {
    id: 1000 + t.stop,
    stop: t.stop,
    at,
    title: `${here ? 'This is your stop' : 'Next stop'}: ${name}`,
    body: estimated ? `${action} Estimated from travel time.` : action,
    estimated,
  };
}

export function step(before: Ride, e: RideEvent): { ride: Ride; fire: Nudge[] } {
  if (before.status === 'arrived' || before.status === 'ended') return { ride: before, fire: [] };
  let ride = move(before, e);
  if (ride.status === 'waiting' || ride.status === 'ended') return { ride, fire: [] };

  const known = ride.at === ride.anchor.at;
  const all = targets(ride.trip);
  // A correction can show that a nudge came too early; let it happen again.
  if (known && ride.anchor.t === e.now) {
    const early = ride.nudged.filter((n) => {
      const t = all.find((x) => x.stop === n.stop)!;
      return !t.due(ride.at) && (n.estimated ? t.s - ride.anchor.s > EARLY : e.type === 'confirm');
    });
    if (early.length) ride = { ...ride, nudged: ride.nudged.filter((n) => !early.includes(n)) };
  }

  const fire: Nudge[] = [];
  const nudged = [...ride.nudged];
  for (const t of all) {
    if (!t.due(ride.at) || nudged.some((n) => n.stop === t.stop)) continue;
    nudged.push({ stop: t.stop, estimated: !known });
    // Already past a change: too late to be of use.
    if (ride.at > t.stop) continue;
    fire.push(nudge(ride, t, e.now, !known, ride.at === t.stop));
  }
  return { ride: fire.length || nudged.length !== ride.nudged.length ? { ...ride, nudged } : ride, fire };
}

/** Every nudge still to come, at its estimated time. */
export function bookings(ride: Ride, now: number): Nudge[] {
  if (ride.status !== 'riding') return [];
  return targets(ride.trip)
    .filter((t) => !ride.nudged.some((n) => n.stop === t.stop))
    .map((t) => nudge(ride, t, Math.max(now, now + (t.s - clock(ride, now)) * 1000), true));
}

/** Reads a saved ride, or null if there is none worth resuming. */
export function parseRide(raw: string | null): Ride | null {
  try {
    const r = JSON.parse(raw ?? '') as Ride | null;
    const ok =
      r?.v === 1 &&
      (r.status === 'waiting' || r.status === 'riding') &&
      r.trip.stops.length > 1 &&
      r.trip.legs.length > 0 &&
      [r.at, r.anchor.at, r.anchor.s, r.anchor.t].every(Number.isFinite) &&
      Array.isArray(r.nudged);
    return ok ? r : null;
  } catch {
    return null;
  }
}
