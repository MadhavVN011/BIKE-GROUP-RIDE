import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import type { Coordinate } from './group/groupRide';

export type RoughPlace = Coordinate & { /** Meters. */ accuracy: number | null };

/**
 * Where the phone is, however roughly, for showing a map before GPS is good enough to record with.
 * Never asks for permission. Pass something that changes when permission may have been given.
 */
export function useRoughPlace(wanted: boolean, retry: unknown) {
  const [place, setPlace] = useState<RoughPlace | null>(null);

  useEffect(() => {
    if (!wanted) return;
    let current = true;
    let watching = false;
    let watch: Location.LocationSubscription | undefined;

    const show = ({ coords: { latitude, longitude, accuracy } }: Location.LocationObject) => {
      if (current) setPlace({ latitude, longitude, accuracy });
    };
    async function start() {
      if (watching || AppState.currentState !== 'active') return;
      watching = true;
      try {
        if (!(await Location.getForegroundPermissionsAsync()).granted) throw new Error('Not allowed');
        const last = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60_000 });
        if (last) show(last);
        const started = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 2000, distanceInterval: 3 }, show);
        if (current && watching) watch = started;
        else started.remove();
      } catch {
        // Not allowed or switched off. Coming back to the app tries again.
        watching = false;
      }
    }
    function stop() {
      watching = false;
      watch?.remove();
      watch = undefined;
    }

    void start();
    // Behind a locked screen nobody sees the map, so do not use GPS for it.
    const appState = AppState.addEventListener('change', (state) => state === 'active' ? void start() : stop());
    return () => {
      current = false;
      appState.remove();
      stop();
    };
  }, [wanted, retry]);

  return place;
}
