import { memo, useMemo } from 'react';
import { type Pt, dist, leftNormal, sub } from '../schematic/geometry.ts';
import type { SchematicLayout } from '../schematic/index.ts';
import type { Label } from '../schematic/labels.ts';
import { type Frame, frame } from '../schematic/routing.ts';
import { LINE_HEIGHT, routeInput, sizes } from './screen.ts';
import type { City } from '../types.ts';


type Props = {
  city: City;
  layout: SchematicLayout;
  /** Labels with positions relative to their station, in px. */
  labels: Label[];
  t: number;
  /** Zoom: screen px per map unit. Geometry is scaled here; strokes and text are not. */
  k: number;
  line: string | null;
  station: string | null;
  onLine: (id: string | null) => void;
  onStation: (id: string | null) => void;
};

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

const pathD = (pts: Pt[]) => pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('');

/** Orders ring centres into a chain (nearest neighbour from one end) for the interchange connector. */
function chain(points: Pt[]): Pt[] {
  if (points.length < 3) return points;
  let start = 0;
  let far = -1;
  for (let i = 0; i < points.length; i++) {
    for (let j = 0; j < points.length; j++) {
      const d = dist(points[i], points[j]);
      if (d > far) {
        far = d;
        start = i;
      }
    }
  }
  const left = points.filter((_, i) => i !== start);
  const out = [points[start]];
  while (left.length) {
    const last = out[out.length - 1];
    left.sort((a, b) => dist(a, last) - dist(b, last));
    out.push(left.shift()!);
  }
  return out;
}

export const MetroMap = memo(function MetroMap({ city, layout, labels, t, k, line, station, onLine, onStation }: Props) {
  const g = layout.graph;
  const colour = useMemo(() => new Map(city.lines.map((l) => [l.id, l.colour])), [city]);
  const f: Frame = useMemo(
    () => frame(routeInput(layout, k), t),
    [layout, t, k],
  );
  const { line: LINE_WIDTH, ring: RING, tick, compact } = sizes(k, layout.cell);
  const labelOf = useMemo(() => new Map(labels.map((l) => [l.id, l])), [labels]);
  const indexOf = useMemo(() => new Map(g.nodes.map((n, i) => [n.id, i])), [g]);
  // Neighbours of each station along each line, for tick direction.
  const along = useMemo(() => {
    const m = g.nodes.map(() => new Map<string, number[]>());
    for (const p of g.paths) {
      p.nodes.forEach((n, i) => {
        const list = m[n].get(p.line) ?? [];
        if (i > 0) list.push(p.nodes[i - 1]);
        if (i + 1 < p.nodes.length) list.push(p.nodes[i + 1]);
        m[n].set(p.line, list);
      });
    }
    return m;
  }, [g]);

  const labelOpacity = Math.max(0, Math.min(1, (t - 0.7) / 0.3));
  const gridOpacity = Math.max(0, t - 0.5) * 0.9;
  const dim = (lines: Iterable<string>) => (line && ![...lines].includes(line) ? 0.12 : 1);

  return (
    <g>
      {gridOpacity > 0 && layout.cell * k >= 16 && (
        <rect x={0} y={0} width={layout.width * k} height={layout.height * k} fill="url(#grid)" opacity={gridOpacity} />
      )}

      {/* Lines: a white casing under each so crossings and bundles read cleanly. */}
      {f.lines.map((pl, i) => {
        const c = colour.get(pl.line) ?? '#666';
        const light = luminance(c) > 0.55;
        const d = pathD(pl.points);
        return (
          <g key={i} opacity={dim([pl.line])} style={{ transition: 'opacity 200ms' }}>
            <path d={d} fill="none" stroke={light ? '#a8a8a8' : '#fff'} strokeWidth={LINE_WIDTH + (light ? 1.4 : 2.5)} strokeLinejoin="round" strokeLinecap="round" />
            <path d={d} fill="none" stroke={c} strokeWidth={LINE_WIDTH} strokeLinejoin="round" strokeLinecap="round" />
            <path
              d={d}
              fill="none"
              stroke="transparent"
              strokeWidth={18}
              className="hit"
              onClick={(e) => {
                e.stopPropagation();
                onLine(line === pl.line ? null : pl.line);
              }}
            />
          </g>
        );
      })}

      {/* Stations */}
      {g.nodes.map((n, i) => {
        const stops = f.stops[i];
        const lines = [...stops.keys()];
        const lab = labelOf.get(n.id);
        const selected = station === n.id;
        const op = dim(lines);
        const select = (e: React.MouseEvent) => {
          e.stopPropagation();
          onStation(selected ? null : n.id);
        };
        if (lines.length > 1) {
          const pts: Pt[] = [];
          for (const p of stops.values()) if (!pts.some((q) => dist(p, q) < 1)) pts.push(p);
          const ordered = compact ? [f.nodes[i]] : chain(pts);
          const d = pathD(ordered);
          return (
            <g key={n.id} opacity={op} onClick={select} className="station">
              {ordered.length > 1 && (
                <>
                  <path d={d} stroke="#000" strokeWidth={RING * 2 + RING * 0.85} strokeLinecap="round" strokeLinejoin="round" fill="none" />
                  <path d={d} stroke="#fff" strokeWidth={RING * 2} strokeLinecap="round" strokeLinejoin="round" fill="none" />
                </>
              )}
              {/* One ring where lines cross; a pill across a bundle of parallel lines. */}
              {ordered.length === 1 && <circle cx={ordered[0].x} cy={ordered[0].y} r={RING} fill="#fff" stroke="#000" strokeWidth={RING * 0.42} />}
              {selected && <circle cx={f.nodes[i].x} cy={f.nodes[i].y} r={RING + 9} className="pulse" />}
            </g>
          );
        }
        // Single-line station: a tick towards the label; termini get a bar across.
        const l = lines[0];
        const p = stops.get(l) ?? f.nodes[i];
        const nb = along[i].get(l) ?? [];
        const dir = nb.length >= 2 ? sub(f.nodes[nb[1]], f.nodes[nb[0]]) : nb.length ? sub(f.nodes[nb[0]], f.nodes[i]) : { x: 1, y: 0 };
        const nrm = leftNormal(dir);
        let side = 1;
        if (lab) {
          // Label boxes are relative to the station.
          const c = { x: lab.box.x + lab.box.w / 2, y: lab.box.y + lab.box.h / 2 };
          const s = c;
          side = nrm.x * s.x + nrm.y * s.y >= 0 ? 1 : -1;
        }
        const reach = LINE_WIDTH / 2 + tick;
        const terminus = nb.length < 2;
        const a = terminus ? { x: p.x - nrm.x * reach, y: p.y - nrm.y * reach } : p;
        const b = { x: p.x + nrm.x * reach * side, y: p.y + nrm.y * reach * side };
        const c = colour.get(l) ?? '#666';
        return (
          <g key={n.id} opacity={op} onClick={select} className="station">
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={c} strokeWidth={terminus ? LINE_WIDTH * 0.9 : LINE_WIDTH * 0.75} />
            <circle cx={p.x} cy={p.y} r={10} fill="transparent" />
            {selected && <circle cx={p.x} cy={p.y} r={RING + 9} className="pulse" />}
          </g>
        );
      })}

      {/* Labels follow their station during the morph and fade in near the schematic. */}
      {(labelOpacity > 0 || station) &&
        labels.map((lab) => {
          const i = indexOf.get(lab.id)!;
          const selected = station === lab.id;
          if ((labelOpacity === 0 || lab.hidden) && !selected) return null;
          const dx = f.nodes[i].x;
          const dy = f.nodes[i].y;
          const lines = [...f.stops[i].keys()];
          const interchange = lines.length > 1;
          return (
            <text
              key={lab.id}
              x={lab.x + dx}
              y={lab.y + dy}
              textAnchor={lab.anchor}
              className={`label${interchange ? ' interchange' : ''}${selected ? ' selected' : ''}`}
              opacity={selected ? 1 : labelOpacity * dim(lines)}
              onClick={(e) => {
                e.stopPropagation();
                onStation(selected ? null : lab.id);
              }}
            >
              {lab.lines.map((s, j) => (
                <tspan key={j} x={lab.x + dx} dy={j ? LINE_HEIGHT : 0}>
                  {s}
                </tspan>
              ))}
            </text>
          );
        })}
    </g>
  );
});
