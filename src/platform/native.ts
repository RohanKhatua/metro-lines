// The phone app: follows the ride with the phone locked, and books each nudge
// with the phone so it is shown even if the app is paused.

import type { BackgroundGeolocationPlugin } from '@capacitor-community/background-geolocation';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Preferences } from '@capacitor/preferences';
import type { Nudge } from '../trip/tracker.ts';
import { type Booked, alreadyShown, rebook } from './booked.ts';
import type { LocationProblem, Platform } from './types.ts';

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');
const BOOKED = 'metro-lines:booked';
const CHANNEL = 'nudges';

let booked: Booked = {};
const restored = Preferences.get({ key: BOOKED }).then(({ value }) => {
  try {
    booked = { ...(JSON.parse(value ?? '{}') as Booked), ...booked };
  } catch {
    // Unreadable: start with nothing booked.
  }
});

// Bookings change often; run them strictly one after another.
let queue: Promise<unknown> = restored;
const run = (job: () => Promise<unknown>) => {
  queue = queue.then(job).catch((e: unknown) => console.warn('Nudge not delivered', e));
};

/**
 * Android shows its "Alarms & reminders" settings whenever an exact time is
 * asked for without permission, so only ask when it is already allowed.
 */
async function exactAllowed() {
  if (Capacitor.getPlatform() !== 'android') return true;
  return (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted';
}

function show(n: Nudge, exact: boolean, at?: number) {
  return {
    id: n.id,
    title: n.title,
    body: n.body,
    channelId: CHANNEL,
    interruptionLevel: 'timeSensitive' as const,
    isExactNotification: exact,
    schedule: at ? { at: new Date(at), allowWhileIdle: true } : undefined,
  };
}

function watch(on: Parameters<Platform['watch']>[0], fail: (why: LocationProblem) => void, message?: string) {
  const id = BackgroundGeolocation.addWatcher(
    {
      backgroundTitle: 'Following your ride',
      backgroundMessage: message,
      requestPermissions: true,
      stale: false,
      distanceFilter: 0,
    },
    (p, error) => {
      if (error) fail(error.code === 'NOT_AUTHORIZED' ? 'denied' : 'unavailable');
      else if (p) on({ lat: p.latitude, lon: p.longitude, accuracy: p.accuracy, time: p.time ?? Date.now() });
    },
  );
  id.catch(() => fail('unavailable'));
  return () => void id.then((w) => BackgroundGeolocation.removeWatcher({ id: w })).catch(() => {});
}

export const native: Platform = {
  kind: 'native',
  watch: (on, fail) => watch(on, fail, 'Metro Lines will tell you one stop before you get off.'),
  locateOnce: () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(() => reject('unavailable')), 15_000);
      const finish = (then: () => void) => {
        clearTimeout(timer);
        stop();
        then();
      };
      const stop = watch(
        (r) => finish(() => resolve(r)),
        (why) => finish(() => reject(why)),
      );
    }),
  async prepareNudges() {
    const { display } = await LocalNotifications.requestPermissions();
    if (Capacitor.getPlatform() === 'android') {
      await LocalNotifications.createChannel({ id: CHANNEL, name: 'Next stop', importance: 5, visibility: 1, vibration: true });
    }
    return display === 'granted';
  },
  fire(nudge) {
    run(async () => {
      const shown = alreadyShown(booked, nudge.id, Date.now());
      const pending = nudge.id in booked;
      delete booked[nudge.id];
      if (shown) return;
      if (pending) await LocalNotifications.cancel({ notifications: [{ id: nudge.id }] });
      await LocalNotifications.schedule({ notifications: [show(nudge, false)] });
    });
  },
  book(nudges) {
    run(async () => {
      const r = rebook(booked, nudges, Date.now());
      const changed = JSON.stringify(r.booked) !== JSON.stringify(booked);
      booked = r.booked;
      if (r.cancel.length) await LocalNotifications.cancel({ notifications: r.cancel.map((id) => ({ id })) });
      if (r.schedule.length) {
        const exact = await exactAllowed();
        await LocalNotifications.schedule({ notifications: r.schedule.map((n) => show(n, exact, Math.max(n.at, Date.now() + 1000))) });
      }
      if (changed) await Preferences.set({ key: BOOKED, value: JSON.stringify(booked) });
    });
  },
  // Following the ride doesn't need the screen.
  keepAwake() {},
  async load(key) {
    await restored;
    return (await Preferences.get({ key })).value;
  },
  save(key, value) {
    void (value == null ? Preferences.remove({ key }) : Preferences.set({ key, value }));
  },
};
