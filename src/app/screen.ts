// Drawing in screen pixels: the map's geometry is scaled by the zoom level
// here, so line widths, rings and text keep the same pixel size at every zoom.

import { chains } from '../schematic/graph.ts';
import type { Pt } from '../schematic/geometry.ts';
import type { SchematicLayout } from '../schematic/index.ts';
import { type Label, type Measure, placeLabels } from '../schematic/labels.ts';
import { type RouteInput, frame } from '../schematic/routing.ts';

const LINE_WIDTH = 5.5;
const SPACING = 7;
const RING = 5;
export const FONT_SIZE = 11.5;
export const LINE_HEIGHT = 14;
export const FONT = `500 ${FONT_SIZE}px "Mona Sans Variable", system-ui, sans-serif`;
/** From this zoom (px per map unit) up, every label shows even if it collides. */
const SHOW_ALL_FROM = 1.4;

export type Sizes = {
  line: number;
  spacing: number;
  ring: number;
  tick: number;
  /** Stations so close that interchanges are drawn as one small ring, not a pill per bundle. */
  compact: boolean;
};

/**
 * Stroke and marker sizes in px. Full size whenever stations are at least
 * ~22 px apart; when the whole network is squeezed onto a phone they shrink
 * (to no less than half) so markers don't pile up on each other.
 */
export function sizes(k: number, cell: number): Sizes {
  const s = Math.min(1, Math.max(0.5, (cell * k) / 22));
  return { line: LINE_WIDTH * s, spacing: SPACING * s, ring: RING * Math.max(s, 0.7), tick: 5 * s, compact: cell * k < 13 };
}

const scalePts = (ps: Pt[], k: number) => ps.map((p) => ({ x: p.x * k, y: p.y * k }));

export function routeInput(layout: SchematicLayout, k: number): RouteInput {
  return {
    g: layout.graph,
    order: layout.order,
    geo: scalePts(layout.geo, k),
    schematic: scalePts(layout.schematic, k),
    bends: layout.bends.map((b) => (b ? { x: b.x * k, y: b.y * k } : null)),
    spacing: sizes(k, layout.cell).spacing,
  };
}

/** Zoom levels labels are placed at: steps of √2, so zooming re-places them rarely. */
export function labelZoom(k: number): number {
  return 2 ** (Math.round(Math.log2(k) * 2) / 2);
}

/** Trailing zero bits: 8 → 3. Ranks every 8th, then every 4th, 2nd… station of a run. */
function spread(i: number): number {
  let n = 0;
  while (i > 0 && i % 2 === 0 && n < 6) {
    i /= 2;
    n++;
  }
  return n;
}

/**
 * Labels for the schematic at zoom k. Positions are relative to the station
 * (screen px), so they can be drawn at any nearby zoom while panning or pinching.
 * Stations in `first` get the best places.
 */
export function computeLabels(layout: SchematicLayout, k: number, measure: Measure, first?: ReadonlySet<string>): Label[] {
  const g = layout.graph;
  const f = frame(routeInput(layout, k), 1);
  const sz = sizes(k, layout.cell);
  const neighbours = g.nodes.map(() => new Set<string>());
  for (const p of g.paths) {
    for (let i = 1; i < p.nodes.length; i++) {
      neighbours[p.nodes[i]].add(g.nodes[p.nodes[i - 1]].id);
      neighbours[p.nodes[i - 1]].add(g.nodes[p.nodes[i]].id);
    }
  }
  // Interchanges and termini first, then stations spread evenly along each run.
  const rank = g.nodes.map(() => 0);
  for (const c of chains(g)) {
    for (let i = 1; i < c.length - 1; i++) rank[c[i]] = Math.max(rank[c[i]], spread(i));
  }
  const labels = placeLabels(
    g.nodes.map((n, i) => {
      const lines = f.stops[i].size;
      let reach = 0;
      for (const p of f.stops[i].values()) reach = Math.max(reach, Math.hypot(p.x - f.nodes[i].x, p.y - f.nodes[i].y));
      const terminus = g.adj[i].length === 1;
      return {
        id: n.id,
        name: n.name,
        at: f.nodes[i],
        radius: Math.max(reach + sz.ring + 2, lines > 1 ? sz.ring + 3 : sz.line / 2 + sz.tick),
        priority: (first?.has(n.id) ? 1000 : 0) + (lines > 1 ? 100 : 0) + (terminus ? 90 : 0) + g.adj[i].length + rank[i] * 5,
        // Junctions, crossings and termini. A stop on shared track (two lines, one
        // way through) ranks high but can still give way when space is short.
        essential: g.adj[i].length !== 2 || !!first?.has(n.id),
        neighbours: [...neighbours[i]],
      };
    }),
    {
      fontSize: FONT_SIZE,
      lineHeight: LINE_HEIGHT,
      measure,
      lines: f.lines.map((l) => l.points),
      lineHalfWidth: sz.line / 2 + 1,
      hideCollisions: k < SHOW_ALL_FROM,
    },
  );
  const at = new Map(g.nodes.map((n, i) => [n.id, f.nodes[i]]));
  return labels.map((l) => {
    const p = at.get(l.id)!;
    return { ...l, x: l.x - p.x, y: l.y - p.y, box: { ...l.box, x: l.box.x - p.x, y: l.box.y - p.y } };
  });
}
