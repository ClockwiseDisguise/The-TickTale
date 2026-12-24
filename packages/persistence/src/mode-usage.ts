import { createMemoryGuestUsage, type GuestUsageRepository } from './guest-usage.js';

/** 兼容原有自然日累计次数，匿名会话和对局摘要单独存放。 */
export type UsageMetric = 'guestSessions' | 'guestRooms' | 'guestJoins' | 'guestGames'
  | 'guestStories' | 'guestDeals' | 'accountVisits' | 'accountDeals' | 'untrackedDeals' | 'untrackedGames';
type Counter = { day: string; metric: UsageMetric; total: number };
export interface ModeUsageRepository extends GuestUsageRepository {
  increment(day: string, metric: UsageMetric): Promise<void>;
  since(firstDay: string): Promise<Counter[]>;
}

export function createInMemoryModeUsageRepository(): ModeUsageRepository {
  const rows = new Map<string, Counter>();
  return {
    ...createMemoryGuestUsage(),
    async increment(day, metric) {
      const key = day + metric;
      rows.set(key, { day, metric, total: (rows.get(key)?.total ?? 0) + 1 });
    },
    async since(firstDay) {
      return [...rows.values()].filter(row => row.day >= firstDay);
    },
  };
}
