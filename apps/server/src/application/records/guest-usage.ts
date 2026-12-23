import { randomBytes } from 'node:crypto';
import type { GuestMode, GuestVisit, ModeUsageRepository } from '@ticktale/persistence';
import type { LiveSaveSummary } from '@ticktale/protocol';
import type { RoomView } from '@ticktale/room';

// 仅在运行时关联身份。持久化编号独立于房间成员、线下主持者和浏览器凭证。
export function createGuestTracking(repository: ModeUsageRepository, now: () => number, dayKey: (at: number) => string,
  write: (key: string, action: () => Promise<void>) => void) {
  const current = new Map<string, { visit: GuestVisit; savedAt: number }>();
  const games = new Set<string>();

  function persist(entry: { visit: GuestVisit; savedAt: number }, opened = false) {
    const snapshot = { ...entry.visit };
    entry.savedAt = snapshot.lastSeen;
    write(snapshot.code, () => repository.saveVisit(snapshot, opened ? dayKey(snapshot.lastSeen) : undefined));
  }
  function touch(id: string, changes?: Partial<Pick<GuestVisit, 'scriptName' | 'phase' | 'seatCount' | 'roomId' | 'gameId'>>) {
    const entry = current.get(id);
    if (!entry) return;
    const changed = changes && Object.entries(changes).some(([key, value]) => entry.visit[key as keyof GuestVisit] !== value);
    Object.assign(entry.visit, changes, { lastSeen: now() });
    // 快照轮询和 WS 鉴权不增加进入次数，也不需要每次写库。
    if (changed || entry.visit.lastSeen - entry.savedAt >= 30_000) persist(entry);
  }
  return {
    enter(id: string, mode: GuestMode) {
      const at = now();
      const entry = current.get(id) ?? { savedAt: at, visit: {
        code: randomBytes(6).toString('hex').toUpperCase(), mode, createdAt: at, lastSeen: at,
        roomId: null, gameId: null, seatCount: null, scriptName: null, phase: null, closed: null,
      } };
      entry.visit.lastSeen = at;
      current.set(id, entry);
      persist(entry, true);
    },
    touch,
    room(id: string, room: RoomView) {
      const old = current.get(id)?.visit;
      touch(id, { roomId: room.id, seatCount: room.seatCount,
        ...(old?.roomId !== room.id || room.status === 'lobby' ? { gameId: null, scriptName: null } : {}) });
    },
    story(id: string, summary?: LiveSaveSummary, reset?: boolean) {
      touch(id, summary && { phase: summary.phase, scriptName: summary.scriptName, seatCount: summary.seatCount,
        ...(reset && { gameId: null }) });
    },
    close(id: string, reason: NonNullable<GuestVisit['closed']>) {
      const entry = current.get(id);
      if (!entry) return;
      current.delete(id);
      entry.visit.closed = reason;
      if (reason === 'exit') entry.visit.lastSeen = now();
      persist(entry);
    },
    deal(room: RoomView, gameId: string, starterId: string, scriptName: string, offlineOwner?: string) {
      const source = offlineOwner ? 'live-storytelling' : 'room';
      const ids = offlineOwner ? [offlineOwner] : room.members.filter(actor => actor.guest).map(actor => actor.accountId);
      if (!ids.length || games.has(gameId)) return;
      games.add(gameId);
      const startedAt = now();
      const codes = ids.flatMap(id => current.get(id)?.visit.code ?? []);
      const actor = room.members.find(actor => actor.accountId === starterId);
      const starter = current.get(offlineOwner ?? starterId)?.visit.code;
      const ai = room.members.filter(member => member.ai && member.seat !== null).length;
      const roomId = offlineOwner ? null : room.id;
      const game: Parameters<ModeUsageRepository['startGame']>[0] = {
        gameId, day: dayKey(startedAt), source, startedAt, roomId, codes, seatCount: room.seatCount, scriptName,
        title: offlineOwner ? scriptName : room.title,
        starterDisplayName: starter ? '游客 #' + starter : !offlineOwner && actor && !actor.guest ? actor.displayName : '游客',
        roster: !ai ? 'human' : ai === room.seatCount ? 'ai' : 'mixed', storytellerType: room.storyteller.kind,
        identity: !offlineOwner && room.members.some(m => !m.guest && !m.ai) ? 'mixed' : 'guest',
      };
      write(gameId, () => repository.startGame(game));
      // 其他成员发牌不代表离线游客重新活动。
      for (const id of ids) {
        const entry = current.get(id);
        if (!entry) continue;
        Object.assign(entry.visit, { roomId, gameId, scriptName, seatCount: room.seatCount });
        persist(entry);
      }
    },
    end(id: string, winner?: 'good' | 'evil') {
      if (!games.delete(id)) return;
      const at = now();
      write(id, () => repository.endGame(id, at, winner));
    },
  };
}
export type GuestTracking = ReturnType<typeof createGuestTracking>;
