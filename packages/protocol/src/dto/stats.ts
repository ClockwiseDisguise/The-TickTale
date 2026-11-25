import { z } from 'zod';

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

export const gameFavoriteResponseSchema = z.strictObject({ ok: z.literal(true) });

export type GameAlignmentDto = z.infer<typeof gameAlignmentSchema>;
export type GameStatsCountDto = z.infer<typeof gameStatsCountSchema>;
export type RoleStatsDto = z.infer<typeof roleStatsSchema>;
export type AccountStatsDto = z.infer<typeof accountStatsSchema>;
