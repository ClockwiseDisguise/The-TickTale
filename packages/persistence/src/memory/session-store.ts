import type { SessionRecord, SessionStore } from '@ticktale/accounts';

export function createInMemorySessionStore(now: () => number = Date.now): SessionStore {
  const sessions = new Map<string, SessionRecord>();
  const expire = () => { for (const [key, value] of sessions) if (value.expiresAt <= now()) sessions.delete(key); };
  return {
    async find(tokenHash) { expire(); const value = sessions.get(tokenHash); return value ? { ...value } : undefined; },
    async insert(session) { expire(); if (sessions.has(session.tokenHash)) return false; sessions.set(session.tokenHash, { ...session }); return true; },
    async delete(tokenHash) { sessions.delete(tokenHash); },
  };
}
