import type { InvitationCodeRepository } from '@ticktale/accounts';
import { attachMemoryInvitationStore, publicMemoryInvitation } from './invitation-store.js';

export function createInMemoryInvitationCodeRepository(): InvitationCodeRepository {
  const repository: InvitationCodeRepository = {
    insert(invitation) {
      return store.exclusive(() => {
        if (invitation.code === null) throw new Error('A generated invitation code is required');
        if (store.rows.has(invitation.id) || store.idsByCode.has(invitation.code)) return false;
        store.rows.set(invitation.id, { ...invitation, usedAt: null, usedBy: null, registrationTokenHash: null, registrationInvitationId: null });
        store.idsByCode.set(invitation.code, invitation.id);
        return true;
      });
    },
    list({ offset, limit }) {
      return store.exclusive(() => {
        const rows = [...store.rows.values()].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
        return { invitations: rows.slice(offset, offset + limit).map(publicMemoryInvitation), total: rows.length };
      });
    },
    revoke(id, now) {
      return store.exclusive(() => {
        const row = store.rows.get(id);
        if (!row) return undefined;
        const unchanged = row.registrationTokenHash !== null && (row.usedAt !== null || row.expiresAt! <= now);
        const updated = unchanged ? row : { ...row, revokedAt: row.revokedAt ?? now };
        store.rows.set(id, updated);
        return publicMemoryInvitation(updated);
      });
    },
    consume(code, now) {
      return store.exclusive(() => {
        const id = store.idsByCode.get(code);
        const row = id === undefined ? undefined : store.rows.get(id);
        if (!row || row.revokedAt !== null || row.expiresAt !== null && row.expiresAt <= now || row.maxUses !== null && row.usedCount >= row.maxUses) return undefined;
        const updated = { ...row, usedCount: row.usedCount + 1 };
        store.rows.set(row.id, updated);
        return publicMemoryInvitation(updated);
      });
    },
    release(code) {
      return store.exclusive(() => {
        const id = store.idsByCode.get(code);
        const row = id === undefined ? undefined : store.rows.get(id);
        if (row && row.usedCount > 0) store.rows.set(row.id, { ...row, usedCount: row.usedCount - 1 });
      });
    },
  };
  const store = attachMemoryInvitationStore(repository);
  return repository;
}
