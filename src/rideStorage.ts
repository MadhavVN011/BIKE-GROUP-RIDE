import type { SQLiteDatabase } from 'expo-sqlite';
import type { Ride, RideSummary, TrackPoint } from './ride';

export async function initializeRideStorage(db: SQLiteDatabase) {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS rides (
      id INTEGER PRIMARY KEY,
      started_at INTEGER NOT NULL,
      ended_at INTEGER CHECK (ended_at >= started_at)
    );
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_ride
      ON rides ((1)) WHERE ended_at IS NULL;
    CREATE TABLE IF NOT EXISTS ride_points (
      ride_id INTEGER NOT NULL REFERENCES rides (id),
      timestamp INTEGER NOT NULL,
      latitude REAL NOT NULL,
      longitude REAL NOT NULL,
      starts_segment INTEGER NOT NULL,
      distance_meters REAL NOT NULL,
      PRIMARY KEY (ride_id, timestamp)
    );
  `);
  // Databases made before rides had names, and new ones, get the column here.
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(rides)');
  if (!columns.some(({ name }) => name === 'name')) await db.execAsync('ALTER TABLE rides ADD COLUMN name TEXT');
}

const summaries = `
  SELECT id, started_at AS startedAt, ended_at AS endedAt, name,
    COALESCE((
      SELECT SUM(distance_meters) FROM ride_points WHERE ride_id = rides.id
    ), 0) AS distanceMeters
  FROM rides
`;

export async function loadActiveRide(db: SQLiteDatabase) {
  const active = await db.getFirstAsync<RideSummary>(`${summaries} WHERE ended_at IS NULL`);
  return active ? loadPoints(db, active) : null;
}

export function findActiveRide(db: SQLiteDatabase) {
  return db.getFirstAsync<{ id: number; startedAt: number }>(
    'SELECT id, started_at AS startedAt FROM rides WHERE ended_at IS NULL',
  );
}

export function loadLastPoint(db: SQLiteDatabase, rideId: number) {
  return db.getFirstAsync<Pick<TrackPoint, 'latitude' | 'longitude' | 'timestamp'>>(
    'SELECT latitude, longitude, timestamp FROM ride_points WHERE ride_id = ? ORDER BY timestamp DESC LIMIT 1',
    rideId,
  );
}

export function listSavedRides(db: SQLiteDatabase) {
  return db.getAllAsync<RideSummary>(`${summaries} WHERE ended_at IS NOT NULL ORDER BY id DESC`);
}

export async function loadRide(db: SQLiteDatabase, id: number) {
  const summary = await db.getFirstAsync<RideSummary>(`${summaries} WHERE id = ?`, id);
  if (!summary) throw new Error('Ride could not be found');
  return loadPoints(db, summary);
}

async function loadPoints(db: SQLiteDatabase, summary: RideSummary): Promise<Ride> {
  const points = await db.getAllAsync<TrackPoint>(
    `SELECT latitude, longitude, timestamp, starts_segment AS startsSegment,
       distance_meters AS distanceMeters
     FROM ride_points WHERE ride_id = ? ORDER BY timestamp`,
    summary.id,
  );
  return { ...summary, points };
}

export async function createRide(db: SQLiteDatabase, startedAt: number, name: string | null = null): Promise<Ride> {
  const result = await db.runAsync('INSERT INTO rides (started_at, name) VALUES (?, ?)', startedAt, name);
  return { id: result.lastInsertRowId, startedAt, endedAt: null, name, distanceMeters: 0, points: [] };
}

export async function savePoint(db: SQLiteDatabase, rideId: number, point: TrackPoint) {
  const result = await db.runAsync(
    `INSERT INTO ride_points
       (ride_id, timestamp, latitude, longitude, starts_segment, distance_meters)
     SELECT id, ?, ?, ?, ?, ? FROM rides WHERE id = ? AND ended_at IS NULL
     ON CONFLICT (ride_id, timestamp) DO NOTHING`,
    point.timestamp,
    point.latitude,
    point.longitude,
    point.startsSegment,
    point.distanceMeters,
    rideId,
  );
  return result.changes === 1;
}

export async function finishRide(db: SQLiteDatabase, id: number, finishedAt: number) {
  await db.runAsync(
    `UPDATE rides SET ended_at = MAX(started_at, ?, COALESCE((
       SELECT MAX(timestamp) FROM ride_points WHERE ride_id = rides.id
     ), started_at)) WHERE id = ? AND ended_at IS NULL`,
    finishedAt,
    id,
  );
}

export async function renameRide(db: SQLiteDatabase, id: number, name: string) {
  await db.runAsync('UPDATE rides SET name = ? WHERE id = ?', name.trim() || null, id);
}

/** Leaves a ride that is still recording alone. */
export async function deleteRide(db: SQLiteDatabase, id: number) {
  await db.runAsync(
    'DELETE FROM ride_points WHERE ride_id IN (SELECT id FROM rides WHERE id = ? AND ended_at IS NOT NULL)',
    id,
  );
  await db.runAsync('DELETE FROM rides WHERE id = ? AND ended_at IS NOT NULL', id);
}
