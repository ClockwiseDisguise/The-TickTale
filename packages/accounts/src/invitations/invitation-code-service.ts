import { randomInt, randomUUID } from 'node:crypto';
import type { AccountId } from '@ticktale/core';
import { AccountError } from '../errors.js';
import {
  INVITATION_CODE_LENGTH, normalizeInvitationCode, type InvitationCode, type InvitationCodeKind,
} from './invitation-code.js';
import type { InvitationCodePage, InvitationCodeRepository } from './ports.js';

export interface CreateInvitationCodeInput {
  readonly kind: InvitationCodeKind;
  readonly maxUses?: number;
  readonly expiresAt?: number;
}

export interface InvitationCodeListInput {
  readonly offset?: number;
  readonly limit?: number;
}

export interface InvitationCodeServiceDeps {
  readonly repository: InvitationCodeRepository;
  readonly now: () => number;
  readonly invitationId?: () => string;
  readonly generateCode?: () => string;
}

export interface InvitationCodeService {
  create(input: CreateInvitationCodeInput, createdBy: AccountId): Promise<InvitationCode & { code: string }>;
  list(input?: InvitationCodeListInput): Promise<InvitationCodePage>;
  /** 撤销后立即不能用于注册；重复撤销幂等，不存在抛 invitation-not-found。 */
  revoke(id: string): Promise<InvitationCode>;
  consume(code: string): Promise<InvitationCode & { code: string }>;
  /** 只供注册失败回滚使用；正常注册成功不调用。 */
  release(code: string): Promise<void>;
}

const MAX_USES_LIMIT = 10_000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const INSERT_ATTEMPTS = 5;

/** 邀请码用例：语义校验与生成策略在这里，原子有效性由仓库裁定。 */
export function createInvitationCodeService(deps: InvitationCodeServiceDeps): InvitationCodeService {
  const invitationId = deps.invitationId ?? (() => randomUUID());
  const generateCode = deps.generateCode ?? randomCode;

  function validate(input: CreateInvitationCodeInput): {
    kind: InvitationCodeKind; maxUses: number | null; expiresAt: number | null;
  } {
    const now = deps.now();
    if (input.kind === 'usage') {
      if (input.expiresAt !== undefined
        || !Number.isSafeInteger(input.maxUses)
        || (input.maxUses ?? 0) < 1
        || (input.maxUses ?? 0) > MAX_USES_LIMIT) {
        throw new AccountError('invalid-invitation-config', 'usage invitation requires 1-10000 uses and no expiry');
      }
      return { kind: input.kind, maxUses: input.maxUses!, expiresAt: null };
    }
    if (input.kind === 'time') {
      if (input.maxUses !== undefined
        || !Number.isSafeInteger(input.expiresAt)
        || (input.expiresAt ?? 0) <= now) {
        throw new AccountError('invalid-invitation-config', 'time invitation requires a future expiry and no use limit');
      }
      return { kind: input.kind, maxUses: null, expiresAt: input.expiresAt! };
    }
    if (input.kind === 'permanent') {
      if (input.maxUses !== undefined || input.expiresAt !== undefined) {
        throw new AccountError('invalid-invitation-config', 'permanent invitation accepts no limits');
      }
      return { kind: input.kind, maxUses: null, expiresAt: null };
    }
    throw new AccountError('invalid-invitation-config', 'invalid invitation kind');
  }

  return {
    async create(input, createdBy) {
      const limits = validate(input);
      for (let attempt = 0; attempt < INSERT_ATTEMPTS; attempt += 1) {
        const invitation: InvitationCode & { code: string } = {
          id: invitationId(),
          code: generateCode(),
          ...limits,
          usedCount: 0,
          createdBy,
          createdAt: deps.now(),
          revokedAt: null,
        };
        if (await deps.repository.insert(invitation)) return invitation;
      }
      throw new Error('failed to allocate a unique invitation code');
    },

    async list(input = {}) {
      const offset = input.offset ?? 0;
      const limit = input.limit ?? 20;
      if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new AccountError('invalid-request', 'invalid invitation list range');
      }
      return deps.repository.list({ offset, limit });
    },

    async revoke(id) {
      const invitation = await deps.repository.revoke(id, deps.now());
      if (!invitation) throw new AccountError('invitation-not-found', 'invitation does not exist');
      return invitation;
    },

    async consume(code) {
      const normalized = normalizeInvitationCode(code);
      const invitation = await deps.repository.consume(normalized, deps.now());
      if (!invitation) throw new AccountError('invitation-invalid', 'invitation code is invalid or has expired');
      return { ...invitation, code: normalized };
    },

    async release(code) {
      await deps.repository.release(normalizeInvitationCode(code));
    },
  };
}

function randomCode(): string {
  let code = '';
  for (let index = 0; index < INVITATION_CODE_LENGTH; index += 1) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}
