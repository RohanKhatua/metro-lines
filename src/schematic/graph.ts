// Builds the station graph: one node per station, one edge per pair of
// consecutive stations, with every line that runs along it. Shared track
// between lines becomes a single edge carrying several lines.

import type { City } from '../types.ts';
import { type Pt } from './geometry.ts';

export type GraphNode = { id: string; name: string; geo: Pt; lat: number; lon: number };
export type GraphEdge = { u: number; v: number; lines: string[] };
export type LinePath = { line: string; nodes: number[] };

export type Graph = {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Edge indices incident to each node. */
  adj: number[][];
  paths: LinePath[];
  /** Line ids in display order. */
  lineOrder: string[];
};

/** Local equirectangular projection in metres, y pointing down (south). */
export function project(lat: number, lon: number, lat0: number, lon0: number): Pt {
  const k = Math.cos((lat0 * Math.PI) / 180);
  return { x: (lon - lon0) * 111320 * k, y: -(lat - lat0) * 110574 };
}

export function buildGraph(city: City): Graph {
  const used = new Set(city.lines.flatMap((l) => l.paths.flat()));
  const stations = city.stations.filter((s) => used.has(s.id));
  const lat0 = stations.reduce((t, s) => t + s.lat, 0) / stations.length;
  const lon0 = stations.reduce((t, s) => t + s.lon, 0) / stations.length;
  const index = new Map<string, number>();
  const nodes: GraphNode[] = stations.map((s, i) => {
    index.set(s.id, i);
    return { id: s.id, name: s.name, lat: s.lat, lon: s.lon, geo: project(s.lat, s.lon, lat0, lon0) };
  });

  const edgeIndex = new Map<string, number>();
  const edges: GraphEdge[] = [];
  const adj: number[][] = nodes.map(() => []);
  const paths: LinePath[] = [];
  for (const line of city.lines) {
    for (const p of line.paths) {
      const ids = p.map((id) => index.get(id)).filter((i): i is number => i != null);
      const seq = ids.filter((n, i) => i === 0 || n !== ids[i - 1]);
      if (seq.length < 2) continue;
      paths.push({ line: line.id, nodes: seq });
      for (let i = 1; i < seq.length; i++) {
        const u = Math.min(seq[i - 1], seq[i]);
        const v = Math.max(seq[i - 1], seq[i]);
        const key = `${u}-${v}`;
        let e = edgeIndex.get(key);
        if (e == null) {
          e = edges.length;
          edgeIndex.set(key, e);
          edges.push({ u, v, lines: [] });
          adj[u].push(e);
          adj[v].push(e);
        }
        if (!edges[e].lines.includes(line.id)) edges[e].lines.push(line.id);
      }
    }
  }
  return { nodes, edges, adj, paths, lineOrder: city.lines.map((l) => l.id) };
}

export function other(e: GraphEdge, n: number): number {
  return e.u === n ? e.v : e.u;
}

/** Lines that stop at each node. */
export function nodeLines(g: Graph): Set<string>[] {
  const out = g.nodes.map(() => new Set<string>());
  for (const p of g.paths) for (const n of p.nodes) out[n].add(p.line);
  return out;
}

/**
 * Maximal runs of degree-2 stations between "key" stations (termini,
 * junctions). Each chain lists its nodes from one key station to the other.
 */
export function chains(g: Graph): number[][] {
  const deg = g.adj.map((a) => a.length);
  const seen = new Set<number>();
  const out: number[][] = [];
  const walk = (start: number, firstEdge: number) => {
    const chain = [start];
    let prev = start;
    let e = firstEdge;
    for (;;) {
      seen.add(e);
      const next = other(g.edges[e], prev);
      chain.push(next);
      if (deg[next] !== 2 || next === start) break;
      const ne = g.adj[next].find((x) => x !== e)!;
      if (seen.has(ne)) break;
      prev = next;
      e = ne;
    }
    return chain;
  };
  g.nodes.forEach((_, n) => {
    if (deg[n] === 2) return;
    for (const e of g.adj[n]) if (!seen.has(e)) out.push(walk(n, e));
  });
  // Rings with no key station at all.
  g.edges.forEach((edge, e) => {
    if (!seen.has(e)) out.push(walk(edge.u, e));
  });
  return out;
}
