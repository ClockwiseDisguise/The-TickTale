import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { PostgresDatabase } from './client.js';

/** 相对模块定位，不能依赖宿主启动目录；SQL 与迁移元数据需一起随包交付。 */
export const migrationsFolder = fileURLToPath(new URL('../../migrations/', import.meta.url));

/** 显式部署步骤；不在每个请求或仓库构造时隐式执行。 */
export async function migratePostgresDatabase(database: PostgresDatabase): Promise<void> {
  await migrate(database, { migrationsFolder });
}
