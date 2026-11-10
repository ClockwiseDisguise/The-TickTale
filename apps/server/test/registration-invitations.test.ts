import { createServer } from 'node:http';
import type { AccountId } from '@ticktale/core';
import type { CreateRegistrationInvitationResponse, RegistrationInvitationDto, RegistrationInvitationListResponse, InvitationCodeResponse, InvitationCodeListResponse } from '@ticktale/protocol';
import { createInMemoryAccountRepository, createInMemoryFriendRepository, createInMemoryGameStatsRepository, createInMemoryInvitationCodeRepository, createInMemorySessionStore } from '@ticktale/persistence';
import { afterEach, describe, expect, it } from 'vitest';
import { createCaptchaService } from '../src/captcha/captcha-service.js';
import { createAccountServices } from '../src/composition/services.js';
import { createHttpHandler, type HttpConfig } from '../src/http/index.js';

const PASSWORD = 'CorrectHorseBatteryStaple1';
const SEVEN_DAYS = 604_800_000;
const ADMIN_PATH = '/api/admin/registration-invitations';
const INSPECT_PATH = '/api/auth/registration-invitations/inspect';

type TestServer = Awaited<ReturnType<typeof startServer>>;

const running: { close(): Promise<void> }[] = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((server) => server.close()));
});

async function startServer(overrides: Partial<HttpConfig> = {}) {
  let time = 1_000_000;
  const now = () => time;
  const repository = createInMemoryAccountRepository();
  for (const role of ['admin', 'user'] as const) {
    await repository.insert({
      id: `${role}-1` as AccountId, username: role, email: `${role}@qq.com`,
      displayName: role, avatar: null, avatarVersion: null, recordsVisibility: 'public',
      passwordHash: 'unused-fixture-hash', status: 'active', role, createdAt: now(),
    });
  }
  const services = createAccountServices(
    repository, createInMemoryFriendRepository(), createInMemoryGameStatsRepository(),
    createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), { sessionTtlMs: 30 * 86_400_000, now },
  );
  const captcha = createCaptchaService({ now });
  const logs: string[] = [];
  const server = createServer(createHttpHandler({
    registrationMode: 'disabled', storage: 'memory', cookieName: 'ticktale_session',
    secureCookies: false, corsOrigins: [], bodyLimitBytes: 16 * 1024,
    avatarBodyLimitBytes: 3 * 1024 * 1024,
    authRateLimit: { max: 1_000, windowMs: 60_000 },
    friendsRateLimit: { max: 1_000, windowMs: 60_000 },
    adminRateLimit: { max: 1_000, windowMs: 60_000 },
    ...overrides, ...services, captcha,
    logger: {
      info(message) { logs.push(message); },
      warn(message) { logs.push(message); },
      error(message, error) { logs.push(`${message} ${String(error)}`); },
    },
  }));
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('test server did not expose a TCP port');
  const instance = {
    base: `http://127.0.0.1:${address.port}`, captcha, services, logs,
    adminCookie: `ticktale_session=${(await services.sessions.create('admin-1' as AccountId)).token}`,
    userCookie: `ticktale_session=${(await services.sessions.create('user-1' as AccountId)).token}`,
    advance(milliseconds: number) { time += milliseconds; },
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
  running.push(instance);
  return instance;
}

function request(server: TestServer, path: string, options: { method?: string; cookie?: string; body?: unknown } = {}) {
  return fetch(`${server.base}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(options.cookie ? { cookie: options.cookie } : {}),
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
  });
}

async function createInvitation(server: TestServer): Promise<CreateRegistrationInvitationResponse> {
  const response = await request(server, ADMIN_PATH, { method: 'POST', cookie: server.adminCookie, body: {} });
  expect(response.status).toBe(201);
  return await response.json() as CreateRegistrationInvitationResponse;
}

function registrationBody(server: TestServer, username: string, invitationToken?: string) {
  const challenge = server.captcha.issue();
  return {
    username, email: `${username}@qq.com`, displayName: username, password: PASSWORD,
    captchaId: challenge.id, captcha: challenge.code,
    ...(invitationToken === undefined ? {} : { invitationToken }),
  };
}

function register(server: TestServer, username: string, invitationToken?: string) {
  return request(server, '/api/auth/register', {
    method: 'POST', body: registrationBody(server, username, invitationToken),
  });
}

describe('registration invitation HTTP API', () => {
  it('requires an administrator for every management route', async () => {
    const server = await startServer();
    for (const [method, path, body] of [
      ['GET', ADMIN_PATH, undefined],
      ['POST', ADMIN_PATH, {}],
      ['DELETE', `${ADMIN_PATH}/missing`, undefined],
    ] as const) {
      const anonymous = await request(server, path, { method, body });
      expect(anonymous.status).toBe(401);
      expect(await anonymous.json()).toMatchObject({ error: { code: 'unauthenticated' } });
      const user = await request(server, path, { method, body, cookie: server.userCookie });
      expect(user.status).toBe(403);
      expect(await user.json()).toMatchObject({ error: { code: 'forbidden' } });
    }
  });

  it('creates a seven-day invitation and lists it without disclosing its token', async () => {
    const server = await startServer();
    const response = await request(server, ADMIN_PATH, { method: 'POST', cookie: server.adminCookie, body: {} });
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const created = await response.json() as CreateRegistrationInvitationResponse;
    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.invitation).toEqual({
      id: expect.any(String), createdBy: 'admin-1', createdAt: 1_000_000,
      expiresAt: 605_800_000, status: 'active', usedAt: null, usedBy: null, revokedAt: null,
      createdByProfile: { username: 'admin', displayName: 'admin' }, usedByProfile: null,
    });
    const listing = await request(server, `${ADMIN_PATH}?offset=0&limit=1`, { cookie: server.adminCookie });
    expect(listing.status).toBe(200);
    expect(listing.headers.get('cache-control')).toBe('no-store');
    const page = await listing.json();
    expect(page).toEqual({ invitations: [created.invitation], total: 1 });
    expect(JSON.stringify(page)).not.toContain(created.token);
    expect(JSON.stringify(page)).not.toContain('tokenHash');
    expect(await (await request(server, `${ADMIN_PATH}?offset=1&limit=1`, { cookie: server.adminCookie })).json())
      .toEqual({ invitations: [], total: 1 });
    expect(server.logs.some((message) => message.includes('admin-1') && message.includes(created.invitation.id))).toBe(true);
    expect(server.logs.join('\n')).not.toContain(created.token);
  });

  it('rejects caller-controlled lifetime, creator and invalid pagination', async () => {
    const server = await startServer();
    for (const body of [{ expiresAt: 999_999_999 }, { createdBy: 'user-1' }]) {
      expect((await request(server, ADMIN_PATH, { method: 'POST', cookie: server.adminCookie, body })).status).toBe(400);
    }
    for (const query of ['limit=101', 'offset=-1', 'offset=1.5', 'createdBy=user-1']) {
      expect((await request(server, `${ADMIN_PATH}?${query}`, { cookie: server.adminCookie })).status).toBe(400);
    }
    expect(await (await request(server, ADMIN_PATH, { cookie: server.adminCookie })).json())
      .toEqual({ invitations: [], total: 0 });
  });

  it('returns readable creator and user identities for both invitation systems, including disabled users', async () => {
    const server = await startServer();
    const created = await createInvitation(server);
    const account = await (await register(server, 'reader', created.token)).json() as { id: AccountId };
    await server.services.administration.disable(account.id);
    const links = await (await request(server, ADMIN_PATH, { cookie: server.adminCookie })).json() as RegistrationInvitationListResponse;
    expect(links.invitations[0]).toMatchObject({
      createdByProfile: { username: 'admin', displayName: 'admin' },
      usedByProfile: { username: 'reader', displayName: 'reader' },
    });
    const response = await request(server, '/api/admin/invitations', { method: 'POST', cookie: server.adminCookie, body: { kind: 'permanent' } });
    expect((await response.json() as InvitationCodeResponse).invitation.createdByProfile).toEqual({ username: 'admin', displayName: 'admin' });
    const codes = await (await request(server, '/api/admin/invitations', { cookie: server.adminCookie })).json() as InvitationCodeListResponse;
    expect(codes.invitations[0]?.createdByProfile).toEqual({ username: 'admin', displayName: 'admin' });
    expect(JSON.stringify(codes)).not.toContain('passwordHash');
  });

  it('revokes invitations and returns a not-found error for unknown ids', async () => {
    const server = await startServer();
    const created = await createInvitation(server);
    const response = await request(server, `${ADMIN_PATH}/${created.invitation.id}`, { method: 'DELETE', cookie: server.adminCookie });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ invitation: { id: created.invitation.id, status: 'revoked', revokedAt: 1_000_000 } });
    const missing = await request(server, `${ADMIN_PATH}/missing`, { method: 'DELETE', cookie: server.adminCookie });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({ error: { code: 'registration-invitation-not-found' } });
    expect(server.logs.join('\n')).not.toContain(created.token);
    const malformed = await request(server, `${ADMIN_PATH}/%E0%A4%A`, { method: 'DELETE', cookie: server.adminCookie });
    expect(malformed.status).toBe(400);
  });

  it.each(['disabled', 'invite', 'open'] as const)('inspects without consuming and registers with a link in %s mode', async (registrationMode) => {
    const server = await startServer({ registrationMode });
    const created = await createInvitation(server);
    for (let count = 0; count < 2; count += 1) {
      const inspection = await request(server, INSPECT_PATH, { method: 'POST', body: { token: created.token } });
      expect(inspection.status).toBe(200);
      expect(inspection.headers.get('cache-control')).toBe('no-store');
      expect(await inspection.json()).toEqual({ expiresAt: 605_800_000 });
    }
    const response = await register(server, 'invited', created.token);
    expect(response.status).toBe(201);
    const account = await response.json() as { id: string };
    expect(account).toMatchObject({ username: 'invited', role: 'user' });
    expect(response.headers.getSetCookie()).toEqual([]);
    const page = await (await request(server, ADMIN_PATH, { cookie: server.adminCookie })).json() as { invitations: RegistrationInvitationDto[] };
    expect(page.invitations[0]).toMatchObject({ status: 'used', usedBy: account.id, usedAt: 1_000_000 });
  });

  it('keeps registration disabled without an invitation and leaves the captcha unconsumed', async () => {
    const server = await startServer();
    const body = registrationBody(server, 'uninvited');
    const response = await request(server, '/api/auth/register', { method: 'POST', body });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'registration-disabled' } });
    expect(() => server.captcha.consume(body.captchaId, body.captcha)).not.toThrow();
    const empty = await request(server, '/api/auth/register', { method: 'POST', body: {} });
    expect(empty.status).toBe(403);
  });

  it.each(['usage', 'time', 'permanent'] as const)('accepts a valid %s code while ordinary registration is closed', async kind => {
    const server = await startServer();
    const input = kind === 'usage' ? { kind, maxUses: 2 } : kind === 'time' ? { kind, expiresAt: 2_000_000 } : { kind };
    const invitation = await server.services.invitationCodes.create(input, 'admin-1' as AccountId);
    const response = await request(server, '/api/auth/register', { method: 'POST', body: { ...registrationBody(server, 'codeguest'), invitationCode: invitation.code } });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ username: 'codeguest', role: 'user' });
  });

  it('still requires a valid captcha for invitation registration', async () => {
    const server = await startServer();
    const created = await createInvitation(server);
    const body = registrationBody(server, 'invited', created.token);
    const { captchaId: _captchaId, captcha: _captcha, ...withoutCaptcha } = body;
    const missing = await request(server, '/api/auth/register', { method: 'POST', body: withoutCaptcha });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: { code: 'invalid-request' } });
    const invalid = await request(server, '/api/auth/register', { method: 'POST', body: { ...body, captcha: 'WRONG' } });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: { code: 'captcha-invalid' } });
    expect((await register(server, 'invited', created.token)).status).toBe(201);
  });

  it.each(['unknown', 'used', 'revoked', 'expired'] as const)('rejects a %s invitation in inspection and registration', async (state) => {
    const server = await startServer();
    const created = await createInvitation(server);
    const token = state === 'unknown' ? 'A'.repeat(43) : created.token;
    if (state === 'used') expect((await register(server, 'first', token)).status).toBe(201);
    if (state === 'revoked') {
      expect((await request(server, `${ADMIN_PATH}/${created.invitation.id}`, { method: 'DELETE', cookie: server.adminCookie })).status).toBe(200);
    }
    if (state === 'expired') server.advance(SEVEN_DAYS);
    const inspection = await request(server, INSPECT_PATH, { method: 'POST', body: { token } });
    expect(inspection.status).toBe(400);
    expect(await inspection.json()).toMatchObject({ error: { code: 'registration-invitation-invalid' } });
    const registration = await register(server, 'second', token);
    expect(registration.status).toBe(400);
    expect(await registration.json()).toMatchObject({ error: { code: 'registration-invitation-invalid' } });
    expect(await server.services.accounts.getPublicProfileByUsername('second')).toBeUndefined();
  });

  it('validates supplied invitations even when public registration is enabled', async () => {
    const server = await startServer({ registrationMode: 'open' });
    const invalid = await register(server, 'invalidinvite', 'A'.repeat(43));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: { code: 'registration-invitation-invalid' } });
    expect((await register(server, 'ordinary')).status).toBe(201);
    const malformed = await register(server, 'malformed', 'not-a-valid-token');
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ error: { code: 'invalid-request' } });
  });

  it.each(['username', 'email'] as const)('keeps the invitation usable after a %s conflict', async (field) => {
    const server = await startServer();
    const created = await createInvitation(server);
    const body = registrationBody(server, 'conflicted', created.token);
    const conflict = await request(server, '/api/auth/register', {
      method: 'POST', body: { ...body, [field]: field === 'username' ? 'admin' : 'admin@qq.com' },
    });
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ error: { code: `${field}-taken` } });
    expect((await request(server, INSPECT_PATH, { method: 'POST', body: { token: created.token } })).status).toBe(200);
    expect((await register(server, 'retry', created.token)).status).toBe(201);
  });

  it('allows exactly one of two concurrent registrations to consume an invitation', async () => {
    const server = await startServer();
    const created = await createInvitation(server);
    const responses = await Promise.all([register(server, 'racerone', created.token), register(server, 'racertwo', created.token)]);
    expect(responses.map((response) => response.status).sort()).toEqual([201, 400]);
    const failed = responses.find((response) => response.status === 400)!;
    expect(await failed.json()).toMatchObject({ error: { code: 'registration-invitation-invalid' } });
    const accounts = await server.services.administration.list({ query: 'racer' });
    expect(accounts.accounts).toHaveLength(1);
    const page = await (await request(server, ADMIN_PATH, { cookie: server.adminCookie })).json() as { invitations: RegistrationInvitationDto[] };
    expect(page.invitations[0]).toMatchObject({ status: 'used', usedBy: accounts.accounts[0]!.id });
  });

  it('rejects combined code and link credentials without consuming either invitation or captcha', async () => {
    const server = await startServer({ registrationMode: 'invite' });
    const created = await createInvitation(server);
    const code = await server.services.invitationCodes.create({ kind: 'usage', maxUses: 1 }, 'admin-1' as AccountId);
    const body = { ...registrationBody(server, 'combined', created.token), invitationCode: code.code };
    const rejected = await request(server, '/api/auth/register', { method: 'POST', body });
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({ error: { code: 'invalid-request' } });
    expect(() => server.captcha.consume(body.captchaId, body.captcha)).not.toThrow();
    expect((await server.services.invitationCodes.list()).invitations.find(row => row.id === code.id)?.usedCount).toBe(0);
    expect((await register(server, 'linkuser', created.token)).status).toBe(201);
    const codeResponse = await request(server, '/api/auth/register', {
      method: 'POST', body: { ...registrationBody(server, 'codeuser'), invitationCode: code.code },
    });
    expect(codeResponse.status).toBe(201);
    expect((await server.services.invitationCodes.list()).invitations.find(row => row.id === code.id)?.usedCount).toBe(1);
  });

  it('applies the authentication rate limit to public invitation inspection', async () => {
    const server = await startServer({ authRateLimit: { max: 1, windowMs: 60_000 } });
    const created = await createInvitation(server);
    expect((await request(server, INSPECT_PATH, { method: 'POST', body: { token: created.token } })).status).toBe(200);
    const limited = await request(server, INSPECT_PATH, { method: 'POST', body: { token: created.token } });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ error: { code: 'rate-limited' } });
    expect(limited.headers.get('retry-after')).toBeTruthy();
  });

  it('shares the administrator rate limit with other management requests', async () => {
    const server = await startServer({ adminRateLimit: { max: 1, windowMs: 60_000 } });
    await createInvitation(server);
    const limited = await request(server, '/api/admin/accounts', { cookie: server.adminCookie });
    expect(limited.status).toBe(429);
    expect(await limited.json()).toMatchObject({ error: { code: 'rate-limited' } });
  });

  it('manages issued single-use links exclusively through the unified record and revocation API', async () => {
    const server = await startServer();
    const created = await createInvitation(server);
    const listing = await (await request(server, '/api/admin/invitations', { cookie: server.adminCookie })).json() as InvitationCodeListResponse;
    expect(listing.total).toBe(1);
    const record = listing.invitations[0]!;
    expect(record).toMatchObject({ code: null, kind: 'usage', maxUses: 1, usedCount: 0, expiresAt: created.invitation.expiresAt, createdByProfile: { username: 'admin', displayName: 'admin' } });
    expect(JSON.stringify(record)).not.toContain('tokenHash');
    expect(JSON.stringify(record)).not.toContain(created.token);
    expect((await request(server, `/api/admin/invitations/${record.id}/revoke`, { method: 'POST', cookie: server.adminCookie, body: {} })).status).toBe(200);
    expect((await request(server, INSPECT_PATH, { method: 'POST', body: { token: created.token } })).status).toBe(400);
    expect((await register(server, 'blocked', created.token)).status).toBe(400);
  });
});
