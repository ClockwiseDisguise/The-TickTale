import { projectTable } from './table/roster.js';
import type { AccountId, RoleId, RoomId, SetupComposition, SetupIssue } from '@ticktale/core';
import type { GameTimes } from './timing.js';
import type { DeliveryDelay } from './delivery-clock.js';
import { copyAiSpeechConfig, type AiSpeechConfig } from './ai-speech.js';

export type SpectatorVisibility = 'public' | 'storyteller';
export type RoomState = 'lobby' | 'playing' | 'finished' | 'closed';
export type RoomStoryteller =
  | { readonly kind: 'human'; readonly accountId: AccountId }
  | { readonly kind: 'ai' };

/**
 * 房间选定的剧本。`id` / `name` 供展示，`roles` 与人数范围原样交给 core
 * 的开局校验；剧本里的角色允许尚未实现（core 只要求实际入座的角色已注册）。
 */
export interface RoomScript {
  readonly id: string;
  readonly name: string;
  readonly roles: readonly RoleId[];
  readonly minPlayers: number;
  readonly maxPlayers: number;
}

/** 说书人给某个座位预设的角色；只在配置面板里可见，不进公开投影。 */
export interface RoomRolePreset {
  readonly seat: number;
  readonly role: RoleId;
  readonly outsiderAdjustment?: number;
  /** 角色 `setup.requirements` 的值，按 requirement id 保存。 */
  readonly choices?: Readonly<Record<string, RoleId>>;
}

/** Atomic preparation draft submitted at formal distribution. */
export interface RoomStartConfiguration {
  readonly seatCount: number;
  readonly script: RoomScript;
  readonly times: GameTimes;
  readonly rolePresets: readonly RoomRolePreset[];
  /** 先保留爪牙名额，待恶魔或小怪宝持有者确定后再选邻座。 */
  readonly reservedMinion?: 'marionette';
}

/** 说书人配置面板里的单个准备期选择器。 */
export interface RoomSetupRequirementView {
  readonly optional?: true;
  readonly kind?: 'seat';
  readonly id: string;
  readonly prompt: string;
  readonly candidates: readonly RoleId[];
  readonly value?: RoleId;
}

/** 预设角色加角色声明的选择器；候选与当前值只说书人可见。 */
export interface RoomRolePresetView extends RoomRolePreset {
  readonly outsiderAdjustmentOptions?: readonly number[];
  readonly requirements: readonly RoomSetupRequirementView[];
}

/** 尚未完成的准备期选择；只说书人可见，不携带候选。 */
export interface RoomPendingChoice {
  readonly seat: number;
  readonly requirementId: string;
  readonly prompt: string;
}

/**
 * 准备进度聚合。所有成员可见，只含布尔值与总开关；逐座角色与待办选择
 * 在 `RoomConfigurationView`（说书人专用）。
 */
export interface RoomStartReadiness {
  readonly scriptSelected: boolean;
  readonly seatCountInRange: boolean;
  readonly allSeatsOccupied: boolean;
  readonly allSeatsPreset: boolean;
  readonly assignmentValid: boolean;
  readonly canStart: boolean;
}

/** 所有成员可见的准备快照：剧本是公开信息，角色预设与待办选择不在其中。 */
export interface RoomSetupView {
  readonly deliveryDelay: DeliveryDelay;
  readonly aiSpeech: AiSpeechConfig;
  readonly times: GameTimes;
  readonly script: RoomScript | null;
  readonly seatCount: number;
  readonly readiness: RoomStartReadiness;
}

/** 说书人专用快照：逐座角色预设、选择器与待办选择。 */
export interface RoomConfigurationView extends RoomSetupView {
  readonly confirmRoutineActions?: boolean;
  readonly reservedMinion?: RoomStartConfiguration['reservedMinion'];
  readonly canReserveMarionette?: boolean;
  readonly distribution: { readonly current: SetupComposition; readonly target: SetupComposition | null };
  readonly setupIssues: readonly SetupIssue[];
  readonly presetCandidates: readonly { readonly seat: number; readonly roles: readonly RoleId[] }[];
  readonly rolePresets: readonly RoomRolePresetView[];
  readonly pendingChoices: readonly RoomPendingChoice[];
}

/** 已认证宿主提供的身份快照；不得从客户端请求体原样构造。 */
export interface RoomActor {
  readonly accountId: AccountId;
  readonly displayName: string;
  readonly guest?: true;
  /** 账号头像的独立资源 URL；缺席表示使用占位头像。 */
  readonly avatar?: string;
  /** 入房时冻结的头像框素材 id；素材本身由账号侧目录换算，未设置时不出现。 */
  readonly avatarFrameId?: string;
  /** 入房时冻结的聊天气泡主题 id；素材本身由账号侧目录换算，未设置时不出现。 */
  readonly bubbleThemeId?: string;
  /** 入房时冻结的牌背素材 id；素材本身由账号侧目录换算，未设置表示内置牌背。 */
  readonly cardBackId?: string;
}

export interface RoomMember extends RoomActor {
  /** 服务端补位的 AI 座位：仅补位接口新增；clearAiSeats、kick、removeSeat、缩座与最后真人离开时删除。 */
  readonly ai?: true;
  /** AI 座位锁定的人设卡 id；昵称由人设卡提供，入座时写入 displayName。 */
  personaId?: string;
  /** 独立分配的 AI 头像编号；不随人设变更。 */
  readonly aiAvatarId?: number;
  /** null 表示未占玩家座位；说书人必须保持 null。 */
  seat: number | null;
  readonly joinedAt: number;
}

/**
 * 服务端房间记录。房主和说书人是独立身份标记，不与“玩家/旁观者”拼成单一枚举。
 * `script` 与 `rolePresets` 是准备阶段配置：剧本公开，预设角色只说书人可见。
 * 开局后座位、剧本与预设一起冻结，正常结算进入 `finished`，中止则直接关闭。
 */
export interface Room {
  table?: import('./table/roster.js').TableRoster;
  confirmRoutineActions?: boolean;
  deliveryDelay: DeliveryDelay;
  /** 旧房间记录可缺省，公开准备快照回退到均衡预设。 */
  aiSpeech?: AiSpeechConfig;
  times?: GameTimes;
  readonly id: RoomId;
  /** 仅供进程内区别同一毫秒复用房号的两次建房，不进入公开投影。 */
  readonly instanceId?: number;
  title: string;
  status: RoomState;
  hostId: AccountId;
  storyteller: RoomStoryteller;
  /** Private billing/configuration owner, independent of subsequent host transfers. */
  aiOwnerId?: AccountId;
  seatCount: number;
  /** 按当前座位编号排序的稳定标识；旧房间在首次调整时补齐。 */
  seatIds?: string[];
  readonly memberLimit: number;
  spectatorVisibility: SpectatorVisibility;
  /** 加入密钥的不可逆摘要；明文不落库，也绝不出现在 RoomView。仅准备期可轮换。 */
  keyHash?: string;
  keyVersion?: number;
  allowGuests?: boolean;
  linksEnabled?: boolean;
  script: RoomScript | null;
  rolePresets: RoomRolePreset[];
  reservedMinion?: RoomStartConfiguration['reservedMinion'];
  members: RoomMember[];
  bannedAccountIds: AccountId[];
  version: number;
  readonly createdAt: number;
  updatedAt: number;
}

export interface RoomView {
  readonly extras?: import('@ticktale/core').TableExtras;
  readonly id: RoomId;
  readonly title: string;
  readonly hasKey?: boolean;
  readonly allowGuests?: boolean;
  readonly linksEnabled?: boolean;
  readonly status: RoomState;
  readonly hostId: AccountId;
  readonly storyteller: RoomStoryteller;
  readonly seatCount: number;
  readonly seatIds?: readonly string[];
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

/** 旧房间也有确定的初始标识，公开投影不能暴露存储中的可变数组。 */
export function roomSeatIds(room: Room): string[] {
  return room.seatIds ? [...room.seatIds] : Array.from({ length: room.seatCount }, (_, i) => `seat-${i + 1}`);
}

/** 存储边界复制可变容器；修改草稿不能提前污染已提交状态。 */
export function cloneRoom(room: Room): Room {
  return {
    ...room,
    ...(room.table ? { table: structuredClone(room.table) } : {}),
    storyteller: { ...room.storyteller },
    ...(room.seatIds ? { seatIds: [...room.seatIds] } : {}),
    ...(room.times ? { times: { ...room.times } } : {}),
    deliveryDelay: { ...room.deliveryDelay },
    aiSpeech: copyAiSpeechConfig(room.aiSpeech),
    script: room.script ? { ...room.script, roles: [...room.script.roles] } : null,
    rolePresets: room.rolePresets.map((preset) => ({
      ...preset,
      ...(preset.choices ? { choices: { ...preset.choices } } : {}),
    })),
    members: room.members.map((member) => ({ ...member })),
    bannedAccountIds: [...room.bannedAccountIds],
  };
}

/** 逐字段投影；将来 Room/RoomMember 加私有属性时，也不会沿对象展开流入网络。 */
export function roomView(room: Room, actor?: AccountId, session?: import('./game-session.js').GameSession): RoomView {
  return {
    ...(room.table || (actor && room.storyteller.kind === 'human') ? { extras: projectTable(room, actor, session) } : {}),
    id: room.id, title: room.title, status: room.status, hostId: room.hostId,
    hasKey: room.keyHash !== undefined, allowGuests: room.allowGuests ?? true, linksEnabled: room.linksEnabled ?? true,
    storyteller: { ...room.storyteller },
    seatCount: room.seatCount, seatIds: roomSeatIds(room), memberLimit: room.memberLimit, spectatorVisibility: room.spectatorVisibility,
    members: room.members.map((member) => ({
      accountId: member.accountId, displayName: member.displayName, seat: member.seat, joinedAt: member.joinedAt,
      ...(member.guest === true ? { guest: true as const } : {}),
      ...(member.avatar ? { avatar: member.avatar } : {}),
      ...(member.avatarFrameId ? { avatarFrameId: member.avatarFrameId } : {}),
      ...(member.bubbleThemeId ? { bubbleThemeId: member.bubbleThemeId } : {}),
      ...(member.cardBackId ? { cardBackId: member.cardBackId } : {}),
      ...(member.ai === true ? { ai: true as const } : {}),
      ...(member.personaId ? { personaId: member.personaId } : {}),
      ...(member.aiAvatarId !== undefined ? { aiAvatarId: member.aiAvatarId } : {}),
    })),
    version: room.version, createdAt: room.createdAt, updatedAt: room.updatedAt,
  };
}

export function roomSummary(room: Room): RoomSummary {
  return {
    id: room.id, title: room.title, memberCount: room.members.length, memberLimit: room.memberLimit,
    occupiedSeats: room.members.filter((member) => member.seat !== null && member.seat <= room.seatCount).length,
    seatCount: room.seatCount, createdAt: room.createdAt,
  };
}
