import { randomBytes, randomUUID } from 'node:crypto';
import type { GuestStoryRecord, GuestStoryStore } from '@ticktale/persistence';
import type { AccountProfileDto, LiveSaveSummary, SimulationMode, SimulationState } from '@ticktale/protocol';
import { createSinglePlayerService, SinglePlayerError } from './single-player.js';
import { createHandoff, type GuestPin, type Handoff } from './live-storytelling/handoff.js';
import type { GuestTracking } from '../records/guest-usage.js';

export type GuestRuntime = Parameters<typeof createSinglePlayerService>[0]['createRuntime'];
type Instance = { id: string; gameId: string; handoff?: Handoff };
type StoredLock = Partial<GuestPin> & { instanceId: string; mode?: SimulationMode };
export type GuestSession = ReturnType<typeof createGuestSession>;

/** 每个游客只有一个存档。公开实例 ID 可跨服务重启，但重新发起一局必须更换。 */
export function createGuestSession(key: string, stored: GuestStoryRecord | undefined, store: GuestStoryStore,
  now: () => number, createRuntime: GuestRuntime, tracking: GuestTracking, mode: SimulationMode) {
  const ownerId = stored?.ownerId ?? randomUUID();
  const code = stored?.code ?? randomBytes(6).toString('hex').toUpperCase();
  const owner: AccountProfileDto = {
    // 模拟桌仍经过房间的游客权限检查，禁止 AI 补座和接管。
    ...(mode === 'manual' && { guest: true as const }),
    id: ownerId, username: 'guest', displayName: '游客', email: ownerId + '@simulation.invalid',
    createdAt: stored?.save.createdAt ?? now(), avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null,
    recordsVisibility: 'private', tutorialSeen: true, role: 'user',
  };
  let current: Instance | undefined;
  let pending: Instance | undefined;
  let lastSeen = stored?.lastSeen ?? now();
  let summary: LiveSaveSummary | undefined;
  function lock(instance: Instance): StoredLock {
    return { instanceId: instance.id, mode, ...instance.handoff?.guestPin() };
  }

  const simulator = createSinglePlayerService({
    now, createRuntime, guestMode: mode, onAction: mode === 'live-storytelling' ? tracking.action : undefined,
    guestSession(gameId) {
      if (current?.gameId === gameId) return current;
      const saved = stored?.lock as StoredLock | undefined;
      stored = undefined;
      const instance = { id: saved?.instanceId ?? randomUUID(), gameId,
        handoff: mode === 'live-storytelling' ? createHandoff(ownerId, now, undefined, saved as GuestPin | undefined) : undefined };
      if (saved) current = instance;
      else pending = instance;
      return instance;
    },
    storySaves: {
      async list() {
        stored ??= await store.get(key);
        return stored ? [stored.save] : [];
      },
      async put(_, save, version) {
        const gameId = (save.data as { gameId: string }).gameId;
        const instance = pending?.gameId === gameId ? pending : current;
        if (!instance || instance.gameId !== gameId) throw new SinglePlayerError(409, 'invalid-game');
        const at = now();
        if (!await store.put({ key, ownerId, code, save, lock: lock(instance), lastSeen: at }, version)) return 'conflict';
        current = instance;
        pending = undefined;
        stored = undefined;
        lastSeen = at;
        return 'saved';
      },
      // 游客没有独立的账号存档管理入口。清除使用会话服务的 end。
      async remove() { return false; },
    },
  });

  return {
    owner, code, simulator, mode,
    get id() { return current?.id; },
    get lastSeen() { return lastSeen; },
    get summary() { return summary; },
    async saveRetryState() { if (current) await store.setLock(key, lock(current)); },
    async touch() {
      const at = now();
      await store.touch(key, at);
      lastSeen = at;
    },
    remember(state: SimulationState, reset = false) {
      summary = state.liveSave ?? summary;
      if (mode === 'live-storytelling' && !state.snapshot.game && !state.liveLocked) tracking.story(ownerId, summary, reset);
    },
  };
}
