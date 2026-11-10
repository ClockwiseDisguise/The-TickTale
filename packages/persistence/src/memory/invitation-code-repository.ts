import type { InvitationCode, InvitationCodeRepository } from '@ticktale/accounts';

export function createInMemoryInvitationCodeRepository(): InvitationCodeRepository {
  const rows = new Map<string, InvitationCode>();
  const idsByCode = new Map<string, string>();
  return {
    async insert(invitation) {
      if (rows.has(invitation.id) || idsByCode.has(invitation.code)) return false;
      rows.set(invitation.id, { ...invitation });
      idsByCode.set(invitation.code, invitation.id);
      return true;
    },
    async list({ offset, limit }) {
      const sorted = [...rows.values()].sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
      return { invitations: sorted.slice(offset, offset + limit).map(row => ({ ...row })), total: sorted.length };
    },
    async revoke(id, now) {
      const row = rows.get(id);
      if (!row) return undefined;
      const updated = { ...row, revokedAt: row.revokedAt ?? now };
      rows.set(id, updated);
      return { ...updated };
    },
    async consume(code, now) {
      // No await between checking and replacing the row: one JS turn consumes one use.
      const id = idsByCode.get(code);
      const row = id === undefined ? undefined : rows.get(id);
      if (!row || row.revokedAt !== null || row.expiresAt !== null && row.expiresAt <= now || row.maxUses !== null && row.usedCount >= row.maxUses) return undefined;
      const updated = { ...row, usedCount: row.usedCount + 1 };
      rows.set(row.id, updated);
      return { ...updated };
    },
    async release(code) {
      const id = idsByCode.get(code);
      const row = id === undefined ? undefined : rows.get(id);
      if (row && row.usedCount > 0) rows.set(row.id, { ...row, usedCount: row.usedCount - 1 });
    },
  };
}
