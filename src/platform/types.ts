import type { Nudge, Reading } from '../trip/tracker.ts';

export type LocationProblem = 'denied' | 'unavailable';

/** What the ride needs from the device. The browser and the phone app each implement it. */
export interface Platform {
  kind: 'web' | 'native';
  /** Follows the location until the returned function is called. */
  watch(on: (r: Reading) => void, fail: (why: LocationProblem) => void): () => void;
  /** One location; rejects with a LocationProblem. */
  locateOnce(): Promise<Reading>;
  /** Gets ready to nudge: call it from a tap. False if nudges can't be shown. */
  prepareNudges(): Promise<boolean>;
  fire(nudge: Nudge): void;
  /** Replaces every nudge booked with the phone. */
  book(nudges: Nudge[]): void;
  keepAwake(on: boolean): void;
  load(key: string): Promise<string | null>;
  /** Saves a value; null removes it. */
  save(key: string, value: string | null): void;
}
