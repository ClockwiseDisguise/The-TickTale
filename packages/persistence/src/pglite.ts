import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { migrationsFolder } from './postgres/migrate.js';
import * as schema from './postgres/schema/index.js';

/**
 * 进程内 WASM PostgreSQL：不依赖外部服务，SQL 与生产 PostgreSQL 完全一致。
 * dataDir 未设置时使用内存实例，关闭即丢弃；设置后写入本地目录，跨重启保留。
 */
export interface PgliteDatabaseOptions {
  readonly dataDir?: string;
}

export type PgliteSchemaDatabase = PgliteDatabase<typeof schema>;

export interface PgliteDatabaseHandle {
  readonly client: PGlite;
  readonly db: PgliteSchemaDatabase;
}

export function createPgliteDatabase({ dataDir }: PgliteDatabaseOptions = {}): PgliteDatabaseHandle {
  const client = dataDir ? new PGlite(dataDir) : new PGlite();
  return { client, db: drizzle(client, { schema }) };
}

export async function migratePgliteDatabase(db: PgliteSchemaDatabase): Promise<void> {
  await migrate(db, { migrationsFolder });
}
