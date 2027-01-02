import { z } from 'zod';
import type { analyticsQuerySchema, GameRecordListQuery } from './game-records.js';

const count = z.number().int().nonnegative();
const progress = z.strictObject({
  total: count, day: count, deep: count, openThree: count, finished: count, running: count, interrupted: count,
});
const totals = progress.extend({
  nominated: count, finalThree: count, settledLong: count, people: count,
  medianMinutes: count.nullable(), measured: count, voiceGames: count, voiceMembers: count,
});
const distribution = z.array(progress.extend({ name: z.string() }));
export const analyticsResponseSchema = totals.extend({
  accountVisits: count.optional(),
  fromDate: z.iso.date(), toDate: z.iso.date(), computedAt: count,
  previous: totals, guestPeople: count, accountPeople: count,
  identities: z.strictObject({ account: count, guest: count, mixed: count }),
  modes: distribution, days: distribution, byIdentity: distribution, seats: distribution,
  stages: distribution, spans: distribution, activities: distribution,
  scripts: distribution, roles: distribution, interruptions: distribution,
  frequencies: z.array(count), voicedSample: count, noScript: count,
});
export type AdminAnalytics = z.infer<typeof analyticsResponseSchema>;
export type AnalyticsGroup = AdminAnalytics['days'][number];
export type AnalyticsQuery = z.infer<typeof analyticsQuerySchema>;
export type AnalyticsFilter = Pick<GameRecordListQuery,
  'activity' | 'seats' | 'script' | 'role' | 'minDay' | 'alive' | 'stage' | 'span' | 'dealt'>;
