import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { builtInScripts } from '@ticktale/content/roles';
import type { AccountId } from '@ticktale/core';
import { captchaInput, createTestServer, PASSWORD } from '../support/server-fixture.js';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const dispose of cleanup.splice(0).reverse()) await dispose(); });

interface CallResult {
  readonly status: number;
  readonly body: Record<string, unknown> | undefined;
  readonly retryAfter: string | null;
}

async function start(env: Readonly<Record<string, string>> = {}) {
  const server = await createTestServer({}, { env });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  cleanup.push(() => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => resolve()); }));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const login = async (username: string): Promise<{ readonly cookie: string; readonly id: AccountId }> => {
    const response = await fetch(origin + '/api/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: PASSWORD, ...captchaInput(server) }),
    });
    expect(response.status).toBe(200);
    const profile = (await response.json() as { profile: { id: string } }).profile;
    return { cookie: response.headers.get('set-cookie')!.split(';')[0]!, id: profile.id as AccountId };
  };

  const call = async (cookie: string, method: string, path: string, body?: unknown): Promise<CallResult> => {
    const response = await fetch(origin + path, {
      method,
      headers: { Cookie: cookie, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text ? JSON.parse(text) as Record<string, unknown> : undefined,
      retryAfter: response.headers.get('retry-after'),
    };
  };

  return { login, call, server };
}

const errorCode = (result: CallResult): unknown =>
  (result.body?.error as { code?: unknown } | undefined)?.code;

describe('custom script HTTP API', () => {
  it('公开池只展示主动发布的快照，按可用人数和角色筛选，更新、撤回与个人库隔离', async () => {
    const { login, call } = await start();
    const owner = await login('traveler');
    const reader = await login('player1');
    const pool = '/api/script-pool';
    const source = await call(owner.cookie, 'POST', '/api/scripts', {
      name: '钟声', roles: ['chef', 'empath', 'soldier', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 15,
    });
    const script = source.body!.script as { id: string; updatedAt: number };
    const publish = { action: 'publish', sourceId: script.id, sourceUpdatedAt: script.updatedAt, previous: 0, description: '五人试局' };
    expect((await call('', 'GET', pool)).body!.items).toEqual([]);
    expect((await call('', 'POST', pool, publish)).status).toBe(401);
    expect((await call(reader.cookie, 'POST', pool, publish)).status).toBe(403);
    expect((await call(owner.cookie, 'POST', pool, publish)).status).toBe(200);
    expect((await call(owner.cookie, 'POST', pool, publish)).status).toBe(409);
    const page = (await call('', 'GET', pool + '?players=5&role=imp&q=traveler')).body!;
    expect(page.items).toMatchObject([{ revision: 1, snapshot: { name: '钟声', playable: [5] }, mine: false }]);
    expect(JSON.stringify(page)).not.toContain(script.id);
    expect(JSON.stringify(page)).not.toContain(owner.id);
    const id = (page.items as { id: string }[])[0]!.id;
    expect((await call('', 'GET', pool + '?players=6')).body!.items).toEqual([]);
    expect((await call('', 'GET', pool + '?role=monk')).body!.items).toEqual([]);
    expect((await call('', 'GET', pool + '?scope=mine')).status).toBe(401);
    const collect = { action: 'collect', id, revision: 1 };
    expect((await call(reader.cookie, 'POST', pool, collect)).status).toBe(200);
    expect((await call(reader.cookie, 'POST', pool, collect)).status).toBe(200);
    const changed = (await call(owner.cookie, 'PATCH', '/api/scripts/' + script.id, { name: '新钟声' })).body!.script as { updatedAt: number };
    expect((await call(reader.cookie, 'GET', pool)).body!.items).toMatchObject([
      { snapshot: { name: '钟声' }, collections: 1, collected: true },
    ]);
    expect((await call(owner.cookie, 'POST', pool, { ...publish, previous: 1, sourceUpdatedAt: changed.updatedAt })).status).toBe(200);
    expect((await call(reader.cookie, 'POST', pool, collect)).status).toBe(409);
    expect((await call(reader.cookie, 'POST', pool, { ...collect, revision: 2 })).status).toBe(200);
    await call(owner.cookie, 'DELETE', '/api/scripts/' + script.id);
    expect((await call(owner.cookie, 'GET', pool + '?scope=mine')).body!.items).toMatchObject([{ id, revision: 2, collections: 1 }]);
    const withdraw = { action: 'withdraw', id, revision: 2 };
    expect((await call(reader.cookie, 'POST', pool, withdraw)).status).toBe(403);
    expect((await call(owner.cookie, 'POST', pool, withdraw)).status).toBe(200);
    expect((await call('', 'GET', pool)).body!.items).toEqual([]);
    expect((await call(reader.cookie, 'POST', pool, { ...collect, revision: 2 })).status).toBe(404);
    const library = (await call(reader.cookie, 'GET', '/api/scripts')).body!.items;
    expect(library).toHaveLength(2);
    expect(library).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: '钟声', origin: { author: 'traveler', publisher: 'traveler', publicationId: id, revision: 1 } }),
      expect.objectContaining({ name: '新钟声' }),
    ]));
  });

  it('公开前核验角色和人数，仅管理员能处理举报并下架，发布者无法直接覆盖下架状态', async () => {
    const { login, call, server } = await start();
    await server.services.administration.setRoleByUsername('observer', 'admin');
    const admin = await login('observer');
    const owner = await login('traveler');
    const reader = await login('player1');
    const pool = '/api/script-pool';
    const publish = async (roles: string[]) => {
      const source = await server.services.customScripts.create(owner.id, { name: '新稿', roles, minPlayers: 5, maxPlayers: 5 });
      return { action: 'publish', sourceId: source.id, sourceUpdatedAt: source.updatedAt, previous: 0, description: '' };
    };
    const roles = ['chef', 'empath', 'soldier', 'poisoner', 'imp'];
    for (const invalid of [['imp'], [...roles, 'unknown']]) {
      expect(errorCode(await call(owner.cookie, 'POST', pool, await publish(invalid)))).toBe('script-unplayable');
    }
    const input = await publish(roles);
    expect((await call(owner.cookie, 'POST', pool, input)).status).toBe(200);
    const { id, revision } = ((await call('', 'GET', pool)).body!.items as { id: string; revision: number }[])[0]!;
    const report = { id, revision, action: 'report', reason: 'spam' };
    await call(reader.cookie, 'POST', pool, report);
    await call(reader.cookie, 'POST', pool, report);
    expect((await call(reader.cookie, 'GET', pool + '?scope=reported')).status).toBe(403);
    expect(JSON.stringify((await call('', 'GET', pool)).body)).not.toContain('spam');
    expect((await call(admin.cookie, 'GET', pool + '?scope=reported')).body!.items).toMatchObject([{ reports: { spam: 1 } }]);
    const takedown = { action: 'takedown', id, revision };
    expect((await call(owner.cookie, 'POST', pool, takedown)).status).toBe(403);
    expect((await call(admin.cookie, 'POST', pool, takedown)).status).toBe(200);
    expect((await call('', 'GET', pool)).body!.items).toEqual([]);
    expect(errorCode(await call(owner.cookie, 'POST', pool, { ...input, previous: 1 }))).toBe('publication-removed');
    expect((await call(owner.cookie, 'GET', '/api/scripts')).body!.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: input.sourceId, publication: expect.objectContaining({ status: 'removed' }) }),
    ]));
  });

  it('protects preferences and preserves an explicit empty list across logins', async () => {
    const { login, call, server } = await start();
    const path = '/api/scripts/preferences';
    const defaults = { favorites: ['tb', 'bmr', 'snv'], pinned: ['tb', 'bmr', 'snv'] };
    const empty = { favorites: [], pinned: [] };
    expect((await call('', 'GET', path)).status).toBe(401);
    expect((await call('', 'PUT', path, empty)).status).toBe(401);
    const owner = await login('traveler');
    const guest = await login('player1');
    expect((await call(owner.cookie, 'GET', path)).body).toEqual(defaults);
    const script = await server.services.customScripts.create(owner.id, {
      name: '收藏测试', roles: ['imp'], minPlayers: 5, maxPlayers: 6,
    });
    for (const id of [script.id, 'missing']) {
      const result = await call(guest.cookie, 'PUT', path, { favorites: ['tb', id], pinned: ['tb'] });
      expect(result.status).toBe(403);
      expect(errorCode(result)).toBe('script-forbidden');
    }
    const seven = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
    for (const body of [
      { favorites: ['tb', 'tb'], pinned: [] },
      { favorites: ['tb'], pinned: ['tb', 'tb'] },
      { favorites: ['tb'], pinned: ['snv'] },
      { favorites: seven, pinned: seven },
      { ...empty, accountId: owner.id },
    ]) {
      const result = await call(guest.cookie, 'PUT', path, body);
      expect(result.status).toBe(400);
      expect(errorCode(result)).toBe('invalid-script');
    }
    expect((await call(guest.cookie, 'GET', path)).body).toEqual(defaults);
    expect((await call(owner.cookie, 'PUT', path, { ...empty, previous: defaults })).body).toEqual(empty);
    const stale = await call(owner.cookie, 'PUT', path, { ...defaults, previous: defaults });
    expect(stale.status).toBe(409);
    expect(errorCode(stale)).toBe('version-conflict');
    const returning = await login('traveler');
    expect((await call(returning.cookie, 'GET', path)).body).toEqual(empty);
    expect((await call(guest.cookie, 'GET', path)).body).toEqual(defaults);
  });

  it('creates, shares by id, forks on edit and removes references', async () => {
    const { login, call } = await start();
    const owner = await login('traveler');
    const guest = await login('player1');

    const created = await call(owner.cookie, 'POST', '/api/scripts', {
      name: '  My Script  ', roles: ['fortuneteller', 'imp'], minPlayers: 5, maxPlayers: 7,
    });
    expect(created.status).toBe(201);
    const script = created.body!.script as { id: string };
    expect(script).toMatchObject({
      name: 'My Script', roles: ['fortuneteller', 'imp'], minPlayers: 5, maxPlayers: 7,
      creatorId: owner.id, creatorDisplayName: 'traveler', refCount: 1, derivedFromId: null, held: true,
    });

    const list = await call(owner.cookie, 'GET', '/api/scripts');
    expect(list.status).toBe(200);
    expect((list.body!.items as unknown[])).toHaveLength(1);

    const viewed = await call(guest.cookie, 'GET', `/api/scripts/${script.id}`);
    expect(viewed.body!.script).toMatchObject({ held: false, refCount: 1 });

    const emptyPatch = await call(owner.cookie, 'PATCH', `/api/scripts/${script.id}`, {});
    expect(emptyPatch.status).toBe(400);
    expect(errorCode(emptyPatch)).toBe('invalid-script');

    const forbidden = await call(guest.cookie, 'PATCH', `/api/scripts/${script.id}`, { name: 'Nope' });
    expect(forbidden.status).toBe(403);
    expect(errorCode(forbidden)).toBe('script-forbidden');

    const imported = await call(guest.cookie, 'POST', `/api/scripts/${script.id}/import`);
    expect(imported.status).toBe(200);
    expect(imported.body).toMatchObject({ imported: true, script: { refCount: 2, held: true } });

    const again = await call(guest.cookie, 'POST', `/api/scripts/${script.id}/import`);
    expect(again.body).toMatchObject({ imported: false, script: { refCount: 2, held: true } });

    const forked = await call(owner.cookie, 'PATCH', `/api/scripts/${script.id}`, {
      name: 'Forked', roles: ['fortuneteller'], minPlayers: 5, maxPlayers: 6,
    });
    expect(forked.status).toBe(200);
    const copy = forked.body!.script as { id: string };
    expect(copy.id).not.toBe(script.id);
    expect(copy).toMatchObject({ name: 'Forked', derivedFromId: script.id, refCount: 1, held: true });

    // 其他引用者继续看到原内容；编辑者的引用已经转移。
    expect((await call(guest.cookie, 'GET', `/api/scripts/${script.id}`)).body!.script)
      .toMatchObject({ name: 'My Script', held: true, refCount: 1 });
    expect((await call(owner.cookie, 'GET', `/api/scripts/${script.id}`)).body!.script)
      .toMatchObject({ held: false });

    // 只剩一个引用时就地修改，不生成副本。
    const inPlace = await call(guest.cookie, 'PATCH', `/api/scripts/${script.id}`, { name: 'Guest edit' });
    expect(inPlace.body!.script).toMatchObject({
      id: script.id, name: 'Guest edit', derivedFromId: null, refCount: 1, held: true,
    });

    const deleteCopy = await call(owner.cookie, 'DELETE', `/api/scripts/${copy.id}`);
    expect(deleteCopy.status).toBe(204);
    const copyGone = await call(owner.cookie, 'GET', `/api/scripts/${copy.id}`);
    expect(copyGone.status).toBe(404);
    expect(errorCode(copyGone)).toBe('script-not-found');

    expect((await call(guest.cookie, 'DELETE', `/api/scripts/${script.id}`)).status).toBe(204);
    const gone = await call(guest.cookie, 'GET', `/api/scripts/${script.id}`);
    expect(gone.status).toBe(404);
    expect(errorCode(gone)).toBe('script-not-found');
  });

  it('rejects invalid structure and enforces the reference limit', async () => {
    const { login, call, server } = await start();
    const user = await login('traveler');
    const base = { roles: ['imp'], minPlayers: 5, maxPlayers: 5 };

    for (const body of [
      { ...base, name: '   ' },
      { ...base, name: 'a'.repeat(65) },
      { ...base, name: 'bad\u0007name' },
      { ...base, name: 'zero\u200Dwidth' },
      { ...base, name: 'paragraph\u2028separator' },
      { ...base, name: 'duplicate roles', roles: ['imp', 'imp'] },
      { ...base, name: 'too few players', minPlayers: 4 },
      { ...base, name: 'inverted range', minPlayers: 7, maxPlayers: 5 },
      { ...base, name: 'long role', roles: ['a'.repeat(65)] },
    ]) {
      const result = await call(user.cookie, 'POST', '/api/scripts', body);
      expect(result.status).toBe(400);
      expect(errorCode(result)).toBe('invalid-script');
    }

    // 直接调用服务也要拒绝不可见字符，保证存下来的剧本一定能被房间选用。
    await expect(server.services.customScripts.create(user.id, {
      name: 'bad\u0007name', roles: ['imp'], minPlayers: 5, maxPlayers: 5,
    })).rejects.toMatchObject({ code: 'invalid-script' });

    const favorites = builtInScripts.map(script => script.id);
    for (let index = 0; index < 50; index += 1) {
      const item = await server.services.customScripts.create(user.id, {
        name: `stored ${index}`, roles: ['imp'], minPlayers: 5, maxPlayers: 5,
      });
      favorites.push(item.id);
    }
    // 内置与持有剧本可同时收藏，收藏数量不受自定义剧本引用上限影响。
    const preferences = { favorites, pinned: [...favorites.slice(-3), ...favorites.slice(0, 3)].reverse() };
    const path = '/api/scripts/preferences';
    expect((await call(user.cookie, 'PUT', path, preferences)).body).toEqual(preferences);
    expect((await call(user.cookie, 'GET', path)).body).toEqual(preferences);
    const overflow = await call(user.cookie, 'POST', '/api/scripts', {
      name: 'one more', roles: ['imp'], minPlayers: 5, maxPlayers: 5,
    });
    expect(overflow.status).toBe(409);
    expect(errorCode(overflow)).toBe('script-limit-reached');
  });

  it('paginates by offset and rejects duplicate query parameters', async () => {
    const { login, call } = await start();
    const user = await login('traveler');
    for (let index = 0; index < 3; index += 1) {
      await call(user.cookie, 'POST', '/api/scripts', {
        name: `script ${index}`, roles: ['imp'], minPlayers: 5, maxPlayers: 5,
      });
    }

    const page = await call(user.cookie, 'GET', '/api/scripts?limit=2&offset=1');
    expect(page.status).toBe(200);
    expect((page.body!.items as unknown[])).toHaveLength(2);

    const duplicate = await call(user.cookie, 'GET', '/api/scripts?offset=0&offset=1');
    expect(duplicate.status).toBe(400);
    expect(errorCode(duplicate)).toBe('invalid-request');

    expect((await call(user.cookie, 'GET', '/api/scripts?limit=abc')).status).toBe(400);
    expect((await call('', 'GET', '/api/scripts')).status).toBe(401);
  });

  it('limits script requests per account', async () => {
    const { login, call } = await start({ TICKTALE_SCRIPTS_RATE_LIMIT: '2' });
    const first = await login('traveler');
    expect((await call(first.cookie, 'GET', '/api/scripts')).status).toBe(200);
    expect((await call(first.cookie, 'GET', '/api/scripts')).status).toBe(200);

    const limited = await call(first.cookie, 'GET', '/api/scripts');
    expect(limited.status).toBe(429);
    expect(errorCode(limited)).toBe('rate-limited');
    expect(limited.retryAfter).toMatch(/^\d+$/);

    // 按账号计数：另一个账号不受影响。
    const second = await login('player1');
    expect((await call(second.cookie, 'GET', '/api/scripts')).status).toBe(200);
  });
});
