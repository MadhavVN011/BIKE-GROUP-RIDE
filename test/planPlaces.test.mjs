import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { describePlace, searchPlaces } from '../src/plan/places.ts';

const pune = { latitude: 18.5204, longitude: 73.8567 };
const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function answer(body, status = 200) {
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(new URL(url));
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return requests;
}

const recorded = (name) => JSON.parse(readFileSync(new URL(`./fixtures/photon-${name}.json`, import.meta.url), 'utf8'));

test('a town is listed once, as the town rather than its station or platforms', async () => {
  answer(recorded('lonavala'));
  const places = await searchPlaces('Lonavala', pune);
  assert.deepEqual(places.filter(({ name }) => name === 'Lonavala'), [
    { id: 'N517151014', name: 'Lonavala', detail: 'Maharashtra', latitude: 18.7548563, longitude: 73.4016729 },
  ]);
  assert.equal(places[0].name, 'Lonavala');
  assert.ok(places.some(({ name }) => name === 'Lonavala Railway Station'));
});

test('another spelling still puts the town first and leaves out places on other continents', async () => {
  answer(recorded('lonavla'));
  const places = await searchPlaces('lonavla', pune);
  assert.equal(places[0].name, 'Lonavala');
  assert.ok(places.every(({ detail }) => detail.endsWith('Maharashtra')), JSON.stringify(places));
});

test('fuel stations of one brand stay separate and can be told apart', async () => {
  answer(recorded('indian-oil'));
  const places = await searchPlaces('indian oil', pune);
  assert.ok(places.length >= 5);
  assert.equal(new Set(places.map(({ detail }) => detail)).size, places.length);
});

test('repeated and very short searches do not reach the service, and it only learns the rough position', async () => {
  const requests = answer({ features: [] });
  assert.deepEqual(await searchPlaces(' lo ', pune), []);
  await searchPlaces('Panchgani', pune);
  await searchPlaces(' panchgani ', { latitude: 18.5211, longitude: 73.8571 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].searchParams.get('lat'), '18.52');
});

test('no internet, service trouble and a cancelled search are told apart', async () => {
  globalThis.fetch = async () => {
    throw new TypeError('Network request failed');
  };
  await assert.rejects(searchPlaces('Satara', pune), { name: 'PlanError', kind: 'offline' });
  for (const [body, status] of [['busy', 429], ['<html>', 502], ['<html>', 200], [{ message: 'bad' }, 400]]) {
    answer(body, status);
    await assert.rejects(searchPlaces('Satara', pune), { name: 'PlanError', kind: 'service' });
  }
  const search = new AbortController();
  globalThis.fetch = (_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Any error the platform likes')));
  });
  const result = searchPlaces('Satara', pune, search.signal);
  search.abort();
  await assert.rejects(result, { name: 'AbortError' });
});

test('a point on the map keeps its exact position and is named after what is there or near', async () => {
  answer(recorded('reverse'));
  const point = { latitude: 17.95, longitude: 73.55 };
  const place = await describePlace(point);
  assert.equal(place.name, 'Near Kevnale');
  assert.deepEqual([place.latitude, place.longitude], [17.95, 73.55]);
  answer({ features: [] });
  assert.equal((await describePlace({ latitude: 10, longitude: 65 })).name, 'Point on the map');
});
