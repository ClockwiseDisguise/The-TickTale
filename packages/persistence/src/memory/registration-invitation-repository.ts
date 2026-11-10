import type { AccountRepository, InvitationCodeRepository, RegistrationInvitation, RegistrationInvitationRepository } from '@ticktale/accounts';
import { createInMemoryInvitationCodeRepository } from './invitation-code-repository.js';
import { memoryInvitationStore, type StoredInvitation } from './invitation-store.js';

const view = (row: StoredInvitation): RegistrationInvitation => ({ id: row.registrationInvitationId!, tokenHash: row.registrationTokenHash!, createdBy: row.createdBy,
  createdAt: row.createdAt, expiresAt: row.expiresAt!, usedAt: row.usedAt, usedBy: row.usedBy, revokedAt: row.revokedAt });
export function createInMemoryRegistrationInvitationRepository(
  accounts: AccountRepository, codes: InvitationCodeRepository = createInMemoryInvitationCodeRepository(),
): RegistrationInvitationRepository {
  const store = memoryInvitationStore(codes);
  const active = (row: StoredInvitation, now: number) => row.usedCount === 0 && row.revokedAt === null && row.expiresAt! > now;
  return {
    insert(invitation) {
      return store.exclusive(() => {
        if (store.idsByHash.has(invitation.tokenHash) || store.idsByRegistrationId.has(invitation.id)) throw new Error('invitation collision');
        let id = invitation.id; let suffix = 0;
        while (store.rows.has(id)) id = `registration:${invitation.id}:${++suffix}`;
        store.rows.set(id, { id, code: null, kind: 'usage', maxUses: 1, usedCount: invitation.usedAt === null ? 0 : 1,
          expiresAt: invitation.expiresAt, createdBy: invitation.createdBy, createdAt: invitation.createdAt, revokedAt: invitation.revokedAt,
          usedAt: invitation.usedAt, usedBy: invitation.usedBy, registrationTokenHash: invitation.tokenHash, registrationInvitationId: invitation.id });
        store.idsByHash.set(invitation.tokenHash, id); store.idsByRegistrationId.set(invitation.id, id);
      });
    },
    findByTokenHash(hash) {
      return store.exclusive(() => { const id = store.idsByHash.get(hash); const row = id === undefined ? undefined : store.rows.get(id); return row && view(row); });
    },
    list({ offset, limit }) {
      return store.exclusive(() => {
        const rows = [...store.rows.values()].filter(row => row.registrationTokenHash !== null).map(view)
          .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
        return { invitations: rows.slice(offset, offset + limit), total: rows.length };
      });
    },
    revoke(id, now) {
      return store.exclusive(() => {
        const key = store.idsByRegistrationId.get(id); const row = key === undefined ? undefined : store.rows.get(key);
        if (!row) return undefined;
        const updated = active(row, now) ? { ...row, revokedAt: now } : row;
        store.rows.set(updated.id, updated); return view(updated);
      });
    },
    redeem(hash, account, now) {
      return store.exclusive(async () => {
        const id = store.idsByHash.get(hash); const row = id === undefined ? undefined : store.rows.get(id);
        if (!row || !active(row, now)) return 'invitation-invalid';
        const result = await accounts.insert(account);
        if (result === 'inserted') store.rows.set(row.id, { ...row, usedCount: 1, usedAt: now, usedBy: account.id });
        return result;
      });
    },
  };
}
