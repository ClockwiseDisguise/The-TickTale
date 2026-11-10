import type { AccountRepository, RegistrationInvitation, RegistrationInvitationRepository } from '@ticktale/accounts';

/** 共享宿主账号仓库；串行化兑换和撤销，使 await insert 期间没有第二次消费。 */
export function createInMemoryRegistrationInvitationRepository(accounts: AccountRepository): RegistrationInvitationRepository {
  const rows = new Map<string, RegistrationInvitation>();
  const idsByHash = new Map<string, string>();
  let pending = Promise.resolve();
  function exclusive<T>(operation: () => Promise<T> | T): Promise<T> {
    const result = pending.then(operation);
    pending = result.then(() => {}, () => {});
    return result;
  }
  const active = (row: RegistrationInvitation, now: number) =>
    row.usedAt === null && row.revokedAt === null && row.expiresAt > now;

  return {
    insert(invitation) {
      return exclusive(() => {
        if (rows.has(invitation.id) || idsByHash.has(invitation.tokenHash)) throw new Error('invitation collision');
        rows.set(invitation.id, { ...invitation });
        idsByHash.set(invitation.tokenHash, invitation.id);
      });
    },
    findByTokenHash(tokenHash) {
      return exclusive(() => {
        const id = idsByHash.get(tokenHash);
        const row = id === undefined ? undefined : rows.get(id);
        return row && { ...row };
      });
    },
    list({ offset, limit }) {
      return exclusive(() => {
        const ordered = [...rows.values()].sort((left, right) => right.createdAt - left.createdAt
          || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
        return { invitations: ordered.slice(offset, offset + limit).map((row) => ({ ...row })), total: ordered.length };
      });
    },
    revoke(id, now) {
      return exclusive(() => {
        const row = rows.get(id);
        if (!row) return undefined;
        const updated = active(row, now) ? { ...row, revokedAt: now } : row;
        rows.set(id, updated);
        return { ...updated };
      });
    },
    redeem(tokenHash, account, now) {
      return exclusive(async () => {
        const id = idsByHash.get(tokenHash);
        const row = id === undefined ? undefined : rows.get(id);
        if (!row || !active(row, now)) return 'invitation-invalid';
        const result = await accounts.insert(account);
        if (result === 'inserted') rows.set(row.id, { ...row, usedAt: now, usedBy: account.id });
        return result;
      });
    },
  };
}
