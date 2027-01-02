import { randomUUID } from 'node:crypto';
import type { GameId, RoomId } from '@ticktale/core';
import type { RoomHistoryQuery, RoomHistoryRecord, RoomHistoryRepository } from '@ticktale/persistence';
import type { Room, RoomAdministration } from '@ticktale/room';
import { safeFailure, type Logger } from '../../infrastructure/logger.js';

export type ServerRoomAdministration = RoomAdministration & { history?: RoomHistoryRepository['list'] };
export type RoomHistoryRecorder = ReturnType<typeof createRoomHistoryRecorder>;
interface Entry {
  generation: number | undefined;
  row: RoomHistoryRecord;
  games: readonly GameId[];
  names: Set<string>;
}

/** 只有已提交的联机房间进入此记录器。每个实例串行落库，积压时只保留含全部峰值和局号的最新快照。 */
export function createRoomHistoryRecorder(store: RoomHistoryRepository, now: () => number, logger: Logger) {
  const active = new Map<RoomId, Entry>();
  const pending = new Map<string, Promise<void>>();

  async function write(entry: Entry) {
    let saved: RoomHistoryRecord;
    do {
      saved = entry.row;
      const games = entry.games;
      for (let attempt = 0; attempt < 3; attempt++) {
        try { await store.save(saved, games); break; }
        catch (error) { if (attempt === 2) logger.error('room history write failed', safeFailure(error)); }
      }
    } while (saved !== entry.row);
    pending.delete(saved.instanceId);
  }
  function enqueue(entry: Entry) {
    const id = entry.row.instanceId;
    if (!pending.has(id)) pending.set(id, Promise.resolve().then(() => write(entry)));
  }
  function update(room: Room) {
    const current = active.get(room.id);
    const previous = current?.row;
    const members = room.members;
    const guests = members.filter(m => m.guest).length;
    const ai = members.filter(m => m.ai).length;
    const names = current?.names ?? new Set<string>();
    // 仅收集公开昵称，用于已离房成员检索，限制长期房间的快照大小。
    for (const { displayName } of members) {
      names.add(displayName);
      if (names.size > 256) names.delete(names.values().next().value!);
    }
    const games = current?.games ?? [];
    const row: RoomHistoryRecord = {
      instanceId: previous?.instanceId ?? randomUUID(), roomId: room.id, status: 'active',
      title: room.title, hostDisplayName: members.find(m => m.accountId === room.hostId)?.displayName ?? previous?.hostDisplayName ?? null,
      starterDisplayName: previous?.starterDisplayName ?? null,
      scriptName: room.script?.name ?? null, seatCount: room.seatCount,
      peakMembers: Math.max(previous?.peakMembers ?? 0, members.length),
      peakGuests: Math.max(previous?.peakGuests ?? 0, guests), peakAi: Math.max(previous?.peakAi ?? 0, ai),
      hasGuests: !!previous?.hasGuests || guests > 0, hasAi: !!previous?.hasAi || ai > 0 || room.storyteller.kind === 'ai',
      mixed: !!previous?.mixed || guests > 0 && guests + ai < members.length,
      search: [room.id, room.title, room.script?.name, ...names, ...games].join('\n').toLowerCase(),
      createdAt: room.createdAt, closedAt: null, lastSeen: room.updatedAt,
    };
    const entry = current ?? { row, games, names, generation: room.instanceId };
    entry.row = row;
    active.set(room.id, entry);
    enqueue(entry);
  }
  function end(id: RoomId, status: 'closed' | 'interrupted') {
    const entry = active.get(id);
    if (!entry) return;
    active.delete(id);
    let closedAt: number | null = null;
    if (status === 'closed') {
      // 已经完成删除，时钟故障不能让调用方误认为房间仍在。
      try {
        const at = now();
        if (Number.isSafeInteger(at) && at >= (entry.row.lastSeen ?? 0)) closedAt = at;
      } catch (error) { logger.error('room close time unavailable', safeFailure(error)); }
    }
    entry.row = { ...entry.row, status, closedAt, lastSeen: closedAt ?? entry.row.lastSeen };
    enqueue(entry);
  }
  return {
    update,
    close(id: RoomId) { end(id, 'closed'); },
    dealt(id: RoomId, generation: number | undefined, gameId: GameId, starter: string) {
      const entry = active.get(id);
      if (!entry || entry.generation !== generation || entry.games.includes(gameId)) return;
      entry.games = [...entry.games, gameId];
      entry.row = { ...entry.row, starterDisplayName: starter, search: entry.row.search + '\n' + gameId.toLowerCase() };
      enqueue(entry);
    },
    adminInfo(room: Room) {
      const entry = active.get(room.id);
      if (!entry || entry.generation !== room.instanceId) return;
      return { instanceId: entry.row.instanceId, peakMembers: entry.row.peakMembers!, gameIds: [...entry.games] };
    },
    async list(query: RoomHistoryQuery) {
      await Promise.all(pending.values());
      return store.list(query);
    },
    async dispose() {
      for (const id of active.keys()) end(id, 'interrupted');
      await Promise.all(pending.values());
    },
  };
}
