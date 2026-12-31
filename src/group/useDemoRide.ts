import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import type { LiveView } from '../live/liveView';
import { demoRiderAt, demoRiders, startDistance, yourSpeed } from './demoRiders';
import { newStatuses, type RiderState, type Route, type Status } from './groupRide';
import { statuses } from './ui';

const tickMs = 500;
/** The demo runs faster than real time so stops and gaps show up within a minute. */
const demoPace = 6;

type RideState = { now: number; yours: number; status: Status | null };

const beginning: RideState = { now: 0, yours: startDistance, status: null };
const nothing = () => {};

/** Simulated riders on the chosen route. Nothing leaves the phone. */
export function useDemoRide(route: Route): LiveView {
  const [state, setState] = useState(beginning);
  const [alertId, setAlertId] = useState<string | null>(null);
  const previous = useRef<RiderState[]>([]);

  useEffect(() => {
    const ticker = setInterval(() => {
      if (AppState.currentState !== 'active') return;
      setState((ride) => {
        const step = tickMs / 1000 * demoPace;
        const yours = ride.status ? ride.yours : Math.min(route.meters, ride.yours + yourSpeed * step);
        return { ...ride, now: ride.now + step, yours };
      });
    }, tickMs);
    return () => clearInterval(ticker);
  }, [route]);

  const riders = demoRiders.map((rider) => ({ ...demoRiderAt(rider, route, state.now), color: rider.color }));
  // Read the rider live, so the alert goes away once they ride on.
  const alert = riders.find(({ id, status }) => id === alertId && status) ?? null;
  const alertKind = alert?.status?.kind;

  useEffect(() => {
    const [newest] = newStatuses(previous.current, riders);
    previous.current = riders;
    // A routine stop must not push aside a call for help nobody has answered yet.
    if (newest && (alertKind !== 'help' || newest.status?.kind === 'help')) setAlertId(newest.id);
  }, [state.now]);

  useEffect(() => {
    // A call for help stays until someone dismisses it.
    if (!alertId || !alertKind || alertKind === 'help') return;
    const timer = setTimeout(() => setAlertId(null), 6000);
    return () => clearTimeout(timer);
  }, [alertId, alertKind]);

  return {
    demo: true,
    now: state.now,
    riders,
    you: { id: 'you', name: 'You', distance: state.yours, status: state.status, seenAt: state.now, captain: true },
    captain: true,
    connection: 'online',
    located: true,
    offRoute: false,
    sharing: false,
    alert: alert?.status ? {
      id: `${alert.id}-${alert.status.since}`,
      kind: alert.status.kind,
      riderId: alert.id,
      title: statuses[alert.status.kind].label,
      detail: alert.name,
      urgent: alert.status.kind === 'help',
    } : null,
    dismissAlert: () => setAlertId(null),
    statusSent: true,
    shareStatus: (kind) => setState((ride) => ({ ...ride, status: { kind, since: ride.now } })),
    clearStatus: () => setState((ride) => ({ ...ride, status: null })),
    sendMessage: nothing,
    regroup: nothing,
    regrouped: nothing,
    regrouping: null,
    recent: [],
    setSharing: nothing,
  };
}
