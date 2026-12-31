import { distanceBetween } from '../ride.ts';
import { formatGap, type Coordinate, type Route, type Turn } from '../group/groupRide.ts';
import type { LiveAlert } from './liveView.ts';
import type { PlanStop, RiderPosition } from './protocol.ts';

export type Match = {
  /** Meters along the route. */
  distance: number;
  /** Meters from the route. */
  away: number;
};

const metersPerDegree = 111_195;
/** How many meters closer another part of the route must be before the rider counts as being there. */
const jumpPenalty = { ahead: 0.02, behind: 0.1, most: 60, mostWithoutPrevious: 15 };

/**
 * The place on the route nearest to a coordinate, staying near the previous distance where the route
 * crosses itself or comes back along the same road. Without one, the first of such places is preferred.
 */
export function matchToRoute({ points, along }: Route, { latitude, longitude }: Coordinate, previousDistance: number | null): Match {
  const previous = previousDistance ?? 0;
  const most = previousDistance === null ? jumpPenalty.mostWithoutPrevious : jumpPenalty.most;
  // Flat coordinates in meters around the rider are accurate enough here, and fast for thousands of points.
  const eastScale = metersPerDegree * Math.cos(latitude * Math.PI / 180);
  let best = { distance: 0, away: Infinity };
  let bestCost = Infinity;
  let fromX = (points[0].longitude - longitude) * eastScale;
  let fromY = (points[0].latitude - latitude) * metersPerDegree;
  for (let index = 1; index < points.length; index += 1) {
    const toX = (points[index].longitude - longitude) * eastScale;
    const toY = (points[index].latitude - latitude) * metersPerDegree;
    const stepX = toX - fromX;
    const stepY = toY - fromY;
    const squared = stepX * stepX + stepY * stepY;
    const share = squared > 0 ? Math.min(1, Math.max(0, -(fromX * stepX + fromY * stepY) / squared)) : 0;
    const away = Math.hypot(fromX + stepX * share, fromY + stepY * share);
    if (away < bestCost) {
      const distance = along[index - 1] + (along[index] - along[index - 1]) * share;
      const jump = distance - previous;
      const cost = away + Math.min(most, jump > 0 ? jump * jumpPenalty.ahead : -jump * jumpPenalty.behind);
      if (cost < bestCost) {
        best = { distance, away };
        bestCost = cost;
      }
    }
    fromX = toX;
    fromY = toY;
  }
  return best;
}

/** Matches many riders, each continuing from where they were before. */
export function createRiderMatcher(route: Route, distances: Record<string, number> = {}) {
  const riders = new Map<string, Match & { position: Coordinate }>();
  return {
    match(id: string, position: Coordinate): Match {
      const known = riders.get(id);
      if (known?.position === position) return known;
      const match = { ...matchToRoute(route, position, known?.distance ?? distances[id] ?? null), position };
      riders.set(id, match);
      return match;
    },
    distances: () => ({ ...distances, ...Object.fromEntries([...riders].map(([id, { distance }]) => [id, distance])) }),
  };
}

/** Riders further than this from the route have no meaningful distance along it. */
export const farFromRoute = 150;
const leavesAt = 75;
const returnsAt = 40;
const weakestAccuracy = 50;

/** Takes several good readings over several seconds, so one bad GPS reading or a wide junction is not a detour. */
export function createOffRouteDetector(offRoute = false) {
  let since: number | null = null;
  let readings = 0;
  return ({ away, accuracy, timestamp }: { away: number; accuracy: number | null; timestamp: number }) => {
    if (accuracy === null || accuracy > weakestAccuracy) return offRoute;
    const disagrees = offRoute ? away < returnsAt : away - accuracy > leavesAt;
    if (!disagrees) {
      since = null;
      readings = 0;
      return offRoute;
    }
    since ??= timestamp;
    readings += 1;
    if (readings >= 3 && timestamp - since >= (offRoute ? 3000 : 6000)) {
      offRoute = !offRoute;
      since = null;
      readings = 0;
    }
    return offRoute;
  };
}

const minute = 60_000;
const behind = { alertAt: 3000, clearAt: 2000 };
const noSignal = { alertAt: 3 * minute, clearAt: minute };
const stopNear = 1000;
const stopReached = 75;
const sameStartMeters = 200;

/** Everything that must survive Android restarting the app mid-ride, or alerts would repeat. */
export type AlertMemory = {
  distance: number | null;
  /** How far along the route everyone else was, because the way back can use the same road. */
  riders: Record<string, number>;
  offRoute: boolean;
  told: string[];
  /** Where the last announced turn is, for the early and the late prompt. */
  farTurn: number | null;
  nearTurn: number | null;
};

export type TrackedRider = {
  id: string;
  name: string;
  captain: boolean;
  sharing: boolean;
  position: RiderPosition | null;
};

export type TrackInput = {
  route: Route;
  stops: PlanStop[];
  /** Null to only check on the other riders. */
  fix: (Coordinate & { accuracy: number | null; speed: number | null; timestamp: number }) | null;
  yourId: string;
  riders: TrackedRider[];
  /** Server time in milliseconds. */
  now: number;
  /** While this phone has no signal itself, nothing is known about the others. */
  online: boolean;
};

const stopNames: Record<PlanStop['kind'], string> = {
  fuel: 'Fuel stop', food: 'Food stop', regroup: 'Regroup point', stop: 'Stop',
};

export function createRideAlerts(saved?: AlertMemory) {
  const told = new Set(saved?.told);
  let distance = saved?.distance ?? null;
  let farTurn = saved?.farTurn ?? null;
  let nearTurn = saved?.nearTurn ?? null;
  let offRoute = saved?.offRoute ?? false;
  const detect = createOffRouteDetector(offRoute);
  let matcher: { route: Route; riders: ReturnType<typeof createRiderMatcher> } | undefined;

  /** The captain can change the route during the ride. */
  function follow(route: Route) {
    if (matcher?.route === route) return matcher.riders;
    // The saved places belong to the route from before the restart, which is the first one seen here.
    let known = saved?.riders;
    if (matcher) {
      // Distances still fit a route that only differs further on, but not one that starts somewhere else.
      const sameStart = distanceBetween(matcher.route.points[0], route.points[0]) < sameStartMeters;
      known = sameStart ? matcher.riders.distances() : {};
      if (!sameStart) distance = null;
      farTurn = null;
      nearTurn = null;
    }
    matcher = { route, riders: createRiderMatcher(route, known) };
    return matcher.riders;
  }

  const matchRider = (route: Route, id: string, position: Coordinate) => follow(route).match(id, position);

  /** True the first time something happens, and again only after it has cleared. */
  function once(key: string, happening: boolean, cleared: boolean) {
    if (cleared) told.delete(key);
    if (!happening || told.has(key)) return false;
    told.add(key);
    return true;
  }

  return {
    get distance() {
      return distance;
    },
    get offRoute() {
      return offRoute;
    },

    follow,
    matchRider,

    memory: (): AlertMemory => ({
      distance, riders: matcher?.riders.distances() ?? saved?.riders ?? {}, offRoute, told: [...told], farTurn, nearTurn,
    }),

    /** Returns banners to show, and turn directions that are only spoken. */
    check({ route, stops, fix, yourId, riders, now, online }: TrackInput) {
      const alerts: LiveAlert[] = [];
      const directions: string[] = [];
      const add = (kind: LiveAlert['kind'], riderId: string | null, title: string, detail: string) => {
        alerts.push({ id: `${kind}-${riderId ?? 'you'}-${now}-${alerts.length}`, kind, riderId, title, detail, urgent: false });
      };

      follow(route);
      if (fix) {
        const own = matchToRoute(route, fix, distance);
        distance = own.distance;
        const wasOff = offRoute;
        offRoute = detect({ ...own, accuracy: fix.accuracy, timestamp: fix.timestamp });
        if (offRoute && !wasOff) add('off-route', null, 'You are off the route', `The route is ${formatGap(own.away)} away`);
        if (!offRoute && wasOff) add('back-on-route', null, 'Back on the route', '');

        if (!offRoute && own.away < farFromRoute) {
          for (const stop of stops) {
            const left = stop.distance - distance;
            const reached = Math.abs(left) <= stopReached;
            const cleared = Math.abs(left) > 2 * stopNear;
            const name = stop.label || stopNames[stop.kind];
            if (once(`at-${stop.id}`, reached, cleared)) {
              told.add(`near-${stop.id}`);
              add('stop', null, `You have reached ${name}`, stop.label ? stopNames[stop.kind] : '');
            } else if (once(`near-${stop.id}`, left > stopReached && left <= stopNear, cleared)) {
              add('stop', null, `${name} in ${formatGap(left)}`, stop.label ? stopNames[stop.kind] : '');
            }
          }

          const turn = route.turns?.find(({ at }) => at > own.distance);
          if (turn) {
            const left = turn.at - distance;
            // About 500 and 80 meters at 60 km/h: the same time to react at any speed.
            const speed = Math.max(0, fix.speed ?? 0);
            const near = Math.min(160, Math.max(40, speed * 5));
            const far = Math.min(900, Math.max(300, speed * 30));
            if (left <= near) {
              if (nearTurn !== turn.at) directions.push(turn.text);
              nearTurn = turn.at;
            } else if (left <= far && farTurn !== turn.at && turn.kind !== 'straight') {
              directions.push(`In ${spokenDistance(left)}, ${lowerFirst(turn)}`);
              farTurn = turn.at;
            }
          }
        }
      }

      if (!online) return { alerts, directions };

      const you = riders.find(({ id }) => id === yourId);
      const captain = riders.find((rider) => rider.captain);
      const age = (rider: TrackedRider) => rider.position ? now - rider.position.at : Infinity;
      const placeOf = (rider: TrackedRider) => {
        if (rider.id === yourId) return offRoute ? null : distance;
        // An old position makes the gap grow by itself.
        if (!rider.position || age(rider) > minute) return null;
        const place = matchRider(route, rider.id, rider.position);
        return place.away < farFromRoute ? place.distance : null;
      };
      const captainAt = captain ? placeOf(captain) : null;

      for (const rider of riders) {
        const yours = rider.id === yourId;
        if (rider.captain || !(yours || you?.captain)) continue;
        const place = placeOf(rider);
        if (captain && captainAt !== null && place !== null) {
          const gap = captainAt - place;
          if (once(`behind-${rider.id}`, gap > behind.alertAt, gap < behind.clearAt)) {
            if (yours) add('behind', null, 'You are falling behind', `${captain.name} is ${formatGap(gap)} ahead`);
            else add('behind', rider.id, `${rider.name} is falling behind`, `${formatGap(gap)} behind you`);
          }
        }
        if (yours || !rider.sharing || !rider.position) continue;
        const quiet = age(rider);
        if (once(`no-signal-${rider.id}`, quiet > noSignal.alertAt, quiet < noSignal.clearAt)) {
          add('no-signal', rider.id, `No signal from ${rider.name}`, `Last seen ${Math.floor(quiet / minute)} minutes ago`);
        }
      }
      return { alerts, directions };
    },
  };
}

function spokenDistance(meters: number) {
  return `${Math.max(50, Math.round(meters / 50) * 50)} meters`;
}

function lowerFirst({ text }: Turn) {
  return text.charAt(0).toLowerCase() + text.slice(1);
}
