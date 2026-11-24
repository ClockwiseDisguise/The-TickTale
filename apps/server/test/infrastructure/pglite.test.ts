import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createHttpHandler } from '../../src/interfaces/http/handler.js';
import { createCaptchaService } from '../../src/application/accounts/captcha/captcha-service.js';
import { createAccountContainer } from '../../src/infrastructure/account-container.js';
import { readServerConfig } from '../../src/infrastructure/env.js';
import type { Logger } from '../../src/infrastructure/logger.js';

const PASSWORD = 'CorrectHorseBatteryStaple1';
const silentLogger: Logger = { info() {}, warn() {}, error() {} };

const running: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(running.splice(0).map((close) => close()));
});

interface AccountBody { id: string; username: string; displayName: string }

describe('account HTTP API with the in-process PGlite database', () => {
  it('uses the injected clock for durable account services and session expiration', async () => {
    let now = 1_000;
    const config = { ...readServerConfig({ TICKTALE_STORAGE: 'pglite', TICKTALE_SESSION_TTL_MS: '1000' }), dataDir: undefined };
    const container = await createAccountContainer(config, silentLogger, { now: () => now });
    try {
      const profile = await container.accounts.register({ username: 'clock', email: 'clock@qq.com', displayName: 'Clock', password: PASSWORD });
      expect(profile.createdAt).toBe(1_000);
      const grant = await container.accounts.login({ username: 'clock', password: PASSWORD });
      expect(grant.expiresAt).toBe(2_000);
      expect(await container.sessions.resolve(grant.token)).toMatchObject({ id: profile.id });
      now = 2_000;
      expect(await container.sessions.resolve(grant.token)).toBeUndefined();
    } finally { await container.close(); }
  }, 30_000);
  it('registers and logs in through real SQL without external services', async () => {
    const config = { ...readServerConfig({ TICKTALE_STORAGE: 'pglite', TICKTALE_AUTH_RATE_LIMIT: '1000' }), dataDir: undefined };
    const container = await createAccountContainer(config, silentLogger);
    const captcha = createCaptchaService();
    const server = createServer(createHttpHandler({
      registrationMode: 'open',
    storage: container.storage,
      cookieName: config.cookieName,
      secureCookies: config.secureCookies,
      corsOrigins: config.corsOrigins,
      bodyLimitBytes: config.bodyLimitBytes,
      avatarBodyLimitBytes: config.avatarBodyLimitBytes,
      authRateLimit: config.authRateLimit,
      friendsRateLimit: config.friendsRateLimit,
      adminRateLimit: config.adminRateLimit,
      aiSettingsRateLimit: config.aiSettingsRateLimit,
      recordsRateLimit: config.recordsRateLimit,
      aiSettingsBodyLimitBytes: config.aiSettingsBodyLimitBytes,
      accounts: container.accounts,
      sessions: container.sessions,
      friends: container.friends,
      gameStats: container.gameStats,
      administration: container.administration,
      invitationCodes: container.invitationCodes,
      aiPresets: container.aiPresets,
      aiSettings: container.aiSettings,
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
    running.push(async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      await container.close();
    });

    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('test server did not expose a TCP port');
    const base = `http://127.0.0.1:${address.port}`;

    const health = await fetch(`${base}/api/health`);
    expect(await health.json()).toEqual({ ok: true, storage: 'pglite' });

    const registrationCaptcha = captcha.issue();
    const registered = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password: PASSWORD,
        captchaId: registrationCaptcha.id, captcha: registrationCaptcha.code,
      }),
    });
    expect(registered.status).toBe(201);
    const profile = await registered.json() as AccountBody;

    const loginCaptcha = captcha.issue();
    const login = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'alice', password: PASSWORD, captchaId: loginCaptcha.id, captcha: loginCaptcha.code,
      }),
    });
    expect(login.status).toBe(200);
    const cookie = login.headers.getSetCookie()[0]!.split(';')[0]!;

    const current = await fetch(`${base}/api/auth/me`, { headers: { cookie } });
    expect(current.status).toBe(200);
    expect(await current.json() as AccountBody).toMatchObject({
      id: profile.id, username: 'alice', email: 'alice@gmail.com',
    });
  }, 30_000);
});
