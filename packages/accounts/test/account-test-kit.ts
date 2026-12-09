import type { AccountId } from '@ticktale/core';
import type { Account } from '../src/account.js';
import { createAccountService } from '../src/account-service.js';
import { createAvatarFrameService } from '../src/avatar-frames.js';
import { createPasswordHasher } from '../src/auth/password.js';
import { createSessionTokens } from '../src/auth/token.js';
import { createBubbleThemeService } from '../src/bubble-themes.js';
import { createCardBackService } from '../src/card-backs.js';
import { createInvitationCodeService } from '../src/invitations/invitation-code-service.js';
import type { InvitationCode } from '../src/invitations/invitation-code.js';
import type { InvitationCodeRepository } from '../src/invitations/ports.js';
import type {
  AccountRepository, AvatarFrameRecord, AvatarFrameRepository, BubbleThemeRecord, BubbleThemeRepository,
  CardBackRecord, CardBackRepository, SessionStore,
} from '../src/ports.js';
import { createSessionService } from '../src/session/session-service.js';
import type { SessionRecord } from '../src/session/session.js';

export const password = 'a long passphrase 🔔';
export const accountId = 'account-1' as AccountId;

/** 仓库替身只放测试侧；复制读写值并执行原子判重，遵守真实适配器的端口契约。 */
export function createAccountTestKit() {
  const accountRows = new Map<AccountId, Account>();
  const sessionRows = new Map<string, SessionRecord>();
  const clock = { time: 1000 };
  let sequence = 0;
  const repository: AccountRepository = {
    async findById(id) {
      const record = accountRows.get(id);
      return record && { ...record };
    },
    async findByUsername(username) {
      const record = [...accountRows.values()].find((account) => account.username === username);
      return record && { ...record };
    },
    async findMany(ids) {
      const rows: Account[] = [];
      for (const id of new Set(ids)) {
        const record = accountRows.get(id);
        if (record) rows.push({ ...record });
      }
      return rows;
    },
    async search(query, { excludeId, limit }) {
      const needle = query.toLowerCase();
      return [...accountRows.values()]
        .filter((account) => account.status === 'active' && account.id !== excludeId
          && (account.username.startsWith(needle) || account.displayName.toLowerCase().includes(needle)))
        .sort((left, right) => left.username.localeCompare(right.username))
        .slice(0, limit)
        .map((account) => ({ ...account }));
    },
    async list({ query, status, offset, limit }) {
      const needle = query?.trim().toLowerCase();
      const matches = [...accountRows.values()].filter((account) => (status === undefined || account.status === status)
        && (!needle || account.username.startsWith(needle) || account.email.startsWith(needle)
          || account.displayName.toLowerCase().includes(needle)));
      matches.sort((left, right) => right.createdAt - left.createdAt
        || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
      return { accounts: matches.slice(offset, offset + limit).map((account) => ({ ...account })), total: matches.length };
    },
    async insert(account) {
      if ([...accountRows.values()].some((record) => record.username === account.username)) return 'username-taken';
      if ([...accountRows.values()].some((record) => record.email === account.email)) return 'email-taken';
      if (accountRows.has(account.id)) throw new Error('account id collision');
      accountRows.set(account.id, { ...account });
      return 'inserted';
    },
    async updateDisplayName(id, displayName) {
      const record = accountRows.get(id);
      if (!record || record.status !== 'active') return undefined;
      const updated = { ...record, displayName };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async updateAvatar(id, avatar, avatarVersion) {
      const record = accountRows.get(id);
      if (!record || record.status !== 'active') return undefined;
      const updated = { ...record, avatar, avatarVersion };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async updateAvatarFrame(id, avatarFrameId) {
      const record = accountRows.get(id);
      if (!record || record.status !== 'active') return undefined;
      const updated = { ...record, avatarFrameId };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async clearAvatarFrameReferences(avatarFrameId) {
      for (const [id, record] of accountRows) {
        if (record.avatarFrameId === avatarFrameId) accountRows.set(id, { ...record, avatarFrameId: null });
      }
    },
    async updateBubbleTheme(id, bubbleThemeId) {
      const record = accountRows.get(id);
      if (!record || record.status !== 'active') return undefined;
      const updated = { ...record, bubbleThemeId };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async clearBubbleThemeReferences(bubbleThemeId) {
      for (const [id, record] of accountRows) {
        if (record.bubbleThemeId === bubbleThemeId) accountRows.set(id, { ...record, bubbleThemeId: null });
      }
    },
    async updateCardBack(id, cardBackId) {
      const record = accountRows.get(id);
      if (!record || record.status !== 'active') return undefined;
      const updated = { ...record, cardBackId };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async clearCardBackReferences(cardBackId) {
      for (const [id, record] of accountRows) {
        if (record.cardBackId === cardBackId) accountRows.set(id, { ...record, cardBackId: null });
      }
    },
    async updateRecordsVisibility(id, visibility) {
      const record = accountRows.get(id);
      if (!record || record.status !== 'active') return undefined;
      const updated = { ...record, recordsVisibility: visibility };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async updateTutorialSeen(id, tutorialSeen) {
      const record = accountRows.get(id);
      if (!record || record.status !== 'active') return undefined;
      const updated = { ...record, tutorialSeen };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async updateEmail(id, email) {
      const record = accountRows.get(id);
      if (!record) return { status: 'not-found' };
      if ([...accountRows.values()].some((candidate) => candidate.email === email && candidate.id !== id)) {
        return { status: 'email-taken' };
      }
      const updated = { ...record, email };
      accountRows.set(id, updated);
      return { status: 'updated', account: { ...updated } };
    },
    async updatePasswordHash(id, passwordHash) {
      const record = accountRows.get(id);
      if (!record) return undefined;
      const updated = { ...record, passwordHash };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async disable(id) {
      const record = accountRows.get(id);
      if (!record) return undefined;
      const updated = { ...record, status: 'disabled' as const };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async enable(id) {
      const record = accountRows.get(id);
      if (!record) return undefined;
      const updated = { ...record, status: 'active' as const };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async setRole(id, role) {
      const record = accountRows.get(id);
      if (!record) return undefined;
      const updated = { ...record, role };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async touchLastActive(id, at) {
      const record = accountRows.get(id);
      if (record) accountRows.set(id, { ...record, lastActiveAt: at });
    },
    async findLastActive(ids) {
      const found = new Map<AccountId, number>();
      for (const id of new Set(ids)) {
        const at = accountRows.get(id)?.lastActiveAt;
        if (at !== undefined && at !== null) found.set(id, at);
      }
      return found;
    },
  };
  const store: SessionStore = {
    async find(tokenHash) {
      const record = sessionRows.get(tokenHash);
      return record && { ...record };
    },
    async insert(session) {
      if (sessionRows.has(session.tokenHash)) return false;
      sessionRows.set(session.tokenHash, { ...session });
      return true;
    },
    async delete(tokenHash) {
      sessionRows.delete(tokenHash);
    },
    async deleteByAccount(id) {
      for (const [tokenHash, record] of sessionRows) {
        if (record.accountId === id) sessionRows.delete(tokenHash);
      }
    },
  };
  const passwords = createPasswordHasher();
  const tokens = createSessionTokens();
  const invitationRows = new Map<string, InvitationCode>();
  const invitationIdByCode = new Map<string, string>();
  const invitationRepository: InvitationCodeRepository = {
    async insert(invitation) {
      if (invitation.code === null || invitationRows.has(invitation.id) || invitationIdByCode.has(invitation.code)) return false;
      invitationRows.set(invitation.id, { ...invitation });
      invitationIdByCode.set(invitation.code, invitation.id);
      return true;
    },
    async list({ offset, limit }) {
      const rows = [...invitationRows.values()]
        .sort((left, right) => right.createdAt - left.createdAt || left.id.localeCompare(right.id));
      return { invitations: rows.slice(offset, offset + limit).map((row) => ({ ...row })), total: rows.length };
    },
    async revoke(id, revokedAt) {
      const row = invitationRows.get(id);
      if (!row) return undefined;
      const updated = { ...row, revokedAt: row.revokedAt ?? revokedAt };
      invitationRows.set(id, updated);
      return { ...updated };
    },
    async consume(code, at) {
      const id = invitationIdByCode.get(code);
      const row = id === undefined ? undefined : invitationRows.get(id);
      if (!row || row.revokedAt !== null
        || (row.expiresAt !== null && row.expiresAt <= at)
        || (row.maxUses !== null && row.usedCount >= row.maxUses)) return undefined;
      const updated = { ...row, usedCount: row.usedCount + 1 };
      invitationRows.set(row.id, updated);
      return { ...updated };
    },
    async release(code) {
      const id = invitationIdByCode.get(code);
      const row = id === undefined ? undefined : invitationRows.get(id);
      if (row && row.usedCount > 0) invitationRows.set(row.id, { ...row, usedCount: row.usedCount - 1 });
    },
  };
  const invitationCodes = createInvitationCodeService({
    repository: invitationRepository,
    now: () => clock.time,
    invitationId: () => `invitation-${++sequence}`,
    generateCode: () => {
      const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      return Array.from({ length: 10 }, (_, index) => alphabet[(sequence * 7 + index * 3) % alphabet.length]).join('');
    },
  });
  const sessionDeps = { accounts: repository, store, tokens, now: () => clock.time, lifetimeMs: 5000 };
  const sessions = createSessionService(sessionDeps);
  const frameRows = new Map<string, AvatarFrameRecord>();
  const avatarFrameRepository: AvatarFrameRepository = {
    async list(includeDisabled) {
      return [...frameRows.values()]
        .filter((record) => includeDisabled || record.disabledAt === null)
        .map((record) => ({ ...record }));
    },
    async find(id) {
      const record = frameRows.get(id);
      return record && { ...record };
    },
    async insert(frame) {
      if (frameRows.has(frame.id)) throw new Error('avatar frame already exists');
      frameRows.set(frame.id, { ...frame });
    },
    async update(frame) {
      if (!frameRows.has(frame.id)) throw new Error('avatar frame does not exist');
      frameRows.set(frame.id, { ...frame });
    },
    async delete(id) {
      frameRows.delete(id);
    },
  };
  const avatarFrames = createAvatarFrameService({
    repository: avatarFrameRepository,
    accounts: repository,
    now: () => clock.time,
    frameId: () => `frame-${++sequence}`,
  });
  const themeRows = new Map<string, BubbleThemeRecord>();
  const bubbleThemeRepository: BubbleThemeRepository = {
    async list(includeDisabled) {
      return [...themeRows.values()]
        .filter((record) => includeDisabled || record.disabledAt === null)
        .map((record) => ({ ...record }));
    },
    async find(id) {
      const record = themeRows.get(id);
      return record && { ...record };
    },
    async insert(theme) {
      if (themeRows.has(theme.id)) throw new Error('bubble theme already exists');
      themeRows.set(theme.id, { ...theme });
    },
    async update(theme) {
      if (!themeRows.has(theme.id)) throw new Error('bubble theme does not exist');
      themeRows.set(theme.id, { ...theme });
    },
    async delete(id) {
      themeRows.delete(id);
    },
  };
  const bubbleThemes = createBubbleThemeService({
    repository: bubbleThemeRepository,
    accounts: repository,
    now: () => clock.time,
    themeId: () => `theme-${++sequence}`,
  });
  const cardBackRows = new Map<string, CardBackRecord>();
  const cardBackRepository: CardBackRepository = {
    async list(includeDisabled) {
      return [...cardBackRows.values()]
        .filter((record) => includeDisabled || record.disabledAt === null)
        .map((record) => ({ ...record }));
    },
    async find(id) {
      const record = cardBackRows.get(id);
      return record && { ...record };
    },
    async insert(cardBack) {
      if (cardBackRows.has(cardBack.id)) throw new Error('card back already exists');
      cardBackRows.set(cardBack.id, { ...cardBack });
    },
    async update(cardBack) {
      if (!cardBackRows.has(cardBack.id)) throw new Error('card back does not exist');
      cardBackRows.set(cardBack.id, { ...cardBack });
    },
    async delete(id) {
      cardBackRows.delete(id);
    },
  };
  const cardBacks = createCardBackService({
    repository: cardBackRepository,
    accounts: repository,
    now: () => clock.time,
    cardBackId: () => `card-back-${++sequence}`,
  });
  const accountDeps = {
    repository,
    passwords,
    sessions,
    invitationCodes,
    frames: avatarFrames,
    themes: bubbleThemes,
    cardBacks,
    now: () => clock.time,
    accountId: () => `account-${++sequence}` as AccountId,
  };
  const accounts = createAccountService(accountDeps);

  return {
    accounts, sessions, repository, store, passwords, tokens, clock,
    invitationCodes, invitationRepository, invitationRows,
    avatarFrames, avatarFrameRepository, frameRows,
    bubbleThemes, bubbleThemeRepository, themeRows,
    cardBacks, cardBackRepository, cardBackRows,
    accountRows, sessionRows, accountDeps, sessionDeps,
    /** 会话测试不验证密码；认证测试经真实 register 建号，不用此桩摘要。 */
    seedAccount(overrides: Partial<Account> = {}) {
      const record: Account = {
        id: accountId,
        username: 'alice',
        email: 'alice@gmail.com',
        displayName: '爱丽丝',
        avatar: null,
        avatarVersion: null,
        avatarFrameId: null,
        bubbleThemeId: null,
        cardBackId: null,
        recordsVisibility: 'public',
        tutorialSeen: false,
        passwordHash: 'unused-by-session-tests',
        status: 'active',
        role: 'user',
        createdAt: 1000,
        lastActiveAt: null,
        ...overrides,
      };
      accountRows.set(record.id, record);
      return record;
    },
  };
}
