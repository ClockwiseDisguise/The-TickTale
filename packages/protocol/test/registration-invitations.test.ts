import { expect, it } from 'vitest';
import * as protocol from '../src/index.js';

const token = 'a'.repeat(43);
const registration = { username: 'guest', email: 'guest@qq.com', displayName: '受邀玩家', password: 'password-123', captchaId: 'challenge', captcha: 'ABCD' };
const invitation = { id: 'invite-1', createdBy: 'admin-1', createdAt: 1000, expiresAt: 604801000, usedAt: null, usedBy: null, revokedAt: null, status: 'active' };

it('accepts an invitation on registration without allowing a caller to grant account roles', () => {
  expect(protocol.registerRequestSchema.safeParse({ ...registration, invitationToken: token }).success).toBe(true);
  expect(protocol.registerRequestSchema.safeParse(registration).success).toBe(true);
  expect(protocol.registerRequestSchema.safeParse({ ...registration, invitationToken: token, invitationCode: 'ABCDEFGHJK' }).success).toBe(false);
  expect(protocol.registerRequestSchema.safeParse({ ...registration, invitationToken: token, role: 'admin' }).success).toBe(false);
  for (const invitationToken of ['', 'short', token + 'a', '/'.repeat(43)]) {
    expect(protocol.registerRequestSchema.safeParse({ ...registration, invitationToken }).success).toBe(false);
  }
});

it('keeps invitation secrets out of administrator lists and permits them only in creation responses', () => {
  expect(protocol.registrationInvitationListResponseSchema?.safeParse({ invitations: [invitation], total: 1 }).success).toBe(true);
  expect(protocol.registrationInvitationListResponseSchema.safeParse({ invitations: [{ ...invitation, token }], total: 1 }).success).toBe(false);
  expect(protocol.registrationInvitationListResponseSchema.safeParse({ invitations: [{ ...invitation, tokenHash: 'secret' }], total: 1 }).success).toBe(false);
  expect(protocol.createRegistrationInvitationResponseSchema.safeParse({ invitation, token }).success).toBe(true);
});

it('bounds list pages and leaves invitation lifetime and usage constraints with the server', () => {
  expect(protocol.registrationInvitationListRequestSchema?.parse({})).toEqual({ offset: 0, limit: 20 });
  for (const input of [{ offset: -1 }, { limit: 0 }, { limit: 101 }, { limit: 1.5 }, { status: 'active' }]) {
    expect(protocol.registrationInvitationListRequestSchema.safeParse(input).success).toBe(false);
  }
  expect(protocol.createRegistrationInvitationRequestSchema.safeParse({}).success).toBe(true);
  expect(protocol.createRegistrationInvitationRequestSchema.safeParse({ expiresAt: 999999999, uses: 100 }).success).toBe(false);
});

it('limits public inspection to token input and expiry output', () => {
  expect(protocol.inspectRegistrationInvitationRequestSchema?.safeParse({ token }).success).toBe(true);
  expect(protocol.inspectRegistrationInvitationRequestSchema.safeParse({ token: 'bad' }).success).toBe(false);
  expect(protocol.inspectRegistrationInvitationResponseSchema.safeParse({ expiresAt: 604801000 }).success).toBe(true);
  expect(protocol.inspectRegistrationInvitationResponseSchema.safeParse({ expiresAt: 604801000, createdBy: 'admin-1' }).success).toBe(false);
  expect(protocol.apiErrorCodeSchema.safeParse('registration-invitation-invalid').success).toBe(true);
});
