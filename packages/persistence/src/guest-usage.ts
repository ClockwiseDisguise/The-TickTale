import type { GameArchiveListQuery, GameArchiveRoster } from '@ticktale/accounts';
import { compareRecordIds } from './records-page.js';

export type GuestMode = 'room' | 'live-storytelling';
type Period = { first: string; last: string };
export interface GuestVisit {
  code: string;
  mode: GuestMode;
  createdAt: number;
  lastSeen: number;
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
};
type VisitQuery = Period & { mode: GuestMode; query?: string; offset: number; limit: number };
const counts = () => ({ requests: 0, sessions: 0, finished: 0, interrupted: 0 });
export const dayTotals = () => ({ room: counts(), 'live-storytelling': counts() });
export const guestTotals = () => ({
  room: { ...counts(), active: 0 }, 'live-storytelling': { ...counts(), active: 0 },
  days: {} as Record<string, ReturnType<typeof dayTotals>>,
});

export interface GuestUsageRepository {
  /** 仅进入和恢复入口传 day，后续游戏操作只更新会话快照。 */
  saveVisit(visit: GuestVisit, day?: string): Promise<void>;
  visits(input: VisitQuery): Promise<{ total: number; items: (GuestVisit & { requests: number; status: GuestGame['status'] | null })[] }>;
  report(period: Period, activeSince: number): Promise<ReturnType<typeof guestTotals>>;
  startGame(game: Omit<GuestGame, 'endedAt' | 'status' | 'winner'>): Promise<void>;
  endGame(id: string, at: number, winner?: 'good' | 'evil'): Promise<void>;
  game(id: string): Promise<GuestGame | undefined>;
  games(query: GuestGameQuery): Promise<GuestGame[]>;
  recover(now: number): Promise<void>;
  prune(before: number): Promise<void>;
}

export function createMemoryGuestUsage(): GuestUsageRepository {
  const visits = new Map<string, GuestVisit>();
  const entries = new Map<string, Map<string, number>>();
  const games = new Map<string, GuestGame>();
  const within = (day: string, period: Period) => day >= period.first && day <= period.last;
  return {
    async saveVisit(visit, day) {
      visits.set(visit.code, { ...visit });
      if (!day) return;
      let days = entries.get(visit.code);
      if (!days) entries.set(visit.code, days = new Map());
      days.set(day, (days.get(day) ?? 0) + 1);
    },
    async visits(input) {
      const needle = input.query?.toLowerCase();
      const rows = [...visits.values()].filter(row => row.mode === input.mode && (!needle ||
        [row.code, row.roomId, row.scriptName].some(field => field?.toLowerCase().includes(needle))))
        .flatMap(row => {
          let requests = 0;
          for (const [day, total] of entries.get(row.code) ?? []) if (within(day, input)) requests += total;
          return requests ? [{ ...row, requests, status: games.get(row.gameId ?? '')?.status ?? null }] : [];
        }).sort((a, b) => b.lastSeen - a.lastSeen || compareRecordIds(b.code, a.code));
      return { total: rows.length, items: rows.slice(input.offset, input.offset + input.limit) };
    },
    async report(period, activeSince) {
      const result = guestTotals();
      for (const { code, mode, closed, lastSeen } of visits.values()) {
        if (!closed && lastSeen >= activeSince) result[mode].active++;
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
        if (!within(day, period) || status === 'running') continue;
        (result.days[day] ??= dayTotals())[source][status]++;
        result[source][status]++;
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
      return structuredClone([...games.values()].filter(row =>
        (!q.identity || row.identity === q.identity) && (!q.source || row.source === q.source) &&
        (!q.status || row.status === q.status) && (!q.roster || row.roster === q.roster) &&
        (!q.storytellerType || row.storytellerType === q.storytellerType) &&
        (!q.after || row.startedAt < q.after.at || (row.startedAt === q.after.at && compareRecordIds(row.gameId, q.after.gameId) < 0)) &&
        (!needle || [row.title, row.roomId, row.gameId, row.scriptName, row.starterDisplayName, ...row.codes]
          .some(value => value?.toLowerCase().includes(needle))))
        .sort((a, b) => b.startedAt - a.startedAt || compareRecordIds(b.gameId, a.gameId)).slice(0, q.limit));
    },
    async recover(now) {
      for (const row of visits.values()) if (!row.closed) row.closed = 'restart';
      for (const row of games.values()) if (row.status === 'running') { row.status = 'interrupted'; row.endedAt = now; }
    },
    async prune(before) {
      for (const row of visits.values()) if (row.closed && row.lastSeen < before) { visits.delete(row.code); entries.delete(row.code); }
      for (const row of games.values()) if (row.endedAt !== null && row.endedAt < before) games.delete(row.gameId);
    },
  };
}
