import type { SessionRecord } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createRedisSessionStore } from '../src/redis/session-store.js';

const tokenHash = 'a'.repeat(64);
const record: SessionRecord = { sessionEpoch: 0, browserEpoch: null, browserId: null, tokenHash, accountId: 'account-1' as AccountId, createdAt: 1000, expiresAt: 6000 };

/** 只替换外部命令边界；断言适配器发出的命令，真实 Redis 的执行另由集成测试验证。 */
function commandClient(replies: unknown[]) {
  const commands: string[][] = [];
  return {
    commands,
    async sendCommand(command: string[]) {
      commands.push(command);
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return reply;
    },
  };
}

describe('Redis session store', () => {
  it('失效旧四字段记录但仍拒绝损坏的旧记录', async () => {
    const old = { tokenHash, accountId: record.accountId, createdAt: 1000, expiresAt: 6000 };
    const client = commandClient([JSON.stringify(old), JSON.stringify({ ...old, tokenHash: 'b'.repeat(64) })]);
    const store = createRedisSessionStore(client);
    expect(await store.find(tokenHash)).toBeUndefined();
    await expect(store.find(tokenHash)).rejects.toThrow('invalid stored session');
  });

  it('按代次扫描只比较并删除旧值，保留新登录', async () => {
    const fresh = { ...record, tokenHash: 'b'.repeat(64), sessionEpoch: 2 };
    const client = commandClient([['0', [tokenHash, fresh.tokenHash].map(key => 's:' + key)],
      JSON.stringify(record), 0, JSON.stringify(fresh)]);
    await createRedisSessionStore(client, { keyPrefix: 's:' }).deleteByAccount(record.accountId, 2);
    expect(client.commands.map(command => command[0])).toEqual(['SCAN', 'GET', 'EVAL', 'GET']);
    expect(client.commands[2]?.slice(2)).toEqual(['1', 's:' + tokenHash, JSON.stringify(record)]);
  });

  it('uses one atomic SET with NX and the original absolute deadline', async () => {
    const client = commandClient(['OK', null]);
    const store = createRedisSessionStore(client);
    expect(await store.insert(record)).toBe(true);
    expect(await store.insert(record)).toBe(false);
    expect(client.commands[0]).toEqual([
      'SET', `ticktale:session:${tokenHash}`, JSON.stringify(record), 'NX', 'PXAT', '6000',
    ]);
    expect(client.commands).toHaveLength(2);
  });

  it('decodes a snapshot without extending its lifetime and treats null as absent', async () => {
    const client = commandClient([JSON.stringify(record), null, 1, 0]);
    const store = createRedisSessionStore(client, { keyPrefix: 'test:' });
    expect(await store.find(tokenHash)).toEqual(record);
    expect(await store.find(tokenHash)).toBeUndefined();
    await store.delete(tokenHash);
    await store.delete(tokenHash);
    expect(client.commands.map((command) => command[0])).toEqual(['GET', 'GET', 'DEL', 'DEL']);
    expect(client.commands.every((command) => command[1] === `test:${tokenHash}`)).toBe(true);
  });

  it.each([
    '{broken', 'null', JSON.stringify({ ...record, tokenHash: 'b'.repeat(64) }),
    JSON.stringify({ ...record, expiresAt: null }), JSON.stringify({ ...record, expiresAt: 1000 }),
    JSON.stringify({ ...record, accountId: '' }), JSON.stringify({ ...record, token: 'secret' }),
  ])('rejects corrupt records without echoing stored secrets: %j', async (raw) => {
    const store = createRedisSessionStore(commandClient([raw]));
    await expect(store.find(tokenHash)).rejects.toThrow('invalid stored session');
  });

  it('rejects invalid write values before contacting Redis', async () => {
    const client = commandClient([]);
    const store = createRedisSessionStore(client);
    await expect(store.insert({ ...record, tokenHash: 'raw-token' })).rejects.toThrow();
    await expect(store.insert({ ...record, expiresAt: Infinity })).rejects.toThrow();
    expect(client.commands).toEqual([]);
  });

  it('scans its own prefix and deletes every session of one account', async () => {
    const other: SessionRecord = { ...record, tokenHash: 'b'.repeat(64), accountId: 'account-2' as AccountId };
    const firstKey = `ticktale:session:${record.tokenHash}`;
    const secondKey = `ticktale:session:${other.tokenHash}`;
    const client = commandClient([
      ['7', [firstKey, secondKey]],
      JSON.stringify(record), 1,
      JSON.stringify(other),
      ['0', []],
    ]);
    const store = createRedisSessionStore(client);

    await store.deleteByAccount('account-1' as AccountId);

    expect(client.commands).toEqual([
      ['SCAN', '0', 'MATCH', 'ticktale:session:*', 'COUNT', '500'],
      ['GET', firstKey],
      ['DEL', firstKey],
      ['GET', secondKey],
      ['SCAN', '7', 'MATCH', 'ticktale:session:*', 'COUNT', '500'],
    ]);
  });

  it('escapes the key prefix and surfaces scan failures', async () => {
    const failure = new Error('connection lost');
    await expect(createRedisSessionStore(commandClient([failure])).deleteByAccount('account-1' as AccountId))
      .rejects.toBe(failure);

    const client = commandClient([['0', []]]);
    await createRedisSessionStore(client, { keyPrefix: 'a*b:' }).deleteByAccount('account-1' as AccountId);
    expect(client.commands[0]).toEqual(['SCAN', '0', 'MATCH', 'a\\*b:*', 'COUNT', '500']);

    await expect(createRedisSessionStore(commandClient([['0']])).deleteByAccount('account-1' as AccountId))
      .rejects.toThrow('unexpected Redis SCAN reply');
  });

  it('does not swallow connection failures or unexpected replies', async () => {
    const failure = new Error('connection lost');
    const store = createRedisSessionStore(commandClient([failure, failure, failure, 'unexpected']));
    await expect(store.find(tokenHash)).rejects.toBe(failure);
    await expect(store.insert(record)).rejects.toBe(failure);
    await expect(store.delete(tokenHash)).rejects.toBe(failure);
    await expect(store.insert(record)).rejects.toThrow('unexpected Redis SET reply');
  });
});
