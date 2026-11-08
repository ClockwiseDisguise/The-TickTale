import type { RoomId } from '@ticktale/core';
import { RoomError } from '../errors.js';
import type { RoomRepository } from '../ports.js';
import { cloneRoom } from '../room.js';
import type { Room } from '../room.js';

/** 单进程内存仓库，不承诺重启恢复；比较与写入之间没有 await，形成原子 CAS。 */
export function createInMemoryRoomRepository(): RoomRepository {
  const rooms = new Map<RoomId, Room>();
  return {
    async find(id) {
      const room = rooms.get(id);
      return room && cloneRoom(room);
    },
    async list() {
      return [...rooms.values()].map(cloneRoom);
    },
    async insert(room) {
      if (room.version !== 0) throw new RoomError('invalid-configuration', 'new room version must be zero');
      if (rooms.has(room.id)) return false;
      rooms.set(room.id, cloneRoom(room));
      return true;
    },
    async save(room, expectedVersion) {
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0
        || !Number.isSafeInteger(room.version) || room.version !== expectedVersion + 1) {
        throw new RoomError('invalid-configuration', 'room version must advance by one');
      }
      const current = rooms.get(room.id);
      if (!current || current.version !== expectedVersion) return false;
      rooms.set(room.id, cloneRoom(room));
      return true;
    },
    async delete(id, expectedVersion) {
      if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
        throw new RoomError('invalid-configuration', 'invalid room version');
      }
      const current = rooms.get(id);
      if (!current || current.version !== expectedVersion) return false;
      rooms.delete(id);
      return true;
    },
  };
}
