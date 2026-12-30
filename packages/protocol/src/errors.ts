import { z } from 'zod';

/** 对外稳定码；底层异常、SQL、堆栈和存储载荷不作为 details 穿透。 */
export const apiErrorCodeSchema = z.enum([
  'ai-model-unavailable',
  'registration-disabled', 'game-busy', 'invalid-game', 'invalid-decision', 'stale-vote',
  'invalid-request', 'invalid-configuration', 'unauthenticated', 'forbidden', 'rate-limited', 'internal-error',
  'invalid-username', 'invalid-email', 'invalid-display-name', 'invalid-password', 'invalid-avatar', 'username-taken', 'email-taken',
  'invalid-invitation-config', 'invitation-invalid',
  'admission-invalid', 'admission-incomplete', 'admission-mismatch', 'admission-plugin-not-found',
  'admission-already-used', 'admission-rate-limited', 'admission-unavailable',
  'invalid-credentials', 'account-unavailable', 'session-replaced', 'captcha-invalid', 'captcha-expired',
  'invalid-room', 'room-not-found', 'room-closed', 'room-started', 'wrong-room-key', 'join-cooldown',
  'not-member', 'room-full', 'banned', 'active-room', 'guest-not-allowed', 'room-key-required',
  'invalid-seat', 'seat-occupied', 'role-conflict', 'must-transfer-host',
  'must-transfer-storyteller', 'version-conflict',
  'game-already-started', 'game-not-started', 'invalid-game-setup', 'invalid-script',
  'invalid-player-count', 'invalid-role-assignment', 'unfilled-seats',
  'invalid-game-command', 'command-not-allowed', 'game-ended', 'wrong-phase', 'day-ended', 'decision-pending',
  'invalid-nomination', 'already-nominated', 'nominator-dead',
  'decision-not-found', 'invalid-decision-answer', 'decision-not-owner', 'decision-closed',
  'invalid-friend-search', 'invalid-friend-request', 'invalid-friend-remark', 'cannot-add-self', 'account-not-found',
  'already-friends', 'not-friends', 'friend-limit-reached', 'friend-request-exists',
  'friend-request-limit-reached', 'friend-request-not-found',
  'no-active-room', 'invitation-not-found', 'invitation-limit-reached',
  'invitation-not-available',
  'game-record-not-found', 'game-record-forbidden', 'favorite-limit-reached',
  'invalid-ai-settings', 'ai-settings-unavailable', 'ai-settings-unreadable',
  'invalid-ai-preset', 'ai-preset-not-found', 'ai-preset-limit-reached',
  'invalid-avatar-frame', 'avatar-frame-not-found', 'avatar-frame-disabled',
  'invalid-bubble-theme', 'bubble-theme-not-found', 'bubble-theme-disabled',
  'invalid-card-back', 'card-back-not-found', 'card-back-disabled',
  'script-not-found', 'script-forbidden', 'script-limit-reached',
  'script-unplayable', 'publication-limit-reached', 'publication-removed',
]);
export const apiErrorSchema = z.strictObject({ code: apiErrorCodeSchema, message: z.string().min(1).max(256), retryAfterMs: z.number().int().nonnegative().optional() });
export const errorResponseSchema = z.strictObject({ error: apiErrorSchema });

export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;
export type ApiError = z.infer<typeof apiErrorSchema>;
