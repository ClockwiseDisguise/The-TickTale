import type { InvitationCode, InvitationCodeRepository } from '@ticktale/accounts';

/** 单进程内存邀请码仓库；判定与自增在同一同步段落内完成。 */
export function createInMemoryInvitationCodeRepository(): InvitationCodeRepository {
  const byId = new Map<string, InvitationCode>();
  const idByCode = new Map<string, string>();

  return {
    async insert(invitation) {
      if (byId.has(invitation.id) || idByCode.has(invitation.code)) return false;
      byId.set(invitation.id, { ...invitation });
      idByCode.set(invitation.code, invitation.id);
      return true;
    },
    async list({ offset, limit }) {
      const matches = [...byId.values()].sort((left, right) => right.createdAt - left.createdAt
        || (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
      return {
        invitations: matches.slice(offset, offset + limit).map((invitation) => ({ ...invitation })),
        total: matches.length,
      };
    },
    async revoke(id, revokedAt) {
      const invitation = byId.get(id);
      if (!invitation) return undefined;
      const updated: InvitationCode = { ...invitation, revokedAt: invitation.revokedAt ?? revokedAt };
      byId.set(id, updated);
      return { ...updated };
    },
    async consume(code, at) {
      const id = idByCode.get(code);
      const invitation = id === undefined ? undefined : byId.get(id);
      if (!invitation || invitation.revokedAt !== null
        || (invitation.expiresAt !== null && invitation.expiresAt <= at)
        || (invitation.maxUses !== null && invitation.usedCount >= invitation.maxUses)) {
        return undefined;
      }
      const updated: InvitationCode = { ...invitation, usedCount: invitation.usedCount + 1 };
      byId.set(invitation.id, updated);
      return { ...updated };
    },
    async release(code) {
      const id = idByCode.get(code);
      const invitation = id === undefined ? undefined : byId.get(id);
      if (!invitation || invitation.usedCount === 0) return;
      byId.set(invitation.id, { ...invitation, usedCount: invitation.usedCount - 1 });
    },
  };
}
