// The passport: which stations have been ridden through, and when first.

import type { City } from '../types.ts';

/** Station id → date of the first ride through it (YYYY-MM-DD). */
export type Passport = Record<string, string>;

export function stamp(passport: Passport, ids: string[], date: string): Passport {
  const fresh = ids.filter((id) => !(id in passport));
  return fresh.length ? { ...passport, ...Object.fromEntries(fresh.map((id) => [id, date])) } : passport;
}

export function progress(city: City, passport: Passport) {
  const count = (ids: Set<string>) => ({ done: [...ids].filter((id) => id in passport).length, total: ids.size });
  return {
    ...count(new Set(city.stations.map((s) => s.id))),
    lines: city.lines.map((l) => ({ id: l.id, name: l.name, colour: l.colour, ...count(new Set(l.paths.flat())) })),
  };
}

export function parsePassport(raw: string | null): Passport {
  try {
    const saved = JSON.parse(raw ?? '');
    if (saved?.v !== 1 || typeof saved.stamps !== 'object' || Array.isArray(saved.stamps)) return {};
    return Object.fromEntries(Object.entries(saved.stamps).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
}

export const formatPassport = (stamps: Passport) => JSON.stringify({ v: 1, stamps });
