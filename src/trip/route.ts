// Plans a trip through a metro network: the quickest way between two
// stations, preferring fewer changes. Times are estimates from distance;
// there is no timetable in the data.

import type { City, CityStation } from '../types.ts';

type LatLon = { lat: number; lon: number };

export type Stop = {
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** Estimated arrival, in seconds after leaving the first station. */
  s: number;
  /** Metres travelled from the first station. */
  m: number;
  /** Seconds spent changing trains here; 0 when staying on. */
  changeS: number;
};

/** One train: `from` and `to` index the trip's stops. A change is one leg's `to` and the next one's `from`. */
export type Leg = { line: string; lineName: string; toward: string; from: number; to: number };

export type Trip = { from: string; to: string; stops: Stop[]; legs: Leg[]; seconds: number };

/** Track is longer than the straight line between stations. */
const CURVE = 1.1;
/** Average speed between stops, m/s. */
const SPEED = 11.5;
/** Time standing at a station, s. */
const DWELL = 25;
/** Cost of a change: the walk and an average wait, s. */
const CHANGE = 300;

export function metresBetween(a: LatLon, b: LatLon): number {
  const rad = Math.PI / 180;
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}

export function nearestStation(city: City, lat: number, lon: number): { id: string; metres: number } {
  let best = { id: '', metres: Infinity };
  for (const s of city.stations) {
    const metres = metresBetween({ lat, lon }, s);
    if (metres < best.metres) best = { id: s.id, metres };
  }
  return best;
}

/** Being on one path of a line, at stop `i`, heading up (1) or down (-1) the list. */
type State = { path: number; i: number; dir: 1 | -1; cost: number; prev: State | null };

export function planTrip(city: City, from: string, to: string): Trip | null {
  const stationOf = new Map(city.stations.map((s) => [s.id, s]));
  if (from === to || !stationOf.has(from) || !stationOf.has(to)) return null;

  const paths = city.lines.flatMap((line) => line.paths.map((ids) => ({ line, ids })));
  const at = new Map<string, { path: number; i: number }[]>();
  paths.forEach((p, path) => p.ids.forEach((id, i) => at.set(id, [...(at.get(id) ?? []), { path, i }])));
  const board = (id: string, cost: number, prev: State | null): State[] =>
    (at.get(id) ?? []).flatMap(({ path, i }) => ([1, -1] as const).map((dir) => ({ path, i, dir, cost, prev })));

  // Dijkstra; a couple of hundred states, so a plain list does.
  const open = board(from, 0, null);
  const done = new Set<string>();
  let end: State | null = null;
  while (open.length) {
    let min = 0;
    for (let k = 1; k < open.length; k++) if (open[k].cost < open[min].cost) min = k;
    const [cur] = open.splice(min, 1);
    const key = `${cur.path}:${cur.i}:${cur.dir}`;
    if (done.has(key)) continue;
    done.add(key);
    const { ids } = paths[cur.path];
    if (ids[cur.i] === to) {
      end = cur;
      break;
    }
    const next = cur.i + cur.dir;
    if (next >= 0 && next < ids.length) {
      const d = metresBetween(stationOf.get(ids[cur.i])!, stationOf.get(ids[next])!) * CURVE;
      open.push({ ...cur, i: next, cost: cur.cost + d / SPEED + DWELL, prev: cur });
    }
    if (cur.prev) open.push(...board(ids[cur.i], cur.cost + CHANGE, cur).filter((s) => s.path !== cur.path));
  }
  if (!end) return null;

  const states: State[] = [];
  for (let s: State | null = end; s; s = s.prev) states.unshift(s);

  const stops: Stop[] = [];
  const legs: Leg[] = [];
  states.forEach((s, k) => {
    const { line, ids } = paths[s.path];
    const station: CityStation = stationOf.get(ids[s.i])!;
    const prev = states[k - 1];
    if (prev && prev.path === s.path) {
      const last = stops[stops.length - 1];
      stops.push({ ...pick(station), s: s.cost, m: last.m + metresBetween(last, station) * CURVE, changeS: 0 });
      legs[legs.length - 1].to = stops.length - 1;
      return;
    }
    if (prev) stops[stops.length - 1].changeS = CHANGE;
    else stops.push({ ...pick(station), s: 0, m: 0, changeS: 0 });
    const terminus = stationOf.get(s.dir === 1 ? ids[ids.length - 1] : ids[0])!;
    legs.push({ line: line.id, lineName: line.name, toward: terminus.name, from: stops.length - 1, to: stops.length - 1 });
  });
  return { from, to, stops, legs, seconds: end.cost };
}

const pick = ({ id, name, lat, lon }: CityStation) => ({ id, name, lat, lon });
