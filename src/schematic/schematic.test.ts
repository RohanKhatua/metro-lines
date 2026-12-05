import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { City } from '../types.ts';
import { bendOptions, isOctilinear, octilinearDeviation, segmentsIntersect, sub, angle } from './geometry.ts';
import { buildGraph, chains, type Graph } from './graph.ts';
import { GridLayouter, respace } from './layout.ts';
import { approxMeasure, placeLabels, wrap } from './labels.ts';
import { frame, offsetPolyline, orderLines } from './routing.ts';
import { schematize } from './index.ts';
import { rectsOverlap, type Pt } from './geometry.ts';

/**
 * A tiny city: two lines sharing track from B to D. Blue joins from the north
 * and leaves to the north-east, so it can stay on Red's left without crossing.
 */
function fixture(): City {
  const s = (id: string, lat: number, lon: number) => ({ id, name: id.toUpperCase(), lat, lon });
  return {
    id: 'test',
    city: 'Test',
    network: 'Test Metro',
    osmBase: '2026-01-01T00:00:00Z',
    stations: [
      s('a', 12.99, 77.5),
      s('b', 12.98, 77.53),
      s('c', 12.975, 77.56),
      s('d', 12.97, 77.59),
      s('e', 12.96, 77.62),
      s('f', 12.95, 77.65),
      s('x', 13.02, 77.54),
      s('y', 12.995, 77.61),
      s('z', 13.01, 77.63),
    ],
    lines: [
      { id: 'red', name: 'Red', ref: 'R', colour: '#e32017', paths: [['a', 'b', 'c', 'd', 'e', 'f']] },
      { id: 'blue', name: 'Blue', ref: 'B', colour: '#0065bd', paths: [['x', 'b', 'c', 'd', 'y', 'z']] },
    ],
  };
}

function crossings(g: Graph, P: Pt[]): number {
  let n = 0;
  g.edges.forEach((E, e) =>
    g.edges.forEach((F, f) => {
      if (f <= e || F.u === E.u || F.u === E.v || F.v === E.u || F.v === E.v) return;
      if (segmentsIntersect(P[E.u], P[E.v], P[F.u], P[F.v])) n++;
    }),
  );
  return n;
}

describe('geometry', () => {
  it('recognises octilinear grid vectors', () => {
    expect(isOctilinear({ x: 3, y: 0 })).toBe(true);
    expect(isOctilinear({ x: -2, y: 2 })).toBe(true);
    expect(isOctilinear({ x: 2, y: 1 })).toBe(false);
    expect(octilinearDeviation({ x: 1, y: 1 })).toBeCloseTo(0);
    expect(octilinearDeviation({ x: 1, y: Math.tan(Math.PI / 8) })).toBeCloseTo(Math.PI / 8);
  });

  it('splits a non-octilinear vector into a diagonal and a straight piece', () => {
    const v = { x: 3, y: 1 };
    for (const bend of bendOptions(v)) {
      expect(isOctilinear(bend)).toBe(true);
      expect(isOctilinear(sub(v, bend))).toBe(true);
    }
    expect(bendOptions({ x: 2, y: 2 })).toEqual([]);
  });

  it('finds crossings and collinear overlaps', () => {
    expect(segmentsIntersect({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 })).toBe(true);
    expect(segmentsIntersect({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 1, y: 0 }, { x: 3, y: 0 })).toBe(true);
    expect(segmentsIntersect({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 })).toBe(false);
  });
});

describe('graph', () => {
  it('merges shared track into single edges carrying both lines', () => {
    const g = buildGraph(fixture());
    expect(g.nodes).toHaveLength(9);
    expect(g.edges).toHaveLength(8);
    const shared = g.edges.filter((e) => e.lines.length === 2);
    expect(shared).toHaveLength(2);
  });

  it('collapses degree-2 runs into chains between key stations', () => {
    const g = buildGraph(fixture());
    const cs = chains(g);
    // Every edge is in exactly one chain.
    expect(cs.reduce((t, c) => t + c.length - 1, 0)).toBe(g.edges.length);
    const ids = (c: number[]) => c.map((n) => g.nodes[n].id).join('');
    expect(cs.map(ids).sort()).toEqual(['ab', 'bcd', 'bx', 'def', 'dyz']);
  });
});

describe('layout', () => {
  it('makes every edge octilinear without crossings and keeps neighbour order', () => {
    const g = buildGraph(fixture());
    const L = new GridLayouter(g);
    const r = L.run();
    expect(r.violations).toBe(0);
    for (const e of g.edges) expect(isOctilinear(sub(r.positions[e.v], r.positions[e.u]))).toBe(true);
    expect(crossings(g, r.positions)).toBe(0);
    // Edges keep a direction within 90° of the ground.
    for (const e of g.edges) {
      const ground = angle(sub(g.nodes[e.v].geo, g.nodes[e.u].geo));
      const drawn = angle(sub(r.positions[e.v], r.positions[e.u]));
      let d = Math.abs(ground - drawn) % (2 * Math.PI);
      if (d > Math.PI) d = 2 * Math.PI - d;
      expect(d).toBeLessThanOrEqual(Math.PI / 2 + 1e-9);
    }
  });

  it('lowers the cost from the snapped starting point', () => {
    const g = buildGraph(fixture());
    const L = new GridLayouter(g);
    const before = L.totalCost();
    const after = L.run().cost;
    expect(after).toBeLessThan(before);
  });

  it('is deterministic', () => {
    const a = new GridLayouter(buildGraph(fixture())).run().positions;
    const b = new GridLayouter(buildGraph(fixture())).run().positions;
    expect(a).toEqual(b);
  });

  it('respaces a run of stations evenly along an octilinear route', () => {
    expect(respace({ x: 0, y: 0 }, { x: 4, y: 0 }, 3)).toEqual([
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
    ]);
    const bent = respace({ x: 0, y: 0 }, { x: 4, y: 2 }, 3)!;
    const path = [{ x: 0, y: 0 }, ...bent, { x: 4, y: 2 }];
    for (let i = 1; i < path.length; i++) expect(isOctilinear(sub(path[i], path[i - 1]))).toBe(true);
    expect(respace({ x: 0, y: 0 }, { x: 2, y: 0 }, 3)).toBeNull();
  });
});

describe('routing', () => {
  it('offsets a bent polyline with a mitred corner', () => {
    const out = offsetPolyline(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
      2,
    );
    // Left of travel on screen is up (negative y) for the first piece.
    expect(out[0]).toEqual({ x: 0, y: -2 });
    expect(out[1].x).toBeCloseTo(12);
    expect(out[1].y).toBeCloseTo(-2);
    expect(out[2].x).toBeCloseTo(12);
  });

  it('orders bundled lines so they leave the bundle without crossing', () => {
    const city = fixture();
    const g = buildGraph(city);
    const r = new GridLayouter(g).run();
    const order = orderLines(g, r.positions);
    const f = frame(
      { g, order, geo: r.positions.map((p) => ({ x: p.x * 50, y: p.y * 50 })), schematic: r.positions.map((p) => ({ x: p.x * 50, y: p.y * 50 })), bends: g.edges.map(() => null), spacing: 8 },
      1,
    );
    const [red, blue] = f.lines.map((l) => l.points);
    let hits = 0;
    for (let i = 0; i + 1 < red.length; i++)
      for (let j = 0; j + 1 < blue.length; j++) if (segmentsIntersect(red[i], red[i + 1], blue[j], blue[j + 1])) hits++;
    expect(hits).toBe(0);
  });
});

describe('labels', () => {
  it('wraps long names into two balanced lines', () => {
    expect(wrap('Nadaprabhu Kempegowda Station, Majestic')).toEqual(['Nadaprabhu Kempegowda', 'Station, Majestic']);
    expect(wrap('Majestic')).toBeNull();
  });

  it('places labels for a simple line without overlaps', () => {
    const at = [0, 1, 2, 3].map((i) => ({ x: 100 + i * 60, y: 100 }));
    const labels = placeLabels(
      at.map((p, i) => ({ id: String(i), name: `Station ${i}`, at: p, radius: 6, priority: 0, neighbours: [] })),
      { fontSize: 11, lineHeight: 13, measure: approxMeasure(11), lines: [at], lineHalfWidth: 4 },
    );
    expect(labels).toHaveLength(4);
    for (const l of labels) expect(l.overlaps).toBe(0);
    for (let i = 0; i < labels.length; i++)
      for (let j = i + 1; j < labels.length; j++) expect(rectsOverlap(labels[i].box, labels[j].box)).toBe(false);
  });
});

describe('label hiding', () => {
  it('hides lower-priority labels that would collide, never for an essential one beside a station', () => {
    // Stations 10 px apart: far too close for every label to fit.
    const at = [0, 1, 2, 3, 4, 5].map((i) => ({ x: 100 + i * 10, y: 100 }));
    const labels = placeLabels(
      at.map((p, i) => ({
        id: String(i),
        name: `Station number ${i}`,
        at: p,
        radius: 4,
        priority: i === 0 ? 100 : 0,
        essential: i === 0,
        neighbours: [],
      })),
      { fontSize: 11, lineHeight: 13, measure: approxMeasure(11), lines: [at], lineHalfWidth: 3, hideCollisions: true },
    );
    const shown = labels.filter((l) => !l.hidden);
    expect(labels.find((l) => l.id === '0')!.hidden).toBe(false);
    expect(shown.length).toBeLessThan(labels.length);
    for (let i = 0; i < shown.length; i++)
      for (let j = i + 1; j < shown.length; j++) expect(rectsOverlap(shown[i].box, shown[j].box)).toBe(false);
  });
});

describe('real networks', () => {
  const dir = new URL('../../data/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));

  it('has data for at least eight cities', () => {
    expect(files.length).toBeGreaterThanOrEqual(8);
  });

  for (const file of files) {
    it(`schematizes ${file} with no more crossings than on the ground`, () => {
      const city = JSON.parse(readFileSync(new URL(file, dir), 'utf8')) as City;
      const layout = schematize(city);
      const g = layout.graph;
      const grid = layout.schematic.map((p) => ({ x: p.x / layout.cell, y: p.y / layout.cell }));
      expect(crossings(g, grid)).toBeLessThanOrEqual(crossings(g, g.nodes.map((n) => n.geo)));
      // Almost every edge is drawn straight; the rest get one 45° bend.
      const straight = g.edges.filter((e) => isOctilinear(sub(grid[e.v], grid[e.u]))).length;
      expect(straight / g.edges.length).toBeGreaterThan(0.95);
      // Stations never share a cell.
      expect(new Set(grid.map((p) => `${Math.round(p.x)},${Math.round(p.y)}`)).size).toBe(grid.length);
    }, 30_000);
  }
});
