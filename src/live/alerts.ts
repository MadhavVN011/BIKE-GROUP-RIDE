import type { LiveAlert } from './liveView.ts';
import { formatGap } from '../group/groupRide.ts';
import { meetingTime } from '../plan/planText.ts';
import type { LiveRider, RideEvent, RidePlan, RideSnapshot, StatusKind } from './protocol.ts';

export const statusTitle: Record<StatusKind, (name: string) => string> = {
  restroom: (name) => `${name} is taking a restroom break`,
  fuel: (name) => `${name} is refueling`,
  food: (name) => `${name} is stopping for food`,
  break: (name) => `${name} is taking a short break`,
  help: (name) => `${name} needs help`,
};

/** The alert for something another rider did. Statuses come from newStatusAlerts, which also catches missed ones. */
export function eventAlert(event: RideEvent, yourId: string): LiveAlert | null {
  if (event.riderId === yourId || event.kind === 'status') return null;
  const alert = { id: event.id, kind: event.kind, riderId: event.riderId, urgent: false };
  const name = event.riderName;
  if (event.kind === 'message') return { ...alert, title: `Message from ${name}`, detail: event.text };
  return { ...alert, title: `${name} ${event.kind} the ride`, detail: '' };
}

/** The alert for a request to regroup. Reads the ride instead of an event, so a phone that had no signal hears it later. */
export function regroupAlert({ regroup, plan, riders }: RideSnapshot, seenSince: number | null, yourId: string): LiveAlert | null {
  const captain = riders.find((rider) => rider.captain);
  if (!regroup || !captain || captain.id === yourId || regroup.since === seenSince) return null;
  const stop = plan.stops.find(({ id }) => id === regroup.stopId);
  return {
    id: `regroup-${regroup.since}`,
    kind: 'regroup',
    riderId: captain.id,
    title: 'Time to regroup',
    detail: stop ? `Meet at ${stop.label}` : `Meet where ${captain.name} is`,
    urgent: false,
  };
}

/** Reads the ride like regroupAlert does, for the same reason. */
export function jamAlert({ jam, riders }: RideSnapshot, seenSince: number | null, yourId: string): LiveAlert | null {
  const host = riders.find(({ id }) => id === jam?.riderId);
  if (!jam || !host || host.id === yourId || jam.since === seenSince) return null;
  return {
    id: `jam-${jam.since}`, kind: 'jam', riderId: host.id, title: `${host.name} shared a Jam`, detail: 'Join it under Music', urgent: false,
  };
}

/** Every message about the ride brings a new copy of its route, so compare what is in it. */
export function sameRoute(a: RidePlan['route'], b: RidePlan['route']) {
  return a.id === b.id && a.meters === b.meters && a.coordinates.length === b.coordinates.length;
}

/** What the captain changed, in words, or null when nothing a rider would notice. */
export function planChange(before: RidePlan, after: RidePlan) {
  const { route, stops, meetAt, meetPlace, name } = after;
  const missingIn = (others: RidePlan['stops']) => ({ id }: { id: string }) => !others.some((other) => other.id === id);
  const labels = (list: RidePlan['stops']) => list.map(({ label }) => label).join(', ');
  const added = stops.filter(missingIn(before.stops));
  const removed = before.stops.filter(missingIn(stops));
  const newEnds = before.route.start !== route.start || before.route.name !== route.name;
  const meeting = [meetAt !== null && meetingTime(meetAt), meetPlace && `at ${meetPlace}`].filter(Boolean).join(' ');
  return [
    (before.meetAt !== meetAt || before.meetPlace !== meetPlace) && (meeting ? `Meet ${meeting}` : 'No meeting time or place'),
    newEnds ? `New route: ${route.start} to ${route.name}, ${formatGap(route.meters)}`
      : !sameRoute(before.route, route) && `The route is now ${formatGap(route.meters)}`,
    added.length > 0 && `New stop: ${labels(added)}`,
    removed.length > 0 && `No stop at ${labels(removed)}`,
    before.name !== name && `Now called ${name}`,
  ].filter(Boolean).join('. ') || null;
}

/** When each rider's status started, for the statuses already announced. */
export type SeenStatuses = Record<string, number>;

/** Compares riders instead of listening for events, so a call for help sent while this phone had no signal still shows. */
export function newStatusAlerts(riders: LiveRider[], seen: SeenStatuses, yourId: string) {
  const alerts: LiveAlert[] = [];
  const nowSeen: SeenStatuses = {};
  for (const { id, name, status } of riders) {
    if (!status) continue;
    nowSeen[id] = status.since;
    if (id === yourId || seen[id] === status.since) continue;
    alerts.push({
      id: `status-${id}-${status.since}`,
      kind: status.kind,
      riderId: id,
      title: statusTitle[status.kind](name),
      detail: '',
      urgent: status.kind === 'help',
    });
  }
  alerts.sort((a, b) => Number(b.urgent) - Number(a.urgent));
  return { alerts, seen: nowSeen };
}

/** Keeps every urgent alert until it is dismissed, and only the newest routine one. */
export function addAlert(alerts: LiveAlert[], added: LiveAlert) {
  return [...alerts.filter(({ id, urgent }) => urgent && id !== added.id), added]
    .sort((a, b) => Number(b.urgent) - Number(a.urgent));
}

/** Drops calls for help from riders who are fine again or have left. */
export function openAlerts(alerts: LiveAlert[], riders: LiveRider[]) {
  const open = alerts.filter(({ urgent, riderId }) => (
    !urgent || riders.some(({ id, status }) => id === riderId && status?.kind === 'help')
  ));
  return open.length === alerts.length ? alerts : open;
}
