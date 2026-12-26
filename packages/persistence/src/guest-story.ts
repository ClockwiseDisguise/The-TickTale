import type { StorySave } from './story-save.js';

/** 每个游客仅保存一个进度。key 为恢复令牌摘要，公开游客编号不能用来恢复。 */
export interface GuestStoryRecord {
  readonly key: string;
  readonly ownerId: string;
  readonly code: string;
  readonly lastSeen: number;
  readonly save: StorySave;
  readonly lock?: unknown;
}

export interface GuestStoryInfo extends Pick<GuestStoryRecord, 'key' | 'code' | 'lastSeen'> {
  readonly gameId: string;
  readonly finished: boolean;
}

export interface GuestStoryStore {
  get(key: string): Promise<GuestStoryRecord | undefined>;
  /** 新建期望版本为 0。清除后，迟到的更新不能复活旧进度。 */
  put(row: GuestStoryRecord, expectedVersion: number): Promise<boolean>;
  touch(key: string, at: number): Promise<void>;
  /** 解锁失败只更新重试状态，不能续期。 */
  setLock(key: string, lock: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  list(): Promise<GuestStoryInfo[]>;
}

export function createInMemoryGuestStoryStore(): GuestStoryStore {
  const rows = new Map<string, GuestStoryRecord>();
  return {
    async get(key) { return structuredClone(rows.get(key)); },
    async put(row, expectedVersion) {
      const previous = rows.get(row.key);
      if (row.save.version !== expectedVersion + 1 || (previous?.save.version ?? 0) !== expectedVersion) return false;
      if (previous && (previous.ownerId !== row.ownerId || previous.code !== row.code)) return false;
      rows.set(row.key, structuredClone({ ...row, lastSeen: Math.max(row.lastSeen, previous?.lastSeen ?? 0) }));
      return true;
    },
    async touch(key, at) {
      const row = rows.get(key);
      if (row && at > row.lastSeen) rows.set(key, { ...row, lastSeen: at });
    },
    async setLock(key, lock) {
      const row = rows.get(key);
      if (row) rows.set(key, { ...row, lock: structuredClone(lock) });
    },
    async remove(key) { rows.delete(key); },
    async list() {
      return Array.from(rows.values(), ({ key, code, lastSeen, save }) => ({
        key, code, lastSeen, gameId: (save.data as { gameId: string }).gameId, finished: save.finished,
      }));
    },
  };
}
