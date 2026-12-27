import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CITY_IDS, CITY_NAMES } from './app/cities.ts';
import { MetroMap } from './app/MetroMap.tsx';
import { PassportPanel } from './app/PassportPanel.tsx';
import { RidePanel } from './app/RidePanel.tsx';
import { FONT, FONT_SIZE, computeLabels, labelZoom } from './app/screen.ts';
import { matchStations } from './app/search.ts';
import { type Ends, TripPanel } from './app/TripPanel.tsx';
import { usePanZoom } from './app/usePanZoom.ts';
import { useLayout } from './app/useLayout.ts';
import { usePassport } from './app/usePassport.ts';
import { useRide } from './app/useRide.ts';
import { platform } from './platform/index.ts';
import { type Measure, approxMeasure } from './schematic/labels.ts';
import { nearestStation, planTrip } from './trip/route.ts';
import { reached } from './trip/tracker.ts';

/** Trips are planned in this city only. */
const TRIP_CITY = 'bengaluru';

/** `#city`, or `#bengaluru/from/to` for a trip. */
function readHash(): { city: string; ends: Ends } {
  const [h, from, to] = location.hash.replace(/^#\/?/, '').toLowerCase().split('/');
  const city = CITY_IDS.includes(h) ? h : TRIP_CITY;
  return { city, ends: { from: from || null, to: to || null } };
}

function canvasMeasure(): Measure {
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return approxMeasure(FONT_SIZE);
    ctx.font = FONT;
    return (s) => ctx.measureText(s).width;
  } catch {
    return approxMeasure(FONT_SIZE);
  }
}

/** Space the floating panels take, so "fit" keeps the map clear of them. */
function insets() {
  return matchMedia('(max-width: 720px)').matches
    ? { top: 64, right: 12, bottom: (document.querySelector<HTMLElement>('.panel')?.offsetHeight ?? 166) + 24, left: 12 }
    : { top: 20, right: 70, bottom: 20, left: 360 };
}

/** Room for the station names at both ends of a trip as well. */
function tripInsets() {
  const i = insets();
  return { ...i, top: i.top + 20, left: i.left + 30, right: i.right + 30 };
}

export default function App() {
  const [cityId, setCityId] = useState(() => readHash().city);
  const [ends, setEnds] = useState<Ends>(() => readHash().ends);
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
  const [passportOpen, setPassportOpen] = useState(false);
  const controls = useRide();
  const { ride } = controls;
  const { passport, add: addStamps } = usePassport();
  const { ref, view, fit, zoomBy } = usePanZoom<HTMLDivElement>();
  const anim = useRef<number>(0);

  useEffect(() => {
    const onHash = () => {
      cancelAnimationFrame(anim.current);
      const h = readHash();
      setCityId(h.city);
      setEnds(h.ends);
      setPassportOpen(false);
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
    // On a small screen a big network would put stations a few px apart; open
    // on its busiest part instead (Fit still shows the whole network).
    const xs = layout.schematic.map((p) => p.x).sort((a, b) => a - b);
    const ys = layout.schematic.map((p) => p.y).sort((a, b) => a - b);
    const focus = { x: xs[xs.length >> 1], y: ys[ys.length >> 1] };
    const phone = matchMedia('(max-width: 720px)').matches;
    fit(60, 60, layout.width - 120, layout.height - 120, { inset: insets(), minK: phone ? 20 / layout.cell : 0, focus });
    const id = setTimeout(() => animateTo(1, 1600), 450);
    return () => clearTimeout(id);
  }, [layout, fit, animateTo]);

  // Labels are placed per zoom step (√2 apart), so pinching and panning
  // don't re-place them on every frame.
  const zoomStep = labelZoom(view.k);
  const stations = useMemo(() => {
    if (!layout || !city) return [];
    const linesAt = layout.graph.nodes.map(() => new Set<string>());
    for (const p of layout.graph.paths) for (const n of p.nodes) linesAt[n].add(p.line);
    return layout.graph.nodes.map((n, i) => ({ id: n.id, name: n.name, index: i, lines: [...linesAt[i]] }));
  }, [layout, city]);

  const results = useMemo(() => matchStations(stations, query).slice(0, 8), [query, stations]);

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

  // Trips. Ids from a shared link may be unknown; those count as not chosen.
  const tripCity = city?.id === TRIP_CITY ? city : null;
  const known = useMemo<Ends>(() => {
    const ok = (id: string | null) => (tripCity?.stations.some((s) => s.id === id) ? id : null);
    return { from: ok(ends.from), to: ok(ends.to) };
  }, [tripCity, ends]);
  const planned = useMemo(() => (tripCity && known.from && known.to ? planTrip(tripCity, known.from, known.to) : null), [tripCity, known]);
  const trip = tripCity ? (ride?.trip ?? planned) : null;

  const labels = useMemo(() => {
    if (!layout) return [];
    const ends = new Set(trip?.legs.flatMap((l) => [trip.stops[l.from].id, trip.stops[l.to].id]));
    return computeLabels(layout, zoomStep, fontsReady ? canvasMeasure() : approxMeasure(FONT_SIZE), ends);
  }, [layout, fontsReady, zoomStep, trip]);

  const chooseEnds = useCallback((e: Ends) => {
    setEnds(e);
    setStation(null);
    setLine(null);
    history.replaceState(null, '', `#${TRIP_CITY}${e.from && e.to ? `/${e.from}/${e.to}` : ''}`);
  }, []);

  const replan = async () => {
    const to = ride?.trip.to ?? null;
    try {
      const here = await platform.locateOnce();
      if (tripCity) chooseEnds({ from: nearestStation(tripCity, here.lat, here.lon).id, to });
    } catch {
      chooseEnds({ from: null, to });
    }
    controls.close();
  };

  // Stamp stations as the ride is known to pass them.
  const stops = ride ? reached(ride).length : 0;
  useEffect(() => {
    if (ride && stops) addStamps(reached(ride));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when another stop is reached
  }, [stops, ride?.trip, addStamps]);

  // Show the whole trip when it changes.
  const tripKey = trip ? `${trip.from}/${trip.to}` : '';
  useEffect(() => {
    if (!layout || !trip) return;
    const at = trip.stops.map((s) => layout.schematic[layout.graph.nodes.findIndex((n) => n.id === s.id)]);
    const xs = at.map((p) => p.x);
    const ys = at.map((p) => p.y);
    const [x, y] = [Math.min(...xs) - 80, Math.min(...ys) - 80];
    // After the first fit and once the panel has its new height.
    const id = setTimeout(() => fit(x, y, Math.max(...xs) + 80 - x, Math.max(...ys) + 80 - y, { animate: true, maxK: 2.2, inset: tripInsets() }), 60);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the trip's ends
  }, [layout, tripKey, fit]);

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
              <circle cx="16" cy="16" r="4.5" fill="var(--paper)" stroke="var(--ink)" strokeWidth="2.6" />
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
              <pattern
                id="grid"
                x={(140 * view.k) % (layout.cell * view.k)}
                y={(140 * view.k) % (layout.cell * view.k)}
                width={layout.cell * view.k}
                height={layout.cell * view.k}
                patternUnits="userSpaceOnUse"
              >
                <circle cx={0} cy={0} r={1.3} fill="var(--dots)" />
              </pattern>
            </defs>
            {/* Only the pan is a transform; MetroMap scales the geometry itself so strokes and text keep their pixel size. */}
            <g transform={`translate(${view.x} ${view.y})`}>
              <MetroMap
                city={city}
                layout={layout}
                labels={labels}
                t={t}
                k={view.k}
                line={line}
                station={station}
                trip={trip}
                at={tripCity && (ride?.status === 'riding' || ride?.status === 'arrived') ? ride.at : null}
                stamped={passportOpen ? passport : null}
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

        {controls.alert && (
          <div className="alert" role="alert" data-no-pan onClick={(e) => e.stopPropagation()}>
            <div>
              <b>{controls.alert.title}</b>
              <p>{controls.alert.body}</p>
            </div>
            <button className="x" onClick={controls.dismiss} aria-label="Dismiss">
              ×
            </button>
          </div>
        )}

        <section className="panel" data-no-pan onClick={(e) => e.stopPropagation()}>
          {ride && !tripCity ? (
            <a className="back" href={`#${TRIP_CITY}`}>
              Back to your ride
            </a>
          ) : null}
          {tripCity && passportOpen ? (
            <PassportPanel city={tripCity} passport={passport} onClose={() => setPassportOpen(false)} />
          ) : tripCity && ride ? (
            <RidePanel city={tripCity} controls={controls} onReplan={() => void replan()} />
          ) : selected ? (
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
              {tripCity && (
                <div className="actions">
                  <button className="quiet" onClick={() => chooseEnds({ from: selected.id, to: known.to === selected.id ? null : known.to })}>
                    From here
                  </button>
                  <button className="quiet" onClick={() => chooseEnds({ from: known.from === selected.id ? null : known.from, to: selected.id })}>
                    To here
                  </button>
                </div>
              )}
            </div>
          ) : (
            city && (
              <div className="card">
                <div className="card-head">
                  <h2>
                    {city.network} <span className="muted">{city.city}</span>
                  </h2>
                  {tripCity && (
                    <button className="link" onClick={() => setPassportOpen(true)}>
                      Passport
                    </button>
                  )}
                  <button className="legend-toggle" onClick={() => setLegendOpen((o) => !o)} aria-expanded={legendOpen}>
                    {city.lines.length} lines
                  </button>
                </div>
                <ul className={`legend${legendOpen ? ' open' : ''}`} hidden={!!planned}>
                  {city.lines.map((l) => (
                    <li key={l.id}>
                      <button onClick={() => setLine(line === l.id ? null : l.id)} className={line === l.id ? 'on' : ''}>
                        <i style={{ background: l.colour }} />
                        {l.name}
                      </button>
                    </li>
                  ))}
                </ul>
                {tripCity && <TripPanel city={tripCity} ends={known} trip={planned} onEnds={chooseEnds} onStart={controls.start} />}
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
          {layout && !trip && (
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
