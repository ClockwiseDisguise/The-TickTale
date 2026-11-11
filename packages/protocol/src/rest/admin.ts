import { z } from 'zod';
import {
  accountProfileSchema, accountStatusSchema, aiPresetSchema, MAX_AI_BASE_URL_LENGTH, MAX_AI_PRESET_NAME_LENGTH,
  publicAccountProfileSchema,
} from '../dto/account.js';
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

/** 管理端预设投影：归档或失效条目保留，供管理员查看与审计。 */
export const adminAiPresetSchema = aiPresetSchema.extend({
  /** 地址修订号：baseUrl 变更或清理凭据时递增，账号侧据此丢弃旧 key。 */
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  archivedAt: timestampSchema.nullable(),
  /** 非空表示强制失效，既有账号配置已不可解析。 */
  invalidatedAt: timestampSchema.nullable(),
});

/** 网络层只校验体积与 http(s) 绝对地址形状；私网/本机、明文 http 是否放行与元数据拦截由 accounts 裁定。 */
const aiPresetBaseUrlInput = z.string().min(1).max(MAX_AI_BASE_URL_LENGTH).refine((value) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (url.protocol === 'http:' || url.protocol === 'https:')
    && !url.username && !url.password && !url.search && !url.hash;
}, 'baseUrl must be an absolute http(s) URL without credentials, query or fragment');
const aiPresetNameInput = z.string().min(1).max(MAX_AI_PRESET_NAME_LENGTH * 2);

export const createAiPresetRequestSchema = z.strictObject({
  name: aiPresetNameInput,
  baseUrl: aiPresetBaseUrlInput,
});

export const updateAiPresetRequestSchema = z.strictObject({
  name: aiPresetNameInput.optional(),
  baseUrl: aiPresetBaseUrlInput.optional(),
}).refine((input) => input.name !== undefined || input.baseUrl !== undefined, 'at least one field is required');

export const adminAiPresetListResponseSchema = z.strictObject({
  presets: z.array(adminAiPresetSchema),
});

export const aiPresetResponseSchema = z.strictObject({
  preset: adminAiPresetSchema,
});

export const deleteAiPresetResponseSchema = z.strictObject({ ok: z.literal(true) });

const invitationAccountSchema = publicAccountProfileSchema.pick({ username: true, displayName: true });

/** 邀请码只暴露生成后的值；注册消耗与撤销后的有效性由服务端判定。 */
export const invitationKindSchema = z.enum(['usage', 'time', 'permanent']);
export const invitationCodeSchema = z.strictObject({
  id: identifierSchema,
  code: z.string().regex(/^[A-HJ-NP-Z2-9]{10}$/),
  kind: invitationKindSchema,
  maxUses: z.number().int().min(1).max(10_000).nullable(),
  usedCount: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  expiresAt: timestampSchema.nullable(),
  createdBy: identifierSchema,
  createdByProfile: invitationAccountSchema.nullable().optional(),
  createdAt: timestampSchema,
  revokedAt: timestampSchema.nullable(),
  usedAt: timestampSchema.nullable().optional(),
  usedBy: identifierSchema.nullable().optional(),
  usedByProfile: invitationAccountSchema.nullable().optional(),
});

export const createInvitationCodeRequestSchema = z.strictObject({
  kind: invitationKindSchema,
  maxUses: z.number().int().min(1).max(10_000).optional(),
  expiresAt: timestampSchema.optional(),
});

export const invitationCodeListRequestSchema = z.strictObject({
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export const invitationCodeListResponseSchema = z.strictObject({
  invitations: z.array(invitationCodeSchema).max(100),
  total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

export const invitationCodeResponseSchema = z.strictObject({
  invitation: invitationCodeSchema,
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
export type AdminAiPresetDto = z.infer<typeof adminAiPresetSchema>;
export type CreateAiPresetRequest = z.infer<typeof createAiPresetRequestSchema>;
export type UpdateAiPresetRequest = z.infer<typeof updateAiPresetRequestSchema>;
export type AdminAiPresetListResponse = z.infer<typeof adminAiPresetListResponseSchema>;
export type AiPresetResponse = z.infer<typeof aiPresetResponseSchema>;
export type InvitationCodeDto = z.infer<typeof invitationCodeSchema>;
export type CreateInvitationCodeRequest = z.infer<typeof createInvitationCodeRequestSchema>;
export type InvitationCodeListRequest = z.infer<typeof invitationCodeListRequestSchema>;
export type InvitationCodeListResponse = z.infer<typeof invitationCodeListResponseSchema>;
export type InvitationCodeResponse = z.infer<typeof invitationCodeResponseSchema>;
