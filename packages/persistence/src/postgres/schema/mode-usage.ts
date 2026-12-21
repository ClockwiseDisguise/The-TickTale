import { bigint, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import type { UsageMetric } from '../../mode-usage.js';

export const modeUsage = pgTable('mode_usage', {
  day: text('day').notNull(),
  metric: text('metric').$type<UsageMetric>().notNull(),
  total: bigint('total', { mode: 'number' }).notNull(),
}, table => [primaryKey({ columns: [table.day, table.metric] })]);
