import { randomUUID } from 'node:crypto';
import type { AccountId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createRedisClient, createRedisSessionStore } from '../src/index.js';

/** 显式提供测试实例时才连网；只操作本测试前缀，绝不 FLUSHDB。 */
describe.skipIf(!process.env.TICKTALE_TEST_REDIS_URL)('Redis integration', () => {
  it('enforces NX, preserves the absolute TTL and deletes only its own session', async () => {
    const client = createRedisClient({
      url: process.env.TICKTALE_TEST_REDIS_URL,
      socket: { connectTimeout: 2000, reconnectStrategy: false },
    });
    // 连接失败由 connect/命令 Promise 报给测试，不另触发 EventEmitter 未处理错误。
    client.on('error', () => {});
    await client.connect();
    const prefix = `ticktale:test:${randomUUID()}:`;
    const store = createRedisSessionStore(client, { keyPrefix: prefix });
    const tokenHash = 'a'.repeat(64);
    const expiredHash = 'b'.repeat(64);
    try {
      // PXAT is evaluated against the Redis server's clock, including when it runs in a separate VM.
      const [seconds, microseconds] = await client.time();
      const now = Number(seconds) * 1000 + Math.floor(Number(microseconds) / 1000);
      const record = { sessionEpoch: 0, browserEpoch: null, browserId: null, tokenHash, accountId: 'account-1' as AccountId, createdAt: now, expiresAt: now + 10000 };
      expect(await store.insert(record)).toBe(true);
      expect(await store.insert({ ...record, accountId: 'account-2' as AccountId })).toBe(false);
      const before = await client.pTTL(`${prefix}${tokenHash}`);
      expect(before).toBeLessThanOrEqual(10000);
      expect(await store.find(tokenHash)).toEqual(record);
      const after = await client.pTTL(`${prefix}${tokenHash}`);
      expect(after).toBeGreaterThan(0);
      expect(after).toBeLessThanOrEqual(before);
      await store.insert({ ...record, tokenHash: expiredHash, createdAt: now - 1000, expiresAt: now - 1 });
      expect(await store.find(expiredHash)).toBeUndefined();
      await store.delete(tokenHash);
      await store.delete(tokenHash);
      expect(await store.find(tokenHash)).toBeUndefined();
    } finally {
      try {
        await store.delete(tokenHash);
        await store.delete(expiredHash);
      } finally {
        await client.close();
      }
    }
  });
});
