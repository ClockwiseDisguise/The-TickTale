import { randomBytes } from 'node:crypto';
import type { GameDeal } from '@ticktale/accounts';
import type { GuestMode, GuestVisit, ModeUsageRepository } from '@ticktale/persistence';
import type { LiveSaveSummary } from '@ticktale/protocol';
import type { RoomView } from '@ticktale/room';

/** 游客编号与登录凭据分离。只保存最近一次成功操作的时间，游戏内容由对局档案记录。 */
export function createGuestTracking(repository: ModeUsageRepository, now: () => number, dayKey: (at: number) => string,
  write: (key: string, action: () => Promise<void>) => void,
  network?: (mode: GuestMode, subject: string, at: number) => void) {
  const current = new Map<string, GuestVisit>();

  function persist(visit: GuestVisit, opened = false, actionDay?: string) {
    const snapshot = { ...visit };
    write(snapshot.code, () => repository.saveVisit(snapshot, opened ? dayKey(snapshot.lastSeen) : undefined, actionDay));
  }
  function action(id: string) {
    const visit = current.get(id);
    if (!visit) return;
    const at = now();
    const firstToday = visit.lastActionAt == null || dayKey(visit.lastActionAt) !== dayKey(at);
    visit.lastSeen = visit.lastActionAt = at;
    persist(visit, false, firstToday ? dayKey(at) : undefined);
    network?.(visit.mode, '#' + visit.code, at);
  }
  function prepare(id: string, changes: Partial<GuestVisit>) {
    const visit = current.get(id);
    if (!visit || !Object.entries(changes).some(([key, value]) => visit[key as keyof GuestVisit] !== value)) return;
    Object.assign(visit, changes);
    persist(visit);
  }

  return {
    action,
    admitted(id: string, gameId: string) {
      const visit = current.get(id);
      if (visit?.mode !== 'room') return;
      prepare(id, { gameId, phase: null });
      return visit.code;
    },
    // 游客临时存档与正式档案沿用同一个统计编号，重放不重复计数。
    async resumeStory(id: string, code: string) {
      const visit = await repository.readVisit(code);
      if (visit?.mode === 'live-storytelling') current.set(id, { ...visit, closed: null });
    },
    suspendStory(id: string) { current.delete(id); },
    async expireStory(code: string) {
      const visit = await repository.readVisit(code);
      if (visit?.mode === 'live-storytelling' && !visit.closed) {
        await repository.saveVisit({ ...visit, closed: 'expired', lastSeen: now() });
      }
    },
    enter(id: string, mode: GuestMode, code?: string) {
      const at = now();
      const existing = current.get(id);
      const visit = existing ?? {
        code: code ?? randomBytes(6).toString('hex').toUpperCase(), mode, createdAt: at, lastSeen: at,
        roomId: null, gameId: null, seatCount: null, scriptName: null, phase: null, closed: null, lastActionAt: null,
      };
      visit.lastSeen = at;
      current.set(id, visit);
      if (!existing) persist(visit, true);
    },
    room(id: string, room: RoomView) {
      prepare(id, { roomId: room.id, seatCount: room.seatCount,
        ...(room.status === 'lobby' && { gameId: null, scriptName: null, phase: '准备中' }) });
    },
    story(id: string, summary?: LiveSaveSummary, reset?: boolean) {
      if (summary && (reset || !current.get(id)?.gameId)) {
        prepare(id, { phase: summary.phase, scriptName: summary.scriptName, seatCount: summary.seatCount, gameId: null });
      }
    },
    close(id: string, reason: NonNullable<GuestVisit['closed']>) {
      const visit = current.get(id);
      if (!visit) return;
      current.delete(id);
      visit.closed = reason;
      visit.lastSeen = now();
      persist(visit);
    },
    deal(room: RoomView, gameId: string, starterId: string, offlineOwner?: string): GameDeal['guest'] {
      const ids = offlineOwner ? [offlineOwner] : room.members.filter(actor => actor.guest).map(actor => actor.accountId);
      if (!ids.length) return;
      const codes: string[] = [];
      for (const id of ids) {
        const visit = current.get(id);
        if (!visit) continue;
        codes.push(visit.code);
        visit.gameId = gameId;
        visit.phase = null;
        if (!offlineOwner && id === starterId) action(id);
        else persist(visit);
      }
      return { codes, identity: !offlineOwner && room.members.some(m => !m.guest && !m.ai) ? 'mixed' : 'guest' };
    },
  };
}
export type GuestTracking = ReturnType<typeof createGuestTracking>;
