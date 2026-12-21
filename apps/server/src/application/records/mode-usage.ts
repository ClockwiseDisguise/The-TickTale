import type { ModeUsageRepository, UsageMetric } from '@ticktale/persistence';
import type { AdminUsageResponse } from '@ticktale/protocol';
import type { Logger } from '../../infrastructure/logger.js';

const dayKey = (at: number) => new Date(at + 8 * 3_600_000).toISOString().slice(0, 10);

export function createModeUsage(repository: ModeUsageRepository, now: () => number, logger: Logger) {
  const pending = new Set<Promise<void>>();
  const flush = () => Promise.all([...pending]);
  return {
    // 统计写入不阻塞开局和登录，读取及关服时等待已提交的计数。
    record(metric: UsageMetric) {
      const task = repository.increment(dayKey(now()), metric)
        .catch(error => logger.error('mode usage write failed', error))
        .finally(() => pending.delete(task));
      pending.add(task);
    },
    async days() {
      await flush();
      const time = now();
      const days: AdminUsageResponse['days'] = Array.from({ length: 7 }, (_, index) => ({
        day: dayKey(time - index * 86_400_000), guestSessions: 0, guestRooms: 0, guestJoins: 0, guestGames: 0,
        guestStories: 0, guestDeals: 0, accountVisits: 0, accountDeals: 0,
      }));
      for (const { day, metric, total } of await repository.since(days.at(-1)!.day)) {
        const row = days.find(entry => entry.day === day);
        if (row) row[metric] = total;
      }
      return days;
    },
    flush,
  };
}
