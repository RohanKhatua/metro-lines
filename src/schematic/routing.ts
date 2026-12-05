// Turns grid positions into drawable lines: picks the bend for edges that
// aren't octilinear, orders the lines that share an edge so they don't cross
// needlessly, and offsets each line sideways within its bundle.

import { other, type Graph } from './graph.ts';
import {
  type Pt,
  add,
  angleDiff,
  angle,
  bendOptions,
  dist,
  leftNormal,
  lerp,
  lineIntersection,
  scale,
  sub,
  turn,
} from './geometry.ts';

/** For each edge, the bend point (grid coords) or null if the edge is straight. */
export function chooseBends(g: Graph, pos: Pt[]): (Pt | null)[] {
  // Which neighbour a line continues to on the far side of a node, for scoring bends.
  const through = g.nodes.map(() => [] as [number, number][]);
  for (const p of g.paths) {
    for (let i = 1; i + 1 < p.nodes.length; i++) through[p.nodes[i]].push([p.nodes[i - 1], p.nodes[i + 1]]);
  }
  return g.edges.map((e) => {
    const a = pos[e.u];
    const b = pos[e.v];
    const opts = bendOptions(sub(b, a));
    if (!opts.length) return null;
    let best: Pt | null = null;
    let bestScore = Infinity;
    for (const o of opts) {
      const bend = add(a, o);
      // Sum of turn angles where lines enter/leave this edge, plus the bend itself.
      let score = angleDiff(angle(sub(bend, a)), angle(sub(b, bend)));
      for (const [end, first] of [
        [e.u, bend],
        [e.v, bend],
      ] as const) {
        const far = other(e, end);
        for (const [x, y] of through[end]) {
          const nb = x === far ? y : y === far ? x : null;
          if (nb == null) continue;
          score += angleDiff(angle(sub(pos[end], pos[nb])), angle(sub(first, pos[end])));
        }
      }
      if (score < bestScore - 1e-9) {
        bestScore = score;
        best = bend;
      }
    }
    return best;
  });
}

/** Next node after travelling prev → cur on `line`, or null at a terminus. */
function continuation(g: Graph, line: string, prev: number, cur: number): number | null {
  for (const p of g.paths) {
    if (p.line !== line) continue;
    const n = p.nodes;
    for (let i = 0; i + 1 < n.length; i++) {
      if (n[i] === prev && n[i + 1] === cur && i + 2 < n.length) return n[i + 2];
      if (n[i] === cur && n[i + 1] === prev && i - 1 >= 0) return n[i - 1];
    }
  }
  return null;
}

/**
 * Compares two lines sharing edge from→to: follows both until they part, then
 * the one that turns further left goes on the left. Returns <0 if `a` is left.
 */
function compareAlong(g: Graph, pos: Pt[], a: string, b: string, from: number, to: number): number {
  let prev = from;
  let cur = to;
  for (let steps = 0; steps < g.nodes.length; steps++) {
    const na = continuation(g, a, prev, cur);
    const nb = continuation(g, b, prev, cur);
    if (na == null || nb == null) return 0;
    if (na !== nb) {
      const dir = sub(pos[cur], pos[prev]);
      return turn(dir, sub(pos[na], pos[cur])) - turn(dir, sub(pos[nb], pos[cur]));
    }
    prev = cur;
    cur = na;
  }
  return 0;
}

/** Lines on each edge, ordered left to right when travelling u → v. */
export function orderLines(g: Graph, pos: Pt[]): string[][] {
  const rank = new Map(g.lineOrder.map((l, i) => [l, i]));
  return g.edges.map((e) =>
    [...e.lines].sort((a, b) => {
      const fwd = compareAlong(g, pos, a, b, e.u, e.v);
      if (Math.abs(fwd) > 1e-9) return fwd;
      const back = compareAlong(g, pos, a, b, e.v, e.u);
      if (Math.abs(back) > 1e-9) return -back;
      return rank.get(a)! - rank.get(b)!;
    }),
  );
}

/** Offsets a polyline sideways (positive = left of travel), joining corners. */
export function offsetPolyline(pts: Pt[], d: number): Pt[] {
  if (d === 0) return pts.map((p) => ({ ...p }));
  const segs: [Pt, Pt][] = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const n = scale(leftNormal(sub(pts[i + 1], pts[i])), d);
    segs.push([add(pts[i], n), add(pts[i + 1], n)]);
  }
  const out: Pt[] = [segs[0][0]];
  for (let i = 0; i + 1 < segs.length; i++) {
    const x = lineIntersection(segs[i][0], segs[i][1], segs[i + 1][0], segs[i + 1][1]);
    if (x && dist(x, pts[i + 1]) < Math.abs(d) * 4) out.push(x);
    else out.push(segs[i][1], segs[i + 1][0]);
  }
  out.push(segs[segs.length - 1][1]);
  return out;
}

export type Frame = {
  /** Station positions, px. */
  nodes: Pt[];
  /** Per line path: the drawn polyline. */
  lines: { line: string; points: Pt[] }[];
  /** Where each line passes each station: node index → line → point. */
  stops: Map<string, Pt>[];
};

export type RouteInput = {
  g: Graph;
  /** Lines per edge, left to right along u → v. */
  order: string[][];
  geo: Pt[];
  schematic: Pt[];
  /** Schematic bend points per edge (px), or null. */
  bends: (Pt | null)[];
  spacing: number;
};

/** Geometry of the map at morph position t (0 = geographic, 1 = schematic). */
export function frame(input: RouteInput, t: number): Frame {
  const { g, order, geo, schematic, bends, spacing } = input;
  const nodes = geo.map((p, i) => lerp(p, schematic[i], t));
  // Offset polyline of each (edge, line), in the edge's u → v direction.
  const edgeLines = g.edges.map((e, i) => {
    const a = nodes[e.u];
    const b = nodes[e.v];
    const pts = bends[i] ? [a, lerp(lerp(geo[e.u], geo[e.v], 0.5), bends[i]!, t), b] : [a, b];
    const k = order[i].length;
    return new Map(order[i].map((l, slot) => [l, offsetPolyline(pts, ((k - 1) / 2 - slot) * spacing)]));
  });
  const edgeOf = new Map<string, number>();
  g.edges.forEach((e, i) => edgeOf.set(`${e.u}-${e.v}`, i));

  const stops = g.nodes.map(() => new Map<string, Pt>());
  const lines = g.paths.map((p) => {
    const out: Pt[] = [];
    for (let i = 0; i + 1 < p.nodes.length; i++) {
      const u = p.nodes[i];
      const v = p.nodes[i + 1];
      const e = edgeOf.get(`${Math.min(u, v)}-${Math.max(u, v)}`)!;
      let seg = edgeLines[e].get(p.line)!;
      if (u > v) seg = [...seg].reverse();
      if (!stops[u].has(p.line)) stops[u].set(p.line, seg[0]);
      if (!stops[v].has(p.line)) stops[v].set(p.line, seg[seg.length - 1]);
      if (!out.length) {
        out.push(...seg);
        continue;
      }
      const last = out[out.length - 1];
      if (dist(last, seg[0]) < 0.01) {
        out.push(...seg.slice(1));
        continue;
      }
      // Join the bundle offsets at the station: meet where the two pieces' lines cross.
      const x = out.length >= 2 ? lineIntersection(out[out.length - 2], last, seg[0], seg[1]) : null;
      if (x && dist(x, nodes[u]) < spacing * 3) {
        out[out.length - 1] = x;
        out.push(...seg.slice(1));
      } else {
        out.push(...seg);
      }
    }
    return { line: p.line, points: out };
  });
  return { nodes, lines, stops };
}
