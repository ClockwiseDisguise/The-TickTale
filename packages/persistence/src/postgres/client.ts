import { drizzle } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import * as schema from './schema/index.js';

/** 宿主提供并关闭连接池；建适配器不会自行连库、迁移或读取环境变量。 */
export function createPostgresDatabase(pool: Pool) {
  return drizzle(pool, { schema });
}

export type PostgresDatabase = ReturnType<typeof createPostgresDatabase>;
