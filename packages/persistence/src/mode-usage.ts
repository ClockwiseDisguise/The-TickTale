/** 只保留自然日和累计次数，不存游客标识、令牌或对局内容。 */
export type UsageMetric = 'guestSessions' | 'guestRooms' | 'guestJoins' | 'guestGames'
  | 'guestStories' | 'guestDeals' | 'accountVisits' | 'accountDeals';
type Counter = { day: string; metric: UsageMetric; total: number };
export interface ModeUsageRepository {
  increment(day: string, metric: UsageMetric): Promise<void>;
  since(firstDay: string): Promise<Counter[]>;
}

export function createInMemoryModeUsageRepository(): ModeUsageRepository {
  const rows = new Map<string, Counter>();
  return {
    async increment(day, metric) {
      const key = day + metric;
      rows.set(key, { day, metric, total: (rows.get(key)?.total ?? 0) + 1 });
    },
    async since(firstDay) {
      return [...rows.values()].filter(row => row.day >= firstDay);
    },
  };
}
