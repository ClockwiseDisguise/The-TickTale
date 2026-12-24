import type { ModeUsageRepository, UsageMetric } from '@ticktale/persistence';
import type { AdminActivityQuery, AdminActivityResponse, AdminGuestUsageQuery, AdminUsageResponse } from '@ticktale/protocol';
import { createGuestTracking } from './guest-usage.js';
import type { Logger } from '../../infrastructure/logger.js';

const dayKey = (at: number) => new Date(at + 8 * 3_600_000).toISOString().slice(0, 10);
const dayMs = 86_400_000;
function windowFor(time: number, period: NonNullable<AdminGuestUsageQuery['period']>) {
  const length = { today: 1, yesterday: 1, week: 7, month: 30 }[period];
  const last = time - (period === 'yesterday' ? dayMs : 0);
  const until = Date.parse(dayKey(last) + 'T00:00:00+08:00') + dayMs;
  return { length, last, until, from: until - length * dayMs };
}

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
    const days = Array.from({ length }, (_, index) => ({
      day: dayKey(last - index * dayMs), guestRooms: 0, guestJoins: 0, untrackedGames: 0, untrackedDeals: 0,
      accountVisits: 0, accountDeals: 0,
    }));
    for (const { day, metric, total } of await repository.since(days.at(-1)!.day)) {
      const row = days.find(entry => entry.day === day);
      if (row && (metric === 'guestRooms' || metric === 'guestJoins' || metric === 'accountVisits'
        || metric === 'accountDeals' || metric === 'untrackedDeals' || metric === 'untrackedGames')) row[metric] = total;
    }
    return days;
  }
  return {
    tracking, repository,
    // 统计写入不阻塞开局和登录，读取及关服时等待已提交的计数。
    record(metric: Extract<UsageMetric, 'guestRooms' | 'guestJoins' | 'accountVisits' | 'accountDeals'>) {
      const task = repository.increment(dayKey(now()), metric)
        .catch(error => logger.error('mode usage write failed', error))
        .finally(() => pending.delete(task));
      pending.add(task);
    },
    async readHistory(input: AdminActivityQuery): Promise<AdminActivityResponse> {
      await flush();
      const { mode, code, roomId, offset, limit, spaceId, gameId } = input;
      const range = input.period && windowFor(now(), input.period);
      if (input.view === 'games') {
        // 钻取与汇总都按开局日和同一条对局记录查询。旧摘要不伪造实例或事件。
        const rows = await repository.games({ source: mode, code, roomId, status: input.status, offset, limit: limit + 1,
          ...(range && { first: dayKey(range.from), last: dayKey(range.last) }) });
        return { total: null, more: rows.length > limit, items: rows.slice(0, limit).map((game, i) => ({
          id: offset + i, at: game.startedAt, mode: game.source, gameId: game.gameId, roomId: game.roomId,
          spaceId: null, title: game.scriptName, seatCount: game.seatCount, codes: game.codes, kind: 'game', actor: null,
          phase: { running: '进行中', finished: '已完成', interrupted: '已中断' }[game.status],
          label: game.winner === 'good' ? '善良获胜' : game.winner === 'evil' ? '邪恶获胜' : '已发牌',
        })) };
      }
      const page = await repository.history({ spaces: input.view === 'spaces', mode, code, roomId, spaceId, gameId,
        guestsOnly: input.guestsOnly === 'true', offset, limit, from: range?.from, until: range?.until });
      return { ...page, more: offset + page.items.length < page.total };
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
    async readGuests(input: AdminGuestUsageQuery) {
      await flush();
      const time = now();
      const { length, last } = windowFor(time, input.period ?? 'week');
      const period = { first: dayKey(last - (length - 1) * dayMs), last: dayKey(last) };
      const [counters, report, visitors] = await Promise.all([
        dailyCounters(last, length), repository.report(period, time - 5 * 60_000),
        repository.visits({ ...period, mode: input.mode ?? 'live-storytelling', query: input.query,
          offset: input.offset, limit: input.limit }),
      ]);
      const empty = { sessions: 0, requests: 0, starts: 0, running: 0, finished: 0, interrupted: 0 };
      const days = counters.map(({ day, untrackedGames, guestRooms, guestJoins, untrackedDeals }) => {
        const counts = report.days[day] ?? { room: empty, 'live-storytelling': empty };
        const online = counts.room.starts, offline = counts['live-storytelling'].starts;
        return { day, guestRooms, guestJoins, guestGames: online, guestDeals: offline, ...counts, untrackedGames, untrackedDeals };
      });
      return { days, visitors, guests: { room: report.room, 'live-storytelling': report['live-storytelling'] } };
    },
    flush,
  };
}
