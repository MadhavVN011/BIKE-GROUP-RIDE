import type { Coordinate } from '../group/groupRide.ts';

/** West, south, east, north in degrees. */
export type Bounds = [number, number, number, number];
type Edges = { top: number; right: number; bottom: number; left: number };

/** A box around the points. Riders standing together would otherwise zoom the map all the way in. */
export function boundsOf(points: Coordinate[], minimumMeters = 600): Bounds {
  let [west, south, east, north] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { latitude, longitude } of points) {
    west = Math.min(west, longitude);
    east = Math.max(east, longitude);
    south = Math.min(south, latitude);
    north = Math.max(north, latitude);
  }
  const latitude = (south + north) / 2;
  const longitude = (west + east) / 2;
  const halfHeight = Math.max((north - south) / 2, minimumMeters / 2 / 111_195);
  const halfWidth = Math.max((east - west) / 2, minimumMeters / 2 / 111_195 / Math.cos(latitude * Math.PI / 180));
  return [longitude - halfWidth, latitude - halfHeight, longitude + halfWidth, latitude + halfHeight];
}

/** The same box as the map library wants it, with some room around it. */
export function regionOf([west, south, east, north]: Bounds, room = 1) {
  return {
    latitude: (south + north) / 2,
    longitude: (west + east) / 2,
    latitudeDelta: (north - south) * room,
    longitudeDelta: (east - west) * room,
  };
}

const riderPlace = 0.7;

/** The map centers on the middle of what the padding leaves, so more padding on top shows more road ahead. */
export function roadAheadPadding(padding: Edges, height: number): Edges {
  const visible = Math.max(0, height - padding.top - padding.bottom);
  return { ...padding, top: Math.round(padding.top + visible * (2 * riderPlace - 1)) };
}
