# Ride companion: design

Status: waiting for Rohan's approval.

## Why

On a metro ride you keep checking the route board so you don't miss your stop.
Metro Lines should do the watching: plan the trip, follow the ride, and nudge
you one stop early. The idea comes from
[Nammove](https://x.com/manju_mjn/status/2137188080662778251), a Bengaluru
Metro app.

Decided by Rohan: recreate it inside Metro Lines; it must work from the pocket
and on the website; one codebase for the website and a phone app.

## Goals

- Plan a trip between any two connected stations, in all ten cities.
- One stop before each change and before the destination, tell the rider. In
  the app this works with the phone locked; on the website, with the page open.
- Work without a connection.
- Collect a stamp for each station ridden through.

**Non-goals:** fares, scheduled departures, live train positions, accounts,
sync, Kannada and other scripts, store release.

**Anti-goals:** a nudge that arrives late or never without saying so; an
estimate shown as if it were a timetable; Nammove's name, logo or artwork; a
slower or busier map for people who only want to look at it.

## Approaches

| | For | Against |
|---|---|---|
| **1. Website + Capacitor app, same code (picked by Rohan)** | Real location with the phone locked; one set of screens and ride logic | The pocket nudge needs the app installed |
| 2. Website only, server sends timed push | Nothing to install beyond a home-screen icon | Can't see delays; needs a signal at the moment of the nudge; needs a server |
| 3. Website + separate native apps | Most native feel | Everything written two more times |

## What the rider sees

**Plan.** The bottom panel gains From and To with a swap button. Fill them by
search, by "nearest station" (asks for location), or from a station's card
("From here", "To here"). The route lights up in both the geographic and
schematic views; everything else fades. The panel lists each leg: line,
direction to board ("toward Challaghatta"), stops, where to change, and a total
such as "about 14 min, excluding waiting". The trip is in the URL, so it can be
shared.

    Baiyappanahalli  ⇄  Cubbon Park
    about 14 min, excluding waiting · 6 stops · no changes
    ● Purple Line toward Challaghatta
      Swami Vivekananda Road … Mahatma Gandhi Road
    ◉ Get off at Cubbon Park
    [ Start ride ]

**Ride.** "Start ride" explains why location is needed, then asks. The panel
shows the next station, stops to go, time left, a progress bar in the line's
colour, and how the position is known: "GPS", "Estimated" or "Confirmed by
you". "I'm at…" sets the station by hand. "End ride" is always visible. The map
shows the rider's position. A ride survives a reload or app restart.

    Purple Line · toward Challaghatta
    Next: Trinity                 about 7 min left
    ━━━━━━━━━━━━──────────        3 stops to go
    Estimated · I'm at…           End ride

**Nudge.** "Next stop: Cubbon Park. Get ready to get off." For a change: "Next
stop: Majestic. Change to the Green Line toward Silk Institute." Once per
change or destination. On the website it is a banner and sound, plus vibration
where supported; in the app, a system notification.

**Passport.** Stations stamped out of the total, by city and line. Stamped
stations are also marked on the map while the passport is open.

**Dark mode** follows the system setting. Offline and app views use the site's
existing type and black-and-white style.

## Rules

**Routes.** Fewest estimated minutes, with a penalty of about 5 minutes per
change so a slightly faster trip with more changes doesn't win. A line's
branches are separate services: moving between them counts as a change unless
one path covers both stations. Copenhagen's circle line wraps around.

**Walking links.** Some interchanges are separate stations in the data. A
hand-checked list joins them, shown as a walk: New Delhi and its Airport
Express terminal; Andheri (West) and D. N. Nagar; Gundavali and Western Express
Highway; Farragut North and Farragut West; Bencoolen and Bras Basah. They are
not guessed from distance.

**No route.** Kolkata's data has three separate networks. Mumbai's has three,
and the walking links join two of them. Between unconnected stations, say "No
metro route between these stations".

**Time estimates.** From distance between stations plus a fixed stop time.
Always shown as "about". Check them against a few known trips; Baiyappanahalli
to Cubbon Park should be near 14 minutes.

**Following the ride.** Progress moves forward along the planned route.
- A location reading counts only if it is recent, accurate enough (about 150 m)
  and near the route. One stray reading can't skip stations.
- When readings stop, progress continues from the time estimates and is
  labelled "Estimated". The next good reading or a tap on "I'm at…" corrects it,
  backwards too.
- The clock starts when the train is seen moving, or when the rider confirms
  they have left.
- If good readings stay well away from the route, say "You seem to be off this
  route" and offer to re-plan from the nearest station.

**When the nudge fires.** On reaching the stop before the change or
destination; for a one-stop leg, on leaving. In the app a notification is also
always booked with the phone for the estimated time and rebooked at each
update, so a tunnel or a paused app can't silence it. Both share one id, so the
rider gets one alert. A nudge based on the estimate says "Estimated".

**Stamps.** A station is stamped once the ride passes it by GPS or
confirmation. Stations passed only by estimate are stamped when a later
reading, or confirming arrival, shows the ride got there.

**Privacy.** Location stays on the device, is used only during a ride or for
"nearest station", and is never saved. Tracking stops when the ride ends, or by
itself an hour after the expected arrival.

**Permission refused.** The ride still works from estimates and "I'm at…". If
notifications are refused, say plainly that the pocket nudge won't work.

## Limits to state in the product

- Website: "Keep this page open. For nudges with your phone locked, use the
  app." It holds the screen awake during a ride.
- Passports on the website and in the app are separate, as there are no
  accounts.

## How it is built

Rohan's decision: one codebase, with a Capacitor app. The rest are my calls.

- `src/trip/`: route search and the ride tracker as pure TypeScript with tests,
  as `src/schematic/` is. The tracker takes events (start, reading, tick,
  confirm) and returns the new state, so whole rides can be replayed in tests.
- `src/platform/`: one small interface for location, nudges, keeping awake and
  saving, with a browser version and an app version. Only this folder knows
  about Capacitor.
- New screens are their own components, not more code in `App.tsx`.
- The map's fixed colours become variables so dark mode reaches them.
- Website offline: a service worker keeps the app shell, plus city files once
  opened. The font is served from the site instead of Google.
- App: built files and all ten cities are inside it. Capacitor 9,
  `@capacitor-community/background-geolocation` 2,
  `@capacitor/local-notifications`. App id `dev.rohankhatua.metro`.
  `ios/` and `android/` are committed; signing files are not.

## Delivery

1. **Website** pull request: trip, ride, passport, offline, dark mode.
2. **App** pull request: iPhone and Android projects, locked-phone nudge, and
   README steps to install each.

## Checks

- Tests: routes in all ten cities, including branches, the circle line, walking
  links and "no route"; replayed rides with a clean signal, a tunnel, a stray
  reading, a missed start, a correction and a one-stop leg; exactly one nudge
  per change or destination.
- Existing lint, type-check, tests and build.
- By eye at 390 px and 1440 px, light and dark, and offline.
- App: simulated rides in the iPhone Simulator and Android Emulator with the
  screen locked.
- **Only Rohan can do:** sign in to Xcode for iPhone installs, and take one
  real ride with the phone locked. Until then the pocket nudge is described as
  untested on a real train.

## Left to the builder

Exact thresholds, layout details, the sound, and how the time estimate is
tuned.
