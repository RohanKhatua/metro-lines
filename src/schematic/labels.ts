// Greedy label placement: each station tries eight positions around itself
// (and a two-line version of long names) and takes the one that overlaps the
// fewest lines, stations and already-placed labels. Zoomed out, a label that
// would still hit another label or station is hidden instead, so the
// higher-priority ones (interchanges, termini, evenly spaced others) stay.

import { type Pt, type Rect, rectsOverlap, segmentRectDistance } from './geometry.ts';

export type Measure = (text: string) => number;

export type LabelInput = {
  id: string;
  name: string;
  at: Pt;
  /** Radius of the station marker (half the bundle width for interchanges). */
  radius: number;
  /** Placement priority: higher goes first. */
  priority: number;
  /** Stations next to this one along a line, for keeping labels on one side. */
  neighbours: string[];
  /** Interchanges and termini: hidden only for another label, never for a station marker. */
  essential?: boolean;
};

export type Side = 'E' | 'W' | 'N' | 'S' | 'NE' | 'NW' | 'SE' | 'SW';

export type Label = {
  id: string;
  side: Side;
  /** Text lines, top to bottom. */
  lines: string[];
  /** Anchor point of the first baseline and its text-anchor. */
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  box: Rect;
  overlaps: number;
  /** Hidden because it would collide with a label or station placed first. */
  hidden: boolean;
};

const SIDES: { side: Side; dx: number; dy: number; pref: number }[] = [
  { side: 'E', dx: 1, dy: 0, pref: 0 },
  { side: 'W', dx: -1, dy: 0, pref: 0.1 },
  { side: 'N', dx: 0, dy: -1, pref: 0.3 },
  { side: 'S', dx: 0, dy: 1, pref: 0.3 },
  { side: 'NE', dx: 1, dy: -1, pref: 0.5 },
  { side: 'SE', dx: 1, dy: 1, pref: 0.5 },
  { side: 'NW', dx: -1, dy: -1, pref: 0.6 },
  { side: 'SW', dx: -1, dy: 1, pref: 0.6 },
];

/** Splits a name into two balanced lines at a space, or returns null. */
export function wrap(name: string): [string, string] | null {
  const words = name.split(' ');
  if (words.length < 2) return null;
  let best: [string, string] | null = null;
  let bestDiff = Infinity;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const diff = Math.abs(a.length - b.length);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = [a, b];
    }
  }
  return best;
}

/** Rough text width for Mona Sans when no canvas is available (tests, workers). */
export function approxMeasure(fontSize: number): Measure {
  return (text) => {
    let w = 0;
    for (const ch of text) w += /[A-Z]/.test(ch) ? 0.66 : /[il.,'| ]/.test(ch) ? 0.3 : /[mw]/.test(ch) ? 0.82 : 0.55;
    return w * fontSize;
  };
}

export type LabelOptions = {
  fontSize: number;
  lineHeight: number;
  measure: Measure;
  /** Polylines of the drawn lines and their half width. */
  lines: Pt[][];
  lineHalfWidth: number;
  /** Hide labels that collide with labels or stations instead of overlapping them. */
  hideCollisions?: boolean;
};

function box(at: Pt, r: number, s: (typeof SIDES)[number], width: number, height: number, gap: number) {
  const k = s.dx && s.dy ? Math.SQRT1_2 : 1;
  const ox = at.x + s.dx * (r + gap) * k;
  const oy = at.y + s.dy * (r + gap) * k;
  const x = s.dx > 0 ? ox : s.dx < 0 ? ox - width : ox - width / 2;
  const y = s.dy > 0 ? oy : s.dy < 0 ? oy - height : oy - height / 2;
  const anchor: Label['anchor'] = s.dx > 0 ? 'start' : s.dx < 0 ? 'end' : 'middle';
  const tx = s.dx > 0 ? x : s.dx < 0 ? x + width : x + width / 2;
  return { rect: { x, y, w: width, h: height }, anchor, tx };
}

export function placeLabels(stations: LabelInput[], opts: LabelOptions): Label[] {
  const { fontSize, lineHeight, measure } = opts;
  const gap = 3;
  // Segment list with bounding boxes for quick rejection.
  const segs: { a: Pt; b: Pt; minX: number; maxX: number; minY: number; maxY: number }[] = [];
  for (const pl of opts.lines) {
    for (let i = 0; i + 1 < pl.length; i++) {
      const a = pl[i];
      const b = pl[i + 1];
      segs.push({ a, b, minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) });
    }
  }
  const placed: Label[] = [];
  const out: Label[] = [];
  const sideOf = new Map<string, Side>();
  const order = [...stations].sort((a, b) => b.priority - a.priority || a.at.x - b.at.x || a.at.y - b.at.y);

  for (const st of order) {
    const variants: string[][] = [[st.name]];
    const w2 = wrap(st.name);
    if (w2 && st.name.length > 14) variants.push(w2);
    let best: Label | null = null;
    let bestCost = Infinity;
    for (const [vi, lines] of variants.entries()) {
      const width = Math.max(...lines.map(measure));
      const height = lines.length * lineHeight;
      for (const s of SIDES) {
        const { rect, anchor, tx } = box(st.at, st.radius, s, width, height, gap);
        const pad = { x: rect.x - 1, y: rect.y - 1, w: rect.w + 2, h: rect.h + 2 };
        let overlaps = 0;
        let blockLabels = 0;
        let blockStations = 0;
        let cost = s.pref + vi * 0.6;
        for (const sg of segs) {
          if (sg.maxX < pad.x - 6 || sg.minX > pad.x + pad.w + 6 || sg.maxY < pad.y - 6 || sg.minY > pad.y + pad.h + 6) continue;
          if (segmentRectDistance(sg.a, sg.b, pad) < opts.lineHalfWidth) overlaps++;
        }
        cost += overlaps * 10;
        for (const other of stations) {
          if (other.id === st.id) continue;
          if (Math.abs(other.at.x - st.at.x) > 300 || Math.abs(other.at.y - st.at.y) > 300) continue;
          const r = other.radius + 1;
          if (rectsOverlap(pad, { x: other.at.x - r, y: other.at.y - r, w: 2 * r, h: 2 * r })) {
            overlaps++;
            blockStations++;
            cost += 10;
          }
        }
        for (const l of placed) {
          if (rectsOverlap(pad, l.box)) {
            overlaps++;
            blockLabels++;
            cost += 30;
          }
        }
        // Neighbours along a line read better with labels on the same side.
        for (const n of st.neighbours) if (sideOf.get(n) === s.side) cost -= 0.25;
        if (cost < bestCost) {
          bestCost = cost;
          const firstBaseline = rect.y + lineHeight * 0.5 + fontSize * 0.35;
          best = { id: st.id, side: s.side, lines, x: tx, y: firstBaseline, anchor, box: rect, overlaps, hidden: !!opts.hideCollisions && (blockLabels > 0 || (!st.essential && blockStations > 0)) };
        }
      }
    }
    if (best) {
      out.push(best);
      if (!best.hidden) {
        placed.push(best);
        sideOf.set(st.id, best.side);
      }
    }
  }
  return out;
}
