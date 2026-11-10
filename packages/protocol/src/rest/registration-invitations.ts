import { z } from 'zod';
import { identifierSchema, timestampSchema } from '../schemas/common.js';
import { publicAccountProfileSchema } from '../dto/account.js';

export const invitationAccountSchema = publicAccountProfileSchema.pick({ username: true, displayName: true });

/** 32 个随机字节的 base64url；只允许出现在创建响应及受邀者的注册/检查请求中。 */
export const registrationInvitationTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** 管理员可读取生命周期；令牌原文及摘要都不进入列表。 */
export const registrationInvitationSchema = z.strictObject({
  id: identifierSchema,
  createdBy: identifierSchema,
  createdByProfile: invitationAccountSchema.nullable().optional(),
  createdAt: timestampSchema,
  expiresAt: timestampSchema,
  usedAt: timestampSchema.nullable(),
  usedBy: identifierSchema.nullable(),
  usedByProfile: invitationAccountSchema.nullable().optional(),
  revokedAt: timestampSchema.nullable(),
  status: z.enum(['active', 'used', 'revoked', 'expired']),
});
export const registrationInvitationListRequestSchema = z.strictObject({
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).default(0),
  limit: z.number().int().min(1).max(100).default(20),
});
export const registrationInvitationListResponseSchema = z.strictObject({
  invitations: z.array(registrationInvitationSchema).max(100),
  total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});
export const registrationInvitationResponseSchema = z.strictObject({ invitation: registrationInvitationSchema });
export const createRegistrationInvitationRequestSchema = z.strictObject({});
export const createRegistrationInvitationResponseSchema = z.strictObject({
  invitation: registrationInvitationSchema,
  token: registrationInvitationTokenSchema,
});
export const inspectRegistrationInvitationRequestSchema = z.strictObject({ token: registrationInvitationTokenSchema });
export const inspectRegistrationInvitationResponseSchema = z.strictObject({ expiresAt: timestampSchema });

export type RegistrationInvitationDto = z.infer<typeof registrationInvitationSchema>;
export type RegistrationInvitationListRequest = z.infer<typeof registrationInvitationListRequestSchema>;
export type RegistrationInvitationListResponse = z.infer<typeof registrationInvitationListResponseSchema>;
export type RegistrationInvitationResponse = z.infer<typeof registrationInvitationResponseSchema>;
export type CreateRegistrationInvitationResponse = z.infer<typeof createRegistrationInvitationResponseSchema>;
export type InspectRegistrationInvitationRequest = z.infer<typeof inspectRegistrationInvitationRequestSchema>;
