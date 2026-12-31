import { formatDuration, formatGap, measureRoute, positionAt, type RouteData } from '../group/groupRide.ts';
import { distanceBetween } from '../ride.ts';
import type { PlanStop, RidePlan } from '../live/protocol.ts';

/** The ride server refuses longer names, which map data and imported files can contain. */
export const longestName = 120;

export function clip(text: string) {
  return text.length > longestName ? `${text.slice(0, longestName - 1)}…` : text;
}

const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sun 27 Dec, 6:30 am". Names the date rather than "tomorrow", because messages are read later. */
export function meetingTime(meetAt: number) {
  const date = new Date(meetAt);
  const hours = date.getHours();
  const time = `${hours % 12 || 12}:${String(date.getMinutes()).padStart(2, '0')} ${hours < 12 ? 'am' : 'pm'}`;
  return `${days[date.getDay()]} ${date.getDate()} ${months[date.getMonth()]}, ${time}`;
}

const quarterHour = 15 * 60_000;

/** A meeting time on a day given by its midnight. Keeps the time of day, unless that has already passed. */
export function meetingOn(day: number, current: number | null, now: number) {
  // Most rides leave at 7 in the morning.
  const time = current === null ? null : new Date(current);
  const meetAt = new Date(day).setHours(time?.getHours() ?? 7, time?.getMinutes() ?? 0);
  return meetAt > now ? meetAt : Math.ceil((now + quarterHour) / quarterHour) * quarterHour;
}

/** The text people share on WhatsApp and similar apps. */
export function planMessage({ name, meetAt, meetPlace, route, stops }: RidePlan, inviteLink: string | null) {
  const duration = route.seconds ? `, about ${formatDuration(route.seconds)}` : '';
  const meeting = [meetAt !== null && meetingTime(meetAt), meetPlace].filter(Boolean).join(' at ');
  const inOrder = [...stops].sort((a, b) => a.distance - b.distance);
  return [
    'Let’s ride together!',
    name,
    `${route.start} → ${route.name}, ${formatGap(route.meters)}${duration}`,
    meeting && `Meet: ${meeting}`,
    stops.length > 0 && `Stops: ${inOrder.map(({ label, distance }) => `${label} (${formatGap(distance)})`).join(', ')}`,
    inviteLink && `Join the ride: ${inviteLink}`,
    `Directions: ${googleMapsUrl(route, stops)}`,
  ].filter(Boolean).join('\n');
}

const maximumWaypoints = 9;

/** Google Maps picks its own roads between the stops, so its route can differ from the plan. */
export function googleMapsUrl(route: RouteData, stops: PlanStop[]) {
  const measured = measureRoute(route);
  const loop = distanceBetween(measured.points[0], measured.points[measured.points.length - 1]) < 2000;
  // Without these, Google would answer a loop with "you are already there" and ignore an imported track.
  const shape = stops.length === 0 && (loop || !route.turns) ? [0.25, 0.5, 0.75].map((share) => share * measured.meters) : [];
  const places = [...stops.map(({ distance }) => distance), ...shape]
    .sort((a, b) => a - b)
    .map((distance) => positionAt(measured, distance));
  // Google accepts nine at most, so spread them over the ride.
  const waypoints = places.length <= maximumWaypoints
    ? places
    : Array.from({ length: maximumWaypoints }, (_, index) => (
      places[Math.round(index * (places.length - 1) / (maximumWaypoints - 1))]
    ));
  const point = ({ latitude, longitude }: { latitude: number; longitude: number }) => (
    `${latitude.toFixed(5)},${longitude.toFixed(5)}`
  );
  const query = [
    'api=1',
    `origin=${point(measured.points[0])}`,
    `destination=${point(measured.points[measured.points.length - 1])}`,
    waypoints.length > 0 && `waypoints=${waypoints.map(point).join('%7C')}`,
    'travelmode=two-wheeler',
  ];
  return `https://www.google.com/maps/dir/?${query.filter(Boolean).join('&')}`;
}

/** Safe to save on any phone and to open on a computer. */
export function gpxFileName(name: string) {
  const safe = name.replace(/[\s\\/:*?"<>|%#.\u0000-\u001f]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '');
  return `${safe || 'ride'}.gpx`;
}
