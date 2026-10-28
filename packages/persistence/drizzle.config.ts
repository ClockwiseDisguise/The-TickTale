import { defineConfig } from 'drizzle-kit';

/** 生成迁移无需连接数据库；连接凭据只在部署宿主中提供。 */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/postgres/schema/index.ts',
  out: './migrations',
});
