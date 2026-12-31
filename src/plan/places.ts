import type { Coordinate } from '../group/groupRide.ts';
import { distanceBetween } from '../ride.ts';
import { clip } from './planText.ts';
import { PlanError, requestJson } from './request.ts';

export type Place = Coordinate & {
  id: string;
  name: string;
  /** Where it is, for example "Mahatma Gandhi Road, Lonavala, Maharashtra". */
  detail: string;
};

type Feature = {
  geometry: { coordinates: [number, number] };
  properties: {
    osm_type: string;
    osm_id: number;
    osm_key: string;
    osm_value: string;
    name?: string;
    brand?: string;
    housenumber?: string;
    street?: string;
    city?: string;
    county?: string;
    state?: string;
    country?: string;
    countrycode?: string;
  };
};

const service = 'https://photon.komoot.io';
const minimumQuery = 3;
const maximumResults = 8;
/** The route service refuses anything longer, so places beyond it are only noise. */
const reachMeters = 1_500_000;

/** Callers should wait for a pause in typing. Too short a query finds nothing without asking the service. */
export async function searchPlaces(query: string, near: Coordinate | null, signal?: AbortSignal): Promise<Place[]> {
  const words = query.trim().replace(/\s+/g, ' ');
  if (words.length < minimumQuery) return [];
  // A rough position is enough to favour nearby places, and keeps the exact one private.
  const bias = near ? `&lat=${near.latitude.toFixed(2)}&lon=${near.longitude.toFixed(2)}` : '';
  const features = await askPhoton(`/api/?q=${encodeURIComponent(words.toLowerCase())}&lang=en&limit=20${bias}`, signal);
  return choosePlaces(features, near);
}

/** Names a point on the map. The result keeps the exact coordinate that was passed in. */
export async function describePlace(coordinate: Coordinate, signal?: AbortSignal): Promise<Place> {
  const { latitude, longitude } = coordinate;
  const [feature] = await askPhoton(`/reverse?lat=${latitude.toFixed(5)}&lon=${longitude.toFixed(5)}&lang=en`, signal);
  const found = feature && toPlace(feature);
  if (!found) return pinnedPlace(coordinate);
  const name = distanceBetween(coordinate, found) > 100 ? `Near ${found.name}` : found.name;
  return { ...pinnedPlace(coordinate), name, detail: found.detail };
}

/** Places of one kind around a point, by their OpenStreetMap tags. The nearest come first. */
export async function placesAround(
  { latitude, longitude }: Coordinate, tags: string[], kilometers: number, unnamed: string, signal?: AbortSignal,
): Promise<Place[]> {
  const wanted = tags.map((tag) => `&osm_tag=${tag}`).join('');
  const features = await askPhoton(
    `/reverse?lat=${latitude.toFixed(2)}&lon=${longitude.toFixed(2)}&radius=${kilometers}&limit=40&lang=en${wanted}`, signal,
  );
  return features.flatMap((feature) => {
    const { name, brand } = feature.properties;
    return toPlace({ ...feature, properties: { ...feature.properties, name: name ?? brand ?? unnamed } }) ?? [];
  });
}

function pinnedPlace({ latitude, longitude }: Coordinate): Place {
  const detail = `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
  return { id: `pin:${detail}`, name: 'Point on the map', detail, latitude, longitude };
}

const recent = new Map<string, Feature[]>();

async function askPhoton(path: string, signal?: AbortSignal) {
  const known = recent.get(path);
  if (known) return known;
  const { ok, body } = await requestJson(service + path, signal);
  if (!ok || !Array.isArray(body?.features)) {
    throw new PlanError('service', 'Place search is not working right now. Try again in a minute.');
  }
  const features: Feature[] = body.features;
  if (recent.size >= 50) recent.delete(recent.keys().next().value!);
  recent.set(path, features);
  return features;
}

function choosePlaces(features: Feature[], near: Coordinate | null) {
  const chosen: { feature: Feature; place: Place }[] = [];
  for (const feature of features) {
    const place = toPlace(feature);
    if (!place || ['proposed', 'construction'].includes(feature.properties.osm_value)) continue;
    if (near && distanceBetween(near, place) > reachMeters) continue;
    const same = chosen.findIndex((other) => isSame(feature, place, other.feature, other.place));
    if (same === -1) chosen.push({ feature, place });
    else if (isSettlement(feature) && !isSettlement(chosen[same].feature)) chosen[same] = { feature, place };
  }
  // A town comes before the shops named after it, even when its name was spelled differently.
  const rank = ({ feature }: { feature: Feature }) => Number(!['city', 'town'].includes(feature.properties.osm_value));
  return chosen.sort((a, b) => rank(a) - rank(b)).slice(0, maximumResults).map(({ place }) => place);
}

const isSettlement = ({ properties }: Feature) => properties.osm_key === 'place';
const isArea = ({ properties }: Feature) => properties.osm_key === 'boundary';

/** A town is also listed as its station, platforms and district. Fuel stations of one brand are different places. */
function isSame(a: Feature, placeA: Place, b: Feature, placeB: Place) {
  if (placeA.name.toLowerCase() !== placeB.name.toLowerCase()) return false;
  if (placeA.detail === placeB.detail) return true;
  let reach = 500;
  if (isSettlement(a) || isSettlement(b)) reach = 5000;
  if (isArea(a) || isArea(b)) reach = 50_000;
  return distanceBetween(placeA, placeB) < reach;
}

function toPlace({ geometry, properties }: Feature): Place | null {
  const { osm_type, osm_id, osm_value, housenumber, street, county, state, country, countrycode } = properties;
  const address = [housenumber, street].filter(Boolean).join(' ');
  const name = clip(properties.name ?? (address || properties.city || ''));
  if (!name) return null;
  const area = properties.city ?? (['city', 'town'].includes(osm_value) ? undefined : county);
  const detail = [street, area, state, countrycode === 'IN' ? undefined : country]
    .filter((part, index, parts) => part && part !== name && parts.indexOf(part) === index);
  const [longitude, latitude] = geometry.coordinates;
  return { id: `${osm_type}${osm_id}`, name, detail: clip(detail.join(', ') || (country ?? '')), latitude, longitude };
}
