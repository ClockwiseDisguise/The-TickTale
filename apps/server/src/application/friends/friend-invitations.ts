import type { AccountProfile, AccountService, FriendsService, PublicAccountProfile } from '@ticktale/accounts';
import { projectedPublicProfile } from '@ticktale/accounts';
import type { AccountId, RoomId } from '@ticktale/core';
import { createRoomCommandQueue, type RoomManager, type RoomView } from '@ticktale/room';
import type { InvitationRoomRepository } from './invitation-room-repository.js';
import type { ApiErrorCode } from '@ticktale/protocol';

export const MAX_OUTGOING_INVITATIONS = 10;
export const MAX_INCOMING_INVITATIONS = 50;
export const INVITATION_TTL_MS = 10 * 60_000;

interface InvitationRecord {
  readonly id: string;
  readonly fromId: AccountId;
  readonly toId: AccountId;
  readonly roomId: RoomId;
  readonly instanceId: number;
  readonly membershipVersion: number;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export interface InvitationRoomSummary {
  readonly id: string;
  readonly title: string;
  readonly memberCount: number;
  readonly memberLimit: number;
  readonly occupiedSeats: number;
  readonly seatCount: number;
  readonly createdAt: number;
}

export interface FriendInvitationView {
  readonly id: string;
  readonly from: PublicAccountProfile;
  readonly room: InvitationRoomSummary;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export interface InvitationList {
  readonly incoming: readonly FriendInvitationView[];
  readonly outgoing: readonly FriendInvitationView[];
  readonly outgoingLimit: number;
}

export interface FriendInvitationServiceDeps {
  readonly accounts: Pick<AccountService, 'getProfile'>;
  readonly friends: Pick<FriendsService, 'areFriends'>;
  readonly repository: InvitationRoomRepository;
  readonly rooms: RoomManager;
  readonly now: () => number;
  readonly invitationId: () => string;
  readonly ttlMs?: number;
  readonly maxOutgoing?: number;
  readonly maxIncoming?: number;
}

export interface CancelledInvitation {
  readonly invitationId: string;
  readonly fromId: AccountId;
  readonly toId: AccountId;
}

/** 入房失败后邀请已无可能再被接受；保留只会让收件人反复点到同一个死邀请。 */
const TERMINAL_JOIN_CODES = new Set(['banned', 'room-not-found']);

const errorCode = (error: unknown): string | undefined =>
  (error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined);

/** 邀请是进程内状态：它只对当前房间（本身也在内存）有意义，随房间关闭自然失效。 */
export interface FriendInvitationService {
  invite(inviter: AccountProfile, targetId: AccountId): Promise<{
    invitation: FriendInvitationView;
    recipientId: string;
    /** 命中已有待处理邀请时为 false，调用方不应重复推送。 */
    created: boolean;
  }>;
  list(accountId: AccountId): Promise<InvitationList>;
  /** 页头红点只需计数；与 list 使用同一可见性判断，避免把失效邀请算进去。 */
  countIncoming(accountId: AccountId): Promise<number>;
  accept(invitee: AccountProfile, invitationId: string): Promise<{
    room: RoomView;
    invitationId: string;
    inviterId: string;
    /** 入房时顺带作废的同房间其他邀请，供宿主通知对应邀请人。 */
    superseded: readonly { readonly invitationId: string; readonly inviterId: AccountId }[];
  }>;
  decline(invitee: AccountProfile, invitationId: string): Promise<{ invitationId: string; inviterId: string }>;
  cancel(inviter: AccountProfile, invitationId: string): Promise<{ invitationId: string; inviteeId: string }>;
  /** 好友关系结束时撤销双方之间的全部待处理邀请；返回被撤销的记录供宿主发事件。 */
  withFriendship<T>(a: AccountId, b: AccountId, action: () => Promise<T>): Promise<T>;
  cancelBetween(left: AccountId, right: AccountId): readonly CancelledInvitation[];
}

export class FriendInvitationError extends Error {
  constructor(readonly code: ApiErrorCode, message: string) {
    super(message);
    this.name = 'FriendInvitationError';
  }
}

const roomSummary = (room: RoomView): InvitationRoomSummary => ({
  id: room.id,
  title: room.title,
  memberCount: room.members.length,
  memberLimit: room.memberLimit,
  occupiedSeats: room.members.filter((member) => member.seat !== null).length,
  seatCount: room.seatCount,
  createdAt: room.createdAt,
});

/**
 * 好友对局邀请。邀请只记录“谁邀请谁去哪个房间”，不保存房间密钥：
 * 接受时由宿主以邀请身份入房，密钥门禁仍然存在，只是对受邀好友放行。
 */
export function createFriendInvitationService(deps: FriendInvitationServiceDeps): FriendInvitationService {
  const ttlMs = deps.ttlMs ?? INVITATION_TTL_MS;
  const maxOutgoing = deps.maxOutgoing ?? MAX_OUTGOING_INVITATIONS;
  const maxIncoming = deps.maxIncoming ?? MAX_INCOMING_INVITATIONS;
  const rows = new Map<string, InvitationRecord>();
  const relationshipQueue = createRoomCommandQueue();
  function withFriendship<T>(a: AccountId, b: AccountId, action: () => Promise<T>): Promise<T> {
    return relationshipQueue.run(JSON.stringify(a < b ? [a, b] : [b, a]) as RoomId, action);
  }
  const keyOf = (fromId: AccountId, toId: AccountId, roomId: RoomId) => JSON.stringify([fromId, toId, roomId]);
  const currentInvitation = (r: InvitationRecord) =>
    deps.repository.current(r.roomId, r.fromId, r.instanceId, r.membershipVersion);
  const notFound = () => new FriendInvitationError('invitation-not-found', 'invitation does not exist');
  const byRelation = new Map<string, string>();

  const remove = (record: InvitationRecord): void => {
    if (rows.get(record.id) !== record) return;
    rows.delete(record.id);
    const key = keyOf(record.fromId, record.toId, record.roomId);
    if (byRelation.get(key) === record.id) byRelation.delete(key);
  };
  const prune = (now: number): void => {
    for (const record of rows.values()) if (record.expiresAt <= now || !currentInvitation(record)) remove(record);
  };
  const pendingFor = (accountId: AccountId, direction: 'from' | 'to'): InvitationRecord[] =>
    [...rows.values()].filter((record) => (direction === 'from' ? record.fromId : record.toId) === accountId);

  const toView = async (record: InvitationRecord, room?: RoomView): Promise<FriendInvitationView | undefined> => {
    const from = await deps.accounts.getProfile(record.fromId);
    if (!from) return undefined;
    let current = room;
    if (!current) {
      try { current = await deps.rooms.peek(record.roomId); } catch { return undefined; }
    }
    if (rows.get(record.id) !== record || record.expiresAt <= deps.now() || !currentInvitation(record)
      || current.members.some(member => member.accountId === record.toId)) return undefined;
    return {
      id: record.id,
      from: projectedPublicProfile(from),
      room: roomSummary(current),
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
    };
  };

  const visible = async (records: readonly InvitationRecord[]): Promise<FriendInvitationView[]> => {
    const views: FriendInvitationView[] = [];
    for (const record of records) {
      const view = await toView(record);
      if (!view) { remove(record); continue; }
      views.push(view);
    }
    return views.sort((left, right) => right.createdAt - left.createdAt);
  };

  return {
    withFriendship,
    invite(inviter, targetId) {
      return withFriendship(inviter.id, targetId, async () => {
        if (inviter.id === targetId) throw new FriendInvitationError('cannot-add-self', 'cannot invite yourself');
        if (!await deps.friends.areFriends(inviter.id, targetId)) {
          throw new FriendInvitationError('not-friends', 'only friends can be invited');
        }
        const target = await deps.accounts.getProfile(targetId);
        if (!target) throw new FriendInvitationError('account-not-found', 'account is unavailable');
        const room = await deps.rooms.active(inviter.id);
        if (!room) throw new FriendInvitationError('no-active-room', 'the inviter is not in a room');
        const membership = deps.repository.membership(room, inviter.id);
        if (!membership || room.status !== 'lobby' || room.members.some((member) => member.accountId === targetId)) {
          throw new FriendInvitationError('invitation-not-available', 'room cannot accept this invitation');
        }
        const now = deps.now();
        prune(now);
        const existingId = byRelation.get(keyOf(inviter.id, targetId, room.id));
        const existing = existingId === undefined ? undefined : rows.get(existingId);
        if (existing) {
          const view = await toView(existing, room);
          if (view) return { invitation: view, recipientId: targetId, created: false };
          remove(existing);
        }
        if (pendingFor(inviter.id, 'from').length >= maxOutgoing
          || pendingFor(targetId, 'to').length >= maxIncoming) {
          throw new FriendInvitationError('invitation-limit-reached', 'too many pending invitations');
        }
        const record: InvitationRecord = {
          id: deps.invitationId(),
          fromId: inviter.id,
          toId: targetId,
          roomId: room.id, ...membership,
          createdAt: now,
          expiresAt: now + ttlMs,
        };
        rows.set(record.id, record);
        byRelation.set(keyOf(record.fromId, record.toId, record.roomId), record.id);
        const view = await toView(record, room);
        if (!view) {
          remove(record);
          throw new FriendInvitationError('invitation-not-available', 'room cannot accept this invitation');
        }
        return { invitation: view, recipientId: targetId, created: true };
      });
    },

    async list(accountId) {
      const now = deps.now();
      prune(now);
      const [incoming, outgoing] = await Promise.all([
        visible(pendingFor(accountId, 'to')),
        visible(pendingFor(accountId, 'from')),
      ]);
      return { incoming, outgoing, outgoingLimit: maxOutgoing };
    },

    async countIncoming(accountId) {
      prune(deps.now());
      return (await visible(pendingFor(accountId, 'to'))).length;
    },

    async accept(invitee, invitationId) {
      const now = deps.now();
      prune(now);
      const record = rows.get(invitationId);
      if (!record || record.toId !== invitee.id) throw new FriendInvitationError('invitation-not-found', 'invitation does not exist');
      // 邀请在发送时校验关系；关系可能在 TTL 内解除，接受时必须复核，避免旧邀请继续放行。
      if (!await deps.friends.areFriends(record.fromId, invitee.id)) {
        remove(record);
        throw new FriendInvitationError('not-friends', 'friendship ended before the invitation was accepted');
      }
      return withFriendship(record.fromId, invitee.id, async () => {
        if (rows.get(record.id) !== record) throw notFound();
        if (!await deps.friends.areFriends(record.fromId, invitee.id)) {
          remove(record);
          throw new FriendInvitationError('not-friends', 'friendship ended');
        }
        const superseded: { invitationId: string; inviterId: AccountId }[] = [];
        const check = () => {
          if (rows.get(record.id) !== record || record.expiresAt <= deps.now() || !currentInvitation(record)) {
            remove(record);
            throw notFound();
          }
        };
        check();
        const joined = await deps.repository.withPermit({
          roomId: record.roomId, toId: invitee.id,
          consume() {
            check();
            for (const other of rows.values()) {
              if (other.toId !== invitee.id || other.roomId !== record.roomId || other.instanceId !== record.instanceId) continue;
              if (other !== record) superseded.push({ invitationId: other.id, inviterId: other.fromId });
              remove(other);
            }
          },
        }, () => deps.rooms.joinByInvitation(record.roomId, {
          accountId: invitee.id,
          displayName: invitee.displayName,
          ...(invitee.avatar ? { avatar: invitee.avatar } : {}),
          ...(invitee.avatarFrameId ? { avatarFrameId: invitee.avatarFrameId } : {}),
          ...(invitee.bubbleThemeId ? { bubbleThemeId: invitee.bubbleThemeId } : {}),
          ...(invitee.cardBackId ? { cardBackId: invitee.cardBackId } : {}),
        })).catch((error: unknown) => {
          if (TERMINAL_JOIN_CODES.has(errorCode(error) ?? '')) remove(record);
          throw error;
        });
        if (!joined) {
          remove(record);
          throw notFound();
        }
        return { room: joined, invitationId: record.id, inviterId: record.fromId, superseded };
      });
    },

    async decline(invitee, invitationId) {
      const now = deps.now();
      prune(now);
      const record = rows.get(invitationId);
      if (!record || record.toId !== invitee.id) throw new FriendInvitationError('invitation-not-found', 'invitation does not exist');
      remove(record);
      return { invitationId: record.id, inviterId: record.fromId };
    },

    async cancel(inviter, invitationId) {
      const now = deps.now();
      prune(now);
      const record = rows.get(invitationId);
      if (!record || record.fromId !== inviter.id) throw new FriendInvitationError('invitation-not-found', 'invitation does not exist');
      remove(record);
      return { invitationId: record.id, inviteeId: record.toId };
    },

    cancelBetween(left, right) {
      prune(deps.now());
      const cancelled: CancelledInvitation[] = [];
      for (const record of [...rows.values()]) {
        const between = (record.fromId === left && record.toId === right)
          || (record.fromId === right && record.toId === left);
        if (!between) continue;
        remove(record);
        cancelled.push({ invitationId: record.id, fromId: record.fromId, toId: record.toId });
      }
      return cancelled;
    },
  };
}
