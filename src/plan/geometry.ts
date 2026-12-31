import type { Coordinate } from '../group/groupRide.ts';

const toleranceMeters = 4;
const blockSize = 256;

/**
 * Indexes of the points worth keeping (Douglas-Peucker), at most `limit` of them.
 * The points in `fixed` are always kept, so distances to them stay exact.
 */
export function simplify(points: Coordinate[], limit: number, fixed: number[] = []) {
  let kept = points.map((_, index) => index);
  for (let tolerance = toleranceMeters; tolerance === toleranceMeters || kept.length > limit; tolerance *= 2) {
    // Only possible when there are more fixed points than the limit.
    if (tolerance > 1e8) break;
    kept = simplifyOnce(points, kept, new Set(fixed), tolerance);
  }
  return kept;
}

function simplifyOnce(points: Coordinate[], indexes: number[], fixed: Set<number>, tolerance: number) {
  const last = indexes.length - 1;
  const keep = new Uint8Array(indexes.length);
  let from = 0;
  for (let to = 1; to <= last; to += 1) {
    // Splitting into blocks stops a hostile track from taking quadratic time.
    if (to !== last && to - from < blockSize && !fixed.has(indexes[to])) continue;
    keep[from] = keep[to] = 1;
    const ranges = [[from, to]];
    while (ranges.length > 0) {
      const [start, end] = ranges.pop()!;
      let furthest = tolerance;
      let split = -1;
      for (let index = start + 1; index < end; index += 1) {
        const meters = distanceToSegment(points[indexes[index]], points[indexes[start]], points[indexes[end]]);
        if (meters > furthest) {
          furthest = meters;
          split = index;
        }
      }
      if (split !== -1) {
        keep[split] = 1;
        ranges.push([start, split], [split, end]);
      }
    }
    from = to;
  }
  return indexes.filter((_, index) => keep[index]);
}

/** Flat-earth maths, which is accurate over the length of one segment. */
function distanceToSegment(point: Coordinate, from: Coordinate, to: Coordinate) {
  const metersPerDegree = 111_195;
  const eastScale = metersPerDegree * Math.cos(point.latitude * Math.PI / 180);
  const fromEast = (from.longitude - point.longitude) * eastScale;
  const fromNorth = (from.latitude - point.latitude) * metersPerDegree;
  const east = (to.longitude - from.longitude) * eastScale;
  const north = (to.latitude - from.latitude) * metersPerDegree;
  const lengthSquared = east * east + north * north;
  const share = lengthSquared > 0
    ? Math.min(1, Math.max(0, -(fromEast * east + fromNorth * north) / lengthSquared))
    : 0;
  return Math.hypot(fromEast + east * share, fromNorth + north * share);
}

/** About a meter, which is finer than GPS and keeps shared plans small. */
export function toCoordinates(points: Coordinate[]) {
  return points.map(({ latitude, longitude }) => [round(latitude), round(longitude)]);
}

function round(degrees: number) {
  return Math.round(degrees * 1e5) / 1e5;
}
