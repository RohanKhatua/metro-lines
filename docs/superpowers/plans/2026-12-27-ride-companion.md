# Ride Companion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Plan a Namma Metro trip, follow the ride, and get a nudge one stop early, on metro.rohankhatua.dev and in an iPhone/Android app with the phone locked.

**Architecture:** One Vite + React app. Trip logic is pure TypeScript: a router and an event-driven ride tracker with no clock, GPS or DOM inside. A small `Platform` interface has a browser and a Capacitor implementation, so the same build is the website and the app.

**Tech Stack:** TypeScript 7, React 19, Vite 8, Vitest 5, vite-plugin-pwa 2 (Workbox 7), Capacitor 9, Cloudflare Workers static assets.

**Spec:** [2026-12-27-ride-companion-design.md](../specs/2026-12-27-ride-companion-design.md)

---

# Part A: Architecture

## A1. The whole system

```mermaid
flowchart TB
  subgraph build["One codebase, one Vite build"]
    UI["React UI<br/>App, TripPanel, RidePanel, PassportPanel"]
    HOOK["useRide / usePassport<br/>feeds events in, performs effects"]
    CORE["src/trip: pure logic<br/>route.ts, tracker.ts, passport.ts"]
    MAP["src/schematic + MetroMap<br/>existing map engine"]
    PORT{{"Platform interface"}}
    UI --> HOOK --> CORE
    UI --> MAP
    HOOK --> PORT
  end
  PORT --> WEB["web.ts<br/>Geolocation, Wake Lock,<br/>Web Audio, localStorage"]
  PORT --> NATIVE["native.ts<br/>background location,<br/>local notifications, Preferences"]
  DATA[("data/bengaluru.json<br/>from OpenStreetMap")] --> CORE
  DATA --> MAP
  build --> CF["Cloudflare Workers<br/>static assets + service worker"]
  build --> CAP["Capacitor shell<br/>iOS WKWebView / Android WebView"]
```

There is no server, database or account. After the first load nothing on the
network is needed, and there is no endpoint a location could be sent to.

## A2. Tech stack

| Layer | Choice | Why this | Rejected |
|---|---|---|---|
| Language | TypeScript 7 | Already used; one language for logic and both targets | – |
| UI | React 19 | Already used | – |
| State | `useReducer`-style tracker in one hook | One ride at a time; a store library adds nothing | Redux, Zustand, XState |
| Build | Vite 8 | Already used | – |
| Offline | `vite-plugin-pwa` 2 / Workbox | Generates the hashed file list; hand-written lists go stale | Hand-written service worker |
| Font | `@fontsource-variable/mona-sans` | Works offline; no request to Google | Google Fonts link |
| App shell | Capacitor 9 | Runs the existing build; native plugins for the two things browsers can't do | Expo/React Native (rewrite the SVG map), Swift + Kotlin (write it twice) |
| Locked-phone location | `@capacitor-community/background-geolocation` 2 | Open source; foreground service on Android, background location on iOS | Transistorsoft SDK (paid licence for Android release builds) |
| Booked nudges | `@capacitor/local-notifications` 9 | The OS delivers them even if the app is paused | Web Push (server, signal needed) |
| App storage | `@capacitor/preferences` 9 | The OS may clear a WebView's `localStorage` | SQLite (a few KB of data) |
| Tests | Vitest 5 | Already used; rides are replayed as event lists | – |
| Hosting | Cloudflare Workers static assets | Already used | – |

Capacitor packages arrive only in the second pull request. The website bundle
loads `native.ts` with a dynamic import, so visitors never download it.

## A3. Modules and dependency rule

```
src/trip/            pure: no DOM, clock, storage or React
  route.ts           Bengaluru network → trip (legs, stops, times)
  tracker.ts         (ride, event) → ride; which nudges fire or are booked
  passport.ts        set of stamped stations, progress per line
src/platform/
  types.ts           Platform interface
  index.ts           picks web or native once, at start
  web.ts
  native.ts          only file that imports Capacitor (PR 2)
src/app/
  useRide.ts         events in, effects out, saved after every change
  usePassport.ts
  TripPanel.tsx  RidePanel.tsx  StationPicker.tsx  PassportPanel.tsx
```

Imports go one way: `app → platform`, `app → trip`. `trip` imports only
`types.ts`. This is what lets a 40-minute ride run as a millisecond test.

## A4. Routing

Dijkstra over `(station, line, direction)` states. With 88 stations and 4 lines
that is under 200 states, so it runs on each selection with no index or worker.

- Ride edge cost: `RUN = distance × 1.1 / 11.5 m/s`, plus `DWELL = 25 s`. The
  1.1 covers curves between stations; the data has stations, not track.
- Change cost: `CHANGE = 300 s`, at a station where the lines meet.
- Direction names the terminus: "toward Challaghatta".

The constants are fitted, not measured. The anchor is Baiyappanahalli to Cubbon
Park at about 14 minutes; every figure is shown as "about".

## A5. The ride tracker

```mermaid
stateDiagram-v2
  [*] --> waiting: start
  waiting --> riding: "Train has left", or seen moving along the route
  riding --> riding: reading / tick / "I'm at…"
  riding --> arrived: reading or tap at the destination
  waiting --> ended: End ride
  riding --> ended: End ride, or 1 h past expected arrival
  arrived --> [*]
  ended --> [*]
```

A ride is a straight list of stops with cumulative seconds and metres. Position
is a single number, `at`: `3.4` means 40% of the way from stop 3 to stop 4. Two
anchors are kept apart:

- **verified**: the last position known from GPS or a tap. Only this earns stamps
  and arrives.
- **shown** (`at`): verified, moved on by the timetable estimate as time passes.

**A reading goes through four gates:**

1. *Usable*: at most 30 s old, accuracy 150 m or better.
2. *On route*: within 800 m of the route. Stations are joined by straight lines,
   so a curved track can truly be hundreds of metres off. Three misses over
   60 s or more set `offRoute`.
3. *Placed*: projected onto the nearest segment; where the route doubles back
   near a change, the candidate closest to `at` wins; within 200 m of a station
   it snaps to that station.
4. *Plausible*: reachable from the verified position at 25 m/s plus 200 m.
   Otherwise it is held until a second reading at least 5 s later agrees within
   one stop. One stray reading can't skip stations.

Small backward steps (under 300 m) between GPS readings are jitter and ignored.
Larger ones, and any correction of an estimate, are applied.

**Leaving** is detected from 250 m of progress at 4 m/s or more, so walking to
the platform doesn't start the clock.

## A6. How the nudge survives a tunnel

```mermaid
sequenceDiagram
  participant GPS
  participant T as Tracker
  participant OS as Phone OS
  T->>OS: book "Next stop: Cubbon Park" for 6:52 (estimate)
  GPS->>T: reading, a minute late
  T->>OS: rebook same id for 6:53
  Note over GPS,T: tunnel: no readings, app may be paused
  OS-->>OS: 6:53 arrives, OS shows the booked nudge
  GPS->>T: signal returns at MG Road
  T->>T: already nudged on time, stay quiet
```

Every state change recomputes the full list of remaining nudges and hands it to
the platform, which replaces what was booked. The nudge id is derived from the
stop's index, so live and booked versions are the same notification. If a
reading later shows an *estimated* nudge was early, it is armed again.

| | Page/app open | Locked or in background |
|---|---|---|
| Website | banner, sound, vibration where supported | none; the page says so |
| iPhone app | notification | location mode keeps the app running; the booked nudge is the fallback |
| Android app | notification | foreground service keeps it running; the booked nudge is the fallback |

Android holds a booked notification for minutes unless the app may use exact
alarms. From Android 13 the app declares `USE_EXACT_ALARM`, granted on install
and meant for apps that depend on exact times (Google Play reviews its use). On
Android 12 exact times are off until the rider allows "Alarms & reminders" in
settings; without that, a nudge can be minutes late when there is no signal and
the phone is locked, because Android slows the paused app down.

## A7. Storage and privacy

| Key | Contents | Lifetime |
|---|---|---|
| `metro-lines:ride` | trip ids, times, anchors, nudges sent | until the ride ends |
| `metro-lines:passport` | station ids and first-stamped dates | until cleared |
| `metro-lines:<city>:…` | cached map layout (exists today) | until data changes |

Coordinates are never written: a reading becomes a position along the route and
is dropped. Saved values carry `v: 1`; anything unreadable is ignored.

## A8. Offline

The service worker precaches the app, the font and all ten cities (about
460 KB in total, under 100 KB of it city data). Updates wait for the next visit, never mid-ride. It is not
registered inside the app, whose files are already on the phone.

## A9. When things go wrong

| Failure | Behaviour |
|---|---|
| Location refused | Ride runs on estimates and "I'm at…", and says so |
| Underground at the start | "Train has left" button starts the clock; until then the page says no nudge is set |
| Notifications refused (app) | Shown on the ride panel: the pocket nudge won't work |
| App killed mid-ride | Booked nudge still fires; on reopening the ride resumes from saved anchors |
| Train held in a tunnel | Estimated nudge is early and labelled; re-armed when GPS returns |
| Wrong train or direction | Off-route message with a re-plan button |
| Storage blocked | Works for the visit; nothing kept |

---

# Part B: Plan

## Global Constraints

- Ride features appear only for Bengaluru (`cityId === 'bengaluru'`); the other nine cities are unchanged.
- No fares, scheduled departures, accounts, sync or Kannada.
- Every time is written "about N min"; estimated positions are labelled "Estimated".
- Never use Nammove's name, logo or artwork in the product.
- Location never leaves the device and coordinates are never saved.
- One nudge per change or destination, re-armed only as in A6.
- Package manager is Bun, exact versions in `package.json`.
- Checks: `bun run lint && bun run type-check && bun run test && bun run build`.

## Review Focus

1. Ride started underground with no GPS: no nudge is possible until "Train has left", and the panel must say so. (Task 2, Task 4)
2. Phone's app paused past the booked time, then resumed: no second alert. (Task 6: the platform knows what the phone already showed)
3. Page reloaded mid-ride, or a corrupt saved ride: resumes at the right place, or starts clean. (Task 3)
4. From and To the same, or an unknown station in a shared link: no crash, fields stay editable. (Task 1, Task 4)
5. One-stop leg after a change: the nudge comes on leaving, not before boarding. (Task 2)

## Website pull request

### Task 1: Routes

**Files:** Create `src/trip/route.ts`, `src/trip/route.test.ts`

**Interfaces:** Produces
```ts
type Stop = { id: string; name: string; lat: number; lon: number; s: number; m: number; changeS: number };
type Leg = { line: string; lineName: string; toward: string; from: number; to: number }; // indexes into stops
type Trip = { from: string; to: string; stops: Stop[]; legs: Leg[]; seconds: number };
function planTrip(city: City, from: string, to: string): Trip | null;
function nearestStation(city: City, lat: number, lon: number): { id: string; metres: number };
function metresBetween(a: LatLon, b: LatLon): number;
```
`s`/`m` are cumulative arrival time and distance; `changeS` is time spent changing there.

- [x] Tests: Baiyappanahalli → Cubbon Park is one leg, 6 stops, "Challaghatta", 12–16 min; Whitefield → Bommasandra uses Purple, Green, Yellow; all 88 × 87 pairs return a trip whose legs join up, reverse time equal; same or unknown station returns `null`.
- [x] See them fail, implement A4, see them pass, commit.

### Task 2: Ride tracker

**Files:** Create `src/trip/tracker.ts`, `src/trip/tracker.test.ts`

**Interfaces:** Consumes `Trip`. Produces
```ts
type Source = 'gps' | 'estimated' | 'confirmed';
type Ride = { v: 1; trip: Trip; status: 'waiting' | 'riding' | 'arrived' | 'ended'; at: number; source: Source; offRoute: boolean; /* anchors, held reading, nudges */ };
type RideEvent =
  | { type: 'depart' | 'tick' | 'end'; now: number }
  | { type: 'reading'; now: number; lat: number; lon: number; accuracy: number; time: number }
  | { type: 'confirm'; now: number; stop: number };
type Nudge = { id: number; stop: number; at: number; title: string; body: string; estimated: boolean };
function startRide(trip: Trip, now: number): Ride;
function step(ride: Ride, e: RideEvent): { ride: Ride; fire: Nudge[] };
function bookings(ride: Ride, now: number): Nudge[];
function secondsLeft(ride: Ride, now: number): number;
function reached(ride: Ride): string[]; // station ids for the passport
```

- [x] Tests, replaying rides: clean signal nudges once, at Mahatma Gandhi Road; tunnel gives an estimated nudge near the due time; stray reading ignored, two agreeing readings accepted; no clock before leaving, and `bookings` empty; walking doesn't start it; confirm moves back and re-arms; one-stop leg; change text names line and direction; off route; ends an hour after expected arrival; estimates never arrive or stamp.
- [x] See them fail, implement A5/A6, see them pass, commit.

### Task 3: Passport, platform and hooks

**Files:** Create `src/trip/passport.ts` + test, `src/platform/{types,index,web}.ts`, `src/app/{useRide,usePassport}.ts`; test `src/trip/saved.test.ts`

**Interfaces:** Produces
```ts
interface Platform {
  kind: 'web' | 'native';
  watch(on: (r: Reading) => void, fail: (why: 'denied' | 'unavailable') => void): Promise<() => void>;
  locateOnce(): Promise<Reading>;
  prepareNudges(): Promise<boolean>;       // ask permission / unlock audio
  fire(n: Nudge): void;
  book(all: Nudge[]): Promise<void>;       // replaces everything booked
  keepAwake(on: boolean): void;
  load(key: string): Promise<string | null>;
  save(key: string, value: string | null): Promise<void>;
}
function parseRide(raw: string | null): Ride | null;
function parsePassport(raw: string | null): Passport;
```

- [x] Tests: `parseRide` returns `null` for garbage, wrong `v` and finished rides, and round-trips a live one; stamps keep their first date; progress per line counts interchanges on both lines.
- [x] Implement, pass, commit.

### Task 4: Screens and map

**Files:** Create `src/app/{TripPanel,RidePanel,StationPicker,PassportPanel}.tsx`; modify `src/App.tsx`, `src/app/MetroMap.tsx`, `src/index.css`

- [x] `MetroMap` gains `route` (edges and stations to keep lit), `position` (station pair and fraction) and `stamped`; everything off the route fades to 0.12.
- [x] Trip in the URL as `#bengaluru/<from>/<to>`; unknown ids are ignored.
- [x] Panels as sketched in the spec; dark mode through CSS variables, including the map's fixed colours.
- [x] Look at 390 px and 1440 px, light and dark, with a simulated ride. Commit.

### Task 5: Offline and docs

**Files:** Modify `vite.config.ts`, `index.html`, `src/main.tsx`, `README.md`; create icons in `public/`

- [x] Self-host the font; add the manifest and service worker (A8).
- [x] Load the built site, go offline, reload, plan a trip. Commit, push, open the pull request.

## App pull request

### Task 6: Capacitor app

**Files:** Create `src/platform/native.ts`, `capacitor.config.ts`, `ios/`, `android/`; modify `package.json`, `README.md`

- [x] App id `dev.rohankhatua.metro`, `webDir: dist`, `android.useLegacyBridge: true` (without it Android stops readings after 5 minutes in the background).
- [x] iOS: `UIBackgroundModes: location` and the two location messages. Android: notification and exact-alarm permissions.
- [x] `book` cancels then schedules by id; `fire` stays quiet if that id's booked time has passed.
- [x] Simulated ride with the screen locked in both simulators; confirm one nudge. Commit, push, open the pull request.

**Left for Rohan:** sign in to Xcode to install on an iPhone, and one real ride with the phone locked.
