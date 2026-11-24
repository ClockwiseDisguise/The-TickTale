import { createServer } from 'node:http';
import {
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository,
  createInMemoryFriendRepository, createInMemoryGameStatsRepository, createInMemoryInvitationCodeRepository,
  createInMemorySessionStore,
} from '@ticktale/persistence';
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpHandler } from '../../src/interfaces/http/handler.js';
import type { HttpConfig } from '../../src/interfaces/http/dependencies.js';
import { CAPTCHA_TTL_MS, createCaptchaService } from '../../src/application/accounts/captcha/captcha-service.js';
import type { CaptchaService, CaptchaServiceOptions } from '../../src/application/accounts/captcha/captcha-service.js';
import { createAccountServices } from '../../src/application/accounts/services.js';
import type { AccountServices } from '../../src/application/accounts/services.js';
import type { AccountId, GameId, JournalEntry, RoleId } from '@ticktale/core';
import type { Logger } from '../../src/infrastructure/logger.js';

const PASSWORD = 'CorrectHorseBatteryStaple1';
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x00,
]);
const PNG_AVATAR = `data:image/png;base64,${PNG_BYTES.toString('base64')}`;
const JPEG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const JPEG_AVATAR = `data:image/jpeg;base64,${JPEG_BYTES.toString('base64')}`;
const silentLogger: Logger = { info() {}, warn() {}, error() {} };

const journalEntry = (gameId: string, seq: number): JournalEntry => ({
  id: `${gameId}:j${seq}`, seq, day: 0, phase: 'day', category: 'process',
  audience: { kind: 'public' }, event: { type: 'game.started' },
} as JournalEntry);

interface TestServer {
  readonly base: string;
  readonly captcha: CaptchaService;
  readonly services: AccountServices;
  close(): Promise<void>;
}

const running: TestServer[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.close()));
});

async function startServer(
  overrides: Partial<HttpConfig> = {},
  captchaOptions: CaptchaServiceOptions = {},
): Promise<TestServer> {
  const services = createAccountServices(
    createInMemoryAccountRepository(),
    createInMemoryFriendRepository(),
    createInMemoryGameStatsRepository(),
    createInMemoryInvitationCodeRepository(),
    createInMemorySessionStore(),
    { sessionTtlMs: 7 * 24 * 60 * 60 * 1000, aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository(), avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository() },
  );
  const captcha = createCaptchaService(captchaOptions);
  const server = createServer(createHttpHandler({
    registrationMode: 'open',
    storage: 'memory',
    cookieName: 'ticktale_session',
    secureCookies: false,
    corsOrigins: [],
    bodyLimitBytes: 16 * 1024,
    avatarBodyLimitBytes: 3 * 1024 * 1024,
    authRateLimit: { max: 1_000, windowMs: 60_000 },
    friendsRateLimit: { max: 1_000, windowMs: 60_000 },
    adminRateLimit: { max: 1_000, windowMs: 60_000 },
    aiSettingsRateLimit: { max: 1_000, windowMs: 60_000 },
    recordsRateLimit: { max: 1_000, windowMs: 60_000 },
    aiSettingsBodyLimitBytes: 32 * 1024,
    ...overrides,
    ...services,
    captcha,
    logger: silentLogger,
  }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server did not expose a TCP port');
  const instance: TestServer = {
    base: `http://127.0.0.1:${address.port}`,
    captcha,
    services,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
  running.push(instance);
  return instance;
}

function post(base: string, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function sessionCookie(response: Response): string {
  const setCookie = response.headers.getSetCookie()[0];
  if (!setCookie) throw new Error('response did not set a session cookie');
  return setCookie.split(';')[0]!;
}

interface AccountBody { id: string; username: string; email: string; displayName: string; avatar: string | null; recordsVisibility: 'public' | 'friends' | 'private' }
interface ErrorBody { error: { code: string } }
interface LoginBody { profile: AccountBody; expiresAt: number }

async function read<T>(response: Response): Promise<T> {
  return await response.json() as T;
}

function solvedCaptcha(server: TestServer): { captchaId: string; captcha: string } {
  const challenge = server.captcha.issue();
  return { captchaId: challenge.id, captcha: challenge.code };
}

function submitLogin(server: TestServer, username: string, password: string): Promise<Response> {
  return post(server.base, '/api/auth/login', { username, password, ...solvedCaptcha(server) });
}

function register(server: TestServer, username = 'alice', email = `${username}@gmail.com`): Promise<Response> {
  return post(server.base, '/api/auth/register', {
    username, email, displayName: '爱丽丝', password: PASSWORD, ...solvedCaptcha(server),
  });
}

describe('account HTTP API', () => {
  it('registers, logs in, reads and updates the profile, then logs out', async () => {
    const server = await startServer();
    const registered = await register(server);
    expect(registered.status).toBe(201);
    const profile = await read<AccountBody>(registered);
    expect(profile).toMatchObject({ username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝' });
    expect(profile).not.toHaveProperty('passwordHash');

    const duplicate = await register(server);
    expect(duplicate.status).toBe(409);
    expect((await read<ErrorBody>(duplicate)).error.code).toBe('username-taken');

    const login = await submitLogin(server, 'alice', PASSWORD);
    expect(login.status).toBe(200);
    const setCookie = login.headers.getSetCookie()[0]!;
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('SameSite=Strict');
    expect(setCookie).not.toContain('Secure');
    const cookie = sessionCookie(login);
    const grant = await read<LoginBody>(login);
    expect(grant.profile.id).toBe(profile.id);
    expect(grant.expiresAt).toBeGreaterThan(Date.now());

    const current = await fetch(`${server.base}/api/auth/me`, { headers: { cookie } });
    expect(current.status).toBe(200);
    expect((await read<AccountBody>(current)).id).toBe(profile.id);

    const updated = await fetch(`${server.base}/api/accounts/me`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ displayName: '钟楼旅人' }),
    });
    expect(updated.status).toBe(200);
    expect((await read<AccountBody>(updated)).displayName).toBe('钟楼旅人');

    const logout = await fetch(`${server.base}/api/auth/logout`, { method: 'POST', headers: { cookie } });
    expect(logout.status).toBe(200);
    expect(await read<{ ok: boolean }>(logout)).toEqual({ ok: true });
    expect(logout.headers.getSetCookie()[0]).toContain('Max-Age=0');

    const revoked = await fetch(`${server.base}/api/auth/me`, { headers: { cookie } });
    expect(revoked.status).toBe(401);
    expect((await read<ErrorBody>(revoked)).error.code).toBe('unauthenticated');
  });

  it('returns the same error for an unknown account and a wrong password', async () => {
    const server = await startServer();
    await register(server);

    const unknown = await submitLogin(server, 'nobody', PASSWORD);
    expect(unknown.status).toBe(401);
    expect((await read<ErrorBody>(unknown)).error.code).toBe('invalid-credentials');

    const wrong = await submitLogin(server, 'alice', 'not-the-password');
    expect(wrong.status).toBe(401);
    expect((await read<ErrorBody>(wrong)).error.code).toBe('invalid-credentials');
  });

  it('issues an image captcha and consumes each challenge once', async () => {
    const server = await startServer();
    const issued = await fetch(`${server.base}/api/auth/captcha`);
    expect(issued.status).toBe(200);
    expect(issued.headers.get('cache-control')).toBe('no-store');
    const challenge = await read<{ id: string; image: string; expiresAt: number }>(issued);
    expect(challenge.image.startsWith('data:image/svg+xml;base64,')).toBe(true);
    expect(challenge).not.toHaveProperty('code');
    expect(challenge.expiresAt).toBeGreaterThan(Date.now());

    const wrong = await post(server.base, '/api/auth/login', {
      username: 'alice', password: PASSWORD, captchaId: challenge.id, captcha: 'ZZZZZZ',
    });
    expect(wrong.status).toBe(400);
    expect((await read<ErrorBody>(wrong)).error.code).toBe('captcha-invalid');

    const reused = await post(server.base, '/api/auth/login', {
      username: 'alice', password: PASSWORD, captchaId: challenge.id, captcha: 'ZZZZZZ',
    });
    expect(reused.status).toBe(400);
    expect((await read<ErrorBody>(reused)).error.code).toBe('captcha-expired');
  });

  it('rejects captcha challenges after their five-minute window', async () => {
    let now = 1_000;
    const server = await startServer({}, { now: () => now });
    const challenge = server.captcha.issue();
    now += CAPTCHA_TTL_MS;

    const expired = await post(server.base, '/api/auth/register', {
      username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: PASSWORD,
      captchaId: challenge.id, captcha: challenge.code,
    });
    expect(expired.status).toBe(400);
    expect((await read<ErrorBody>(expired)).error.code).toBe('captcha-expired');
  });

  it('rejects malformed bodies, extra fields, wrong media types and oversized requests', async () => {
    const server = await startServer({ bodyLimitBytes: 1_024 });

    const malformed = await fetch(`${server.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    expect(malformed.status).toBe(400);

    const extra = await post(server.base, '/api/auth/register', {
      username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: PASSWORD,
      ...solvedCaptcha(server), role: 'admin',
    });
    expect(extra.status).toBe(400);

    const missingCaptcha = await post(server.base, '/api/auth/register', {
      username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: PASSWORD,
    });
    expect(missingCaptcha.status).toBe(400);
    expect((await read<ErrorBody>(missingCaptcha)).error.code).toBe('invalid-request');

    const media = await fetch(`${server.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'hello',
    });
    expect(media.status).toBe(415);

    const oversized = await post(server.base, '/api/auth/register', {
      username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: 'x'.repeat(2_000),
    });
    expect(oversized.status).toBe(413);
  });

  it('enforces domain validation from accounts', async () => {
    const server = await startServer();
    const weak = await post(server.base, '/api/auth/register', {
      username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: 'short',
      ...solvedCaptcha(server),
    });
    expect(weak.status).toBe(400);
    expect((await read<ErrorBody>(weak)).error.code).toBe('invalid-password');

    const badName = await post(server.base, '/api/auth/register', {
      username: '1alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: PASSWORD,
      ...solvedCaptcha(server),
    });
    expect(badName.status).toBe(400);
    expect((await read<ErrorBody>(badName)).error.code).toBe('invalid-username');

    const badEmail = await post(server.base, '/api/auth/register', {
      username: 'alice', email: 'alice@example.com', displayName: '爱丽丝', password: PASSWORD,
      ...solvedCaptcha(server),
    });
    expect(badEmail.status).toBe(400);
    expect((await read<ErrorBody>(badEmail)).error.code).toBe('invalid-email');
  });

  it('rejects a duplicate email even when the username is available', async () => {
    const server = await startServer();
    await register(server, 'alice', 'alice@gmail.com');
    const duplicate = await register(server, 'bob', 'ALICE@gmail.com');
    expect(duplicate.status).toBe(409);
    expect((await read<ErrorBody>(duplicate)).error.code).toBe('email-taken');
  });

  it('marks the cookie Secure when configured', async () => {
    const server = await startServer({ secureCookies: true });
    await register(server);
    const login = await submitLogin(server, 'alice', PASSWORD);
    expect(login.headers.getSetCookie()[0]).toContain('Secure');
  });

  it('rate limits repeated authentication attempts', async () => {
    const server = await startServer({ authRateLimit: { max: 1, windowMs: 60_000 } });
    const first = await submitLogin(server, 'alice', PASSWORD);
    expect(first.status).toBe(401);
    const limited = await submitLogin(server, 'alice', PASSWORD);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
    expect((await read<ErrorBody>(limited)).error.code).toBe('rate-limited');
  });

  it('uploads an avatar and serves it from a versioned long-cache URL on every profile read', async () => {
    const server = await startServer();
    const registered = await read<AccountBody>(await register(server));
    expect(registered.avatar).toBeNull();
    const login = await submitLogin(server, 'alice', PASSWORD);
    const cookie = sessionCookie(login);

    const uploaded = await fetch(`${server.base}/api/accounts/me/avatar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ avatar: PNG_AVATAR }),
    });
    expect(uploaded.status).toBe(200);
    const uploadedBody = await read<AccountBody>(uploaded);
    expect(uploadedBody.avatar).toMatch(new RegExp(`^/api/avatars/${registered.id}/[0-9a-f]{16}\\.png$`));

    const current = await fetch(`${server.base}/api/auth/me`, { headers: { cookie } });
    expect((await read<AccountBody>(current)).avatar).toBe(uploadedBody.avatar);

    const anonymous = await fetch(`${server.base}${uploadedBody.avatar}`);
    expect(anonymous.status).toBe(401);

    const image = await fetch(`${server.base}${uploadedBody.avatar}`, { headers: { cookie } });
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(image.headers.get('cache-control')).toContain('immutable');
    expect(image.headers.get('cache-control')).toContain('private');
    expect(Buffer.from(await image.arrayBuffer())).toEqual(PNG_BYTES);

    const etag = image.headers.get('etag');
    expect(etag).toBeTruthy();
    const revalidated = await fetch(`${server.base}${uploadedBody.avatar}`, { headers: { cookie, 'if-none-match': etag! } });
    expect(revalidated.status).toBe(304);
    expect(await revalidated.text()).toBe('');
    // If-None-Match 允许弱前缀与逗号列表。
    const weakList = await fetch(`${server.base}${uploadedBody.avatar}`, { headers: { cookie, 'if-none-match': `W/"stale", ${etag!}` } });
    expect(weakList.status).toBe(304);
    const changed = await fetch(`${server.base}${uploadedBody.avatar}`, { headers: { cookie, 'if-none-match': '"0000000000000000"' } });
    expect(changed.status).toBe(200);

    // 旧版本 URL 不要求仍然可缓存，但仍返回当前图片，避免房间里的旧投影变成破图。
    const staleUrl = uploadedBody.avatar!.replace(/[0-9a-f]{16}(?=\.png$)/, '0000000000000000');
    const stale = await fetch(`${server.base}${staleUrl}`, { headers: { cookie } });
    expect(stale.status).toBe(200);
    expect(stale.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await stale.arrayBuffer())).toEqual(PNG_BYTES);

    const missing = await fetch(`${server.base}/api/avatars/no-such-account/0000000000000000.png`, { headers: { cookie } });
    expect(missing.status).toBe(404);
  });

  it('serves the current image from an old avatar URL after the format changes', async () => {
    const server = await startServer();
    await read<AccountBody>(await register(server));
    const cookie = sessionCookie(await submitLogin(server, 'alice', PASSWORD));
    const upload = (avatar: string) => fetch(`${server.base}/api/accounts/me/avatar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ avatar }),
    });

    const png = await read<AccountBody>(await upload(PNG_AVATAR));
    expect(png.avatar).toMatch(/\.png$/);
    const jpeg = await read<AccountBody>(await upload(JPEG_AVATAR));
    expect(jpeg.avatar).toMatch(/\.jpg$/);
    expect(jpeg.avatar).not.toBe(png.avatar);

    // 旧 URL 的版本与扩展名都对不上，但房间快照可能仍持有它，不能变成破图。
    const stale = await fetch(`${server.base}${png.avatar}`, { headers: { cookie } });
    expect(stale.status).toBe(200);
    expect(stale.headers.get('content-type')).toBe('image/jpeg');
    expect(stale.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await stale.arrayBuffer())).toEqual(JPEG_BYTES);

    const current = await fetch(`${server.base}${jpeg.avatar}`, { headers: { cookie } });
    expect(current.status).toBe(200);
    expect(current.headers.get('content-type')).toBe('image/jpeg');
    expect(current.headers.get('cache-control')).toContain('immutable');
    expect(Buffer.from(await current.arrayBuffer())).toEqual(JPEG_BYTES);
  });

  it('shows a public profile to other accounts and scopes match records to everyone, friends or self', async () => {
    const server = await startServer();
    const alice = await read<AccountBody>(await register(server, 'alice'));
    const bob = await read<AccountBody>(await register(server, 'bob'));
    const bobCookie = sessionCookie(await submitLogin(server, 'bob', PASSWORD));
    const aliceCookie = sessionCookie(await submitLogin(server, 'alice', PASSWORD));
    const profilePath = `${server.base}/api/accounts/${alice.id}/profile`;
    const setVisibility = (recordsVisibility: string) => fetch(`${server.base}/api/accounts/me/records-visibility`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: aliceCookie },
      body: JSON.stringify({ recordsVisibility }),
    });

    const anonymous = await fetch(profilePath);
    expect(anonymous.status).toBe(401);

    const visible = await fetch(profilePath, { headers: { cookie: bobCookie } });
    expect(visible.status).toBe(200);
    expect(await read<{ visible: boolean; recordsHidden?: boolean; profile?: unknown }>(visible)).toEqual({
      visible: true,
      recordsHidden: false,
      profile: { id: alice.id, username: 'alice', displayName: '爱丽丝', avatar: null, avatarFrameId: null, bubbleThemeId: null, createdAt: expect.any(Number) },
    });

    const friendsOnly = await setVisibility('friends');
    expect(friendsOnly.status).toBe(200);
    expect((await read<AccountBody>(friendsOnly)).recordsVisibility).toBe('friends');
    expect((await read<{ recordsHidden: boolean }>(await fetch(profilePath, { headers: { cookie: bobCookie } }))).recordsHidden).toBe(true);
    const request = await server.services.friends.sendRequest(alice.id as AccountId, bob.id as AccountId);
    await server.services.friends.acceptRequest(bob.id as AccountId, request.id);
    expect((await read<{ recordsHidden: boolean }>(await fetch(profilePath, { headers: { cookie: bobCookie } }))).recordsHidden).toBe(false);

    const hidden = await setVisibility('private');
    expect(hidden.status).toBe(200);
    expect((await read<AccountBody>(hidden)).recordsVisibility).toBe('private');
    expect(await read<{ visible: boolean; recordsHidden?: boolean; profile?: unknown }>(await fetch(profilePath, { headers: { cookie: bobCookie } })))
      .toMatchObject({
        visible: true, recordsHidden: true,
        profile: { id: alice.id, username: 'alice', displayName: '爱丽丝', avatar: null },
      });
    expect((await read<AccountBody>(await fetch(`${server.base}/api/auth/me`, { headers: { cookie: aliceCookie } }))))
      .toMatchObject({ displayName: '爱丽丝', recordsVisibility: 'private' });
    expect(await read<{ visible: boolean }>(await fetch(`${server.base}/api/accounts/missing/profile`, { headers: { cookie: bobCookie } })))
      .toEqual({ visible: false });
    const malformed = await fetch(`${server.base}/api/accounts/%E0%A4%A/profile`, { headers: { cookie: bobCookie } });
    expect(malformed.status).toBe(400);

    const extra = await fetch(`${server.base}/api/accounts/me/records-visibility`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: aliceCookie },
      body: JSON.stringify({ recordsVisibility: 'public', targetId: 'victim' }),
    });
    expect(extra.status).toBe(400);
    expect((await setVisibility('everyone')).status).toBe(400);
  });

  it('rejects unauthenticated, malformed and oversized avatar uploads', async () => {
    const server = await startServer();
    const anonymous = await post(server.base, '/api/accounts/me/avatar', { avatar: PNG_AVATAR });
    expect(anonymous.status).toBe(401);

    await register(server);
    const login = await submitLogin(server, 'alice', PASSWORD);
    const cookie = sessionCookie(login);

    const invalid = await post(server.base, '/api/accounts/me/avatar', {
      avatar: `data:image/png;base64,${Buffer.from('GIF89a------', 'latin1').toString('base64')}`,
    }, { cookie });
    expect(invalid.status).toBe(400);
    expect((await read<ErrorBody>(invalid)).error.code).toBe('invalid-avatar');

    const extra = await post(server.base, '/api/accounts/me/avatar', {
      avatar: PNG_AVATAR, targetId: 'victim',
    }, { cookie });
    expect(extra.status).toBe(400);

    const limited = await startServer({ avatarBodyLimitBytes: 1_024 });
    await register(limited);
    const limitedLogin = await submitLogin(limited, 'alice', PASSWORD);
    const oversized = await post(limited.base, '/api/accounts/me/avatar', {
      avatar: `data:image/png;base64,${'A'.repeat(2_000)}`,
    }, { cookie: sessionCookie(limitedLogin) });
    expect(oversized.status).toBe(413);
  });
});

describe('account HTTP API cross-origin access', () => {
  it('answers preflight only for allowed origins', async () => {
    const server = await startServer({ corsOrigins: ['http://127.0.0.1:5173'] });
    const allowed = await fetch(`${server.base}/api/auth/login`, {
      method: 'OPTIONS',
      headers: {
        origin: 'http://127.0.0.1:5173',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5173');
    expect(allowed.headers.get('access-control-allow-credentials')).toBe('true');
    expect(allowed.headers.get('access-control-allow-methods')).toContain('PUT');

    const denied = await fetch(`${server.base}/api/auth/login`, {
      method: 'OPTIONS',
      headers: { origin: 'http://evil.example', 'access-control-request-method': 'POST' },
    });
    expect(denied.status).toBe(204);
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();

    const health = await fetch(`${server.base}/api/health`, { headers: { origin: 'http://127.0.0.1:5173' } });
    expect(await read<{ ok: boolean; storage: string }>(health)).toEqual({ ok: true, storage: 'memory' });
    expect(health.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5173');
  });

  it('returns win rate stats by account id and scopes them to everyone, friends or self', async () => {
    const server = await startServer();
    await register(server);
    const bob = await read<AccountBody>(await register(server, 'bob'));
    const login = await submitLogin(server, 'alice', PASSWORD);
    const cookie = sessionCookie(login);
    const profile = (await read<LoginBody>(login)).profile;
    const bobCookie = sessionCookie(await submitLogin(server, 'bob', PASSWORD));

    const empty = await fetch(`${server.base}/api/accounts/${profile.id}/stats`, { headers: { cookie } });
    expect(empty.status).toBe(200);
    expect(await read(empty)).toEqual({
      total: { games: 0, wins: 0 },
      byAlignment: {
        good: { games: 0, wins: 0 },
        evil: { games: 0, wins: 0 },
      },
      byRole: [],
    });

    await server.services.gameStats.recordGame({
      gameId: 'game-1' as GameId,
      winner: 'good',
      endedAt: 1_000,
      journal: [],
      players: [{
        accountId: profile.id as AccountId, seat: 1, displayName: '爱丽丝',
        role: 'imp' as RoleId, alignment: 'evil', won: false, alive: true,
      }],
    });

    const expected = {
      total: { games: 1, wins: 0 },
      byAlignment: {
        good: { games: 0, wins: 0 },
        evil: { games: 1, wins: 0 },
      },
      byRole: [{ role: 'imp', games: 1, wins: 0 }],
    };
    const stats = await fetch(`${server.base}/api/accounts/${profile.id}/stats`, { headers: { cookie } });
    expect(stats.status).toBe(200);
    expect(await read(stats)).toEqual(expected);

    const peer = await fetch(`${server.base}/api/accounts/${profile.id}/stats`, { headers: { cookie: bobCookie } });
    expect(peer.status).toBe(200);
    expect(await read(peer)).toEqual(expected);

    const setVisibility = (recordsVisibility: string) => fetch(`${server.base}/api/accounts/me/records-visibility`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ recordsVisibility }),
    });
    const statsPath = `${server.base}/api/accounts/${profile.id}/stats`;
    expect((await setVisibility('friends')).status).toBe(200);
    expect((await fetch(statsPath, { headers: { cookie: bobCookie } })).status).toBe(403);
    const request = await server.services.friends.sendRequest(profile.id as AccountId, bob.id as AccountId);
    await server.services.friends.acceptRequest(bob.id as AccountId, request.id);
    expect((await fetch(statsPath, { headers: { cookie: bobCookie } })).status).toBe(200);
    expect((await setVisibility('private')).status).toBe(200);
    expect((await fetch(statsPath, { headers: { cookie: bobCookie } })).status).toBe(403);
    expect((await fetch(statsPath, { headers: { cookie } })).status).toBe(200);

    const missing = await fetch(`${server.base}/api/accounts/nobody/stats`, { headers: { cookie } });
    expect(missing.status).toBe(404);
    expect((await fetch(`${server.base}/api/accounts/${profile.id}/stats`)).status).toBe(401);

    const malformed = await fetch(`${server.base}/api/accounts/%E0%A4%A/stats`, { headers: { cookie } });
    expect(malformed.status).toBe(400);
    expect((await read<ErrorBody>(malformed)).error.code).toBe('invalid-request');
  });

  it('serves recent games and favorites with the same visibility gate', async () => {
    const server = await startServer();
    await register(server);
    await register(server, 'bob');
    const login = await submitLogin(server, 'alice', PASSWORD);
    const cookie = sessionCookie(login);
    const profile = (await read<LoginBody>(login)).profile;
    const bobCookie = sessionCookie(await submitLogin(server, 'bob', PASSWORD));

    await server.services.gameStats.recordGame({
      gameId: 'game-1' as GameId,
      winner: 'good',
      endedAt: 1_000,
      journal: [],
      players: [{
        accountId: profile.id as AccountId, seat: 1, displayName: '爱丽丝',
        role: 'imp' as RoleId, alignment: 'evil', won: false, alive: true,
      }],
    });

    const list = await fetch(`${server.base}/api/accounts/${profile.id}/games`, { headers: { cookie } });
    expect(list.status).toBe(200);
    expect(await read(list)).toEqual({
      recent: [{ gameId: 'game-1', role: 'imp', alignment: 'evil', won: false, endedAt: 1_000, favorited: false }],
      favorites: [],
    });

    const favorite = (method: string, gameId: string) => fetch(
      `${server.base}/api/accounts/me/games/${gameId}/favorite`, { method, headers: { cookie } },
    );
    expect((await favorite('PUT', 'game-1')).status).toBe(200);
    const favorited = await read<{ recent: { favorited: boolean }[]; favorites: { gameId: string }[] }>(
      await fetch(`${server.base}/api/accounts/${profile.id}/games`, { headers: { cookie } }),
    );
    expect(favorited.recent[0]!.favorited).toBe(true);
    expect(favorited.favorites.map(entry => entry.gameId)).toEqual(['game-1']);
    expect((await favorite('DELETE', 'game-1')).status).toBe(200);
    expect((await read<{ favorites: unknown[] }>(await fetch(`${server.base}/api/accounts/${profile.id}/games`, { headers: { cookie } }))).favorites).toEqual([]);
    expect((await favorite('PUT', 'missing')).status).toBe(404);

    const peer = await fetch(`${server.base}/api/accounts/${profile.id}/games`, { headers: { cookie: bobCookie } });
    expect(peer.status).toBe(200);
    await fetch(`${server.base}/api/accounts/me/records-visibility`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ recordsVisibility: 'private' }),
    });
    expect((await fetch(`${server.base}/api/accounts/${profile.id}/games`, { headers: { cookie: bobCookie } })).status).toBe(403);
    expect((await fetch(`${server.base}/api/accounts/${profile.id}/games`, { headers: { cookie } })).status).toBe(200);
    expect((await fetch(`${server.base}/api/accounts/${profile.id}/games`)).status).toBe(401);

    for (let index = 1; index <= 20; index += 1) {
      await server.services.gameStats.recordGame({
        gameId: `limit-${index}` as GameId,
        winner: 'good',
        endedAt: 2_000 + index,
        journal: [],
        players: [{
          accountId: profile.id as AccountId, seat: 1, displayName: '爱丽丝',
          role: 'washerwoman' as RoleId, alignment: 'good', won: true, alive: true,
        }],
      });
      await server.services.gameStats.setFavorite(profile.id as AccountId, `limit-${index}` as GameId, true);
    }
    await server.services.gameStats.recordGame({
      gameId: 'overflow' as GameId,
      winner: 'good',
      endedAt: 3_000,
      journal: [],
      players: [{
        accountId: profile.id as AccountId, seat: 1, displayName: '爱丽丝',
        role: 'washerwoman' as RoleId, alignment: 'good', won: true, alive: true,
      }],
    });
    const overflow = await favorite('PUT', 'overflow');
    expect(overflow.status).toBe(409);
    expect((await read<ErrorBody>(overflow)).error.code).toBe('favorite-limit-reached');
  });

  it('serves a game detail to viewers allowed to see the target records', async () => {
    const server = await startServer();
    await register(server);
    const bob = await read<AccountBody>(await register(server, 'bob'));
    const login = await submitLogin(server, 'alice', PASSWORD);
    const cookie = sessionCookie(login);
    const profile = (await read<LoginBody>(login)).profile;
    const bobCookie = sessionCookie(await submitLogin(server, 'bob', PASSWORD));

    await server.services.gameStats.recordGame({
      gameId: 'game-1' as GameId,
      winner: 'good',
      endedAt: 1_000,
      journal: [],
      players: [
        {
          accountId: profile.id as AccountId, seat: 2, displayName: 'Alice',
          role: 'imp' as RoleId, alignment: 'evil', won: false, alive: false,
        },
        {
          accountId: bob.id as AccountId, seat: 1, displayName: 'Bob',
          role: 'washerwoman' as RoleId, alignment: 'good', won: true, alive: true,
        },
      ],
    });
    await server.services.gameStats.recordGame({
      gameId: 'game-2' as GameId,
      winner: 'evil',
      endedAt: 2_000,
      journal: [],
      players: [{
        accountId: profile.id as AccountId, seat: 1, displayName: 'Alice',
        role: 'imp' as RoleId, alignment: 'evil', won: true, alive: true,
      }],
    });

    const detailUrl = (accountId: string, gameId: string) => `${server.base}/api/accounts/${accountId}/games/${gameId}`;
    const detail = await fetch(detailUrl(profile.id, 'game-1'), { headers: { cookie: bobCookie } });
    expect(detail.status).toBe(200);
    expect(await read(detail)).toEqual({
      gameId: 'game-1',
      winner: 'good',
      endedAt: 1_000,
      players: [
        { seat: 1, displayName: 'Bob', role: 'washerwoman', alignment: 'good', won: true, alive: true },
        { seat: 2, displayName: 'Alice', role: 'imp', alignment: 'evil', won: false, alive: false },
      ],
    });

    // 目标账号没有被该局引用时不能借公开主页读取；未知对局同样是 404。
    expect((await fetch(detailUrl(bob.id, 'game-2'), { headers: { cookie: bobCookie } })).status).toBe(404);
    expect((await fetch(detailUrl(profile.id, 'missing'), { headers: { cookie } })).status).toBe(404);
    expect((await fetch(detailUrl(profile.id, 'game-1'))).status).toBe(401);
    const malformed = await fetch(`${server.base}/api/accounts/${profile.id}/games/%E0%A4%A`, { headers: { cookie } });
    expect(malformed.status).toBe(400);
    expect((await read<ErrorBody>(malformed)).error.code).toBe('invalid-request');

    await fetch(`${server.base}/api/accounts/me/records-visibility`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ recordsVisibility: 'private' }),
    });
    expect((await fetch(detailUrl(profile.id, 'game-1'), { headers: { cookie: bobCookie } })).status).toBe(403);
    expect((await fetch(detailUrl(profile.id, 'game-1'), { headers: { cookie } })).status).toBe(200);
  });

  it('serves the truth journal only to participants and pages by seq cursor', async () => {
    const server = await startServer();
    await register(server);
    const bob = await read<AccountBody>(await register(server, 'bob'));
    await register(server, 'carol');
    const login = await submitLogin(server, 'alice', PASSWORD);
    const cookie = sessionCookie(login);
    const profile = (await read<LoginBody>(login)).profile;
    const bobCookie = sessionCookie(await submitLogin(server, 'bob', PASSWORD));
    const carolCookie = sessionCookie(await submitLogin(server, 'carol', PASSWORD));

    await server.services.gameStats.recordGame({
      gameId: 'game-journal' as GameId,
      winner: 'good',
      endedAt: 1_000,
      journal: [journalEntry('game-journal', 1), journalEntry('game-journal', 2), journalEntry('game-journal', 3)],
      players: [
        {
          accountId: profile.id as AccountId, seat: 1, displayName: 'Alice',
          role: 'imp' as RoleId, alignment: 'evil', won: false, alive: true,
        },
        {
          accountId: bob.id as AccountId, seat: 2, displayName: 'Bob',
          role: 'washerwoman' as RoleId, alignment: 'good', won: true, alive: true,
        },
      ],
    });

    const journalUrl = (accountId: string, gameId: string, query = '') =>
      `${server.base}/api/accounts/${accountId}/games/${gameId}/journal${query}`;
    const page = await fetch(journalUrl(profile.id, 'game-journal', '?afterSeq=0'), { headers: { cookie: bobCookie } });
    expect(page.status).toBe(200);
    expect(await read(page)).toMatchObject({
      gameId: 'game-journal',
      entries: [{ seq: 1 }, { seq: 2 }, { seq: 3 }],
      hasMore: false,
    });
    const tail = await fetch(journalUrl(profile.id, 'game-journal', '?afterSeq=2'), { headers: { cookie: bobCookie } });
    expect((await read<{ entries: { seq: number }[] }>(tail)).entries.map(entry => entry.seq)).toEqual([3]);

    // 游标只接受非负安全整数；缺省从 0 开始。
    for (const cursor of ['abc', '-1', '1.5']) {
      const invalid = await fetch(journalUrl(profile.id, 'game-journal', `?afterSeq=${cursor}`), { headers: { cookie: bobCookie } });
      expect(invalid.status).toBe(400);
      expect((await read<ErrorBody>(invalid)).error.code).toBe('invalid-request');
    }

    // 非参与者被拒；本人即使不校验参与者也可读。
    const outsider = await fetch(journalUrl(profile.id, 'game-journal'), { headers: { cookie: carolCookie } });
    expect(outsider.status).toBe(403);
    expect((await read<ErrorBody>(outsider)).error.code).toBe('game-record-forbidden');
    expect((await fetch(journalUrl(profile.id, 'game-journal'), { headers: { cookie } })).status).toBe(200);
    expect((await fetch(journalUrl(profile.id, 'missing'), { headers: { cookie } })).status).toBe(404);
    expect((await fetch(journalUrl(profile.id, 'game-journal'))).status).toBe(401);

    // 可见性门禁先于参与者校验：private 时连入座玩家也被挡住。
    await fetch(`${server.base}/api/accounts/me/records-visibility`, {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ recordsVisibility: 'private' }),
    });
    expect((await fetch(journalUrl(profile.id, 'game-journal'), { headers: { cookie: bobCookie } })).status).toBe(403);
    expect((await fetch(journalUrl(profile.id, 'game-journal'), { headers: { cookie } })).status).toBe(200);
  });

  it('rate-limits record reads per viewer instead of per URL', async () => {
    const server = await startServer({ recordsRateLimit: { max: 1, windowMs: 60_000 } });
    await register(server);
    const login = await submitLogin(server, 'alice', PASSWORD);
    const cookie = sessionCookie(login);
    const profile = (await read<LoginBody>(login)).profile;
    await server.services.gameStats.recordGame({
      gameId: 'game-limited' as GameId,
      winner: 'good',
      endedAt: 1_000,
      journal: [],
      players: [{
        accountId: profile.id as AccountId, seat: 1, displayName: 'Alice',
        role: 'imp' as RoleId, alignment: 'evil', won: false, alive: true,
      }],
    });

    const journalUrl = (gameId: string) => `${server.base}/api/accounts/${profile.id}/games/${gameId}/journal`;
    const statsUrl = `${server.base}/api/accounts/${profile.id}/stats`;
    const gamesUrl = `${server.base}/api/accounts/${profile.id}/games`;
    const detailUrl = `${server.base}/api/accounts/${profile.id}/games/game-limited`;
    expect((await fetch(journalUrl('game-limited'), { headers: { cookie } })).status).toBe(200);
    // 换对局 id 或换端点都落在同一查看者的桶里，不能靠改路径绕过。
    for (const url of [journalUrl('another-game'), statsUrl, gamesUrl, detailUrl]) {
      const limited = await fetch(url, { headers: { cookie } });
      expect(limited.status).toBe(429);
      expect(limited.headers.get('retry-after')).toBeTruthy();
      expect((await read<ErrorBody>(limited)).error.code).toBe('rate-limited');
    }
  });

  it('requires authentication for profile reads and writes', async () => {
    const server = await startServer();
    const me = await fetch(`${server.base}/api/auth/me`);
    expect(me.status).toBe(401);
    const patch = await fetch(`${server.base}/api/accounts/me`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: '无名氏' }),
    });
    expect(patch.status).toBe(401);
  });
});

it('requires and consumes an invitation code when registration is invite-only', async () => {
  const server = await startServer({ registrationMode: 'invite' });
  const admin = await server.services.accounts.register({
    username: 'admin', email: 'admin@gmail.com', displayName: '管理员', password: PASSWORD,
  });
  const invitation = await server.services.invitationCodes.create(
    { kind: 'usage', maxUses: 1 },
    admin.id as AccountId,
  );

  expect(await (await fetch(`${server.base}/api/config`)).json())
    .toEqual({ registrationMode: 'invite' });

  const missing = await post(server.base, '/api/auth/register', {
    username: 'carol', email: 'carol@gmail.com', displayName: '卡罗尔', password: PASSWORD,
    ...solvedCaptcha(server),
  });
  expect(missing.status).toBe(400);
  expect((await read<ErrorBody>(missing)).error.code).toBe('invitation-required');

  const invalid = await post(server.base, '/api/auth/register', {
    username: 'carol', email: 'carol@gmail.com', displayName: '卡罗尔', password: PASSWORD,
    invitationCode: 'ZZZZZZZZZZ', ...solvedCaptcha(server),
  });
  expect(invalid.status).toBe(400);
  expect((await read<ErrorBody>(invalid)).error.code).toBe('invitation-invalid');

  const accepted = await post(server.base, '/api/auth/register', {
    username: 'carol', email: 'carol@gmail.com', displayName: '卡罗尔', password: PASSWORD,
    invitationCode: invitation.code.toLowerCase(), ...solvedCaptcha(server),
  });
  expect(accepted.status).toBe(201);
  expect((await read<AccountBody>(accepted)).username).toBe('carol');

  const exhausted = await post(server.base, '/api/auth/register', {
    username: 'dave', email: 'dave@gmail.com', displayName: '戴夫', password: PASSWORD,
    invitationCode: invitation.code, ...solvedCaptcha(server),
  });
  expect(exhausted.status).toBe(400);
  expect((await read<ErrorBody>(exhausted)).error.code).toBe('invitation-invalid');
  expect((await server.services.invitationCodes.list()).invitations[0]?.usedCount).toBe(1);
});

it('disables public registration before parsing or consuming a challenge', async () => {
  const server = await startServer({ registrationMode: 'disabled' });
  const challenge = server.captcha.issue();
  const response = await post(server.base, '/api/auth/register', {});
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ error: { code: 'registration-disabled' } });
  expect(() => server.captcha.consume(challenge.id, challenge.code)).not.toThrow();
  expect(await (await fetch(server.base + '/api/config')).json())
    .toEqual({ registrationMode: 'disabled' });
});
