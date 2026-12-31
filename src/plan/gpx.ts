import { measureRoute, positionAt, type Coordinate, type Route, type RouteData } from '../group/groupRide.ts';
import { matchToRoute } from '../live/track.ts';
import { limits, type PlanStop, type RidePlan } from '../live/protocol.ts';
import { distanceBetween, routeSegments, type Ride } from '../ride.ts';
import { simplify, toCoordinates } from './geometry.ts';
import { clip, meetingTime } from './planText.ts';
import { PlanError } from './request.ts';

export const maximumGpxBytes = 20_000_000;

// What GPX has no place for, such as the meeting time. Other apps ignore these.
const extensionNamespace = 'urn:bike-ride-group:gpx:1';

export function planToGpx({ name, meetAt, meetPlace, route, stops }: RidePlan) {
  const measured = measureRoute(route);
  const title = name || `${route.start} to ${route.name}`;
  const waypoint = ({ latitude, longitude }: Coordinate, children: string[]) => (
    `<wpt lat="${latitude.toFixed(6)}" lon="${longitude.toFixed(6)}">${children.join('')}</wpt>`
  );
  return document([
    '<metadata>',
    element('name', title),
    extensions([
      meetAt !== null && element('ride:meetAt', new Date(meetAt).toISOString()),
      meetPlace && element('ride:meetPlace', meetPlace),
      route.seconds !== undefined && element('ride:ridingSeconds', String(route.seconds)),
    ]),
    '</metadata>',
    waypoint(measured.points[0], [element('name', route.start), element('type', 'start')]),
    ...stops.map(({ label, kind, distance }) => waypoint(positionAt(measured, distance), [
      element('name', label),
      element('type', kind),
      extensions([element('ride:distance', String(distance))]),
    ])),
    waypoint(measured.points[measured.points.length - 1], [
      element('name', route.name), element('desc', route.region), element('type', 'destination'),
    ]),
    '<trk>',
    element('name', title),
    '<trkseg>',
    ...route.coordinates.map(([latitude, longitude]) => `<trkpt lat="${latitude}" lon="${longitude}"/>`),
    '</trkseg>',
    '</trk>',
  ]);
}

/** A recorded ride. Places where GPS was lost or the ride was paused stay gaps. */
export function rideToGpx({ startedAt, points }: Ride) {
  const name = element('name', `Ride on ${meetingTime(startedAt)}`);
  return document([
    '<metadata>', name, element('time', new Date(startedAt).toISOString()), '</metadata>',
    '<trk>', name,
    ...routeSegments(points).flatMap((segment) => [
      '<trkseg>',
      ...segment.map(({ latitude, longitude, timestamp }) => (
        `<trkpt lat="${latitude.toFixed(6)}" lon="${longitude.toFixed(6)}">` +
        `${element('time', new Date(timestamp).toISOString())}</trkpt>`
      )),
      '</trkseg>',
    ]),
    '</trk>',
  ]);
}

function document(lines: string[]) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Bike Ride Group" xmlns="http://www.topografix.com/GPX/1/1" ' +
      `xmlns:ride="${extensionNamespace}">`,
    ...lines.filter(Boolean),
    '</gpx>',
    '',
  ].join('\n');
}

function extensions(children: (string | false)[]) {
  const content = children.filter(Boolean).join('');
  return content && `<extensions>${content}</extensions>`;
}

const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

function element(name: string, text: string) {
  // XML has no way to write control characters.
  const safe = text.replace(/[\u0000-\u001f\ufffe\uffff]+/g, ' ').replace(/[&<>]/g, (character) => escapes[character]);
  return `<${name}>${safe}</${name}>`;
}

type Waypoint = Coordinate & { fields: Record<string, string> };
type Line = { name: string; points: Coordinate[] };

/** Reads the track or route in a GPX file as a plan. There are no turns: GPX does not carry them. */
export function gpxToRoute(xml: string, fallbackName: string): RidePlan {
  const { details, waypoints, tracks, routes } = readGpx(xml);
  const line = mainLine(tracks) ?? mainLine(routes);
  if (!line) throw new PlanError('file', 'This file has no route in it. Export the ride as a GPX track and try again.');

  const points = fitToLimit(line.points);
  const first = (type: string) => waypoints.find(({ fields }) => fields.type === type)?.fields;
  const name = clip(details.name || line.name || fallbackName);
  const seconds = Number(details.ridingSeconds);
  const route: RouteData = {
    id: `imported-${Date.now()}`,
    name: clip(first('destination')?.name || line.name || name),
    region: clip(first('destination')?.desc || ''),
    start: clip(first('start')?.name || 'Start'),
    meters: 0,
    ...(seconds > 0 && seconds < 30 * 86_400 && { seconds }),
    coordinates: toCoordinates(points),
    // The file does not say which roads these are. Reads well after "Stay on".
    roads: [{ at: 0, name: 'the planned route' }],
  };
  const measured = measureRoute(route);
  const { meters } = measured;
  if (meters < 20) throw new PlanError('file', 'The route in this file is too short to ride.');
  if (meters / (line.points.length - 1) > 2000) {
    throw new PlanError('file', 'This file only has a few points, not the roads between them. Export it as a GPX track.');
  }
  const meetAt = Date.parse(details.meetAt ?? '');
  return {
    name,
    meetAt: Number.isFinite(meetAt) && meetAt >= 0 ? meetAt : null,
    meetPlace: clip(details.meetPlace ?? ''),
    route: { ...route, meters },
    stops: listStops(waypoints, measured),
  };
}

/** Smaller lines stay exactly as they are, so our own files come back unchanged. */
function fitToLimit(points: Coordinate[]) {
  if (points.length <= limits.routePoints) return points;
  // A point every second for a whole day is more than enough detail to simplify in reasonable time.
  const step = Math.ceil(points.length / 86_400);
  const thinned = points.filter((_, index) => index % step === 0 || index === points.length - 1);
  return simplify(thinned, limits.routePoints).map((index) => thinned[index]);
}

function listStops(waypoints: Waypoint[], route: Route) {
  const stops: PlanStop[] = [];
  // Some files list every sight in the region. Looking at all of them would take minutes.
  for (const { fields, ...position } of waypoints.slice(0, 500)) {
    if (stops.length === limits.stops) break;
    if (fields.type === 'start' || fields.type === 'destination') continue;
    // Our own files say how far along a stop is, because a road ridden twice has two answers.
    let distance = fields.distance ? Number(fields.distance) : NaN;
    if (!(distance >= 0 && distance <= route.meters)) {
      const nearest = matchToRoute(route, position, null);
      if (nearest.away > 2000) continue;
      distance = nearest.distance;
    }
    const label = clip(fields.name || fields.desc || 'Stop');
    stops.push({ id: `imported-${stops.length + 1}`, label, kind: stopKind(fields), distance });
  }
  return stops.sort((a, b) => a.distance - b.distance);
}

function stopKind({ type = '', sym = '', name = '' }: Record<string, string>): PlanStop['kind'] {
  if (type === 'fuel' || type === 'food' || type === 'regroup' || type === 'stop') return type;
  const words = `${type} ${sym} ${name}`;
  if (/\b(fuel|petrol|gas|gas station|diesel)\b/i.test(words)) return 'fuel';
  if (/\b(food|restaurant|cafe|café|dhaba|breakfast|lunch|dinner|tea|coffee)\b/i.test(words)) return 'food';
  return 'stop';
}

/** The longest line, after joining parts that carry on from each other. */
function mainLine(lines: Line[]) {
  const joined: Line[] = [];
  for (const { name, points } of lines) {
    if (points.length === 0) continue;
    const previous = joined.at(-1);
    if (previous && distanceBetween(previous.points[previous.points.length - 1], points[0]) < 1000) {
      for (const point of points) previous.points.push(point);
    } else {
      joined.push({ name, points: [...points] });
    }
  }
  const length = ({ points }: Line) => points.reduce(
    (total, point, index) => total + (index > 0 ? distanceBetween(points[index - 1], point) : 0), 0,
  );
  return joined
    .filter(({ points }) => points.length > 1)
    .map((line) => ({ line, meters: length(line) }))
    .sort((a, b) => b.meters - a.meters)[0]?.line;
}

function readGpx(xml: string) {
  if (xml.length > maximumGpxBytes) throw new PlanError('file', 'This file is too big. Use a GPX file under 20 MB.');
  const details: Record<string, string> = {};
  const waypoints: Waypoint[] = [];
  const tracks: Line[] = [];
  const routes: Line[] = [];
  let line: Line | undefined;
  let waypoint: Waypoint | undefined;
  let isGpx = false;

  readXml(xml, {
    open(name, attributes) {
      if (!isGpx && name !== 'gpx') throw notGpx();
      isGpx = true;
      if (name === 'trk' || name === 'rte') {
        line = { name: '', points: [] };
        (name === 'trk' ? tracks : routes).push(line);
        return;
      }
      // Garmin puts the road between two route points in "rpt" elements.
      if (name !== 'trkpt' && name !== 'rtept' && name !== 'rpt' && name !== 'wpt') return;
      const point = readPoint(attributes);
      if (name === 'wpt') {
        waypoint = point && { ...point, fields: {} };
        if (waypoint) waypoints.push(waypoint);
      } else if (point && line) {
        const last = line.points.at(-1);
        if (last?.latitude !== point.latitude || last.longitude !== point.longitude) line.points.push(point);
      }
    },
    close(name, text, parent) {
      if (name === 'trk' || name === 'rte') line = undefined;
      else if (name === 'wpt') waypoint = undefined;
      else if (waypoint && (parent === 'wpt' || parent === 'extensions')) waypoint.fields[name] ??= text;
      else if (line && name === 'name' && (parent === 'trk' || parent === 'rte')) line.name = text;
      // GPX 1.0 has the name directly in <gpx>.
      else if (!line && (parent === 'metadata' || parent === 'extensions' || parent === 'gpx')) details[name] ??= text;
    },
  });
  if (!isGpx) throw notGpx();
  return { details, waypoints, tracks, routes };
}

function notGpx() {
  return new PlanError('file', 'This is not a GPX file. Export the ride as GPX and try again.');
}

const latitudePattern = /\slat\s*=\s*["']([^"']*)["']/;
const longitudePattern = /\slon\s*=\s*["']([^"']*)["']/;

function readPoint(attributes: string): Coordinate | undefined {
  const [latitude, longitude] = [latitudePattern, longitudePattern].map((pattern) => {
    const text = pattern.exec(attributes)?.[1].trim();
    return text ? Number(text) : NaN;
  });
  if (!(Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180)) return undefined;
  // GPS units write 0,0 when they have no position.
  if (latitude === 0 && longitude === 0) return undefined;
  return { latitude, longitude };
}

type Handlers = {
  open: (name: string, attributes: string) => void;
  close: (name: string, text: string, parent: string | undefined) => void;
};

/**
 * Reads XML in one pass, because Hermes has no DOMParser. Names come without their namespace prefix.
 * Entities that a file defines itself are never expanded, so they cannot fill the memory.
 */
function readXml(xml: string, { open, close }: Handlers) {
  const names: string[] = [];
  let text = '';
  let position = 0;

  const skipPast = (marker: string, from: number) => {
    const found = xml.indexOf(marker, from);
    if (found === -1) throw damaged();
    position = found + marker.length;
    return found;
  };

  while (true) {
    const start = xml.indexOf('<', position);
    if (start === -1) break;
    if (start > position) text += decodeEntities(xml.slice(position, start));
    if (xml.startsWith('<!--', start)) {
      skipPast('-->', start + 4);
    } else if (xml.startsWith('<![CDATA[', start)) {
      text += xml.slice(start + 9, skipPast(']]>', start + 9));
    } else if (xml.startsWith('<?', start)) {
      skipPast('?>', start + 2);
    } else if (xml.startsWith('<!', start)) {
      const end = skipPast('>', start);
      const definitions = xml.slice(start, end).indexOf('[');
      if (definitions !== -1) {
        skipPast(']', start + definitions);
        skipPast('>', position);
      }
    } else if (xml.startsWith('</', start)) {
      const end = skipPast('>', start);
      const name = localName(xml.slice(start + 2, end).trim());
      if (names.pop() !== name) throw damaged();
      close(name, text.trim(), names.at(-1));
      text = '';
    } else {
      const end = tagEnd(xml, start);
      position = end + 1;
      const selfClosing = xml[end - 1] === '/';
      const tag = xml.slice(start + 1, selfClosing ? end - 1 : end);
      const space = tag.search(/\s/);
      const name = localName(space === -1 ? tag : tag.slice(0, space));
      open(name, space === -1 ? '' : tag.slice(space));
      if (selfClosing) close(name, '', names.at(-1));
      else names.push(name);
      text = '';
    }
  }
  if (names.length > 0) throw damaged();
}

function damaged() {
  return new PlanError('file', 'This file is damaged or incomplete. Export it again.');
}

function localName(name: string) {
  return name.slice(name.indexOf(':') + 1);
}

/** Attribute values may contain ">". */
function tagEnd(xml: string, start: number) {
  const special = /["'>]/g;
  special.lastIndex = start;
  while (true) {
    const found = special.exec(xml);
    if (!found) throw damaged();
    if (found[0] === '>') return found.index;
    const closing = xml.indexOf(found[0], found.index + 1);
    if (closing === -1) throw damaged();
    special.lastIndex = closing + 1;
  }
}

const namedEntities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text: string) {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (entity, hex, decimal, name) => {
    if (name) return namedEntities[name.toLowerCase()];
    const code = hex ? parseInt(hex, 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}
