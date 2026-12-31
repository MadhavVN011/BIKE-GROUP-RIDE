import { formatGap, positionAt, type Coordinate, type Route } from '../group/groupRide.ts';
import type { PlanStop, Regroup } from './protocol.ts';
import { farFromRoute, matchToRoute } from './track.ts';

export type RegroupView = {
  /** For example "Regroup at HP pump". */
  title: string;
  /** How far it is, or empty when that is not known. */
  gap: string;
  /** Null when the captain's location was not shared. */
  place: Coordinate | null;
  /** Only needs its own mark on the map when it is not one of the stops. */
  isStop: boolean;
};

const here = 75;
const longPast = 1000;

/** This rider's part in one request, remembered so a finished one does not come back after a detour or a restart. */
export type RegroupProgress = {
  since: number;
  /** Has been at the place or before it. Someone already ahead when it was asked has to turn back or wait. */
  approached: boolean;
  /** Was there and rode on. */
  done: boolean;
};

type Request = { regroup: Regroup; stops: PlanStop[]; route: Route };

/** Meters from this rider to the place, negative when it is behind them, or null when the route does not lead there. */
function metersTo({ regroup, stops, route }: Request, distance: number) {
  const stop = stops.find(({ id }) => id === regroup.stopId);
  if (stop) return stop.distance - distance;
  const match = regroup.place && matchToRoute(route, regroup.place, distance);
  return match && match.away < farFromRoute ? match.distance - distance : null;
}

/** Call with every position on the route. Returns the same object when nothing changed. */
export function followRegroup(progress: RegroupProgress, request: Request, distance: number): RegroupProgress {
  const ahead = progress.done ? null : metersTo(request, distance);
  if (ahead === null) return progress;
  if (!progress.approached) return ahead >= -here ? { ...progress, approached: true } : progress;
  return ahead < -longPast ? { ...progress, done: true } : progress;
}

/** What to show about a request to regroup, or null when there is nothing left to do. */
export function regroupView({ regroup, stops, route, you, captain, done }: {
  regroup: Regroup | null | undefined;
  stops: PlanStop[];
  route: Route;
  /** Null while this rider's own place on the route is not known. */
  you: { distance: number } | null;
  captain: { name: string; you: boolean };
  done: boolean;
}): RegroupView | null {
  // The captain has to be able to say that everyone is there, however far they rode on.
  if (!regroup || (done && !captain.you)) return null;
  const stop = stops.find(({ id }) => id === regroup.stopId);
  if (regroup.stopId !== null && !stop) return null;
  const ahead = you && metersTo({ regroup, stops, route }, you.distance);
  return {
    title: stop ? `Regroup at ${stop.label || 'the next stop'}` : captain.you ? 'Regroup where you asked' : `Regroup where ${captain.name} is`,
    gap: ahead === null ? '' : Math.abs(ahead) <= here ? 'You are there' : `${formatGap(ahead)} ${ahead > 0 ? 'ahead' : 'behind'}`,
    place: stop ? positionAt(route, stop.distance) : regroup.place,
    isStop: stop !== undefined,
  };
}
