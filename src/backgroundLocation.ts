import * as Location from 'expo-location';
import { openDatabaseAsync } from 'expo-sqlite';
import Storage from 'expo-sqlite/kv-store';
import * as TaskManager from 'expo-task-manager';
import { connectOnce, locateRide, session } from './live/liveSession.ts';
import { account, mayUseApp } from './live/account.ts';
import { createRideRecorder } from './rideRecorder.ts';

const taskName = 'record-ride';

export const recorder = createRideRecorder(() => openDatabaseAsync('bike-rides.db'));

// Must run at startup: the system can launch the app without a screen to deliver locations.
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(taskName, async ({ data, error }) => {
  if (error) {
    recorder.loseFix();
    return;
  }
  let recording = await recorder.record(data.locations);
  const fixes = data.locations
    .map(({ timestamp, coords: { latitude, longitude, accuracy, speed, heading } }) => (
      { timestamp, latitude, longitude, accuracy, speed, heading }
    ))
    .sort((a, b) => a.timestamp - b.timestamp);
  const riding = await locateRide(fixes);
  if (riding && !recording) {
    // Location was off or not allowed when the ride started, so nothing is recording it yet.
    const state = session.getState();
    await recorder.begin(data.locations[0].timestamp, state.phase === 'live' ? state.ride?.plan.name : undefined);
    recording = await recorder.record(data.locations);
  }
  if (!recording && !riding) await stopTracking();
  await connectOnce();
});

const groupRideListeners = new Set<(rideId: number) => void>();

/** A ride that ended while no screen was open to show it, even if the app was closed since. */
const unseenKey = 'unseen-ride';

/** Calls the listener with the recording that was finished because its group ride ended. */
export function onGroupRideRecorded(listener: (rideId: number) => void) {
  groupRideListeners.add(listener);
  Storage.getItem(unseenKey).then((unseen) => {
    if (!unseen || !groupRideListeners.has(listener)) return;
    listener(Number(unseen));
    return Storage.removeItem(unseenKey);
  }).catch(() => {});
  return () => {
    groupRideListeners.delete(listener);
  };
}

const longStopMs = 10 * 60_000;

// Not left to the screens, because the captain can end the ride while this phone is locked.
session.onEvent((event) => {
  if (event.type === 'over' && event.wasLive) finishGroupRide().catch(() => {});
});

// Someone who may not use the app any more must not be left with GPS running. The ride up to here is kept.
account.subscribe(() => {
  if (!mayUseApp()) finishGroupRide().catch(() => {});
});

let finishing = Promise.resolve();

/** One at a time: a ride can end and access can close at the same moment. */
function finishGroupRide() {
  finishing = finishing.catch(() => {}).then(finishRecording);
  return finishing;
}

async function finishRecording() {
  // If this fails, the next location finds nothing to record and turns GPS off.
  await stopTracking().catch(() => {});
  const { active } = await recorder.load();
  if (!active) return;
  // The phone may hear about the end hours later, so do not count the time after the last movement.
  const movedAt = active.points.at(-1)?.timestamp ?? active.startedAt;
  await recorder.finish(active.id, Date.now() - movedAt > longStopMs ? movedAt : Date.now());
  if (groupRideListeners.size === 0) await Storage.setItem(unseenKey, String(active.id));
  for (const listener of groupRideListeners) listener(active.id);
}

// A registered task is not proof of GPS: Android drops the request if location access was missing
// when the app restarted, and never asks again. Start tracking again once access is back.
let gpsRequested = false;

export function forgetGpsRequest() {
  gpsRequested = false;
}

export async function ensureGpsRequested() {
  if (!gpsRequested) await startTracking();
}

export function isTracking() {
  return Location.hasStartedLocationUpdatesAsync(taskName);
}

export async function startTracking() {
  const riding = session.getState().phase === 'live';
  await Location.startLocationUpdatesAsync(taskName, {
    accuracy: Location.Accuracy.BestForNavigation,
    timeInterval: 1500,
    distanceInterval: 0,
    activityType: Location.ActivityType.AutomotiveNavigation,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    // Android keeps GPS on with the screen off through this notification, without "Allow all the time".
    foregroundService: {
      notificationTitle: riding ? 'Group ride' : 'Recording your ride',
      notificationBody: 'Tap to open the ride.',
      notificationColor: '#1A6FE3',
      killServiceOnDestroy: false,
    },
  });
  gpsRequested = true;
}

export async function stopTracking() {
  gpsRequested = false;
  if (await isTracking()) await Location.stopLocationUpdatesAsync(taskName);
}

/** For finishing a recording: a live group ride keeps using GPS. */
export async function stopTrackingUnlessRiding() {
  if (session.getState().phase !== 'live') await stopTracking();
}
