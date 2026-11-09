import { z } from 'zod';
import { accountProfileSchema, accountStatusSchema } from '../dto/account.js';
import {
  memberLimitSchema, roomStateSchema, seatSchema, spectatorVisibilitySchema,
} from '../dto/room.js';
import { identifierSchema, roomCodeSchema, sequenceSchema, timestampSchema, visibleTextSchema } from '../schemas/common.js';

/** 管理端账号投影：自资料加状态；密码摘要不在任何协议 schema 内。 */
export const adminAccountSchema = accountProfileSchema.extend({
  status: accountStatusSchema,
});

export const adminAccountListRequestSchema = z.strictObject({
  query: z.string().trim().max(64).optional(),
  status: accountStatusSchema.optional(),
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export const adminAccountListResponseSchema = z.strictObject({
  accounts: z.array(adminAccountSchema).max(100),
  total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

export const updateAccountStatusRequestSchema = z.strictObject({
  status: accountStatusSchema,
});

/** 邮箱规范化、服务商白名单与密码强度由 accounts 裁定，这里只限长。 */
export const updateAccountEmailRequestSchema = z.strictObject({
  email: z.string().min(1).max(254),
});

export const resetAccountPasswordRequestSchema = z.strictObject({
  password: z.string().min(1).max(256),
});

export const adminAccountResponseSchema = z.strictObject({
  account: adminAccountSchema,
});

/** 后台房间投影：不含加入密钥摘要、黑名单、角色预设或成员明细。 */
export const adminRoomSchema = z.strictObject({
  id: roomCodeSchema,
  title: visibleTextSchema(64),
  status: roomStateSchema,
  hostId: identifierSchema,
  hostDisplayName: visibleTextSchema(24).nullable(),
  storytellerId: identifierSchema,
  storytellerDisplayName: visibleTextSchema(24).nullable(),
  seatCount: seatSchema,
  memberLimit: memberLimitSchema,
  spectatorVisibility: spectatorVisibilitySchema,
  memberCount: z.number().int().min(0).max(64),
  occupiedSeats: z.number().int().min(0).max(20),
  hasActiveGame: z.boolean(),
  script: z.strictObject({
    id: z.string().min(1).max(128),
    name: visibleTextSchema(64),
  }).nullable(),
  version: sequenceSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});

export const adminRoomListRequestSchema = z.strictObject({
  status: roomStateSchema.optional(),
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export const adminRoomListResponseSchema = z.strictObject({
  rooms: z.array(adminRoomSchema).max(100),
  total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

export const adminRoomResponseSchema = z.strictObject({
  room: adminRoomSchema,
});

export type AdminAccountDto = z.infer<typeof adminAccountSchema>;
export type AdminAccountListRequest = z.infer<typeof adminAccountListRequestSchema>;
export type AdminAccountListResponse = z.infer<typeof adminAccountListResponseSchema>;
export type UpdateAccountStatusRequest = z.infer<typeof updateAccountStatusRequestSchema>;
export type UpdateAccountEmailRequest = z.infer<typeof updateAccountEmailRequestSchema>;
export type ResetAccountPasswordRequest = z.infer<typeof resetAccountPasswordRequestSchema>;
export type AdminRoomDto = z.infer<typeof adminRoomSchema>;
export type AdminRoomListRequest = z.infer<typeof adminRoomListRequestSchema>;
export type AdminRoomListResponse = z.infer<typeof adminRoomListResponseSchema>;
