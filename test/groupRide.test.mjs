import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { demoRiderAt, demoRiders, startDistance, yourSpeed } from '../src/group/demoRiders.ts';
import {
  fitMargins, formatAge, formatDuration, gapLabel, gapPhrase, guidanceAt, hasLostSignal, inRoadOrder,
  measureRoute, newStatuses, positionAt,
} from '../src/group/groupRide.ts';
import { distanceBetween } from '../src/ride.ts';

const data = JSON.parse(readFileSync(new URL('../src/group/routes.json', import.meta.url), 'utf8'));
const routes = data.map(measureRoute);

test('simplified routes keep their real road length and ordered road names', () => {
  routes.forEach((route, index) => {
    assert.ok(Math.abs(route.meters - data[index].meters) / data[index].meters < 0.02, route.name);
    assert.equal(route.roads[0].at, 0);
    assert.ok(route.roads.every((road, at) => at === 0 || road.at > route.roads[at - 1].at));
  });
});

test('a position is at its distance along the route and stays inside it', () => {
  const [route] = routes;
  for (const distance of [0, 5000, 31_234, route.meters]) {
    const [here, further] = [positionAt(route, distance), positionAt(route, distance + 5)];
    assert.ok(distanceBetween(here, further) <= 5.01);
    assert.ok(here.heading >= 0 && here.heading < 360);
  }
  const { heading, ...end } = positionAt(route, route.meters + 9999);
  assert.ok(distanceBetween(end, route.points.at(-1)) < 0.01);
  assert.ok(distanceBetween(positionAt(route, -50), route.points[0]) < 0.01);
});

test('gaps read as ahead or behind', () => {
  assert.equal(gapLabel(470), '+470 m');
  assert.equal(gapLabel(-1100), '-1.1 km');
  assert.equal(gapLabel(-996), '-1.0 km');
  assert.equal(gapLabel(4), 'With you');
  assert.equal(gapPhrase(-350), '350 m behind');
  assert.equal(gapPhrase(120), '120 m ahead');
});

test('ages and durations use the units riders expect', () => {
  assert.equal(formatAge(59), 'Just now');
  assert.equal(formatAge(12 * 60 + 5), '12 min ago');
  assert.equal(formatAge(3700), '1 hr 1 min ago');
  assert.equal(formatDuration(92 * 60), '1 hr 32 min');
  assert.equal(formatDuration(3599), '1 hr 0 min');
});

test('guidance names the current road, then the next one, then the destination', () => {
  const route = { ...routes[0], meters: 9000, roads: [{ at: 0, name: 'A' }, { at: 4000, name: 'B' }] };
  assert.deepEqual(guidanceAt(route, 1000), { road: 'A', next: 'B', metersToNext: 3000 });
  assert.deepEqual(guidanceAt(route, 4000), { road: 'B', next: route.name, metersToNext: 5000 });
  assert.equal(guidanceAt(route, 9500).metersToNext, 0);
});

test('a stopped rider holds position, reports once, and rides on afterwards', () => {
  const [route] = routes;
  const joel = demoRiders.find((rider) => rider.id === 'joel');
  const at = (seconds) => demoRiderAt(joel, route, seconds);
  assert.equal(at(60).status, null);
  assert.deepEqual(at(80).status, { kind: 'fuel', since: 70 });
  assert.equal(at(80).distance, at(800).distance);
  assert.equal(at(851).status, null);
  assert.ok(at(900).distance > at(850).distance);
  assert.deepEqual(newStatuses([at(60)], [at(80)]).map((rider) => rider.id), ['joel']);
  assert.deepEqual(newStatuses([at(80)], [at(90)]), []);
});

test('a rider without signal keeps the last known place instead of a live gap', () => {
  const [route] = routes;
  const asha = demoRiders.find((rider) => rider.id === 'asha');
  const lost = demoRiderAt(asha, route, 700);
  assert.equal(lost.distance, demoRiderAt(asha, route, 420).distance);
  assert.equal(hasLostSignal(lost, 700), true);
  assert.equal(hasLostSignal(demoRiderAt(asha, route, 780), 780), false);
});

test('riders are listed front to back and a call for help is announced first', () => {
  const [route] = routes;
  const you = { id: 'you', name: 'You', distance: startDistance + yourSpeed * 10, status: null, seenAt: 10 };
  const others = demoRiders.slice(0, 3).map((rider) => demoRiderAt(rider, route, 10));
  assert.deepEqual(inRoadOrder([you, ...others]).map((rider) => rider.id), ['manoj', 'you', 'asha', 'joel']);
  const status = (id, kind) => ({ id, name: id, distance: 0, status: { kind, since: 5 }, seenAt: 5 });
  assert.equal(newStatuses([], [status('a', 'food'), status('b', 'help')])[0].id, 'b');
});

test('a route is only fitted when enough of the map is showing', () => {
  assert.equal(fitMargins(-40), null);
  assert.equal(fitMargins(59), null);
  for (const height of [60, 179, 180, 700]) {
    const { top, bottom } = fitMargins(height);
    assert.ok(height - top - bottom >= 30, `${height} leaves room`);
  }
});
