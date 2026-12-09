import type { AccountRepository, Account } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';

/**
 * 单进程内存仓库，只用于开发和测试。读写都返回副本，判重与写入在同一
 * 同步段落内完成，满足端口的原子写入语义；进程重启即丢失全部账号。
 */
export function createInMemoryAccountRepository(): AccountRepository {
  const byId = new Map<AccountId, Account>();
  const idByUsername = new Map<string, AccountId>();
  const idByEmail = new Map<string, AccountId>();

  return {
    async findById(id) {
      const account = byId.get(id);
      return account && { ...account };
    },
    async findByUsername(username) {
      const id = idByUsername.get(username);
      const account = id === undefined ? undefined : byId.get(id);
      return account && { ...account };
    },
    async findMany(ids) {
      const rows: Account[] = [];
      for (const id of new Set(ids)) {
        const account = byId.get(id);
        if (account) rows.push({ ...account });
      }
      return rows;
    },
    async search(query, { excludeId, limit }) {
      const needle = query.toLowerCase();
      return [...byId.values()]
        .filter((account) => account.status === 'active' && account.id !== excludeId
          && (account.username.startsWith(needle) || account.displayName.toLowerCase().includes(needle)))
        .sort((left, right) => left.username.localeCompare(right.username))
        .slice(0, limit)
        .map((account) => ({ ...account }));
    },
    async list({ query, status, offset, limit }) {
      const needle = query?.trim().toLowerCase();
      const matches = [...byId.values()].filter((account) => (status === undefined || account.status === status)
        && (!needle || account.username.startsWith(needle) || account.email.startsWith(needle)
          || account.displayName.toLowerCase().includes(needle)));
      matches.sort((left, right) => right.createdAt - left.createdAt
        || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
      return { accounts: matches.slice(offset, offset + limit).map((account) => ({ ...account })), total: matches.length };
    },
    async insert(account) {
      // 撞 id 是生成器/存储故障，不能当重名吞掉；先判 id 再判用户名与邮箱。
      if (byId.has(account.id)) throw new Error('account id collision');
      if (idByUsername.has(account.username)) return 'username-taken';
      if (idByEmail.has(account.email)) return 'email-taken';
      byId.set(account.id, { ...account });
      idByUsername.set(account.username, account.id);
      idByEmail.set(account.email, account.id);
      return 'inserted';
    },
    async updateDisplayName(id, displayName) {
      const account = byId.get(id);
      if (!account || account.status !== 'active') return undefined;
      const updated: Account = { ...account, displayName };
      byId.set(id, updated);
      return { ...updated };
    },
    async updateAvatar(id, avatar, avatarVersion) {
      const account = byId.get(id);
      if (!account || account.status !== 'active') return undefined;
      const updated: Account = { ...account, avatar, avatarVersion };
      byId.set(id, updated);
      return { ...updated };
    },
    async updateAvatarFrame(id, avatarFrameId) {
      const account = byId.get(id);
      if (!account || account.status !== 'active') return undefined;
      const updated: Account = { ...account, avatarFrameId };
      byId.set(id, updated);
      return { ...updated };
    },
    async clearAvatarFrameReferences(avatarFrameId) {
      // 删除素材时清空所有账号引用；停用账号也一并清理，避免残留悬空 id。
      for (const [id, account] of byId) {
        if (account.avatarFrameId === avatarFrameId) byId.set(id, { ...account, avatarFrameId: null });
      }
    },
    async updateBubbleTheme(id, bubbleThemeId) {
      const account = byId.get(id);
      if (!account || account.status !== 'active') return undefined;
      const updated: Account = { ...account, bubbleThemeId };
      byId.set(id, updated);
      return { ...updated };
    },
    async clearBubbleThemeReferences(bubbleThemeId) {
      for (const [id, account] of byId) {
        if (account.bubbleThemeId === bubbleThemeId) byId.set(id, { ...account, bubbleThemeId: null });
      }
    },
    async updateCardBack(id, cardBackId) {
      const account = byId.get(id);
      if (!account || account.status !== 'active') return undefined;
      const updated: Account = { ...account, cardBackId };
      byId.set(id, updated);
      return { ...updated };
    },
    async clearCardBackReferences(cardBackId) {
      for (const [id, account] of byId) {
        if (account.cardBackId === cardBackId) byId.set(id, { ...account, cardBackId: null });
      }
    },
    async updateRecordsVisibility(id, recordsVisibility) {
      const account = byId.get(id);
      if (!account || account.status !== 'active') return undefined;
      const updated: Account = { ...account, recordsVisibility };
      byId.set(id, updated);
      return { ...updated };
    },
    async updateTutorialSeen(id, tutorialSeen) {
      const account = byId.get(id);
      if (!account || account.status !== 'active') return undefined;
      const updated: Account = { ...account, tutorialSeen };
      byId.set(id, updated);
      return { ...updated };
    },
    async updateEmail(id, email) {
      const account = byId.get(id);
      if (!account) return { status: 'not-found' };
      const owner = idByEmail.get(email);
      if (owner !== undefined && owner !== id) return { status: 'email-taken' };
      const updated: Account = { ...account, email };
      byId.set(id, updated);
      if (owner === undefined) {
        idByEmail.delete(account.email);
        idByEmail.set(email, id);
      }
      return { status: 'updated', account: { ...updated } };
    },
    async updatePasswordHash(id, passwordHash) {
      const account = byId.get(id);
      if (!account) return undefined;
      const updated: Account = { ...account, passwordHash };
      byId.set(id, updated);
      return { ...updated };
    },
    async disable(id) {
      const account = byId.get(id);
      if (!account) return undefined;
      const updated: Account = { ...account, status: 'disabled' };
      byId.set(id, updated);
      return { ...updated };
    },
    async enable(id) {
      const account = byId.get(id);
      if (!account) return undefined;
      const updated: Account = { ...account, status: 'active' };
      byId.set(id, updated);
      return { ...updated };
    },
    async setRole(id, role) {
      const account = byId.get(id);
      if (!account) return undefined;
      const updated: Account = { ...account, role };
      byId.set(id, updated);
      return { ...updated };
    },
    async touchLastActive(id, at) {
      const account = byId.get(id);
      if (!account) return;
      byId.set(id, { ...account, lastActiveAt: at });
    },
    async findLastActive(ids) {
      const found = new Map<AccountId, number>();
      for (const id of new Set(ids)) {
        const at = byId.get(id)?.lastActiveAt;
        if (at !== undefined && at !== null) found.set(id, at);
      }
      return found;
    },
  };
}
