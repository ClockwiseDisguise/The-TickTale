import type { AccountId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, text } from 'drizzle-orm/pg-core';

/**
 * 管理员对已装配准入插件的显式启停。没有行即启用，所以只有后台操作才会落行；
 * 禁用后保留行而不是删除，重新启用只清空 disabled_at，审计列才不会被抹掉。
 */
export const admissionPluginStates = pgTable('admission_plugin_states', {
  pluginId: text('plugin_id').primaryKey(),
  /** 非空即禁用；重新启用时写回 NULL。 */
  disabledAt: bigint('disabled_at', { mode: 'number' }),
  updatedAt: bigint('updated_at', { mode: 'number' }).notNull(),
  /** 仅审计：账号没有物理删除，外键只会拦住历史状态行。 */
  updatedBy: text('updated_by').$type<AccountId>(),
}, (table) => [
  check('admission_plugin_states_plugin_id_format', sql`${table.pluginId} ~ '^[a-z0-9][a-z0-9-]{1,63}$'`),
  // CHECK 在结果为 NULL 时视为通过，所以可空列必须显式排除 NULL。
  check(
    'admission_plugin_states_disabled_at_safe',
    sql`${table.disabledAt} is null or ${table.disabledAt} between 0 and 9007199254740991`,
  ),
  check('admission_plugin_states_updated_at_safe', sql`${table.updatedAt} between 0 and 9007199254740991`),
]);
