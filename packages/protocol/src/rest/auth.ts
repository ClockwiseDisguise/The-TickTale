import { z } from 'zod';
import { accountProfileSchema, avatarDataUrlSchema, recordsVisibilitySchema } from '../dto/account.js';
import { timestampSchema } from '../schemas/common.js';
import { registrationInvitationTokenSchema } from './registration-invitations.js';

// 网络层负责类型、体积和字段白名单；用户名/昵称规范化与密码强度由 accounts 裁定。
const usernameInput = z.string().min(1).max(128);
const emailInput = z.string().min(1).max(254);
const passwordInput = z.string().min(1).max(256);
const displayNameInput = z.string().min(1).max(256);
// 图形验证码答案只做网络层限长；4–6 位字母数字与大小写规则由签发端裁定。
const captchaIdInput = z.string().min(1).max(64);
const captchaAnswerInput = z.string().min(1).max(16);

export const registerRequestSchema = z.strictObject({
  username: usernameInput, email: emailInput, displayName: displayNameInput, password: passwordInput,
  invitationCode: z.string().min(1).max(64).optional(),
  captchaId: captchaIdInput, captcha: captchaAnswerInput,
  invitationToken: registrationInvitationTokenSchema.optional(),
}).refine(input => input.invitationCode === undefined || input.invitationToken === undefined, {
  message: 'provide only one registration invitation',
});
export const loginRequestSchema = z.strictObject({
  username: usernameInput, password: passwordInput, browserId: z.string().min(16).max(128).regex(/^[A-Za-z0-9_-]+$/).optional(), captchaId: captchaIdInput, captcha: captchaAnswerInput,
});
export const updateDisplayNameRequestSchema = z.strictObject({ displayName: displayNameInput });
export const updateAvatarRequestSchema = z.strictObject({ avatar: avatarDataUrlSchema });
export const updateRecordsVisibilityRequestSchema = z.strictObject({ recordsVisibility: recordsVisibilitySchema });
export const registerResponseSchema = accountProfileSchema;
export const currentAccountResponseSchema = accountProfileSchema;
/** 原始令牌由 HTTP 宿主写入安全 Cookie，JSON 响应只带资料与过期时间。 */
export const loginResponseSchema = z.strictObject({ profile: accountProfileSchema, expiresAt: timestampSchema });
export const logoutResponseSchema = z.strictObject({ ok: z.literal(true) });
/** 验证码明文只留在服务端；客户端只拿 SVG Data URL、挑战 id 与过期时间。 */
export const captchaChallengeSchema = z.strictObject({
  id: captchaIdInput,
  image: z.string().startsWith('data:image/svg+xml;base64,').max(8192),
  expiresAt: timestampSchema,
});

export type RegisterRequest = z.infer<typeof registerRequestSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type LoginResponse = z.infer<typeof loginResponseSchema>;
export type CaptchaChallenge = z.infer<typeof captchaChallengeSchema>;
export type UpdateDisplayNameRequest = z.infer<typeof updateDisplayNameRequestSchema>;
export type UpdateAvatarRequest = z.infer<typeof updateAvatarRequestSchema>;
export type UpdateRecordsVisibilityRequest = z.infer<typeof updateRecordsVisibilityRequestSchema>;

export const registrationModeSchema = z.enum(['disabled', 'invite', 'open']);
export const publicConfigSchema = z.strictObject({
  registrationMode: registrationModeSchema,
});
export type PublicConfigDto = z.infer<typeof publicConfigSchema>;
export type RegistrationMode = z.infer<typeof registrationModeSchema>;
