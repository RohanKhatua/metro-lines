import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { City } from '../types.ts';
import { nearestStation, planTrip } from './route.ts';

const city = JSON.parse(readFileSync('data/bengaluru.json', 'utf8')) as City;
const MAJESTIC = 'nadaprabhu-kempegowda-station-majestic';

describe('planTrip', () => {
  it('plans a direct trip with its direction and an estimate', () => {
    const t = planTrip(city, 'baiyappanahalli', 'cubbon-park')!;
    expect(t.legs).toHaveLength(1);
    expect(t.legs[0]).toMatchObject({ line: 'purple', toward: 'Challaghatta', from: 0, to: 6 });
    expect(t.stops.map((s) => s.id).slice(-2)).toEqual(['mahatma-gandhi-road', 'cubbon-park']);
    expect(t.seconds / 60).toBeGreaterThan(12);
    expect(t.seconds / 60).toBeLessThan(16);
  });

  it('names the other terminus in the other direction', () => {
    expect(planTrip(city, 'cubbon-park', 'baiyappanahalli')!.legs[0].toward).toBe('Whitefield (Kadugodi)');
  });

  it('changes lines, counting each station once', () => {
    const t = planTrip(city, 'whitefield-kadugodi', 'delta-electronics-bommasandra')!;
    expect(t.legs.map((l) => l.line)).toEqual(['purple', 'green', 'yellow']);
    expect(t.stops[t.legs[0].to].id).toBe(MAJESTIC);
    expect(t.legs[1].from).toBe(t.legs[0].to);
    expect(t.stops[t.legs[0].to].changeS).toBe(300);
    expect(new Set(t.stops.map((s) => s.id)).size).toBe(t.stops.length);
  });

  it('finds a joined-up trip between every pair, equally long both ways', () => {
    const ids = city.stations.map((s) => s.id);
    for (const a of ids) {
      for (const b of ids) {
        if (a >= b) continue;
        const t = planTrip(city, a, b)!;
        const back = planTrip(city, b, a)!;
        expect(t.stops[0].id).toBe(a);
        expect(t.stops.at(-1)!.id).toBe(b);
        expect(t.legs[0].from).toBe(0);
        expect(t.legs.at(-1)!.to).toBe(t.stops.length - 1);
        for (let i = 1; i < t.legs.length; i++) expect(t.legs[i].from).toBe(t.legs[i - 1].to);
        for (let i = 1; i < t.stops.length; i++) expect(t.stops[i].s).toBeGreaterThan(t.stops[i - 1].s);
        expect(back.seconds).toBeCloseTo(t.seconds, 5);
      }
    }
  });

  it('has no trip to the same or an unknown station', () => {
    expect(planTrip(city, 'trinity', 'trinity')).toBeNull();
    expect(planTrip(city, 'trinity', 'atlantis')).toBeNull();
    expect(planTrip(city, '', 'trinity')).toBeNull();
  });
});

it('finds the nearest station', () => {
  const s = city.stations.find((x) => x.id === 'trinity')!;
  const n = nearestStation(city, s.lat + 0.001, s.lon);
  expect(n.id).toBe('trinity');
  expect(n.metres).toBeGreaterThan(90);
  expect(n.metres).toBeLessThan(130);
});
