import type { AccountId } from '@ticktale/core';
import type { Account } from '../src/account.js';
import { createAccountService } from '../src/account-service.js';
import type {
  AdmissionPlugin, AdmissionPluginState, AdmissionPluginStateRepository,
} from '../src/admission/ports.js';
import { createInvitationCodeAdmissionPlugin } from '../src/admission/plugins/invitation-code.js';
import { createOpenAdmissionPlugin } from '../src/admission/plugins/open.js';
import { createAdmissionRegistry } from '../src/admission/registry.js';
import { createAdmissionSettings } from '../src/admission/settings.js';
import type { AdmissionSettings } from '../src/admission/settings.js';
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

/** 三种素材仓库各自持有独立 Map；保留浅快照、启停过滤与写入前检查。 */
function createCatalogTestRepository<T extends { readonly id: string; readonly disabledAt: number | null }>(
  rows: Map<string, T>, label: string,
) {
  return {
    async list(includeDisabled: boolean) {
      return [...rows.values()]
        .filter((record) => includeDisabled || record.disabledAt === null)
        .map((record) => ({ ...record }));
    },
    async find(id: string) {
      const record = rows.get(id);
      return record && { ...record };
    },
    async insert(record: T) {
      if (rows.has(record.id)) throw new Error(`${label} already exists`);
      rows.set(record.id, { ...record });
    },
    async update(record: T) {
      if (!rows.has(record.id)) throw new Error(`${label} does not exist`);
      rows.set(record.id, { ...record });
    },
    async delete(id: string) {
      rows.delete(id);
    },
  };
}

/** 状态仓库替身只放测试侧：按 plugin_id upsert 并复制读写值，遵守真实适配器的端口契约。 */
export function createMemoryAdmissionPluginStateRepository(): AdmissionPluginStateRepository {
  const rows = new Map<string, AdmissionPluginState>();
  return {
    async list() {
      return [...rows.values()]
        .sort((left, right) => left.pluginId.localeCompare(right.pluginId))
        .map((row) => ({ ...row }));
    },
    async set(pluginId, enabled, updatedBy, now) {
      const state: AdmissionPluginState = { pluginId, disabledAt: enabled ? null : now, updatedAt: now, updatedBy };
      rows.set(pluginId, state);
      return { ...state };
    },
  };
}

/** 仓库替身只放测试侧；复制读写值并执行原子判重，遵守真实适配器的端口契约。 */
export function createAccountTestKit() {
  const accountRows = new Map<AccountId, Account>();
  const sessionRows = new Map<string, SessionRecord>();
  const clock = { time: 1000 };
  let sequence = 0;
  function updateActiveAccount(id: AccountId, changes: Partial<Account>): Account | undefined {
    const record = accountRows.get(id);
    if (!record || record.status !== 'active') return undefined;
    const updated = { ...record, ...changes };
    accountRows.set(id, updated);
    return { ...updated };
  }
  const repository: AccountRepository = {
    async insertBound() { throw new Error('subject repository is not configured'); },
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
      return updateActiveAccount(id, { displayName });
    },
    async updateAvatar(id, avatar, avatarVersion) {
      return updateActiveAccount(id, { avatar, avatarVersion });
    },
    async updateAvatarFrame(id, avatarFrameId) {
      return updateActiveAccount(id, { avatarFrameId });
    },
    async clearAvatarFrameReferences(avatarFrameId) {
      for (const [id, record] of accountRows) {
        if (record.avatarFrameId === avatarFrameId) accountRows.set(id, { ...record, avatarFrameId: null });
      }
    },
    async updateBubbleTheme(id, bubbleThemeId) {
      return updateActiveAccount(id, { bubbleThemeId });
    },
    async clearBubbleThemeReferences(bubbleThemeId) {
      for (const [id, record] of accountRows) {
        if (record.bubbleThemeId === bubbleThemeId) accountRows.set(id, { ...record, bubbleThemeId: null });
      }
    },
    async updateCardBack(id, cardBackId) {
      return updateActiveAccount(id, { cardBackId });
    },
    async clearCardBackReferences(cardBackId) {
      for (const [id, record] of accountRows) {
        if (record.cardBackId === cardBackId) accountRows.set(id, { ...record, cardBackId: null });
      }
    },
    async updateLoadingAnimation(id, loadingAnimation) {
      return updateActiveAccount(id, { loadingAnimation });
    },
    async updateRecordsVisibility(id, visibility) {
      return updateActiveAccount(id, { recordsVisibility: visibility });
    },
    async updateTutorialSeen(id, tutorialSeen) {
      return updateActiveAccount(id, { tutorialSeen });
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
    async commitSession(input) {
      const current = accountRows.get(input.accountId);
      if (!current || current.status !== 'active' || current.passwordHash !== input.expectedPasswordHash
        || current.sessionEpoch !== input.sessionEpoch) return undefined;
      const { browserId, browserEpoch, observedBrowserEpoch } = input;
      if (browserId === null) return browserEpoch === null ? { ...current } : undefined;
      if (browserEpoch === null || !Number.isSafeInteger(browserEpoch)) return undefined;
      if (current.browserId === browserId && current.browserEpoch === browserEpoch
        && (observedBrowserEpoch === browserEpoch || observedBrowserEpoch + 1 === browserEpoch)) return { ...current };
      if (current.browserId === browserId || current.browserEpoch !== observedBrowserEpoch
        || browserEpoch !== observedBrowserEpoch + 1) return undefined;
      const updated = { ...current, browserId, browserEpoch };
      accountRows.set(current.id, updated);
      return { ...updated };
    },
    async bumpSessionEpoch(id) {
      const current = accountRows.get(id);
      if (!current) return undefined;
      const updated = { ...current, sessionEpoch: current.sessionEpoch + 1, browserId: null };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async updatePasswordHash(id, passwordHash) {
      const record = accountRows.get(id);
      if (!record) return undefined;
      const updated = { ...record, passwordHash, sessionEpoch: record.sessionEpoch + 1, browserId: null };
      accountRows.set(id, updated);
      return { ...updated };
    },
    async disable(id) {
      const record = accountRows.get(id);
      if (!record) return undefined;
      const updated: Account = { ...record, status: 'disabled', browserId: null,
        sessionEpoch: record.sessionEpoch + (record.status === 'active' ? 1 : 0) };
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
    async deleteByAccount(id, beforeEpoch) {
      for (const [tokenHash, record] of sessionRows) {
        if (record.accountId === id && (beforeEpoch === undefined || record.sessionEpoch < beforeEpoch)) sessionRows.delete(tokenHash);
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
  const admissionStates = createMemoryAdmissionPluginStateRepository();
  const admissions = createAdmissionSettings({
    registry: createAdmissionRegistry([
      createInvitationCodeAdmissionPlugin({ invitationCodes }),
      createOpenAdmissionPlugin(),
    ]),
    states: admissionStates,
    now: () => clock.time,
  });
  const sessionDeps = { accounts: repository, store, tokens, now: () => clock.time, lifetimeMs: 5000 };
  const sessions = createSessionService(sessionDeps);
  const frameRows = new Map<string, AvatarFrameRecord>();
  const avatarFrameRepository: AvatarFrameRepository = createCatalogTestRepository(frameRows, 'avatar frame');
  const avatarFrames = createAvatarFrameService({
    repository: avatarFrameRepository,
    accounts: repository,
    now: () => clock.time,
    frameId: () => `frame-${++sequence}`,
  });
  const themeRows = new Map<string, BubbleThemeRecord>();
  const bubbleThemeRepository: BubbleThemeRepository = createCatalogTestRepository(themeRows, 'bubble theme');
  const bubbleThemes = createBubbleThemeService({
    repository: bubbleThemeRepository,
    accounts: repository,
    now: () => clock.time,
    themeId: () => `theme-${++sequence}`,
  });
  const cardBackRows = new Map<string, CardBackRecord>();
  const cardBackRepository: CardBackRepository = createCatalogTestRepository(cardBackRows, 'card back');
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
    admissions,
    frames: avatarFrames,
    themes: bubbleThemes,
    cardBacks,
    now: () => clock.time,
    accountId: () => `account-${++sequence}` as AccountId,
  };
  const accounts = createAccountService(accountDeps);

  return {
    accounts, sessions, repository, store, passwords, tokens, clock,
    admissions, admissionStates,
    /** 任意插件列表的启停设置；与 kit 共用同一份状态行，等价于同一张状态表。 */
    admissionSettings(plugins: readonly AdmissionPlugin[]): AdmissionSettings {
      return createAdmissionSettings({
        registry: createAdmissionRegistry(plugins),
        states: admissionStates,
        now: () => clock.time,
      });
    },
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
        loadingAnimation: 'book',
        recordsVisibility: 'public',
        tutorialSeen: false,
        passwordHash: 'unused-by-session-tests',
        sessionEpoch: 0, browserEpoch: 0, browserId: null,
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
