import type { GameArchiveRepository, GameArchiveSummary, GameArchiveCursor, GameInterruptionReason } from '@ticktale/accounts';
import { compareRecordIds } from './records-page.js';

export type GuestMode = 'room' | 'live-storytelling';
type Period = { first: string; last: string };
export interface GuestVisit {
  code: string;
  mode: GuestMode;
  createdAt: number;
  lastSeen: number;
  lastActionAt?: number | null;
  closed: 'exit' | 'expired' | 'restart' | null;
  roomId: string | null;
  scriptName: string | null;
  seatCount: number | null;
  phase: string | null;
  gameId: string | null;
}
type VisitQuery = Period & { mode: GuestMode; query?: string; operated?: boolean; offset: number; limit: number; hideBefore: number };
type LatestGame = Pick<GameArchiveSummary, 'gameId' | 'roomId' | 'deal' | 'status' | 'progress' | 'interruptionReason'>;

export function visitorRow(visit: GuestVisit, game?: LatestGame | null) {
  // 重新准备或退出后仍能从原编号打开最近一局。剧本、人数和进度必须属于同一局。
  const { code, mode, createdAt, lastActionAt } = visit;
  return {
    code, mode, createdAt, lastActionAt: lastActionAt ?? null,
    roomId: game ? game.roomId : visit.roomId,
    scriptName: game?.deal?.scriptName ?? visit.scriptName,
    seatCount: game?.deal?.seatCount ?? visit.seatCount,
    phase: game ? game.progress ?? (game.gameId === visit.gameId ? visit.phase : null) : visit.phase,
    gameId: game?.gameId ?? null, status: game?.status ?? null,
    ...(game?.interruptionReason && { interruptionReason: game.interruptionReason }),
  };
}

const counts = () => ({ operated: 0, sessions: 0, starts: 0, running: 0, finished: 0, interrupted: 0 });
export const dayTotals = () => ({ room: counts(), 'live-storytelling': counts() });
const modeTotals = () => ({ ...counts(), active: 0, interruptions: {} as Partial<Record<GameInterruptionReason | 'unknown', number>> });
export const guestTotals = () => ({
  room: modeTotals(), 'live-storytelling': modeTotals(),
  days: {} as Record<string, ReturnType<typeof dayTotals>>,
});
export function addGameCounts(result: ReturnType<typeof guestTotals>, day: string, mode: GuestMode,
  status: GameArchiveSummary['status'], n: number, reason?: GameInterruptionReason | null) {
  const daily = (result.days[day] ??= dayTotals())[mode];
  daily.starts += n;
  daily[status] += n;
  result[mode].starts += n;
  result[mode][status] += n;
  if (status === 'interrupted') {
    const totals = result[mode].interruptions;
    const key = reason ?? 'unknown';
    totals[key] = (totals[key] ?? 0) + n;
  }
}

export interface GuestUsageRepository {
  /** day 标记编号创建日，actionDay 标记实际操作日。重复写入同一编号和日期不累加。 */
  saveVisit(visit: GuestVisit, day?: string, actionDay?: string): Promise<void>;
  readVisit(code: string): Promise<GuestVisit | undefined>;
  visits(input: VisitQuery): Promise<{ total: number; items: ReturnType<typeof visitorRow>[] }>;
  report(period: Period, activeSince: number): Promise<ReturnType<typeof guestTotals>>;
  recover(protectedCodes?: readonly string[]): Promise<void>;
  prune(before: number): Promise<void>;
}

export function createMemoryGuestUsage(archive: GameArchiveRepository): GuestUsageRepository {
  const visits = new Map<string, GuestVisit>();
  const entries = new Map<string, Map<string, boolean>>();
  const within = (day: string, period: Period) => day >= period.first && day <= period.last;
  async function* games() {
    let after: GameArchiveCursor | undefined;
    do {
      const page = await archive.list({ kind: 'admin' }, { limit: 100, identity: 'with-guests', after });
      yield* page.items;
      after = page.nextCursor ?? undefined;
    } while (after);
  }
  return {
    async readVisit(code) {
      const visit = visits.get(code);
      return visit && { ...visit };
    },
    async saveVisit(visit, day, actionDay) {
      visits.set(visit.code, { ...visits.get(visit.code), ...visit });
      if (!day && !actionDay) return;
      let days = entries.get(visit.code);
      if (!days) entries.set(visit.code, days = new Map());
      if (day && !days.has(day)) days.set(day, false);
      if (actionDay) days.set(actionDay, true);
    },
    async visits(input) {
      const latest = new Map<string, LatestGame>();
      for await (const game of games()) {
        for (const code of game.deal!.guest!.codes) if (!latest.has(code)) latest.set(code, game);
      }
      const needle = input.query?.toLowerCase();
      const rows = [...visits.values()].filter(row => row.mode === input.mode
        && (latest.has(row.code) || (!row.closed && (row.lastActionAt ?? row.createdAt) > input.hideBefore))
        && [...entries.get(row.code) ?? []].some(([day, acted]) => within(day, input) && (!input.operated || acted)))
        .map(row => visitorRow(row, latest.get(row.code)))
        .filter(row => !needle || [row.code, row.roomId, row.scriptName].some(field => field?.toLowerCase().includes(needle)))
        .sort((a, b) => (b.lastActionAt ?? b.createdAt) - (a.lastActionAt ?? a.createdAt) || compareRecordIds(b.code, a.code));
      return { total: rows.length, items: rows.slice(input.offset, input.offset + input.limit) };
    },
    async report(period, activeSince) {
      const result = guestTotals();
      for (const { code, mode, closed, lastActionAt } of visits.values()) {
        if (!closed && lastActionAt != null && lastActionAt >= activeSince) result[mode].active++;
        let included = false, operated = false;
        for (const [day, acted] of entries.get(code) ?? []) {
          if (!within(day, period)) continue;
          const daily = (result.days[day] ??= dayTotals())[mode];
          daily.sessions++;
          if (acted) { daily.operated++; operated = true; }
          included = true;
        }
        if (included) result[mode].sessions++;
        if (operated) result[mode].operated++;
      }
      for await (const { source, status, startedAt, interruptionReason } of games()) {
        if (startedAt === null || (source !== 'room' && source !== 'live-storytelling')) continue;
        const day = new Date(startedAt + 8 * 3_600_000).toISOString().slice(0, 10);
        if (within(day, period)) addGameCounts(result, day, source, status, 1, interruptionReason);
      }
      return result;
    },
    async recover(protectedCodes) {
      const skip = new Set(protectedCodes);
      for (const row of visits.values()) if (!row.closed && !skip.has(row.code)) row.closed = 'restart';
    },
    async prune(before) {
      for (const row of visits.values()) if (row.closed && row.lastSeen < before) { visits.delete(row.code); entries.delete(row.code); }
    },
  };
}
