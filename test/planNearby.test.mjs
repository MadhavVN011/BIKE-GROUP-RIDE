import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { measureRoute } from '../src/group/groupRide.ts';
import { findNearbyPlaces } from '../src/plan/nearby.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const north = (meters) => meters / 111_195;
/** Straight north for 60 km. */
const route = measureRoute({ id: 'r', name: 'End', region: '', start: 'Start', meters: 60_000, roads: [], coordinates: Array.from({ length: 61 }, (_, km) => [18 + north(km * 1000), 73]) });
let ids = 0;
const pump = (name, km, eastMeters = 0, properties = {}) => ({
  geometry: { coordinates: [73 + north(eastMeters) / Math.cos(18 * Math.PI / 180), 18 + north(km * 1000)] },
  properties: { osm_type: 'N', osm_id: ++ids, osm_key: 'amenity', osm_value: 'fuel', name, ...properties },
});

function world(features) {
  const requests = [];
  globalThis.fetch = async (address) => {
    const url = new URL(address);
    requests.push(url);
    const [lat, radius] = [Number(url.searchParams.get('lat')), Number(url.searchParams.get('radius'))];
    return Response.json({ features: features.filter(({ geometry }) => Math.abs(geometry.coordinates[1] - lat) * 111.195 < radius) });
  };
  return requests;
}

test('lists what is ahead in road order, not what is long past or far from the road', async () => {
  const requests = world([pump('Passed', 5), pump('Just behind', 9.9), pump('Next', 13), pump('Off road', 14, 800), pump('Too far off', 14, 5000), pump('Later', 24)]);
  const found = await findNearbyPlaces('fuel', { route, distance: 10_000, riding: true });
  assert.deepEqual(found.map(({ name }) => name), ['Just behind', 'Next', 'Off road', 'Later']);
  assert.ok(Math.abs(found[1].ahead - 3000) < 20 && found[1].away < 20);
  assert.ok(Math.abs(found[2].away - 800) < 20);
  assert.deepEqual(requests[0].searchParams.getAll('osm_tag'), ['amenity:fuel']);
  assert.match(requests[0].searchParams.get('lat'), /^\d+\.\d\d$/);
});

test('stops asking once there is enough close by', async () => {
  const requests = world(Array.from({ length: 12 }, (_, index) => pump(`Pump ${index}`, 31 + index / 4)));
  const found = await findNearbyPlaces('fuel', { route, distance: 30_010, riding: true });
  assert.deepEqual([requests.length, found.length], [1, 12]);
});

test('near the end of the route it does not look past it', async () => {
  const requests = world([pump('Last', 59.5)]);
  const found = await findNearbyPlaces('fuel', { route, distance: 59_000, riding: true });
  assert.deepEqual([requests.length, found.map(({ name }) => name)], [1, ['Last']]);
});

test('while planning it looks along the whole route', async () => {
  world([pump('Early', 2), pump('Middle', 31), pump('Late', 58)]);
  const found = await findNearbyPlaces('fuel', { route, distance: 0, riding: false });
  assert.deepEqual(found.map(({ name }) => name), ['Early', 'Middle', 'Late']);
});

test('without a route the nearest comes first, and nameless places get a name', async () => {
  world([pump('Far', 6), pump(undefined, 1), pump(undefined, 2, 0, { brand: 'Shell' })]);
  const found = await findNearbyPlaces('fuel', { near: { latitude: 18, longitude: 73 } });
  assert.deepEqual(found.map(({ name, ahead }) => [name, ahead]), [['Petrol pump', null], ['Shell', null], ['Far', null]]);
  assert.ok(Math.abs(found[0].away - 1000) < 20);
});
