import { describe, expect, it } from 'vitest';
import * as administrator from '../../src/interfaces/cli/administrator.js';
import { readServerConfig } from '../../src/infrastructure/env.js';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../../src/server.js';
import { createCaptchaService } from '../../src/application/accounts/captcha/captcha-service.js';

describe('administrator provisioning', () => {
  it('refuses ephemeral storage rather than creating a disappearing account', async () => {
    expect('createAdministrator' in administrator).toBe(true);
    const create = (administrator as unknown as { createAdministrator(config: unknown, input: unknown): Promise<unknown> }).createAdministrator;
    await expect(create(readServerConfig({ TICKTALE_STORAGE: 'memory' }), {})).rejects.toThrow(/persistent/);
    await expect(create({ ...readServerConfig({ TICKTALE_STORAGE: 'pglite' }), dataDir: undefined }, {})).rejects.toThrow(/persistent/);
    await expect(create({ ...readServerConfig({ TICKTALE_STORAGE: 'pglite' }), dataDir: 'memory://' }, {})).rejects.toThrow(/persistent/);
    await expect(administrator.disableAccount(readServerConfig({ TICKTALE_STORAGE: 'memory' }), 'operator'))
      .rejects.toThrow(/persistent/);
    await expect(administrator.setAccountRole(readServerConfig({ TICKTALE_STORAGE: 'memory' }), 'operator', 'admin'))
      .rejects.toThrow(/persistent/);
  });
  it('creates a durable account through the CLI and logs in through the unified server after process exit', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'ticktale-admin-'));
    const password = 'CorrectHorseBatteryStaple1';
    const require = createRequire(import.meta.url);
    try {
      const result = await promisify(execFile)(process.execPath, [require.resolve('tsx/cli'), fileURLToPath(new URL('../../src/interfaces/cli/account-create.ts', import.meta.url)), '--username', 'operator', '--email', 'operator@qq.com', '--display-name', 'Operator'], {
        env: { ...process.env, TICKTALE_STORAGE: 'pglite', TICKTALE_PGLITE_DATA_DIR: dataDir, TICKTALE_ACCOUNT_PASSWORD: password },
        windowsHide: true,
      });
      expect(result.stdout).toContain('Account created: operator');
      expect(result.stdout + result.stderr).not.toContain(password);
      const config = readServerConfig({ TICKTALE_STORAGE: 'pglite', TICKTALE_PGLITE_DATA_DIR: dataDir });
      const captcha = createCaptchaService();
      const server = await createServer({ config, captcha, logger: { info() {}, warn() {}, error() {} } });
      try {
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('missing address');
        const challenge = captcha.issue();
        const response = await fetch(`http://127.0.0.1:${address.port}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'operator', password, captchaId: challenge.id, captcha: challenge.code }) });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ profile: { username: 'operator', email: 'operator@qq.com' } });
        expect(response.headers.get('set-cookie')).toContain('HttpOnly');
      } finally { await server.shutdown(); }
    } finally { await rm(dataDir, { recursive: true, force: true }); }
  }, 60_000);
  it('disables a durable account through the CLI so later logins are rejected', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'ticktale-disable-'));
    const password = 'CorrectHorseBatteryStaple1';
    const require = createRequire(import.meta.url);
    const env = { ...process.env, TICKTALE_STORAGE: 'pglite', TICKTALE_PGLITE_DATA_DIR: dataDir };
    try {
      await promisify(execFile)(process.execPath, [require.resolve('tsx/cli'), fileURLToPath(new URL('../../src/interfaces/cli/account-create.ts', import.meta.url)), '--username', 'operator', '--email', 'operator@qq.com', '--display-name', 'Operator'], {
        env: { ...env, TICKTALE_ACCOUNT_PASSWORD: password }, windowsHide: true,
      });
      const disabled = await promisify(execFile)(process.execPath, [require.resolve('tsx/cli'), fileURLToPath(new URL('../../src/interfaces/cli/account-disable.ts', import.meta.url)), '--username', 'operator'], {
        env, windowsHide: true,
      });
      expect(disabled.stdout).toContain('Account disabled: operator');

      const config = readServerConfig({ TICKTALE_STORAGE: 'pglite', TICKTALE_PGLITE_DATA_DIR: dataDir });
      const captcha = createCaptchaService();
      const server = await createServer({ config, captcha, logger: { info() {}, warn() {}, error() {} } });
      try {
        await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('missing address');
        const challenge = captcha.issue();
        const response = await fetch(`http://127.0.0.1:${address.port}/api/auth/login`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'operator', password, captchaId: challenge.id, captcha: challenge.code }),
        });
        expect(response.status).toBe(401);
      } finally { await server.shutdown(); }
    } finally { await rm(dataDir, { recursive: true, force: true }); }
  }, 60_000);
});

describe('account role provisioning', () => {
  it('grants the admin role through the CLI and keeps it across restarts', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'ticktale-role-'));
    const password = 'CorrectHorseBatteryStaple1';
    const require = createRequire(import.meta.url);
    const env = { ...process.env, TICKTALE_STORAGE: 'pglite', TICKTALE_PGLITE_DATA_DIR: dataDir };
    const login = async (port: number, captcha: ReturnType<typeof createCaptchaService>) => {
      const challenge = captcha.issue();
      const response = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'operator', password, captchaId: challenge.id, captcha: challenge.code }),
      });
      expect(response.status).toBe(200);
      return response.headers.get('set-cookie')!.split(';')[0]!;
    };
    try {
      await promisify(execFile)(process.execPath, [require.resolve('tsx/cli'), fileURLToPath(new URL('../../src/interfaces/cli/account-create.ts', import.meta.url)), '--username', 'operator', '--email', 'operator@qq.com', '--display-name', 'Operator'], {
        env: { ...env, TICKTALE_ACCOUNT_PASSWORD: password }, windowsHide: true,
      });
      const roleChange = await promisify(execFile)(process.execPath, [require.resolve('tsx/cli'), fileURLToPath(new URL('../../src/interfaces/cli/account-role.ts', import.meta.url)), '--username', 'operator', '--role', 'admin'], {
        env, windowsHide: true,
      });
      expect(roleChange.stdout).toContain('Account role updated: operator -> admin');

      await expect(promisify(execFile)(process.execPath, [require.resolve('tsx/cli'), fileURLToPath(new URL('../../src/interfaces/cli/account-role.ts', import.meta.url)), '--username', 'operator', '--role', 'owner'], {
        env, windowsHide: true,
      })).rejects.toMatchObject({ code: 1 });

      const config = readServerConfig({ TICKTALE_STORAGE: 'pglite', TICKTALE_PGLITE_DATA_DIR: dataDir });
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const captcha = createCaptchaService();
        const server = await createServer({ config, captcha, logger: { info() {}, warn() {}, error() {} } });
        try {
          await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
          const address = server.address();
          if (!address || typeof address === 'string') throw new Error('missing address');
          const cookie = await login(address.port, captcha);
          const me = await fetch(`http://127.0.0.1:${address.port}/api/auth/me`, { headers: { cookie } });
          expect(me.status).toBe(200);
          expect(await me.json()).toMatchObject({ username: 'operator', role: 'admin' });
          const admin = await fetch(`http://127.0.0.1:${address.port}/api/admin/accounts`, { headers: { cookie } });
          expect(admin.status).toBe(200);
        } finally { await server.shutdown(); }
      }
    } finally { await rm(dataDir, { recursive: true, force: true }); }
  }, 90_000);
});
