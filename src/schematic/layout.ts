// Octilinear schematization by multicriteria hill climbing on a grid, after
// Stott, Rodgers et al., "Automatic Metro Map Layout Using Multicriteria
// Optimization" (IEEE TVCG 2011), with chain moves and grid compaction.
//
// Every station sits on an integer grid cell. Each pass tries to move each
// station (and each run of degree-2 stations) to a nearby free cell and keeps
// the move if it lowers the weighted cost without breaking a hard rule.
//
// Soft criteria (weighted sum):
//   octilinearity  edges should run at a multiple of 45°
//   length         edges should be one grid step long (Chebyshev)
//   direction      edges should point roughly where they point on the ground
//   bends          a line should run straight through a station; sharp turns cost more
// Hard rules (a move may not add a violation):
//   no two stations in one cell, no new edge crossings, the clockwise order of
//   a station's neighbours stays as on the ground, and no station sits on or
//   right next to an edge it isn't part of.

import { other, type Graph, chains as findChains } from './graph.ts';
import {
  type Pt,
  EIGHTH,
  angle,
  angleDiff,
  chebyshev,
  isOctilinear,
  octilinearDeviation,
  pointSegmentDistance,
  segmentsIntersect,
  sub,
} from './geometry.ts';

export type Weights = { octilinear: number; length: number; direction: number; bend: number };

export const DEFAULT_WEIGHTS: Weights = { octilinear: 5, length: 1, direction: 2, bend: 3 };

export type LayoutOptions = {
  iterations?: number;
  /** Search radius (grid cells) of the first pass; it shrinks to 1. */
  radius?: number;
  weights?: Partial<Weights>;
  /** Called after each pass with the pass number and the current positions. */
  onProgress?: (pass: number, total: number, positions: Pt[]) => void;
};

export type GridLayout = { positions: Pt[]; cost: number; violations: number };

/** Minimum distance (grid cells) between a station and an edge it isn't on. */
const CLEARANCE = 0.7;

const key = (p: Pt) => `${p.x},${p.y}`;

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 1;
}

export class GridLayouter {
  readonly g: Graph;
  readonly w: Weights;
  pos: Pt[];
  occ = new Map<string, number>();
  private geoDir: number[];
  private geoOrder: number[][];
  /** Neighbour pairs (a, b) that some line runs through, per node: a → n → b. */
  private turns: [number, number][][];

  constructor(g: Graph, weights: Partial<Weights> = {}) {
    this.g = g;
    this.w = { ...DEFAULT_WEIGHTS, ...weights };
    this.geoDir = g.edges.map((e) => angle(sub(g.nodes[e.v].geo, g.nodes[e.u].geo)));
    this.geoOrder = g.nodes.map((_, n) =>
      g.adj[n]
        .map((e) => other(g.edges[e], n))
        .sort((a, b) => angle(sub(g.nodes[a].geo, g.nodes[n].geo)) - angle(sub(g.nodes[b].geo, g.nodes[n].geo))),
    );
    const turnSets = g.nodes.map(() => new Set<string>());
    for (const p of g.paths) {
      for (let i = 1; i + 1 < p.nodes.length; i++) {
        const a = Math.min(p.nodes[i - 1], p.nodes[i + 1]);
        const b = Math.max(p.nodes[i - 1], p.nodes[i + 1]);
        if (a !== b) turnSets[p.nodes[i]].add(`${a},${b}`);
      }
    }
    this.turns = turnSets.map((s) => [...s].map((k) => k.split(',').map(Number) as [number, number]));
    this.pos = this.initialPositions();
  }

  /** Scales the geographic layout so a typical edge is ~2 cells, then snaps to free cells. */
  private initialPositions(): Pt[] {
    const g = this.g;
    const lengths = g.edges.map((e) => Math.hypot(g.nodes[e.u].geo.x - g.nodes[e.v].geo.x, g.nodes[e.u].geo.y - g.nodes[e.v].geo.y));
    const s = 2 / Math.max(median(lengths), 1);
    const pos: Pt[] = g.nodes.map(() => ({ x: 0, y: 0 }));
    const order = g.nodes.map((_, i) => i).sort((a, b) => g.adj[b].length - g.adj[a].length || a - b);
    for (const n of order) {
      const want = { x: Math.round(g.nodes[n].geo.x * s), y: Math.round(g.nodes[n].geo.y * s) };
      let placed: Pt | null = null;
      for (let r = 0; !placed; r++) {
        let best: Pt | null = null;
        let bestD = Infinity;
        for (let dx = -r; dx <= r; dx++) {
          for (let dy = -r; dy <= r; dy++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const p = { x: want.x + dx, y: want.y + dy };
            if (this.occ.has(key(p))) continue;
            const d = Math.hypot(g.nodes[n].geo.x * s - p.x, g.nodes[n].geo.y * s - p.y);
            if (d < bestD) {
              bestD = d;
              best = p;
            }
          }
        }
        placed = best;
      }
      pos[n] = placed;
      this.occ.set(key(placed), n);
    }
    return pos;
  }

  // --- soft cost ---------------------------------------------------------

  edgeCost(e: number, pu: Pt, pv: Pt): number {
    const v = sub(pv, pu);
    if (v.x === 0 && v.y === 0) return 1e6;
    const dev = octilinearDeviation(v);
    const oct = dev < 1e-9 ? 0 : 0.6 + dev / (EIGHTH / 2);
    const c = chebyshev(v) - 1;
    const length = 0.5 * c * c + 0.5 * c;
    const d = angleDiff(angle(v), this.geoDir[e]) / EIGHTH;
    return this.w.octilinear * oct + this.w.length * length + this.w.direction * d * d;
  }

  turnCost(pa: Pt, pn: Pt, pb: Pt): number {
    const t = angleDiff(angle(sub(pn, pa)), angle(sub(pb, pn))) / EIGHTH;
    return this.w.bend * (0.5 * t * t + 0.5 * t);
  }

  /** Cost of every term touching the given nodes, each term counted once. */
  localCost(nodes: Iterable<number>): number {
    const g = this.g;
    const edges = new Set<number>();
    const centres = new Set<number>();
    for (const n of nodes) {
      centres.add(n);
      for (const e of g.adj[n]) {
        edges.add(e);
        centres.add(other(g.edges[e], n));
      }
    }
    let cost = 0;
    for (const e of edges) cost += this.edgeCost(e, this.pos[g.edges[e].u], this.pos[g.edges[e].v]);
    for (const c of centres) for (const [a, b] of this.turns[c]) cost += this.turnCost(this.pos[a], this.pos[c], this.pos[b]);
    return cost;
  }

  totalCost(): number {
    return this.localCost(this.g.nodes.map((_, i) => i));
  }

  // --- hard rules --------------------------------------------------------

  private cyclicOk(n: number): boolean {
    const nb = this.geoOrder[n];
    if (nb.length < 2) return true;
    const p = this.pos[n];
    const angles = nb.map((m) => angle(sub(this.pos[m], p)));
    // Two edges leaving in the same direction would overlap.
    for (let i = 0; i < angles.length; i++)
      for (let j = i + 1; j < angles.length; j++) if (angleDiff(angles[i], angles[j]) < 1e-6) return false;
    if (nb.length < 3) return true;
    const sorted = nb.map((m, i) => [m, angles[i]] as const).sort((a, b) => a[1] - b[1]).map((x) => x[0]);
    const start = sorted.indexOf(nb[0]);
    return nb.every((m, i) => sorted[(start + i) % nb.length] === m);
  }

  /** Hard-rule violations involving the given nodes (crossings, clearance, order). */
  localViolations(nodes: Iterable<number>): number {
    const g = this.g;
    const set = new Set(nodes);
    const edges = new Set<number>();
    const centres = new Set<number>();
    for (const n of set) {
      centres.add(n);
      for (const e of g.adj[n]) {
        edges.add(e);
        centres.add(other(g.edges[e], n));
      }
    }
    let v = 0;
    for (const c of centres) if (!this.cyclicOk(c)) v++;
    // Crossings between touched edges and every other edge.
    const counted = new Set<string>();
    for (const e of edges) {
      const E = g.edges[e];
      const a = this.pos[E.u];
      const b = this.pos[E.v];
      const minX = Math.min(a.x, b.x);
      const maxX = Math.max(a.x, b.x);
      const minY = Math.min(a.y, b.y);
      const maxY = Math.max(a.y, b.y);
      for (let f = 0; f < g.edges.length; f++) {
        if (f === e) continue;
        const F = g.edges[f];
        if (F.u === E.u || F.u === E.v || F.v === E.u || F.v === E.v) continue;
        const c = this.pos[F.u];
        const d = this.pos[F.v];
        if (Math.max(c.x, d.x) < minX || Math.min(c.x, d.x) > maxX || Math.max(c.y, d.y) < minY || Math.min(c.y, d.y) > maxY)
          continue;
        const k = e < f ? `${e}-${f}` : `${f}-${e}`;
        if (counted.has(k)) continue;
        if (segmentsIntersect(a, b, c, d)) {
          counted.add(k);
          v++;
        }
      }
      // Stations too close to this edge.
      for (let x = minX - 1; x <= maxX + 1; x++) {
        for (let y = minY - 1; y <= maxY + 1; y++) {
          const k = this.occ.get(`${x},${y}`);
          if (k == null || k === E.u || k === E.v) continue;
          if (pointSegmentDistance(this.pos[k], a, b) < CLEARANCE) v++;
        }
      }
    }
    // Moved stations too close to edges they're not on.
    for (const n of set) {
      const p = this.pos[n];
      for (let f = 0; f < g.edges.length; f++) {
        const F = g.edges[f];
        if (F.u === n || F.v === n || edges.has(f)) continue;
        const c = this.pos[F.u];
        const d = this.pos[F.v];
        if (Math.max(c.x, d.x) < p.x - 1 || Math.min(c.x, d.x) > p.x + 1 || Math.max(c.y, d.y) < p.y - 1 || Math.min(c.y, d.y) > p.y + 1)
          continue;
        if (pointSegmentDistance(p, c, d) < CLEARANCE) v++;
      }
    }
    return v;
  }

  totalViolations(): number {
    let v = 0;
    const g = this.g;
    g.nodes.forEach((_, n) => {
      if (!this.cyclicOk(n)) v++;
    });
    for (let e = 0; e < g.edges.length; e++) {
      const E = g.edges[e];
      for (let f = e + 1; f < g.edges.length; f++) {
        const F = g.edges[f];
        if (F.u === E.u || F.u === E.v || F.v === E.u || F.v === E.v) continue;
        if (segmentsIntersect(this.pos[E.u], this.pos[E.v], this.pos[F.u], this.pos[F.v])) v++;
      }
      g.nodes.forEach((_, n) => {
        if (n === E.u || n === E.v) return;
        if (pointSegmentDistance(this.pos[n], this.pos[E.u], this.pos[E.v]) < CLEARANCE) v++;
      });
    }
    return v;
  }

  // --- moves -------------------------------------------------------------

  /** Moves nodes to new cells (the cells must be free or held by the moving nodes). */
  private place(nodes: number[], to: Pt[]): boolean {
    const moving = new Set(nodes);
    for (const p of to) {
      const k = this.occ.get(key(p));
      if (k != null && !moving.has(k)) return false;
    }
    const keys = new Set(to.map(key));
    if (keys.size !== to.length) return false;
    for (const n of nodes) this.occ.delete(key(this.pos[n]));
    nodes.forEach((n, i) => {
      this.pos[n] = to[i];
      this.occ.set(key(to[i]), n);
    });
    return true;
  }

  /** Tries a move; keeps it if it's better (fewer violations, or same and cheaper). */
  private tryMove(nodes: number[], to: Pt[], before: { cost: number; viol: number }): { cost: number; viol: number } | null {
    const from = nodes.map((n) => this.pos[n]);
    if (!this.place(nodes, to)) return null;
    const viol = this.localViolations(nodes);
    if (viol <= before.viol) {
      const cost = this.localCost(nodes);
      if (viol < before.viol || cost < before.cost - 1e-6) return { cost, viol };
    }
    this.place(nodes, from);
    return null;
  }

  /** One pass of single-station moves within `radius`. Returns the number of moves. */
  nodePass(radius: number): number {
    const g = this.g;
    let moves = 0;
    const order = g.nodes
      .map((_, n) => [n, this.localCost([n])] as const)
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .map((x) => x[0]);
    for (const n of order) {
      const here = this.pos[n];
      const before = { cost: this.localCost([n]), viol: this.localViolations([n]) };
      // Rank candidate cells by soft cost first (cheap), then check hard rules in that order.
      const cands: { p: Pt; cost: number }[] = [];
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dy = -radius; dy <= radius; dy++) {
          if (!dx && !dy) continue;
          const p = { x: here.x + dx, y: here.y + dy };
          if (this.occ.has(key(p))) continue;
          this.pos[n] = p;
          const cost = this.localCost([n]);
          this.pos[n] = here;
          if (before.viol > 0 || cost < before.cost - 1e-6) cands.push({ p, cost });
        }
      }
      cands.sort((a, b) => a.cost - b.cost || a.p.x - b.p.x || a.p.y - b.p.y);
      for (const c of cands.slice(0, 24)) {
        if (this.tryMove([n], [c.p], before)) {
          moves++;
          break;
        }
      }
    }
    return moves;
  }

  /** Moves each run of degree-2 stations as a block, and tries respacing it evenly. */
  chainPass(radius: number): number {
    let moves = 0;
    for (const chain of findChains(this.g)) {
      const inner = chain.slice(1, -1);
      if (!inner.length) continue;
      let before = { cost: this.localCost(inner), viol: this.localViolations(inner) };
      // Respace: put the inner stations evenly on an octilinear route between the ends.
      const a = this.pos[chain[0]];
      const b = this.pos[chain[chain.length - 1]];
      const spaced = respace(a, b, inner.length);
      if (spaced) {
        const r = this.tryMove(inner, spaced, before);
        if (r) {
          moves++;
          before = r;
        }
      }
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dy = -radius; dy <= radius; dy++) {
          if (!dx && !dy) continue;
          const to = inner.map((n) => ({ x: this.pos[n].x + dx, y: this.pos[n].y + dy }));
          const r = this.tryMove(inner, to, before);
          if (r) {
            moves++;
            before = r;
          }
        }
      }
    }
    return moves;
  }

  /**
   * Removes empty grid columns and rows where that keeps every edge's
   * direction (only horizontal edges may span a removed column, only
   * vertical ones a removed row).
   */
  compact(): number {
    let removed = 0;
    for (const axis of ['x', 'y'] as const) {
      const o = axis === 'x' ? 'y' : 'x';
      const values = this.pos.map((p) => p[axis]);
      const min = Math.min(...values);
      const max = Math.max(...values);
      const used = new Set(values);
      for (let c = max - 1; c > min; c--) {
        if (used.has(c)) continue;
        const blocked = this.g.edges.some((e) => {
          const a = this.pos[e.u];
          const b = this.pos[e.v];
          return Math.min(a[axis], b[axis]) < c && Math.max(a[axis], b[axis]) > c && a[o] !== b[o];
        });
        if (blocked) continue;
        this.occ.clear();
        for (const p of this.pos) if (p[axis] > c) p[axis] -= 1;
        this.pos.forEach((p, n) => this.occ.set(key(p), n));
        removed++;
      }
    }
    return removed;
  }

  run(opts: LayoutOptions = {}): GridLayout {
    const iterations = opts.iterations ?? 30;
    const r0 = opts.radius ?? 4;
    let quiet = 0;
    for (let i = 0; i < iterations; i++) {
      const radius = Math.max(1, Math.round(r0 * (1 - i / iterations)));
      let moves = this.nodePass(radius);
      moves += this.chainPass(Math.min(radius, 2));
      if (i % 3 === 2 || moves === 0) moves += this.compact();
      opts.onProgress?.(i + 1, iterations, this.pos.map((p) => ({ ...p })));
      quiet = moves === 0 && radius === 1 ? quiet + 1 : 0;
      if (quiet >= 2) break;
    }
    // Normalize so the layout starts at (0, 0).
    const minX = Math.min(...this.pos.map((p) => p.x));
    const minY = Math.min(...this.pos.map((p) => p.y));
    const positions = this.pos.map((p) => ({ x: p.x - minX, y: p.y - minY }));
    return { positions, cost: this.totalCost(), violations: this.totalViolations() };
  }
}

/**
 * Cells for `k` stations spaced evenly along an octilinear route from a to b
 * (straight if a→b is octilinear, else one bend), or null if they don't fit.
 */
export function respace(a: Pt, b: Pt, k: number): Pt[] | null {
  const v = sub(b, a);
  const steps = chebyshev(v);
  if (steps < k + 1) return null;
  // Route as a list of unit steps: diagonal steps first, then straight ones,
  // or the other way round if the route is octilinear anyway.
  const sx = Math.sign(v.x);
  const sy = Math.sign(v.y);
  const ax = Math.abs(v.x);
  const ay = Math.abs(v.y);
  const diag = Math.min(ax, ay);
  const unit: Pt[] = [];
  for (let i = 0; i < diag; i++) unit.push({ x: sx, y: sy });
  for (let i = 0; i < Math.max(ax, ay) - diag; i++) unit.push(ax > ay ? { x: sx, y: 0 } : { x: 0, y: sy });
  if (!isOctilinear(v)) {
    // Put the bend in the middle of the run of stations: straight half, diagonal, straight half.
    const straight = unit.slice(diag);
    const half = Math.floor(straight.length / 2);
    unit.splice(0, unit.length, ...straight.slice(0, half), ...unit.slice(0, diag), ...straight.slice(half));
  }
  const out: Pt[] = [];
  let p = { ...a };
  let walked = 0;
  for (let i = 1; i <= k; i++) {
    const target = Math.round((i * steps) / (k + 1));
    while (walked < target) {
      p = { x: p.x + unit[walked].x, y: p.y + unit[walked].y };
      walked++;
    }
    out.push({ ...p });
  }
  return out;
}

export function schematizeGrid(g: Graph, opts: LayoutOptions = {}): GridLayout {
  return new GridLayouter(g, opts.weights).run(opts);
}
