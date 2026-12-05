// Turns a raw Overpass response (route relations, their stop members and the
// stop areas around them) into the compact City format the app draws.

import type { City, CityLine, CityStation } from '../src/types.ts';
import type { CityConfig } from './cities.ts';

export type OsmElement = {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
  members?: { type: 'node' | 'way' | 'relation'; ref: number; role: string }[];
};

const NAMED_COLOURS: Record<string, string> = {
  red: '#e32017',
  green: '#00843d',
  blue: '#0065bd',
  yellow: '#f2c500',
  orange: '#f58220',
  purple: '#7b3f98',
  pink: '#ee7cb0',
  brown: '#8b5a2b',
  grey: '#8d9499',
  gray: '#8d9499',
  silver: '#a2a9ad',
  magenta: '#d6249f',
  violet: '#8e44ad',
  aqua: '#00a8b5',
  cyan: '#00a8b5',
  teal: '#00837f',
  lime: '#7ab800',
  navy: '#1d3c78',
  gold: '#d4a017',
  black: '#222222',
};

/** Normalizes an OSM colour tag to `#rrggbb`, or null if it isn't one. */
export function normalizeColour(raw: string | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v;
  if (/^#[0-9a-f]{3}$/.test(v)) return '#' + [...v.slice(1)].map((c) => c + c).join('');
  if (/^[0-9a-f]{6}$/.test(v)) return '#' + v;
  return NAMED_COLOURS[v] ?? null;
}

const R = 6371000;
export function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function slugify(s: string): string {
  return (
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'station'
  );
}

/** A key for "same station" by name: case, accents and punctuation folded. */
function nameKey(s: string): string {
  return slugify(s).replace(/-/g, '');
}

/** Nodes always count; ways only if tagged as a platform or station (not track). */
function isStopElement(el: OsmElement): boolean {
  if (el.type === 'node') return true;
  const t = el.tags ?? {};
  return (
    ['platform', 'station', 'stop_position'].includes(t.public_transport ?? '') ||
    ['platform', 'station', 'stop', 'halt'].includes(t.railway ?? '')
  );
}

const QUALIFIERS =
  'red|blue|green|yellow|orange|silver|purple|pink|grey|gray|magenta|violet|aqua|brown|metro|subway|upper|lower|level|platforms?|and';

export function cleanName(raw: string, strip?: string): string {
  // "Majestic (Purple Line)" and "Majestic (Green Line)" are one station.
  // So are "Metro Center (Red)" and "L'Enfant Plaza (Blue/Orange/Silver)", and
  // "(Metro)" adds nothing on a metro map.
  let name = raw
    .trim()
    .replace(/\s*\([^)]*\bline\b[^)]*\)\s*$/i, '')
    // Line codes: "Dhoby Ghaut (NSL)", "Bugis (DTL/EWL)".
    .replace(/\s*\((?:[A-Z]{1,4}\d?\s*[/,&+]?\s*)+\)\s*$/, '')
    // "Dahisar (East) [Line 2]"
    .replace(/\s*\[[^\]]*\]\s*$/, '')
    .replace(new RegExp(`\\s*\\((?:\\s*(?:${QUALIFIERS})\\s*[/,&-]?\\s*)+\\)\\s*$`, 'i'), '');
  if (strip) name = name.replace(new RegExp(strip, 'gi'), '').trim();
  return name.replace(/\s{2,}/g, ' ') || raw.trim();
}

/** Routes still being built or only planned. */
export function isUnbuilt(tags: Record<string, string>): boolean {
  if (/\b(u\/c|under construction|planned|proposed)\b/i.test(tags.name ?? '')) return true;
  return ['construction', 'proposed', 'planned', 'disused'].includes(tags.state ?? tags.lifecycle ?? '');
}

/** Drops direction suffixes like "(A → B)" or ": A => B" from a route name. */
export function lineNameFromRoute(name: string): string {
  return name
    .replace(/\s*[(:].*(→|->|=>|–>|towards|to ).*$/i, '')
    .replace(/\s*:\s*.*$/, '')
    .replace(/\s*\([^)]*\)\s*$/, '')
    .trim();
}

type Stop = { lat: number; lon: number; name: string | null; area: number | null; osm: string };

class UnionFind {
  parent = new Map<number, number>();
  find(x: number): number {
    let p = this.parent.get(x) ?? x;
    if (p !== x) {
      p = this.find(p);
      this.parent.set(x, p);
    }
    return p;
  }
  union(a: number, b: number) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

function mode<T>(values: T[]): T | undefined {
  const counts = new Map<T, number>();
  let best: T | undefined;
  let bestN = 0;
  for (const v of values) {
    const n = (counts.get(v) ?? 0) + 1;
    counts.set(v, n);
    if (n > bestN) {
      best = v;
      bestN = n;
    }
  }
  return best;
}

/**
 * True if `small` runs along `big` (either direction), allowing it to skip up
 * to `maxSkip` stations between stops: express patterns, short turns, and
 * one direction of a route missing a stop in OSM.
 */
export function isSubPath(small: string[], big: string[], maxSkip = 2): boolean {
  if (small.length > big.length) return false;
  for (const seq of [big, [...big].reverse()]) {
    let j = seq.indexOf(small[0]);
    if (j < 0) continue;
    let ok = true;
    for (let i = 1; i < small.length && ok; i++) {
      const next = seq.indexOf(small[i], j + 1);
      ok = next > j && next - j - 1 <= maxSkip;
      j = next;
    }
    if (ok) return true;
  }
  return false;
}

/** Keeps one copy of each distinct path: drops reverses and sub-runs of longer paths. */
export function dedupePaths(paths: string[][]): string[][] {
  const sorted = [...paths].filter((p) => p.length >= 2).sort((a, b) => b.length - a.length);
  const kept: string[][] = [];
  for (const p of sorted) {
    if (!kept.some((k) => isSubPath(p, k))) kept.push(p);
  }
  return kept;
}

export function normalizeCity(elements: OsmElement[], config: CityConfig, osmBase: string): City {
  const byKey = new Map<string, OsmElement>();
  for (const e of elements) byKey.set(`${e.type}/${e.id}`, e);

  const networkRe = new RegExp(config.networkMatch, 'i');
  const routes = elements.filter(
    (e) =>
      e.type === 'relation' &&
      e.tags?.type === 'route' &&
      config.routes.includes(e.tags.route ?? '') &&
      networkRe.test(e.tags.network ?? e.tags.operator ?? '') &&
      !(config.excludeNetwork && new RegExp(config.excludeNetwork, 'i').test(e.tags.network ?? '')) &&
      !isUnbuilt(e.tags) &&
      !config.skipRoutes?.includes(e.id),
  );

  // Stop areas: every member of the same stop_area belongs to one station.
  const areaOf = new Map<string, number>();
  const areaName = new Map<number, string>();
  const groups = new UnionFind();
  for (const e of elements) {
    if (e.type !== 'relation') continue;
    if (e.tags?.public_transport === 'stop_area') {
      if (e.tags.name) areaName.set(e.id, e.tags.name);
      for (const m of e.members ?? []) areaOf.set(`${m.type}/${m.ref}`, e.id);
    }
  }
  for (const e of elements) {
    if (e.type === 'relation' && e.tags?.public_transport === 'stop_area_group') {
      const areas = (e.members ?? []).filter((m) => m.type === 'relation').map((m) => m.ref);
      for (let i = 1; i < areas.length; i++) groups.union(areas[0], areas[i]);
    }
  }

  // Route stops, in order.
  const routeStops = new Map<number, Stop[]>();
  for (const r of routes) {
    const members = r.members ?? [];
    let picked = members.filter((m) => /^stop/.test(m.role));
    if (picked.length < 2) picked = members.filter((m) => /^platform/.test(m.role));
    const stops: Stop[] = [];
    for (const m of picked) {
      const el = byKey.get(`${m.type}/${m.ref}`);
      if (!el || !isStopElement(el)) continue;
      const lat = el.lat ?? el.center?.lat;
      const lon = el.lon ?? el.center?.lon;
      if (lat == null || lon == null) continue;
      const key = `${m.type}/${m.ref}`;
      const area = areaOf.get(key) ?? null;
      const name = (area != null ? areaName.get(area) : undefined) ?? el.tags?.name ?? null;
      stops.push({ lat, lon, name, area: area != null ? groups.find(area) : null, osm: key });
    }
    if (stops.length >= 2) routeStops.set(r.id, stops);
  }

  // Cluster stops into stations: same stop area, or same name within 700 m,
  // or unnamed within 150 m of a named one.
  const all: Stop[] = [...routeStops.values()].flat();
  const uniq = new Map<string, Stop>();
  for (const s of all) if (!uniq.has(s.osm)) uniq.set(s.osm, s);
  const stops = [...uniq.values()];
  const uf = new UnionFind();
  const byArea = new Map<number, number>();
  stops.forEach((s, i) => {
    if (s.area == null) return;
    const first = byArea.get(s.area);
    if (first == null) byArea.set(s.area, i);
    else uf.union(first, i);
  });
  for (let i = 0; i < stops.length; i++) {
    for (let j = i + 1; j < stops.length; j++) {
      const a = stops[i];
      const b = stops[j];
      const d = distanceM(a, b);
      if (d > 700) continue;
      const na = a.name ? nameKey(cleanName(a.name, config.stripName)) : null;
      const nb = b.name ? nameKey(cleanName(b.name, config.stripName)) : null;
      if ((na && na === nb) || ((!na || !nb) && d < 150)) uf.union(i, j);
    }
  }

  const clusters = new Map<number, number[]>();
  stops.forEach((_, i) => {
    const root = uf.find(i);
    clusters.set(root, [...(clusters.get(root) ?? []), i]);
  });

  const stationOfStop = new Map<string, string>();
  const stations: CityStation[] = [];
  const usedIds = new Set<string>();
  for (const members of clusters.values()) {
    const ms = members.map((i) => stops[i]);
    const names = ms.map((s) => s.name).filter((n): n is string => !!n);
    const name = cleanName(mode(names) ?? 'Unnamed', config.stripName);
    let id = slugify(name);
    for (let n = 2; usedIds.has(id); n++) id = `${slugify(name)}-${n}`;
    usedIds.add(id);
    const lat = ms.reduce((t, s) => t + s.lat, 0) / ms.length;
    const lon = ms.reduce((t, s) => t + s.lon, 0) / ms.length;
    stations.push({ id, name, lat: +lat.toFixed(5), lon: +lon.toFixed(5) });
    for (const s of ms) stationOfStop.set(s.osm, id);
  }

  // Group routes into lines: by route_master, else by ref/colour.
  const masterOf = new Map<number, OsmElement>();
  for (const e of elements) {
    if (e.type === 'relation' && e.tags?.type === 'route_master') {
      for (const m of e.members ?? []) if (m.type === 'relation') masterOf.set(m.ref, e);
    }
  }
  const lineGroups = new Map<string, OsmElement[]>();
  for (const r of routes) {
    if (!routeStops.has(r.id)) continue;
    const master = masterOf.get(r.id);
    // Without a route_master, routes with the same line name (or ref) are one line.
    const key = master
      ? `m${master.id}`
      : `r:${lineNameFromRoute(r.tags?.name ?? '') || r.tags?.ref || r.id}`;
    lineGroups.set(key, [...(lineGroups.get(key) ?? []), r]);
  }

  const lines: CityLine[] = [];
  const lineIds = new Set<string>();
  for (const [key, rs] of lineGroups) {
    const master = key.startsWith('m') ? masterOf.get(rs[0].id) : undefined;
    const ref = master?.tags?.ref ?? mode(rs.map((r) => r.tags?.ref).filter((x): x is string => !!x)) ?? '';
    const rawName =
      master?.tags?.name ?? mode(rs.map((r) => lineNameFromRoute(r.tags?.name ?? '')).filter(Boolean)) ?? ref;
    const name = lineNameFromRoute(rawName) || ref || 'Line';
    const colour =
      config.colours?.[ref] ??
      normalizeColour(master?.tags?.colour) ??
      mode(rs.map((r) => normalizeColour(r.tags?.colour)).filter((c): c is string => !!c)) ??
      '#666666';
    const paths = dedupePaths(
      rs.map((r) => {
        const ids = routeStops.get(r.id)!.map((s) => stationOfStop.get(s.osm)!);
        return ids.filter((id, i) => i === 0 || id !== ids[i - 1]);
      }),
    );
    if (!paths.length) continue;
    let id = slugify(ref || name);
    for (let n = 2; lineIds.has(id); n++) id = `${slugify(ref || name)}-${n}`;
    lineIds.add(id);
    lines.push({ id, name, ref, colour, paths });
  }
  lines.sort((a, b) => a.ref.localeCompare(b.ref, 'en', { numeric: true }) || a.name.localeCompare(b.name));

  // Keep only stations some line uses.
  const used = new Set(lines.flatMap((l) => l.paths.flat()));
  return {
    id: config.id,
    city: config.city,
    network: config.network,
    osmBase,
    lines,
    stations: stations.filter((s) => used.has(s.id)).sort((a, b) => a.id.localeCompare(b.id)),
  };
}
