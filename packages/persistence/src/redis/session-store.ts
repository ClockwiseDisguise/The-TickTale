import type { SessionRecord, SessionStore } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';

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
      return decodeSession(raw, tokenHash);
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
      await deleteKey(key(tokenHash));
    },
    async deleteByAccount(accountId, beforeEpoch) {
      if (!isAccountId(accountId)) throw new Error('invalid account id');
      // 会话键按摘要命名，没有账号索引；仅在重置密码等低频操作时扫描本前缀。
      const pattern = `${escapeGlob(keyPrefix)}*`;
      let cursor = '0';
      do {
        const reply = await client.sendCommand(['SCAN', cursor, 'MATCH', pattern, 'COUNT', '500']);
        if (!Array.isArray(reply) || reply.length !== 2
          || typeof reply[0] !== 'string' || !Array.isArray(reply[1])) {
          throw new Error('unexpected Redis SCAN reply');
        }
        cursor = reply[0];
        for (const storedKey of reply[1]) {
          if (typeof storedKey !== 'string' || !storedKey.startsWith(keyPrefix)) {
            throw new Error('unexpected Redis SCAN reply');
          }
          const raw = await client.sendCommand(['GET', storedKey]);
          if (raw === null) continue;
          const record = decodeSession(raw, storedKey.slice(keyPrefix.length));
          if (!record || record.accountId !== accountId) continue;
          if (beforeEpoch === undefined) {
            await deleteKey(storedKey);
          } else if (record.sessionEpoch < beforeEpoch) {
            // SCAN 与 GET 之间以及 GET 与删除之间均可能发生重新登录。
            const deleted = await client.sendCommand(['EVAL',
              "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",
              '1', storedKey, raw as string]);
            if (deleted !== 0 && deleted !== 1) throw new Error('unexpected Redis delete reply');
          }
        }
      } while (cursor !== '0');
    },
  };

  async function deleteKey(sessionKey: string): Promise<void> {
    const reply = await client.sendCommand(['DEL', sessionKey]);
    if (reply !== 0 && reply !== 1) throw new Error('unexpected Redis DEL reply');
  }
}

function decodeSession(raw: unknown, tokenHash: string): SessionRecord | undefined {
  let value: unknown;
  try {
    if (typeof raw !== 'string') throw new Error();
    value = JSON.parse(raw);
  } catch {
    // 不附带解析器的原始错误，它可能把存储内容塞进消息。
    throw new Error('invalid stored session');
  }
  // 仅完整、摘要匹配的历史四字段记录按过期处理，损坏记录仍报错。
  if (validBase(value) && value.tokenHash === tokenHash && Object.keys(value).length === 4) return undefined;
  if (!isSessionRecord(value) || value.tokenHash !== tokenHash) throw new Error('invalid stored session');
  return value;
}

/** MATCH 模式里的前缀必须转义，否则配置里的通配符会扫到别的键。 */
function escapeGlob(value: string): string {
  return value.replace(/[*?[\]\\]/g, '\\$&');
}

function isAccountId(value: unknown): value is AccountId {
  return typeof value === 'string' && value.length > 0;
}

function isDigest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function validBase(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return isDigest(record.tokenHash)
    && typeof record.accountId === 'string' && record.accountId.length > 0
    && typeof record.createdAt === 'number' && Number.isSafeInteger(record.createdAt) && record.createdAt >= 0
    && typeof record.expiresAt === 'number' && Number.isSafeInteger(record.expiresAt)
    && record.expiresAt > record.createdAt;
}

const validEpoch = (value: unknown): boolean =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function isSessionRecord(value: unknown): value is SessionRecord {
  if (!validBase(value) || Object.keys(value).length !== 7 || !validEpoch(value.sessionEpoch)) return false;
  return value.browserEpoch === null ? value.browserId === null
    : validEpoch(value.browserEpoch) && typeof value.browserId === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(value.browserId);
}
