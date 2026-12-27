import type { Platform } from './types.ts';
import { web } from './web.ts';

export let platform: Platform = web;

/** Call once, before drawing. The phone app announces itself; the website never downloads its code. */
export async function choosePlatform() {
  const { Capacitor } = globalThis as { Capacitor?: { isNativePlatform?: () => boolean } };
  if (Capacitor?.isNativePlatform?.()) platform = (await import('./native.ts')).native;
}
