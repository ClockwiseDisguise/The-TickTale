import type { AccountId, RoomId } from '@ticktale/core';

export type SpectatorVisibility = 'public' | 'storyteller';
export type RoomState = 'lobby' | 'closed';

/** 已认证宿主提供的身份快照；不得从客户端请求体原样构造。 */
export interface RoomActor {
  readonly accountId: AccountId;
  readonly displayName: string;
}

export interface RoomMember extends RoomActor {
  /** null 表示未占玩家座位；说书人必须保持 null。 */
  seat: number | null;
  readonly joinedAt: number;
}

/**
 * 服务端房间记录。房主和说书人是独立身份标记，不与“玩家/旁观者”拼成单一枚举。
 * 首轮只管开局前大厅；不把尚未实现的 GameSession 塞进记录冒充运行中的对局。
 */
export interface Room {
  readonly id: RoomId;
  readonly title: string;
  status: RoomState;
  hostId: AccountId;
  storytellerId: AccountId;
  readonly seatCount: number;
  readonly memberLimit: number;
  spectatorVisibility: SpectatorVisibility;
  /** 加入密钥的不可逆摘要；明文不落库，也绝不出现在 RoomView。 */
  readonly keyHash: string;
  members: RoomMember[];
  bannedAccountIds: AccountId[];
  version: number;
  readonly createdAt: number;
  updatedAt: number;
}

export interface RoomView {
  readonly id: RoomId;
  readonly title: string;
  readonly status: RoomState;
  readonly hostId: AccountId;
  readonly storytellerId: AccountId;
  readonly seatCount: number;
  readonly memberLimit: number;
  readonly spectatorVisibility: SpectatorVisibility;
  readonly members: readonly Readonly<RoomMember>[];
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface RoomSummary {
  readonly id: RoomId;
  readonly title: string;
  readonly memberCount: number;
  readonly memberLimit: number;
  readonly occupiedSeats: number;
  readonly seatCount: number;
  readonly createdAt: number;
}

/** 存储边界复制可变容器；修改草稿不能提前污染已提交状态。 */
export function cloneRoom(room: Room): Room {
  return { ...room, members: room.members.map((member) => ({ ...member })), bannedAccountIds: [...room.bannedAccountIds] };
}

/** 逐字段投影；将来 Room/RoomMember 加私有属性时，也不会沿对象展开流入网络。 */
export function roomView(room: Room): RoomView {
  return {
    id: room.id, title: room.title, status: room.status, hostId: room.hostId, storytellerId: room.storytellerId,
    seatCount: room.seatCount, memberLimit: room.memberLimit, spectatorVisibility: room.spectatorVisibility,
    members: room.members.map((member) => ({
      accountId: member.accountId, displayName: member.displayName, seat: member.seat, joinedAt: member.joinedAt,
    })),
    version: room.version, createdAt: room.createdAt, updatedAt: room.updatedAt,
  };
}

export function roomSummary(room: Room): RoomSummary {
  return {
    id: room.id, title: room.title, memberCount: room.members.length, memberLimit: room.memberLimit,
    occupiedSeats: room.members.filter((member) => member.seat !== null).length,
    seatCount: room.seatCount, createdAt: room.createdAt,
  };
}
