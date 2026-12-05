import { describe, expect, it } from 'vitest';
import type { CityConfig } from './cities.ts';
import { cleanName, dedupePaths, isSubPath, isUnbuilt, lineNameFromRoute, normalizeCity, normalizeColour, type OsmElement } from './normalize.ts';

describe('names and colours', () => {
  it('normalizes colour tags', () => {
    expect(normalizeColour('#E542DE')).toBe('#e542de');
    expect(normalizeColour('f00')).toBeNull();
    expect(normalizeColour('#f00')).toBe('#ff0000');
    expect(normalizeColour('yellow')).toMatch(/^#[0-9a-f]{6}$/);
    expect(normalizeColour('not a colour')).toBeNull();
  });

  it('strips line qualifiers so one station gets one name', () => {
    expect(cleanName('Majestic (Purple Line)')).toBe('Majestic');
    expect(cleanName('Metro Center (Red)')).toBe('Metro Center');
    expect(cleanName("L'Enfant Plaza (Blue/Orange/Silver)")).toBe("L'Enfant Plaza");
    expect(cleanName('Dhoby Ghaut (NSL)')).toBe('Dhoby Ghaut');
    expect(cleanName('Dahisar (East) [Line 2]')).toBe('Dahisar (East)');
    expect(cleanName('Andheri (West)')).toBe('Andheri (West)');
    expect(cleanName('Indiranagar Metro Station', '\\s*(metro station)$')).toBe('Indiranagar');
  });

  it('drops direction from route names', () => {
    expect(lineNameFromRoute('Purple Line (Whitefield → Challaghatta)')).toBe('Purple Line');
    expect(lineNameFromRoute('Metro M1: Vanløse => Vestamager')).toBe('Metro M1');
    expect(lineNameFromRoute('Cityringen (clockwise)')).toBe('Cityringen');
  });

  it('spots routes that are not built yet', () => {
    expect(isUnbuilt({ name: 'Line 3: Madhavaram → SIPCOT (u/c)' })).toBe(true);
    expect(isUnbuilt({ name: 'Line 1', state: 'proposed' })).toBe(true);
    expect(isUnbuilt({ name: 'Line 1' })).toBe(false);
  });
});

describe('paths', () => {
  it('treats reverses, short turns and skipped stops as the same path', () => {
    expect(isSubPath(['c', 'b'], ['a', 'b', 'c', 'd'])).toBe(true);
    expect(isSubPath(['a', 'c', 'd'], ['a', 'b', 'c', 'd'])).toBe(true);
    expect(isSubPath(['a', 'd'], ['a', 'b', 'c', 'd', 'e'], 1)).toBe(false);
    expect(dedupePaths([['a', 'b', 'c'], ['c', 'b', 'a'], ['b', 'c'], ['b', 'x']])).toEqual([['a', 'b', 'c'], ['b', 'x']]);
  });
});

describe('normalizeCity', () => {
  const config: CityConfig = {
    id: 't',
    city: 'Test',
    network: 'Test',
    bbox: [0, 0, 1, 1],
    routes: ['subway'],
    networkMatch: 'Test Metro',
  };
  const node = (id: number, lat: number, lon: number, name?: string): OsmElement => ({
    type: 'node',
    id,
    lat,
    lon,
    tags: name ? { name, public_transport: 'stop_position' } : {},
  });
  const route = (id: number, ref: string, colour: string, stops: number[], extra: Record<string, string> = {}): OsmElement => ({
    type: 'relation',
    id,
    tags: { type: 'route', route: 'subway', network: 'Test Metro', ref, name: `${ref} Line (A → B)`, colour, ...extra },
    members: stops.map((ref) => ({ type: 'node' as const, ref, role: 'stop' })),
  });

  it('merges stops into stations and routes into lines', () => {
    const elements: OsmElement[] = [
      node(1, 0.1, 0.1, 'Alpha'),
      node(2, 0.1, 0.11, 'Bravo (Red Line)'),
      node(3, 0.1, 0.12, 'Charlie'),
      // Bravo again, on the other line, 100 m away.
      node(4, 0.1009, 0.11, 'Bravo (Blue Line)'),
      node(5, 0.11, 0.11, 'Delta'),
      // A platform in the same stop area as Delta, without a name.
      node(6, 0.1101, 0.1101),
      route(10, 'Red', '#ff0000', [1, 2, 3]),
      route(11, 'Red', '#ff0000', [3, 2, 1]),
      route(12, 'Blue', '#0000ff', [4, 5]),
      route(13, 'Blue', '#0000ff', [6, 4]),
      route(14, 'Green', '#00ff00', [1, 5], { name: 'Green Line (u/c)' }),
      { type: 'relation', id: 20, tags: { public_transport: 'stop_area', name: 'Delta' }, members: [{ type: 'node', ref: 5, role: 'stop' }, { type: 'node', ref: 6, role: 'platform' }] },
    ];
    const city = normalizeCity(elements, config, '2026-01-01T00:00:00Z');
    expect(city.stations.map((s) => s.name).sort()).toEqual(['Alpha', 'Bravo', 'Charlie', 'Delta']);
    expect(city.lines.map((l) => l.ref)).toEqual(['Blue', 'Red']);
    const red = city.lines.find((l) => l.ref === 'Red')!;
    expect(red.paths).toEqual([['alpha', 'bravo', 'charlie']]);
    expect(red.name).toBe('Red Line');
    const blue = city.lines.find((l) => l.ref === 'Blue')!;
    expect(blue.paths).toEqual([['bravo', 'delta']]);
  });
});
