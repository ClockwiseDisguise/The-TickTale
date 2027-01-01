import { randomBytes } from 'node:crypto';
import { readCookie } from './cookies.js';
import { guardRateLimitKey } from './context.js';
import { HttpError } from './errors.js';
import { createRateLimiter } from './rate-limit.js';

type Channel = 'game' | 'voice';
interface Grant {
  readonly channel: Channel;
  readonly origin: string;
  readonly cookie: string;
  readonly expiresAt: number;
  readonly timer: NodeJS.Timeout;
}

/** HTTP 已验证身份但升级请求没有携带 Cookie 时，仅为这一次握手恢复原会话。 */
export function createSocketTickets(accountName: string, guestName: string, now: () => number) {
  const pending = new Map<string, Grant>();
  const limiter = createRateLimiter({ max: 30, windowMs: 60_000 });
  const ttl = 15_000;

  // 与 authenticateRoom 的优先级一致，不保存其他业务的 Cookie。
  function sessionCookie(header?: string) {
    for (const name of [accountName, guestName]) {
      const token = readCookie(header, name);
      if (token) return name + '=' + encodeURIComponent(token);
    }
  }

  return {
    issue(actorId: string, channel: Channel, origin: string, header?: string) {
      const cookie = sessionCookie(header);
      if (!cookie) throw new HttpError(401, 'unauthenticated', 'authentication required');
      guardRateLimitKey(limiter, channel + ':' + actorId);
      if (pending.size >= 2048) throw new HttpError(429, 'rate-limited', 'too many pending tickets', ttl);
      const ticket = randomBytes(32).toString('base64url');
      const timer = setTimeout(() => pending.delete(ticket), ttl).unref();
      pending.set(ticket, { channel, origin, cookie, expiresAt: now() + ttl, timer });
      return ticket;
    },
    redeem(ticket: string, channel: Channel, origin: string, header?: string) {
      const grant = pending.get(ticket);
      if (!grant || grant.origin !== origin || grant.channel !== channel) return;
      pending.delete(ticket);
      clearTimeout(grant.timer);
      const current = sessionCookie(header);
      if (now() >= grant.expiresAt || (current && current !== grant.cookie)) return;
      return grant.cookie;
    },
    dispose() {
      for (const grant of pending.values()) clearTimeout(grant.timer);
      pending.clear();
    },
  };
}
