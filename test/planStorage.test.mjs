import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { deletePlan, getPlan, initializePlanStorage, listPlans, savePlan } from '../src/plan/planStorage.ts';

const plan = (id, savedAt, name) => ({
  id,
  savedAt,
  name,
  meetAt: null,
  meetPlace: 'Rider’s point',
  route: { id: 'r', name: 'Lonavala', region: '', start: 'Pune', meters: 1200, coordinates: [[18.5, 73.8], [18.51, 73.8]], roads: [] },
  stops: [{ id: 's', label: 'Fuel', kind: 'fuel', distance: 500 }],
});

test('saved plans survive reopening, newest first, and can be updated and deleted', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'plans-'));
  const path = join(folder, 'plans.db');
  let storage = open(path);
  try {
    await initializePlanStorage(storage.api);
    await savePlan(storage.api, plan('a', 1, 'First'));
    await savePlan(storage.api, plan('b', 2, 'Second'));

    storage.close();
    storage = open(path);
    await initializePlanStorage(storage.api);
    assert.deepEqual(await listPlans(storage.api), [plan('b', 2, 'Second'), plan('a', 1, 'First')]);

    await savePlan(storage.api, plan('a', 3, 'First, changed'));
    assert.deepEqual((await listPlans(storage.api)).map(({ name }) => name), ['First, changed', 'Second']);
    assert.deepEqual(await getPlan(storage.api, 'a'), plan('a', 3, 'First, changed'));

    await deletePlan(storage.api, 'a');
    assert.equal(await getPlan(storage.api, 'a'), null);
    assert.equal((await listPlans(storage.api)).length, 1);
  } finally {
    storage.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

function open(path) {
  const db = new DatabaseSync(path);
  return {
    close: () => db.close(),
    api: {
      execAsync: async (sql) => db.exec(sql),
      runAsync: async (sql, ...values) => db.prepare(sql).run(...values),
      getFirstAsync: async (sql, ...values) => db.prepare(sql).get(...values) ?? null,
      getAllAsync: async (sql, ...values) => db.prepare(sql).all(...values),
    },
  };
}
