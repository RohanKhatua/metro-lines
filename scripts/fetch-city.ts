// Fetches a city's metro network from OpenStreetMap (via Overpass) and writes
// data/<city>.json. Run: bun scripts/fetch-city.ts <city-id> [...] | --all
//
// The app never calls Overpass; it reads the committed JSON. Public Overpass
// servers are often busy, so this tries several mirrors with exponential backoff.
// Raw responses are cached in .cache/ so normalization can be re-run offline
// (bun scripts/fetch-city.ts --offline <city>).

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { CITIES, type CityConfig } from './cities.ts';
import { normalizeCity, type OsmElement } from './normalize.ts';

const MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
];

const USER_AGENT = 'metro-lines/1.0 (schematic metro map builder; +https://github.com/RohanKhatua/metro-lines)';

function query(c: CityConfig): string {
  const [s, w, n, e] = c.bbox;
  const routeRe = `^(${c.routes.join('|')})$`;
  return `[out:json][timeout:180][bbox:${s},${w},${n},${e}];
rel["type"="route"]["route"~"${routeRe}"]->.routes;
.routes out body;
rel(br.routes)["type"="route_master"];
out body;
node(r.routes)->.n;
way(r.routes)->.w;
.n out body;
.w out center tags;
(rel(bn.n)["public_transport"="stop_area"]; rel(bw.w)["public_transport"="stop_area"];)->.areas;
.areas out body;
rel(br.areas)["public_transport"="stop_area_group"];
out body;`;
}

type OverpassResponse = { elements: OsmElement[]; osm3s?: { timestamp_osm_base?: string } };

async function overpass(q: string, attempts = 6): Promise<OverpassResponse> {
  let delay = 5000;
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    for (const url of MIRRORS) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ data: q }),
          signal: AbortSignal.timeout(200_000),
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`${res.status} ${text.slice(0, 120).replace(/\s+/g, ' ')}`);
        if (!text.trimStart().startsWith('{')) throw new Error(`not JSON: ${text.slice(0, 120).replace(/\s+/g, ' ')}`);
        const json = JSON.parse(text) as OverpassResponse & { remark?: string };
        if (json.remark && /runtime error/i.test(json.remark)) throw new Error(json.remark);
        console.error(`  ok from ${new URL(url).host}`);
        return json;
      } catch (err) {
        lastError = err;
        console.error(`  ${new URL(url).host}: ${err instanceof Error ? err.message : err}`);
      }
    }
    console.error(`  all mirrors failed; retrying in ${delay / 1000}s`);
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(delay * 2, 300_000);
  }
  throw lastError;
}

async function fetchCity(c: CityConfig, offline: boolean) {
  console.error(`${c.city} (${c.network})`);
  const cacheFile = `.cache/${c.id}.osm.json`;
  let raw: OverpassResponse;
  if (offline) {
    raw = JSON.parse(await readFile(cacheFile, 'utf8'));
  } else {
    raw = await overpass(query(c));
    await mkdir('.cache', { recursive: true });
    await writeFile(cacheFile, JSON.stringify(raw));
  }
  const city = normalizeCity(raw.elements, c, raw.osm3s?.timestamp_osm_base ?? new Date().toISOString());
  await mkdir('data', { recursive: true });
  await writeFile(`data/${c.id}.json`, JSON.stringify(city, null, 1) + '\n');
  console.error(
    `  wrote data/${c.id}.json: ${city.lines.length} lines (${city.lines.map((l) => l.ref || l.name).join(', ')}), ${city.stations.length} stations`,
  );
}

const args = process.argv.slice(2);
const offline = args.includes('--offline');
const ids = args.includes('--all') ? CITIES.map((c) => c.id) : args.filter((a) => !a.startsWith('--'));
if (!ids.length) {
  console.error(`usage: bun scripts/fetch-city.ts [--offline] <${CITIES.map((c) => c.id).join('|')}>... | --all`);
  process.exit(1);
}
let failed = 0;
for (const id of ids) {
  const c = CITIES.find((x) => x.id === id);
  if (!c) {
    console.error(`unknown city: ${id}`);
    failed++;
    continue;
  }
  try {
    await fetchCity(c, offline);
  } catch (err) {
    console.error(`  failed: ${err instanceof Error ? err.message : err}`);
    failed++;
  }
}
process.exit(failed ? 1 : 0);
