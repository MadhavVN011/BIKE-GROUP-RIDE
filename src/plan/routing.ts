import { measureRoute, type Coordinate, type RouteData, type Turn } from '../group/groupRide.ts';
import { limits } from '../live/protocol.ts';
import { simplify, toCoordinates } from './geometry.ts';
import type { Place } from './places.ts';
import { PlanError, requestJson } from './request.ts';

type Maneuver = {
  type: number;
  /** Kilometers. */
  length: number;
  begin_shape_index: number;
  street_names?: string[];
  /** Present when the road has more names at the turn than further on. */
  begin_street_names?: string[];
  roundabout_exit_count?: number;
};
type Leg = { shape: string; maneuvers: Maneuver[]; summary: { time: number } };

const service = 'https://valhalla1.openstreetmap.de/route';
const locationsPerRequest = 10;

export type RouteRequest = {
  /** Start, any stops, then the destination. */
  places: Place[];
  avoidHighways: boolean;
  avoidTolls: boolean;
  signal?: AbortSignal;
};

/** viaDistances has the distance along the route of each stop between the start and the destination. */
export async function findRoute({ places, avoidHighways, avoidTolls, signal }: RouteRequest): Promise<{
  route: RouteData;
  viaDistances: number[];
}> {
  const options = { ...(avoidHighways && { use_highways: 0 }), ...(avoidTolls && { use_tolls: 0 }) };
  const legs: Leg[] = [];
  // Each request starts from the last place of the one before.
  for (let first = 0; first < places.length - 1; first += locationsPerRequest - 1) {
    await waitForTurn(signal);
    legs.push(...await requestLegs({
      locations: places.slice(first, first + locationsPerRequest)
        .map(({ latitude, longitude }) => ({ lat: latitude, lon: longitude })),
      // Keeps off roads closed to motorcycles, such as the Mumbai-Pune Expressway.
      costing: 'motorcycle',
      costing_options: { motorcycle: options },
      units: 'kilometers',
    }, signal));
  }
  return buildRoute(places, legs);
}

/** Directions for one rider who left the route. Named after nothing, because they end somewhere along the road. */
export async function findWayBack(from: Coordinate & { heading: number | null }, to: Coordinate): Promise<RouteData> {
  await waitForTurn();
  const legs = await requestLegs({
    locations: [
      // Knowing which way they ride avoids asking for a U-turn where going on is as good.
      { lat: from.latitude, lon: from.longitude, ...from.heading !== null && { heading: Math.round(from.heading) % 360, heading_tolerance: 60 } },
      { lat: to.latitude, lon: to.longitude },
    ],
    costing: 'motorcycle',
    units: 'kilometers',
  });
  const place = { id: '', name: '', detail: '' };
  const { route } = buildRoute([{ ...from, ...place }, { ...to, ...place }], legs);
  return { ...route, turns: route.turns?.filter(({ kind }) => kind !== 'arrive') };
}

/** From one point of a route past a place and back onto the route, both in the direction of the ride. */
export async function findWayPast(from: Facing, place: Place, to: Facing, signal?: AbortSignal) {
  await waitForTurn(signal);
  const facing = ({ latitude, longitude, heading }: Facing) => ({ lat: latitude, lon: longitude, heading: Math.round(heading) % 360, heading_tolerance: 60 });
  const legs = await requestLegs({
    locations: [facing(from), { lat: place.latitude, lon: place.longitude }, facing(to)],
    costing: 'motorcycle',
    units: 'kilometers',
  }, signal);
  const unnamed = { id: '', name: '', detail: '' };
  return buildRoute([{ ...from, ...unnamed }, place, { ...to, ...unnamed }], legs);
}

type Facing = Coordinate & { heading: number };

let nextRequestAt = 0;

/** The service is free and shared: one request per second at most. */
async function waitForTurn(signal?: AbortSignal) {
  while (true) {
    signal?.throwIfAborted();
    const wait = nextRequestAt - performance.now();
    if (wait <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
  nextRequestAt = performance.now() + 1100;
}

async function requestLegs(request: object, signal?: AbortSignal): Promise<Leg[]> {
  const { ok, body } = await requestJson(service, signal, request);
  if (ok && Array.isArray(body?.trip?.legs)) return body.trip.legs;
  switch (body?.error_code) {
    case 154:
      throw new PlanError('too-far', 'That is too far for one ride. Choose places less than 1,500 km apart by road.');
    case 171:
      throw new PlanError('no-route', 'One of the places has no road near it. Choose a point closer to a road.');
    case 170:
    case 442:
      throw new PlanError('no-route', 'No road for motorcycles connects these places.');
    default:
      throw new PlanError('service', 'The route service is not working right now. Try again in a minute.');
  }
}

function buildRoute(places: Place[], legs: Leg[]) {
  const points: Coordinate[] = [];
  const legStarts = legs.map(({ shape }) => {
    const start = Math.max(0, points.length - 1);
    // A leg begins where the one before it ended.
    for (const point of decodePolyline(shape).slice(points.length > 0 ? 1 : 0)) points.push(point);
    return start;
  });
  const maneuvers = legs.flatMap((leg, index) => leg.maneuvers.map((maneuver) => ({
    ...maneuver,
    leg: index,
    point: legStarts[index] + maneuver.begin_shape_index,
  })));

  const kept = simplify(points, limits.routePoints, maneuvers.map(({ point }) => point));
  const start = places[0];
  const destination = places[places.length - 1];
  const route: RouteData = {
    id: `planned-${Date.now()}`,
    name: destination.name,
    region: destination.detail,
    start: start.name,
    meters: 0,
    seconds: Math.round(legs.reduce((total, leg) => total + leg.summary.time, 0)),
    coordinates: toCoordinates(kept.map((index) => points[index])),
    roads: [],
  };
  // Phones measure the simplified line, so every distance has to come from it too.
  const { along, meters } = measureRoute(route);
  if (meters < 20) throw new PlanError('no-route', 'These places are in the same spot. Choose another destination.');
  const distances = new Map(kept.map((point, index) => [point, along[index]]));
  const steps = maneuvers.map((maneuver) => ({ ...maneuver, at: Math.round(distances.get(maneuver.point)!) }));

  return {
    route: { ...route, meters: Math.round(meters), roads: listRoads(steps), turns: listTurns(steps, places) },
    viaDistances: legStarts.slice(1).map((point) => distances.get(point)!),
  };
}

type Step = Maneuver & { leg: number; at: number };

const roundaboutEnter = 26;
const roundaboutExit = 27;

function listRoads(steps: Step[]) {
  const roads: RouteData['roads'] = [];
  for (const step of steps) {
    const name = step.type === roundaboutEnter ? null : roadName(step.street_names);
    // Ramps and links belong to the road before them.
    if (!name && step.length < 1) continue;
    const road = { at: roads.length > 0 ? step.at : 0, name: name ?? 'Unnamed road' };
    const previous = roads.at(-1);
    if (previous?.name === road.name) continue;
    if (previous && previous.at >= road.at) previous.name = road.name;
    else roads.push(road);
  }
  return roads.length > 0 ? roads : [{ at: 0, name: 'Unnamed road' }];
}

const arrivals = [4, 5, 6];
// Numbers are Valhalla's maneuver types. Those missing here, such as "continue", need no action.
const actions: Record<number, [Turn['kind'], string]> = {
  9: ['slight-right', 'Bear right'],
  10: ['right', 'Turn right'],
  11: ['right', 'Turn sharp right'],
  12: ['uturn', 'Make a U-turn'],
  13: ['uturn', 'Make a U-turn'],
  14: ['left', 'Turn sharp left'],
  15: ['left', 'Turn left'],
  16: ['slight-left', 'Bear left'],
  17: ['straight', 'Go straight'],
  18: ['right', 'Take the ramp on the right'],
  19: ['left', 'Take the ramp on the left'],
  20: ['slight-right', 'Take the exit on the right'],
  21: ['slight-left', 'Take the exit on the left'],
  22: ['straight', 'Keep straight'],
  23: ['slight-right', 'Keep right'],
  24: ['slight-left', 'Keep left'],
  25: ['straight', 'Merge'],
  27: ['roundabout', 'Leave the roundabout'],
  28: ['straight', 'Take the ferry'],
  37: ['slight-right', 'Merge right'],
  38: ['slight-left', 'Merge left'],
};

function listTurns(steps: Step[], places: Place[]) {
  const turns: Turn[] = [];
  let current: string | null = null;
  steps.forEach((step, index) => {
    const { type, at } = step;
    let onto: string | null = roadName(namesAt(step));
    if (arrivals.includes(type)) {
      turns.push({ at, kind: 'arrive', text: `Arrive at ${places[step.leg + 1].name}` });
    } else if (type === roundaboutEnter) {
      const next = steps[index + 1];
      onto = next?.type === roundaboutExit ? roadName(namesAt(next)) : null;
      const exit = step.roundabout_exit_count ? `, take exit ${step.roundabout_exit_count}` : '';
      turns.push({ at, kind: 'roundabout', text: `At the roundabout${exit}${onto ? ` onto ${onto}` : ''}` });
    } else if (actions[type] && !(type === roundaboutExit && steps[index - 1]?.type === roundaboutEnter)) {
      const [kind, action] = actions[type];
      const road = onto && (onto === current ? ` to stay on ${onto}` : ` onto ${onto}`);
      turns.push({ at, kind, text: action + (road ?? '') });
    }
    if (type !== roundaboutEnter) current = roadName(step.street_names) ?? current;
  });
  return turns;
}

/** The road's names further on come first, because only those keep matching the signs. */
function namesAt({ street_names = [], begin_street_names = [] }: Maneuver) {
  return [...street_names, ...begin_street_names];
}

const maximumRoadName = 32;

/** Riders know highways by number and streets by name, so use both when they fit. */
function roadName(names: string[] = []): string | null {
  const isNumber = (name: string) => /^[A-Z0-9 ./-]{1,8}$/.test(name);
  const rank = (number: string) => ['NH', 'SH'].indexOf(number.slice(0, 2)) + 1 || (number.startsWith('AH') ? 4 : 3);
  // Map data has both "SH72" and "SH 72".
  const [number] = names.filter(isNumber).map((other) => other.replace(/^([A-Z]+)[ -](?=\d)/, '$1'))
    .sort((a, b) => rank(a) - rank(b));
  const name = names.find((other) => !isNumber(other));
  if (!name || !number) return name ?? number ?? null;
  const both = `${name} (${number})`;
  return both.length <= maximumRoadName ? both : number;
}

function decodePolyline(shape: string) {
  const points: Coordinate[] = [];
  let index = 0;
  const next = () => {
    let value = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = shape.charCodeAt(index) - 63;
      index += 1;
      value |= (byte & 31) << shift;
      shift += 5;
    } while (byte >= 32);
    return value & 1 ? ~(value >> 1) : value >> 1;
  };
  let latitude = 0;
  let longitude = 0;
  while (index < shape.length) {
    latitude += next();
    longitude += next();
    points.push({ latitude: latitude / 1e6, longitude: longitude / 1e6 });
  }
  return points;
}
