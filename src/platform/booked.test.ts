import { expect, it } from 'vitest';
import type { Nudge } from '../trip/tracker.ts';
import { type Booked, alreadyShown, rebook } from './booked.ts';

const T = 1_800_000_000_000;
const n = (id: number, s: number): Nudge => ({ id, stop: id - 1000, at: T + s * 1000, title: '', body: '', estimated: true });
const booked = (...e: [number, number][]): Booked => Object.fromEntries(e.map(([id, s]) => [id, T + s * 1000]));

it('books everything new and cancels what is gone', () => {
  const r = rebook(booked([1003, 100]), [n(1006, 300), n(1009, 600)], T);
  expect(r.cancel).toEqual([1003]);
  expect(r.schedule.map((x) => x.id)).toEqual([1006, 1009]);
  expect(r.booked).toEqual(booked([1006, 300], [1009, 600]));
});

it('leaves a booking alone unless its time really moves', () => {
  expect(rebook(booked([1006, 300]), [n(1006, 303)], T)).toEqual({ cancel: [], schedule: [], booked: booked([1006, 300]) });
  expect(rebook(booked([1006, 300]), [n(1006, 320)], T).schedule).toHaveLength(1);
});

it('never takes back a nudge the phone has already shown', () => {
  const r = rebook(booked([1006, 100]), [], T + 101_000);
  expect(r).toEqual({ cancel: [], schedule: [], booked: {} });
});

it('does not repeat a shown nudge that was about right, but does if it was early', () => {
  const now = T + 101_000;
  expect(rebook(booked([1006, 100]), [n(1006, 130)], now)).toEqual({ cancel: [], schedule: [], booked: booked([1006, 100]) });
  expect(rebook(booked([1006, 100]), [n(1006, 240)], now).schedule).toHaveLength(1);
});

it('knows when a live nudge has already been shown, after a pause', () => {
  expect(alreadyShown(booked([1006, 100]), 1006, T + 500_000)).toBe(true);
  expect(alreadyShown(booked([1006, 100]), 1006, T + 90_000)).toBe(false);
  expect(alreadyShown({}, 1006, T)).toBe(false);
});
