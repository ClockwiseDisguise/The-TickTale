import { randomBytes, randomUUID } from 'node:crypto';
import type { AccountProfileDto } from '@ticktale/protocol';
import { RoomError } from '@ticktale/room';
import { createRateLimiter } from '../../interfaces/http/rate-limit.js';
import { readCookie } from '../../interfaces/http/cookies.js';
import type { GuestTracking } from '../records/guest-usage.js';

const idleMs = 24 * 60 * 60_000;
type Entry = { profile: AccountProfileDto; lastSeen: number; source: string };

/** 联机游客只存在于房间服务进程内。公开的成员 ID 不能用于恢复会话。 */
export function createRoomGuests(cookieName: string, now: () => number, onOpen?: () => void, tracking?: GuestTracking) {
  const name = cookieName + '_room_guest';
  const sessions = new Map<string, Entry>();
  const actors = new Map<string, Entry>();
  const creation = createRateLimiter({ max: 30, windowMs: 60_000 });
  const joins = createRateLimiter({ max: 120, windowMs: 60_000 });
  function drop(token: string, entry: Entry, reason: 'exit' | 'expired' = 'expired') {
    tracking?.close(entry.profile.id, reason);
    sessions.delete(token);
    actors.delete(entry.profile.id);
  }
  function resolve(header?: string) {
    const token = readCookie(header, name);
    const entry = token && sessions.get(token);
    if (!entry) return;
    const time = now();
    if (time - entry.lastSeen >= idleMs) { drop(token, entry); return; }
    entry.lastSeen = time;
    tracking?.touch(entry.profile.id);
    return entry.profile;
  }
  return {
    name, resolve,
    resume(id: string) { if (actors.has(id)) tracking?.enter(id, 'room'); },
    sessionCount() {
      const cutoff = now() - idleMs;
      return [...sessions.values()].filter(entry => entry.lastSeen > cutoff).length;
    },
    open(header: string | undefined, displayName: string, source: string) {
      const previous = resolve(header);
      if (previous) {
        tracking?.enter(previous.id, 'room');
        return { profile: previous, token: readCookie(header, name)! };
      }
      const limit = creation.consume('open:' + source, now());
      if (!limit.allowed || sessions.size >= 10_000) throw new RoomError('rate-limited', 'guest session limit', limit.retryAfterMs || 60_000);
      const id = 'guest-' + randomUUID();
      const profile: AccountProfileDto = {
        id, guest: true, displayName, username: 'guest', email: id + '@guest.invalid',
        avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null,
        createdAt: now(), recordsVisibility: 'private', tutorialSeen: true, role: 'user',
      };
      const token = randomBytes(32).toString('base64url');
      const entry = { profile, lastSeen: profile.createdAt, source };
      sessions.set(token, entry);
      actors.set(id, entry);
      tracking?.enter(id, 'room');
      onOpen?.();
      return { profile, token };
    },
    revoke(header?: string) {
      const token = readCookie(header, name);
      const entry = token && sessions.get(token);
      if (entry) drop(token, entry, 'exit');
      return !!token;
    },
    // 两个传输入口共用来源额度，切换 WebSocket 或重新申请游客不能重置计数。
    guard(id: string, action: 'room.create' | 'room.join') {
      const entry = actors.get(id);
      if (!entry) throw new RoomError('forbidden', 'guest session expired');
      const limit = (action === 'room.create' ? creation : joins).consume(action + ':' + entry.source, now());
      if (!limit.allowed) throw new RoomError('rate-limited', 'guest action limit', limit.retryAfterMs);
    },
    async expire(reclaim: (isLive: (id: string) => boolean) => Promise<void>) {
      const cutoff = now() - idleMs;
      for (const [token, entry] of sessions) if (entry.lastSeen <= cutoff) drop(token, entry);
      // 上次回收可能遇到正在开局的房间，周期性复查避免留下不可恢复的空房。
      await reclaim(id => actors.has(id));
    },
  };
}
export type RoomGuests = ReturnType<typeof createRoomGuests>;
