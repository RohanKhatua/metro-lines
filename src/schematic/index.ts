// Schematization pipeline: station graph → grid layout → bends and bundle
// order. Pure and deterministic; the app runs it in a Web Worker and caches it.

import type { City } from '../types.ts';
import { buildGraph, type Graph } from './graph.ts';
import { type Pt, angle, angleDiff, sub } from './geometry.ts';
import { GridLayouter, type LayoutOptions } from './layout.ts';
import { chooseBends, orderLines } from './routing.ts';

/** Bump when the algorithm changes so cached layouts are recomputed. */
export const LAYOUT_VERSION = 1;

export type SchematicLayout = {
  version: number;
  city: string;
  /** Pixels per grid cell. */
  cell: number;
  width: number;
  height: number;
  graph: Graph;
  /** Station positions in px: on the ground (fitted to the same frame) and schematic. */
  geo: Pt[];
  schematic: Pt[];
  /** Schematic bend point per edge in px, or null for a straight edge. */
  bends: (Pt | null)[];
  /** Lines on each edge, left to right along u → v. */
  order: string[][];
  stats: { cost: number; violations: number; bends: number; ms: number };
};

export type SchematizeOptions = LayoutOptions & { cell?: number; padding?: number };

export function schematize(city: City, opts: SchematizeOptions = {}): SchematicLayout {
  const t0 = Date.now();
  const cell = opts.cell ?? 56;
  const pad = opts.padding ?? 140;
  const g = buildGraph(city);
  const grid = new GridLayouter(g, opts.weights).run(opts);
  const P = grid.positions;
  const bendsGrid = chooseBends(g, P);
  const order = orderLines(g, P);

  const toPx = (p: Pt): Pt => ({ x: pad + p.x * cell, y: pad + p.y * cell });
  const schematic = P.map(toPx);
  const bends = bendsGrid.map((b) => (b ? toPx(b) : null));
  const gw = Math.max(...P.map((p) => p.x)) * cell;
  const gh = Math.max(...P.map((p) => p.y)) * cell;

  // Fit the geographic layout into the same box, centred, keeping its shape.
  const xs = g.nodes.map((n) => n.geo.x);
  const ys = g.nodes.map((n) => n.geo.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const geoW = Math.max(...xs) - minX || 1;
  const geoH = Math.max(...ys) - minY || 1;
  const s = Math.min(gw / geoW, gh / geoH);
  const ox = pad + (gw - geoW * s) / 2;
  const oy = pad + (gh - geoH * s) / 2;
  const geo = g.nodes.map((n) => ({ x: ox + (n.geo.x - minX) * s, y: oy + (n.geo.y - minY) * s }));

  let lineBends = 0;
  for (const p of g.paths) {
    for (let i = 1; i + 1 < p.nodes.length; i++) {
      const a = P[p.nodes[i - 1]];
      const b = P[p.nodes[i]];
      const c = P[p.nodes[i + 1]];
      if (angleDiff(angle(sub(b, a)), angle(sub(c, b))) > 1e-6) lineBends++;
    }
  }
  lineBends += bendsGrid.filter(Boolean).length;

  return {
    version: LAYOUT_VERSION,
    city: city.id,
    cell,
    width: gw + 2 * pad,
    height: gh + 2 * pad,
    graph: g,
    geo,
    schematic,
    bends,
    order,
    stats: { cost: grid.cost, violations: grid.violations, bends: lineBends, ms: Date.now() - t0 },
  };
}
