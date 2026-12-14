import type { AdmissionPluginStateRepository } from '@ticktale/accounts';
import { asc } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

/** pglite 复用同一份实现：两者同为 PgDatabase，SQL 与生产 PostgreSQL 完全一致。 */
export function createPostgresAdmissionPluginStateRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): AdmissionPluginStateRepository {
  const table = schema.admissionPluginStates;
  return {
    async list() {
      return database.select().from(table).orderBy(asc(table.pluginId));
    },
    async set(pluginId, enabled, updatedBy, now) {
      // upsert 而不是「先查再写」：并发切换同一插件仍只留一行，重复设置同一状态只刷新审计列。
      const values = { pluginId, disabledAt: enabled ? null : now, updatedAt: now, updatedBy };
      const rows = await database.insert(table).values(values)
        .onConflictDoUpdate({
          target: table.pluginId,
          set: { disabledAt: values.disabledAt, updatedAt: now, updatedBy },
        })
        .returning();
      const row = rows[0];
      // ON CONFLICT DO UPDATE ... RETURNING 必然回一行；缺失只可能是驱动或迁移异常，不能悄悄返回未落库的状态。
      if (!row) throw new Error(`admission plugin state for ${pluginId} was not persisted`);
      return row;
    },
  };
}
