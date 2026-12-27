// The browser: location and nudges only work while the page is open, so the
// screen is kept on during a ride.

import type { LocationProblem, Platform } from './types.ts';

const why = (e: GeolocationPositionError): LocationProblem => (e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable');
const reading = (p: GeolocationPosition) => ({
  lat: p.coords.latitude,
  lon: p.coords.longitude,
  accuracy: p.coords.accuracy,
  time: p.timestamp,
});

let audio: AudioContext | null = null;

function chime() {
  if (!audio) return;
  // Three rising notes, twice.
  [0, 0.16, 0.32, 0.9, 1.06, 1.22].forEach((at, i) => {
    const t = audio!.currentTime + at;
    const osc = audio!.createOscillator();
    const gain = audio!.createGain();
    osc.frequency.value = [660, 880, 1100][i % 3];
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.4, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    osc.connect(gain).connect(audio!.destination);
    osc.start(t);
    osc.stop(t + 0.16);
  });
}

let awake = false;
let lock: WakeLockSentinel | null = null;

async function holdScreen() {
  if (!awake || lock || document.visibilityState !== 'visible') return;
  try {
    const l = await navigator.wakeLock.request('screen');
    l.addEventListener('release', () => {
      if (lock === l) lock = null;
    });
    if (awake) lock = l;
    else void l.release();
  } catch {
    // Not supported, or refused to save battery: the ride still works.
  }
}
// The browser drops the lock whenever the page is hidden.
document.addEventListener('visibilitychange', () => void holdScreen());

export const web: Platform = {
  kind: 'web',
  watch(on, fail) {
    if (!('geolocation' in navigator)) {
      fail('unavailable');
      return () => {};
    }
    const id = navigator.geolocation.watchPosition(
      (p) => on(reading(p)),
      (e) => fail(why(e)),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  },
  locateOnce: () =>
    new Promise((resolve, reject) => {
      if (!('geolocation' in navigator)) return reject('unavailable');
      navigator.geolocation.getCurrentPosition(
        (p) => resolve(reading(p)),
        (e) => reject(why(e)),
        { enableHighAccuracy: true, maximumAge: 60_000, timeout: 15_000 },
      );
    }),
  async prepareNudges() {
    // Browsers only allow sound that a tap has unlocked. Don't wait for it: resume() may never settle.
    try {
      audio ??= new AudioContext();
      void audio.resume();
    } catch {
      audio = null;
    }
    return true;
  },
  fire() {
    chime();
    navigator.vibrate?.([300, 150, 300, 150, 300]);
  },
  book() {},
  keepAwake(on) {
    awake = on;
    if (on) void holdScreen();
    else {
      void lock?.release();
      lock = null;
    }
  },
  async load(key) {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  save(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch {
      // Storage full or blocked: it lasts for this visit only.
    }
  },
};
