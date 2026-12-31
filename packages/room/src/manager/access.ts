import type { AccountId, RoomId } from '@ticktale/core';
import { copyAiSpeechConfig } from '../ai-speech.js';
import { createRoomCommandQueue } from '../command-queue.js';
import { DEFAULT_DELIVERY_DELAY } from '../delivery-clock.js';
import { RoomError } from '../errors.js';
import { unavailableInvitation, type createRoomInvitations } from '../invitations.js';
import {
  actorSnapshot, assertGeneratedRoomCode, assertIdentifier, isReturningHuman, isRoomKey,
  normalizeRoomKey, normalizeTitle, readRoomTime, requireHost, requireMember,
} from '../lobby.js';
import { assertRoomAction } from '../room-state.js';
import { roomSummary, roomView, type Room, type RoomActor, type RoomView } from '../room.js';
import type { RoomSessions, RoomTransactions } from './lifecycle.js';
import { canJoinRunningRoom, projectTable, supportsTable } from '../table/roster.js';
import type { RoomManager, RoomManagerDeps } from './types.js';

const ROOM_ID_ATTEMPTS = 8;
/** 当前进程内共享，避免两个 manager 使用同一仓库时分配重复的房间实例号。 */
let nextRoomInstance = 0;

type Access = Pick<RoomManager,
  'create' | 'list' | 'active' | 'get' | 'peek' | 'join' | 'joinByInvitation' | 'access' | 'share' | 'preview' | 'rename' | 'setKey'>;
type AccessDeps = Pick<RoomManagerDeps, 'repository' | 'now' | 'joinThrottle' | 'keys' | 'roomId' | 'registry'>;

/** 创建和入房按账号互斥，凭证校验后再进入房间写队列。已在房内的真人可以直接重连。 */
export function createRoomAccess(deps: AccessDeps, rooms: RoomTransactions,
  invitations: ReturnType<typeof createRoomInvitations>, games: RoomSessions): Access {
  const enabled = supportsTable(deps.registry);
  const view = (room: Room, actor: AccountId) => roomView(room, enabled ? actor : undefined, games.sessions.get(room.id));
  function assertJoinable(room: Room) {
    if (!enabled || !canJoinRunningRoom(room) || !games.sessions.get(room.id)?.initialized || games.sessions.get(room.id)?.closed)
      assertRoomAction(room, 'lobby');
  }
  const { find, change, changeIn, loadLobby, loadReadable, queue, writing } = rooms;
  /** 单房间限制是账号级不变量，与房间写队列分开，避免与房间锁交叉等待。 */
  const accountQueue = createRoomCommandQueue();
  const accountKey = (accountId: AccountId): RoomId => `account:${accountId}` as RoomId;
  /** 已结束（finished）的房间不占用玩家的单房间名额。 */
  const findActiveRoom = async (accountId: AccountId): Promise<Room | undefined> => {
    const rooms = await deps.repository.list();
    const entries = rooms.flatMap(room => {
      const member = room.members.find((candidate) => candidate.accountId === accountId);
      return member && (room.status === 'lobby' || room.status === 'playing')
        ? [{ room, joinedAt: member.joinedAt }] : [];
    });
    entries.sort((left, right) => right.joinedAt - left.joinedAt
      || right.room.createdAt - left.room.createdAt
      || (left.room.id < right.room.id ? 1 : left.room.id > right.room.id ? -1 : 0));
    return entries[0]?.room;
  };
  const assertNoOtherActiveRoom = async (accountId: AccountId, except?: RoomId): Promise<void> => {
    const active = await findActiveRoom(accountId);
    if (active && active.id !== except) {
      throw new RoomError('active-room', 'account already belongs to another active room');
    }
  };

  /** 只有实际提交的密钥才占用尝试次数。昂贵的验证留在房间写队列外。 */
  const verifyKey = async (id: RoomId, accountId: AccountId, key: string, hash: string) => {
    const now = readRoomTime(deps.now);
    const reserved = await deps.joinThrottle.reserve(id, accountId, now);
    if (reserved > 0) throw new RoomError('join-cooldown', 'too many room key attempts', reserved);
    let matches: boolean;
    try {
      matches = isRoomKey(key) && await deps.keys.verify(key, hash);
    } catch (error) {
      await deps.joinThrottle.reset(id, accountId);
      throw error;
    }
    if (!matches) {
      const locked = await deps.joinThrottle.recordFailure(id, accountId, now);
      if (locked > 0) throw new RoomError('join-cooldown', 'too many wrong room keys', locked);
      throw new RoomError('wrong-room-key', 'invalid room key');
    }
    await deps.joinThrottle.reset(id, accountId);
  };

  const findInvitedRoom = async (id: RoomId, token: string) => {
    if (invitations.resolve(token).id !== id) throw unavailableInvitation();
    const room = await deps.repository.find(id);
    if (!room || room.status === 'closed') throw unavailableInvitation();
    return { room, bypass: invitations.resolve(token, room).bypass };
  };

  /** 手动、分享链接和已验证的站内邀请都要通过同一条成员写入路径。 */
  const joinRoom = async (id: RoomId, actor: RoomActor, credential: 'friend' | { roomKey?: string; inviteToken?: string }) => {
    const member = actorSnapshot(actor);
    const token = credential === 'friend' ? undefined : credential.inviteToken;
    const load = async () => token === undefined ? find(id) : (await findInvitedRoom(id, token)).room;
    const current = await load();
    const reload = async () => {
      const room = await load();
      if (room.instanceId !== current.instanceId) throw new RoomError('room-not-found', 'room has been replaced');
      return room;
    };
    const isMember = (room: Room) => isReturningHuman(room, member.accountId);
    const reconnect = async (): Promise<RoomView | null> => {
      const room = await reload();
      if (room.bannedAccountIds.includes(member.accountId)) throw new RoomError('banned', 'account is banned from this room');
      return isMember(room) ? view(room, member.accountId) : null;
    };
    if (isMember(current)) {
      // 进行中的引擎写入可能暂停等待玩家，此时重连只读，不能排在引擎之后。
      const reconnected = writing(id) || current.status !== 'lobby'
        ? await reconnect() : await queue.run(id, reconnect);
      if (reconnected) return reconnected;
    }
    return accountQueue.run(accountKey(member.accountId), async () => {
      const lobby = await reload();
      if (isMember(lobby)) {
        if (lobby.bannedAccountIds.includes(member.accountId)) throw new RoomError('banned', 'account is banned from this room');
        return view(lobby, member.accountId);
      }
      await assertNoOtherActiveRoom(member.accountId, id);
      assertJoinable(lobby);
      const bypass = credential === 'friend' || (token !== undefined && invitations.resolve(token, lobby).bypass);
      if (!bypass && lobby.keyHash !== undefined) {
        if (!credential.roomKey) throw new RoomError(token ? 'room-key-required' : 'wrong-room-key', 'room key required');
        await verifyKey(id, member.accountId, credential.roomKey, lobby.keyHash);
      }
      // 在写队列中重新解析凭证、检查当前密钥与成员限制，避免校验期间撤销或换房。
      return changeIn(async () => {
        const room = await reload();
        assertJoinable(room);
        return room;
      }, id, (room, joinedAt) => {
        if (!bypass && room.keyHash !== undefined && (room.keyVersion !== lobby.keyVersion || room.keyHash !== lobby.keyHash)) {
          throw new RoomError(token && !credential.roomKey ? 'room-key-required' : 'wrong-room-key', 'room key changed');
        }
        if (room.bannedAccountIds.includes(member.accountId)) throw new RoomError('banned', 'account is banned from this room');
        if (isMember(room)) return false;
        if (member.guest && room.allowGuests === false) throw new RoomError('guest-not-allowed', 'new guests are disabled');
        if (room.members.length >= room.memberLimit) throw new RoomError('room-full', 'room is full');
        room.members.push({ ...member, seat: null, joinedAt });
        return true;
      }, undefined, true).then(async () => view(await reload(), member.accountId));
    });
  };

  return {
    async create(actor, input) {
      const owner = actorSnapshot(actor);
      const title = normalizeTitle(input.title);
      const roomKey = input.roomKey === undefined ? undefined : normalizeRoomKey(input.roomKey);
      const seatCount = input.seatCount ?? 5;
      const memberLimit = input.memberLimit ?? 32;
      if (!Number.isInteger(seatCount) || seatCount < 1 || seatCount > 20
        || !Number.isInteger(memberLimit) || memberLimit < 2 || memberLimit > 64) {
        throw new RoomError('invalid-room', 'invalid seat or member capacity');
      }
      const keyHash = roomKey === undefined ? undefined : await deps.keys.hash(roomKey);
      return accountQueue.run(accountKey(owner.accountId), async () => {
        await assertNoOtherActiveRoom(owner.accountId);
        for (let attempt = 0; attempt < ROOM_ID_ATTEMPTS; attempt += 1) {
          const id = deps.roomId();
          assertGeneratedRoomCode(id);
          const now = readRoomTime(deps.now);
          const room: Room = {
            id, instanceId: ++nextRoomInstance, title, status: 'lobby', hostId: owner.accountId,
            storyteller: { kind: 'human', accountId: owner.accountId },
            seatCount, seatIds: Array.from({ length: seatCount }, (_, i) => `seat-${i + 1}`), memberLimit, spectatorVisibility: 'public',
            ...(keyHash !== undefined ? { keyHash } : {}), allowGuests: true, linksEnabled: true,
            script: null, rolePresets: [], deliveryDelay: { ...DEFAULT_DELIVERY_DELAY },
            aiSpeech: copyAiSpeechConfig(),
            members: [{ ...owner, seat: null, joinedAt: now }], bannedAccountIds: [],
            version: 0, createdAt: now, updatedAt: now,
          };
          const inserted = await queue.run(id, async () => {
            if (!await deps.repository.insert(room)) return false;
            invitations.revoke(id);
            return true;
          });
          if (inserted) return view(room, owner.accountId);
        }
        throw new RoomError('room-id-conflict', 'could not allocate a unique room code');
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
      return rooms.filter((room) => room.status === 'lobby' && room.keyHash !== undefined && !room.bannedAccountIds.includes(viewerId))
        .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        .slice(offset, offset + limit).map(roomSummary);
    },
    async active(viewerId) {
      assertIdentifier(viewerId);
      const room = await findActiveRoom(viewerId);
      return room ? view(room, viewerId) : null;
    },
    async get(id, actorId) {
      const room = await find(id);
      assertRoomAction(room, 'read');
      requireMember(room, actorId);
      return view(room, actorId);
    },
    async peek(id) {
      return roomView(await find(id));
    },
    joinByInvitation: (id, actor) => joinRoom(id, actor, 'friend'),
    join: (id, actor, roomKey, inviteToken) => joinRoom(id, actor, { roomKey, inviteToken }),
    access(id, actorId, { allowGuests, linksEnabled, resetBypass }) {
      return changeIn(loadLobby, id, room => {
        requireHost(room, actorId);
        const guests = allowGuests ?? room.allowGuests ?? true;
        const links = linksEnabled ?? room.linksEnabled ?? true;
        if (!resetBypass && guests === (room.allowGuests ?? true) && links === (room.linksEnabled ?? true)) return false;
        room.allowGuests = guests;
        room.linksEnabled = links;
        return true;
      }, resetBypass ? () => invitations.revoke(id, true) : undefined);
    },
    async share(id, actorId, kind) {
      await loadLobby(id);
      if (writing(id)) throw new RoomError('game-busy', 'room writer is unavailable');
      return queue.run(id, async () => {
        const room = await loadLobby(id);
        requireHost(room, actorId);
        return invitations.share(room, kind);
      });
    },
    async preview(token) {
      const { room, bypass } = await findInvitedRoom(invitations.resolve(token).id, token);
      const preview = roomView(room);
      return { room: enabled && canJoinRunningRoom(room) ? { ...preview, extras: projectTable(room) } : preview, bypass };
    },
    rename: (id, actorId, title) => changeIn(loadReadable, id, (room) => {
      requireHost(room, actorId);
      const next = normalizeTitle(title);
      if (room.title === next) return false;
      room.title = next;
      return true;
    }),
    setKey: (id, actorId, roomKey) => change(id, async (room) => {
      requireHost(room, actorId);
      if (roomKey === null) {
        if (room.keyHash === undefined) return false;
        delete room.keyHash;
        return true;
      }
      const next = normalizeRoomKey(roomKey);
      // Argon2 摘要带随机盐，不能用 hash 相等判断；同钥时保持幂等、不推版本。
      if (room.keyHash !== undefined && await deps.keys.verify(next, room.keyHash)) return false;
      room.keyHash = await deps.keys.hash(next);
      return true;
    }),
  };
}
