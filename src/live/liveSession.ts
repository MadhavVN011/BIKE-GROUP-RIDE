import { AppState } from 'react-native';
import Storage from 'expo-sqlite/kv-store';
import { gapPhrase, measureRoute, type Coordinate, type Route, type RouteData } from '../group/groupRide.ts';
import {
  addAlert, eventAlert, jamAlert, newStatusAlerts, openAlerts, planChange, regroupAlert, sameRoute, type SeenStatuses,
} from './alerts.ts';
import type { LiveAlert, RecentUpdate } from './liveView.ts';
import { clearNotifications, notify, remindOfRide, say } from './notify.ts';
import type { LiveRider, RidePlan } from './protocol.ts';
import { followRegroup, type RegroupProgress } from './regroup.ts';
import { account, mayUseApp, serverUrl, stores } from './account.ts';
import { createDetours, type DetourMemory } from './detour.ts';
import { findWayBack } from '../plan/routing.ts';
import { createRideSession, type RiderFix } from './session.ts';
import { createRideAlerts, farFromRoute, type AlertMemory } from './track.ts';
import { cancelTalking, playClip } from './voice.ts';

export { serverUrl };

/** The group ride this phone is in. There is only one. */
export const session = createRideSession({
  serverUrl,
  ...stores,
  headers: account.headers,
  fetch,
  WebSocket: WebSocket as unknown as Parameters<typeof createRideSession>[0]['WebSocket'],
  now: Date.now,
});

export type OwnPlace = Coordinate & {
  /** The last known direction while standing still, or null before the first one. */
  heading: number | null;
  timestamp: number;
  /** Meters along the route. */
  distance: number;
  offRoute: boolean;
};

export type LiveInfo = {
  /** False until this phone knows whether it was in a ride before the app was closed. */
  restored: boolean;
  you: OwnPlace | null;
  /** The first one is showing. */
  alerts: LiveAlert[];
  /** What the others did in this ride, newest first. */
  recent: RecentUpdate[];
  /** For the last request to regroup this phone heard. */
  regroup: RegroupProgress | null;
  /** The time of the newest message this rider has read. */
  chatRead: number;
  /** The way back to the route, for a rider who left it. */
  detour: { route: Route; distance: number } | null;
};

const memoryKey = 'live-ride-alerts';
/** A weaker reading would put the rider on the wrong road. */
const usableAccuracy = 100;
const routineAlertMs = 6000;
const recentKept = 20;

let info: LiveInfo = { restored: false, you: null, alerts: [], recent: [], regroup: null, chatRead: 0, detour: null };
let rideAlerts = createRideAlerts();
const detourDeps = {
  find: findWayBack,
  now: Date.now,
  onFound(text: string) {
    setInfo({ detour: detours.current });
    saveMemory();
    say(text, { usefulMs: 10_000 }).catch(() => {});
  },
};
let detours = createDetours(detourDeps);
let seenStatuses: SeenStatuses = {};
/** To tell riders what changed, also when that happened while the app was closed. */
let knownPlan: RidePlan | undefined;
/** The last Jam this phone told about. */
let jamSeen: number | null = null;
let remindedOf: string | undefined;
let savedDistance = 0;
let route: { data: RouteData; measured: Route } | undefined;
let checkedRiders: LiveRider[] | undefined;
const watchers = new Set<() => void>();

function setInfo(change: Partial<LiveInfo>) {
  info = { ...info, ...change };
  for (const watcher of [...watchers]) watcher();
}

export const liveInfo = {
  get: () => info,
  subscribe(watcher: () => void) {
    watchers.add(watcher);
    return () => {
      watchers.delete(watcher);
    };
  },
};

export function dismissAlert(id: string) {
  setInfo({ alerts: info.alerts.filter((alert) => alert.id !== id) });
  saveMemory();
}

export function readChat() {
  const state = session.getState();
  const newest = state.phase === 'none' ? undefined : state.chat.at(-1);
  if (!newest || newest.at <= info.chatRead) return;
  setInfo({ chatRead: newest.at });
  saveMemory();
}

export function announce(alert: LiveAlert) {
  const visible = AppState.currentState === 'active';
  // A routine alert is out of date by the time the phone is unlocked.
  if (visible || alert.urgent) setInfo({ alerts: addAlert(info.alerts, alert) });
  if (visible && !alert.urgent) setTimeout(() => dismissAlert(alert.id), routineAlertMs);
  if (alert.riderId !== null) {
    const { id, kind, riderId, title, detail } = alert;
    setInfo({ recent: [{ id, kind, riderId, title, detail, at: Date.now() }, ...info.recent].slice(0, recentKept) });
    saveMemory();
  }
  if (alert.kind === 'voice') return;
  void notify(alert);
  if (session.getState().phase === 'live' || alert.kind === 'ended') {
    say([alert.title, alert.detail].filter(Boolean).join('. '), { urgent: alert.urgent }).catch(() => {});
  }
}

type Memory = { code: string; track: AlertMemory; seenStatuses: SeenStatuses; urgent: LiveAlert[] }
  // Missing in what earlier versions of the app saved.
  & Partial<Pick<LiveInfo, 'recent' | 'regroup' | 'chatRead'>> & { detour?: DetourMemory; jamSeen?: number | null };

// Android can restart this code every few seconds behind a locked screen. Without this, each restart
// would repeat every alert.
function saveMemory() {
  const state = session.getState();
  if (state.phase === 'none') return;
  savedDistance = rideAlerts.distance ?? 0;
  const memory: Memory = {
    code: state.code,
    track: rideAlerts.memory(),
    seenStatuses,
    urgent: info.alerts.filter(({ urgent }) => urgent),
    recent: info.recent,
    chatRead: info.chatRead,
    regroup: info.regroup,
    detour: detours.memory(),
    jamSeen,
  };
  Storage.setItem(memoryKey, JSON.stringify(memory)).catch(() => {});
}

let restoring: Promise<void> | undefined;

/** Continues the ride from before the app was closed or killed. Safe to call often. */
export function restoreRide() {
  restoring ??= (async () => {
    const saved = await Storage.getItem(memoryKey).catch(() => null);
    const memory: Memory | null = saved && JSON.parse(saved);
    if (memory) {
      rideAlerts = createRideAlerts(memory.track);
      seenStatuses = memory.seenStatuses;
      jamSeen = memory.jamSeen ?? null;
      detours = createDetours(detourDeps, memory.detour);
      setInfo({ alerts: memory.urgent, recent: memory.recent ?? [], regroup: memory.regroup ?? null, chatRead: memory.chatRead ?? 0 });
    }
    await session.restore();
    const state = session.getState();
    if (memory && (state.phase === 'none' || state.code !== memory.code)) forgetRide();
    setInfo({ restored: true });
  })();
  return restoring;
}

function forgetRide() {
  rideAlerts = createRideAlerts();
  detours = createDetours(detourDeps);
  seenStatuses = {};
  jamSeen = null;
  knownPlan = undefined;
  route = undefined;
  checkedRiders = undefined;
  setInfo({ you: null, alerts: [], recent: [], regroup: null, chatRead: 0, detour: null });
  Storage.removeItem(memoryKey).catch(() => {});
}

/** Where a rider of the current ride is along its route. */
export function matchRider(id: string, position: Coordinate) {
  const state = session.getState();
  if (state.phase === 'none' || !state.ride) return null;
  return rideAlerts.matchRider(routeOf(state.ride.plan.route).measured, id, position);
}

function routeOf(data: RouteData) {
  if (!route || !sameRoute(route.data, data)) route = { data, measured: measureRoute(data) };
  return route;
}

function gapTo(rider: LiveRider | undefined) {
  if (!rider?.position || !route || !info.you || info.you.offRoute) return '';
  const place = matchRider(rider.id, rider.position);
  return place && place.away < farFromRoute ? gapPhrase(place.distance - info.you.distance) : '';
}

session.subscribe(() => {
  const state = session.getState();
  keepReminder();
  if (state.phase === 'none' || !state.ride) return;
  const { plan, riders, regroup, jam } = state.ride;
  routeOf(plan.route);
  const captain = riders.find((rider) => rider.captain);
  if (plan !== knownPlan) {
    const earlier = knownPlan;
    const change = earlier && planChange(earlier, plan);
    knownPlan = plan;
    // Right away, because the next start of the app would not know that this rider's distance was for another route.
    rideAlerts.follow(routeOf(plan.route).measured);
    if (change) saveMemory();
    if (change && captain && captain.id !== state.riderId) {
      announce({
        id: `plan-${Date.now()}`, kind: 'plan', riderId: captain.id, title: `${captain.name} changed the ride`, detail: change, urgent: false,
      });
    }
  }
  if (state.connection !== 'online') return;
  if (regroup && regroup.since !== info.regroup?.since) {
    const alert = regroupAlert(state.ride, info.regroup?.since ?? null, state.riderId);
    setInfo({ regroup: { since: regroup.since, approached: false, done: false } });
    if (alert) announce(alert);
    else saveMemory();
  }
  if (jam && jam.since !== jamSeen) {
    const alert = jamAlert(state.ride, jamSeen, state.riderId);
    jamSeen = jam.since;
    if (alert) announce(alert);
    else saveMemory();
  }
  if (riders === checkedRiders) return;
  checkedRiders = riders;
  const open = openAlerts(info.alerts, riders);
  if (open !== info.alerts) setInfo({ alerts: open });
  const { alerts, seen } = newStatusAlerts(riders, seenStatuses, state.riderId);
  seenStatuses = seen;
  for (const alert of alerts) {
    announce({ ...alert, detail: gapTo(riders.find(({ id }) => id === alert.riderId)) });
  }
  if (alerts.length > 0) saveMemory();
});

/** Only for a ride that has not started: from then on the app is running anyway. */
function keepReminder() {
  const state = session.getState();
  const plan = state.phase === 'lobby' ? state.ride?.plan : undefined;
  // Still waiting to hear about the ride just joined.
  if (state.phase === 'lobby' && !plan) return;
  const key = plan?.meetAt ? JSON.stringify([plan.name, plan.meetAt, plan.meetPlace]) : '';
  if (key === remindedOf) return;
  remindedOf = key;
  void remindOfRide(plan ?? null);
}

session.onEvent((event) => {
  const state = session.getState();
  if (event.type === 'over') {
    // The captain may have closed this phone's access along with the ride.
    void account.check();
    forgetRide();
    clearNotifications();
    void cancelTalking();
    if (event.notice) {
      announce({ id: `ended-${Date.now()}`, kind: 'ended', riderId: null, title: event.notice, detail: '', urgent: false });
    }
  } else if (event.type === 'refused') {
    announceFailure(event.message);
  } else if (state.phase !== 'none' && event.type === 'voice') {
    if (event.riderId === state.riderId) return;
    playClip(event.clip);
    announce({
      id: `voice-${event.riderId}-${Date.now()}`,
      kind: 'voice',
      riderId: event.riderId,
      title: `${event.riderName} is talking`,
      detail: '',
      urgent: false,
    });
  } else if (state.phase !== 'none' && state.ride && event.type === 'event') {
    const alert = eventAlert(event.event, state.riderId);
    if (alert) announce(alert);
  }
});

/** Shows why something this rider just did had no effect. */
export function announceFailure(message: string, title = 'Not sent') {
  announce({ id: `failed-${Date.now()}`, kind: 'no-signal', riderId: null, title, detail: message, urgent: false });
}

function followRoute(fix: RiderFix) {
  const state = session.getState();
  if (state.phase !== 'live' || !state.ride || fix.accuracy === null || fix.accuracy > usableAccuracy) return;
  if (info.you && fix.timestamp <= info.you.timestamp) return;
  const { ride, riderId, connection, serverOffset } = state;
  const { alerts, directions } = rideAlerts.check({
    route: routeOf(ride.plan.route).measured,
    stops: ride.plan.stops,
    fix,
    yourId: riderId,
    riders: ride.riders,
    now: Date.now() + serverOffset,
    online: connection === 'online',
  });
  const moving = (fix.speed ?? 0) > 1 && fix.heading !== null && fix.heading >= 0;
  setInfo({
    you: {
      latitude: fix.latitude,
      longitude: fix.longitude,
      timestamp: fix.timestamp,
      heading: moving ? fix.heading : info.you?.heading ?? null,
      distance: rideAlerts.distance ?? 0,
      offRoute: rideAlerts.offRoute,
    },
  });
  if (ride.regroup && info.regroup?.since === ride.regroup.since && !rideAlerts.offRoute) {
    const request = { regroup: ride.regroup, stops: ride.plan.stops, route: routeOf(ride.plan.route).measured };
    const progress = followRegroup(info.regroup, request, rideAlerts.distance ?? 0);
    if (progress !== info.regroup) {
      setInfo({ regroup: progress });
      saveMemory();
    }
  }
  directions.push(...detours.follow({
    fix: { ...fix, heading: moving ? fix.heading : null },
    route: routeOf(ride.plan.route).measured,
    progress: rideAlerts.distance,
    offRoute: rideAlerts.offRoute,
    stops: ride.plan.stops,
  }));
  if (detours.current || info.detour) setInfo({ detour: detours.current });
  for (const alert of alerts) announce(alert);
  for (const direction of directions) say(direction, { usefulMs: 5000 }).catch(() => {});
  if (alerts.length > 0 || directions.length > 0 || Math.abs((rideAlerts.distance ?? 0) - savedDistance) > 250) saveMemory();
}

/** Takes a location delivery, oldest first. Resolves to whether a live group ride still needs them. */
export async function locateRide(fixes: RiderFix[]) {
  await restoreRide();
  account.tick();
  const newest = fixes.at(-1);
  if (newest) session.locate(newest);
  fixes.forEach(followRoute);
  return session.getState().phase === 'live';
}

let connectedOnce = false;

/** Android stops this code soon after a delivery ends when it was only started for that, so connect first. */
export async function connectOnce() {
  if (connectedOnce) return;
  connectedOnce = true;
  await session.settled();
}

AppState.addEventListener('change', (state) => {
  if (state !== 'active') return;
  clearNotifications();
  session.wake();
});

/** Someone who may not use the app is not in a ride either. */
function leaveWhenLocked() {
  // Not inside the change itself, which has to finish first.
  if (!mayUseApp() && session.getState().phase !== 'none') setTimeout(() => !mayUseApp() && session.leave(), 0);
}
session.subscribe(leaveWhenLocked);
account.subscribe(leaveWhenLocked);

void restoreRide();
