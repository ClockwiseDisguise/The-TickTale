import { z } from 'zod';

/** 对外稳定码；底层异常、SQL、堆栈和存储载荷不作为 details 穿透。 */
export const apiErrorCodeSchema = z.enum([
  'invalid-request', 'unauthenticated', 'forbidden', 'rate-limited', 'internal-error',
  'invalid-username', 'invalid-email', 'invalid-display-name', 'invalid-password', 'invalid-avatar', 'username-taken', 'email-taken',
  'invalid-credentials', 'account-unavailable', 'captcha-invalid', 'captcha-expired',
  'invalid-room', 'room-not-found', 'room-closed', 'not-member', 'room-full', 'banned',
  'invalid-seat', 'seat-occupied', 'role-conflict', 'must-transfer-host',
  'must-transfer-storyteller', 'version-conflict',
]);
export const apiErrorSchema = z.strictObject({ code: apiErrorCodeSchema, message: z.string().min(1).max(256) });
export const errorResponseSchema = z.strictObject({ error: apiErrorSchema });

export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;
export type ApiError = z.infer<typeof apiErrorSchema>;
