export type RideSummary = {
  id: number;
  startedAt: number;
  endedAt: number | null;
  /** Null until someone names it. */
  name: string | null;
  distanceMeters: number;
};

export type TrackPoint = {
  latitude: number;
  longitude: number;
  timestamp: number;
  startsSegment: 0 | 1;
  distanceMeters: number;
};

export type Ride = RideSummary & { points: TrackPoint[] };

export type PositionFix = {
  latitude: number;
  longitude: number;
  timestamp: number;
  accuracy: number | null;
  speed: number | null;
};

type ReliableFix = PositionFix & { accuracy: number };

export const maximumAccuracyMeters = 20;
const stationarySpeedMetersPerSecond = 0.75;
const maximumSpeedMetersPerSecond = 75;
export const segmentGapMs = 30_000;

type LastPoint = Pick<TrackPoint, 'latitude' | 'longitude' | 'timestamp'>;

/** Pass the last saved point to continue its segment when the app was reloaded mid-ride. */
export function createTrackFilter(notBefore: number, lastPoint?: LastPoint | null) {
  // Its accuracy and speed were not saved, so assume the weakest fix the filter accepts.
  let previous: ReliableFix | undefined = lastPoint
    ? { ...lastPoint, accuracy: maximumAccuracyMeters, speed: null }
    : undefined;
  let anchor = previous;
  let unconfirmed: ReliableFix | undefined;
  let speedDistance: number | null = 0;

  return ({ latitude, longitude, timestamp, accuracy, speed }: PositionFix): TrackPoint | null => {
    if (
      !Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
      !Number.isFinite(longitude) || Math.abs(longitude) > 180 ||
      !Number.isFinite(timestamp) || timestamp < notBefore ||
      accuracy === null || !Number.isFinite(accuracy) || accuracy <= 0 || accuracy > maximumAccuracyMeters ||
      (previous && timestamp <= previous.timestamp)
    ) {
      return null;
    }

    const coordinates = { latitude, longitude, timestamp };
    const measuredSpeed = speed !== null && Number.isFinite(speed) && speed >= 0 ? speed : null;
    const fix = { ...coordinates, accuracy, speed: measuredSpeed };

    // Use two consistent fixes to start a segment after opening the app or losing GPS.
    if (!previous || timestamp - previous.timestamp > segmentGapMs) {
      previous = fix;
      anchor = undefined;
      unconfirmed = undefined;
      speedDistance = 0;
      return null;
    }

    const elapsedSeconds = (timestamp - previous.timestamp) / 1000;
    const rawStep = distanceBetween(previous, fix);
    const speedLimit = previous.speed === null && measuredSpeed === null
      ? maximumSpeedMetersPerSecond
      : Math.min(maximumSpeedMetersPerSecond, Math.max(previous.speed ?? 0, measuredSpeed ?? 0) + 3);
    const stepUncertainty = previous.accuracy + accuracy;
    if (rawStep > speedLimit * elapsedSeconds + stepUncertainty) {
      if (!anchor) previous = fix;
      unconfirmed = undefined;
      return null;
    }
    if (speedDistance !== null && anchor) {
      if (previous.speed === null || measuredSpeed === null) {
        speedDistance = null;
      } else {
        const fromSpeed = previous.speed < stationarySpeedMetersPerSecond ? 0 : previous.speed;
        const toSpeed = measuredSpeed < stationarySpeedMetersPerSecond ? 0 : measuredSpeed;
        speedDistance += ((fromSpeed + toSpeed) / 2) * elapsedSeconds;
      }
    }
    previous = fix;

    if (!anchor) {
      anchor = fix;
      return { ...coordinates, startsSegment: 1, distanceMeters: 0 };
    }

    const distanceMeters = distanceBetween(anchor, fix);
    const minimumDistance = measuredSpeed === null
      ? Math.max(8, anchor.accuracy + accuracy)
      : Math.max(4, Math.hypot(anchor.accuracy, accuracy));
    if (
      distanceMeters < minimumDistance ||
      (measuredSpeed !== null && measuredSpeed < stationarySpeedMetersPerSecond)
    ) {
      unconfirmed = undefined;
      return null;
    }

    // Repeated GPS errors can each fit the positional uncertainty while adding impossible distance.
    if (speedDistance !== null && distanceMeters > speedDistance * 1.5 + 2) return null;

    // Without speed, wait for further movement in the same direction.
    if (measuredSpeed === null) {
      if (!unconfirmed) {
        unconfirmed = fix;
        return null;
      }
      const tentativeDistance = distanceBetween(anchor, unconfirmed);
      const detour = tentativeDistance + distanceBetween(unconfirmed, fix) - distanceMeters;
      if (detour > Math.max(3, accuracy / 2)) {
        unconfirmed = fix;
        return null;
      }
      if (distanceMeters - tentativeDistance < 3) return null;
    }

    anchor = fix;
    unconfirmed = undefined;
    speedDistance = 0;
    return { ...coordinates, startsSegment: 0, distanceMeters };
  };
}

export function distanceBetween(
  from: Pick<TrackPoint, 'latitude' | 'longitude'>,
  to: Pick<TrackPoint, 'latitude' | 'longitude'>,
) {
  const radians = Math.PI / 180;
  const startLatitude = from.latitude * radians;
  const endLatitude = to.latitude * radians;
  const halfLatitude = (endLatitude - startLatitude) / 2;
  const halfLongitude = (to.longitude - from.longitude) * radians / 2;
  const haversine =
    Math.sin(halfLatitude) ** 2 +
    Math.cos(startLatitude) * Math.cos(endLatitude) * Math.sin(halfLongitude) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, haversine)));
}

export function routeSegments(points: TrackPoint[]): TrackPoint[][] {
  const segments: TrackPoint[][] = [];
  for (const point of points) {
    const current = segments.at(-1);
    if (point.startsSegment || !current) {
      segments.push([point]);
    } else {
      current.push(point);
    }
  }
  return segments;
}

export type RideStop = { latitude: number; longitude: number; from: number; to: number };

export type RideStats = {
  movingMs: number;
  /** Everything that is not moving and not a gap. */
  stoppedMs: number;
  stops: RideStop[];
  /** Meters per second, not counting time spent stopped. */
  averageSpeed: number;
  topSpeed: number;
  /** Nobody knows what happened here, so it is in neither time. Meters is in a straight line. */
  gaps: { from: number; to: number; meters: number }[];
};

/** Traffic lights are shorter. */
const shortestStopMs = 120_000;
const shortestStandstillMs = 10_000;
const pullingAwayMetersPerSecond = 3;
/** Pushing the motorcycle to the next pump does not end a stop. */
const sameStop = { meters: 40, betweenMs: 60_000 };
/** GPS that comes back this close to where it was lost was probably standing still, for example indoors. */
const samePlaceMeters = 200;
const speedsCompared = 5;

/** For a ride that is still recording, this covers the time until its last point. */
export function rideStats({ startedAt, endedAt, distanceMeters, points }: Ride): RideStats {
  const halts: RideStop[] = [];
  const gaps: RideStats['gaps'] = [];
  let movingMs = 0;
  let topSpeed = 0;
  let speeds: number[] = [];
  let halt: RideStop | undefined;

  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    const time = to.timestamp - from.timestamp;
    const meters = to.startsSegment ? distanceBetween(from, to) : to.distanceMeters;
    if (to.startsSegment) speeds = [];
    if (to.startsSegment && meters > samePlaceMeters) {
      gaps.push({ from: from.timestamp, to: to.timestamp, meters });
      continue;
    }

    // Nothing is recorded while standing still, so it shows as a long wait before the next point.
    const standstill = time - meters / pullingAwayMetersPerSecond * 1000;
    if (standstill < shortestStandstillMs) {
      movingMs += time;
      if (to.startsSegment) continue;
      speeds.push(meters / time * 1000);
      if (speeds.length > speedsCompared) speeds.shift();
      // A GPS jump makes one or two readings too fast, which cannot change the middle one of five.
      if (speeds.length === speedsCompared) {
        topSpeed = Math.max(topSpeed, [...speeds].sort((a, b) => a - b)[speedsCompared >> 1]);
      }
      continue;
    }
    movingMs += time - standstill;
    const until = Math.round(from.timestamp + standstill);
    if (halt && distanceBetween(halt, from) <= sameStop.meters && from.timestamp - halt.to <= sameStop.betweenMs) {
      halt.to = until;
    } else {
      halt = { latitude: from.latitude, longitude: from.longitude, from: from.timestamp, to: until };
      halts.push(halt);
    }
  }

  const end = endedAt ?? points[points.length - 1]?.timestamp ?? startedAt;
  const averageSpeed = movingMs > 0 ? distanceMeters / movingMs * 1000 : 0;
  return {
    movingMs,
    stoppedMs: Math.max(0, end - startedAt - movingMs - gaps.reduce((total, gap) => total + gap.to - gap.from, 0)),
    stops: halts.filter(({ from, to }) => to - from >= shortestStopMs),
    averageSpeed,
    topSpeed: Math.max(topSpeed, averageSpeed),
    gaps,
  };
}

const pauseAfterMs = 30_000;

/** Only meaningful while GPS works: without it, there are no new points either. */
export function isStandingStill(points: TrackPoint[], now: number) {
  const last = points[points.length - 1];
  return last !== undefined && now - last.timestamp >= pauseAfterMs;
}

export function formatSpeed(metersPerSecond: number) {
  return `${Math.round(metersPerSecond * 3.6)} km/h`;
}

export function formatElapsed(startedAt: number, currentTime: number) {
  const totalSeconds = Math.max(0, Math.floor((currentTime - startedAt) / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  const clock = [minutes, seconds].map((value) => String(value).padStart(2, '0')).join(':');
  return hours > 0 ? `${hours}:${clock}` : clock;
}

export function formatDistance(meters: number) {
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(2)} km`;
}
