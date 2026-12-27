// Which nudges the phone has been asked to show, and when. The phone shows
// them even if the app is paused, so this is how the app knows it has.

import type { Nudge } from '../trip/tracker.ts';

/** Nudge id → time it is booked for (ms). */
export type Booked = Record<number, number>;

/** Smaller moves aren't worth rebooking (ms). */
const SAME = 5000;
/** A nudge shown this much too early is shown again (ms). */
const EARLY = 60_000;

export const alreadyShown = (booked: Booked, id: number, now: number) => booked[id] <= now;

export function rebook(booked: Booked, next: Nudge[], now: number) {
  const after: Booked = {};
  const schedule: Nudge[] = [];
  for (const n of next) {
    const was = booked[n.id];
    const keep = was <= now ? n.at - now < EARLY : Math.abs(was - n.at) < SAME;
    after[n.id] = keep ? was : n.at;
    if (!keep) schedule.push(n);
  }
  const cancel = Object.keys(booked)
    .map(Number)
    .filter((id) => !(id in after) && booked[id] > now);
  return { cancel, schedule, booked: after };
}
