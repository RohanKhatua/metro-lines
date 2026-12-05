// The networks scripts/fetch-city.ts knows how to fetch. Each entry selects the
// route relations of one metro system inside a bounding box.

export type CityConfig = {
  id: string;
  /** City name shown in the app. */
  city: string;
  /** The network's everyday name. */
  network: string;
  /** [south, west, north, east] in degrees. */
  bbox: [number, number, number, number];
  /** OSM `route` values to include. */
  routes: string[];
  /** Regex the relation's `network` tag must match (case-insensitive). */
  networkMatch: string;
  /** Regex applied to station names to drop noise like "Metro Station". */
  stripName?: string;
  /** Line colours to use when OSM has none or several, keyed by line ref. */
  colours?: Record<string, string>;
  /** Regex for `network` values to leave out even if `networkMatch` matches. */
  excludeNetwork?: string;
  /** Route relation ids to leave out (test runs, planned lines tagged as built). */
  skipRoutes?: number[];
};

const METRO_SUFFIX = '\\s*(metro station|metro stn\\.?|metro|station)$';

export const CITIES: CityConfig[] = [
  {
    id: 'bengaluru',
    city: 'Bengaluru',
    network: 'Namma Metro',
    bbox: [12.7, 77.3, 13.3, 77.9],
    routes: ['subway'],
    networkMatch: 'Namma Metro',
    stripName: METRO_SUFFIX,
    // OSM tags the Purple Line both #e542de and #8E24AA; the first is hard to
    // tell from the Pink Line, so use the second.
    colours: { Purple: '#8e24aa' },
  },
  {
    id: 'delhi',
    city: 'Delhi',
    network: 'Delhi Metro',
    bbox: [28.3, 76.8, 28.95, 77.55],
    routes: ['subway', 'light_rail'],
    networkMatch: 'Delhi Metro|DMRC',
    stripName: METRO_SUFFIX,
  },
  {
    id: 'mumbai',
    city: 'Mumbai',
    network: 'Mumbai Metro',
    bbox: [18.85, 72.75, 19.35, 73.15],
    routes: ['subway', 'light_rail'],
    networkMatch: 'Mumbai Metro',
    excludeNetwork: 'Navi Mumbai',
    stripName: METRO_SUFFIX,
  },
  {
    id: 'chennai',
    city: 'Chennai',
    network: 'Chennai Metro',
    bbox: [12.8, 80.05, 13.25, 80.35],
    routes: ['subway', 'light_rail'],
    networkMatch: 'Chennai Metro',
    // Line 2A is an airport–Central service pattern over Blue and Green Line track.
    skipRoutes: [18214852, 18214853],
    stripName: METRO_SUFFIX,
  },
  {
    id: 'kolkata',
    city: 'Kolkata',
    network: 'Kolkata Metro',
    bbox: [22.4, 88.2, 22.75, 88.55],
    routes: ['subway', 'light_rail'],
    networkMatch: 'Kolkata Metro',
    stripName: METRO_SUFFIX,
  },
  {
    id: 'singapore',
    city: 'Singapore',
    network: 'MRT',
    bbox: [1.2, 103.6, 1.48, 104.05],
    routes: ['subway'],
    networkMatch: 'MRT|Mass Rapid Transit',
    stripName: '\\s*(mrt station|mrt|station)$',
    // OSM has no colour for the Jurong Region Line yet.
    colours: { JRL: '#0099aa' },
  },
  {
    id: 'lisbon',
    city: 'Lisbon',
    network: 'Metropolitano de Lisboa',
    bbox: [38.68, -9.25, 38.82, -9.05],
    routes: ['subway'],
    networkMatch: 'Metro.*Lisboa|Metropolitano',
    stripName: '\\s*-\\s*Metro$',
  },
  {
    id: 'vienna',
    city: 'Vienna',
    network: 'U-Bahn',
    bbox: [48.1, 16.2, 48.33, 16.6],
    routes: ['subway'],
    networkMatch: 'VOR|Wiener Linien|U-Bahn',
    // OSM names platforms "Karlsplatz U1", "Wien Stadtpark" and so on.
    stripName: '^(U|Wien)\\s+|\\s+U\\d(\\/U\\d)*$|\\s*(U-Bahn|station)$',
  },
  {
    id: 'copenhagen',
    city: 'Copenhagen',
    network: 'Metro',
    bbox: [55.6, 12.45, 55.75, 12.7],
    routes: ['subway'],
    networkMatch: 'Takst Sjælland|Metro',
    stripName: '\\s*(st\\.|station|\\(metro\\))$',
  },
  {
    id: 'washington',
    city: 'Washington',
    network: 'Metrorail',
    bbox: [38.75, -77.5, 39.15, -76.8],
    routes: ['subway'],
    networkMatch: 'Metrorail|WMATA|Metro',
    stripName: '\\s*(metro station|station)$',
  },
];
