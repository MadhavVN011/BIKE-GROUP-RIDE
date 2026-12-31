import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { ensureGpsRequested } from '../backgroundLocation.ts';
import { positionAt, type RiderState, type Route } from '../group/groupRide.ts';
import { announceFailure, dismissAlert, liveInfo, matchRider, readChat, session } from './liveSession.ts';
import type { LiveView } from './liveView.ts';
import type { LiveRider } from './protocol.ts';
import { regroupView } from './regroup.ts';
import { farFromRoute, stoppedMs } from './track.ts';

/** The group ride this phone is in, for the join and lobby screens. Wait for restored before showing "no ride". */
export function useSession() {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const { restored, alerts, recent } = useSyncExternalStore(liveInfo.subscribe, liveInfo.get);
  return { state, restored, alerts, recent };
}

/** Everything the live ride screen shows. */
export function useLiveView(route: Route): LiveView {
  const state = useSyncExternalStore(session.subscribe, session.getState);
  const { you: place, alerts, recent, regroup, chatRead, detour } = useSyncExternalStore(liveInfo.subscribe, liveInfo.get);
  const [, setTick] = useState(0);
  const active = state.phase === 'none' ? null : state;
  const live = state.phase === 'live';

  useEffect(() => {
    // Ages grow even when no news arrives.
    const ticker = setInterval(() => setTick((tick) => tick + 1), 5000);
    return () => clearInterval(ticker);
  }, []);

  useEffect(() => {
    if (!live) return;
    // Riding along without recording still needs GPS, and Android only allows starting it from an open app.
    const start = () => {
      if (AppState.currentState === 'active') ensureGpsRequested().catch(() => {});
    };
    start();
    const listener = AppState.addEventListener('change', start);
    return () => listener.remove();
  }, [live]);

  const now = (Date.now() + (active?.serverOffset ?? 0)) / 1000;
  const riders = active?.ride?.riders ?? [];
  const me = riders.find(({ id }) => id === active?.riderId);

  function toState(rider: LiveRider): RiderState {
    const { id, name, phone, color, captain, status, position } = rider;
    const known = {
      id, name, phone, color, captain, status: status && { kind: status.kind, since: status.since / 1000 },
    };
    if (!position) return { ...known, distance: 0, hidden: true, seenAt: now };
    const { distance, away } = matchRider(id, position) ?? { distance: 0, away: Infinity };
    return {
      ...known,
      distance,
      position: {
        latitude: position.latitude,
        longitude: position.longitude,
        heading: position.heading ?? positionAt(route, distance).heading,
      },
      offRoute: away > farFromRoute,
      seenAt: position.at / 1000,
      stoppedSince: position.at - position.stillSince >= stoppedMs ? position.stillSince / 1000 : undefined,
    };
  }

  const unsent = active?.unsentStatus;
  const status = unsent ? unsent.kind && { kind: unsent.kind, since: unsent.since } : me?.status ?? null;
  const distance = place?.distance ?? 0;

  const captain = riders.find((rider) => rider.captain);
  const jam = active?.ride?.jam;

  function attempt(work: () => void) {
    try {
      work();
    } catch (error) {
      announceFailure(error instanceof Error ? error.message : 'Try again.');
    }
  }

  return {
    demo: false,
    now,
    you: {
      id: active?.riderId ?? 'you',
      name: me?.name ?? 'You',
      phone: me?.phone,
      color: me?.color,
      captain: me?.captain,
      distance,
      position: place ? {
        latitude: place.latitude,
        longitude: place.longitude,
        heading: place.heading ?? positionAt(route, distance).heading,
      } : undefined,
      offRoute: place?.offRoute ?? false,
      status: status && { kind: status.kind, since: status.since / 1000 },
      seenAt: place ? Math.min(now, now - (Date.now() - place.timestamp) / 1000) : now,
    },
    riders: riders.filter(({ id }) => id !== active?.riderId).map(toState),
    captain: me?.captain ?? false,
    connection: active?.connection ?? 'offline',
    located: place !== null,
    offRoute: place?.offRoute ?? false,
    detour: place?.offRoute ? detour : null,
    alert: alerts[0] ?? null,
    dismissAlert: () => {
      if (alerts[0]) dismissAlert(alerts[0].id);
    },
    statusSent: !unsent,
    shareStatus: (kind) => session.setStatus(kind),
    clearStatus: () => session.setStatus(null),
    sendMessage: (text) => attempt(() => session.sendMessage(text)),
    chat: active?.chat ?? [],
    unread: active?.chat.filter(({ at, riderId }) => at > chatRead && riderId !== active.riderId).length ?? 0,
    readChat,
    regroup: (stopId) => attempt(() => session.regroup(stopId)),
    regrouped: () => attempt(() => session.regrouped()),
    regrouping: regroupView({
      regroup: active?.ride?.regroup,
      stops: active?.ride?.plan.stops ?? [],
      route,
      you: place && !place.offRoute ? place : null,
      captain: { name: captain?.name ?? 'the captain', you: me?.captain ?? false },
      done: regroup !== null && regroup.done && regroup.since === active?.ride?.regroup?.since,
    }),
    jam: jam ? {
      url: jam.url,
      host: jam.riderId === active?.riderId ? 'You' : riders.find(({ id }) => id === jam.riderId)?.name ?? 'Someone',
      yours: jam.riderId === active?.riderId || (me?.captain ?? false),
    } : null,
    shareJam: (url) => attempt(() => session.shareJam(url)),
    recent,
    sharing: active?.sharing ?? false,
    setSharing: (on) => session.setSharing(on),
  };
}
