import { measureRoute, positionAt, type Route, type RouteData } from '../group/groupRide.ts';
import { limits, type PlanStop, type RidePlan } from '../live/protocol.ts';
import { matchToRoute } from '../live/track.ts';
import { simplify, toCoordinates } from './geometry.ts';
import type { Place } from './places.ts';
import { PlanError } from './request.ts';
import { findWayPast } from './routing.ts';

/** Beside the road: nothing about the route has to change. */
const besideRoad = 60;
const furthestAway = 30_000;

/**
 * Adds a stop to a ride that may be going on. Only the part of the route around the stop changes, so riders elsewhere keep
 * their directions. `from` is how far the captain is along the route, which has to stay as it is up to there.
 */
export async function addStopToRide(plan: RidePlan, place: Place, kind: PlanStop['kind'], from: number, signal?: AbortSignal): Promise<RidePlan> {
  if (plan.stops.length >= limits.stops) throw new PlanError('too-far', `A ride can have up to ${limits.stops} stops.`);
  const route = measureRoute(plan.route);
  const match = matchToRoute(route, place, from);
  const stop = { id: unusedId(place.id, plan.stops), label: place.name.slice(0, 100), kind };
  const inOrder = (stops: PlanStop[]) => stops.sort((a, b) => a.distance - b.distance);
  if (match.away <= besideRoad && match.distance >= from) {
    return { ...plan, stops: inOrder([...plan.stops, { ...stop, distance: match.distance }]) };
  }
  if (match.away > furthestAway) {
    throw new PlanError('too-far', `${place.name} is ${Math.round(match.away / 1000)} km from the route. Choose somewhere closer.`);
  }

  // Leaves and rejoins the route around the place, but between the stops before and after it.
  const middle = Math.max(from, match.distance);
  const room = 500 + match.away * 1.5;
  const before = plan.stops.filter(({ distance }) => distance <= middle).map(({ distance }) => distance);
  const after = plan.stops.filter(({ distance }) => distance > middle).map(({ distance }) => distance);
  const leave = Math.max(from, middle - room, ...before);
  const rejoin = Math.min(route.meters, middle + room, ...after);
  const past = await findWayPast(positionAt(route, leave), place, positionAt(route, rejoin), signal);
  const joined = join(route, plan.route, past.route, leave, rejoin);
  return {
    ...plan,
    route: joined.route,
    stops: inOrder([
      ...plan.stops.map((other) => ({ ...other, distance: other.distance <= middle ? joined.before(other.distance) : joined.after(other.distance) })),
      { ...stop, distance: joined.during(past.viaDistances[0]) },
    ]),
  };
}

/** Puts another way in place of the route between two distances. */
function join(old: Route, data: RouteData, way: RouteData, leave: number, rejoin: number) {
  const head = data.coordinates.filter((_, index) => old.along[index] < leave - 1);
  const tail = data.coordinates.filter((_, index) => old.along[index] > rejoin + 1);
  let coordinates = [...head, ...way.coordinates, ...tail];
  let first = head.length;
  let last = head.length + way.coordinates.length - 1;
  if (coordinates.length > limits.routePoints) {
    const kept = simplify(coordinates.map(([latitude, longitude]) => ({ latitude, longitude })), limits.routePoints, [first, last]);
    coordinates = toCoordinates(kept.map((index) => ({ latitude: coordinates[index][0], longitude: coordinates[index][1] })));
    first = kept.indexOf(first);
    last = kept.indexOf(last);
  }
  const { along, meters } = measureRoute({ ...data, coordinates });
  // Straightening bends makes the line a little shorter, which is spread evenly.
  const scale = (value: number, length: number) => length > 0 ? value / length : 0;
  const before = (distance: number) => Math.min(distance, leave) * (leave > 0 ? scale(along[first], leave) : 1);
  const during = (distance: number) => along[first] + distance * scale(along[last] - along[first], way.meters);
  const after = (distance: number) => along[last] + Math.max(0, distance - rejoin) * scale(meters - along[last], old.meters - rejoin);

  const roads: RouteData['roads'] = [];
  const current = data.roads.findLast(({ at }) => at <= rejoin);
  for (const road of [
    ...data.roads.filter(({ at }) => at < leave).map(({ at, name }) => ({ at: before(at), name })),
    ...way.roads.map(({ at, name }) => ({ at: during(at), name })),
    ...current && rejoin < old.meters ? [{ at: along[last], name: current.name }] : [],
    ...data.roads.filter(({ at }) => at > rejoin).map(({ at, name }) => ({ at: after(at), name })),
  ]) {
    if (roads.at(-1)?.name !== road.name) roads.push({ at: Math.round(road.at), name: road.name });
  }
  const turns = data.turns && [
    ...data.turns.filter(({ at }) => at < leave).map((turn) => ({ ...turn, at: Math.round(before(turn.at)) })),
    // Without its last one, which says to arrive where the route simply goes on.
    ...(way.turns ?? []).slice(0, -1).map((turn) => ({ ...turn, at: Math.round(during(turn.at)) })),
    // The arrival can be listed a moment past the end of the line.
    ...data.turns.filter(({ at, kind }, index, all) => at > rejoin || (kind === 'arrive' && index === all.length - 1))
      .map((turn) => ({ ...turn, at: Math.round(Math.min(meters, after(turn.at))) })),
  ];
  const seconds = data.seconds !== undefined
    ? Math.round(data.seconds * (1 - (rejoin - leave) / old.meters) + (way.seconds ?? 0)) : undefined;
  const route: RouteData = {
    ...data, id: `planned-${Date.now()}`, coordinates, meters: Math.round(meters), roads, ...turns && { turns }, ...seconds !== undefined && { seconds },
  };
  return { route, before, during, after };
}

function unusedId(id: string, stops: PlanStop[]) {
  let unused = id;
  for (let copy = 2; stops.some((other) => other.id === unused); copy += 1) unused = `${id}-${copy}`;
  return unused;
}
