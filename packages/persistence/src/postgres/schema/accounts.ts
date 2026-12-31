import { DEFAULT_LOADING_ANIMATION, LOADING_ANIMATIONS, type AccountId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, boolean, check, pgTable, text, varchar } from 'drizzle-orm/pg-core';
import {
  assetNameLengthCondition, assetTimestampRangeCondition, assetVersionFormatCondition,
  nullableAssetDataUrlCondition, nullableAssetIdFormatCondition, nullableAssetTimestampRangeCondition,
} from './asset-constraints.js';
import { avatarFrames } from './avatar-frames.js';
import { bubbleThemes } from './bubble-themes.js';
import { cardBacks } from './card-backs.js';

/** 账号 id 是跨包词汇，不强绑 UUID 格式；唯一性仍由主键守住。 */
export const accounts = pgTable('accounts', {
  id: text('id').$type<AccountId>().primaryKey(),
  username: varchar('username', { length: 32 }).notNull().unique(),
  email: varchar('email', { length: 254 }).notNull().unique(),
  displayName: text('display_name').notNull(),
  avatar: text('avatar'),
  /** 头像内容摘要；写入时算一次，投影与读取直接比对，不再重复哈希。 */
  avatarVersion: varchar('avatar_version', { length: 16 }),
  /** 选中的头像框素材；素材删除时由外键置空，服务层另会显式清理。 */
  avatarFrameId: text('avatar_frame_id').references(() => avatarFrames.id, { onDelete: 'set null' }),
  /** 选中的聊天气泡主题；素材删除时由外键置空，服务层另会显式清理。 */
  bubbleThemeId: text('bubble_theme_id').references(() => bubbleThemes.id, { onDelete: 'set null' }),
  /** 选中的牌背素材；素材删除时由外键置空，服务层另会显式清理。 */
  cardBackId: text('card_back_id').references(() => cardBacks.id, { onDelete: 'set null' }),
  loadingAnimation: text('loading_animation', { enum: LOADING_ANIMATIONS }).notNull().default(DEFAULT_LOADING_ANIMATION),
  recordsVisibility: text('records_visibility', { enum: ['public', 'friends', 'private'] }).notNull().default('public'),
  /** 是否已完成首次新手教程；false 时登录后自动进入 #welcome。 */
  tutorialSeen: boolean('tutorial_seen').notNull().default(false),
  passwordHash: text('password_hash').notNull(),
  sessionEpoch: bigint('session_epoch', { mode: 'number' }).notNull().default(0),
  browserEpoch: bigint('browser_epoch', { mode: 'number' }).notNull().default(0),
  browserId: text('browser_id'),
  status: text('status', { enum: ['active', 'disabled'] }).notNull(),
  role: text('role', { enum: ['user', 'admin'] }).notNull().default('user'),
  createdAt: bigint('created_at', { mode: 'number' }).notNull(),
  /** 最近一次成功解析会话的时间；从未活跃为 null。 */
  lastActiveAt: bigint('last_active_at', { mode: 'number' }),
}, (table) => [
  check('accounts_session_epoch_safe', sql`${table.sessionEpoch} between 0 and 9007199254740991`),
  check('accounts_browser_epoch_safe', sql`${table.browserEpoch} between 0 and 9007199254740991`),
  check('accounts_browser_id_valid', sql`${table.browserId} is null or ${table.browserId} ~ '^[A-Za-z0-9_-]{16,128}$'`),
  check('accounts_id_nonempty', sql`length(${table.id}) > 0`),
  check('accounts_username_canonical', sql`${table.username} ~ '^[a-z][a-z0-9_]{2,31}$'`),
  check('accounts_email_canonical', sql`${table.email} = lower(${table.email}) and char_length(${table.email}) between 3 and 254`),
  check('accounts_display_name_length', assetNameLengthCondition(table.displayName)),
  check('accounts_avatar_format', nullableAssetDataUrlCondition(table.avatar, ['png', 'jpeg', 'gif', 'webp'])),
  // 两列必须同生同灭；显式判空，避免 CHECK 里的三值逻辑把 NULL 当作通过。
  check('accounts_avatar_version_format', sql`(${table.avatar} is null and ${table.avatarVersion} is null) or (${table.avatar} is not null and ${table.avatarVersion} is not null and ${assetVersionFormatCondition(table.avatarVersion)})`),
  check('accounts_avatar_frame_id_format', nullableAssetIdFormatCondition(table.avatarFrameId)),
  check('accounts_bubble_theme_id_format', nullableAssetIdFormatCondition(table.bubbleThemeId)),
  check('accounts_card_back_id_format', nullableAssetIdFormatCondition(table.cardBackId)),
  check('accounts_loading_animation_valid', sql`${table.loadingAnimation} in ('book', 'raven', 'moon', 'glass', 'rose', 'eye', 'watch', 'random')`),
  check('accounts_password_hash_nonempty', sql`length(${table.passwordHash}) > 0`),
  check('accounts_status_valid', sql`${table.status} in ('active', 'disabled')`),
  check('accounts_role_valid', sql`${table.role} in ('user', 'admin')`),
  check('accounts_records_visibility_valid', sql`${table.recordsVisibility} in ('public', 'friends', 'private')`),
  check('accounts_created_at_safe', assetTimestampRangeCondition(table.createdAt)),
  check('accounts_last_active_at_safe', nullableAssetTimestampRangeCondition(table.lastActiveAt)),
]);
