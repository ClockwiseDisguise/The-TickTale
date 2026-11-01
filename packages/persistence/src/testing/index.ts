import { createPgliteDatabase, migratePgliteDatabase } from '../pglite.js';
import type { PgliteSchemaDatabase } from '../pglite.js';

/** 每次创建独立的内存 PostgreSQL 实例；调用方负责在测试结束时关闭 client。 */
export async function createPgliteTestDatabase() {
  const { client, db } = createPgliteDatabase();
  try {
    await migratePgliteDatabase(db);
    return { client, db };
  } catch (error) {
    await client.close();
    throw error;
  }
}

export async function migratePgliteTestDatabase(db: PgliteSchemaDatabase): Promise<void> {
  await migratePgliteDatabase(db);
}
