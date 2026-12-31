import { randomUUID } from 'expo-crypto';
import { openDatabaseAsync, type SQLiteDatabase } from 'expo-sqlite';
import type { RidePlan } from '../live/protocol.ts';
import { deletePlan, getPlan, initializePlanStorage, listPlans, savePlan } from './planStorage.ts';

export type { SavedPlan } from './planStorage.ts';

let database: Promise<SQLiteDatabase> | undefined;

function open() {
  database ??= openPlans().catch((error) => {
    database = undefined;
    throw error;
  });
  return database;
}

async function openPlans() {
  const db = await openDatabaseAsync('plans.db');
  await initializePlanStorage(db);
  return db;
}

/** Plans kept on this phone, so a planned ride works without signal. */
export const plans = {
  list: async () => listPlans(await open()),
  get: async (id: string) => getPlan(await open(), id),
  /** Updates the plan with this id, or saves a new one when the id is null. Returns the id. */
  async save(plan: RidePlan, id: string | null) {
    const savedId = id ?? randomUUID();
    await savePlan(await open(), { ...plan, id: savedId, savedAt: Date.now() });
    return savedId;
  },
  remove: async (id: string) => deletePlan(await open(), id),
};
