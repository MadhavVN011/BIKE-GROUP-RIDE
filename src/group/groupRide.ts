import { distanceBetween } from '../ride.ts';

export type Coordinate = { latitude: number; longitude: number };

export type RouteData = {
  id: string;
  name: string;
  region: string;
  start: string;
  meters: number;
  /** Expected riding time. */
  seconds?: number;
  /** [latitude, longitude] pairs. */
  coordinates: number[][];
  roads: { at: number; name: string }[];
  /** Missing for imported tracks, which have no directions. */
  turns?: Turn[];
};

export type Turn = {
  /** Meters along the route. */
  at: number;
  kind: 'left' | 'right' | 'slight-left' | 'slight-right' | 'straight' | 'uturn' | 'roundabout' | 'arrive';
  /** For example "Turn left onto Old Mumbai Highway". */
  text: string;
};

export type Route = Omit<RouteData, 'coordinates'> & {
  points: Coordinate[];
  /** Distance from the start to each point. */
  along: number[];
};

export type StatusKind = 'restroom' | 'fuel' | 'food' | 'break' | 'help';
export type Status = { kind: StatusKind; since: number };

export type RiderState = {
  id: string;
  name: string;
  /** Meters along the route. */
  distance: number;
  /** Where the phone really is. Missing for simulated riders, who are always on the route. */
  position?: Coordinate & { heading: number };
  /** Too far from the route for the distance to mean anything. */
  offRoute?: boolean;
  /** Has not shared a position, so there is nothing to show on the map. */
  hidden?: boolean;
  phone?: string | null;
  color?: string;
  captain?: boolean;
  status: Status | null;
  /** Has stood still for a while, since this ride time. */
  stoppedSince?: number;
  /** Ride time of the newest position. Older than now when the rider has no signal. */
  seenAt: number;
};

export function measureRoute({ coordinates, ...route }: RouteData): Route {
  const points = coordinates.map(([latitude, longitude]) => ({ latitude, longitude }));
  const along = [0];
  for (let index = 1; index < points.length; index += 1) {
    along.push(along[index - 1] + distanceBetween(points[index - 1], points[index]));
  }
  return { ...route, points, along, meters: along[along.length - 1] };
}

export function positionAt(route: Route, distance: number): Coordinate & { heading: number } {
  const target = Math.min(Math.max(distance, 0), route.meters);
  let low = 1;
  let high = route.along.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (route.along[middle] < target) low = middle + 1;
    else high = middle;
  }
  const from = route.points[low - 1];
  const to = route.points[low];
  const length = route.along[low] - route.along[low - 1];
  const share = length > 0 ? (target - route.along[low - 1]) / length : 0;
  const east = (to.longitude - from.longitude) * Math.cos(from.latitude * Math.PI / 180);
  const north = to.latitude - from.latitude;
  return {
    latitude: from.latitude + (to.latitude - from.latitude) * share,
    longitude: from.longitude + (to.longitude - from.longitude) * share,
    heading: (Math.atan2(east, north) * 180 / Math.PI + 360) % 360,
  };
}

export function guidanceAt(route: Route, distance: number) {
  const upcoming = route.roads.findIndex((road) => road.at > distance);
  const next = upcoming === -1 ? undefined : route.roads[upcoming];
  const current = route.roads[upcoming === -1 ? route.roads.length - 1 : Math.max(0, upcoming - 1)];
  return {
    road: current?.name ?? '',
    next: next?.name ?? route.name,
    metersToNext: Math.max(0, (next?.at ?? route.meters) - distance),
  };
}

/** The next turn to make, or undefined on imported tracks and after the last one. */
export function nextTurn(route: Route, distance: number) {
  const turn = route.turns?.find(({ at }) => at > distance);
  return turn && { ...turn, meters: turn.at - distance };
}

export function formatGap(meters: number) {
  const rounded = Math.round(Math.abs(meters) / 10) * 10;
  return rounded < 1000 ? `${rounded} m` : `${(rounded / 1000).toFixed(1)} km`;
}

/** "+470 m" for riders ahead of you, "-1.1 km" for riders behind. */
export function gapLabel(meters: number) {
  if (Math.abs(meters) < 15) return 'With you';
  return `${meters > 0 ? '+' : '-'}${formatGap(meters)}`;
}

export function gapPhrase(meters: number) {
  if (Math.abs(meters) < 15) return 'With you';
  return `${formatGap(meters)} ${meters > 0 ? 'ahead' : 'behind'}`;
}

export function formatAge(seconds: number) {
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} hr ${minutes % 60} min ago`;
}

export function formatDuration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min`;
}

const signalLostAfter = 60;

export function hasLostSignal(rider: RiderState, now: number) {
  return now - rider.seenAt > signalLostAfter;
}

export function inRoadOrder(riders: RiderState[]) {
  return [...riders].sort((a, b) => b.distance - a.distance);
}

/** Riders whose status is new since the previous reading, most urgent first. */
export function newStatuses(before: RiderState[], after: RiderState[]) {
  const known = new Map(before.map((rider) => [rider.id, rider.status?.since]));
  return after
    .filter((rider) => rider.status && known.get(rider.id) !== rider.status.since)
    .sort((a, b) => Number(b.status?.kind === 'help') - Number(a.status?.kind === 'help'));
}

/**
 * Space to leave above and below a fitted route, or null when too little of the map is showing.
 * With almost no space the map would zoom far out.
 */
export function fitMargins(visibleHeight: number) {
  if (visibleHeight < 60) return null;
  return visibleHeight < 180 ? { top: 15, bottom: 15 } : { top: 60, bottom: 50 };
}
