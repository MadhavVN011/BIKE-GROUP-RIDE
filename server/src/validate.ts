// Turns untrusted JSON into messages with known fields only, or null when anything is wrong.
import {
  limits, parseJam, type ClientMessage, type NewRider, type PlanStop, type RidePlan, type RouteData, type StatusKind,
} from '../../src/live/protocol.ts';
import { distanceBetween } from '../../src/ride.ts';

/** The most a request body or message can hold: a full plan and a little around it. */
export const maximumInput = limits.plan + 1000;

const dayMs = 24 * 60 * 60 * 1000;
/** Longest place name, road name or instruction. */
const longText = 300;
const stopKinds: PlanStop['kind'][] = ['fuel', 'food', 'regroup', 'stop'];
const statusKinds: StatusKind[] = ['restroom', 'fuel', 'food', 'break', 'help'];
const turnKinds: NonNullable<RouteData['turns']>[number]['kind'][] = [
  'left', 'right', 'slight-left', 'slight-right', 'straight', 'uturn', 'roundabout', 'arrive',
];

class Invalid extends Error {}

function read<T>(text: string, build: (input: unknown) => T): T | null {
  if (text.length > maximumInput) return null;
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return null;
  }
  try {
    return build(input);
  } catch (error) {
    if (error instanceof Invalid) return null;
    throw error;
  }
}

function object(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Invalid();
  return value as Record<string, unknown>;
}

function list(value: unknown, minimum: number, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum) throw new Invalid();
  return value;
}

function number(value: unknown, minimum: number, maximum: number) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) throw new Invalid();
  return value;
}

function string(value: unknown, minimum: number, maximum: number) {
  if (typeof value !== 'string') throw new Invalid();
  const clean = value.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  if (clean.length < minimum || clean.length > maximum) throw new Invalid();
  return clean;
}

function pattern(value: unknown, expected: RegExp) {
  if (typeof value !== 'string' || !expected.test(value)) throw new Invalid();
  return value;
}

function oneOf<T extends string>(value: unknown, options: T[]) {
  if (!options.includes(value as T)) throw new Invalid();
  return value as T;
}

function boolean(value: unknown) {
  if (typeof value !== 'boolean') throw new Invalid();
  return value;
}

function toRider(input: unknown): NewRider {
  const { name, color, phone } = object(input);
  return {
    name: string(name, 1, limits.name),
    color: pattern(color, /^#[0-9a-f]{6}$/i),
    // Phones put it in a tel: link.
    phone: phone === null || phone === '' ? null : pattern(string(phone, 1, limits.phone), /^[\d\s()+.-]+$/),
  };
}

function toRoute(input: unknown): RouteData {
  const route = object(input);
  const coordinates = list(route.coordinates, 2, limits.routePoints).map((point) => {
    const [latitude, longitude] = list(point, 2, 2);
    return [number(latitude, -90, 90), number(longitude, -180, 180)];
  });
  const meters = number(route.meters, 1, 10_000_000);
  const at = (value: unknown) => number(value, 0, 10_000_000);
  return {
    id: string(route.id, 0, longText),
    name: string(route.name, 0, longText),
    region: string(route.region, 0, longText),
    start: string(route.start, 0, longText),
    meters,
    ...(route.seconds !== undefined && { seconds: number(route.seconds, 0, 30 * dayMs / 1000) }),
    coordinates,
    roads: list(route.roads, 0, limits.routePoints).map((road) => {
      const { at: start, name } = object(road);
      return { at: at(start), name: string(name, 0, longText) };
    }),
    ...(route.turns !== undefined && {
      turns: list(route.turns, 0, limits.routePoints).map((turn) => {
        const { at: start, kind, text } = object(turn);
        return { at: at(start), kind: oneOf(kind, turnKinds), text: string(text, 0, longText) };
      }),
    }),
  };
}

function toPlan(input: unknown, now: number): RidePlan {
  const { name, meetAt, meetPlace, route: routeInput, stops } = object(input);
  const route = toRoute(routeInput);
  // Phones place stops on the measured line, which can be slightly longer than the stated length.
  const points = route.coordinates.map(([latitude, longitude]) => ({ latitude, longitude }));
  const measured = points.reduce((sum, point, index) => index ? sum + distanceBetween(points[index - 1], point) : 0, 0);
  const plan: RidePlan = {
    name: string(name, 1, longText),
    meetAt: meetAt === null ? null : number(meetAt, 0, now + 366 * dayMs),
    meetPlace: string(meetPlace, 0, longText),
    route,
    stops: list(stops, 0, limits.stops).map((stop) => {
      const { id, label, kind, distance } = object(stop);
      return {
        id: string(id, 1, longText),
        label: string(label, 0, longText),
        kind: oneOf(kind, stopKinds),
        distance: number(distance, 0, Math.max(route.meters, measured) + 1),
      };
    }),
  };
  if (new TextEncoder().encode(JSON.stringify(plan)).length > limits.plan) throw new Invalid();
  return plan;
}

function toMessage(input: unknown, now: number): ClientMessage {
  const message = object(input);
  switch (message.type) {
    case 'position': {
      const { latitude, longitude, heading, speed, accuracy } = object(message.position);
      // Phones report -1 when they do not know the heading or speed.
      const known = (value: unknown, maximum: number) =>
        value === null || (typeof value === 'number' && value < 0) ? null : number(value, 0, maximum);
      return {
        type: 'position',
        position: {
          latitude: number(latitude, -90, 90),
          longitude: number(longitude, -180, 180),
          heading: known(heading, 360),
          speed: known(speed, 150),
          accuracy: number(accuracy, 0, 100_000),
        },
        // Slightly negative when the phone's clock is behind its GPS time.
        ageMs: Math.max(0, number(message.ageMs, -dayMs, dayMs)),
      };
    }
    case 'sharing':
      return { type: 'sharing', on: boolean(message.on) };
    case 'status':
      return { type: 'status', status: message.status === null ? null : oneOf(message.status, statusKinds) };
    case 'message':
      return { type: 'message', text: string(message.text, 1, limits.message) };
    case 'voice': {
      const { mime, seconds, data } = message;
      if (typeof data !== 'string' || data.length > limits.voice || data.length % 4) throw new Invalid();
      return {
        type: 'voice',
        mime: pattern(mime, /^audio\/[\w.+-]{1,40}$/),
        // A recording stopped at the limit can run over by a moment.
        seconds: Math.min(limits.voiceSeconds, number(seconds, 0, limits.voiceSeconds + 1)),
        data: pattern(data, /^[A-Za-z0-9+/]+={0,2}$/),
      };
    }
    case 'jam': {
      if (message.url === null) return { type: 'jam', url: null };
      const url = typeof message.url === 'string' ? parseJam(message.url) : null;
      if (!url || url !== message.url) throw new Invalid();
      return { type: 'jam', url };
    }
    case 'leave':
    case 'start':
    case 'end':
    case 'regrouped':
      return { type: message.type };
    case 'plan':
      return { type: 'plan', plan: toPlan(message.plan, now) };
    case 'regroup':
      return { type: 'regroup', stopId: message.stopId === null ? null : string(message.stopId, 1, longText) };
    case 'remove':
      return { type: 'remove', riderId: string(message.riderId, 1, longText) };
    default:
      throw new Invalid();
  }
}

export const parseNewRide = (text: string, now: number) => read(text, (input) => {
  const { rider, plan } = object(input);
  return { rider: toRider(rider), plan: toPlan(plan, now) };
});

export const parseNewRider = (text: string) => read(text, (input) => toRider(object(input).rider));

/** The name of a new partner. */
export const parsePartner = (text: string) => read(text, (input) => string(object(input).name, 1, limits.name));

export const parseCode = (text: string) => read(text, (input) => string(object(input).code, 1, 40));

export const parseId = (text: string) => read(text, (input) => string(object(input).id, 1, longText));

export const parseCutOff = (text: string) => read(text, (input) => {
  const { id, on } = object(input);
  return { id: id === null ? null : string(id, 1, longText), on: boolean(on) };
});

export const parseMessage = (text: string, now: number) => read(text, (input) => toMessage(input, now));
