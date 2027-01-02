import type { GameId } from '@ticktale/core';
import type { roomHistory } from './postgres/schema/room-history.js';

export type RoomHistoryRecord = typeof roomHistory.$inferSelect;
export type RoomHistoryEntry = Omit<RoomHistoryRecord, 'search'> & { gameIds: GameId[] };
export interface RoomHistoryQuery {
  query?: string;
  kind?: 'guest' | 'account' | 'ai' | 'mixed' | 'guest-only';
  status?: Exclude<RoomHistoryRecord['status'], 'active'>;
  offset?: number;
  limit?: number;
}
export interface RoomHistoryRepository {
  save(row: RoomHistoryRecord, games: readonly GameId[]): Promise<void>;
  list(input: RoomHistoryQuery): Promise<{
    rooms: RoomHistoryEntry[];
    total: number;
    overview: { guests: number; ai: number; mixed: number; games: number };
  }>;
  interruptActive(): Promise<void>;
  pruneGuests(before: number): Promise<void>;
}

export function createInMemoryRoomHistory(): RoomHistoryRepository {
  const rows = new Map<string, RoomHistoryRecord & { gameIds: GameId[] }>();
  return {
    async save(row, games) {
      rows.set(row.instanceId, { ...row, gameIds: [...games] });
    },
    async interruptActive() {
      for (const row of rows.values()) if (row.status === 'active') row.status = 'interrupted';
    },
    async pruneGuests(before) {
      for (const row of rows.values()) {
        if (row.hasGuests && row.status !== 'active' && row.lastSeen !== null && row.lastSeen < before) rows.delete(row.instanceId);
      }
    },
    async list({ query, kind, status, offset = 0, limit = 20 }) {
      const needle = query?.trim().toLowerCase();
      const filtered = [...rows.values()].filter(row => row.status !== 'active'
        && (!status || row.status === status)
        && (!needle || row.search.includes(needle))
        && (!kind || (kind === 'ai' ? row.hasAi : kind === 'account' ? !row.hasGuests
          : kind === 'mixed' ? row.mixed : kind === 'guest-only' ? row.hasGuests && row.mixed === false : row.hasGuests)));
      filtered.sort((a, b) => (b.lastSeen ?? -1) - (a.lastSeen ?? -1) || (a.instanceId < b.instanceId ? -1 : 1));
      return {
        rooms: filtered.slice(offset, offset + limit).map(({ search, ...row }) => structuredClone(row)),
        total: filtered.length,
        overview: {
          guests: filtered.filter(row => row.hasGuests).length, mixed: filtered.filter(row => row.mixed).length,
          ai: filtered.filter(row => row.hasAi).length, games: filtered.reduce((n, row) => n + row.gameIds.length, 0),
        },
      };
    },
  };
}
