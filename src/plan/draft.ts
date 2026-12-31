import { measureRoute, positionAt, type RouteData } from '../group/groupRide.ts';
import { limits, type PlanStop, type RidePlan } from '../live/protocol.ts';
import type { Place } from './places.ts';

export type Via = { place: Place; kind: PlanStop['kind'] };

/** Everything chosen so far. Kept outside the planning screen, so another one opening on top does not lose it. */
export type Draft = {
  step: 'explore' | 'place' | 'create';
  start: Place | null;
  /** Null for saved, imported and sample routes, which stay as they are. */
  destination: Place | null;
  vias: Via[];
  avoidHighways: boolean;
  avoidTolls: boolean;
  name: string;
  meetAt: number | null;
  /** Null follows the start of the route. */
  meetPlace: string | null;
  route: RouteData | null;
  stops: PlanStop[];
  /** The choices the route was made for. */
  routedFor: string | null;
  /** Set when the plan was opened again, so saving updates it. */
  savedId: string | null;
};

export const emptyDraft: Draft = {
  step: 'explore', start: null, destination: null, vias: [], avoidHighways: false, avoidTolls: false,
  name: '', meetAt: null, meetPlace: null, route: null, stops: [], routedFor: null, savedId: null,
};

export function startOf({ start, coordinates: [[latitude, longitude]] }: RouteData): Place {
  return { id: 'start', name: start, detail: '', latitude, longitude };
}

/** For replacing a route that is fixed: the same ends and stops as places, so a new route can also go somewhere else. */
export function placesOf(route: RouteData, stops: PlanStop[]): Pick<Draft, 'start' | 'destination' | 'vias'> {
  const [latitude, longitude] = route.coordinates[route.coordinates.length - 1];
  const measured = measureRoute(route);
  return {
    start: startOf(route),
    destination: { id: 'end', name: route.name, detail: route.region, latitude, longitude },
    vias: stops.map(({ id, label, kind, distance }) => ({ place: { id, name: label, detail: '', ...positionAt(measured, distance) }, kind })),
  };
}

/** How a route was made, which the ride itself does not say. */
export type RouteChoices = Pick<Draft, 'start' | 'destination' | 'vias' | 'avoidHighways' | 'avoidTolls' | 'routedFor'> & {
  routeId: string;
};

export function routeChoices(draft: Draft, routeId: string): RouteChoices | null {
  const { start, destination, vias, avoidHighways, avoidTolls, routedFor } = draft;
  return destination && { routeId, start, destination, vias, avoidHighways, avoidTolls, routedFor };
}

/** For changing a ride that exists. Without the choices for this route, its line stays and only stops close to it fit. */
export function draftOf({ name, meetAt, meetPlace, route, stops }: RidePlan, choices: RouteChoices | null): Draft {
  const { routeId, ...known } = choices?.routeId === route.id ? choices : { ...emptyDraft, routeId: '' };
  return {
    ...emptyDraft,
    start: known.start,
    destination: known.destination,
    vias: known.vias,
    avoidHighways: known.avoidHighways,
    avoidTolls: known.avoidTolls,
    routedFor: known.routedFor,
    step: 'create',
    name,
    meetAt,
    meetPlace: meetPlace !== '' && meetPlace === route.start.slice(0, limits.name).trim() ? null : meetPlace,
    route,
    stops,
  };
}
