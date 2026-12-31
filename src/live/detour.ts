import { distanceBetween } from '../ride.ts';
import { measureRoute, nextTurn, positionAt, type Coordinate, type Route, type RouteData } from '../group/groupRide.ts';
import { createOffRouteDetector, createTurnPrompts, lowerFirst, matchToRoute, spokenDistance } from './track.ts';

export type DetourFix = Coordinate & { accuracy: number | null; speed: number | null; heading: number | null; timestamp: number };

/** Survives Android restarting the app, or every restart would ask the free route service again. */
export type DetourMemory = { data: RouteData | null; distance: number; askedAt: number };

const askAgainMs = 15_000;
const longestWaitMs = 4 * 60_000;
/** Beyond this it is not a wrong turn. */
const farthest = 100_000;
const arrivedWithin = 300;

type Deps = {
  /** Directions between two places by road. */
  find: (from: DetourFix, to: Coordinate) => Promise<RouteData>;
  now: () => number;
  /** New directions arrived. Say this. */
  onFound: (text: string) => void;
};

/** Directions back to the group's route for a rider who has left it. The group's own route never changes. */
export function createDetours({ find, now, onFound }: Deps, saved?: DetourMemory) {
  let detour: { data: RouteData; route: Route; distance: number } | null = saved?.data
    ? { data: saved.data, route: measureRoute(saved.data), distance: saved.distance } : null;
  let prompts = createTurnPrompts();
  let strayed = createOffRouteDetector();
  let askedAt = saved?.askedAt ?? -Infinity;
  let failures = 0;
  /** The request being waited for. Dropped when the rider is back before the answer. */
  let request: object | null = null;
  let group: Route | null = null;

  function clear() {
    detour = null;
    request = null;
    failures = 0;
  }

  function ask(fix: DetourFix, to: Coordinate) {
    const wait = Math.min(longestWaitMs, askAgainMs * 2 ** failures);
    if (request || Math.abs(now() - askedAt) < wait) return;
    askedAt = now();
    const mine = {};
    request = mine;
    find(fix, to).then((data) => {
      if (request !== mine) return;
      request = null;
      failures = 0;
      detour = { data, route: measureRoute(data), distance: 0 };
      strayed = createOffRouteDetector();
      const turn = nextTurn(detour.route, 0);
      // The first turn is announced right here, so only its last moment is still to come.
      prompts = createTurnPrompts(turn?.at);
      onFound(turn ? `New directions. In ${spokenDistance(turn.meters)}, ${lowerFirst(turn)}` : 'New directions back to the route');
    }, () => {
      if (request !== mine) return;
      request = null;
      failures += 1;
    });
  }

  return {
    get current() {
      return detour && { route: detour.route, distance: detour.distance };
    },

    memory: (): DetourMemory => ({ data: detour?.data ?? null, distance: detour?.distance ?? 0, askedAt }),

    /** Call with every position, also on the route. Returns turns to speak. */
    follow({ fix, route, progress, offRoute, stops }: {
      fix: DetourFix;
      route: Route;
      /** Meters along the group's route, as far as known. */
      progress: number | null;
      offRoute: boolean;
      stops: { distance: number }[];
    }): string[] {
      if (group && group !== route) clear();
      group = route;
      // Whoever has arrived may ride wherever they like.
      if (!offRoute || (progress !== null && route.meters - progress < arrivedWithin)) {
        if (detour || request) clear();
        return [];
      }
      if (detour) {
        const { distance, away } = matchToRoute(detour.route, fix, detour.distance);
        detour.distance = distance;
        const lost = strayed({ away, accuracy: fix.accuracy, timestamp: fix.timestamp });
        if (!lost && detour.route.meters - distance > 30) return prompts.next(detour.route, distance, fix.speed);
      }
      // Rejoin a little further on, because going back to the missed turn is rarely the best way. But never skip a stop.
      const nearest = matchToRoute(route, fix, progress);
      if (nearest.away > farthest) return [];
      const nextStop = Math.min(route.meters, ...stops.map(({ distance }) => distance).filter((distance) => distance > nearest.distance));
      const target = positionAt(route, Math.min(nextStop, nearest.distance + Math.max(400, nearest.away)));
      if (distanceBetween(fix, target) > 30) ask(fix, target);
      return [];
    },
  };
}
