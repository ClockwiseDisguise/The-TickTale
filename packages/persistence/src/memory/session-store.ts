import type { SessionRecord, SessionStore } from '@ticktale/accounts';

/**
 * 单进程内存会话存储。过期判定仍归会话服务：这里只保存记录、按摘要
 * 原子判重并返回副本，不续期、不把过期记录伪装成查无会话。
 */
export function createInMemorySessionStore(): SessionStore {
  const sessions = new Map<string, SessionRecord>();

  return {
    async find(tokenHash) {
      const session = sessions.get(tokenHash);
      return session && { ...session };
    },
    async insert(session) {
      if (sessions.has(session.tokenHash)) return false;
      sessions.set(session.tokenHash, { ...session });
      return true;
    },
    async delete(tokenHash) {
      sessions.delete(tokenHash);
    },
    async deleteByAccount(accountId, beforeEpoch) {
      for (const [tokenHash, session] of sessions) {
        if (session.accountId === accountId && (beforeEpoch === undefined || session.sessionEpoch < beforeEpoch)) sessions.delete(tokenHash);
      }
    },
  };
}
