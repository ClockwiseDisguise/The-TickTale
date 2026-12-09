import { createMemoryRecordRepositories } from '../src/infrastructure/record-repositories.js';
import { createServer } from 'node:http';
import type { AccountId } from '@ticktale/core';
import {
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository, createInMemoryFriendRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryInvitationCodeRepository, createInMemorySessionStore,
} from '@ticktale/persistence';
import { afterEach, describe, expect, it } from 'vitest';
import { createCaptchaService } from '../src/application/accounts/captcha/captcha-service.js';
import { createAccountServices } from '../src/application/accounts/services.js';
import { createHttpHandler } from '../src/interfaces/http/handler.js';
import type { HttpConfig } from '../src/interfaces/http/dependencies.js';

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00]);
const PNG = `data:image/png;base64,${PNG_HEADER.toString('base64')}`;
const PNG_LARGE = `data:image/png;base64,${Buffer.concat([PNG_HEADER, Buffer.alloc(100 * 1024)]).toString('base64')}`;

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
      displayName: role, avatar: null, avatarVersion: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, recordsVisibility: 'public', tutorialSeen: false,
      passwordHash: 'unused-fixture-hash', status: 'active', role, createdAt: now(), lastActiveAt: null,
    });
  }
  const services = createAccountServices(
    repository, createInMemoryFriendRepository(), createMemoryRecordRepositories(),
    createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), {
      sessionTtlMs: 30 * 86_400_000,
      aiSettingsRepository: createInMemoryAiSettingsRepository(),
      aiPresetRepository: createInMemoryAiPresetRepository(),
      avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(),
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

async function createFrame(server: TestServer, name = '金边') {
  const response = await request(server, '/api/admin/avatar-frames', {
    method: 'POST', cookie: server.adminCookie, body: { name, image: PNG },
  });
  expect(response.status).toBe(201);
  return (await response.json() as { frame: { id: string; name: string; url: string; disabled: boolean } }).frame;
}

describe('avatar frame HTTP API', () => {
  it('requires a session for the catalog and administrator rights for management', async () => {
    const server = await startServer();
    expect((await request(server, '/api/avatar-frames')).status).toBe(401);
    expect((await request(server, '/api/avatar-frames', { cookie: server.userCookie })).status).toBe(200);
    for (const [method, path] of [['GET', '/api/admin/avatar-frames'], ['POST', '/api/admin/avatar-frames']] as const) {
      expect((await request(server, path, { method, body: method === 'POST' ? {} : undefined })).status).toBe(401);
      expect((await request(server, path, { method, cookie: server.userCookie, body: method === 'POST' ? {} : undefined })).status).toBe(403);
    }
  });

  it('uploads, lists, disables, replaces and deletes frames for administrators', async () => {
    const server = await startServer();
    const frame = await createFrame(server);
    expect(frame).toMatchObject({ name: '金边', disabled: false });
    expect(frame.url).toMatch(/^\/api\/avatar-frames\/[^/]+\/[0-9a-f]{16}\.png$/);

    const listing = await request(server, '/api/admin/avatar-frames', { cookie: server.adminCookie });
    expect(await listing.json()).toMatchObject({
      frames: [{ id: frame.id, name: '金边', disabled: false, disabledAt: null }],
    });

    const disabled = await request(server, `/api/admin/avatar-frames/${frame.id}`, {
      method: 'PATCH', cookie: server.adminCookie, body: { disabled: true },
    });
    expect(await disabled.json()).toMatchObject({ frame: { disabled: true } });
    expect((await request(server, '/api/avatar-frames', { cookie: server.userCookie }).then((r) => r.json())))
      .toMatchObject({ frames: [{ id: frame.id, disabled: true }] });

    const replaced = await request(server, `/api/admin/avatar-frames/${frame.id}/image`, {
      method: 'PUT', cookie: server.adminCookie, body: { image: PNG_LARGE },
    });
    const newUrl = (await replaced.json() as { frame: { url: string } }).frame.url;
    expect(newUrl).not.toBe(frame.url);

    const removed = await request(server, `/api/admin/avatar-frames/${frame.id}`, {
      method: 'DELETE', cookie: server.adminCookie,
    });
    expect(await removed.json()).toEqual({ ok: true });
    expect(await request(server, '/api/avatar-frames', { cookie: server.userCookie }).then((r) => r.json()))
      .toEqual({ frames: [] });
    expect((await request(server, newUrl, { cookie: server.userCookie })).status).toBe(404);
  });

  it('selects only enabled frames and clears the reference when the frame is deleted', async () => {
    const server = await startServer();
    const frame = await createFrame(server, '银边');
    const select = (body: unknown) => request(server, '/api/accounts/me/avatar-frame', {
      method: 'PATCH', cookie: server.userCookie, body,
    });

    const selected = await select({ avatarFrameId: frame.id });
    expect(selected.status).toBe(200);
    expect(await selected.json()).toMatchObject({ avatarFrameId: frame.id });
    expect(await request(server, '/api/auth/me', { cookie: server.userCookie }).then((r) => r.json()))
      .toMatchObject({ avatarFrameId: frame.id });

    expect((await select({ avatarFrameId: 'missing-frame' })).status).toBe(404);
    await request(server, `/api/admin/avatar-frames/${frame.id}`, {
      method: 'PATCH', cookie: server.adminCookie, body: { disabled: true },
    });
    const disabled = await select({ avatarFrameId: frame.id });
    expect(disabled.status).toBe(409);
    expect(await disabled.json()).toMatchObject({ error: { code: 'avatar-frame-disabled' } });

    await request(server, `/api/admin/avatar-frames/${frame.id}`, { method: 'DELETE', cookie: server.adminCookie });
    expect(await request(server, '/api/auth/me', { cookie: server.userCookie }).then((r) => r.json()))
      .toMatchObject({ avatarFrameId: null });
    expect((await select({ avatarFrameId: null })).status).toBe(200);
  });

  it('serves versioned images with immutable caching and 304 on matching ETag', async () => {
    const server = await startServer();
    const frame = await createFrame(server);
    const image = await request(server, frame.url, { cookie: server.userCookie });
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(image.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(Buffer.from(await image.arrayBuffer())).toEqual(PNG_HEADER);

    const etag = image.headers.get('etag')!;
    const cached = await request(server, frame.url, { cookie: server.userCookie, headers: { 'if-none-match': etag } });
    expect(cached.status).toBe(304);

    const stale = frame.url.replace(/[0-9a-f]{16}/, 'ffffffffffffffff');
    const fallback = await request(server, stale, { cookie: server.userCookie });
    expect(fallback.status).toBe(200);
    expect(fallback.headers.get('cache-control')).toBe('no-store');
  });

  it('applies the avatar body limit to frame uploads', async () => {
    const small = await startServer({ avatarBodyLimitBytes: 64 * 1024 });
    const rejected = await request(small, '/api/admin/avatar-frames', {
      method: 'POST', cookie: small.adminCookie, body: { name: '大图', image: PNG_LARGE },
    });
    expect(rejected.status).toBe(413);

    const large = await startServer({ avatarBodyLimitBytes: 3 * 1024 * 1024 });
    const image = `data:image/png;base64,${Buffer.concat([PNG_HEADER, Buffer.alloc(2 * 1024 * 1024 - PNG_HEADER.length)]).toString('base64')}`;
    const accepted = await request(large, '/api/admin/avatar-frames', {
      method: 'POST', cookie: large.adminCookie, body: { name: '两兆', image },
    });
    expect(accepted.status).toBe(201);
  });
});
