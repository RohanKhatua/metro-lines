import { useEffect, useState } from 'react';
import { LAYOUT_VERSION, type SchematicLayout } from '../schematic/index.ts';
import type { City } from '../types.ts';
import { loadCity } from './cities.ts';

export type LayoutState =
  | { status: 'loading'; city?: City; progress: number }
  | { status: 'ready'; city: City; layout: SchematicLayout; cached: boolean }
  | { status: 'error'; message: string };

const memory = new Map<string, SchematicLayout>();

function cacheKey(city: City) {
  return `metro-lines:${city.id}:${city.osmBase}:v${LAYOUT_VERSION}`;
}

function readCache(city: City): SchematicLayout | null {
  const key = cacheKey(city);
  const hit = memory.get(key);
  if (hit) return hit;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const layout = JSON.parse(raw) as SchematicLayout;
    memory.set(key, layout);
    return layout;
  } catch {
    return null;
  }
}

function writeCache(city: City, layout: SchematicLayout) {
  const key = cacheKey(city);
  memory.set(key, layout);
  try {
    // Drop older versions of this city's layout before saving the new one.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(`metro-lines:${city.id}:`) && k !== key) localStorage.removeItem(k);
    }
    localStorage.setItem(key, JSON.stringify(layout));
  } catch {
    // Storage full or blocked: the in-memory copy still serves this visit.
  }
}

/** Loads a city's data and its schematic layout (from cache, or computed in a worker). */
export function useLayout(cityId: string): LayoutState {
  const [tagged, setTagged] = useState<{ id: string; state: LayoutState }>({ id: cityId, state: { status: 'loading', progress: 0 } });

  useEffect(() => {
    let cancelled = false;
    let worker: Worker | null = null;
    const setState = (state: LayoutState) => setTagged({ id: cityId, state });
    loadCity(cityId)
      .then((city) => {
        if (cancelled) return;
        const cached = readCache(city);
        if (cached) {
          setState({ status: 'ready', city, layout: cached, cached: true });
          return;
        }
        setState({ status: 'loading', city, progress: 0 });
        worker = new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' });
        worker.onmessage = (e) => {
          if (cancelled) return;
          if (e.data.type === 'progress') {
            setState({ status: 'loading', city, progress: e.data.pass / e.data.total });
          } else if (e.data.type === 'done') {
            writeCache(city, e.data.layout);
            setState({ status: 'ready', city, layout: e.data.layout, cached: false });
            worker?.terminate();
          }
        };
        worker.onerror = (e) => {
          if (!cancelled) setState({ status: 'error', message: e.message || 'Layout failed' });
        };
        worker.postMessage(city);
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      cancelled = true;
      worker?.terminate();
    };
  }, [cityId]);

  // Until the effect for a new city reports back, it is loading.
  return tagged.id === cityId ? tagged.state : { status: 'loading', progress: 0 };
}
