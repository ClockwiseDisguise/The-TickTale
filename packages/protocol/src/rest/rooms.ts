import { z } from 'zod';
import { aiSpeechConfigSchema, deliveryDelaySchema, scriptSchema, TIME_FIELDS, timeKeySchema } from '../dto/preparation.js';
import { memberLimitSchema, roomStateSchema, roomSummarySchema, roomViewSchema, seatSchema, spectatorVisibilitySchema } from '../dto/room.js';
import { identifierSchema, roomCodeSchema, roomKeySchema } from '../schemas/common.js';

/** 标题规范化与空白校验由房间域负责；网络层只按 64 码点限长，与公开快照一致。 */
const roomTitleInput = z.string().min(1).max(256)
  .refine((title) => [...title].length <= 64, 'room title is too long');

/** actor 始终来自已认证会话；targetId 是操作目标，不能替代操作者身份。 */
export const createRoomRequestSchema = z.strictObject({
  title: roomTitleInput,
  roomKey: roomKeySchema.optional(),
  seatCount: seatSchema.optional(),
  memberLimit: memberLimitSchema.optional(),
});
// 新邀请统一为 8 位，兼容旧版 12、23、43 位链接。是否免密由服务端记录决定。
const inviteToken = z.string().regex(/^(?:[A-Za-z0-9]{8}|[A-Za-z0-9]{12}|[A-Za-z0-9]{23}|[A-Za-z0-9_-]{43})$/);
export const roomInviteResponseSchema = z.strictObject({ token: inviteToken });
export const roomShareRequestSchema = z.strictObject({ kind: z.enum(['normal', 'bypass']) });
export const roomAccessRequestSchema = z.strictObject({
  allowGuests: z.boolean().optional(), linksEnabled: z.boolean().optional(), resetBypass: z.literal(true).optional(),
}).refine(input => Object.keys(input).length > 0);
export const roomInvitePreviewSchema = z.strictObject({
  id: roomCodeSchema, title: roomSummarySchema.shape.title,
  memberCount: roomSummarySchema.shape.memberCount, memberLimit: memberLimitSchema,
  hasKey: z.boolean(), allowGuests: z.boolean(), bypass: z.boolean(), status: roomStateSchema,
});
export type RoomInvitePreviewDto = z.infer<typeof roomInvitePreviewSchema>;

/** 免密权限由服务端按凭证确定。 */
export const joinRoomRequestSchema = z.strictObject({
  roomId: roomCodeSchema,
  roomKey: roomKeySchema.optional(),
  inviteToken: inviteToken.optional(),
});
export const roomRequestSchema = z.strictObject({ roomId: roomCodeSchema });
export const renameRoomRequestSchema = z.strictObject({ roomId: roomCodeSchema, title: roomTitleInput });
/** 房主轮换房间密钥；仅准备期由房间域校验。 */
export const setRoomKeyRequestSchema = z.strictObject({ roomId: roomCodeSchema, roomKey: roomKeySchema.nullable() });
export const chooseStorytellerRequestSchema = z.strictObject({ roomId: roomCodeSchema, kind: z.enum(['human', 'ai']) });
/** 查询当前账号所在的未结束房间；没有房间时返回 null。 */
export const mineRoomRequestSchema = z.strictObject({});
export const sitRequestSchema = z.strictObject({ roomId: roomCodeSchema, seat: seatSchema });
export const memberRequestSchema = z.strictObject({ roomId: roomCodeSchema, targetId: identifierSchema });
export const assignSeatRequestSchema = z.strictObject({ ...memberRequestSchema.shape, seat: seatSchema });
export const setVisibilityRequestSchema = z.strictObject({ roomId: roomCodeSchema, visibility: spectatorVisibilitySchema });
export const listRoomsRequestSchema = z.strictObject({
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export const roomResponseSchema = roomViewSchema;
export const activeRoomResponseSchema = z.strictObject({ activeRoom: roomViewSchema.nullable() });
export const listRoomsResponseSchema = z.array(roomSummarySchema).max(100);

export type CreateRoomRequest = z.infer<typeof createRoomRequestSchema>;
export type JoinRoomRequest = z.infer<typeof joinRoomRequestSchema>;
export type RoomRequest = z.infer<typeof roomRequestSchema>;
export type SetRoomKeyRequest = z.infer<typeof setRoomKeyRequestSchema>;
export type MineRoomRequest = z.infer<typeof mineRoomRequestSchema>;
export type SitRequest = z.infer<typeof sitRequestSchema>;
export type MemberRequest = z.infer<typeof memberRequestSchema>;
export type AssignSeatRequest = z.infer<typeof assignSeatRequestSchema>;
export type SetVisibilityRequest = z.infer<typeof setVisibilityRequestSchema>;
export type ListRoomsRequest = z.infer<typeof listRoomsRequestSchema>;

export const preparationRequestSchemas = {
  'room.setRoutineConfirmation': z.strictObject({ roomId: roomCodeSchema, confirmRoutineActions: z.boolean() }),
  'room.setDeliveryDelay': z.strictObject({ roomId: roomCodeSchema, ...deliveryDelaySchema.shape }).refine(value => value.minSeconds <= value.maxSeconds, 'minimum delay exceeds maximum'),
  'room.setAiSpeech': aiSpeechConfigSchema.extend({ roomId: roomCodeSchema }),
  'room.setTime': z.strictObject({ roomId: roomCodeSchema, key: timeKeySchema, value: z.number().int() }).refine(({ key, value }) => {
    const field = TIME_FIELDS.find(field => field.key === key)!;
    return value >= field.min && value <= field.max;
  }, 'time is outside the allowed range'),
  'room.getSetup': roomRequestSchema,
  'room.getConfiguration': roomRequestSchema,
  'room.setScript': z.strictObject({ roomId: roomCodeSchema, script: scriptSchema }),
  'room.addSeat': roomRequestSchema,
  'room.setSeatCount': z.strictObject({ roomId: roomCodeSchema, seatCount: seatSchema }),
  'room.removeSeat': sitRequestSchema,
  'room.addAiAtSeat': sitRequestSchema,
  'room.setAiPersona': z.strictObject({ roomId: roomCodeSchema, memberId: identifierSchema, personaId: identifierSchema }),
  'room.fillAiSeats': roomRequestSchema,
  'room.clearAiSeats': roomRequestSchema,
} as const;
