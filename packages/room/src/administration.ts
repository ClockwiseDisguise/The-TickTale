import type { AccountId, GameId, RoomId } from '@ticktale/core';
import type { Room, RoomStoryteller, RoomState, SpectatorVisibility } from './room.js';

export interface RoomAdminListInput {
  readonly query?: string;
  readonly kind?: 'guest' | 'account' | 'ai' | 'mixed' | 'guest-only';
  readonly status?: RoomState;
  readonly offset?: number;
  readonly limit?: number;
}

/** 后台房间投影：不含加入密钥摘要、黑名单、角色预设或成员明细。 */
export interface RoomAdminSummary {
  readonly instanceId?: string;
  readonly peakMembers?: number;
  readonly gameIds?: readonly GameId[];
  readonly id: RoomId;
  readonly title: string;
  readonly status: RoomState;
  readonly hostId: AccountId;
  readonly hostDisplayName: string | null;
  readonly starterDisplayName?: string | null;
  readonly storyteller: RoomStoryteller;
  readonly storytellerDisplayName: string | null;
  readonly seatCount: number;
  readonly memberLimit: number;
  readonly spectatorVisibility: SpectatorVisibility;
  readonly memberCount: number;
  readonly guestCount: number;
  readonly aiCount: number;
  readonly gameId: GameId | null;
  readonly occupiedSeats: number;
  readonly hasActiveGame: boolean;
  readonly script: { readonly id: string; readonly name: string } | null;
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface RoomAdminList {
  readonly rooms: readonly RoomAdminSummary[];
  readonly total: number;
  readonly overview: { guests: number; mixed: number; ai: number; playing: number; members: number };
}

export interface RoomAdministration {
  listAll(input?: RoomAdminListInput): Promise<RoomAdminList>;
  /** 跳过房主与会话存活检查，把房间直接移出仓库；未决决策随会话一并放弃，记录不存在时返回 `room-not-found`。 */
  forceClose(roomId: RoomId, instanceId?: string): Promise<RoomAdminSummary>;
}

export function roomAdminSummary(room: Room, hasActiveGame: boolean, gameId: GameId | null = null,
  starterDisplayName: string | null = null): RoomAdminSummary {
  const displayName = (accountId: AccountId | null): string | null =>
    room.members.find((member) => member.accountId === accountId)?.displayName ?? null;
  return {
    id: room.id,
    title: room.title,
    status: room.status,
    hostId: room.hostId,
    hostDisplayName: displayName(room.hostId),
    starterDisplayName,
    storyteller: { ...room.storyteller },
    storytellerDisplayName: room.storyteller.kind === 'ai' ? 'AI 说书人' : displayName(room.storyteller.accountId),
    seatCount: room.seatCount,
    memberLimit: room.memberLimit,
    spectatorVisibility: room.spectatorVisibility,
    memberCount: room.members.length,
    guestCount: room.members.filter(member => member.guest).length,
    aiCount: room.members.filter(member => member.ai).length,
    gameId,
    occupiedSeats: room.members.filter((member) => member.seat !== null).length,
    hasActiveGame,
    script: room.script ? { id: room.script.id, name: room.script.name } : null,
    version: room.version,
    createdAt: room.createdAt,
    updatedAt: room.updatedAt,
  };
}
