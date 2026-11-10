import { expect, it } from 'vitest';
import { apiErrorCodeSchema, invitationCodeSchema, registerRequestSchema } from '../src/index.js';

const registration = { username: 'guest', email: 'guest@qq.com', displayName: '受邀玩家', password: 'password-123', captchaId: 'challenge', captcha: 'ABCD' };
const invitation = { id: 'invite-1', code: 'ABCDEFGHJK', kind: 'usage', maxUses: 1, usedCount: 0, createdBy: 'admin-1', createdAt: 1000, expiresAt: 604801000, revokedAt: null };

it('rejects token credentials and accepts code-based and ordinary registration', () => {
  expect(registerRequestSchema.safeParse(registration).success).toBe(true);
  expect(registerRequestSchema.safeParse({ ...registration, invitationCode: 'ABCDEFGHJK' }).success).toBe(true);
  for (const input of [{ invitationToken: 'A'.repeat(43) }, { invitationToken: 'A'.repeat(43), invitationCode: 'ABCDEFGHJK' }, { role: 'admin' }]) {
    expect(registerRequestSchema.safeParse({ ...registration, ...input }).success).toBe(false);
  }
});

it('requires every invitation record to carry a code while retaining audit fields and deadlines', () => {
  expect(invitationCodeSchema.safeParse(invitation).success).toBe(true);
  expect(invitationCodeSchema.safeParse({ ...invitation, usedAt: 2000, usedBy: 'reader', usedByProfile: { username: 'reader', displayName: '旅人' } }).success).toBe(true);
  expect(invitationCodeSchema.safeParse({ ...invitation, code: null }).success).toBe(false);
  expect(invitationCodeSchema.safeParse({ ...invitation, tokenHash: 'obsolete' }).success).toBe(false);
});

it('does not publish obsolete token error codes', () => {
  expect(apiErrorCodeSchema.safeParse('registration-invitation-invalid').success).toBe(false);
  expect(apiErrorCodeSchema.safeParse('registration-invitation-not-found').success).toBe(false);
});
