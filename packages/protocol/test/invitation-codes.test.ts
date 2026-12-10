import { expect, it } from 'vitest';
import { invitationCodeSchema, registerRequestSchema, serverResponseSchema, PROTOCOL_VERSION } from '../src/index.js';

const registration = {
  username: 'guest', email: 'guest@qq.com', displayName: '受邀玩家', password: 'password-123',
  captchaId: 'challenge', captcha: 'ABCD', admission: { pluginId: 'open', credentials: {} },
};
const invitation = { id: 'invite-1', code: 'ABCDEFGHJK', kind: 'usage', maxUses: 1, usedCount: 0, createdBy: 'admin-1', createdAt: 1000, expiresAt: 604801000, revokedAt: null };

it('requires an explicit admission plugin and rejects obsolete invitation fields', () => {
  expect(registerRequestSchema.safeParse(registration).success).toBe(true);
  expect(registerRequestSchema.safeParse({ ...registration, admission: { pluginId: 'invitation-code', credentials: { code: 'ABCDEFGHJK' } } }).success)
    .toBe(true);
  for (const input of [{ admission: undefined }, { invitationCode: 'ABCDEFGHJK' },
    { invitationToken: 'A'.repeat(43) }, { invitationToken: 'A'.repeat(43), invitationCode: 'ABCDEFGHJK' }, { role: 'admin' }]) {
    expect(registerRequestSchema.safeParse({ ...registration, ...input }).success).toBe(false);
  }
});

it('requires every invitation record to carry a code while retaining audit fields and deadlines', () => {
  expect(invitationCodeSchema.safeParse(invitation).success).toBe(true);
  expect(invitationCodeSchema.safeParse({ ...invitation, usedAt: 2000, usedBy: 'reader', usedByProfile: { username: 'reader', displayName: '旅人' } }).success).toBe(true);
  expect(invitationCodeSchema.safeParse({ ...invitation, code: null }).success).toBe(false);
  expect(invitationCodeSchema.safeParse({ ...invitation, tokenHash: 'obsolete' }).success).toBe(false);
});

it('rejects obsolete invitation-token error codes in server responses', () => {
  const response = { version: PROTOCOL_VERSION, kind: 'response', requestId: 'registration', ok: false,
    error: { code: 'invitation-invalid', message: 'Invalid invitation' } };
  expect(serverResponseSchema.safeParse(response).success).toBe(true);
  for (const code of ['registration-invitation-invalid', 'registration-invitation-not-found']) {
    expect(serverResponseSchema.safeParse({ ...response, error: { ...response.error, code } }).success).toBe(false);
  }
});
