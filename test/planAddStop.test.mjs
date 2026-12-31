import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { measureRoute, positionAt } from '../src/group/groupRide.ts';
import { limits } from '../src/live/protocol.ts';
import { matchToRoute } from '../src/live/track.ts';
import { addStopToRide } from '../src/plan/addStop.ts';
import { distanceBetween } from '../src/ride.ts';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const degrees = (meters) => meters / 111_195;
const at = (km, eastMeters = 0) => ({ latitude: 18 + degrees(km * 1000), longitude: 73 + degrees(eastMeters) / Math.cos(18 * Math.PI / 180) });
const pair = ({ latitude, longitude }) => [Math.round(latitude * 1e5) / 1e5, Math.round(longitude * 1e5) / 1e5];

function encode(points) {
  let [lastLat, lastLon, text] = [0, 0, ''];
  const put = (value) => {
    let left = value < 0 ? ~(value << 1) : value << 1;
    while (left >= 32) { text += String.fromCharCode((32 | (left & 31)) + 63); left >>= 5; }
    text += String.fromCharCode(left + 63);
  };
  for (const { latitude, longitude } of points) {
    const [lat, lon] = [Math.round(latitude * 1e6), Math.round(longitude * 1e6)];
    put(lat - lastLat); put(lon - lastLon);
    [lastLat, lastLon] = [lat, lon];
  }
  return text;
}

/** A route service whose side road to the place leaves the route right beside it. */
function service(kmBeside, eastMeters) {
  const requests = [];
  globalThis.fetch = async (_url, { body }) => {
    const request = JSON.parse(body);
    requests.push(request);
    const [from, , to] = request.locations.map(({ lat, lon }) => ({ latitude: lat, longitude: lon }));
    const [corner, place] = [at(kmBeside), at(kmBeside, eastMeters)];
    const leg = (points, turn) => ({
      shape: encode(points), summary: { time: 100 },
      maneuvers: [
        { type: 1, length: 1, begin_shape_index: 0, street_names: ['Main Road'] },
        { type: turn, length: 1, begin_shape_index: 1, street_names: ['Side Road'] },
        { type: 4, length: 0, begin_shape_index: points.length - 1 },
      ],
    });
    return Response.json({ trip: { legs: [leg([from, corner, place], 10), leg([place, corner, to], 15)] } });
  };
  return requests;
}

const plan = (kilometers = 60, changes = {}) => ({
  name: 'Ride', meetAt: null, meetPlace: 'Start',
  route: {
    id: 'before', name: 'End', region: 'M', start: 'Start', meters: kilometers * 1000, seconds: 3600,
    coordinates: Array.from({ length: kilometers + 1 }, (_, km) => pair(at(km))),
    roads: [{ at: 0, name: 'Main Road' }, { at: 40_000, name: 'Hill Road' }],
    turns: [{ at: 5000, kind: 'straight', text: 'Go straight' }, { at: 40_000, kind: 'left', text: 'Turn left' }, { at: kilometers * 1000, kind: 'arrive', text: 'Arrive at End' }],
  },
  stops: [{ id: 'tea', label: 'Tea', kind: 'food', distance: 10_000 }, { id: 'view', label: 'View', kind: 'stop', distance: 50_000 }],
  ...changes,
});
const place = (km, east) => ({ id: 'N1', name: 'Shell', detail: '', ...at(km, east) });
const near = (actual, expected, margin = 15) => assert.ok(Math.abs(actual - expected) <= margin, `${actual} is not about ${expected}`);

test('a place beside the road becomes a stop without touching the route', async () => {
  globalThis.fetch = () => assert.fail('asked for a route');
  const before = plan();
  const after = await addStopToRide(before, place(30, 20), 'fuel', 12_000);
  assert.equal(after.route, before.route);
  assert.deepEqual(after.stops.map(({ id }) => id), ['tea', 'N1', 'view']);
  near(after.stops[1].distance, 30_000);
});

test('a place off the road gets a way there and back, and the rest stays as it was', async () => {
  const requests = service(30, 1000);
  const before = plan();
  const after = await addStopToRide(before, place(30, 1000), 'fuel', 12_000);
  const route = measureRoute(after.route);
  near(route.meters, 62_000, 30);
  near(after.route.meters, route.meters, 1);
  assert.notEqual(after.route.id, 'before');
  assert.deepEqual(after.route.coordinates.slice(0, 28), before.route.coordinates.slice(0, 28));
  assert.deepEqual(after.route.coordinates.at(-1), before.route.coordinates.at(-1));

  const [tea, shell, view] = after.stops;
  assert.deepEqual([tea.id, shell.id, view.id], ['tea', 'N1', 'view']);
  near(tea.distance, 10_000, 1);
  assert.ok(distanceBetween(positionAt(route, shell.distance), at(30, 1000)) < 20);
  assert.ok(distanceBetween(positionAt(route, view.distance), at(50)) < 20);

  assert.deepEqual(after.route.turns.map(({ text }) => text), [
    'Go straight', 'Turn right onto Side Road', 'Arrive at Shell', 'Turn left onto Side Road', 'Turn left', 'Arrive at End',
  ]);
  assert.ok(after.route.turns.every((turn, index, all) => index === 0 || turn.at >= all[index - 1].at));
  near(after.route.turns.at(-1).at, route.meters, 1);
  assert.deepEqual(after.route.roads.map(({ name }) => name), ['Main Road', 'Side Road', 'Main Road', 'Side Road', 'Main Road', 'Hill Road']);
  near(after.route.roads.at(-1).at, 42_000, 30);
  // Leaves in the direction of the ride, so nobody is told to turn round on the road.
  assert.deepEqual(requests[0].locations.map(({ heading }) => heading), [0, undefined, 0]);
});

test('the captain passed it: the way starts where they are now', async () => {
  const requests = service(28, 1000);
  const after = await addStopToRide(plan(), place(28, 1000), 'fuel', 30_000);
  near(distanceBetween({ latitude: requests[0].locations[0].lat, longitude: requests[0].locations[0].lon }, at(30)), 0, 5);
  assert.ok(after.stops.find(({ id }) => id === 'N1').distance > 30_000);
  assert.deepEqual(after.stops.map(({ id }) => id), ['tea', 'N1', 'view']);
});

test('stops close to the new one are not skipped', async () => {
  service(30, 2000);
  const stops = [{ id: 'a', label: 'A', kind: 'stop', distance: 29_000 }, { id: 'b', label: 'B', kind: 'stop', distance: 31_000 }];
  const after = await addStopToRide(plan(60, { stops }), place(30, 2000), 'fuel', 0);
  const route = measureRoute(after.route);
  assert.deepEqual(after.stops.map(({ id }) => id), ['a', 'N1', 'b']);
  assert.ok(distanceBetween(positionAt(route, after.stops[0].distance), at(29)) < 20);
  assert.ok(distanceBetween(positionAt(route, after.stops[2].distance), at(31)) < 20);
});

test('near the end, the ride still arrives', async () => {
  service(59.8, 1000);
  const after = await addStopToRide(plan(60, { stops: [] }), place(59.8, 1000), 'food', 55_000);
  assert.equal(after.route.turns.at(-1).text, 'Arrive at End');
  assert.equal(after.route.turns.filter(({ text }) => text === 'Arrive at End').length, 1);
  near(after.route.turns.at(-1).at, measureRoute(after.route).meters, 1);
});

test('a route that is already as detailed as allowed stays within the limit', async () => {
  service(30, 1000);
  const points = Array.from({ length: limits.routePoints }, (_, index) => pair(at(index * 60 / (limits.routePoints - 1), index % 2 * 12)));
  const long = plan(60);
  long.route.coordinates = points;
  long.route.meters = measureRoute(long.route).meters;
  const after = await addStopToRide(long, place(30, 1000), 'fuel', 0);
  const route = measureRoute(after.route);
  assert.ok(after.route.coordinates.length <= limits.routePoints);
  assert.ok(matchToRoute(route, at(30, 1000), after.stops.find(({ id }) => id === 'N1').distance).away < 20);
});

test('an imported track without directions stays without them', async () => {
  service(30, 1000);
  const track = plan();
  delete track.route.turns;
  delete track.route.seconds;
  const { route } = await addStopToRide(track, place(30, 1000), 'fuel', 0);
  assert.deepEqual([route.turns, route.seconds], [undefined, undefined]);
});

test('refuses what does not fit, in words', async () => {
  await assert.rejects(addStopToRide(plan(), place(30, 45_000), 'fuel', 0), /Shell is 45 km from the route/);
  const full = plan(60, { stops: Array.from({ length: limits.stops }, (_, index) => ({ id: `${index}`, label: '', kind: 'stop', distance: index })) });
  await assert.rejects(addStopToRide(full, place(30, 20), 'fuel', 0), /up to 20 stops/);
  service(30, 1000);
  globalThis.fetch = async () => { throw new TypeError('offline'); };
  await assert.rejects(addStopToRide(plan(), place(30, 1000), 'fuel', 0), /Could not connect/);
});
