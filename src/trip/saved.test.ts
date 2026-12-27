import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { City } from '../types.ts';
import { parsePassport, progress, stamp } from './passport.ts';
import { planTrip } from './route.ts';
import { parseRide, startRide, step } from './tracker.ts';

const city = JSON.parse(readFileSync('data/bengaluru.json', 'utf8')) as City;
const trip = planTrip(city, 'baiyappanahalli', 'cubbon-park')!;

describe('a saved ride', () => {
  it('resumes where it was', () => {
    const { ride } = step(startRide(trip, 1000), { type: 'confirm', now: 2000, stop: 3 });
    expect(parseRide(JSON.stringify(ride))).toEqual(ride);
  });

  it('is dropped when finished, unreadable or from another version', () => {
    const ride = startRide(trip, 1000);
    for (const raw of [null, '', '{', 'null', '[]', '{"v":1}', JSON.stringify({ ...ride, v: 2 }), JSON.stringify({ ...ride, status: 'ended' }), JSON.stringify({ ...ride, trip: { stops: [] } })]) {
      expect(parseRide(raw)).toBeNull();
    }
  });
});

describe('the passport', () => {
  it('keeps the first date of each stamp', () => {
    const a = stamp({}, ['trinity'], '2026-12-27');
    const b = stamp(a, ['trinity', 'halasuru'], '2026-12-28');
    expect(b).toEqual({ trinity: '2026-12-27', halasuru: '2026-12-28' });
    expect(stamp(b, ['trinity'], '2026-12-29')).toBe(b);
  });

  it('counts each line, with an interchange on both', () => {
    const p = progress(city, stamp({}, ['nadaprabhu-kempegowda-station-majestic', 'trinity', 'atlantis'], '2026-12-27'));
    expect(p).toMatchObject({ done: 2, total: 88 });
    expect(p.lines.find((l) => l.id === 'purple')).toMatchObject({ done: 2, total: 37 });
    expect(p.lines.find((l) => l.id === 'green')).toMatchObject({ done: 1, total: 32 });
  });

  it('starts empty when unreadable', () => {
    for (const raw of [null, '{', '[]', '7', '{"v":2,"stamps":{}}', '{"v":1,"stamps":[]}']) expect(parsePassport(raw)).toEqual({});
    expect(parsePassport('{"v":1,"stamps":{"trinity":"2026-12-27","x":4}}')).toEqual({ trinity: '2026-12-27' });
  });
});
