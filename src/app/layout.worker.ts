// Runs the schematization off the main thread.
import { schematize } from '../schematic/index.ts';
import type { City } from '../types.ts';

self.onmessage = (e: MessageEvent<City>) => {
  const layout = schematize(e.data, {
    onProgress: (pass, total) => self.postMessage({ type: 'progress', pass, total }),
  });
  self.postMessage({ type: 'done', layout });
};
