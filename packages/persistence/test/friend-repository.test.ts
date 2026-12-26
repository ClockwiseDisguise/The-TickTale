import type { FriendRequest } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresFriendRepository } from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const id = (value: string): AccountId => value as AccountId;
const limits = { outgoing: 20, incoming: 100 };
const request = (requestId: string, from: string, to: string, createdAt = 1_000): FriendRequest => ({
  id: requestId, fromId: id(from), toId: id(to), message: null, createdAt,
});

describe('PostgreSQL friend repository', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30000);
  beforeEach(async () => { await database.client.exec('TRUNCATE TABLE friend_requests, friendships'); });
  afterAll(async () => { await database?.client.close(); });

  it('接受和取消恰有一方成功，消费失败则回滚', async () => {
    const r = createPostgresFriendRepository(database.db);

    await database.client.exec(`
      INSERT INTO accounts
        (id,username,email,display_name,password_hash,status,created_at)
      VALUES
        ('alice','alice','alice@example.com','Alice','h','active',1),
        ('bob','bob','bob@example.com','Bob','h','active',1)
      ON CONFLICT DO NOTHING
    `);

    const a = id('alice');
    const b = id('bob');

    expect(await r.createRequest(
      request('r', 'bob', 'alice'),
      limits,
    )).toBe('created');

    expect((await r.acceptRequest('r', b, 2000, 100)).status).toBe('not-found');
    expect((await r.acceptRequest('r', a, 2000, 0)).status).toBe('limit-reached');
    await database.client.exec("UPDATE accounts SET status='disabled' WHERE id='bob'");
    expect((await r.acceptRequest('r', a, 2000, 100)).status).toBe('account-not-found');
    await database.client.exec("UPDATE accounts SET status='active' WHERE id='bob'");
    expect(await r.findRequest('r')).toBeDefined();
    // 在建立关系之后，故意让申请消费失败。
    await database.client.exec(`
      CREATE FUNCTION block_consume()
      RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN RAISE EXCEPTION 'block'; END $$;

      CREATE TRIGGER refuse
      BEFORE DELETE ON friend_requests
      FOR EACH ROW EXECUTE FUNCTION block_consume()
    `);

    try {
      await expect(
        r.acceptRequest('r', a, 2000, 100),
      ).rejects.toThrow();

      expect(await r.findRequest('r')).toBeDefined();
      expect(await r.findFriendship(a, b)).toBeUndefined();
    } finally {
      await database.client.exec(`
        DROP TRIGGER refuse ON friend_requests;
        DROP FUNCTION block_consume()
      `);
    }

    const [take, gone] = await Promise.all([
      r.acceptRequest('r', a, 2000, 100),
      r.cancelRequest('r', b),
    ]);

    expect(take.status).toBe(gone ? 'not-found' : 'created');
    expect(!!await r.findFriendship(a, b)).toBe(!gone);
    expect(await r.findRequest('r')).toBeUndefined();
  });

  it('stores one canonical pair regardless of request direction', async () => {
    const repository = createPostgresFriendRepository(database.db);
    expect(await repository.createRequest(request('request-1', 'bob', 'alice'), limits)).toBe('created');
    expect(await repository.createRequest(request('request-2', 'alice', 'bob'), limits)).toBe('exists');
    expect(await repository.listOutgoing(id('alice'))).toEqual([]);
    expect(await repository.listOutgoing(id('bob'))).toHaveLength(1);
    expect(await repository.listIncoming(id('alice'))).toHaveLength(1);
    expect(await repository.listIncoming(id('bob'))).toHaveLength(0);
  });

  it('rejects a request when the accounts are already friends', async () => {
    const repository = createPostgresFriendRepository(database.db);
    expect(await repository.createFriendship(id('alice'), id('bob'), 2_000, 100)).toBe('created');
    expect(await repository.createRequest(request('request-1', 'bob', 'alice'), limits)).toBe('already-friends');
  });

  it('enforces outgoing and incoming request caps', async () => {
    const repository = createPostgresFriendRepository(database.db);
    expect(await repository.createRequest(request('request-1', 'bob', 'alice'), { outgoing: 1, incoming: 10 })).toBe('created');
    expect(await repository.createRequest(request('request-2', 'bob', 'carol'), { outgoing: 1, incoming: 10 })).toBe('outgoing-limit-reached');
    expect(await repository.createRequest(request('request-3', 'carol', 'alice'), { outgoing: 10, incoming: 1 })).toBe('incoming-limit-reached');
  });

  it('enforces the friend cap for both accounts', async () => {
    const repository = createPostgresFriendRepository(database.db);
    await repository.createFriendship(id('alice'), id('bob'), 1_000, 1);
    expect(await repository.createFriendship(id('alice'), id('carol'), 2_000, 1)).toBe('limit-reached');
    expect(await repository.findFriendship(id('alice'), id('carol'))).toBeUndefined();
    expect(await repository.countFriends(id('alice'))).toBe(1);

    await repository.createFriendship(id('dave'), id('eve'), 1_000, 1);
    expect(await repository.createFriendship(id('frank'), id('eve'), 2_000, 1)).toBe('limit-reached');
    expect(await repository.findFriendship(id('frank'), id('eve'))).toBeUndefined();
  });

  it('reports exists for a duplicate relation regardless of direction', async () => {
    const repository = createPostgresFriendRepository(database.db);
    await repository.createFriendship(id('alice'), id('bob'), 1_000, 100);
    expect(await repository.createFriendship(id('bob'), id('alice'), 2_000, 100)).toBe('exists');
    expect(await repository.countFriends(id('alice'))).toBe(1);
  });

  it('maps relations for search results', async () => {
    const repository = createPostgresFriendRepository(database.db);
    await repository.createFriendship(id('alice'), id('bob'), 1_000, 100);
    await repository.createRequest(request('request-1', 'alice', 'carol'), limits);
    await repository.createRequest(request('request-2', 'dave', 'alice'), limits);
    const relations = await repository.relations(id('alice'), [id('bob'), id('carol'), id('dave'), id('eve')]);
    expect(relations.get(id('bob'))).toBe('friend');
    expect(relations.get(id('carol'))).toBe('outgoing');
    expect(relations.get(id('dave'))).toBe('incoming');
    expect(relations.has(id('eve'))).toBe(false);
    expect(await repository.relations(id('alice'), [])).toEqual(new Map());
  });

  it('removes pending requests in both directions for a disabled account', async () => {
    const repository = createPostgresFriendRepository(database.db);
    await repository.createRequest(request('request-1', 'bob', 'alice'), limits);
    await repository.createRequest(request('request-2', 'alice', 'carol'), limits);
    await repository.createRequest(request('request-3', 'dave', 'eve'), limits);

    expect(await repository.deleteRequestsFor(id('alice'))).toBe(2);
    expect(await repository.listIncoming(id('alice'))).toEqual([]);
    expect(await repository.listOutgoing(id('alice'))).toEqual([]);
    expect(await repository.listIncoming(id('eve'))).toHaveLength(1);
    expect(await repository.deleteRequestsFor(id('alice'))).toBe(0);
  });

  it('deletes only requests owned by the acting side', async () => {
    const repository = createPostgresFriendRepository(database.db);
    await repository.createRequest(request('request-1', 'bob', 'alice'), limits);
    expect(await repository.declineRequest('request-1', id('bob'))).toBeUndefined();
    expect(await repository.declineRequest('request-1', id('alice'))).toMatchObject({ id: 'request-1' });
    expect(await repository.findRequest('request-1')).toBeUndefined();

    await repository.createRequest(request('request-2', 'bob', 'alice'), limits);
    expect(await repository.cancelRequest('request-2', id('alice'))).toBeUndefined();
    expect(await repository.cancelRequest('request-2', id('bob'))).toMatchObject({ id: 'request-2' });
  });

  it('stores a per-viewer private remark on the shared row', async () => {
    const repository = createPostgresFriendRepository(database.db);
    await repository.createFriendship(id('alice'), id('bob'), 1_000, 100);
    expect((await repository.listFriends(id('alice')))[0]).toMatchObject({ remark: null });

    expect(await repository.setRemark(id('alice'), id('bob'), '老B')).toBe(true);
    expect((await repository.listFriends(id('alice')))[0]?.remark).toBe('老B');
    expect((await repository.listFriends(id('bob')))[0]?.remark).toBeNull();

    expect(await repository.setRemark(id('alice'), id('bob'), null)).toBe(true);
    expect((await repository.listFriends(id('alice')))[0]?.remark).toBeNull();
  });

  it('does not set a remark without a friendship and drops it with the relation', async () => {
    const repository = createPostgresFriendRepository(database.db);
    expect(await repository.setRemark(id('alice'), id('bob'), 'x')).toBe(false);

    await repository.createFriendship(id('alice'), id('bob'), 1_000, 100);
    await repository.setRemark(id('bob'), id('alice'), 'A');
    await repository.deleteFriendship(id('alice'), id('bob'));
    await repository.createFriendship(id('alice'), id('bob'), 2_000, 100);
    expect((await repository.listFriends(id('bob')))[0]?.remark).toBeNull();
  });

  it('removes friendships symmetrically', async () => {
    const repository = createPostgresFriendRepository(database.db);
    await repository.createFriendship(id('alice'), id('bob'), 1_000, 100);
    expect(await repository.deleteFriendship(id('bob'), id('alice'))).toBe(true);
    expect(await repository.countFriends(id('alice'))).toBe(0);
    expect(await repository.deleteFriendship(id('alice'), id('bob'))).toBe(false);
  });
});
