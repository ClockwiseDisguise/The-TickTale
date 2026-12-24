import type { GameArchiveListQuery, GameArchiveRoster } from '@ticktale/accounts';
import { compareRecordIds } from './records-page.js';

export type GuestMode = 'room' | 'live-storytelling';
type Period = { first: string; last: string };
export interface GuestVisit {
  code: string;
  mode: GuestMode;
  createdAt: number;
  lastSeen: number;
  lastActionAt?: number | null;
  lastAction?: string | null;
  closed: 'exit' | 'expired' | 'restart' | null;
  roomId: string | null;
  scriptName: string | null;
  seatCount: number | null;
  phase: string | null;
  gameId: string | null;
}
export interface GuestGame {
  gameId: string;
  day: string;
  source: GuestMode;
  identity: 'guest' | 'mixed';
  codes: string[];
  title: string;
  roomId: string | null;
  scriptName: string;
  seatCount: number;
  starterDisplayName: string;
  roster: GameArchiveRoster;
  storytellerType: 'human' | 'ai';
  startedAt: number;
  endedAt: number | null;
  status: 'running' | 'finished' | 'interrupted';
  winner: 'good' | 'evil' | null;
}
export type GuestGameQuery = Omit<GameArchiveListQuery, 'after'> & {
  identity?: GuestGame['identity']; after?: { at: number; gameId: string };
  first?: string; last?: string; code?: string; roomId?: string; offset?: number;
};
export interface AdminActivity {
  at: number;
  mode: GuestMode;
  spaceId: string;
  roomId: string | null;
  gameId: string | null;
  codes: string[];
  actor: string | null;
  kind: 'open' | 'action' | 'event' | 'failed' | 'closed';
  phase: string;
  label: string;
  title: string;
  seatCount: number;
}
type ActivityRow = AdminActivity & { id: number };
type HistoryQuery = {
  spaces: boolean; from?: number; until?: number; mode?: GuestMode; code?: string;
  spaceId?: string; roomId?: string; gameId?: string; guestsOnly?: boolean; offset: number; limit: number;
};
type VisitQuery = Period & { mode: GuestMode; query?: string; offset: number; limit: number };
const counts = () => ({ requests: 0, sessions: 0, starts: 0, running: 0, finished: 0, interrupted: 0 });
export const dayTotals = () => ({ room: counts(), 'live-storytelling': counts() });
export const guestTotals = () => ({
  room: { ...counts(), active: 0 }, 'live-storytelling': { ...counts(), active: 0 },
  days: {} as Record<string, ReturnType<typeof dayTotals>>,
});
export function addGameCounts(result: ReturnType<typeof guestTotals>, day: string, mode: GuestMode, status: GuestGame['status'], n: number) {
  const daily = (result.days[day] ??= dayTotals())[mode];
  daily.starts += n;
  daily[status] += n;
  result[mode].starts += n;
  result[mode][status] += n;
}

export interface GuestUsageRepository {
  /** day 记录进入或恢复，activeDay 仅标记操作当天有此会话。 */
  saveVisit(visit: GuestVisit, day?: string, activeDay?: string): Promise<void>;
  visits(input: VisitQuery): Promise<{ total: number; items: (GuestVisit & { requests: number; status: GuestGame['status'] | null })[] }>;
  report(period: Period, activeSince: number): Promise<ReturnType<typeof guestTotals>>;
  startGame(game: Omit<GuestGame, 'endedAt' | 'status' | 'winner'>): Promise<void>;
  endGame(id: string, at: number, winner?: 'good' | 'evil'): Promise<void>;
  game(id: string): Promise<GuestGame | undefined>;
  games(query: GuestGameQuery): Promise<GuestGame[]>;
  appendActivity(row: AdminActivity): Promise<void>;
  history(input: HistoryQuery): Promise<{ items: ActivityRow[]; total: number }>;
  recover(now: number): Promise<void>;
  prune(before: number): Promise<void>;
}

export function createMemoryGuestUsage(): GuestUsageRepository {
  const visits = new Map<string, GuestVisit>();
  const entries = new Map<string, Map<string, number>>();
  const games = new Map<string, GuestGame>();
  let activities: ActivityRow[] = [];
  let nextId = 1;
  const within = (day: string, period: Period) => day >= period.first && day <= period.last;
  const hasCode = (codes: string[], code?: string) => code === undefined || codes.some(value => value.toLowerCase() === code);
  return {
    async saveVisit(visit, day, activeDay) {
      visits.set(visit.code, { ...visits.get(visit.code), ...visit });
      if (!day && !activeDay) return;
      let days = entries.get(visit.code);
      if (!days) entries.set(visit.code, days = new Map());
      if (day) days.set(day, (days.get(day) ?? 0) + 1);
      if (activeDay && !days.has(activeDay)) days.set(activeDay, 0);
    },
    async visits(input) {
      const needle = input.query?.toLowerCase();
      const rows = [...visits.values()].filter(row => row.mode === input.mode && (!needle ||
        [row.code, row.roomId, row.scriptName].some(field => field?.toLowerCase().includes(needle))))
        .flatMap(row => {
          let requests: number | undefined;
          for (const [day, total] of entries.get(row.code) ?? []) if (within(day, input)) requests = (requests ?? 0) + total;
          return requests === undefined ? [] : [{ ...row, requests, status: games.get(row.gameId ?? '')?.status ?? null }];
        }).sort((a, b) => b.lastSeen - a.lastSeen || compareRecordIds(b.code, a.code));
      return { total: rows.length, items: rows.slice(input.offset, input.offset + input.limit) };
    },
    async report(period, activeSince) {
      const result = guestTotals();
      for (const { code, mode, closed, lastActionAt } of visits.values()) {
        if (!closed && lastActionAt != null && lastActionAt >= activeSince) result[mode].active++;
        let included = false;
        for (const [day, total] of entries.get(code) ?? []) {
          if (!within(day, period)) continue;
          const daily = (result.days[day] ??= dayTotals())[mode];
          daily.sessions++;
          daily.requests += total;
          result[mode].requests += total;
          included = true;
        }
        if (included) result[mode].sessions++;
      }
      for (const { day, source, status } of games.values()) {
        if (within(day, period)) addGameCounts(result, day, source, status, 1);
      }
      return result;
    },
    async startGame(game) {
      if (!games.has(game.gameId)) games.set(game.gameId, { ...structuredClone(game), endedAt: null, status: 'running', winner: null });
    },
    async endGame(id, endedAt, winner) {
      const row = games.get(id);
      if (row?.status === 'running') Object.assign(row, { endedAt, winner: winner ?? null, status: winner ? 'finished' : 'interrupted' });
    },
    async game(id) { return structuredClone(games.get(id)); },
    async games(q) {
      const needle = q.query?.toLowerCase();
      const code = q.code?.toLowerCase();
      const offset = q.offset ?? 0;
      return structuredClone([...games.values()].filter(row =>
        (q.first === undefined || row.day >= q.first) && (q.last === undefined || row.day <= q.last) &&
        (q.roomId === undefined || row.roomId === q.roomId) && hasCode(row.codes, code) &&
        (!q.identity || row.identity === q.identity) && (!q.source || row.source === q.source) &&
        (!q.status || row.status === q.status) && (!q.roster || row.roster === q.roster) &&
        (!q.storytellerType || row.storytellerType === q.storytellerType) &&
        (!q.after || row.startedAt < q.after.at || (row.startedAt === q.after.at && compareRecordIds(row.gameId, q.after.gameId) < 0)) &&
        (!needle || [row.title, row.roomId, row.gameId, row.scriptName, row.starterDisplayName, ...row.codes]
          .some(value => value?.toLowerCase().includes(needle))))
        .sort((a, b) => b.startedAt - a.startedAt || compareRecordIds(b.gameId, a.gameId)).slice(offset, offset + q.limit));
    },
    async appendActivity(row) {
      activities.push({ ...structuredClone(row), id: nextId++ });
    },
    async history(q) {
      const code = q.code?.toLowerCase();
      let rows = activities.filter(row =>
        (q.from === undefined || row.at >= q.from) && (q.until === undefined || row.at < q.until) &&
        (q.mode === undefined || row.mode === q.mode) && (q.spaceId === undefined || row.spaceId === q.spaceId) &&
        (q.roomId === undefined || row.roomId === q.roomId) && (q.gameId === undefined || row.gameId === q.gameId) &&
        (!q.guestsOnly || row.codes.length > 0) && hasCode(row.codes, code))
        .sort((a, b) => b.at - a.at || b.id - a.id);
      if (q.spaces) {
        const seen = new Set<string>();
        rows = rows.filter(row => {
          if (seen.has(row.spaceId)) return false;
          seen.add(row.spaceId);
          return true;
        });
      }
      return { items: structuredClone(rows.slice(q.offset, q.offset + q.limit)), total: rows.length };
    },
    async recover(now) {
      for (const row of visits.values()) if (!row.closed) row.closed = 'restart';
      for (const row of games.values()) if (row.status === 'running') { row.status = 'interrupted'; row.endedAt = now; }
    },
    async prune(before) {
      activities = activities.filter(row => row.at >= before);
      for (const row of visits.values()) if (row.closed && row.lastSeen < before) { visits.delete(row.code); entries.delete(row.code); }
      for (const row of games.values()) if (row.endedAt !== null && row.endedAt < before) games.delete(row.gameId);
    },
  };
}
