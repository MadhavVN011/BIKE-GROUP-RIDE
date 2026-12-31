import type { SQLiteDatabase } from 'expo-sqlite';
import { createTrackFilter, maximumAccuracyMeters, type PositionFix, type TrackPoint } from './ride.ts';
import {
  createRide,
  deleteRide,
  findActiveRide,
  finishRide,
  initializeRideStorage,
  listSavedRides,
  loadActiveRide,
  loadLastPoint,
  loadRide,
  renameRide,
  savePoint,
} from './rideStorage.ts';

type Location = { timestamp: number; coords: Omit<PositionFix, 'timestamp'> };

export type RecorderEvent =
  | { type: 'point'; rideId: number; point: TrackPoint }
  | { type: 'fix'; timestamp: number }
  | { type: 'gps-lost' }
  | { type: 'save-failed' };

// Lives outside React because the system can deliver locations while no screen is mounted.
export function createRideRecorder(openDatabase: () => Promise<SQLiteDatabase>) {
  let database: Promise<SQLiteDatabase> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  let track: { rideId: number; filter: ReturnType<typeof createTrackFilter> } | undefined;
  let lastFixAt = 0;
  const listeners = new Set<(event: RecorderEvent) => void>();

  async function openOnce() {
    const db = await openDatabase();
    await initializeRideStorage(db);
    return db;
  }

  // One queue keeps points in order and stops a finish or reload from overtaking a write.
  function enqueue<T>(work: (db: SQLiteDatabase) => Promise<T>): Promise<T> {
    const result = queue.then(async () => {
      database ??= openOnce();
      try {
        await database;
      } catch (error) {
        database = undefined;
        throw error;
      }
      return work(await database);
    });
    queue = result.catch(() => {});
    return result;
  }

  function emit(event: RecorderEvent) {
    for (const listener of listeners) listener(event);
  }

  return {
    subscribe(listener: (event: RecorderEvent) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    load: () => enqueue(async (db) => ({
      active: await loadActiveRide(db),
      saved: await listSavedRides(db),
      lastFixAt,
    })),

    /**
     * Continues the active ride, or creates one, with a new segment that ignores fixes from before now.
     * The name is only for a new ride.
     */
    begin: (now: number, name?: string) => enqueue(async (db) => {
      const { id } = await findActiveRide(db) ?? await createRide(db, now, name?.trim() || null);
      const last = await loadLastPoint(db, id);
      track = { rideId: id, filter: createTrackFilter(Math.max(now, (last?.timestamp ?? 0) + 1)) };
      lastFixAt = 0;
    }),

    /** Returns false when there is no ride to record, so the caller can turn GPS off. */
    async record(locations: Location[]) {
      try {
        return await enqueue(async (db) => {
          const active = await findActiveRide(db);
          if (!active) return false;
          if (track?.rideId !== active.id) {
            // Android can reload this code every few seconds behind a locked screen, so carry on
            // from the last point; starting over each time would lose much of the distance.
            const last = await loadLastPoint(db, active.id);
            const notBefore = Math.max(active.startedAt, (last?.timestamp ?? 0) + 1);
            track = { rideId: active.id, filter: createTrackFilter(notBefore, last) };
          }
          for (const { coords, timestamp } of [...locations].sort((a, b) => a.timestamp - b.timestamp)) {
            if (coords.accuracy !== null && coords.accuracy <= maximumAccuracyMeters && timestamp > lastFixAt) {
              lastFixAt = timestamp;
              emit({ type: 'fix', timestamp });
            }
            const point = track.filter({ ...coords, timestamp });
            if (!point || !await savePoint(db, active.id, point)) continue;
            emit({ type: 'point', rideId: active.id, point });
          }
          return true;
        });
      } catch {
        // The filter has moved past the unsaved point, so rebuild it from the last saved one.
        track = undefined;
        emit({ type: 'save-failed' });
        return true;
      }
    },

    loseFix() {
      lastFixAt = 0;
      emit({ type: 'gps-lost' });
    },

    finish: (id: number, finishedAt: number) => enqueue(async (db) => {
      await finishRide(db, id, finishedAt);
      return loadRide(db, id);
    }),

    review: (id: number) => enqueue((db) => loadRide(db, id)),

    rename: (id: number, name: string) => enqueue((db) => renameRide(db, id, name)),

    remove: (id: number) => enqueue((db) => deleteRide(db, id)),
  };
}
