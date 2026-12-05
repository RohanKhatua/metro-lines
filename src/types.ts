// The compact per-city format in data/<city>.json, written by scripts/fetch-city.ts.

export type CityStation = { id: string; name: string; lat: number; lon: number };

export type CityLine = {
  id: string;
  name: string;
  ref: string;
  /** `#rrggbb`, from the OSM `colour` tag. */
  colour: string;
  /** Station id sequences. One per branch; reverse directions are merged. */
  paths: string[][];
};

export type City = {
  id: string;
  city: string;
  network: string;
  /** Timestamp of the OSM data the file was built from. */
  osmBase: string;
  lines: CityLine[];
  stations: CityStation[];
};
