import type { AccountId, RoomId } from '@ticktale/core';
import type { JoinThrottle } from '../ports.js';

export const JOIN_FAILURE_LIMIT = 5;
export const JOIN_LOCK_MS = 60_000;
/** 最后一次尝试后保留失败计数的窗口；超过即视为新的连续失败。 */
const FAILURE_WINDOW_MS = JOIN_LOCK_MS;
/** 预留租约；须远大于一次散列与排队，超时未结算视为调用方已中断并回收额度。 */
const PENDING_LEASE_MS = 30_000;
/** 并发额度占满时的重试提示；这些请求不会执行密钥散列，按秒给出避免客户端空转。 */
const BUSY_RETRY_MS = 1_000;
/** 惰性清扫间隔；只影响从未再次访问的条目，不改变冷却语义。 */
const SWEEP_INTERVAL_MS = JOIN_LOCK_MS;

interface AttemptState {
  failures: number;
  /** 已预留但尚未结算的尝试的到期时刻；并发请求靠它占用同一份额度。 */
  pendingUntil: number[];
  lockedUntil: number;
  lastAttemptAt: number;
}

/**
 * 单进程冷却表；读写之间没有 await，预留、计数与封禁都在同一 tick 内完成。
 * 过期与闲置条目在访问时按 key 清理，并周期性清扫不再被访问的 key，
 * 避免只增不减；未结算的预留按租约回收，不会永久占额度。
 */
export function createInMemoryJoinThrottle(): JoinThrottle {
  const attempts = new Map<string, AttemptState>();
  let lastSweepAt = Number.NEGATIVE_INFINITY;
  const keyOf = (roomId: RoomId, accountId: AccountId): string => `${roomId}\u0000${accountId}`;

  const livePending = (state: AttemptState, now: number): number => {
    state.pendingUntil = state.pendingUntil.filter((expiresAt) => expiresAt > now);
    return state.pendingUntil.length;
  };

  const expired = (state: AttemptState, now: number): boolean =>
    livePending(state, now) === 0
    && (state.lockedUntil !== 0 ? state.lockedUntil <= now : now - state.lastAttemptAt >= FAILURE_WINDOW_MS);

  const sweep = (now: number): void => {
    if (now - lastSweepAt < SWEEP_INTERVAL_MS) return;
    lastSweepAt = now;
    for (const [key, state] of attempts) if (expired(state, now)) attempts.delete(key);
  };

  return {
    async reserve(roomId, accountId, now) {
      sweep(now);
      const key = keyOf(roomId, accountId);
      let state = attempts.get(key);
      if (state && expired(state, now)) {
        attempts.delete(key);
        state = undefined;
      }
      if (!state) {
        attempts.set(key, { failures: 0, pendingUntil: [now + PENDING_LEASE_MS], lockedUntil: 0, lastAttemptAt: now });
        return 0;
      }
      if (state.lockedUntil > now) return state.lockedUntil - now;
      if (state.failures + livePending(state, now) >= JOIN_FAILURE_LIMIT) return BUSY_RETRY_MS;
      state.pendingUntil.push(now + PENDING_LEASE_MS);
      state.lastAttemptAt = now;
      return 0;
    },
    async recordFailure(roomId, accountId, now) {
      sweep(now);
      const key = keyOf(roomId, accountId);
      const state = attempts.get(key) ?? { failures: 0, pendingUntil: [], lockedUntil: 0, lastAttemptAt: now };
      livePending(state, now);
      if (state.pendingUntil.length > 0) state.pendingUntil.shift();
      state.failures += 1;
      state.lastAttemptAt = now;
      if (state.failures >= JOIN_FAILURE_LIMIT) state.lockedUntil = now + JOIN_LOCK_MS;
      attempts.set(key, state);
      return Math.max(0, state.lockedUntil - now);
    },
    async reset(roomId, accountId) {
      const key = keyOf(roomId, accountId);
      const state = attempts.get(key);
      if (!state) return;
      state.pendingUntil.shift();
      if (state.pendingUntil.length === 0) attempts.delete(key);
      else state.failures = 0;
    },
  };
}
