import type { City } from '../types.ts';

const files = import.meta.glob<City>('../../data/*.json', { import: 'default' });

/** Cities in menu order: Bengaluru first, then alphabetical. */
export const CITY_IDS = Object.keys(files)
  .map((f) => f.replace(/^.*\/(.*)\.json$/, '$1'))
  .sort((a, b) => (a === 'bengaluru' ? -1 : b === 'bengaluru' ? 1 : a.localeCompare(b)));

export const CITY_NAMES: Record<string, string> = {
  bengaluru: 'Bengaluru',
  chennai: 'Chennai',
  copenhagen: 'Copenhagen',
  delhi: 'Delhi',
  kolkata: 'Kolkata',
  lisbon: 'Lisbon',
  mumbai: 'Mumbai',
  singapore: 'Singapore',
  vienna: 'Vienna',
  washington: 'Washington',
};

export function loadCity(id: string): Promise<City> {
  const loader = files[`../../data/${id}.json`];
  if (!loader) return Promise.reject(new Error(`No data for ${id}`));
  return loader();
}
