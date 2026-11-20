import { z } from 'zod';
import {
  JOURNAL_HISTORY_PAGE_BYTES, JOURNAL_HISTORY_PAGE_SIZE, journalEntryBytes, journalEntrySchema,
} from '@ticktale/core';
import { identifierSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';

export const gameAlignmentSchema = z.enum(['good', 'evil']);

/** 对局计数；胜率由消费方按 wins / games 自行换算，接口只保证原始计数一致。 */
export const gameStatsCountSchema = z.strictObject({
  games: z.number().int().nonnegative(),
  wins: z.number().int().nonnegative(),
});

export const roleStatsSchema = gameStatsCountSchema.extend({
  role: z.string().min(1).max(128),
});

export const accountStatsSchema = z.strictObject({
  total: gameStatsCountSchema,
  byAlignment: z.strictObject({
    good: gameStatsCountSchema,
    evil: gameStatsCountSchema,
  }),
  byRole: z.array(roleStatsSchema),
});

/** 对局回顾的账号视角；不含其他玩家的私密日志或能力信息。 */
export const gameHistoryEntrySchema = z.strictObject({
  gameId: identifierSchema,
  role: z.string().min(1).max(128),
  alignment: gameAlignmentSchema,
  won: z.boolean(),
  endedAt: timestampSchema,
  favorited: z.boolean(),
});

/** 数组长度由写入侧保证（最近窗口、收藏上限）；读取不因超限数据而校验失败。 */
export const accountGamesResponseSchema = z.strictObject({
  recent: z.array(gameHistoryEntrySchema),
  favorites: z.array(gameHistoryEntrySchema),
});

/** 终局详情的一名参与者；昵称是入房时的快照（终局写入），不含账号 id 或局内私密日志。 */
export const gameDetailPlayerSchema = z.strictObject({
  seat: z.number().int().positive(),
  displayName: visibleTextSchema(24),
  role: z.string().min(1).max(128),
  alignment: gameAlignmentSchema,
  won: z.boolean(),
  alive: z.boolean(),
});

/** 对局详情按座位升序返回；目标账号必须仍保留该局引用才可读取。 */
export const gameDetailSchema = z.strictObject({
  gameId: identifierSchema,
  winner: gameAlignmentSchema,
  endedAt: timestampSchema,
  players: z.array(gameDetailPlayerSchema),
});

/** 对局回放的完整真相日志按 seq 游标分页；游标取上一页最后一条的 seq。 */
export const gameJournalPageSchema = z.strictObject({
  gameId: identifierSchema,
  entries: z.array(journalEntrySchema).max(JOURNAL_HISTORY_PAGE_SIZE),
  hasMore: z.boolean(),
}).refine(page => page.entries.every((entry, index) => index === 0 || page.entries[index - 1]!.seq < entry.seq),
  'journal entries must ascend by seq')
  .refine(page => page.entries.reduce((total, entry) => total + journalEntryBytes(entry), 0) <= JOURNAL_HISTORY_PAGE_BYTES,
    'journal page exceeds byte budget');

export const gameFavoriteResponseSchema = z.strictObject({ ok: z.literal(true) });

export type GameAlignmentDto = z.infer<typeof gameAlignmentSchema>;
export type GameStatsCountDto = z.infer<typeof gameStatsCountSchema>;
export type RoleStatsDto = z.infer<typeof roleStatsSchema>;
export type AccountStatsDto = z.infer<typeof accountStatsSchema>;
export type GameHistoryEntryDto = z.infer<typeof gameHistoryEntrySchema>;
export type AccountGamesResponseDto = z.infer<typeof accountGamesResponseSchema>;
export type GameDetailPlayerDto = z.infer<typeof gameDetailPlayerSchema>;
export type GameDetailDto = z.infer<typeof gameDetailSchema>;
export type GameJournalPageDto = z.infer<typeof gameJournalPageSchema>;
