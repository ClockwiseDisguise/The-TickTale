import { createHash, randomBytes } from 'node:crypto';
import type { GameArchiveRepository } from '@ticktale/accounts';
import type { GameId } from '@ticktale/core';
import type { GuestStoryInfo, GuestStoryRecord, GuestStoryStore } from '@ticktale/persistence';
import type { SimulationMode, SimulationOperation } from '@ticktale/protocol';
import { SinglePlayerError } from './error.js';
import { createGuestSession, type GuestRuntime, type GuestSession } from './guest-session.js';
import type { GuestTracking } from '../records/guest-usage.js';

export const guestTtlSeconds = 24 * 60 * 60;
const idleMs = guestTtlSeconds * 1000;
const maxGuests = 64;
const keyOf = (token: string) => createHash('sha256').update(token).digest('hex');
const missing = () => new SinglePlayerError(404, 'room-not-found');

/** 独立于登录身份。跨进程只保存随机凭据的摘要；按凭据串行恢复、操作、清除和过期回收。 */
export function createGuestStorytellers(now: () => number, createRuntime: GuestRuntime, tracking: GuestTracking,
  store: GuestStoryStore, archive: GameArchiveRepository,
  record: (metric: 'storyResumed' | 'storyMissing' | 'storyRestoreFailed') => void) {
  const guests = new Map<string, GuestSession>();
  const tails = new Map<string, Promise<void>>();
  let closed = false;
  function queue<T>(key: string, action: () => Promise<T>) {
    if (closed) return Promise.reject(new SinglePlayerError(503, 'game-busy'));
    const task = (tails.get(key) ?? Promise.resolve()).then(action);
    const done = task.then(() => {}, () => {}).finally(() => {
      if (tails.get(key) === done) tails.delete(key);
    });
    tails.set(key, done);
    return task;
  }

  async function suspend(key: string) {
    const guest = guests.get(key);
    if (!guest) return;
    await guest.simulator.dispose('preserve');
    guests.delete(key);
    tracking.suspendStory(guest.owner.id);
  }

  async function remove(key: string, reason: 'exit' | 'expired') {
    const guest = guests.get(key);
    const row = await store.get(key);
    if (!row) return;
    // 等待归档队列完成。已卸载的实例也要按原 gameId 结束，不能把同编号的前一局改写。
    await guest?.simulator.dispose('preserve');
    guests.delete(key);
    const gameId = (row.save.data as { gameId: GameId }).gameId;
    if (!row.save.finished && (await archive.detail({ kind: 'admin' }, gameId))?.status === 'running') {
      await archive.update(gameId, { status: 'interrupted', endedAt: now(),
        interruptionReason: reason === 'exit' ? 'guest-exit' : 'guest-expired' });
    }
    await store.remove(key);
    if (guest) tracking.close(guest.owner.id, reason);
    else await tracking.expireStory(row.code);
  }

  async function expire(entries?: GuestStoryInfo[]) {
    const rows = entries ?? await store.list();
    for (const { key, lastSeen } of rows) {
      if (closed) return;
      const idle = now() - lastSeen;
      if (idle < idleMs && (!guests.has(key) || idle < 15 * 60_000)) continue;
      await queue(key, async () => {
        const at = guests.get(key)?.lastSeen ?? (await store.get(key))?.lastSeen;
        if (at === undefined) return;
        if (at <= now() - idleMs) await remove(key, 'expired');
        else if (at <= now() - 15 * 60_000) await suspend(key);
      });
    }
  }

  // 旧存档没有模式字段，均属于线下说书。即使交换 Cookie 也不能跨模式恢复。
  function checkMode(mode: SimulationMode, guest?: GuestSession, row?: GuestStoryRecord) {
    const saved = (row?.lock as { mode?: SimulationMode } | undefined)?.mode ?? 'live-storytelling';
    if ((guest && guest.mode !== mode) || (row && saved !== mode)) throw missing();
  }

  async function activate(key: string, mode: SimulationMode, row?: GuestStoryRecord) {
    if (guests.size >= maxGuests) throw new SinglePlayerError(429, 'rate-limited');
    const guest = createGuestSession(key, row, store, now, createRuntime, tracking, mode);
    guests.set(key, guest);
    try {
      if (row && mode === 'live-storytelling') await tracking.resumeStory(guest.owner.id, row.code);
      const response = await guest.simulator.create(guest.owner, { mode });
      return { guest, response };
    } catch (error) {
      await suspend(key);
      throw error;
    }
  }

  async function find(key: string, id: string, mode: SimulationMode) {
    let guest = guests.get(key);
    if (!guest) {
      const row = await store.get(key);
      if (!row || row.lastSeen <= now() - idleMs || (row.lock as { instanceId?: string })?.instanceId !== id) throw missing();
      // 重启时仍开着的标签页可直接继续请求，不要求重新打开或重复发牌。
      checkMode(mode, undefined, row);
      const restored = await activate(key, mode, row);
      guest = restored.guest;
      guest.remember(restored.response.state!);
    }
    if (guest.mode !== mode || guest.id !== id || guest.lastSeen <= now() - idleMs) throw missing();
    return guest;
  }

  return {
    async recover() {
      const entries = await store.list();
      await expire(entries);
      return entries.filter(row => row.lastSeen > now() - idleMs);
    },
    expire,
    summaries() {
      return [...guests.values()].flatMap(({ lastSeen, summary, mode }) => {
        if (mode !== 'live-storytelling' || !summary || lastSeen <= now() - idleMs) return [];
        const { phase, scriptName, seatCount, createdAt, updatedAt } = summary;
        return [{ phase, scriptName, seatCount, createdAt, updatedAt, lastSeen }];
      }).sort((a, b) => b.lastSeen - a.lastSeen);
    },
    open(cookie: string, beforeCreate: () => void, hadProgress = false, mode: SimulationMode = 'live-storytelling') {
      const previous = keyOf(cookie);
      return queue(cookie ? previous : randomBytes(16).toString('hex'), async () => {
        let guest = guests.get(previous);
        let row = !guest && cookie ? await store.get(previous) : undefined;
        checkMode(mode, guest, row);
        if ((guest?.lastSeen ?? row?.lastSeen ?? Infinity) <= now() - idleMs) {
          await remove(previous, 'expired');
          guest = undefined;
          row = undefined;
        }
        const resumed = !!(row || guest);
        if (!resumed) beforeCreate();
        const token = resumed ? cookie : randomBytes(32).toString('base64url');
        const key = resumed ? previous : keyOf(token);
        const opened = guest
          ? { guest, response: await guest.simulator.create(guest.owner, { mode }) }
          : await activate(key, mode, row);
        guest = opened.guest;
        if (resumed) await guest.touch();
        if (mode === 'live-storytelling') {
          tracking.enter(guest.owner.id, mode, guest.code);
          if (resumed) record('storyResumed');
          else if (cookie || hadProgress) record('storyMissing');
        }
        guest.remember(opened.response.state!);
        return { token, response: { ...opened.response, guestResumed: resumed, guestExpired: !!cookie && !resumed } };
      }).catch(error => {
        if (mode === 'live-storytelling' && cookie && (!(error instanceof SinglePlayerError) || error.status !== 429)) record('storyRestoreFailed');
        throw error;
      });
    },
    operate(token: string, id: string, operation: SimulationOperation, mode: SimulationMode = 'live-storytelling') {
      const key = keyOf(token);
      return queue(key, async () => {
        if (operation.type === 'unlock' && operation.password) throw new SinglePlayerError(403, 'forbidden');
        const guest = await find(key, id, mode);
        const response = await guest.simulator.operate(guest.owner, id, operation).catch(async error => {
          if (operation.type === 'unlock' && error instanceof SinglePlayerError && [403, 429].includes(error.status)) {
            await guest.saveRetryState();
          }
          throw error;
        });
        // 模拟页面会定时拉取快照，空置的标签页不能一直延长存档寿命。
        const renew = operation.type !== 'snapshot' || (mode === 'live-storytelling' && now() - guest.lastSeen >= 60_000);
        if (renew && guest.lastSeen < now()) await guest.touch();
        if (response.state) guest.remember(response.state, operation.type === 'restart');
        return { response, renew };
      });
    },
    leave(token: string, id: string, keep: boolean, mode: SimulationMode = 'live-storytelling') {
      const key = keyOf(token);
      return queue(key, async () => {
        const guest = await find(key, id, mode);
        if (!keep) return remove(key, 'exit');
        await guest.touch();
        await suspend(key);
      });
    },
    async dispose() {
      closed = true;
      await Promise.all(tails.values());
      await Promise.all([...guests.keys()].map(suspend));
    },
  };
}
