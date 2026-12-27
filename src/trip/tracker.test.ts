import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { City } from '../types.ts';
import { planTrip, type Trip } from './route.ts';
import { bookings, type Nudge, reached, type Ride, type RideEvent, secondsLeft, startRide, step } from './tracker.ts';

const city = JSON.parse(readFileSync('data/bengaluru.json', 'utf8')) as City;
const trip = (a: string, b: string) => planTrip(city, a, b)!;
const direct = trip('baiyappanahalli', 'cubbon-park'); // 0 … 6, warns at 5 (Mahatma Gandhi Road)
const T0 = 1_800_000_000_000;
const sec = (s: number) => T0 + s * 1000;

/** The point `at` along a trip: 3.4 is 40% of the way from stop 3 to stop 4. */
function point(t: Trip, at: number) {
  const i = Math.min(Math.floor(at), t.stops.length - 2);
  const [a, b, f] = [t.stops[i], t.stops[i + 1], at - i];
  return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
}
const reading = (t: Trip, at: number, s: number, more: Partial<RideEvent> = {}) =>
  ({ type: 'reading', now: sec(s), time: sec(s), accuracy: 15, ...point(t, at), ...more }) as RideEvent;
const tick = (s: number): RideEvent => ({ type: 'tick', now: sec(s) });

function play(ride: Ride, events: RideEvent[]) {
  const fired: (Nudge & { when: number })[] = [];
  for (const e of events) {
    const r = step(ride, e);
    ride = r.ride;
    fired.push(...r.fire.map((n) => ({ ...n, when: (e.now - T0) / 1000 })));
  }
  return { ride, fired };
}
/** Where a train on schedule is after `s` seconds. */
function onTime(t: Trip, s: number) {
  for (let i = 0; i + 1 < t.stops.length; i++) {
    const leave = t.stops[i].s + t.stops[i].changeS;
    if (s <= leave) return i;
    if (s < t.stops[i + 1].s) return i + (s - leave) / (t.stops[i + 1].s - leave);
  }
  return t.stops.length - 1;
}
const signal = (t: Trip, from: number, to: number, every = 10) =>
  Array.from({ length: Math.floor((to - from) / every) + 1 }, (_, i) => reading(t, onTime(t, from + i * every), from + i * every));
const ticks = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => tick(from + i));
const left = (t: Trip) => play(startRide(t, T0), [{ type: 'depart', now: T0 }]).ride;

describe('a ride with a clean signal', () => {
  it('leaves by itself, nudges once one stop early, and arrives', () => {
    const { ride, fired } = play(startRide(direct, T0), signal(direct, 0, direct.seconds + 10));
    expect(ride.status).toBe('arrived');
    expect(fired).toHaveLength(1);
    expect(fired[0]).toMatchObject({ stop: 6, title: 'Next stop: Cubbon Park', estimated: false });
    expect(fired[0].when).toBeGreaterThan(direct.stops[4].s);
    expect(fired[0].when).toBeLessThanOrEqual(direct.stops[5].s + 10);
    expect(reached(ride)).toEqual(direct.stops.map((s) => s.id));
  });

  it('nudges for each change, naming the next train', () => {
    const t = trip('indiranagar', 'delta-electronics-bommasandra');
    const { ride, fired } = play(startRide(t, T0), signal(t, 0, t.seconds + 10));
    expect(ride.status).toBe('arrived');
    expect(fired.map((n) => n.stop)).toEqual(t.legs.map((l) => l.to));
    expect(fired[0].body).toContain('Change to the Green Line toward Silk Institute');
    expect(fired[1].body).toContain('Change to the Yellow Line toward Delta Electronics Bommasandra');
  });
});

describe('leaving', () => {
  it('books nothing and moves nowhere until the train leaves', () => {
    const { ride, fired } = play(startRide(direct, T0), ticks(0, 900));
    expect(ride).toMatchObject({ status: 'waiting', at: 0 });
    expect(fired).toEqual([]);
    expect(bookings(ride, sec(900))).toEqual([]);
    expect(reached(ride)).toEqual([]);
  });

  it('is not triggered by walking', () => {
    const walk = Array.from({ length: 60 }, (_, i) => reading(direct, i * 0.01, i * 10));
    expect(play(startRide(direct, T0), walk).ride.status).toBe('waiting');
  });

  it('is still seen after a long wait on the platform', () => {
    const wait = Array.from({ length: 60 }, (_, i) => reading(direct, 0, i * 10));
    const go = signal(direct, 0, 100).map((e) => ({ ...e, now: e.now + 600_000, time: e.now + 600_000 }) as RideEvent);
    expect(play(startRide(direct, T0), [...wait, ...go]).ride.status).toBe('riding');
  });
});

describe('without a signal', () => {
  it('nudges on time from the estimate and says so', () => {
    const { ride, fired } = play(left(direct), ticks(1, Math.ceil(direct.seconds) + 60));
    expect(fired).toHaveLength(1);
    expect(fired[0].estimated).toBe(true);
    expect(Math.abs(fired[0].when - direct.stops[5].s)).toBeLessThan(2);
    expect(ride).toMatchObject({ status: 'riding', source: 'estimated', at: 6 });
    expect(reached(ride)).toEqual(['baiyappanahalli']);
  });

  it('books the same nudge at the same moment', () => {
    const [b, ...rest] = bookings(left(direct), T0);
    expect(rest).toEqual([]);
    expect(b.stop).toBe(6);
    expect(Math.abs(b.at - sec(direct.stops[5].s))).toBeLessThan(1000);
  });

  it('moves the booking when the train runs late', () => {
    const { ride } = play(left(direct), [reading(direct, 2, direct.stops[2].s + 120)]);
    const now = direct.stops[2].s + 120;
    expect(bookings(ride, sec(now))[0].at).toBeCloseTo(sec(direct.stops[5].s + 120), -3);
  });

  it('keeps the booking right while waiting at a change', () => {
    const t = trip('cubbon-park', 'mantri-square-sampige-road');
    const change = t.legs[0].to;
    const at = t.stops[change].s;
    const wait = Array.from({ length: 25 }, (_, i) => reading(t, change, at + i * 10));
    const { ride } = play(left(t), [...signal(t, 10, at), ...wait]);
    const next = bookings(ride, sec(at + 240)).find((n) => n.stop === change + 1)!;
    expect(next.at).toBeLessThanOrEqual(sec(at + 320));
  });

  it('corrects itself when the signal returns, and nudges again if it was early', () => {
    const due = Math.ceil(direct.stops[5].s) + 5;
    const a = play(left(direct), ticks(1, due));
    expect(a.fired).toHaveLength(1);
    const b = play(a.ride, [reading(direct, 3, due + 1), reading(direct, 3, due + 8)]);
    expect(b.ride).toMatchObject({ at: 3, source: 'gps' });
    expect(bookings(b.ride, sec(due + 8))).toHaveLength(1);
    const c = play(b.ride, [reading(direct, 4, due + 130), reading(direct, 5, due + 260)]);
    expect(c.fired).toHaveLength(1);
    expect(c.fired[0].estimated).toBe(false);
  });

  it('stays quiet when the signal returns just after an on-time nudge', () => {
    const due = Math.ceil(direct.stops[5].s) + 1;
    const a = play(left(direct), ticks(1, due));
    const b = play(a.ride, [reading(direct, 4.9, due + 2), reading(direct, 5, due + 12), reading(direct, 5.5, due + 60)]);
    expect([...a.fired, ...b.fired]).toHaveLength(1);
  });
});

describe('bad readings', () => {
  const mid = () => play(left(direct), signal(direct, 10, 200)).ride;

  it('ignores one stray reading but believes two that agree', () => {
    const before = mid();
    const one = play(before, [reading(direct, 5.5, 205)]);
    expect(one.ride.at).toBeCloseTo(before.at, 5);
    expect(one.fired).toEqual([]);
    const back = play(one.ride, [reading(direct, onTime(direct, 215), 215)]);
    expect(back.ride.at).toBeLessThan(3);
    const two = play(one.ride, [reading(direct, 5.6, 215)]);
    expect(two.ride.at).toBeGreaterThanOrEqual(5);
    expect(two.fired).toHaveLength(1);
  });

  it('ignores old and vague readings', () => {
    const before = mid();
    const { ride } = play(before, [reading(direct, 3, 230, { time: sec(150) }), reading(direct, 3, 231, { accuracy: 900 })]);
    expect(ride.at).toBe(before.at);
  });

  it('does not twitch backwards', () => {
    const before = mid();
    expect(play(before, [reading(direct, before.at - 0.1, 205)]).ride.at).toBeGreaterThanOrEqual(before.at);
  });

  it('says so after staying away from the route', () => {
    const away = (s: number) => reading(direct, 2, s, { lat: 13.2, lon: 77.4 } as Partial<RideEvent>);
    expect(play(mid(), [away(210), away(220)]).ride.offRoute).toBe(false);
    const off = play(mid(), [away(210), away(240), away(275)]).ride;
    expect(off.offRoute).toBe(true);
    expect(play(off, [reading(direct, onTime(direct, 285), 285)]).ride.offRoute).toBe(false);
  });
});

describe('"I\'m at…"', () => {
  it('moves the ride, either way, and arms the nudge again', () => {
    const a = play(left(direct), [{ type: 'confirm', now: sec(60), stop: 5 }]);
    expect(a.fired).toHaveLength(1);
    expect(a.fired[0].estimated).toBe(false);
    const b = play(a.ride, [{ type: 'confirm', now: sec(70), stop: 2 }]);
    expect(b.ride).toMatchObject({ at: 2, source: 'confirmed', status: 'riding' });
    expect(bookings(b.ride, sec(70))).toHaveLength(1);
    expect(play(b.ride, [{ type: 'confirm', now: sec(200), stop: 6 }]).ride.status).toBe('arrived');
  });

  it('starts a ride that was still waiting', () => {
    const { ride } = play(startRide(direct, T0), [{ type: 'confirm', now: sec(5), stop: 2 }]);
    expect(ride).toMatchObject({ status: 'riding', at: 2 });
  });
});

it('nudges for a one-stop leg on leaving, not while waiting to board', () => {
  const t = trip('cubbon-park', 'mantri-square-sampige-road');
  const change = t.legs[0].to;
  expect(t.legs[1].to).toBe(change + 1);
  const a = play(left(t), [{ type: 'confirm', now: sec(400), stop: change }, ...ticks(401, 690)]);
  expect(a.fired.map((n) => n.stop)).toEqual([change]);
  const b = play(a.ride, ticks(691, 720));
  expect(b.fired.map((n) => n.stop)).toEqual([change + 1]);
});

it('still speaks up when the warning point was missed', () => {
  const { fired } = play(left(direct), [{ type: 'confirm', now: sec(700), stop: 6 }]);
  expect(fired[0].title).toBe('This is your stop: Cubbon Park');
});

it('counts down, and gives up an hour after the expected arrival', () => {
  const r = left(direct);
  expect(secondsLeft(r, sec(60))).toBeCloseTo(direct.seconds - 60, 0);
  expect(play(r, [tick(direct.seconds + 3500)]).ride.status).toBe('riding');
  expect(play(r, [tick(direct.seconds + 3700)]).ride.status).toBe('ended');
  expect(step(r, { type: 'end', now: sec(5) }).ride.status).toBe('ended');
});
