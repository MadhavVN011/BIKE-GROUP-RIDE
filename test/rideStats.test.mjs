import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTrackFilter, isStandingStill, rideStats } from '../src/ride.ts';

const startedAt = 1_000_000;
const minute = 60_000;

/** Rides along a road through the same filter as real GPS. Legs are [seconds, meters per second] or { lost, meters }. */
function record(legs, { noise = 0, jumpAt = [], endedAfter = 0 } = {}) {
  const track = createTrackFilter(startedAt);
  const points = [];
  let seconds = 0;
  let meters = 0;
  let index = 0;
  const read = (speed) => {
    index += 1;
    const error = jumpAt.includes(index) ? 45 : noise * Math.sin(index * 2.4);
    const point = track({
      latitude: 18 + (meters + error) / 111_195,
      longitude: 73,
      accuracy: 5,
      speed,
      timestamp: startedAt + seconds * 1000,
    });
    if (point) points.push(point);
  };
  read(0);
  for (const leg of legs) {
    if (leg.lost) {
      seconds += leg.lost;
      meters += leg.meters;
      continue;
    }
    const [duration, speed] = leg;
    for (let passed = 0; passed < duration; passed += 1.5) {
      seconds += 1.5;
      meters += speed * 1.5;
      read(speed);
    }
  }
  return {
    id: 1,
    name: null,
    startedAt,
    endedAt: startedAt + (seconds + endedAfter) * 1000,
    distanceMeters: points.reduce((total, point) => total + point.distanceMeters, 0),
    points,
  };
}

function near(actual, expected, tolerance, label) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual}, expected about ${expected}`);
}

test('a stop for tea counts as a stop, and a traffic light only as time not moving', () => {
  const stats = rideStats(record([[300, 15], [75, 0], [300, 15], [600, 0], [300, 15]]));
  near(stats.movingMs, 15 * minute, 15_000, 'moving');
  near(stats.stoppedMs, 11.25 * minute, 15_000, 'stopped');
  assert.equal(stats.stops.length, 1);
  const [stop] = stats.stops;
  near(stop.to - stop.from, 10 * minute, 10_000, 'stop length');
  near((stop.latitude - 18) * 111_195, 9000, 40, 'stop place');
  near(stats.averageSpeed, 15, 0.3, 'average speed');
  assert.deepEqual(stats.gaps, []);
});

test('pushing the motorcycle to the next pump is still the same stop', () => {
  const { stops } = rideStats(record([[120, 12], [90, 0], [12, 1.5], [100, 0], [120, 12]]));
  assert.equal(stops.length, 1);
  near(stops[0].to - stops[0].from, 200_000, 15_000, 'stop length');
});

test('waiting twice at the same light on the way out and back is not one long stop', () => {
  const ride = record([[120, 10], [60, 0], [120, 10], [120, -10], [60, 0], [120, -10]]);
  assert.deepEqual(rideStats(ride).stops, []);
});

test('top speed ignores GPS jumps but keeps a real sprint', () => {
  const steady = rideStats(record([[600, 20]], { noise: 1.5, jumpAt: [100, 200, 201, 300] }));
  near(steady.topSpeed, 20, 2.5, 'steady top speed');
  const sprint = rideStats(record([[300, 15], [30, 28], [300, 15]]));
  near(sprint.topSpeed, 28, 1, 'sprint top speed');
});

test('riding on without GPS is a gap, in neither moving nor stopped time', () => {
  const ride = record([[300, 15], { lost: 120, meters: 1800 }, [300, 15]]);
  const stats = rideStats(ride);
  assert.equal(stats.gaps.length, 1);
  near(stats.gaps[0].meters, 1800, 60, 'gap');
  assert.deepEqual(stats.stops, []);
  near(stats.movingMs, 10 * minute, 10_000, 'moving');
  const gap = stats.gaps[0].to - stats.gaps[0].from;
  assert.equal(stats.movingMs + stats.stoppedMs + gap, ride.endedAt - ride.startedAt);
});

test('losing GPS at a restaurant is a stop', () => {
  const stats = rideStats(record([[300, 15], { lost: 1800, meters: 25 }, [300, 15]]));
  assert.deepEqual(stats.gaps, []);
  assert.equal(stats.stops.length, 1);
  near(stats.stops[0].to - stats.stops[0].from, 30 * minute, 30_000, 'stop length');
});

test('waiting to press Finish at the destination is not a stop on the way', () => {
  const stats = rideStats(record([[300, 15]], { endedAfter: 900 }));
  assert.deepEqual(stats.stops, []);
  near(stats.stoppedMs, 15 * minute, 5000, 'stopped');
});

test('a ride without GPS points has no speeds or stops', () => {
  const stats = rideStats({ id: 1, name: null, startedAt, endedAt: startedAt + minute, distanceMeters: 0, points: [] });
  assert.deepEqual(stats, { movingMs: 0, stoppedMs: minute, stops: [], averageSpeed: 0, topSpeed: 0, gaps: [] });
});

test('recording pauses after half a minute without movement and resumes with the next point', () => {
  const { points } = record([[60, 10]]);
  const last = points.at(-1).timestamp;
  assert.equal(isStandingStill([], last), false);
  assert.equal(isStandingStill(points, last + 20_000), false);
  assert.equal(isStandingStill(points, last + 31_000), true);
  assert.equal(isStandingStill([...points, { ...points.at(-1), timestamp: last + 32_000 }], last + 33_000), false);
});
