import type { ModeUsageRepository, UsageMetric } from '@ticktale/persistence';
import type { AdminGuestUsageQuery, AdminUsageResponse } from '@ticktale/protocol';
import { createGuestTracking } from './guest-usage.js';
import type { Logger } from '../../infrastructure/logger.js';

const dayKey = (at: number) => new Date(at + 8 * 3_600_000).toISOString().slice(0, 10);

export function createModeUsage(repository: ModeUsageRepository, now: () => number, logger: Logger) {
  const pending = new Set<Promise<void>>();
  const flush = () => Promise.all([...pending]);
  const tails = new Map<string, Promise<void>>();
  const tracking = createGuestTracking(repository, now, dayKey, (key, action) => {
    const task = (tails.get(key) ?? Promise.resolve()).then(action)
      .catch(error => logger.error('guest usage write failed', error))
      .finally(() => {
        if (tails.get(key) === task) tails.delete(key);
        pending.delete(task);
      });
    tails.set(key, task);
    pending.add(task);
  });
  async function dailyCounters(last: number, length: number) {
    const days: AdminUsageResponse['days'] = Array.from({ length }, (_, index) => ({
      day: dayKey(last - index * 86_400_000), guestSessions: 0, guestRooms: 0, guestJoins: 0, guestGames: 0,
      guestStories: 0, guestDeals: 0, accountVisits: 0, accountDeals: 0,
    }));
    for (const { day, metric, total } of await repository.since(days.at(-1)!.day)) {
      const row = days.find(entry => entry.day === day);
      if (row) row[metric] = total;
    }
    return days;
  }
  return {
    tracking, repository,
    // 统计写入不阻塞开局和登录，读取及关服时等待已提交的计数。
    record(metric: UsageMetric) {
      const task = repository.increment(dayKey(now()), metric)
        .catch(error => logger.error('mode usage write failed', error))
        .finally(() => pending.delete(task));
      pending.add(task);
    },
    async days() {
      await flush();
      return dailyCounters(now(), 7);
    },
    async readGuests(input: AdminGuestUsageQuery) {
      await flush();
      const time = now();
      const length = { today: 1, yesterday: 1, week: 7, month: 30 }[input.period ?? 'week'];
      const last = time - (input.period === 'yesterday' ? 86_400_000 : 0);
      const period = { first: dayKey(last - (length - 1) * 86_400_000), last: dayKey(last) };
      const [counters, report, visitors] = await Promise.all([
        dailyCounters(last, length), repository.report(period, time - 5 * 60_000),
        repository.visits({ ...period, mode: input.mode ?? 'live-storytelling', query: input.query,
          offset: input.offset, limit: input.limit }),
      ]);
      const empty = { sessions: 0, requests: 0, finished: 0, interrupted: 0 };
      const days = counters.map(({ day, guestGames, guestRooms, guestJoins, guestDeals }) => ({
        day, guestGames, guestRooms, guestJoins, guestDeals,
        ...(report.days[day] ?? { room: empty, 'live-storytelling': empty }),
      }));
      return { days, visitors, guests: { room: report.room, 'live-storytelling': report['live-storytelling'] } };
    },
    flush,
  };
}
