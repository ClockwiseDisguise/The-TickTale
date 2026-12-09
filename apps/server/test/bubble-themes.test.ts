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

function png(width: number, height: number): string {
  const bytes = Buffer.alloc(29);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

const WARM = {
  name: '暖白', image: png(325, 150),
  slice: { top: 50, right: 62, bottom: 40, left: 112 }, scaleBp: 620, textColor: '#1F2933',
};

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

interface ThemeBody {
  theme: {
    id: string; name: string; url: string; width: number; height: number;
    slice: { top: number; right: number; bottom: number; left: number };
    scaleBp: number; textColor: string; disabled: boolean;
  };
}

async function createTheme(server: TestServer, input: Partial<typeof WARM> = {}) {
  const response = await request(server, '/api/admin/bubble-themes', {
    method: 'POST', cookie: server.adminCookie, body: { ...WARM, ...input },
  });
  expect(response.status).toBe(201);
  return (await response.json() as ThemeBody).theme;
}

describe('bubble theme HTTP API', () => {
  it('requires a session for the catalog and administrator rights for management', async () => {
    const server = await startServer();
    expect((await request(server, '/api/bubble-themes')).status).toBe(401);
    expect((await request(server, '/api/bubble-themes', { cookie: server.userCookie })).status).toBe(200);
    for (const [method, path] of [['GET', '/api/admin/bubble-themes'], ['POST', '/api/admin/bubble-themes']] as const) {
      expect((await request(server, path, { method, body: method === 'POST' ? {} : undefined })).status).toBe(401);
      expect((await request(server, path, { method, cookie: server.userCookie, body: method === 'POST' ? {} : undefined })).status).toBe(403);
    }
  });

  it('uploads layouts, rejects impossible slices, and serves the catalog with parsed dimensions', async () => {
    const server = await startServer();
    const theme = await createTheme(server);
    expect(theme).toMatchObject({
      name: '暖白', width: 325, height: 150, slice: WARM.slice, scaleBp: 620, textColor: '#1f2933', disabled: false,
    });
    expect(theme.url).toMatch(/^\/api\/bubble-themes\/[^/]+\/[0-9a-f]{16}\.png$/);

    const impossible = await request(server, '/api/admin/bubble-themes', {
      method: 'POST', cookie: server.adminCookie,
      body: { ...WARM, name: '越界', slice: { top: 0, right: 200, bottom: 0, left: 200 } },
    });
    expect(impossible.status).toBe(400);
    expect(await impossible.json()).toMatchObject({ error: { code: 'invalid-bubble-theme' } });

    const oversized = await request(server, '/api/admin/bubble-themes', {
      method: 'POST', cookie: server.adminCookie, body: { ...WARM, name: '越界缩放', scaleBp: 2_147_483_648 },
    });
    expect(oversized.status).toBe(400);
    expect(await oversized.json()).toMatchObject({ error: { code: 'invalid-request' } });

    const catalog = await request(server, '/api/bubble-themes', { cookie: server.userCookie });
    expect(await catalog.json()).toMatchObject({ themes: [{ id: theme.id, width: 325, height: 150 }] });
  });

  it('updates layout, replaces images with new versions and disables entries', async () => {
    const server = await startServer();
    const theme = await createTheme(server);

    const updated = await request(server, `/api/admin/bubble-themes/${theme.id}`, {
      method: 'PATCH', cookie: server.adminCookie, body: { scaleBp: 700, textColor: '#ABCDEF' },
    });
    expect(await updated.json()).toMatchObject({ theme: { scaleBp: 700, textColor: '#abcdef' } });

    const replaced = await request(server, `/api/admin/bubble-themes/${theme.id}/image`, {
      method: 'PUT', cookie: server.adminCookie, body: { image: png(640, 200) },
    });
    const next = (await replaced.json() as ThemeBody).theme;
    expect(next).toMatchObject({ width: 640, height: 200 });
    expect(next.url).not.toBe(theme.url);

    const disabled = await request(server, `/api/admin/bubble-themes/${theme.id}`, {
      method: 'PATCH', cookie: server.adminCookie, body: { disabled: true },
    });
    expect(await disabled.json()).toMatchObject({ theme: { disabled: true } });
    expect((await request(server, '/api/admin/bubble-themes', { cookie: server.adminCookie }).then((r) => r.json())))
      .toMatchObject({ themes: [{ id: theme.id, disabled: true }] });
    expect((await request(server, '/api/bubble-themes', { cookie: server.userCookie }).then((r) => r.json())))
      .toMatchObject({ themes: [{ id: theme.id, disabled: true }] });
  });

  it('selects only enabled themes and clears the reference when the theme is deleted', async () => {
    const server = await startServer();
    const theme = await createTheme(server);
    const select = (body: unknown) => request(server, '/api/accounts/me/bubble-theme', {
      method: 'PATCH', cookie: server.userCookie, body,
    });

    const selected = await select({ bubbleThemeId: theme.id });
    expect(selected.status).toBe(200);
    expect(await selected.json()).toMatchObject({ bubbleThemeId: theme.id });
    expect(await request(server, '/api/auth/me', { cookie: server.userCookie }).then((r) => r.json()))
      .toMatchObject({ bubbleThemeId: theme.id });

    expect((await select({ bubbleThemeId: 'missing-theme' })).status).toBe(404);
    await request(server, `/api/admin/bubble-themes/${theme.id}`, {
      method: 'PATCH', cookie: server.adminCookie, body: { disabled: true },
    });
    const disabled = await select({ bubbleThemeId: theme.id });
    expect(disabled.status).toBe(409);
    expect(await disabled.json()).toMatchObject({ error: { code: 'bubble-theme-disabled' } });

    await request(server, `/api/admin/bubble-themes/${theme.id}`, { method: 'DELETE', cookie: server.adminCookie });
    expect(await request(server, '/api/auth/me', { cookie: server.userCookie }).then((r) => r.json()))
      .toMatchObject({ bubbleThemeId: null });
    expect((await select({ bubbleThemeId: null })).status).toBe(200);
    expect((await request(server, '/api/bubble-themes', { cookie: server.userCookie }).then((r) => r.json())))
      .toEqual({ themes: [] });
  });

  it('serves versioned images with immutable caching and 304 on matching ETag', async () => {
    const server = await startServer();
    const theme = await createTheme(server);
    const image = await request(server, theme.url, { cookie: server.userCookie });
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(image.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');

    const etag = image.headers.get('etag')!;
    const cached = await request(server, theme.url, { cookie: server.userCookie, headers: { 'if-none-match': etag } });
    expect(cached.status).toBe(304);

    const stale = theme.url.replace(/[0-9a-f]{16}/, 'ffffffffffffffff');
    const fallback = await request(server, stale, { cookie: server.userCookie });
    expect(fallback.status).toBe(200);
    expect(fallback.headers.get('cache-control')).toBe('no-store');

    await request(server, `/api/admin/bubble-themes/${theme.id}`, { method: 'DELETE', cookie: server.adminCookie });
    expect((await request(server, theme.url, { cookie: server.userCookie })).status).toBe(404);
  });

  it('applies the avatar body limit to theme uploads', async () => {
    const server = await startServer({ avatarBodyLimitBytes: 64 * 1024 });
    const large = `data:image/png;base64,${Buffer.concat([Buffer.from(png(325, 150).split(',')[1]!, 'base64'), Buffer.alloc(100 * 1024)]).toString('base64')}`;
    const rejected = await request(server, '/api/admin/bubble-themes', {
      method: 'POST', cookie: server.adminCookie, body: { ...WARM, image: large },
    });
    expect(rejected.status).toBe(413);
  });
});
