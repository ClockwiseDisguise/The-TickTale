import { createInMemoryGameArchiveRepository } from './memory/game-archive-repository.js';
import { createMemoryGuestUsage, type GuestMode, type GuestUsageRepository } from './guest-usage.js';

/** 保留历史自然日累计值，开局和结果从对局档案统计。 */
export type UsageMetric = 'guestSessions' | 'guestRooms' | 'guestJoins' | 'guestGames'
  | 'guestStories' | 'guestDeals' | 'accountDeals'
  | 'storyResumed' | 'storyMissing' | 'storyRestoreFailed';
type Counter = { day: string; metric: UsageMetric; total: number };
/** 只保存脱敏显示值和带密钥的网络标识。主体为 #游客编号或 @账号。 */
type NetworkEntry = { mode: GuestMode; subject: string; network: string; masked: string; at: number };
type NetworkQuery = {
  first: string; last: string; subject?: string; network?: string; limit: number; offset: number;
};
export interface ModeUsageRepository extends GuestUsageRepository {
  networkKey(candidate: string): Promise<string>;
  recordNetwork(row: NetworkEntry & { day: string }): Promise<void>;
  networks(input: NetworkQuery): Promise<{
    total: number; distinct: number; guests: number; accounts: number; items: NetworkEntry[];
  }>;
  increment(day: string, metric: UsageMetric): Promise<void>;
  since(firstDay: string): Promise<Counter[]>;
}

export function createInMemoryModeUsageRepository(archive = createInMemoryGameArchiveRepository()): ModeUsageRepository {
  const rows = new Map<string, Counter>();
  const usage = createMemoryGuestUsage(archive);
  const samples = new Map<string, NetworkEntry & { day: string }>();
  let secret: string | undefined;
  return {
    ...usage,
    async networkKey(candidate) { return secret ??= candidate; },
    async recordNetwork(row) {
      const key = [row.day, row.mode, row.subject, row.network].join('/');
      if ((samples.get(key)?.at ?? -1) < row.at) samples.set(key, { ...row });
    },
    async networks({ first, last, subject, network, offset, limit }) {
      const latest = new Map<string, NetworkEntry>();
      const ips = new Set<string>(), guests = new Set<string>(), accounts = new Set<string>();
      for (const { day, ...row } of samples.values()) {
        if (day < first || day > last || subject && row.subject !== subject || network && row.network !== network) continue;
        ips.add(row.network);
        (row.subject.startsWith('#') ? guests : accounts).add(row.subject);
        const key = [row.mode, row.subject, row.network].join('/');
        if ((latest.get(key)?.at ?? -1) < row.at) latest.set(key, row);
      }
      const items = [...latest.values()].sort((a,b) => b.at - a.at || a.subject.localeCompare(b.subject)
        || a.network.localeCompare(b.network) || a.mode.localeCompare(b.mode));
      return { distinct: ips.size, guests: guests.size, accounts: accounts.size, total: items.length,
        items: items.slice(offset, offset + limit) };
    },
    async prune(before) {
      await usage.prune(before);
      for (const [key, row] of samples) if (row.at < before) samples.delete(key);
    },
    async increment(day, metric) {
      const key = day + metric;
      rows.set(key, { day, metric, total: (rows.get(key)?.total ?? 0) + 1 });
    },
    async since(firstDay) {
      return [...rows.values()].filter(row => row.day >= firstDay);
    },
  };
}
