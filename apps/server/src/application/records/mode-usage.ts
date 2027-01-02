import type { ModeUsageRepository, UsageMetric } from '@ticktale/persistence';
import { HttpError } from '../../interfaces/http/errors.js';
import type { AdminGuestUsageQuery, AdminUsageResponse } from '@ticktale/protocol';
import { createGuestTracking } from './guest-usage.js';
import { safeFailure, type Logger } from '../../infrastructure/logger.js';

const dayKey = (at: number) => new Date(at + 8 * 3_600_000).toISOString().slice(0, 10);
const dayMs = 86_400_000;
export function windowFor(time: number, period: NonNullable<AdminGuestUsageQuery['period']>) {
  const length = { today: 1, yesterday: 1, week: 7, month: 30 }[period];
  const last = time - (period === 'yesterday' ? dayMs : 0);
  const until = Date.parse(dayKey(last) + 'T00:00:00+08:00') + dayMs;
  return { length, last, until, from: until - length * dayMs };
}

export function dateRange(q: Pick<AdminGuestUsageQuery, 'fromDate' | 'toDate' | 'period'>, now: number) {
  if (!q.fromDate && !q.toDate) return q.period ? windowFor(now, q.period) : undefined;
  const from = Date.parse(q.fromDate + 'T00:00:00+08:00');
  const until = Date.parse(q.toDate + 'T00:00:00+08:00') + dayMs;
  if (q.period || !q.fromDate || !q.toDate || !Number.isFinite(from + until) || until <= from || until - from > 90 * dayMs) {
    throw new HttpError(400, 'invalid-request', 'invalid date range');
  }
  return { from, until, last: until - 1, length: (until - from) / dayMs };
}

export function createModeUsage(repository: ModeUsageRepository, now: () => number, logger: Logger) {
  const pending = new Set<Promise<void>>();
  const flush = () => Promise.all([...pending]);
  const tails = new Map<string, Promise<void>>();
  const tracking = createGuestTracking(repository, now, dayKey, (key, action) => {
    const task = (tails.get(key) ?? Promise.resolve()).then(action)
      .catch(error => logger.error('guest usage write failed', safeFailure(error)))
      .finally(() => {
        if (tails.get(key) === task) tails.delete(key);
        pending.delete(task);
      });
    tails.set(key, task);
    pending.add(task);
  });
  async function dailyCounters(last: number, length: number) {
    const days = Array.from({ length }, (_, index) => ({
      day: dayKey(last - index * dayMs), guestRooms: 0, guestJoins: 0,
      accountVisits: 0, accountDeals: 0,
      storyResumed: 0, storyMissing: 0, storyRestoreFailed: 0,
    }));
    for (const { day, metric, total } of await repository.since(days.at(-1)!.day)) {
      const row = days.find(entry => entry.day === day);
      if (row && (metric === 'guestRooms' || metric === 'guestJoins' || metric === 'accountVisits'
        || metric === 'accountDeals'
        || metric === 'storyResumed' || metric === 'storyMissing' || metric === 'storyRestoreFailed')) row[metric] = total;
    }
    return days;
  }
  return {
    tracking, repository,
    // 统计写入不阻塞开局和登录，读取及关服时等待已提交的计数。
    record(metric: Extract<UsageMetric, 'guestRooms' | 'guestJoins' | 'accountVisits' | 'accountDeals'
      | 'storyResumed' | 'storyMissing' | 'storyRestoreFailed'>) {
      const task = repository.increment(dayKey(now()), metric)
        .catch(error => logger.error('mode usage write failed', safeFailure(error)))
        .finally(() => pending.delete(task));
      pending.add(task);
    },
    async days(): Promise<AdminUsageResponse['days']> {
      await flush();
      const time = now();
      const [days, report] = await Promise.all([dailyCounters(time, 7),
        repository.report({ first: dayKey(time - 6 * dayMs), last: dayKey(time) }, time - 300_000)]);
      return days.map(({ day, guestRooms, guestJoins, accountVisits, accountDeals }) => {
        const row = report.days[day];
        return { day, guestRooms, guestJoins, accountVisits, accountDeals,
          guestSessions: row?.room.sessions ?? 0, guestStories: row?.['live-storytelling'].sessions ?? 0,
          guestGames: row?.room.starts ?? 0, guestDeals: row?.['live-storytelling'].starts ?? 0 };
      });
    },
    async accountVisits(first: string, last: string) {
      await flush();
      const rows = await repository.since(first);
      return rows.reduce((sum, row) => sum + (row.metric === 'accountVisits' && row.day <= last ? row.total : 0), 0);
    },
    async readGuests(input: AdminGuestUsageQuery) {
      await flush();
      const time = now();
      const { length, last } = dateRange(input, time) ?? windowFor(time, 'week');
      const period = { first: dayKey(last - (length - 1) * dayMs), last: dayKey(last) };
      const [counters, report, visitors] = await Promise.all([
        dailyCounters(last, length), repository.report(period, time - 5 * 60_000),
        repository.visits({ ...period, hideBefore: time - 3_600_000, mode: input.mode ?? 'live-storytelling', query: input.query,
          offset: input.offset, limit: input.limit }),
      ]);
      const empty = { sessions: 0, requests: 0, starts: 0, running: 0, finished: 0, interrupted: 0 };
      const days = counters.map(({ day, guestRooms, guestJoins }) => {
        const counts = report.days[day] ?? { room: empty, 'live-storytelling': empty };
        const online = counts.room.starts, offline = counts['live-storytelling'].starts;
        return { day, guestRooms, guestJoins, guestGames: online, guestDeals: offline, ...counts };
      });
      const storyRecovery = { resumed: 0, missing: 0, failed: 0 };
      for (const row of counters) {
        storyRecovery.resumed += row.storyResumed;
        storyRecovery.missing += row.storyMissing;
        storyRecovery.failed += row.storyRestoreFailed;
      }
      return { days, visitors, storyRecovery, guests: { room: report.room, 'live-storytelling': report['live-storytelling'] } };
    },
    flush,
  };
}
