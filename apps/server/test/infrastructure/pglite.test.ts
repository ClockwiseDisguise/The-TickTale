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

function png(width: number, height: number): string {
  const bytes = Buffer.alloc(29);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write('IHDR', 12, 'latin1');
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return `data:image/png;base64,${bytes.toString('base64')}`;
}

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
  it('stores bubble themes through real SQL within the int4 bound', async () => {
    const config = { ...readServerConfig({ TICKTALE_STORAGE: 'pglite' }), dataDir: undefined };
    const container = await createAccountContainer(config, silentLogger);
    try {
      const input = {
        name: '暖白', image: png(325, 150),
        slice: { top: 50, right: 62, bottom: 40, left: 112 }, scaleBp: 2_147_483_647, textColor: '#1f2933',
      };
      const theme = await container.bubbleThemes.create(input);
      expect(theme).toMatchObject({ width: 325, height: 150, scaleBp: 2_147_483_647 });
      expect((await container.bubbleThemes.list())[0]).toMatchObject({ id: theme.id, scaleBp: 2_147_483_647 });
      const profile = await container.accounts.register({ username: 'bubble', email: 'bubble@qq.com', displayName: 'Bubble', password: PASSWORD });
      expect((await container.accounts.updateBubbleTheme(profile.id, theme.id)).bubbleThemeId).toBe(theme.id);
      await expect(container.bubbleThemes.create({ ...input, scaleBp: 2_147_483_648 }))
        .rejects.toMatchObject({ code: 'invalid-bubble-theme' });
      await container.bubbleThemes.delete(theme.id);
      expect((await container.accounts.getProfile(profile.id))?.bubbleThemeId).toBeNull();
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
      avatarFrames: container.avatarFrames,
      bubbleThemes: container.bubbleThemes,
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
