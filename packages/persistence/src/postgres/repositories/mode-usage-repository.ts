import { gte, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { ModeUsageRepository } from '../../mode-usage.js';
import { createPostgresGuestUsage } from './guest-usage-repository.js';
import * as schema from '../schema/index.js';

export function createPostgresModeUsageRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): ModeUsageRepository {
  const { modeUsage } = schema;
  return {
    ...createPostgresGuestUsage(database),
    async increment(day, metric) {
      await database.insert(modeUsage).values({ day, metric, total: 1 })
        .onConflictDoUpdate({ target: [modeUsage.day, modeUsage.metric], set: { total: sql`${modeUsage.total} + 1` } });
    },
    async since(firstDay) {
      return database.select().from(modeUsage).where(gte(modeUsage.day, firstDay));
    },
  };
}
