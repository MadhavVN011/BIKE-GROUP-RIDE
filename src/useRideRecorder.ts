import { useEffect, useRef, useState } from 'react';
import { AppState, PermissionsAndroid, Platform } from 'react-native';
import * as Location from 'expo-location';
import {
  ensureGpsRequested,
  forgetGpsRequest,
  isTracking,
  onGroupRideRecorded,
  recorder,
  startTracking,
  stopTrackingUnlessRiding,
} from './backgroundLocation';
import { segmentGapMs, type Ride, type RideSummary } from './ride';

const preciseLocationNeeded = 'Allow precise location in your phone settings to record a ride.';
const locationServicesOff = 'Turn on location services to record a ride.';

export function useRideRecorder() {
  const [ready, setReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [current, setCurrent] = useState<Ride | null>(null);
  const [review, setReview] = useState<Ride | null>(null);
  const [savedRides, setSavedRides] = useState<RideSummary[]>([]);
  const [tracking, setTracking] = useState(false);
  const [lastFixAt, setLastFixAt] = useState(0);
  const [now, setNow] = useState(Date.now);
  const transition = useRef(false);
  const latestRefresh = useRef(0);

  // Recording carries on without this screen, so read what actually happened instead of assuming.
  async function refresh() {
    const refreshId = ++latestRefresh.current;
    const started = await isTracking();
    const allowed = started && isPrecise(await Location.getForegroundPermissionsAsync());
    const servicesOff = started && !await Location.hasServicesEnabledAsync();
    let requested = true;
    if (started && (!allowed || servicesOff)) {
      forgetGpsRequest();
    } else if (started && AppState.currentState === 'active') {
      requested = await ensureGpsRequested().then(() => true, () => false);
    }
    // Load last: waiting for anything after this could overwrite a point that arrives meanwhile.
    const rides = await recorder.load();
    if (refreshId !== latestRefresh.current) return;
    setCurrent(rides.active);
    setSavedRides(rides.saved);
    setLastFixAt(servicesOff ? 0 : rides.lastFixAt);
    setNow(Date.now());
    setTracking(allowed && requested && rides.active !== null);
    setMessage((text) => {
      if (!started || !rides.active) return text;
      if (!allowed) return preciseLocationNeeded;
      if (servicesOff) return locationServicesOff;
      return withoutAccessWarning(text);
    });
    setReady(true);
  }

  async function loadLocalRides() {
    setLoading(true);
    setMessage(null);
    try {
      await refresh();
    } catch {
      setMessage('Could not open rides on this phone.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadLocalRides();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !transition.current) {
        refresh().catch(() => setMessage('Could not update the ride. Reopen the app to try again.'));
      }
    });
    const unsubscribe = recorder.subscribe((event) => {
      if (event.type === 'save-failed') {
        setMessage('Some GPS points could not be saved. Your route may have a gap.');
        return;
      }
      // Skip redrawing behind a locked screen; returning to the app reloads the whole route.
      if (AppState.currentState !== 'active') return;
      if (event.type === 'gps-lost') setLastFixAt(0);
      if (event.type === 'fix') {
        setLastFixAt(event.timestamp);
        // A good reading proves that location access is back.
        setMessage(withoutAccessWarning);
      }
      if (event.type === 'point') {
        const { rideId, point } = event;
        setCurrent((ride) => ride?.id === rideId ? {
          ...ride,
          distanceMeters: ride.distanceMeters + point.distanceMeters,
          points: [...ride.points, point],
        } : ride);
      }
    });
    const unsubscribeGroup = onGroupRideRecorded((rideId) => {
      recorder.review(rideId)
        .then((ride) => {
          setReview(ride);
          return refresh();
        })
        .catch(() => setMessage('Could not update the ride. Reopen the app to try again.'));
    });
    return () => {
      appState.remove();
      unsubscribe();
      unsubscribeGroup();
    };
  }, []);

  useEffect(() => {
    if (!tracking) return;
    const ticker = setInterval(() => {
      setNow(Date.now());
      // Location may be switched on from the notification shade, which does not reactivate the app.
      if (message === locationServicesOff && !transition.current) refresh().catch(() => {});
    }, 5000);
    return () => clearInterval(ticker);
  }, [tracking, message]);

  async function runTransition(failure: string, work: () => Promise<void>) {
    if (!ready || transition.current) return;
    transition.current = true;
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch {
      setMessage(failure);
    } finally {
      await refresh().catch(() => setMessage(failure));
      transition.current = false;
      setBusy(false);
    }
  }

  /** Resolves to whether recording started. */
  async function recordRide(name?: string, stillWanted = () => true) {
    // Buttons pass their press event to a handler that takes an argument.
    const rideName = typeof name === 'string' ? name : undefined;
    let started = false;
    await runTransition('Could not start recording. Try again.', async () => {
      if (!isPrecise(await Location.requestForegroundPermissionsAsync())) {
        setMessage(preciseLocationNeeded);
        return;
      }
      if (Platform.OS === 'android' && Platform.Version >= 33) {
        // Recording works either way; this only decides whether its notification is visible.
        await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      }
      // Android refuses to start recording while a permission dialog still covers the app.
      await untilActive();
      if (!await Location.hasServicesEnabledAsync()) {
        setMessage(locationServicesOff);
        return;
      }
      // The questions above can stay open for longer than the ride lasts.
      if (!stillWanted()) return;
      await recorder.begin(Date.now(), rideName);
      await startTracking();
      started = true;
    });
    return started;
  }

  function endRide() {
    return runTransition('Could not finish saving the ride. Try Finish ride again.', async () => {
      if (!current) return;
      const finishedAt = Date.now();
      // If this fails, the next location finds no active ride and turns GPS off.
      await stopTrackingUnlessRiding().catch(() => {});
      setReview(await recorder.finish(current.id, finishedAt));
    });
  }

  function reviewRide(id: number) {
    return runTransition('Could not open this ride. Try again.', async () => {
      setReview(await recorder.review(id));
    });
  }

  return {
    ready,
    loading,
    busy,
    message,
    current,
    review,
    savedRides,
    status: tracking
      ? now - lastFixAt < segmentGapMs ? 'Recording' : 'Waiting for accurate GPS'
      : 'Recording paused',
    tracking,
    loadLocalRides,
    recordRide,
    endRide,
    reviewRide,
    closeReview: () => setReview(null),
  };
}

function withoutAccessWarning(text: string | null) {
  return text === preciseLocationNeeded || text === locationServicesOff ? null : text;
}

function isPrecise({ granted, android, ios }: Location.LocationPermissionResponse) {
  return granted && android?.accuracy !== 'coarse' && ios?.accuracy !== 'reduced';
}

function untilActive() {
  return new Promise<void>((resolve) => {
    if (AppState.currentState === 'active') {
      resolve();
      return;
    }
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      listener.remove();
      resolve();
    });
  });
}
