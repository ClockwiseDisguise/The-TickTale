import { and, asc, between, count, countDistinct, desc, eq, gte, lt, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { ModeUsageRepository } from '../../mode-usage.js';
import { createPostgresGuestUsage } from './guest-usage-repository.js';
import * as schema from '../schema/index.js';

export function createPostgresModeUsageRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): ModeUsageRepository {
  const { modeUsage, usageNetworks: networks, usageKeys } = schema;
  const usage = createPostgresGuestUsage(database);
  return {
    ...usage,
    async networkKey(candidate) {
      await database.insert(usageKeys).values({ name: 'network', value: candidate }).onConflictDoNothing();
      const [row] = await database.select().from(usageKeys).where(eq(usageKeys.name, 'network'));
      return row!.value;
    },
    async recordNetwork(row) {
      await database.insert(networks).values(row).onConflictDoUpdate({
        target: [networks.day, networks.mode, networks.subject, networks.network],
        set: { at: sql`greatest(${networks.at}, excluded.at)` },
      });
    },
    async networks({ first, last, network, subject, limit, offset }) {
      const n = networks;
      const where = and(between(n.day, first, last), subject ? eq(n.subject, subject) : undefined,
        network ? eq(n.network, network) : undefined);
      const latest = database.select({ mode: n.mode, subject: n.subject, network: n.network, masked: n.masked,
        at: sql<number>`max(${n.at})`.mapWith(Number).as('last_action') }).from(n).where(where)
        .groupBy(n.mode, n.subject, n.network, n.masked).as('latest');
      const [[summary], items] = await Promise.all([
        database.select({ total: count(), distinct: countDistinct(latest.network),
          guests: sql<number>`count(distinct ${latest.subject}) filter(where ${latest.subject} like '#%')`.mapWith(Number),
          accounts: sql<number>`count(distinct ${latest.subject}) filter(where ${latest.subject} like '@%')`.mapWith(Number),
        }).from(latest),
        database.select().from(latest).orderBy(desc(latest.at), asc(latest.subject), asc(latest.network), asc(latest.mode))
          .limit(limit).offset(offset),
      ]);
      return { ...summary!, items };
    },
    async prune(before) {
      await usage.prune(before);
      await database.delete(networks).where(lt(networks.at, before));
    },
    async increment(day, metric) {
      await database.insert(modeUsage).values({ day, metric, total: 1 })
        .onConflictDoUpdate({ target: [modeUsage.day, modeUsage.metric], set: { total: sql`${modeUsage.total} + 1` } });
    },
    async since(firstDay) {
      return database.select().from(modeUsage).where(gte(modeUsage.day, firstDay));
    },
  };
}
