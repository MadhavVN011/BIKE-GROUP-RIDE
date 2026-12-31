import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, test } from 'node:test';
import { measureRoute, positionAt } from '../src/group/groupRide.ts';
import { limits } from '../src/live/protocol.ts';
import { simplify } from '../src/plan/geometry.ts';
import { findRoute } from '../src/plan/routing.ts';
import { distanceBetween } from '../src/ride.ts';

const recorded = readFileSync(new URL('./fixtures/valhalla-khopoli.json', import.meta.url), 'utf8');
const place = (name, latitude, longitude) => ({ id: name, name, detail: 'Maharashtra', latitude, longitude });
const places = [
  place('Pune', 18.5204, 73.8567), place('Lonavala', 18.7546, 73.4062), place('Khopoli', 18.7868, 73.342),
];
const options = { places, avoidHighways: false, avoidTolls: false };

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function answer(body, status = 200) {
  const requests = [];
  globalThis.fetch = async (_url, { body: request }) => {
    requests.push({ at: performance.now(), ...JSON.parse(request) });
    return new Response(body, { status });
  };
  return requests;
}

test('a found route keeps its road length, and its distances fit the simplified line', async () => {
  answer(recorded);
  const { route, viaDistances } = await findRoute(options);
  const measured = measureRoute(route);
  const roadMeters = JSON.parse(recorded).trip.summary.length * 1000;
  assert.ok(Math.abs(measured.meters - roadMeters) / roadMeters < 0.01);
  assert.ok(Math.abs(measured.meters - route.meters) < 1);
  assert.ok(route.coordinates.length < 500);
  assert.deepEqual([route.start, route.name, route.region], ['Pune', 'Khopoli', 'Maharashtra']);

  assert.equal(viaDistances.length, 1);
  assert.ok(distanceBetween(positionAt(measured, viaDistances[0]), places[1]) < 100);
  // The start of this flyover in the recorded shape, far enough along for any drift to show.
  const flyover = route.turns.find(({ text }) => text.includes('Dehu Road Flyover'));
  assert.ok(distanceBetween(positionAt(measured, flyover.at), { latitude: 18.67808, longitude: 73.735889 }) < 2);
});

test('roads and turns are in order, readable, and end with an arrival at every place', async () => {
  answer(recorded);
  const { route: { roads, turns, meters }, viaDistances } = await findRoute(options);
  assert.equal(roads[0].at, 0);
  assert.ok(roads.every((road, index) => index === 0 || (road.at > roads[index - 1].at && road.name !== roads[index - 1].name)));
  assert.ok(roads.some(({ name }) => name === 'NH48'));
  assert.ok(turns.every((turn, index) => index === 0 || turn.at >= turns[index - 1].at));
  assert.ok(turns.some(({ kind, text }) => kind === 'left' && text === 'Turn left onto Old Pune–Mumbai Highway (NH65)'));
  assert.deepEqual(turns.filter(({ kind }) => kind === 'arrive'), [
    { at: Math.round(viaDistances[0]), kind: 'arrive', text: 'Arrive at Lonavala' },
    { at: meters, kind: 'arrive', text: 'Arrive at Khopoli' },
  ]);
});

test('a roundabout is one instruction, and short unnamed links do not become roads', async () => {
  const { shape } = JSON.parse(recorded).trip.legs[1];
  const maneuver = (type, begin_shape_index, length, street_names, more) => (
    { type, begin_shape_index, length, street_names, ...more }
  );
  answer(JSON.stringify({ trip: { legs: [{ shape, summary: { time: 60 }, maneuvers: [
    maneuver(1, 0, 0.2),
    maneuver(10, 20, 2, ['Paud Road'], { begin_street_names: ['Paud Road', 'SH 60'] }),
    maneuver(26, 50, 0.02, ['Chandni Chowk'], { roundabout_exit_count: 2 }),
    maneuver(27, 52, 2, ['A Very Long Name For Such A Short Road', 'AH47', 'NH48']),
    maneuver(18, 80, 0.3),
    maneuver(8, 90, 3),
    maneuver(4, 120, 0),
  ] }] } }));
  const { route } = await findRoute({ ...options, places: places.slice(1) });
  assert.deepEqual(route.roads.map(({ name }) => name), ['Paud Road', 'NH48', 'Unnamed road']);
  assert.deepEqual(route.turns.map(({ kind, text }) => [kind, text]), [
    ['right', 'Turn right onto Paud Road (SH60)'],
    ['roundabout', 'At the roundabout, take exit 2 onto NH48'],
    ['right', 'Take the ramp on the right'],
    ['arrive', 'Arrive at Khopoli'],
  ]);
});

test('a ride with many stops is asked for in parts, at most one request a second', async () => {
  const many = Array.from({ length: limits.stops + 2 }, (_, index) => place(`Stop ${index}`, 18.5 + index / 100, 73.8));
  const requests = [];
  globalThis.fetch = async (_url, { body }) => {
    const { locations, costing, costing_options: { motorcycle } } = JSON.parse(body);
    requests.push({ at: performance.now(), costing, motorcycle, locations });
    const legs = locations.slice(1).map((to, index) => ({
      shape: line(locations[index], to),
      summary: { time: 60 },
      maneuvers: [{ type: 1, begin_shape_index: 0, length: 1.1 }, { type: 4, begin_shape_index: 1, length: 0 }],
    }));
    return Response.json({ trip: { legs } });
  };
  const { route, viaDistances } = await findRoute({ places: many, avoidHighways: true, avoidTolls: true });
  assert.ok(requests.every(({ locations }) => locations.length <= 10));
  assert.ok(requests.every(({ at }, index) => index === 0 || at - requests[index - 1].at >= 1000));
  assert.deepEqual(requests.map(({ costing, motorcycle }) => [costing, motorcycle]),
    requests.map(() => ['motorcycle', { use_highways: 0, use_tolls: 0 }]));
  assert.equal(viaDistances.length, limits.stops);
  assert.equal(route.seconds, 60 * 21);
  assert.deepEqual(route.turns.map(({ text }) => text), many.slice(1).map(({ name }) => `Arrive at ${name}`));
  const measured = measureRoute(route);
  viaDistances.forEach((distance, index) => {
    assert.ok(distanceBetween(positionAt(measured, distance), many[index + 1]) < 2);
  });
});

test('every failure has a kind and a message a rider can act on', async () => {
  for (const [code, kind] of [[171, 'no-route'], [442, 'no-route'], [154, 'too-far'], [999, 'service']]) {
    const requests = answer(JSON.stringify({ error_code: code, error: 'Technical words' }), 400);
    await assert.rejects(findRoute(options), (error) => {
      assert.equal(error.kind, kind);
      assert.ok(!error.message.includes('Technical'));
      return true;
    });
    assert.equal(requests.length, 1);
  }
  answer('Too many requests', 429);
  await assert.rejects(findRoute(options), { kind: 'service' });
  globalThis.fetch = async () => {
    throw new TypeError('Network request failed');
  };
  await assert.rejects(findRoute(options), { kind: 'offline' });
});

test('a cancelled request is never sent and does not delay the next one', async () => {
  const requests = answer(recorded);
  const changes = Array.from({ length: 5 }, () => new AbortController());
  const cancelled = changes.map(({ signal }) => findRoute({ ...options, signal }));
  changes.forEach((change) => change.abort());
  const started = performance.now();
  await Promise.all(cancelled.map((result) => assert.rejects(result, { name: 'AbortError' })));
  await findRoute(options);
  assert.ok(performance.now() - started < 2500);
  assert.ok(requests.length <= 2);
});

test('simplifying keeps the shape and the wanted points, and is quick for any track', () => {
  const point = (north, east) => ({ latitude: 18 + north / 111_195, longitude: 73 + east / 105_750 });
  const straight = Array.from({ length: 101 }, (_, index) => point(index * 10, index % 2));
  assert.deepEqual(simplify(straight, 4000), [0, 100]);
  assert.deepEqual(simplify(straight, 4000, [40]), [0, 40, 100]);
  const corner = [...straight, point(1000, 500)];
  assert.deepEqual(simplify(corner, 4000), [0, 100, 101]);

  const zigzag = Array.from({ length: 50_000 }, (_, index) => point(index, index % 2 ? index / 10 : 0));
  const started = performance.now();
  assert.ok(simplify(zigzag, 4000).length <= 4000);
  assert.ok(performance.now() - started < 5000);
});

/** A two-point polyline with six decimals, the format the service uses. */
function line(...points) {
  let [latitude, longitude] = [0, 0];
  return points.map(({ lat, lon }) => {
    const text = encode(Math.round(lat * 1e6) - latitude) + encode(Math.round(lon * 1e6) - longitude);
    [latitude, longitude] = [Math.round(lat * 1e6), Math.round(lon * 1e6)];
    return text;
  }).join('');
}

function encode(number) {
  let value = number < 0 ? ~(number << 1) : number << 1;
  let text = '';
  while (value >= 32) {
    text += String.fromCharCode((32 | (value & 31)) + 63);
    value >>= 5;
  }
  return text + String.fromCharCode(value + 63);
}
