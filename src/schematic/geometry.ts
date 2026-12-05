// Small 2D helpers shared by the layout, routing and label steps.
// Screen convention throughout: x grows right, y grows down.

export type Pt = { x: number; y: number };

export const EIGHTH = Math.PI / 4;

export function sub(a: Pt, b: Pt): Pt {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function add(a: Pt, b: Pt): Pt {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function scale(a: Pt, k: number): Pt {
  return { x: a.x * k, y: a.y * k };
}

export function len(a: Pt): number {
  return Math.hypot(a.x, a.y);
}

export function dist(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function lerp(a: Pt, b: Pt, t: number): Pt {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function angle(v: Pt): number {
  return Math.atan2(v.y, v.x);
}

/** Absolute difference between two angles, in [0, π]. */
export function angleDiff(a: number, b: number): number {
  let d = Math.abs(a - b) % (2 * Math.PI);
  if (d > Math.PI) d = 2 * Math.PI - d;
  return d;
}

/** How far a direction is from the nearest of the eight octilinear ones, in [0, π/8]. */
export function octilinearDeviation(v: Pt): number {
  const a = angle(v);
  const r = a - Math.round(a / EIGHTH) * EIGHTH;
  return Math.abs(r);
}

/** True if an integer grid vector is horizontal, vertical or exactly diagonal. */
export function isOctilinear(v: Pt): boolean {
  return v.x === 0 || v.y === 0 || Math.abs(v.x) === Math.abs(v.y);
}

/** Chebyshev length: a diagonal step counts as one, like stations on a 45° run. */
export function chebyshev(v: Pt): number {
  return Math.max(Math.abs(v.x), Math.abs(v.y));
}

/**
 * The two ways to draw a non-octilinear vector as one diagonal and one
 * straight (horizontal or vertical) piece, as the bend point relative to the start.
 * For an octilinear vector there is no bend and this returns [].
 */
export function bendOptions(v: Pt): Pt[] {
  if (isOctilinear(v)) return [];
  const ax = Math.abs(v.x);
  const ay = Math.abs(v.y);
  const sx = Math.sign(v.x);
  const sy = Math.sign(v.y);
  const d = Math.min(ax, ay);
  // Diagonal first, then straight; or straight first, then diagonal.
  const diagFirst = { x: sx * d, y: sy * d };
  const straightFirst = ax > ay ? { x: sx * (ax - d), y: 0 } : { x: 0, y: sy * (ay - d) };
  return [diagFirst, straightFirst];
}

function orient(a: Pt, b: Pt, c: Pt): number {
  const v = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  return Math.abs(v) < 1e-9 ? 0 : Math.sign(v);
}

function onSegment(a: Pt, b: Pt, p: Pt): boolean {
  return (
    Math.min(a.x, b.x) - 1e-9 <= p.x &&
    p.x <= Math.max(a.x, b.x) + 1e-9 &&
    Math.min(a.y, b.y) - 1e-9 <= p.y &&
    p.y <= Math.max(a.y, b.y) + 1e-9
  );
}

/** Closed segment intersection, including touching and collinear overlap. */
export function segmentsIntersect(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return true;
  if (o1 === 0 && onSegment(a, b, c)) return true;
  if (o2 === 0 && onSegment(a, b, d)) return true;
  if (o3 === 0 && onSegment(c, d, a)) return true;
  if (o4 === 0 && onSegment(c, d, b)) return true;
  return false;
}

export function pointSegmentDistance(p: Pt, a: Pt, b: Pt): number {
  const ab = sub(b, a);
  const l2 = ab.x * ab.x + ab.y * ab.y;
  if (l2 === 0) return dist(p, a);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2));
  return dist(p, { x: a.x + ab.x * t, y: a.y + ab.y * t });
}

/** Intersection of the infinite lines through a→b and c→d, or null if parallel. */
export function lineIntersection(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const r = sub(b, a);
  const s = sub(d, c);
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  return { x: a.x + r.x * t, y: a.y + r.y * t };
}

/** Unit normal on the left of travel along v (screen coordinates). */
export function leftNormal(v: Pt): Pt {
  const l = len(v) || 1;
  return { x: v.y / l, y: -v.x / l };
}

/** Signed turn from direction a to direction b, in (-π, π]; negative is a left turn on screen. */
export function turn(a: Pt, b: Pt): number {
  return Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
}

export type Rect = { x: number; y: number; w: number; h: number };

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Distance from a segment to a rectangle (0 if they touch). */
export function segmentRectDistance(a: Pt, b: Pt, r: Rect): number {
  const inside = (p: Pt) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
  if (inside(a) || inside(b)) return 0;
  const c = [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ];
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const p = c[i];
    const q = c[(i + 1) % 4];
    if (segmentsIntersect(a, b, p, q)) return 0;
    best = Math.min(best, pointSegmentDistance(p, a, b), pointSegmentDistance(a, p, q), pointSegmentDistance(b, p, q));
  }
  return best;
}
