import { z } from 'zod';

/** 对外稳定码；底层异常、SQL、堆栈和存储载荷不作为 details 穿透。 */
export const apiErrorCodeSchema = z.enum([
  'registration-disabled', 'game-busy', 'invalid-game', 'invalid-decision', 'stale-vote',
  'invalid-request', 'unauthenticated', 'forbidden', 'rate-limited', 'internal-error',
  'invalid-username', 'invalid-email', 'invalid-display-name', 'invalid-password', 'invalid-avatar', 'username-taken', 'email-taken',
  'invalid-credentials', 'account-unavailable', 'session-replaced', 'captcha-invalid', 'captcha-expired',
  'invalid-room', 'room-not-found', 'room-closed', 'room-started', 'wrong-room-key', 'join-cooldown',
  'not-member', 'room-full', 'banned', 'active-room',
  'invalid-seat', 'seat-occupied', 'role-conflict', 'must-transfer-host',
  'must-transfer-storyteller', 'version-conflict',
  'game-already-started', 'game-not-started', 'invalid-game-setup', 'invalid-script',
  'invalid-player-count', 'invalid-role-assignment', 'unfilled-seats',
  'invalid-game-command', 'command-not-allowed', 'game-ended', 'wrong-phase', 'day-ended', 'decision-pending',
  'invalid-nomination', 'already-nominated', 'nominator-dead',
  'decision-not-found', 'invalid-decision-answer', 'decision-not-owner', 'decision-closed',
]);
export const apiErrorSchema = z.strictObject({ code: apiErrorCodeSchema, message: z.string().min(1).max(256), retryAfterMs: z.number().int().nonnegative().optional() });
export const errorResponseSchema = z.strictObject({ error: apiErrorSchema });

export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;
export type ApiError = z.infer<typeof apiErrorSchema>;
