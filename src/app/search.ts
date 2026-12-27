function fold(s: string) {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
}

/** Stations whose name contains the query; names that start with it come first. */
export function matchStations<T extends { name: string }>(stations: T[], query: string): T[] {
  const q = fold(query.trim());
  if (!q) return [];
  return stations
    .filter((s) => fold(s.name).includes(q))
    .sort((a, b) => Number(!fold(a.name).startsWith(q)) - Number(!fold(b.name).startsWith(q)) || a.name.localeCompare(b.name));
}
