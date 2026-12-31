import type { RiderState, Route, StatusKind } from './groupRide.ts';

export type DemoRider = {
  id: string;
  name: string;
  color: string;
  /** Meters ahead of you at the start. Negative is behind. */
  offset: number;
  speed: number;
  /** Kind is null for a stop the rider says nothing about. */
  stops: { at: number; kind: StatusKind | null; seconds: number }[];
  noSignal?: { from: number; to: number };
};

export const yourSpeed = 15;
export const startDistance = 1500;

// Times are seconds of ride time. Everyone here is made up; no real rider or phone is involved.
export const demoRiders: DemoRider[] = [
  { id: 'manoj', name: 'Manoj', color: '#7B1FA2', offset: 470, speed: 15.1, stops: [{ at: 240, kind: null, seconds: 420 }, { at: 1500, kind: 'food', seconds: 600 }] },
  { id: 'asha', name: 'Asha', color: '#00796B', offset: -350, speed: 14.9, stops: [], noSignal: { from: 420, to: 780 } },
  { id: 'joel', name: 'Joel', color: '#C2185B', offset: -1100, speed: 16, stops: [{ at: 70, kind: 'fuel', seconds: 780 }] },
  { id: 'farah', name: 'Farah', color: '#E65100', offset: 900, speed: 15, stops: [{ at: 1000, kind: 'restroom', seconds: 300 }] },
  { id: 'dev', name: 'Dev', color: '#455A64', offset: -700, speed: 15, stops: [{ at: 600, kind: 'help', seconds: 420 }] },
];

/** Seconds until a stop is noticed, as in a real ride. */
const noticedAfter = 180;

export function demoRiderAt(rider: DemoRider, route: Route, now: number): RiderState {
  const { noSignal } = rider;
  const seenAt = noSignal && now > noSignal.from && now < noSignal.to ? noSignal.from : now;
  let moving = seenAt;
  let status: RiderState['status'] = null;
  let stoppedSince: number | undefined;
  for (const stop of rider.stops) {
    if (seenAt < stop.at) continue;
    moving -= Math.min(seenAt - stop.at, stop.seconds);
    if (seenAt >= stop.at + stop.seconds) continue;
    if (stop.kind) status = { kind: stop.kind, since: stop.at };
    if (seenAt - stop.at >= noticedAfter) stoppedSince = stop.at;
  }
  const distance = startDistance + rider.offset + rider.speed * moving;
  return {
    id: rider.id,
    name: rider.name,
    distance: Math.min(Math.max(distance, 0), route.meters),
    status,
    stoppedSince,
    seenAt,
  };
}
