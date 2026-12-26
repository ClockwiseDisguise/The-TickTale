import { createInMemoryGameArchiveRepository } from './memory/game-archive-repository.js';
import { createMemoryGuestUsage, type GuestUsageRepository } from './guest-usage.js';

/** 保留历史自然日累计值，开局和结果从对局档案统计。 */
export type UsageMetric = 'guestSessions' | 'guestRooms' | 'guestJoins' | 'guestGames'
  | 'guestStories' | 'guestDeals' | 'accountVisits' | 'accountDeals' | 'untrackedDeals' | 'untrackedGames'
  | 'storyResumed' | 'storyMissing' | 'storyRestoreFailed';
type Counter = { day: string; metric: UsageMetric; total: number };
export interface ModeUsageRepository extends GuestUsageRepository {
  increment(day: string, metric: UsageMetric): Promise<void>;
  since(firstDay: string): Promise<Counter[]>;
}

export function createInMemoryModeUsageRepository(archive = createInMemoryGameArchiveRepository()): ModeUsageRepository {
  const rows = new Map<string, Counter>();
  return {
    ...createMemoryGuestUsage(archive),
    async increment(day, metric) {
      const key = day + metric;
      rows.set(key, { day, metric, total: (rows.get(key)?.total ?? 0) + 1 });
    },
    async since(firstDay) {
      return [...rows.values()].filter(row => row.day >= firstDay);
    },
  };
}
