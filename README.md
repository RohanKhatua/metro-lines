# Metro Lines

**[metro.rohankhatua.dev](https://metro.rohankhatua.dev)**

A good metro map reduces a whole city to coloured lines and dots. Metro Lines
does that reduction automatically: it takes a real metro network from
OpenStreetMap and computes an **octilinear schematic** of it (every segment
horizontal, vertical or at 45°, stations evenly spaced, the network's shape
and topology kept), then draws it as a metro diagram.

- Line colours come from the OSM `colour` tags; interchanges are white rings,
  joined into a pill where parallel lines share a station.
- A slider morphs between the geographic layout and the schematic one.
- Search for a station to find it; click a line to pick it out.
- Pan and zoom with a mouse, trackpad or touch.
- In Bengaluru: plan a trip, follow the ride, get a nudge one stop early, and
  collect a stamp for every station you ride through.
- Works offline once opened, and follows the system's dark mode.

Cities: Bengaluru (Namma Metro), Chennai, Copenhagen, Delhi, Kolkata, Lisbon,
Mumbai, Singapore, Vienna and Washington.

## How the layout works

The pipeline is in [`src/schematic/`](src/schematic), pure TypeScript with
tests. It runs in a Web Worker in the browser (well under a second for Delhi's
245 stations) and the result is cached in `localStorage`.

1. **Station graph** ([`graph.ts`](src/schematic/graph.ts)). One node per
   station, one edge per pair of consecutive stations. Track that several
   lines share becomes a single edge carrying all of them. Runs of degree-2
   stations between termini and junctions are collected as *chains*.
2. **Grid layout** ([`layout.ts`](src/schematic/layout.ts)). Multicriteria
   hill climbing on an integer grid, after Stott, Rodgers et al.,
   *Automatic Metro Map Layout Using Multicriteria Optimization* (IEEE TVCG,
   2011). Stations start at their geographic position, scaled so a typical
   edge is two cells, and snapped to free cells. Each pass then tries moving
   every station to each free cell within a radius (shrinking from 4 to 1),
   most expensive stations first, and keeps a move if it lowers the cost
   without breaking a hard rule. Chains are also moved as one block, and
   re-spaced evenly along an octilinear route between their end stations.
   Empty grid columns and rows are removed where that keeps every edge's
   direction.

   | Soft criterion | Cost |
   | --- | --- |
   | Octilinearity | an edge not at a multiple of 45° (it then needs a bend) |
   | Edge length | an edge longer than one step (diagonal steps count as one) |
   | Direction | an edge pointing away from where it points on the ground |
   | Line bends | a line turning at a station: 45° is cheap, 135° expensive |

   Hard rules, which a move may never make worse: two stations never share a
   cell; no new edge crossings; the clockwise order of a station's neighbours
   stays as on the ground (so the map keeps the city's topology); no station
   sits on or right next to an edge it isn't part of.
3. **Routing** ([`routing.ts`](src/schematic/routing.ts)). An edge that is
   still not octilinear is drawn as one diagonal and one straight piece, with
   the bend on the side that keeps lines straightest through its stations.
   Lines that share an edge are ordered by following them until they part:
   the one that turns further left takes the left side, so bundles fan out
   without crossing. Each line is offset sideways within its bundle and the
   offsets are mitred at bends.
4. **Labels** ([`labels.ts`](src/schematic/labels.ts)). Greedy placement:
   interchanges first, each label tries eight positions (and a two-line
   version of a long name) and takes the one that covers the fewest lines,
   stations and other labels, preferring the same side as its neighbours.
   Lines, rings and text are drawn at a fixed size in screen pixels, and
   labels are re-placed at each zoom step: zoomed out, a label that would hit
   another label is hidden, keeping junctions and termini first and then
   stations spread evenly along each run; zooming in shows them all.

The morph interpolates each station between its two positions and redraws the
bundles at every frame.

## The ride companion

Trips are for Bengaluru only. The logic is in [`src/trip/`](src/trip), pure
TypeScript with tests that replay whole rides:

- [`route.ts`](src/trip/route.ts) finds the quickest trip with few changes.
  Times are estimated from distance; there is no timetable or fare data.
- [`tracker.ts`](src/trip/tracker.ts) follows the ride from location readings,
  taps on "I'm at…" and, when there is no signal, the estimated times. It
  ignores single stray readings and decides when to nudge.
- [`src/platform/`](src/platform) is the only code that touches location, sound
  and storage.

Location is used only during a ride or to find the nearest station. It never
leaves the device and coordinates are never saved. A browser can't follow you
with the phone locked, so the page has to stay open during a ride; the phone
app can.

[Architecture and plan](docs/superpowers/plans/2026-12-27-ride-companion.md) ·
[design](docs/superpowers/specs/2026-12-27-ride-companion-design.md)

## Data and licence

Station and line data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
available under the [Open Database Licence (ODbL)](https://opendatacommons.org/licenses/odbl/).
The files in [`data/`](data) are a derived database under the same licence.

The app never calls OpenStreetMap at runtime. `scripts/fetch-city.ts` queries
the Overpass API once per city (trying several public mirrors with
exponential backoff) and writes a compact normalized file,
`data/<city>.json`: lines with name, colour and ordered station ids (one list
per branch), and stations with name and coordinates. Normalizing merges stop
positions and platforms into stations (same stop area, or same name within
700 m), drops lines tagged as under construction, and folds the two
directions of a route, short turns and skipped stops into one path.

This is not an official map of any network, and it doesn't use any
operator's map design.

## Add a city

1. Add an entry to [`scripts/cities.ts`](scripts/cities.ts): a bounding box,
   the OSM `route` values to include (usually `subway`), and a regex for the
   `network` tag. `stripName` removes noise such as "Metro Station" from
   station names; `colours` fills in a line OSM has no colour for.
2. `bun run fetch-city <id>` fetches it and writes `data/<id>.json`. The raw
   response is kept in `.cache/`, so you can tune the config and re-run with
   `--offline`.
3. Add the display name to `CITY_NAMES` in `src/app/cities.ts`.
4. `bun run test` checks that every city in `data/` lays out with every edge
   drawable, no stations sharing a cell, and no more crossings than on the
   ground. Then look at it with `bun dev`.

## Develop

```sh
bun install
bun dev             # http://localhost:5173
bun run test        # vitest
bun run lint && bun run type-check
bun run build
```

### The phone app

The same code in [Capacitor](https://capacitorjs.com), in [`ios/`](ios) and
[`android/`](android). [`native.ts`](src/platform/native.ts) follows the ride
with the phone locked and books each nudge with the phone, so it is shown even
if the app is paused. The app keeps its own passport, separate from the
website's. Android leaves it out of backups; an iPhone backup includes it.

`bun run app` builds the site and copies it into both projects. Run it after
every change, and before opening either project for the first time. It needs
Node 24 or newer.

- **iPhone:** open `ios/App/App.xcodeproj` in Xcode, choose your team under
  *Signing & Capabilities*, plug in the phone and press Run. With a free Apple
  ID the app stops opening after 7 days; press Run again to renew it.
- **Android:** open `android/` in Android Studio and press Run, or
  `cd android && ./gradlew assembleDebug` (JDK 21 or newer) and install
  `app/build/outputs/apk/debug/app-debug.apk`.

Every push to `main` deploys to Cloudflare Workers (static assets, no Worker
script) through `.github/workflows/deploy.yml`.
