import type { SessionRecord, SessionStore } from '@ticktale/accounts';

/** node-redis 的 sendCommand 可直接满足此端口；测试仅替换网络边界。 */
export interface RedisCommands {
  sendCommand(command: string[]): Promise<unknown>;
}

export interface RedisSessionStoreOptions {
  readonly keyPrefix?: string;
}

/**
 * SET NX PXAT 把唯一性与绝对过期放在同一条 Redis 命令上，不先 GET 再 SET，
 * 也不另发 EXPIRE 留下“写入成功但永不过期”的窗口。要求 Redis >= 6.2。
 */
export function createRedisSessionStore(
  client: RedisCommands,
  options: RedisSessionStoreOptions = {},
): SessionStore {
  const keyPrefix = options.keyPrefix ?? 'ticktale:session:';
  if (!keyPrefix) throw new Error('session key prefix must not be empty');
  const key = (tokenHash: string): string => {
    if (!isDigest(tokenHash)) throw new Error('invalid session digest');
    return `${keyPrefix}${tokenHash}`;
  };

  return {
    async find(tokenHash) {
      const raw = await client.sendCommand(['GET', key(tokenHash)]);
      if (raw === null) return undefined;
      let value: unknown;
      try {
        if (typeof raw !== 'string') throw new Error();
        value = JSON.parse(raw);
      } catch {
        // 不附带解析器的原始错误，它可能把存储内容塞进消息。
        throw new Error('invalid stored session');
      }
      if (!isSessionRecord(value) || value.tokenHash !== tokenHash) throw new Error('invalid stored session');
      return value;
    },
    async insert(session) {
      if (!isSessionRecord(session)) throw new Error('invalid session record');
      const reply = await client.sendCommand([
        'SET', key(session.tokenHash), JSON.stringify(session), 'NX', 'PXAT', String(session.expiresAt),
      ]);
      if (reply === 'OK') return true;
      if (reply === null) return false;
      throw new Error('unexpected Redis SET reply');
    },
    async delete(tokenHash) {
      const reply = await client.sendCommand(['DEL', key(tokenHash)]);
      if (reply !== 0 && reply !== 1) throw new Error('unexpected Redis DEL reply');
    },
  };
}

function isDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function isSessionRecord(value: unknown): value is SessionRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return Object.keys(record).length === 4
    && isDigest(record.tokenHash)
    && typeof record.accountId === 'string' && record.accountId.length > 0
    && typeof record.createdAt === 'number' && Number.isSafeInteger(record.createdAt) && record.createdAt >= 0
    && typeof record.expiresAt === 'number' && Number.isSafeInteger(record.expiresAt)
    && record.expiresAt > record.createdAt;
}
