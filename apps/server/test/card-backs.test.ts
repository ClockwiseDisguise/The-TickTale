import { createMemoryRecordRepositories } from '../src/infrastructure/record-repositories.js';
import { createServer } from 'node:http';
import type { AccountId } from '@ticktale/core';
import { PROTOCOL_VERSION, clientRequestSchema, type AccountProfileDto, type RoomViewDto } from '@ticktale/protocol';
import {
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository, createInMemoryFriendRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryInvitationCodeRepository, createInMemorySessionStore,
} from '@ticktale/persistence';
import { afterEach, describe, expect, it } from 'vitest';
import { createCaptchaService } from '../src/application/accounts/captcha/captcha-service.js';
import { createAccountServices } from '../src/application/accounts/services.js';
import { createApplication } from '../src/application/create-application.js';
import { createHttpHandler } from '../src/interfaces/http/handler.js';
import type { HttpConfig } from '../src/interfaces/http/dependencies.js';

function png(width: number, height: number): string {
  const bytes = Buffer.alloc(29);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

const DUSK = { name: '暮色', image: png(300, 420) };

type TestServer = Awaited<ReturnType<typeof startServer>>;

const running: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.close()));
});

async function startServer(overrides: Partial<HttpConfig> = {}) {
  const now = () => 1_000_000;
  const repository = createInMemoryAccountRepository();
  for (const role of ['admin', 'user'] as const) {
    await repository.insert({
      id: `${role}-1` as AccountId, username: role, email: `${role}@qq.com`,
      displayName: role, avatar: null, avatarVersion: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null,
      recordsVisibility: 'public', tutorialSeen: false, passwordHash: 'unused-fixture-hash', status: 'active', role, createdAt: now(), lastActiveAt: null,
    });
  }
  const services = createAccountServices(
    repository, createInMemoryFriendRepository(), createMemoryRecordRepositories(),
    createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), {
      sessionTtlMs: 30 * 86_400_000,
      aiSettingsRepository: createInMemoryAiSettingsRepository(),
      aiPresetRepository: createInMemoryAiPresetRepository(),
      avatarFrameRepository: createInMemoryAvatarFrameRepository(),
      bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(),
      customScriptRepository: createInMemoryCustomScriptRepository(),
      now,
    },
  );
  const captcha = createCaptchaService({ now });
  const server = createServer(createHttpHandler({
    registrationMode: 'disabled', storage: 'memory', cookieName: 'ticktale_session',
    secureCookies: false, corsOrigins: [], bodyLimitBytes: 16 * 1024,
    avatarBodyLimitBytes: 3 * 1024 * 1024,
    authRateLimit: { max: 1_000, windowMs: 60_000 },
    friendsRateLimit: { max: 1_000, windowMs: 60_000 },
    adminRateLimit: { max: 1_000, windowMs: 60_000 },
    aiSettingsRateLimit: { max: 1_000, windowMs: 60_000 },
    recordsRateLimit: { max: 1_000, windowMs: 60_000 },
    aiSettingsBodyLimitBytes: 32 * 1024,
    ...overrides, ...services, captcha,
    scriptsRateLimit: overrides.scriptsRateLimit ?? { max: 1_000, windowMs: 60_000 },
    logger: { info() {}, warn() {}, error() {} },
  }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server did not expose a TCP port');
  const instance = {
    base: `http://127.0.0.1:${address.port}`, services,
    adminCookie: `ticktale_session=${(await services.sessions.create('admin-1' as AccountId)).token}`,
    userCookie: `ticktale_session=${(await services.sessions.create('user-1' as AccountId)).token}`,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
  running.push(instance);
  return instance;
}

function request(server: TestServer, path: string, options: { method?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  return fetch(`${server.base}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...options.headers,
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

interface CardBackBody {
  cardBack: { id: string; name: string; url: string; width: number; height: number; disabled: boolean };
}

async function createCardBack(server: TestServer, input: Partial<typeof DUSK> = {}) {
  const response = await request(server, '/api/admin/card-backs', {
    method: 'POST', cookie: server.adminCookie, body: { ...DUSK, ...input },
  });
  expect(response.status).toBe(201);
  return (await response.json() as CardBackBody).cardBack;
}

describe('card back HTTP API', () => {
  it('requires a session for the catalog and administrator rights for management', async () => {
    const server = await startServer();
    expect((await request(server, '/api/card-backs')).status).toBe(401);
    expect((await request(server, '/api/card-backs', { cookie: server.userCookie })).status).toBe(200);
    for (const [method, path] of [['GET', '/api/admin/card-backs'], ['POST', '/api/admin/card-backs']] as const) {
      expect((await request(server, path, { method, body: method === 'POST' ? {} : undefined })).status).toBe(401);
      expect((await request(server, path, { method, cookie: server.userCookie, body: method === 'POST' ? {} : undefined })).status).toBe(403);
    }
  });

  it('uploads card backs with parsed dimensions and rejects unsupported formats', async () => {
    const server = await startServer();
    const cardBack = await createCardBack(server);
    expect(cardBack).toMatchObject({ name: '暮色', width: 300, height: 420, disabled: false });
    expect(cardBack.url).toMatch(/^\/api\/card-backs\/[^/]+\/[0-9a-f]{16}\.png$/);

    const gif = await request(server, '/api/admin/card-backs', {
      method: 'POST', cookie: server.adminCookie,
      body: { name: '动图', image: `data:image/gif;base64,${Buffer.from('GIF89a........').toString('base64')}` },
    });
    expect(gif.status).toBe(400);
    expect(await gif.json()).toMatchObject({ error: { code: 'invalid-request' } });

    const catalog = await request(server, '/api/card-backs', { cookie: server.userCookie });
    expect(await catalog.json()).toMatchObject({ cardBacks: [{ id: cardBack.id, width: 300, height: 420 }] });
  });

  it('renames, replaces images with new versions and disables entries', async () => {
    const server = await startServer();
    const cardBack = await createCardBack(server);

    const updated = await request(server, `/api/admin/card-backs/${cardBack.id}`, {
      method: 'PATCH', cookie: server.adminCookie, body: { name: '夜色' },
    });
    expect(await updated.json()).toMatchObject({ cardBack: { name: '夜色' } });

    const replaced = await request(server, `/api/admin/card-backs/${cardBack.id}/image`, {
      method: 'PUT', cookie: server.adminCookie, body: { image: png(640, 200) },
    });
    const next = (await replaced.json() as CardBackBody).cardBack;
    expect(next).toMatchObject({ width: 640, height: 200 });
    expect(next.url).not.toBe(cardBack.url);

    const disabled = await request(server, `/api/admin/card-backs/${cardBack.id}`, {
      method: 'PATCH', cookie: server.adminCookie, body: { disabled: true },
    });
    expect(await disabled.json()).toMatchObject({ cardBack: { disabled: true } });
    expect((await request(server, '/api/admin/card-backs', { cookie: server.adminCookie }).then((r) => r.json())))
      .toMatchObject({ cardBacks: [{ id: cardBack.id, disabled: true }] });
    expect((await request(server, '/api/card-backs', { cookie: server.userCookie }).then((r) => r.json())))
      .toMatchObject({ cardBacks: [{ id: cardBack.id, disabled: true }] });
  });

  it('selects only enabled card backs and clears the reference when deleted', async () => {
    const server = await startServer();
    const cardBack = await createCardBack(server);
    const select = (body: unknown) => request(server, '/api/accounts/me/card-back', {
      method: 'PATCH', cookie: server.userCookie, body,
    });

    const selected = await select({ cardBackId: cardBack.id });
    expect(selected.status).toBe(200);
    expect(await selected.json()).toMatchObject({ cardBackId: cardBack.id });
    expect(await request(server, '/api/auth/me', { cookie: server.userCookie }).then((r) => r.json()))
      .toMatchObject({ cardBackId: cardBack.id });

    expect((await select({ cardBackId: 'missing-card-back' })).status).toBe(404);
    await request(server, `/api/admin/card-backs/${cardBack.id}`, {
      method: 'PATCH', cookie: server.adminCookie, body: { disabled: true },
    });
    const disabled = await select({ cardBackId: cardBack.id });
    expect(disabled.status).toBe(409);
    expect(await disabled.json()).toMatchObject({ error: { code: 'card-back-disabled' } });

    await request(server, `/api/admin/card-backs/${cardBack.id}`, { method: 'DELETE', cookie: server.adminCookie });
    expect(await request(server, '/api/auth/me', { cookie: server.userCookie }).then((r) => r.json()))
      .toMatchObject({ cardBackId: null });
    expect((await select({ cardBackId: null })).status).toBe(200);
    expect((await request(server, '/api/card-backs', { cookie: server.userCookie }).then((r) => r.json())))
      .toEqual({ cardBacks: [] });
  });

  it('serves versioned images with immutable caching and 304 on matching ETag', async () => {
    const server = await startServer();
    const cardBack = await createCardBack(server);
    const image = await request(server, cardBack.url, { cookie: server.userCookie });
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(image.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');

    const etag = image.headers.get('etag')!;
    const cached = await request(server, cardBack.url, { cookie: server.userCookie, headers: { 'if-none-match': etag } });
    expect(cached.status).toBe(304);

    const stale = cardBack.url.replace(/[0-9a-f]{16}/, 'ffffffffffffffff');
    const fallback = await request(server, stale, { cookie: server.userCookie });
    expect(fallback.status).toBe(200);
    expect(fallback.headers.get('cache-control')).toBe('no-store');

    await request(server, `/api/admin/card-backs/${cardBack.id}`, { method: 'DELETE', cookie: server.adminCookie });
    expect((await request(server, cardBack.url, { cookie: server.userCookie })).status).toBe(404);
  });

  it('applies the avatar body limit to card back uploads', async () => {
    const server = await startServer({ avatarBodyLimitBytes: 64 * 1024 });
    const large = `data:image/png;base64,${Buffer.concat([Buffer.from(png(300, 420).split(',')[1]!, 'base64'), Buffer.alloc(100 * 1024)]).toString('base64')}`;
    const rejected = await request(server, '/api/admin/card-backs', {
      method: 'POST', cookie: server.adminCookie, body: { ...DUSK, image: large },
    });
    expect(rejected.status).toBe(413);
  });

  it('projects each member card back id into room snapshots', async () => {
    const services = createAccountServices(
      createInMemoryAccountRepository(), createInMemoryFriendRepository(), createMemoryRecordRepositories(),
      createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), {
        sessionTtlMs: 60_000,
        aiSettingsRepository: createInMemoryAiSettingsRepository(),
        aiPresetRepository: createInMemoryAiPresetRepository(),
        avatarFrameRepository: createInMemoryAvatarFrameRepository(),
        bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(),
        customScriptRepository: createInMemoryCustomScriptRepository(),
      },
    );
    const runtime = createApplication(services, 'session');
    const host: AccountProfileDto = {
      id: 'host', username: 'host', displayName: 'Host', email: 'host@test.invalid', avatar: null,
      avatarFrameId: null, bubbleThemeId: null, cardBackId: 'dusk', createdAt: 1,
      recordsVisibility: 'public', tutorialSeen: true, role: 'user',
    };
    try {
      const room = await runtime.application.request(host, clientRequestSchema.parse({
        version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(),
        type: 'room.create', payload: { title: '牌背房间', roomKey: 'Night-26' },
      })) as RoomViewDto;
      const snapshot = await runtime.application.snapshot(host, room.id);
      expect(snapshot.room.members[0]).toMatchObject({ accountId: 'host', cardBackId: 'dusk' });

      const plain = { ...host, id: 'plain', username: 'plain', displayName: 'Plain', cardBackId: null };
      await runtime.application.request(plain, clientRequestSchema.parse({
        version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(),
        type: 'room.join', payload: { roomId: room.id, roomKey: 'Night-26' },
      }));
      const joined = await runtime.application.snapshot(host, room.id);
      expect(joined.room.members.find((member) => member.accountId === 'plain')).not.toHaveProperty('cardBackId');
    } finally { runtime.dispose(); }
  });
});
