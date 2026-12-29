import { bigint, index, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { accounts } from './accounts.js';

const user = () => text('user_id').notNull().references(() => accounts.id, { onDelete: 'cascade' });
export const feedback = pgTable('feedback', {
  id: text('id').primaryKey(),
  userId: user(),
  kind: text('kind', { enum: ['feature', 'bug', 'role'] }).notNull(),
  content: text('content').notNull(),
  status: text('status', { enum: ['pending', 'working', 'needsInfo', 'done', 'duplicate', 'declined'] }).notNull(),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
}, t => [index('feedback_user_status').on(t.userId, t.status), index('feedback_time').on(t.createdAt, t.id)]);

export const feedbackLikes = pgTable('feedback_likes', {
  feedbackId: text('feedback_id').notNull().references(() => feedback.id, { onDelete: 'cascade' }),
  userId: user(),
}, t => [primaryKey({ columns: [t.feedbackId, t.userId] })]);

export const feedbackBans = pgTable('feedback_bans', { userId: user().primaryKey() });
