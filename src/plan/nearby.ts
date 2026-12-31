import { positionAt, type Coordinate, type Route } from '../group/groupRide.ts';
import { matchToRoute } from '../live/track.ts';
import type { PlanStop } from '../live/protocol.ts';
import { placesAround, type Place } from './places.ts';

export type NearbyKind = 'fuel' | 'food' | 'repair' | 'hotel' | 'restroom' | 'hospital';

/** What to look for in OpenStreetMap, and what kind of stop it becomes. */
const kinds: Record<NearbyKind, { tags: string[]; unnamed: string; stop: PlanStop['kind'] }> = {
  fuel: { tags: ['amenity:fuel'], unnamed: 'Petrol pump', stop: 'fuel' },
  food: { tags: ['amenity:restaurant', 'amenity:fast_food', 'amenity:cafe'], unnamed: 'Food', stop: 'food' },
  repair: { tags: ['shop:motorcycle_repair', 'shop:motorcycle', 'shop:tyres', 'shop:car_repair'], unnamed: 'Repair shop', stop: 'stop' },
  hotel: { tags: ['tourism:hotel', 'tourism:guest_house', 'tourism:motel'], unnamed: 'Hotel', stop: 'stop' },
  restroom: { tags: ['amenity:toilets'], unnamed: 'Restroom', stop: 'stop' },
  hospital: { tags: ['amenity:hospital', 'amenity:clinic'], unnamed: 'Hospital', stop: 'stop' },
};

export const stopKindOf = (kind: NearbyKind) => kinds[kind].stop;

export type FoundPlace = Place & {
  /** Meters along the route from the rider, or null without a route. */
  ahead: number | null;
  /** Meters from the route, or from the rider without one. */
  away: number;
};

export type Around =
  /** Riding: what comes next matters. distance is where the rider is. */
  | { route: Route; distance: number; riding: boolean }
  | { near: Coordinate };

const shown = 15;
const enough = 8;
/** Further from the road than this is a trip of its own. */
const furthestAway = 3000;
/** Already passed, but still quicker to turn round for than to find another. */
const justBehind = 300;

/** Asks for a few places on the way, one after the other, because the service is free and shared. */
export async function findNearbyPlaces(kind: NearbyKind, around: Around, signal?: AbortSignal): Promise<FoundPlace[]> {
  const { tags, unnamed } = kinds[kind];
  if ('near' in around) {
    const found = await placesAround(around.near, tags, 10, unnamed, signal);
    return found
      .map((place) => ({ ...place, ahead: null, away: matchToRoute(pointRoute(around.near), place, null).away }))
      .sort((a, b) => a.away - b.away).slice(0, shown);
  }
  const { route, distance, riding } = around;
  const left = route.meters - distance;
  const steps = riding ? [2000, 14_000, 28_000, 45_000].filter((step, index) => index === 0 || step < left)
    : [0.05, 0.3, 0.5, 0.7, 0.95].map((share) => share * left);
  const places = new Map<string, FoundPlace>();
  for (const step of steps) {
    const center = Math.min(route.meters, distance + step);
    for (const place of await placesAround(positionAt(route, center), tags, 8, unnamed, signal)) {
      const match = matchToRoute(route, place, center);
      const ahead = match.distance - distance;
      if (match.away <= furthestAway && ahead >= -justBehind) places.set(place.id, { ...place, ahead, away: match.away });
    }
    if (riding && places.size >= enough) break;
  }
  // A place off the road has to be a good deal nearer to be worth it.
  const cost = ({ ahead, away }: FoundPlace) => (riding ? Math.abs(ahead!) : 0) + away * 4;
  return [...places.values()].sort((a, b) => cost(a) - cost(b)).slice(0, shown).sort((a, b) => a.ahead! - b.ahead!);
}

/** So one point can be measured against with the same maths. */
function pointRoute(point: Coordinate) {
  return { points: [point, point], along: [0, 0] } as Route;
}
