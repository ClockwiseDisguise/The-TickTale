import type { AccountId, GameId } from '@ticktale/core';
import { RoomError } from './errors.js';
import type { Room, RoomActor, RoomMember } from './room.js';

export function requireMember(room: Room, id: AccountId): RoomMember {
  const member = room.members.find((candidate) => candidate.accountId === id);
  if (!member) throw new RoomError('not-member', 'account is not a room member');
  return member;
}

export function requireHost(room: Room, actorId: AccountId): void {
  requireMember(room, actorId);
  if (room.hostId !== actorId) throw new RoomError('forbidden', 'only the host may perform this action');
}

export function isHumanStoryteller(room: Pick<Room, 'storyteller'>, accountId: AccountId): boolean {
  return room.storyteller.kind === 'human' && room.storyteller.accountId === accountId;
}

export function requireStoryteller(room: Room, actorId: AccountId): void {
  requireMember(room, actorId);
  if (!isHumanStoryteller(room, actorId)) throw new RoomError('forbidden', 'only the storyteller may perform this action');
}

export function requirePreparationController(room: Room, actorId: AccountId): void {
  if (room.storyteller.kind === 'ai') requireHost(room, actorId);
  else requireStoryteller(room, actorId);
}

/** 入座/移动共用规则：空座位才能去，说书人永远不占玩家位。 */
export function takeSeat(room: Room, id: AccountId, seat: number): boolean {
  const member = requireMember(room, id);
  if (room.storyteller.kind === 'pending') throw new RoomError('role-conflict', 'choose a storyteller before taking seats');
  if (!Number.isInteger(seat) || seat < 1 || seat > room.seatCount) throw new RoomError('invalid-seat', 'seat is outside this room');
  if (isHumanStoryteller(room, id)) throw new RoomError('role-conflict', 'storyteller cannot take a player seat');
  if (member.seat === seat) return false;
  if (room.members.some((candidate) => candidate.seat === seat)) throw new RoomError('seat-occupied', 'seat is already occupied');
  member.seat = seat;
  return true;
}

export function leaveSeat(room: Room, id: AccountId): boolean {
  const member = requireMember(room, id);
  if (member.seat === null) return false;
  member.seat = null;
  return true;
}

/** 踢出/拉黑不能绕过职务转让；房主本人离开走 leave 的明确规则。 */
export function requireRemovable(room: Room, targetId: AccountId): void {
  if (targetId === room.hostId || isHumanStoryteller(room, targetId)) {
    throw new RoomError('role-conflict', 'transfer host or storyteller authority before removal');
  }
}

export function assertIdentifier(value: string): void {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new RoomError('invalid-room', 'invalid room or account identifier');
  }
}

export function assertRoomCode(value: string): void {
  if (typeof value !== 'string' || !/^\d{6}$/.test(value)) {
    throw new RoomError('invalid-room', 'room code must be six digits');
  }
}

/** 房号生成器只能落在 100000–999999；越界视为宿主配置故障。 */
export function assertGeneratedRoomCode(value: string): void {
  if (typeof value !== 'string' || !/^[1-9]\d{5}$/.test(value)) {
    throw new RoomError('invalid-configuration', 'generated room code must be between 100000 and 999999');
  }
}

/** 对局 id 由宿主生成；房间域只收窄成可安全落库/进事件的标识符。 */
export function assertGeneratedGameId(value: GameId): void {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new RoomError('invalid-configuration', 'generated game id must be a 1-128 character identifier');
  }
}

/** 密钥原文不修剪：前导/尾随空格不是合法可见字符，避免悄悄改变凭证。 */
export function normalizeRoomKey(value: string): string {
  if (!isRoomKey(value)) {
    throw new RoomError('invalid-room', 'room key must contain 4-16 visible ASCII characters');
  }
  return value;
}

export function isRoomKey(value: unknown): value is string {
  return typeof value === 'string' && /^[\x21-\x7e]{4,16}$/.test(value);
}

export function normalizeTitle(value: string): string {
  const title = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if (!title || [...title].length > 64 || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) {
    throw new RoomError('invalid-room', 'room title must contain 1-64 visible Unicode code points');
  }
  return title;
}

/** 昵称已由账号服务规范化；这里只核对宿主给的快照，不另造身份来源。 */
export function actorSnapshot(actor: RoomActor): RoomActor {
  assertIdentifier(actor.accountId);
  const name = actor.displayName;
  if (typeof name !== 'string' || !name || name !== name.trim() || name !== name.normalize('NFC')
    || [...name].length > 24 || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)) {
    throw new RoomError('invalid-room', 'actor must contain a valid account display name');
  }
  return { accountId: actor.accountId, displayName: name, ...(actor.avatar ? { avatar: actor.avatar } : {}) };
}

export function readRoomTime(now: () => number): number {
  const value = now();
  if (!Number.isSafeInteger(value) || value < 0) throw new RoomError('invalid-configuration', 'invalid room clock');
  return value;
}
