import { z } from 'zod';
import { avatarUrlSchema } from './account.js';
import { identifierSchema, roomCodeSchema, roomTitleSchema, seatSchema, sequenceSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';
import { tableExtrasSchema, validTableSeats } from './table.js';
export { seatSchema };

export const spectatorVisibilitySchema = z.enum(['public', 'storyteller']);
export const roomStateSchema = z.enum(['lobby', 'playing', 'finished', 'closed']);
export const seatIdsSchema = z.array(identifierSchema).min(1).max(20)
  .refine(ids => new Set(ids).size === ids.length, 'duplicate seat identity');
export const memberLimitSchema = z.number().int().min(2).max(64);
export const roomMemberSchema = z.strictObject({
  accountId: identifierSchema,
  guest: z.literal(true).optional(),
  displayName: visibleTextSchema(24),
  seat: seatSchema.nullable(),
  joinedAt: timestampSchema,
  /** 账号头像的独立资源 URL；未设置时不出现，避免把空值当作一种头像。 */
  avatar: avatarUrlSchema.optional(),
  /** 入房时冻结的头像框素材 id；前端经素材目录换算成图片，未设置时不出现。 */
  avatarFrameId: identifierSchema.optional(),
  /** 入房时冻结的聊天气泡主题 id；前端经素材目录换算成样式，未设置时不出现。 */
  bubbleThemeId: identifierSchema.optional(),
  /** 入房时冻结的牌背素材 id；前端经素材目录换算成图片，未设置时使用内置牌背。 */
  cardBackId: identifierSchema.optional(),
  /** 服务端补位的 AI 座位；只在为 true 时出现，普通成员不带该字段。 */
  ai: z.literal(true).optional(),
  /** AI 座位锁定的人设卡 id；昵称已写进 displayName，与头像无关。 */
  personaId: identifierSchema.optional(),
  /** 服务端独立分配的 AI 头像编号。 */
  aiAvatarId: z.number().int().positive().optional(),
});

export const storytellerSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('human'), accountId: identifierSchema }),
  z.strictObject({ kind: z.literal('ai') }),
]);

/** 大厅与对局状态按接收者投影，旅行者阵营和申请名单仅授权可见。 */
export const roomViewSchema = z.strictObject({
  id: roomCodeSchema,
  hasKey: z.boolean().optional(),
  allowGuests: z.boolean().optional(),
  linksEnabled: z.boolean().optional(),
  title: roomTitleSchema,
  status: roomStateSchema,
  hostId: identifierSchema,
  storyteller: storytellerSchema,
  seatCount: seatSchema,
  seatIds: seatIdsSchema.optional(),
  extras: tableExtrasSchema.optional(),
  memberLimit: memberLimitSchema,
  spectatorVisibility: spectatorVisibilitySchema,
  members: z.array(roomMemberSchema).max(64),
  version: sequenceSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
}).superRefine((room, ctx) => {
  const ids = new Set(room.members.map((member) => member.accountId));
  const seats = room.members.flatMap((member) => member.seat === null ? [] : [member.seat]);
  const humanId = room.storyteller.kind === 'human' ? room.storyteller.accountId : null;
  const storyteller = room.members.find(member => member.accountId === humanId);
  if (ids.size !== room.members.length || new Set(seats).size !== seats.length
    || (room.seatIds && room.seatIds.length !== room.seatCount)
    || !validTableSeats(room) || room.members.length > room.memberLimit
    || room.updatedAt < room.createdAt
    || room.members.some((member) => member.joinedAt < room.createdAt || member.joinedAt > room.updatedAt)
    /** AI 必须占座，且不能同时是房主：AI 不经 join 进入，房主职责仍需真人承担。 */
    || room.members.some((member) => member.ai === true && (member.seat === null || member.accountId === room.hostId))
    || room.members.some((member) => member.ai !== true && (member.personaId !== undefined || member.aiAvatarId !== undefined))
    || (room.status !== 'closed' && (!ids.has(room.hostId)
      || (room.storyteller.kind === 'human' && (!storyteller || storyteller.seat !== null))))) {
    ctx.addIssue({ code: 'custom', message: 'inconsistent room snapshot' });
  }
});

export const roomSummarySchema = z.strictObject({
  id: roomCodeSchema,
  title: roomTitleSchema,
  memberCount: z.number().int().min(1).max(64),
  memberLimit: memberLimitSchema,
  occupiedSeats: z.number().int().nonnegative().max(20),
  seatCount: seatSchema,
  createdAt: timestampSchema,
}).refine((room) => room.memberCount <= room.memberLimit
  && room.occupiedSeats <= room.seatCount && room.occupiedSeats <= room.memberCount, 'inconsistent room summary');

export type RoomMemberDto = z.infer<typeof roomMemberSchema>;
export type RoomViewDto = z.infer<typeof roomViewSchema>;
export type RoomSummaryDto = z.infer<typeof roomSummarySchema>;
export type SpectatorVisibilityDto = z.infer<typeof spectatorVisibilitySchema>;
