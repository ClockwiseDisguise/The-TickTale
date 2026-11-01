import type { AccountId, RoomId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createInMemoryJoinThrottle, JOIN_FAILURE_LIMIT, JOIN_LOCK_MS } from '../src/index.js';

const room = '100001' as RoomId;
const account = 'host' as AccountId;

describe('in-memory join throttle', () => {
  it('caps concurrent reservations with a second-scale hint and reclaims expired ones', async () => {
    const throttle = createInMemoryJoinThrottle();
    const now = 1000;
    for (let attempt = 0; attempt < JOIN_FAILURE_LIMIT; attempt += 1) {
      await expect(throttle.reserve(room, account, now)).resolves.toBe(0);
    }
    await expect(throttle.reserve(room, account, now)).resolves.toBeGreaterThanOrEqual(1000);
    await expect(throttle.reserve(room, account, now + 60 * 60_000)).resolves.toBe(0);
  });

  it('locks for the full window after the failure limit and clears failures on reset', async () => {
    const throttle = createInMemoryJoinThrottle();
    const now = 1000;
    for (let attempt = 0; attempt < JOIN_FAILURE_LIMIT; attempt += 1) {
      await expect(throttle.reserve(room, account, now)).resolves.toBe(0);
      await expect(throttle.recordFailure(room, account, now)).resolves.toBe(attempt < JOIN_FAILURE_LIMIT - 1 ? 0 : JOIN_LOCK_MS);
    }
    await expect(throttle.reserve(room, account, now)).resolves.toBe(JOIN_LOCK_MS);

    const reopened = now + JOIN_LOCK_MS;
    await expect(throttle.reserve(room, account, reopened)).resolves.toBe(0);
    await throttle.reset(room, account);
    for (let attempt = 0; attempt < JOIN_FAILURE_LIMIT; attempt += 1) {
      await expect(throttle.reserve(room, account, reopened)).resolves.toBe(0);
      await expect(throttle.recordFailure(room, account, reopened)).resolves.toBe(attempt < JOIN_FAILURE_LIMIT - 1 ? 0 : JOIN_LOCK_MS);
    }
  });
});
