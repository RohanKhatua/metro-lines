import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CITY_IDS, CITY_NAMES } from './app/cities.ts';
import { LINE_WIDTH, MetroMap, SPACING } from './app/MetroMap.tsx';
import { usePanZoom } from './app/usePanZoom.ts';
import { useLayout } from './app/useLayout.ts';
import { type Label, type Measure, approxMeasure, placeLabels } from './schematic/labels.ts';
import { frame } from './schematic/routing.ts';
import type { SchematicLayout } from './schematic/index.ts';

const FONT = '500 11px "Mona Sans", system-ui, sans-serif';

function cityFromHash(): string {
  const h = location.hash.replace(/^#\/?/, '').toLowerCase();
  return CITY_IDS.includes(h) ? h : 'bengaluru';
}

function canvasMeasure(): Measure {
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return approxMeasure(11);
    ctx.font = FONT;
    return (s) => ctx.measureText(s).width;
  } catch {
    return approxMeasure(11);
  }
}

function computeLabels(layout: SchematicLayout, measure: Measure): Label[] {
  const g = layout.graph;
  const f = frame({ g, order: layout.order, geo: layout.geo, schematic: layout.schematic, bends: layout.bends, spacing: SPACING }, 1);
  const neighbours = g.nodes.map(() => new Set<string>());
  for (const p of g.paths) {
    for (let i = 1; i < p.nodes.length; i++) {
      neighbours[p.nodes[i]].add(g.nodes[p.nodes[i - 1]].id);
      neighbours[p.nodes[i - 1]].add(g.nodes[p.nodes[i]].id);
    }
  }
  return placeLabels(
    g.nodes.map((n, i) => {
      const k = f.stops[i].size;
      let spread = 0;
      for (const p of f.stops[i].values()) spread = Math.max(spread, Math.hypot(p.x - f.nodes[i].x, p.y - f.nodes[i].y));
      return {
        id: n.id,
        name: n.name,
        at: f.nodes[i],
        radius: Math.max(spread + 6, k > 1 ? 8 : LINE_WIDTH / 2 + 5),
        priority: (k > 1 ? 10 : 0) + g.adj[i].length,
        neighbours: [...neighbours[i]],
      };
    }),
    { fontSize: 11, lineHeight: 13, measure, lines: f.lines.map((l) => l.points), lineHalfWidth: LINE_WIDTH / 2 + 1 },
  );
}

/** Space the floating panels take, so "fit" keeps the map clear of them. */
function insets() {
  return matchMedia('(max-width: 720px)').matches
    ? { top: 64, right: 12, bottom: 190, left: 12 }
    : { top: 20, right: 70, bottom: 20, left: 360 };
}

function fold(s: string) {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

export default function App() {
  const [cityId, setCityId] = useState(cityFromHash);
  const state = useLayout(cityId);
  const [t, setTState] = useState(0);
  const tRef = useRef(0);
  const setT = useCallback((v: number) => {
    tRef.current = v;
    setTState(v);
  }, []);
  const [line, setLine] = useState<string | null>(null);
  const [station, setStation] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [legendOpen, setLegendOpen] = useState(false);
  const [fontsReady, setFontsReady] = useState(false);
  const { ref, view, animating, fit, zoomBy } = usePanZoom<HTMLDivElement>();
  const anim = useRef<number>(0);

  useEffect(() => {
    const onHash = () => {
      cancelAnimationFrame(anim.current);
      setCityId(cityFromHash());
      setLine(null);
      setStation(null);
      setQuery('');
      setT(0);
    };
    addEventListener('hashchange', onHash);
    document.fonts?.ready.then(() => setFontsReady(true));
    return () => removeEventListener('hashchange', onHash);
  }, [setT]);

  const animateTo = useCallback((target: number, ms = 1400) => {
    cancelAnimationFrame(anim.current);
    const from = tRef.current;
    const start = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / ms);
      const e = p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2;
      setT(from + (target - from) * e);
      if (p < 1) anim.current = requestAnimationFrame(step);
    };
    anim.current = requestAnimationFrame(step);
  }, [setT]);

  const ready = state.status === 'ready' ? state : null;
  const layout = ready?.layout;
  const city = ready?.city ?? (state.status === 'loading' ? state.city : undefined);

  // New city: fit, then morph from the ground into the diagram.
  useEffect(() => {
    if (!layout) return;
    // The layout includes label padding; fit the stations themselves a bit tighter.
    fit(60, 60, layout.width - 120, layout.height - 120, { inset: insets() });
    const id = setTimeout(() => animateTo(1, 1600), 450);
    return () => clearTimeout(id);
  }, [layout, fit, animateTo]);

  const labels = useMemo(
    () => (layout ? computeLabels(layout, fontsReady ? canvasMeasure() : approxMeasure(11)) : []),
    [layout, fontsReady],
  );

  const stations = useMemo(() => {
    if (!layout || !city) return [];
    const linesAt = layout.graph.nodes.map(() => new Set<string>());
    for (const p of layout.graph.paths) for (const n of p.nodes) linesAt[n].add(p.line);
    return layout.graph.nodes.map((n, i) => ({ id: n.id, name: n.name, index: i, lines: [...linesAt[i]] }));
  }, [layout, city]);

  const results = useMemo(() => {
    const q = fold(query.trim());
    if (!q) return [];
    return stations
      .filter((s) => fold(s.name).includes(q))
      .sort((a, b) => Number(!fold(a.name).startsWith(q)) - Number(!fold(b.name).startsWith(q)) || a.name.localeCompare(b.name))
      .slice(0, 8);
  }, [query, stations]);

  const lineById = useMemo(() => new Map(city?.lines.map((l) => [l.id, l]) ?? []), [city]);

  const focusStation = useCallback(
    (id: string | null) => {
      setStation(id);
      if (!id || !layout) return;
      const i = layout.graph.nodes.findIndex((n) => n.id === id);
      const p = layout.schematic[i];
      const q = layout.geo[i];
      const x = q.x + (p.x - q.x) * t;
      const y = q.y + (p.y - q.y) * t;
      fit(x - 160, y - 160, 320, 320, { animate: true, maxK: 2.2, inset: insets() });
    },
    [layout, t, fit],
  );

  const selected = station ? stations.find((s) => s.id === station) : undefined;
  const selectedLine = line ? lineById.get(line) : undefined;
  const fetched = city ? new Date(city.osmBase).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '';

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <a href="https://rohankhatua.dev" className="home" aria-label="rohankhatua.dev">
            <svg className="mark" viewBox="0 0 32 32" aria-hidden="true">
              <path d="M4 25h8l15-15" fill="none" stroke="var(--accent)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M6 6l20 20" fill="none" stroke="var(--ink)" strokeWidth="4" strokeLinecap="round" />
              <circle cx="16" cy="16" r="4.5" fill="#fff" stroke="var(--ink)" strokeWidth="2.6" />
            </svg>
          </a>
          <div>
            <h1>Metro Lines</h1>
            <p className="tag">Real networks from OpenStreetMap, redrawn as schematic maps.</p>
          </div>
        </div>
        <nav className="cities" aria-label="City">
          {CITY_IDS.map((id) => (
            <a key={id} href={`#${id}`} className={id === cityId ? 'on' : ''} aria-current={id === cityId ? 'page' : undefined}>
              {CITY_NAMES[id] ?? id}
            </a>
          ))}
        </nav>
      </header>

      <main
        className="stage"
        ref={ref}
        onClick={() => {
          setLine(null);
          setStation(null);
        }}
      >
        {layout && city && (
          <svg className="map" role="img" aria-label={`${city.network}, ${city.city}: schematic map`}>
            <defs>
              <pattern id="grid" x={140 % layout.cell} y={140 % layout.cell} width={layout.cell} height={layout.cell} patternUnits="userSpaceOnUse">
                <circle cx={0} cy={0} r={1.3} fill="#d9d9d9" />
              </pattern>
            </defs>
            <g
              transform={`translate(${view.x} ${view.y}) scale(${view.k})`}
              style={animating ? { transition: 'transform 500ms cubic-bezier(.2,.7,.2,1)' } : undefined}
            >
              <MetroMap
                city={city}
                layout={layout}
                labels={labels}
                t={t}
                line={line}
                station={station}
                onLine={setLine}
                onStation={focusStation}
              />
            </g>
          </svg>
        )}
        {state.status === 'loading' && (
          <div className="status">
            <span className="spinner" aria-hidden="true" />
            {state.city ? `Schematizing ${state.city.network}… ${Math.round(state.progress * 100)}%` : 'Loading…'}
          </div>
        )}
        {state.status === 'error' && <div className="status error">Couldn’t draw this map: {state.message}</div>}

        <div className="zoom" data-no-pan onClick={(e) => e.stopPropagation()}>
          <button onClick={() => zoomBy(1.6)} aria-label="Zoom in">+</button>
          <button onClick={() => zoomBy(1 / 1.6)} aria-label="Zoom out">−</button>
          <button onClick={() => layout && fit(60, 60, layout.width - 120, layout.height - 120, { animate: true, inset: insets() })} aria-label="Fit map" className="fit">
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" fill="none" stroke="currentColor" strokeWidth="1.8" />
            </svg>
          </button>
        </div>

        <div className="search" data-no-pan onClick={(e) => e.stopPropagation()}>
          <input
            type="search"
            placeholder="Find a station"
            value={query}
            aria-label="Find a station"
            onChange={(e) => {
              setQuery(e.target.value);
              setSearchOpen(true);
            }}
            onFocus={() => setSearchOpen(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results[0]) {
                focusStation(results[0].id);
                setQuery(results[0].name);
                setSearchOpen(false);
                (e.target as HTMLInputElement).blur();
              } else if (e.key === 'Escape') setSearchOpen(false);
            }}
          />
          {searchOpen && results.length > 0 && (
            <ul className="results">
              {results.map((r) => (
                <li key={r.id}>
                  <button
                    onClick={() => {
                      focusStation(r.id);
                      setQuery(r.name);
                      setSearchOpen(false);
                    }}
                  >
                    <span className="dots">
                      {r.lines.map((l) => (
                        <i key={l} style={{ background: lineById.get(l)?.colour }} />
                      ))}
                    </span>
                    {r.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <section className="panel" data-no-pan onClick={(e) => e.stopPropagation()}>
          {selected ? (
            <div className="card">
              <div className="card-head">
                <h2>{selected.name}</h2>
                <button className="x" onClick={() => setStation(null)} aria-label="Close">
                  ×
                </button>
              </div>
              <ul className="chips">
                {selected.lines.map((l) => (
                  <li key={l}>
                    <button onClick={() => setLine(line === l ? null : l)} className={line === l ? 'on' : ''}>
                      <i style={{ background: lineById.get(l)?.colour }} />
                      {lineById.get(l)?.name}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            city && (
              <div className="card">
                <div className="card-head">
                  <h2>
                    {city.network} <span className="muted">{city.city}</span>
                  </h2>
                  <button className="legend-toggle" onClick={() => setLegendOpen((o) => !o)} aria-expanded={legendOpen}>
                    {city.lines.length} lines
                  </button>
                </div>
                <ul className={`legend${legendOpen ? ' open' : ''}`}>
                  {city.lines.map((l) => (
                    <li key={l.id}>
                      <button onClick={() => setLine(line === l.id ? null : l.id)} className={line === l.id ? 'on' : ''}>
                        <i style={{ background: l.colour }} />
                        {l.name}
                      </button>
                    </li>
                  ))}
                </ul>
                {selectedLine && <p className="hint">Showing {selectedLine.name}. Tap the map to clear.</p>}
              </div>
            )
          )}

          <div className="morph">
            <div className="seg" role="group" aria-label="Layout">
              <button className={t < 0.5 ? 'on' : ''} onClick={() => animateTo(0, 1100)}>
                Geographic
              </button>
              <button className={t >= 0.5 ? 'on' : ''} onClick={() => animateTo(1, 1100)}>
                Schematic
              </button>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.001}
              value={t}
              aria-label="Morph between geographic and schematic"
              disabled={!layout}
              onChange={(e) => {
                cancelAnimationFrame(anim.current);
                setT(+e.target.value);
              }}
            />
          </div>
          {layout && (
            <p className="stats">
              {layout.graph.nodes.length} stations · {layout.graph.edges.length} links · {layout.stats.bends} bends
              {ready && !ready.cached ? ` · laid out in ${(layout.stats.ms / 1000).toFixed(1)} s` : ''}
            </p>
          )}
        </section>
      </main>

      <footer className="credit">
        Map data ©{' '}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          OpenStreetMap contributors
        </a>
        , ODbL{fetched && ` · ${fetched}`} · Not an official map ·{' '}
        <a href="https://github.com/RohanKhatua/metro-lines" target="_blank" rel="noreferrer">
          Source
        </a>
      </footer>
    </div>
  );
}
