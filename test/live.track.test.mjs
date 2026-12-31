import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { measureRoute, positionAt } from '../src/group/groupRide.ts';
import { createOffRouteDetector, createRideAlerts, matchToRoute } from '../src/live/track.ts';

const data = JSON.parse(readFileSync(new URL('../src/group/routes.json', import.meta.url), 'utf8'));
const lonavala = measureRoute(data.find(({ id }) => id === 'lonavala'));
const start = 1_800_000_000_000;

/** Moves a coordinate, in meters. */
function shift({ latitude, longitude }, north, east) {
  return {
    latitude: latitude + north / 111_195,
    longitude: longitude + east / 111_195 / Math.cos(latitude * Math.PI / 180),
  };
}

/** A route through points given as [north, east] in meters. */
function sketch(points, turns) {
  const coordinates = points.map(([north, east]) => {
    const { latitude, longitude } = shift({ latitude: 18.5, longitude: 73.8 }, north, east);
    return [latitude, longitude];
  });
  return measureRoute({ id: 's', name: 'S', region: '', start: '', meters: 0, coordinates, roads: [], turns });
}

const at = (north, east) => shift({ latitude: 18.5, longitude: 73.8 }, north, east);

test('a ride along a real route is followed from start to end despite GPS errors', () => {
  let previous = null;
  for (let distance = 0; distance <= lonavala.meters; distance += 40) {
    const wobble = 12 * Math.sin(distance);
    const match = matchToRoute(lonavala, shift(positionAt(lonavala, distance), wobble, -wobble), previous);
    assert.ok(Math.abs(match.distance - distance) < 60, `${distance} was placed at ${match.distance}`);
    assert.ok(match.away < 20);
    previous = match.distance;
  }
});

test('coming back along the same road keeps counting up', () => {
  const route = sketch([[0, 0], [5000, 0], [0, 0]]);
  let previous = null;
  for (let distance = 0; distance <= 10_000; distance += 42) {
    const north = distance < 5000 ? distance : 10_000 - distance;
    previous = matchToRoute(route, at(north, 6 * Math.sin(distance)), previous).distance;
    assert.ok(Math.abs(previous - distance) < 100, `${distance} was placed at ${previous}`);
  }
});

test('after a restart on the way back, a friend close behind is not placed on the way out', () => {
  const route = sketch([[0, 0], [20_000, 0], [0, 0]]);
  const rider = (id, distance, now) => ({
    id, name: id, captain: id === 'me', sharing: true,
    position: { ...at(distance < 20_000 ? distance : 40_000 - distance, 0), heading: 0, speed: 15, accuracy: 5, at: now },
  });
  const check = (alerts, distance, now) => alerts.check({
    route, stops: [], yourId: 'me', now, online: true, riders: [rider('me', distance, now), rider('Joel', distance - 300, now)],
    fix: { ...at(distance < 20_000 ? distance : 40_000 - distance, 0), accuracy: 5, speed: 15, timestamp: now },
  }).alerts;
  const before = createRideAlerts();
  let now = start;
  for (let distance = 400; distance <= 30_000; distance += 60) assert.deepEqual(check(before, distance, now += 4000), []);
  const after = createRideAlerts(JSON.parse(JSON.stringify(before.memory())));
  assert.deepEqual(check(after, 30_060, now + 4000), []);
});

test('crossing an earlier part of the route does not jump back to it', () => {
  const route = sketch([[0, 0], [2000, 0], [2000, 1000], [1000, 1000], [1000, -1000]]);
  let previous = 3000;
  for (let east = 800; east >= -800; east -= 40) {
    previous = matchToRoute(route, at(1000 + 8 * Math.sin(east), east), previous).distance;
    assert.ok(Math.abs(previous - (5000 - east)) < 20);
  }
});

test('a rider who rejoins the route after a detour is found again', () => {
  const past = positionAt(lonavala, 40_000);
  const { distance, away } = matchToRoute(lonavala, past, 20_000);
  assert.ok(Math.abs(distance - 40_000) < 5);
  assert.ok(away < 1);
});

test('the start of a round trip is not mistaken for its end', () => {
  const route = sketch([[0, 0], [3000, 0], [3000, 3000], [0, 0]]);
  assert.ok(matchToRoute(route, at(5, 9), null).distance < 100);
});

test('matching against 4000 points is fast enough to do for every rider', () => {
  const coordinates = Array.from({ length: 4000 }, (_, index) => [18 + index / 5000, 73.8 + Math.sin(index / 20) / 100]);
  const route = measureRoute({ ...data[0], coordinates });
  matchToRoute(route, { latitude: 18.4, longitude: 73.8 }, 40_000);
  const before = performance.now();
  for (let count = 0; count < 100; count += 1) matchToRoute(route, { latitude: 18.4, longitude: 73.8 }, 40_000);
  assert.ok((performance.now() - before) / 100 < 5);
});

test('off route needs several good readings, and so does being back on it', () => {
  const detect = createOffRouteDetector();
  const read = (seconds, away, accuracy = 10) => detect({ away, accuracy, timestamp: start + seconds * 1000 });
  assert.equal(read(0, 300), false);
  assert.equal(read(1.5, 10), false, 'one bad reading does not count');
  assert.equal(read(3, 200), false);
  assert.equal(read(4.5, 240), false);
  assert.equal(read(6, 280, 200), false, 'a weak reading is ignored');
  assert.equal(read(7.5, 320), false);
  assert.equal(read(9, 360), true);
  assert.equal(read(10.5, 60), true, 'between the limits nothing changes');
  assert.equal(read(12, 20), true);
  assert.equal(read(13.5, 20), true);
  assert.equal(read(15, 20), false);
});

test('a poor reading close to the route is not a detour', () => {
  const detect = createOffRouteDetector();
  for (let seconds = 0; seconds < 60; seconds += 1.5) {
    assert.equal(detect({ away: 100, accuracy: 45, timestamp: start + seconds * 1000 }), false);
  }
});

/** Rides along a route at a steady speed and collects what is announced. */
function ride(alerts, route, { from, to, speed, stops = [], riders = [], path = (distance) => positionAt(route, distance) }) {
  const heard = [];
  for (let distance = from, seconds = 0; distance <= to; distance += speed * 1.5, seconds += 1.5) {
    const now = start + seconds * 1000;
    const result = alerts.check({
      route, stops, yourId: 'me', now, online: true,
      fix: { ...path(distance), accuracy: 6, speed, timestamp: now },
      riders: riders.map((rider) => ({ ...rider, position: rider.position?.(distance, now) ?? null })),
    });
    for (const alert of result.alerts) heard.push({ distance, kind: alert.kind, title: alert.title, detail: alert.detail });
    for (const text of result.directions) heard.push({ distance, text });
  }
  return heard;
}

test('a stop is announced within a kilometer and again when reached, once each', () => {
  const stops = [{ id: 'fuel', label: 'HP pump', kind: 'fuel', distance: 12_000 }];
  const heard = ride(createRideAlerts(), lonavala, { from: 9000, to: 16_000, speed: 27.8, stops });
  assert.deepEqual(heard.map(({ kind }) => kind), ['stop', 'stop']);
  assert.ok(heard[0].distance >= 11_000 && heard[0].distance < 11_100);
  assert.match(heard[0].title, /^HP pump in (1\.0 km|9\d0 m)$/);
  assert.ok(Math.abs(heard[1].distance - 12_000) <= 80);
  assert.equal(heard[1].title, 'You have reached HP pump');
});

test('leaving the route and coming back is announced once each', () => {
  const path = (distance) => shift(positionAt(lonavala, distance), distance > 5000 && distance < 7000 ? 400 : 0, 0);
  const heard = ride(createRideAlerts(), lonavala, { from: 3000, to: 9000, speed: 20, path });
  const kinds = heard.map(({ kind }) => kind);
  assert.deepEqual(kinds, ['off-route', 'back-on-route']);
  assert.ok(heard[0].distance < 5000 + 20 * 9);
});

test('turns are announced early and late, later at lower speed', () => {
  const turns = [
    { at: 3000, kind: 'left', text: 'Turn left onto Mall Road' },
    { at: 6000, kind: 'straight', text: 'Continue onto NH48' },
  ];
  const route = { ...lonavala, turns };
  const fast = ride(createRideAlerts(), route, { from: 1000, to: 7000, speed: 27.8 });
  assert.deepEqual(fast.map(({ text }) => text), [
    'In 850 meters, turn left onto Mall Road', 'Turn left onto Mall Road', 'Continue onto NH48',
  ]);
  const slow = ride(createRideAlerts(), route, { from: 1000, to: 3500, speed: 10 });
  assert.equal(slow[0].text, 'In 300 meters, turn left onto Mall Road');
  assert.ok(3000 - fast[1].distance > 95 && 3000 - slow[1].distance < 60);
});

const captain = { id: 'cap', name: 'Asha', captain: true, sharing: true };
const joel = { id: 'joel', name: 'Joel', captain: false, sharing: true };
const place = (distance, at, stillSince = at) => ({ ...positionAt(lonavala, distance), speed: 15, accuracy: 6, at, stillSince });

test('a rider far behind is reported to the captain once, until they have caught up', () => {
  const me = { ...captain, id: 'me' };
  const gapAt = (distance) => distance < 12_000 ? 3200 : distance < 14_000 ? 1500 : 3500;
  const riders = [me, { ...joel, position: (distance, now) => place(distance - gapAt(distance), now) }];
  const heard = ride(createRideAlerts(), lonavala, { from: 10_000, to: 16_000, speed: 20, riders });
  assert.deepEqual(heard.map(({ title }) => title), ['Joel is falling behind', 'Joel is falling behind']);
});

test('everyone hears about a rider who fell behind, each in their own words', () => {
  const ahead = { ...captain, position: (distance, now) => place(distance + 3500, now) };
  const me = { ...joel, id: 'me' };
  const heard = ride(createRideAlerts(), lonavala, { from: 5000, to: 7000, speed: 20, riders: [ahead, me] });
  assert.deepEqual(heard.map(({ title }) => title), ['You are falling behind']);
  const near = { ...captain, position: (distance, now) => place(distance + 100, now) };
  const far = { ...joel, position: (distance, now) => place(distance - 4000, now) };
  const others = ride(createRideAlerts(), lonavala, { from: 5000, to: 7000, speed: 20, riders: [near, me, far] });
  assert.deepEqual(others.map(({ title, detail }) => [title, detail]), [['Joel is falling behind', '4.1 km behind Asha']]);
});

test('the captain hears about a rider without signal after three minutes, not about a growing gap', () => {
  const riders = [{ ...captain, id: 'me' }, { ...joel, position: () => place(5000, start) }];
  const heard = ride(createRideAlerts(), lonavala, { from: 5000, to: 13_000, speed: 20, riders });
  assert.deepEqual(heard.map(({ title }) => title), ['No signal from Joel']);
  assert.ok(Math.abs((heard[0].distance - 5000) / 20 - 180) < 4);
});

test('nobody is reported missing while this phone has no signal itself', () => {
  const now = start + 3_600_000;
  const riders = [{ ...captain, id: 'me', position: null }, { ...joel, position: place(5000, start) }];
  const { alerts } = createRideAlerts().check({ route: lonavala, stops: [], fix: null, yourId: 'me', riders, now, online: false });
  assert.deepEqual(alerts, []);
});

test('nothing is repeated after Android restarts the app', () => {
  const stops = [{ id: 'tea', label: '', kind: 'food', distance: 10_000 }];
  const before = createRideAlerts();
  assert.equal(ride(before, lonavala, { from: 9000, to: 9500, speed: 20, stops }).length, 1);
  const after = createRideAlerts(JSON.parse(JSON.stringify(before.memory())));
  assert.deepEqual(ride(after, lonavala, { from: 9500, to: 9800, speed: 20, stops }), []);
});

test('changing the route ahead keeps a rider on the way back, and a new start begins again', () => {
  const alerts = createRideAlerts();
  const check = (route, north, timestamp) => alerts.check({
    route, stops: [], yourId: 'me', riders: [], now: timestamp, online: true,
    fix: { ...at(north, 0), accuracy: 5, speed: 15, timestamp },
  });
  const outAndBack = sketch([[0, 0], [20_000, 0], [0, 0]]);
  for (let distance = 0; distance <= 25_000; distance += 500) {
    check(outAndBack, distance < 20_000 ? distance : 40_000 - distance, start + distance * 60);
  }
  assert.ok(Math.abs(alerts.distance - 25_000) < 100);
  const longer = sketch([[0, 0], [20_000, 0], [0, 0], [0, 5000]]);
  check(longer, 14_900, start + 2_000_000);
  assert.ok(Math.abs(alerts.distance - 25_100) < 100, `placed at ${alerts.distance}`);

  const fromHere = sketch([[14_900, 0], [0, 0], [20_000, 0]]);
  check(fromHere, 14_800, start + 2_010_000);
  assert.ok(Math.abs(alerts.distance - 100) < 20, `placed at ${alerts.distance}`);
});

test('after a route change the next turn is announced even when it is at the same distance', () => {
  const alerts = createRideAlerts();
  const turn = (text) => [{ at: 1000, kind: 'left', text }];
  const hear = (route, timestamp) => alerts.check({
    route, stops: [], yourId: 'me', riders: [], now: timestamp, online: true,
    fix: { ...at(960, 0), accuracy: 5, speed: 10, timestamp },
  }).directions;
  assert.deepEqual(hear(sketch([[0, 0], [2000, 0]], turn('Turn left')), start), ['Turn left']);
  assert.deepEqual(hear(sketch([[0, 0], [2001, 0]], turn('Turn left onto Fort Road')), start + 2000), ['Turn left onto Fort Road']);
});

/** Joel stands at 5 km from the first moment on, while this phone rides on from there. */
const standing = (changes = {}) => ({ ...joel, position: (_, now) => place(5000, now, start), ...changes });

test('everyone hears once that a rider has stopped, after three minutes', () => {
  const others = [{ ...captain, position: (distance, now) => place(distance, now) }, { ...joel, id: 'me' }, standing({ name: 'Meera' })];
  const heard = ride(createRideAlerts(), lonavala, { from: 5000, to: 7500, speed: 10, riders: others });
  assert.deepEqual(heard.map(({ kind, title, detail }) => [kind, title, detail]), [['stopped', 'Meera has stopped', '1.8 km behind']]);
});

test('an expected stop is not reported: at a planned stop, with a status, or together with you', () => {
  const listen = (riders, options) => ride(createRideAlerts(), lonavala, { from: 5000, to: 7500, speed: 10, riders, ...options }).filter(({ kind }) => kind === 'stopped');
  const me = { ...captain, id: 'me' };
  assert.deepEqual(listen([me, standing()], { stops: [{ id: 's', label: 'Tea', kind: 'food', distance: 5100 }] }), []);
  assert.deepEqual(listen([me, standing({ status: { kind: 'fuel', since: start } })]), []);
  assert.deepEqual(listen([me, standing()], { to: 5200, speed: 0.5 }), []);
  assert.equal(listen([me, standing()]).length, 1);
  assert.deepEqual(listen([me, { ...standing(), sharing: false }]), []);
});
