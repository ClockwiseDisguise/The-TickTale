import { and, eq, lt, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { GuestStoryStore } from '../../guest-story.js';
import * as schema from '../schema/index.js';

export function createPostgresGuestStoryStore<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): GuestStoryStore {
  const saves = schema.guestStorySaves;
  const byKey = (key: string) => eq(saves.key, key);
  return {
    async get(key) {
      const [row] = await database.select().from(saves).where(byKey(key));
      if (!row) return undefined;
      const { ownerId, code, lastSeen, save, lock } = row;
      return { key, ownerId, code, lastSeen, save, ...(lock != null && { lock }) };
    },
    async put(row, expectedVersion) {
      if (row.save.version !== expectedVersion + 1) return false;
      const result = expectedVersion === 0
        ? await database.insert(saves).values(row).onConflictDoNothing().returning({ key: saves.key })
        : await database.update(saves).set({
          save: row.save, lock: row.lock ?? null, lastSeen: sql`greatest(${saves.lastSeen}, ${row.lastSeen})`,
        }).where(and(byKey(row.key), eq(saves.ownerId, row.ownerId), eq(saves.code, row.code),
          eq(saves.version, expectedVersion))).returning({ key: saves.key });
      return result.length === 1;
    },
    async touch(key, at) {
      await database.update(saves).set({ lastSeen: at }).where(and(byKey(key), lt(saves.lastSeen, at)));
    },
    async setLock(key, lock) {
      await database.update(saves).set({ lock: lock ?? null }).where(byKey(key));
    },
    async remove(key) { await database.delete(saves).where(byKey(key)); },
    async list() {
      const { key, code, lastSeen, gameId, finished } = saves;
      return database.select({ key, code, lastSeen, gameId, finished }).from(saves);
    },
  };
}
