// Native iPhone app (Capacitor) features. On the web every function here is a
// no-op or returns false, so the same code base serves both.
import { Capacitor, registerPlugin } from '@capacitor/core';

export const isNative = () => Capacitor.isNativePlatform();

// The app's own native module (ios/App/App/WatchBridgePlugin.swift): Apple Watch, Live
// Activity, workouts sent to the watch, run intervals read from Apple Health.
export const WatchBridge = registerPlugin('WatchBridge');

// The Apple Watch app is running the session: it taps the wrist itself at the end of the
// rest, so the iPhone stays quiet (otherwise its notification would buzz the watch a second time).
export async function watchOwnsRest() {
  if (!isNative()) return false;
  try { return (await WatchBridge.info()).workout === true; } catch { return false; }
}

// Intervals of the run recorded by the watch between `start` and `end` (Apple Health):
// [{ secs, meters }], one per step of a workout sent from Kadence, or a single one.
export async function runIntervals(start, end) {
  if (!isNative()) return [];
  try { return (await WatchBridge.runSplits({ start: start.toISOString(), end: end.toISOString() })).intervals || []; } catch { return []; }
}

// --- Rest notifications, scheduled on the phone itself (no server needed). ---
const REST_IDS = Array.from({ length: 40 }, (_, i) => 9000 + i);

async function notifications() {
  const { LocalNotifications } = await import('@capacitor/local-notifications');
  return LocalNotifications;
}

export async function nativeNotifyPermission() {
  const LN = await notifications();
  const cur = await LN.checkPermissions();
  if (cur.display === 'granted') return true;
  const res = await LN.requestPermissions();
  return res.display === 'granted';
}

export async function nativeCancelRest() {
  const LN = await notifications();
  await LN.cancel({ notifications: REST_IDS.map((id) => ({ id })) });
}

// restUntil: ms timestamp; every: 0, 15 or 30 s reminders; body: next set.
export async function nativeScheduleRest(restUntil, every, body) {
  const LN = await notifications();
  await nativeCancelRest();
  if (!restUntil || restUntil <= Date.now()) return;
  const list = [];
  if (every) {
    for (let t = restUntil - every * 1000, i = 1; t > Date.now() + 1000 && i < REST_IDS.length; t -= every * 1000, i++) {
      const left = Math.round((restUntil - t) / 1000);
      list.push({ id: REST_IDS[i], title: `Repos : encore ${left} s`, body, schedule: { at: new Date(t), allowWhileIdle: true }, threadIdentifier: 'rest' });
    }
  }
  list.push({ id: REST_IDS[0], title: 'Repos terminé', body, schedule: { at: new Date(restUntil), allowWhileIdle: true }, threadIdentifier: 'rest' });
  await LN.schedule({ notifications: list });
}

// --- Screen kept on during a session. ---
export async function nativeKeepAwake(on) {
  const { KeepAwake } = await import('@capacitor-community/keep-awake');
  if (on) await KeepAwake.keepAwake(); else await KeepAwake.allowSleep();
}

// --- Apple Health: running workouts become run logs. ---
export async function healthAvailable() {
  if (!isNative()) return false;
  const { Health } = await import('capacitor-health');
  try { return (await Health.isHealthAvailable()).available; } catch { return false; }
}

const LINKED = 'app-sport-health-linked';
export const healthLinked = () => { try { return localStorage.getItem(LINKED) === '1'; } catch { return false; } };

// Returns runs in the shape importRuns() expects.
export async function healthRuns(days = 365) {
  const { Health } = await import('capacitor-health');
  await Health.requestHealthPermissions({ permissions: ['READ_WORKOUTS', 'READ_DISTANCE', 'READ_HEART_RATE', 'READ_ACTIVE_CALORIES', 'READ_ROUTE'] });
  const end = new Date();
  const start = new Date(end.getTime() - days * 86400000);
  try { localStorage.setItem(LINKED, '1'); } catch { /* private mode */ }
  // The route (GPS) comes with each workout: a year of runs is read in 3-month slices.
  const { pointsFromHealth, buildTrack } = await import('./lib/track.js');
  const all = [];
  for (let a = start.getTime(); a < end.getTime(); a += 91 * 86400000) {
    const b = Math.min(end.getTime(), a + 91 * 86400000);
    let res;
    try { res = await Health.queryWorkouts({ startDate: new Date(a).toISOString(), endDate: new Date(b).toISOString(), includeHeartRate: true, includeRoute: true, includeSteps: false }); }
    catch { res = await Health.queryWorkouts({ startDate: new Date(a).toISOString(), endDate: new Date(b).toISOString(), includeHeartRate: true, includeRoute: false, includeSteps: false }); }
    all.push(...(res.workouts || []));
  }
  return all
    .filter((w) => /running/i.test(w.workoutType) && w.distance > 300)
    .map((w) => {
      const hr = (w.heartRate || []).map((h) => h.bpm).filter(Boolean);
      const km = Math.round((w.distance / 1000) * 100) / 100;
      let built = null;
      try { built = buildTrack(pointsFromHealth(w.route || [], w.heartRate || []), { distanceKm: km }); } catch { built = null; }
      return {
        done_at: new Date(w.startDate).toISOString(),
        distance_km: km,
        duration_s: Math.round(w.duration),
        avg_hr: hr.length ? Math.round(hr.reduce((a, b) => a + b, 0) / hr.length) : null,
        calories: w.calories ? Math.round(w.calories) : null,
        source: 'apple-health',
        ...(built ? { stats: built.stats, track: built.track, elevation_m: built.stats.gain } : {}),
      };
    });
}

// The trace of one run already logged, read from Apple Health (the Kadence watch saves its
// route there): { stats, track } or null.
export async function healthTrackFor(log) {
  const { Health } = await import('capacitor-health');
  await Health.requestHealthPermissions({ permissions: ['READ_WORKOUTS', 'READ_HEART_RATE', 'READ_ROUTE'] });
  const at = new Date(log.done_at).getTime();
  const end = at + (log.duration_s || 3600) * 1000;
  const { workouts } = await Health.queryWorkouts({ startDate: new Date(at - 5 * 60000).toISOString(), endDate: new Date(end + 30 * 60000).toISOString(), includeHeartRate: true, includeRoute: true, includeSteps: false });
  const w = (workouts || []).filter((x) => /running/i.test(x.workoutType)).sort((a, b) => Math.abs(new Date(a.startDate) - at) - Math.abs(new Date(b.startDate) - at))[0];
  if (!w || Math.abs(new Date(w.startDate) - at) > 5 * 60000) return null;
  const { pointsFromHealth, buildTrack } = await import('./lib/track.js');
  return buildTrack(pointsFromHealth(w.route || [], w.heartRate || []), { distanceKm: Number(log.distance_km) || null });
}

// --- Status bar follows the app theme. ---
export async function nativeStatusBar(dark) {
  if (!isNative()) return;
  const { StatusBar, Style } = await import('@capacitor/status-bar');
  try { await StatusBar.setStyle({ style: dark ? Style.Dark : Style.Light }); } catch { /* not critical */ }
}

// VO2 max and heart figures saved in Apple Health by the watch, one value per day over `days`
// days ({ vo2max: [{ t, v }], resting, hrv, walking, recovery }). Read on the iPhone only:
// nothing is sent to Kadence's servers. null outside the iPhone app.
export async function cardioHealth(days = 120) {
  if (!isNative()) return (typeof window !== 'undefined' && window.__KS_CARDIO__) || null; // tests only
  try { const res = await WatchBridge.cardio({ days }); return res?.available ? res : null; } catch { return null; }
}
