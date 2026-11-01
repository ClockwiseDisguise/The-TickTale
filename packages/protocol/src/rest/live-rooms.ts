import { z } from 'zod';
import { memberLimitSchema, roomSummarySchema, roomViewSchema, seatSchema, spectatorVisibilitySchema } from '../dto/live-room.js';
import { identifierSchema } from '../schemas/common.js';

/** actor 始终来自已认证会话；targetId 是操作目标，不能替代操作者身份。 */
export const createRoomRequestSchema = z.strictObject({
  title: z.string().min(1).max(256),
  seatCount: seatSchema.optional(),
  memberLimit: memberLimitSchema.optional(),
});
export const roomRequestSchema = z.strictObject({ roomId: identifierSchema });
export const sitRequestSchema = z.strictObject({ roomId: identifierSchema, seat: seatSchema });
export const memberRequestSchema = z.strictObject({ roomId: identifierSchema, targetId: identifierSchema });
export const assignSeatRequestSchema = z.strictObject({ ...memberRequestSchema.shape, seat: seatSchema });
export const setVisibilityRequestSchema = z.strictObject({ roomId: identifierSchema, visibility: spectatorVisibilitySchema });
export const listRoomsRequestSchema = z.strictObject({
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export const roomResponseSchema = roomViewSchema;
export const listRoomsResponseSchema = z.array(roomSummarySchema).max(100);

export type CreateRoomRequest = z.infer<typeof createRoomRequestSchema>;
export type RoomRequest = z.infer<typeof roomRequestSchema>;
export type SitRequest = z.infer<typeof sitRequestSchema>;
export type MemberRequest = z.infer<typeof memberRequestSchema>;
export type AssignSeatRequest = z.infer<typeof assignSeatRequestSchema>;
export type SetVisibilityRequest = z.infer<typeof setVisibilityRequestSchema>;
export type ListRoomsRequest = z.infer<typeof listRoomsRequestSchema>;
