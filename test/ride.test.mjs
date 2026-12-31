import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createTrackFilter, formatDistance, formatElapsed, routeSegments } from '../src/ride.ts';
import { createRideRecorder } from '../src/rideRecorder.ts';
import {
  createRide,
  finishRide,
  initializeRideStorage,
  listSavedRides,
  loadActiveRide,
  loadRide,
  renameRide,
  savePoint,
} from '../src/rideStorage.ts';

const startedAt = 10_000;

function fix(meters, seconds, speed = 0, accuracy = 3) {
  return {
    latitude: 10 + meters / 111_195,
    longitude: 76,
    accuracy,
    speed,
    timestamp: startedAt + seconds * 1000,
  };
}

test('startup rejects weak fixes and does not connect an unconfirmed GPS position', () => {
  const track = createTrackFilter(startedAt);
  assert.equal(track(fix(0, -1)), null);
  assert.equal(track(fix(0, 0, 0, 30)), null);
  assert.equal(track(fix(280, 2)), null);
  assert.equal(track(fix(0, 4)), null);
  const first = track(fix(1, 6));
  assert.equal(first.distanceMeters, 0);
  assert.equal(first.startsSegment, 1);
  assert.equal(first.timestamp, fix(1, 6).timestamp);
  assert.equal(track(fix(9, 6, 1.25)), null);
});

test('stationary drift and a 280-meter position jump do not add distance', () => {
  const track = createTrackFilter(startedAt);
  track(fix(0, 0));
  assert.equal(track(fix(0, 2)).distanceMeters, 0);
  for (const reading of [
    fix(6, 4), fix(-5, 6), fix(7, 8), fix(-4, 10), fix(-8, 12),
    fix(280, 14, 1.25), fix(1, 16), fix(280, 18, 0, 65), fix(0, 20),
  ]) {
    assert.equal(track(reading), null);
  }
});

test('a clean 10-meter walk records 10 meters', () => {
  const track = createTrackFilter(startedAt);
  const route = [
    fix(0, 0), fix(0, 2), fix(2.5, 4, 1.25), fix(5, 6, 1.25),
    fix(7.5, 8, 1.25), fix(10, 10, 1.25),
  ];
  const points = route.map(track).filter(Boolean);
  assert.equal(points.length, 3);
  assert.equal(
    formatDistance(points.reduce((total, point) => total + point.distanceMeters, 0)),
    '10 m',
  );
});

test('location zigzags do not inflate distance beyond the reported motion', () => {
  const track = createTrackFilter(startedAt);
  track(fix(0, 0));
  track(fix(0, 2, 1));
  let distance = 0;
  for (let seconds = 4; seconds <= 24; seconds += 2) {
    distance += track(fix(seconds % 4 === 0 ? 12 : 0, seconds, 1))?.distanceMeters ?? 0;
  }
  assert.ok(distance < 35);
});

test('without GPS speed, distance requires a second fix that supports the movement', () => {
  const track = createTrackFilter(startedAt);
  track(fix(0, 0, null));
  track(fix(0, 2, null));
  assert.equal(track(fix(14, 4, null)), null);
  assert.equal(track(fix(-14, 6, null)), null);
  assert.equal(track(fix(0, 8, null)), null);
  assert.equal(track(fix(12, 10, null)), null);
  assert.equal(formatDistance(track(fix(22, 12, null)).distanceMeters), '22 m');
});

test('a repeated GPS offset without speed does not confirm movement', () => {
  const track = createTrackFilter(startedAt);
  track(fix(0, 0, null));
  track(fix(0, 2, null));
  for (const reading of [fix(280, 7, null), fix(280, 9, null), fix(279, 11, null), fix(0, 16, null)]) {
    assert.equal(track(reading), null);
  }
});

test('resuming and GPS gaps start separate segments without adding an untracked leg', () => {
  const track = createTrackFilter(startedAt);
  assert.equal(track(fix(0, 0)), null);
  const first = track(fix(0, 2));
  assert.equal(track(fix(400, 50)), null);
  const afterGap = track(fix(401, 52));

  const afterResume = createTrackFilter(startedAt + 60_000);
  assert.equal(afterResume(fix(450, 58)), null);
  assert.equal(afterResume(fix(470, 60)), null);
  const resumed = afterResume(fix(470, 62));
  assert.equal(resumed.distanceMeters, 0);
  assert.equal(afterGap.distanceMeters, 0);
  assert.deepEqual(routeSegments([first, afterGap, resumed]), [[first], [afterGap], [resumed]]);
  assert.equal(formatElapsed(startedAt, startedAt + 3_661_000), '1:01:01');
});

test('a ride survives reopening, finishes once, and ignores late GPS writes', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'bike-rides-'));
  const path = join(folder, 'rides.db');
  let storage = open(path);
  try {
    await initializeRideStorage(storage.api);
    const ride = await createRide(storage.api, startedAt);
    await assert.rejects(createRide(storage.api, startedAt + 1));
    const track = createTrackFilter(startedAt);
    track(fix(0, 0));
    const first = track(fix(0, 1));
    const next = track(fix(32, 5, 14));
    assert.equal(await savePoint(storage.api, ride.id, first), true);
    assert.equal(await savePoint(storage.api, ride.id, next), true);
    assert.equal(await savePoint(storage.api, ride.id, next), false);

    storage.close();
    storage = open(path);
    await initializeRideStorage(storage.api);
    assert.deepEqual((await loadActiveRide(storage.api)).points, [first, next]);

    await finishRide(storage.api, ride.id, startedAt + 6000);
    await finishRide(storage.api, ride.id, startedAt + 7000);
    assert.equal(await loadActiveRide(storage.api), null);
    assert.equal(await savePoint(storage.api, ride.id, { ...next, timestamp: startedAt + 8000 }), false);
    const [summary] = await listSavedRides(storage.api);
    assert.equal(summary.distanceMeters, next.distanceMeters);
    assert.equal(summary.endedAt, startedAt + 6000);
    assert.deepEqual(await loadRide(storage.api, summary.id), { ...summary, points: [first, next] });
    assert.notEqual((await createRide(storage.api, startedAt + 9000)).id, ride.id);
  } finally {
    storage.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

test('background batches record in time order and reach the screen only while it listens', async () => {
  const storage = open(':memory:');
  const recorder = createRideRecorder(async () => storage.api);
  try {
    await recorder.begin(startedAt);
    const seen = [];
    const unsubscribe = recorder.subscribe((event) => seen.push(event));
    assert.equal(await recorder.record([gps(32, 5, 14), gps(0, 0), gps(0, 1)]), true);
    unsubscribe();
    await recorder.record([gps(60, 7, 14)]);

    const { active, lastFixAt } = await recorder.load();
    assert.deepEqual(active.points.map((point) => point.timestamp), [11_000, 15_000, 17_000]);
    assert.equal(formatDistance(active.distanceMeters), '60 m');
    assert.equal(lastFixAt, 17_000);
    assert.deepEqual(
      seen.filter((event) => event.type === 'point').map((event) => event.point),
      active.points.slice(0, 2),
    );
  } finally {
    storage.close();
  }
});

test('a relaunched process continues the ride in a new segment and ignores repeated fixes', async () => {
  const storage = open(':memory:');
  try {
    const before = createRideRecorder(async () => storage.api);
    await before.begin(startedAt);
    await before.record([gps(0, 0), gps(0, 1), gps(32, 5, 14)]);

    const after = createRideRecorder(async () => storage.api);
    await after.record([gps(0, 1), gps(32, 5, 14), gps(500, 40, 14), gps(514, 41, 14), gps(528, 42, 14)]);
    const { active } = await after.load();
    assert.deepEqual(routeSegments(active.points).map((segment) => segment.length), [2, 2]);
    assert.equal(formatDistance(active.distanceMeters), '46 m');
  } finally {
    storage.close();
  }
});

test('resuming keeps the same ride and ignores fixes from before the resume', async () => {
  const storage = open(':memory:');
  const recorder = createRideRecorder(async () => storage.api);
  try {
    await recorder.begin(startedAt);
    await recorder.record([gps(0, 0), gps(0, 1)]);
    const { active } = await recorder.load();
    await recorder.begin(startedAt + 60_000);
    await recorder.record([gps(700, 50), gps(700, 51), gps(900, 60), gps(900, 61)]);
    const resumed = (await recorder.load()).active;
    assert.equal(resumed.id, active.id);
    assert.deepEqual(resumed.points.map((point) => point.timestamp), [11_000, 71_000]);
  } finally {
    storage.close();
  }
});

test('finishing keeps queued points, then tells the caller to turn GPS off', async () => {
  const storage = open(':memory:');
  const recorder = createRideRecorder(async () => storage.api);
  try {
    assert.equal(await recorder.record([gps(0, 0)]), false);
    await recorder.begin(startedAt);
    const { id } = (await recorder.load()).active;
    const queued = recorder.record([gps(0, 0), gps(0, 1), gps(32, 5, 14)]);
    const finished = await recorder.finish(id, startedAt + 6000);
    assert.equal(await queued, true);
    assert.equal(finished.points.length, 2);
    assert.equal(await recorder.record([gps(60, 7, 14)]), false);
    assert.equal((await recorder.load()).saved[0].distanceMeters, finished.distanceMeters);
  } finally {
    storage.close();
  }
});

test('a failed save is reported and recording continues from the last saved point', async () => {
  const storage = open(':memory:');
  let failing = false;
  const { runAsync } = storage.api;
  storage.api.runAsync = async (...args) => {
    if (failing) throw new Error('disk full');
    return runAsync(...args);
  };
  const recorder = createRideRecorder(async () => storage.api);
  const events = [];
  recorder.subscribe((event) => events.push(event.type));
  try {
    await recorder.begin(startedAt);
    await recorder.record([gps(0, 0), gps(0, 1)]);
    failing = true;
    assert.equal(await recorder.record([gps(32, 5, 14)]), true);
    failing = false;
    await recorder.record([gps(46, 6, 14), gps(60, 7, 14), gps(74, 8, 14)]);
    const { active } = await recorder.load();
    assert.deepEqual(events.filter((type) => type !== 'fix'), ['point', 'save-failed', 'point', 'point', 'point']);
    assert.equal(formatDistance(active.distanceMeters), '74 m');
  } finally {
    storage.close();
  }
});

test('reloading the app every few fixes behind a locked screen keeps the distance', async () => {
  for (const fixesPerReload of [1, 2, 3, 5]) {
    for (const speed of [3, 8, 20, 30]) {
      const storage = open(':memory:');
      try {
        let recorder = createRideRecorder(async () => storage.api);
        await recorder.begin(startedAt);
        const seconds = 300;
        for (let index = 0; index * 1.5 <= seconds; index += 1) {
          if (index > 3 && index % fixesPerReload === 0) recorder = createRideRecorder(async () => storage.api);
          await recorder.record([gps(index * 1.5 * speed, index * 1.5, speed)]);
        }
        const { active } = await recorder.load();
        const expected = seconds * speed;
        assert.ok(
          Math.abs(active.distanceMeters - expected) < Math.max(50, expected * 0.02),
          `${fixesPerReload} fixes per reload at ${speed} m/s: ${active.distanceMeters} of ${expected} m`,
        );
        assert.equal(routeSegments(active.points).length, 1);
      } finally {
        storage.close();
      }
    }
  }
});

test('standing still through reloads adds no distance', async () => {
  const storage = open(':memory:');
  try {
    let recorder = createRideRecorder(async () => storage.api);
    await recorder.begin(startedAt);
    for (let index = 0; index < 200; index += 1) {
      if (index % 3 === 0 && index > 3) recorder = createRideRecorder(async () => storage.api);
      await recorder.record([gps(index % 2 ? 6 : -6, index * 1.5, 0.3, 10)]);
    }
    assert.equal((await recorder.load()).active.distanceMeters, 0);
  } finally {
    storage.close();
  }
});

test('GPS is reported as usable only for accurate readings, including while stopped', async () => {
  const storage = open(':memory:');
  const recorder = createRideRecorder(async () => storage.api);
  try {
    await recorder.begin(startedAt);
    await recorder.record([gps(0, 0), gps(0, 1), gps(0, 40), gps(0, 50, 0, 65)]);
    assert.equal((await recorder.load()).lastFixAt, 50_000);
    recorder.loseFix();
    assert.equal((await recorder.load()).lastFixAt, 0);
  } finally {
    storage.close();
  }
});

test('a ride can be named at the start, renamed and deleted, but not deleted while recording', async () => {
  const storage = open(':memory:');
  const recorder = createRideRecorder(async () => storage.api);
  try {
    await recorder.begin(startedAt, ' Lonavala ');
    await recorder.record([gps(0, 0), gps(0, 1), gps(32, 5, 14)]);
    await recorder.begin(startedAt + 5000, 'Another name');
    const { active } = await recorder.load();
    assert.equal(active.name, 'Lonavala');
    await recorder.remove(active.id);
    assert.equal((await recorder.load()).active.points.length, 2);

    await recorder.finish(active.id, startedAt + 6000);
    await recorder.rename(active.id, 'Monsoon ride ');
    assert.equal((await recorder.load()).saved[0].name, 'Monsoon ride');
    await recorder.rename(active.id, '  ');
    assert.equal((await recorder.review(active.id)).name, null);

    await recorder.begin(startedAt + 9000);
    await recorder.record([gps(0, 9), gps(0, 10)]);
    await recorder.remove(active.id);
    const rides = await recorder.load();
    assert.deepEqual(rides.saved, []);
    assert.equal(rides.active.points.length, 1);
    await assert.rejects(recorder.review(active.id));
  } finally {
    storage.close();
  }
});

test('rides saved before rides had names still open and can be named', async () => {
  const storage = open(':memory:');
  try {
    await storage.api.execAsync(`
      CREATE TABLE rides (id INTEGER PRIMARY KEY, started_at INTEGER NOT NULL, ended_at INTEGER CHECK (ended_at >= started_at));
      INSERT INTO rides VALUES (7, 1000, 2000);
    `);
    await initializeRideStorage(storage.api);
    await initializeRideStorage(storage.api);
    assert.deepEqual(await listSavedRides(storage.api), [
      { id: 7, startedAt: 1000, endedAt: 2000, name: null, distanceMeters: 0 },
    ]);
    await renameRide(storage.api, 7, 'First ride');
    assert.equal((await loadRide(storage.api, 7)).name, 'First ride');
  } finally {
    storage.close();
  }
});

test('a database that fails to open is tried again', async () => {
  const storage = open(':memory:');
  let attempts = 0;
  const recorder = createRideRecorder(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error('locked');
    return storage.api;
  });
  try {
    await assert.rejects(recorder.load());
    assert.equal((await recorder.load()).active, null);
  } finally {
    storage.close();
  }
});

function gps(...args) {
  const { timestamp, ...coords } = fix(...args);
  return { timestamp, coords };
}

function open(path) {
  const db = new DatabaseSync(path);
  return {
    close: () => db.close(),
    api: {
      execAsync: async (sql) => db.exec(sql),
      runAsync: async (sql, ...values) => {
        const { lastInsertRowid, changes } = db.prepare(sql).run(...values);
        return { lastInsertRowId: lastInsertRowid, changes };
      },
      getFirstAsync: async (sql, ...values) => {
        const row = db.prepare(sql).get(...values);
        return row ? { ...row } : null;
      },
      getAllAsync: async (sql, ...values) => db.prepare(sql).all(...values).map((row) => ({ ...row })),
    },
  };
}
