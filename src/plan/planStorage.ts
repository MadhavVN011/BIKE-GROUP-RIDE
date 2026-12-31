import type { SQLiteDatabase } from 'expo-sqlite';
import type { RidePlan } from '../live/protocol.ts';

export type SavedPlan = RidePlan & { id: string; savedAt: number };

type Row = { id: string; savedAt: number; plan: string };

export async function initializePlanStorage(db: SQLiteDatabase) {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS plans (
      id TEXT PRIMARY KEY,
      saved_at INTEGER NOT NULL,
      plan TEXT NOT NULL
    );
  `);
}

/** Newest first. */
export async function listPlans(db: SQLiteDatabase): Promise<SavedPlan[]> {
  const rows = await db.getAllAsync<Row>(
    'SELECT id, saved_at AS savedAt, plan FROM plans ORDER BY saved_at DESC, id',
  );
  return rows.map(toPlan);
}

export async function getPlan(db: SQLiteDatabase, id: string): Promise<SavedPlan | null> {
  const row = await db.getFirstAsync<Row>('SELECT id, saved_at AS savedAt, plan FROM plans WHERE id = ?', id);
  return row ? toPlan(row) : null;
}

/** Replaces the saved plan with the same id. */
export async function savePlan(db: SQLiteDatabase, { id, savedAt, ...plan }: SavedPlan) {
  await db.runAsync(
    `INSERT INTO plans (id, saved_at, plan) VALUES (?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET saved_at = excluded.saved_at, plan = excluded.plan`,
    id,
    savedAt,
    JSON.stringify(plan),
  );
}

export async function deletePlan(db: SQLiteDatabase, id: string) {
  await db.runAsync('DELETE FROM plans WHERE id = ?', id);
}

function toPlan({ plan, id, savedAt }: Row): SavedPlan {
  return { ...JSON.parse(plan) as RidePlan, id, savedAt };
}
