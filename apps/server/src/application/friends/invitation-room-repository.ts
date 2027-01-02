import { AsyncLocalStorage } from 'node:async_hooks';
import type { AccountId, RoomId } from '@ticktale/core';
import { RoomError, type Room, type RoomRepository, type RoomView } from '@ticktale/room';
import type { RoomHistoryRecorder } from '../records/room-history.js';

interface StoredRoom {
  readonly room: Room;
  readonly memberships: ReadonlyMap<AccountId, number>;
}

interface Permit {
  readonly roomId: RoomId;
  readonly toId: AccountId;
  consume(): void;
}

export interface InvitationRoomRepository extends RoomRepository {
  membership(room: RoomView, id: AccountId): { instanceId: number; membershipVersion: number } | undefined;
  current(roomId: RoomId, id: AccountId, instanceId: number, membershipVersion: number): boolean;
  withPermit(permit: Permit, join: () => Promise<RoomView>): Promise<RoomView | undefined>;
}

/** 单进程大厅持有房间和成员代次。许可只随本次 join 穿过账号、房间两条异步队列。 */
export function createInvitationRoomRepository(history?: RoomHistoryRecorder): InvitationRoomRepository {
  const rows = new Map<RoomId, StoredRoom>();
  const joining = new AsyncLocalStorage<Permit>();
  function snapshot(room: Room, previous?: StoredRoom): StoredRoom {
    return {
      room: structuredClone(room),
      memberships: new Map(room.members.map(({ accountId }) =>
        [accountId, previous?.memberships.get(accountId) ?? room.version])),
    };
  }

  return {
    adminInfo: history?.adminInfo,
    async find(id) {
      const row = rows.get(id);
      return row && structuredClone(row.room);
    },
    async list() {
      return [...rows.values()].map(row => structuredClone(row.room));
    },
    async insert(room) {
      if (room.version !== 0) throw new RoomError('invalid-configuration', 'new room version must be zero');
      if (rows.has(room.id)) return false;
      rows.set(room.id, snapshot(room));
      history?.update(room);
      return true;
    },
    async delete(id, expected) {
      if (!Number.isSafeInteger(expected) || expected < 0) throw new RoomError('invalid-configuration', 'invalid room version');
      if (rows.get(id)?.room.version !== expected || !rows.delete(id)) return false;
      history?.close(id);
      return true;
    },
    async save(room, expected) {
      if (!Number.isSafeInteger(expected) || expected < 0 || !Number.isSafeInteger(room.version) || room.version !== expected + 1) {
        throw new RoomError('invalid-configuration', 'room version must advance by one');
      }
      const row = rows.get(room.id);
      if (!row || row.room.version !== expected || row.room.instanceId !== room.instanceId) return false;
      const next = snapshot(room, row);
      const permit = joining.getStore();
      if (permit && permit.roomId === room.id && !row.memberships.has(permit.toId) && next.memberships.has(permit.toId)) {
        // 复制、CAS 与所有可能失败的检查均已完成。消费和写入之间没有异步边界。
        permit.consume();
      }
      rows.set(room.id, next);
      history?.update(room);
      return true;
    },
    membership(room, id) {
      const row = rows.get(room.id);
      const membershipVersion = row?.memberships.get(id);
      if (row?.room.instanceId === undefined || row.room.version !== room.version || membershipVersion === undefined) return;
      return { instanceId: row.room.instanceId, membershipVersion };
    },
    current(roomId, id, instanceId, membershipVersion) {
      const row = rows.get(roomId);
      return row?.room.instanceId === instanceId && row.room.status === 'lobby' && row.memberships.get(id) === membershipVersion;
    },
    async withPermit(permit, join) {
      let consumed = false;
      const view = await joining.run({ ...permit, consume() {
        permit.consume();
        consumed = true;
      } }, join);
      // 已有成员走只读重连时没有写入，不能再次返回邀请成功。
      return consumed ? view : undefined;
    },
  };
}
