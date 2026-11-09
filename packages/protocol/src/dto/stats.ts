import { z } from 'zod';
import { identifierSchema, timestampSchema } from '../schemas/common.js';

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

export const gameFavoriteResponseSchema = z.strictObject({ ok: z.literal(true) });

export type GameAlignmentDto = z.infer<typeof gameAlignmentSchema>;
export type GameStatsCountDto = z.infer<typeof gameStatsCountSchema>;
export type RoleStatsDto = z.infer<typeof roleStatsSchema>;
export type AccountStatsDto = z.infer<typeof accountStatsSchema>;
export type GameHistoryEntryDto = z.infer<typeof gameHistoryEntrySchema>;
export type AccountGamesResponseDto = z.infer<typeof accountGamesResponseSchema>;
