import { createPasswordHasher } from '@ticktale/accounts';
import type { SimulationOperation, SimulationState, SnapshotDto } from '@ticktale/protocol';
import { SinglePlayerError } from '../error.js';

type Change = Extract<SimulationOperation, { type: 'lock' | 'unlock' }>;
export type Handoff = ReturnType<typeof createHandoff>;
export interface GuestPin { pinHash?: string; failures: number; retryAt: number }

/** Shared by all tabs for one table. Neither credential enters snapshots or operation receipts. */
export function createHandoff(hostId: string, now: () => number, verifyOwner?: (id: string, password: string) => Promise<boolean>,
  saved?: GuestPin) {
  const hasher = createPasswordHasher();
  let pinHash = saved?.pinHash;
  let locked = false;
  let failures = saved?.failures ?? 0;
  let retryAt = saved?.retryAt ?? 0;
  return {
    get locked() { return locked; },
    // 只有游客临时存档保留 PIN 校验数据。展示授权始终只存在于当前实例。
    guestPin(): GuestPin { return { pinHash, failures, retryAt }; },
    restoreLock() { locked = true; },
    get pinSet() { return !!pinHash; },
    async change(operation: Change) {
      if (operation.type === 'lock') {
        if (locked || (pinHash ? !!operation.pin : !operation.pin)) throw new SinglePlayerError(400, 'invalid-request');
        if (operation.pin) pinHash = await hasher.hash(operation.pin);
        locked = true;
        return;
      }
      if (!locked) throw new SinglePlayerError(403, 'forbidden');
      if (now() < retryAt) throw new SinglePlayerError(429, 'rate-limited');
      const valid = operation.password
        ? await verifyOwner?.(hostId, operation.password)
        : operation.pin && pinHash && await hasher.verify(operation.pin, pinHash);
      if (!valid) {
        if (++failures >= 5) {
          failures = 0;
          retryAt = now() + 30_000;
          throw new SinglePlayerError(429, 'rate-limited');
        }
        throw new SinglePlayerError(403, 'forbidden');
      }
      if (operation.password) pinHash = undefined;
      failures = 0;
      locked = false;
    },
    mask(view: SnapshotDto, id: string, clockNow: number): SimulationState {
      return {...maskTable(hostId,view,id,clockNow),livePinSet:!!pinHash};
    },
  };
}

export function maskTable(hostId: string, { room, game, serverTime }: SnapshotDto, id: string, clockNow: number): SimulationState {
  const { extras: _extras, ...publicRoom } = room;
  const expired = !game || game.lifecycle === 'ended' || game.lifecycle === 'failed';
  const liveGrantId = expired ? 'expired' : game.grimoire?.state === 'viewing' ? game.grimoire.id : undefined;
  return {
    id, mode: 'live-storytelling', hostId, clockNow, liveLocked: true, livePinSet: false, liveGrantId,
    actors: [{ id: hostId, name: '说书人', seat: null, storyteller: true }], tasks: [],
    snapshot: {
      room: { ...publicRoom, members: [{ accountId: hostId, seat: null, displayName: '说书人', joinedAt: room.createdAt }] },
      setup: {
        script: null, seatCount: room.seatCount, deliveryDelay: { minSeconds: 0, maxSeconds: 0 }, aiSpeech: { preset: 'balanced' },
        readiness: { scriptSelected: false, seatCountInRange: false, allSeatsOccupied: false, allSeatsPreset: false, assignmentValid: false, canStart: false },
      },
      game: null, roles: [], personas: [], serverTime,
    },
  };
}
