import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { AccountId } from '@ticktale/core';
import type { Account } from './account.js';
import { AccountError } from './errors.js';
import type { AccountInsertResult, AccountRepository } from './ports.js';
import { readTime } from './time.js';

const lifetimeMs = 7 * 24 * 60 * 60 * 1000;

/** 原文只在创建结果中出现；仓库仅持有高熵令牌的 SHA-256 摘要。 */
export interface RegistrationInvitation {
  readonly id: string;
  readonly tokenHash: string;
  readonly createdBy: AccountId;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly usedAt: number | null;
  readonly usedBy: AccountId | null;
  readonly revokedAt: number | null;
}

export interface InvitationView extends Omit<RegistrationInvitation, 'tokenHash'> {
  readonly status: 'active' | 'used' | 'revoked' | 'expired';
}

export interface RegistrationInvitationRepository {
  insert(invitation: RegistrationInvitation): Promise<void>;
  findByTokenHash(tokenHash: string): Promise<RegistrationInvitation | undefined>;
  list(input: { readonly offset: number; readonly limit: number }): Promise<{
    readonly invitations: readonly RegistrationInvitation[]; readonly total: number;
  }>;
  /** 撤销仍有效的邀请；重复撤销、已使用或过期时返回现状，不存在时返回 undefined。 */
  revoke(id: string, now: number): Promise<RegistrationInvitation | undefined>;
  /**
   * 验证有效期、账号写入和邀请消费必须是同一原子操作。任何注册失败都不能消费邀请；
   * 与其他兑换、撤销串行化，同一邀请最多建立一个账号。
   */
  redeem(tokenHash: string, account: Account, now: number): Promise<AccountInsertResult | 'invitation-invalid'>;
}

export interface RegistrationInvitationService {
  create(createdBy: AccountId): Promise<{ readonly invitation: InvitationView; readonly token: string }>;
  list(input: { readonly offset: number; readonly limit: number }): Promise<{
    readonly invitations: readonly InvitationView[]; readonly total: number;
  }>;
  revoke(id: string): Promise<InvitationView>;
  inspect(token: string): Promise<{ readonly expiresAt: number }>;
}

export interface RegistrationInvitationServiceDeps {
  readonly accounts: AccountRepository;
  readonly repository: RegistrationInvitationRepository;
  readonly now: () => number;
  readonly invitationId?: () => string;
}

export function registrationInvitationHash(token: string): string {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw invalidRegistrationInvitation();
  }
  return createHash('sha256').update(token).digest('hex');
}

export function invalidRegistrationInvitation(): AccountError {
  return new AccountError('registration-invitation-invalid', 'registration invitation is invalid');
}

export function createRegistrationInvitationService(deps: RegistrationInvitationServiceDeps): RegistrationInvitationService {
  return {
    async create(createdBy) {
      const creator = await deps.accounts.findById(createdBy);
      if (!creator || creator.status !== 'active' || creator.role !== 'admin') {
        throw new AccountError('account-unavailable', 'active administrator is required');
      }
      const createdAt = readTime(deps.now);
      const expiresAt = createdAt + lifetimeMs;
      if (!Number.isSafeInteger(expiresAt)) {
        throw new AccountError('invalid-configuration', 'invitation expiry exceeds supported time');
      }
      const token = randomBytes(32).toString('base64url');
      const invitation: RegistrationInvitation = {
        id: deps.invitationId?.() ?? randomUUID(), tokenHash: registrationInvitationHash(token),
        createdBy, createdAt, expiresAt, usedAt: null, usedBy: null, revokedAt: null,
      };
      await deps.repository.insert(invitation);
      return { invitation: invitationView(invitation, createdAt), token };
    },
    async list(input) {
      if (!Number.isSafeInteger(input.offset) || input.offset < 0
        || !Number.isInteger(input.limit) || input.limit < 1 || input.limit > 100) {
        throw new AccountError('invalid-configuration', 'invalid invitation list range');
      }
      const page = await deps.repository.list(input);
      const now = readTime(deps.now);
      return { invitations: page.invitations.map((row) => invitationView(row, now)), total: page.total };
    },
    async revoke(id) {
      const now = readTime(deps.now);
      const invitation = await deps.repository.revoke(id, now);
      if (!invitation) throw new AccountError('registration-invitation-not-found', 'registration invitation does not exist');
      return invitationView(invitation, now);
    },
    async inspect(token) {
      const invitation = await deps.repository.findByTokenHash(registrationInvitationHash(token));
      if (!invitation || invitationView(invitation, readTime(deps.now)).status !== 'active') {
        throw invalidRegistrationInvitation();
      }
      return { expiresAt: invitation.expiresAt };
    },
  };
}

function invitationView(invitation: RegistrationInvitation, now: number): InvitationView {
  const { tokenHash: _tokenHash, ...view } = invitation;
  return {
    ...view,
    status: invitation.usedAt !== null ? 'used' : invitation.revokedAt !== null ? 'revoked'
      : invitation.expiresAt <= now ? 'expired' : 'active',
  };
}
