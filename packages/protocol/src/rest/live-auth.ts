import { z } from 'zod';
import { avatarDataUrlSchema } from '../dto/account.js';
import { accountProfileSchema } from '../dto/live-account.js';
import { timestampSchema } from '../schemas/common.js';

// 网络层负责类型、体积和字段白名单；用户名/昵称规范化与密码强度由 accounts 裁定。
const usernameInput = z.string().min(1).max(128);
const emailInput = z.string().min(1).max(254);
const passwordInput = z.string().min(1).max(256);
const displayNameInput = z.string().min(1).max(256);
// 同一浏览器标签页组共享的稳定标识；只用于区分登录来源，不是凭据。
const browserIdInput = z.string().min(16).max(128).regex(/^[A-Za-z0-9_-]+$/);

export const registerRequestSchema = z.strictObject({ username: usernameInput, email: emailInput, displayName: displayNameInput, password: passwordInput });
export const loginRequestSchema = z.strictObject({ username: usernameInput, password: passwordInput, browserId: browserIdInput.optional() });
export const updateDisplayNameRequestSchema = z.strictObject({ displayName: displayNameInput });
export const updateAvatarRequestSchema = z.strictObject({ avatar: avatarDataUrlSchema });
export const registerResponseSchema = accountProfileSchema;
export const currentAccountResponseSchema = accountProfileSchema;
/** 原始令牌由 HTTP 宿主写入安全 Cookie，JSON 响应只带资料与过期时间。 */
export const loginResponseSchema = z.strictObject({ profile: accountProfileSchema, expiresAt: timestampSchema });
export const logoutResponseSchema = z.strictObject({ ok: z.literal(true) });

export type RegisterRequest = z.infer<typeof registerRequestSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type LoginResponse = z.infer<typeof loginResponseSchema>;
export type UpdateDisplayNameRequest = z.infer<typeof updateDisplayNameRequestSchema>;
export type UpdateAvatarRequest = z.infer<typeof updateAvatarRequestSchema>;
