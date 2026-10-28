import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import type { PgliteDatabase } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { migrationsFolder } from '../postgres/migrate.js';
import * as schema from '../postgres/schema/index.js';

/** 每次创建独立的内存 PostgreSQL 实例；调用方负责在测试结束时关闭 client。 */
export async function createPgliteTestDatabase() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  try {
    await migratePgliteTestDatabase(db);
    return { client, db };
  } catch (error) {
    await client.close();
    throw error;
  }
}

export async function migratePgliteTestDatabase(db: PgliteDatabase<typeof schema>): Promise<void> {
  await migrate(db, { migrationsFolder });
}
