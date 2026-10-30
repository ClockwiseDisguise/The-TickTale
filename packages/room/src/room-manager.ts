import type { AccountId, RoomId } from '@ticktale/core';
import { createRoomCommandQueue } from './command-queue.js';
import type { RoomCommandQueue } from './command-queue.js';
import { RoomError } from './errors.js';
import {
  actorSnapshot, assertIdentifier, leaveSeat, normalizeTitle, readRoomTime,
  requireHost, requireMember, requireRemovable, requireStoryteller, takeSeat,
} from './lobby.js';
import type { RoomRepository } from './ports.js';
import { cloneRoom, roomSummary, roomView } from './room.js';
import type { Room, RoomActor, RoomSummary, RoomView, SpectatorVisibility } from './room.js';

export interface CreateRoomInput {
  readonly title: string;
  readonly seatCount?: number;
  readonly memberLimit?: number;
}

export interface ListRoomsInput {
  readonly offset?: number;
  readonly limit?: number;
}

export interface RoomManagerDeps {
  readonly repository: RoomRepository;
  readonly roomId: () => RoomId;
  readonly now: () => number;
  /** 宿主可以提供共享队列，后续对局命令继续使用同一条串行管道。 */
  readonly queue?: RoomCommandQueue;
}

export interface RoomManager {
  create(actor: RoomActor, input: CreateRoomInput): Promise<RoomView>;
  list(viewerId: AccountId, input?: ListRoomsInput): Promise<readonly RoomSummary[]>;
  get(roomId: RoomId, actorId: AccountId): Promise<RoomView>;
  join(roomId: RoomId, actor: RoomActor): Promise<RoomView>;
  leave(roomId: RoomId, actorId: AccountId): Promise<RoomView>;
  sit(roomId: RoomId, actorId: AccountId, seat: number): Promise<RoomView>;
  stand(roomId: RoomId, actorId: AccountId): Promise<RoomView>;
  assignSeat(roomId: RoomId, actorId: AccountId, targetId: AccountId, seat: number): Promise<RoomView>;
  removeFromSeat(roomId: RoomId, actorId: AccountId, targetId: AccountId): Promise<RoomView>;
  transferHost(roomId: RoomId, actorId: AccountId, targetId: AccountId): Promise<RoomView>;
  transferStoryteller(roomId: RoomId, actorId: AccountId, targetId: AccountId): Promise<RoomView>;
  kick(roomId: RoomId, actorId: AccountId, targetId: AccountId): Promise<RoomView>;
  ban(roomId: RoomId, actorId: AccountId, targetId: AccountId): Promise<RoomView>;
  unban(roomId: RoomId, actorId: AccountId, targetId: AccountId): Promise<RoomView>;
  setVisibility(roomId: RoomId, actorId: AccountId, visibility: SpectatorVisibility): Promise<RoomView>;
  close(roomId: RoomId, actorId: AccountId): Promise<RoomView>;
}

/**
 * 大厅用例层。所有操作者身份来自已认证宿主；本包执行房间权限，不解析 Cookie。
 * 每次修改先复制快照，完整通过规则后才 CAS 提交；宿主仅在成功返回后广播投影。
 */
export function createRoomManager(deps: RoomManagerDeps): RoomManager {
  const queue = deps.queue ?? createRoomCommandQueue();
  const load = async (id: RoomId): Promise<Room> => {
    assertIdentifier(id);
    const room = await deps.repository.find(id);
    if (!room) throw new RoomError('room-not-found', 'room does not exist');
    if (room.status === 'closed') throw new RoomError('room-closed', 'room is closed');
    return room;
  };
  const change = (id: RoomId, mutate: (draft: Room, now: number) => boolean, readLocked?: (room: Room) => boolean): Promise<RoomView> => queue.run(id, async () => {
    const current = await load(id);
    if (current.status !== 'lobby') {
      if (readLocked?.(current)) return roomView(current);
      throw new RoomError('room-closed', 'room seats and membership are locked during this game');
    }
    const draft = cloneRoom(current);
    const now = Math.max(readRoomTime(deps.now), current.updatedAt);
    if (!mutate(draft, now)) return roomView(current);
    if (!Number.isSafeInteger(current.version + 1)) throw new RoomError('invalid-configuration', 'room version exhausted');
    draft.version = current.version + 1;
    draft.updatedAt = now;
    if (!await deps.repository.save(draft, current.version)) throw new RoomError('version-conflict', 'room changed; reload before retrying');
    return roomView(draft);
  });

  return {
    async create(actor, input) {
      const owner = actorSnapshot(actor);
      const title = normalizeTitle(input.title);
      const seatCount = input.seatCount ?? 15;
      const memberLimit = input.memberLimit ?? 32;
      if (!Number.isInteger(seatCount) || seatCount < 1 || seatCount > 20
        || !Number.isInteger(memberLimit) || memberLimit < 2 || memberLimit > 64) {
        throw new RoomError('invalid-room', 'invalid seat or member capacity');
      }
      const id = deps.roomId();
      assertIdentifier(id);
      const now = readRoomTime(deps.now);
      const room: Room = {
        id, title, status: 'lobby', hostId: owner.accountId, storytellerId: owner.accountId,
        seatCount, memberLimit, spectatorVisibility: 'public',
        members: [{ ...owner, seat: null, joinedAt: now }], bannedAccountIds: [],
        version: 0, createdAt: now, updatedAt: now,
      };
      return queue.run(id, async () => {
        if (!await deps.repository.insert(room)) throw new RoomError('room-id-conflict', 'generated room id already exists');
        return roomView(room);
      });
    },
    async list(viewerId, input = {}) {
      assertIdentifier(viewerId);
      const offset = input.offset ?? 0;
      const limit = input.limit ?? 20;
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new RoomError('invalid-room', 'invalid room list range');
      }
      const rooms = await deps.repository.list();
      return rooms.filter((room) => room.status === 'lobby' && !room.bannedAccountIds.includes(viewerId))
        .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .slice(offset, offset + limit).map(roomSummary);
    },
    async get(id, actorId) {
      const room = await load(id);
      requireMember(room, actorId);
      return roomView(room);
    },
    async join(id, actor) {
      const member = actorSnapshot(actor);
      return change(id, (room, now) => {
        if (room.bannedAccountIds.includes(member.accountId)) throw new RoomError('banned', 'account is banned from this room');
        if (room.members.some((current) => current.accountId === member.accountId)) return false;
        if (room.members.length >= room.memberLimit) throw new RoomError('room-full', 'room is full');
        room.members.push({ ...member, seat: null, joinedAt: now });
        return true;
      }, room => room.members.some(current => current.accountId === member.accountId));
    },
    leave: (id, actorId) => change(id, (room) => {
      requireMember(room, actorId);
      if (room.members.length === 1) {
        room.status = 'closed';
        room.members = [];
      } else {
        if (room.hostId === actorId) throw new RoomError('must-transfer-host', 'transfer host authority before leaving');
        if (room.storytellerId === actorId) throw new RoomError('must-transfer-storyteller', 'transfer storyteller authority before leaving');
        room.members = room.members.filter((member) => member.accountId !== actorId);
      }
      return true;
    }),
    sit: (id, actorId, seat) => change(id, (room) => takeSeat(room, actorId, seat)),
    stand: (id, actorId) => change(id, (room) => leaveSeat(room, actorId)),
    assignSeat: (id, actorId, targetId, seat) => change(id, (room) => {
      requireStoryteller(room, actorId);
      return takeSeat(room, targetId, seat);
    }),
    removeFromSeat: (id, actorId, targetId) => change(id, (room) => {
      requireStoryteller(room, actorId);
      return leaveSeat(room, targetId);
    }),
    transferHost: (id, actorId, targetId) => change(id, (room) => {
      requireHost(room, actorId);
      requireMember(room, targetId);
      if (room.hostId === targetId) return false;
      room.hostId = targetId;
      return true;
    }),
    transferStoryteller: (id, actorId, targetId) => change(id, (room) => {
      requireStoryteller(room, actorId);
      const target = requireMember(room, targetId);
      if (target.seat !== null) throw new RoomError('role-conflict', 'leave the player seat before becoming storyteller');
      if (room.storytellerId === targetId) return false;
      room.storytellerId = targetId;
      return true;
    }),
    kick: (id, actorId, targetId) => change(id, (room) => {
      requireHost(room, actorId);
      requireRemovable(room, targetId);
      requireMember(room, targetId);
      room.members = room.members.filter((member) => member.accountId !== targetId);
      return true;
    }),
    ban: (id, actorId, targetId) => change(id, (room) => {
      requireHost(room, actorId);
      assertIdentifier(targetId);
      requireRemovable(room, targetId);
      if (room.bannedAccountIds.includes(targetId)) return false;
      room.bannedAccountIds.push(targetId);
      room.members = room.members.filter((member) => member.accountId !== targetId);
      return true;
    }),
    unban: (id, actorId, targetId) => change(id, (room) => {
      requireHost(room, actorId);
      assertIdentifier(targetId);
      if (!room.bannedAccountIds.includes(targetId)) return false;
      room.bannedAccountIds = room.bannedAccountIds.filter((accountId) => accountId !== targetId);
      return true;
    }),
    setVisibility: (id, actorId, visibility) => change(id, (room) => {
      requireStoryteller(room, actorId);
      if (visibility !== 'public' && visibility !== 'storyteller') throw new RoomError('invalid-room', 'invalid spectator visibility');
      if (room.spectatorVisibility === visibility) return false;
      room.spectatorVisibility = visibility;
      return true;
    }),
    close: (id, actorId) => change(id, (room) => {
      requireHost(room, actorId);
      room.status = 'closed';
      room.members = [];
      return true;
    }),
  };
}
