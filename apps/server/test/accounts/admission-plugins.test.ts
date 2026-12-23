import { createServer } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AccountError,
  createInvitationCodeAdmissionPlugin, createOpenAdmissionPlugin,
  type AdmissionContext, type AdmissionPlugin, type AdmissionPluginStateRepository, type AdmissionRequest,
  type InvitationCodeService,
} from '@ticktale/accounts';
import { createHttpHandler } from '../../src/interfaces/http/handler.js';
import type { Logger } from '../../src/infrastructure/logger.js';
import { createAccountHttpTestKit, solvedCaptcha } from '../support/account-http-test-kit.js';

const { startServer, request, closeServers } = createAccountHttpTestKit();
afterEach(closeServers);

type TestServer = Awaited<ReturnType<typeof startServer>>;

const PASSWORD = 'CorrectHorseBatteryStaple1';
const NOW = 1_000_000;

interface PluginRow {
  id: string;
  title: string;
  fields: readonly unknown[];
  linkParam?: { param: string; field: string };
  version: string;
  enabled: boolean;
  updatedAt: number | null;
  updatedBy: string | null;
  updatedByProfile?: { username: string; displayName: string } | null;
}
interface PluginPage { plugins: PluginRow[] }
interface ErrorBody { error: { code: string } }
interface PublicConfig { admissionPlugins: { id: string; title: string; fields: unknown[]; linkParam?: unknown }[] }

/**
 * 两个内置插件都装上，并记录每次 admit 的调用：被后台禁用的通道必须连插件都不进，
 * 只看 HTTP 状态码证明不了「没有出站请求 / 没有占用资源」。
 */
function instrument(admits: string[]) {
  return ({ invitationCodes }: { invitationCodes: InvitationCodeService }): readonly AdmissionPlugin[] =>
    [createInvitationCodeAdmissionPlugin({ invitationCodes }), createOpenAdmissionPlugin()].map((plugin) => ({
      descriptor: plugin.descriptor,
      async admit(admissionRequest: AdmissionRequest, context: AdmissionContext) {
        admits.push(plugin.descriptor.id);
        return plugin.admit(admissionRequest, context);
      },
    }));
}

function registration(
  server: TestServer,
  admission: { pluginId: string; credentials: Record<string, string> },
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    username: 'newcomer', email: 'newcomer@qq.com', displayName: '新人', password: PASSWORD,
    admission, ...solvedCaptcha(server.captcha), ...overrides,
  };
}

async function listPlugins(server: TestServer): Promise<PluginRow[]> {
  const response = await request(server, '/api/admin/admission-plugins', { cookie: server.adminCookie });
  expect(response.status).toBe(200);
  return ((await response.json()) as PluginPage).plugins;
}

async function setEnabled(server: TestServer, id: string, enabled: boolean): Promise<Response> {
  return request(server, `/api/admin/admission-plugins/${id}`, {
    method: 'PATCH', cookie: server.adminCookie, body: { enabled },
  });
}

async function publicPlugins(server: TestServer): Promise<PublicConfig['admissionPlugins']> {
  const response = await request(server, '/api/config');
  expect(response.status).toBe(200);
  return ((await response.json()) as PublicConfig).admissionPlugins;
}

async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as ErrorBody).error.code;
}

/**
 * 测试工具把 logger 写死成静音实现；open 启用的告警分支需要可断言的替身，
 * 这里复用同一份服务与管理员会话另起一个宿主，不改动共享夹具。
 */
async function startLoggingServer(
  kit: TestServer, logger: Logger,
): Promise<{ server: TestServer; close(): Promise<void> }> {
  const http = createServer(createHttpHandler({
    storage: 'memory', cookieName: 'ticktale_session', secureCookies: false, corsOrigins: [],
    bodyLimitBytes: 16 * 1024, avatarBodyLimitBytes: 3 * 1024 * 1024, aiSettingsBodyLimitBytes: 32 * 1024,
    authRateLimit: { max: 1_000, windowMs: 60_000 }, admissionRateLimit: { max: 1_000, windowMs: 60_000 },
    friendsRateLimit: { max: 1_000, windowMs: 60_000 }, adminRateLimit: { max: 1_000, windowMs: 60_000 },
    aiSettingsRateLimit: { max: 1_000, windowMs: 60_000 }, recordsRateLimit: { max: 1_000, windowMs: 60_000 },
    scriptsRateLimit: { max: 1_000, windowMs: 60_000 },
    ...kit.services, captcha: kit.captcha, logger,
  }));
  await new Promise<void>((resolve, reject) => {
    http.once('error', reject);
    http.listen(0, '127.0.0.1', () => { http.off('error', reject); resolve(); });
  });
  const address = http.address();
  if (!address || typeof address === 'string') throw new Error('test server did not expose a TCP port');
  return {
    server: { ...kit, base: `http://127.0.0.1:${address.port}` },
    close: () => new Promise<void>((resolve, reject) => {
      http.closeAllConnections();
      http.close((error) => error ? reject(error) : resolve());
    }),
  };
}

describe('login and registration captcha', () => {
  it('allows only administrators to change the setting and only accepts booleans', async () => {
    const server = await startServer();
    const patch = (body: unknown, cookie?: string) => request(server, '/api/admin/captcha', { method: 'PATCH', cookie, body });
    expect((await patch({ enabled: false })).status).toBe(401);
    expect((await patch({ enabled: false }, server.userCookie)).status).toBe(403);
    expect((await patch({ enabled: 'false' }, server.adminCookie)).status).toBe(400);
    expect((await patch({ enabled: false, extra: true }, server.adminCookie)).status).toBe(400);
    expect(await (await request(server, '/api/config')).json()).toMatchObject({ captchaEnabled: true });
  });

  it('enforces the current setting on both routes without changing admission or password checks', async () => {
    const server = await startServer();
    const toggle = async (enabled: boolean) => {
      const response = await request(server, '/api/admin/captcha', { method: 'PATCH', cookie: server.adminCookie, body: { enabled } });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ enabled });
      expect(await (await request(server, '/api/config')).json()).toMatchObject({ captchaEnabled: enabled });
      const admin = await request(server, '/api/admin/admission-plugins', { cookie: server.adminCookie });
      expect(await admin.json()).toMatchObject({ captchaEnabled: enabled });
    };
    const credentials = { username: 'newcomer', password: PASSWORD };
    const account = { ...credentials, email: 'newcomer@qq.com', displayName: '新人', admission: { pluginId: 'open', credentials: {} } };
    const register = (body = account) => request(server, '/api/auth/register', { method: 'POST', body });
    const login = (body: unknown = credentials) => request(server, '/api/auth/login', { method: 'POST', body });
    expect((await register()).status).toBe(400);
    expect((await login()).status).toBe(400);
    expect((await login({ ...credentials, captchaEnabled: false })).status).toBe(400);

    await toggle(false);
    expect(await (await request(server, '/api/auth/captcha')).json()).toEqual({ enabled: false });
    expect(await errorCode(await register({ ...account, admission: { pluginId: 'unknown', credentials: {} } }))).toBe('admission-plugin-not-found');
    expect((await register()).status).toBe(201);
    expect((await login({ ...credentials, password: 'wrong' })).status).toBe(401);
    expect((await login()).status).toBe(200);
    await setEnabled(server, 'open', false);
    expect((await register()).status).toBe(403);
    await setEnabled(server, 'open', true);

    await toggle(true);
    expect(await errorCode(await register())).toBe('captcha-invalid');
    expect(await errorCode(await login())).toBe('captcha-invalid');
    expect((await login({ ...credentials, ...solvedCaptcha(server.captcha) })).status).toBe(200);
  });
});

describe('admin admission plugin HTTP API', () => {
  it('requires an administrator for listing and toggling', async () => {
    const server = await startServer({}, { admissionPlugins: instrument([]) });
    expect((await request(server, '/api/admin/admission-plugins')).status).toBe(401);
    expect((await request(server, '/api/admin/admission-plugins', { cookie: server.userCookie })).status).toBe(403);

    const listed = await request(server, '/api/admin/admission-plugins', { cookie: server.userCookie });
    expect(await errorCode(listed)).toBe('forbidden');

    const patched = await request(server, '/api/admin/admission-plugins/open', {
      method: 'PATCH', cookie: server.userCookie, body: { enabled: false },
    });
    expect(patched.status).toBe(403);
    expect(await errorCode(patched)).toBe('forbidden');
    // 非管理员的请求不能让插件状态发生任何变化。
    expect((await listPlugins(server)).map((plugin) => plugin.enabled)).toEqual([true, true]);
  });

  it('lists the whitelist with version and state, leaving audit columns null without a state row', async () => {
    const server = await startServer({}, { admissionPlugins: instrument([]) });
    expect(await listPlugins(server)).toEqual([
      {
        id: 'invitation-code', title: '邀请码',
        fields: [{ name: 'code', label: '邀请码', hint: '本站仅限管理员邀请注册', required: true, maxLength: 64 }],
        linkParam: { param: 'code', field: 'code' },
        version: '1.0.0', enabled: true, updatedAt: null, updatedBy: null,
      },
      { id: 'open', title: '公开注册', fields: [], version: '1.0.0', enabled: true, updatedAt: null, updatedBy: null },
    ]);
  });

  it('rejects an id outside the whitelist without touching the assembled plugins', async () => {
    const server = await startServer({}, { admissionPlugins: instrument([]) });
    const response = await setEnabled(server, 'ustc-qq-proof', false);
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe('admission-plugin-not-found');
    expect((await listPlugins(server)).map((plugin) => [plugin.id, plugin.enabled]))
      .toEqual([['invitation-code', true], ['open', true]]);
  });

  it('applies a toggle to registration and /api/config without a restart', async () => {
    const admits: string[] = [];
    const server = await startServer({}, { admissionPlugins: instrument(admits) });
    const created = await request(server, '/api/admin/invitations', {
      method: 'POST', cookie: server.adminCookie, body: { kind: 'usage', maxUses: 1 },
    });
    expect(created.status).toBe(201);
    const code = ((await created.json()) as { invitation: { code: string } }).invitation.code;

    expect((await publicPlugins(server)).map((plugin) => plugin.id)).toEqual(['invitation-code', 'open']);

    const disabled = await setEnabled(server, 'invitation-code', false);
    expect(disabled.status).toBe(200);
    expect(((await disabled.json()) as { plugin: PluginRow }).plugin).toEqual({
      id: 'invitation-code', title: '邀请码',
      fields: [{ name: 'code', label: '邀请码', hint: '本站仅限管理员邀请注册', required: true, maxLength: 64 }],
      linkParam: { param: 'code', field: 'code' },
      version: '1.0.0', enabled: false, updatedAt: NOW, updatedBy: 'admin-1',
      updatedByProfile: { username: 'admin', displayName: 'admin' },
    });

    // 公开配置只剩生效集合；版本与启停状态不会泄露到注册页。
    const effective = await publicPlugins(server);
    expect(effective).toEqual([{ id: 'open', title: '公开注册', fields: [] }]);

    const rejected = await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, { pluginId: 'invitation-code', credentials: { code } }),
    });
    expect(rejected.status).toBe(400);
    expect(await errorCode(rejected)).toBe('admission-plugin-not-found');
    // 禁用视同不存在：插件一次都没被调用，邀请码也没有被消耗。
    expect(admits).toEqual([]);
    expect((await server.services.invitationCodes.list()).invitations[0]?.usedCount).toBe(0);

    expect((await setEnabled(server, 'invitation-code', true)).status).toBe(200);
    const admitted = await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, { pluginId: 'invitation-code', credentials: { code } }),
    });
    expect(admitted.status).toBe(201);
    expect(admits).toEqual(['invitation-code']);
    expect((await server.services.invitationCodes.list()).invitations[0]?.usedCount).toBe(1);
    expect((await publicPlugins(server)).map((plugin) => plugin.id)).toEqual(['invitation-code', 'open']);
  });

  it('closes registration while every plugin is disabled and restores it without consuming the captcha', async () => {
    const server = await startServer({}, { admissionPlugins: instrument([]) });
    for (const id of ['invitation-code', 'open']) {
      expect((await setEnabled(server, id, false)).status).toBe(200);
    }
    expect(await publicPlugins(server)).toEqual([]);

    const body = registration(server, { pluginId: 'open', credentials: {} });
    const disabled = await request(server, '/api/auth/register', { method: 'POST', body });
    expect(disabled.status).toBe(403);
    expect(await errorCode(disabled)).toBe('registration-disabled');

    // 关闭注册时仍先拒绝未知字段，兼容旧客户端的 invitationCode 不能混进来。
    const unknown = await request(server, '/api/auth/register', {
      method: 'POST', body: { ...body, invitationCode: 'legacy' },
    });
    expect(unknown.status).toBe(400);
    expect(await errorCode(unknown)).toBe('invalid-request');

    expect((await setEnabled(server, 'open', true)).status).toBe(200);
    // 沿用同一个挑战：403 与 400 两条路径都没有消耗验证码。
    const restored = await request(server, '/api/auth/register', { method: 'POST', body });
    expect(restored.status).toBe(201);
  });

  it('keeps repeated writes of the same state idempotent', async () => {
    const server = await startServer({}, { admissionPlugins: instrument([]) });
    const first = await setEnabled(server, 'open', false);
    expect(first.status).toBe(200);
    const second = await setEnabled(server, 'open', false);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());

    const listed = await listPlugins(server);
    expect(listed).toHaveLength(2);
    expect(listed.find((plugin) => plugin.id === 'open')).toMatchObject({
      enabled: false, updatedAt: NOW, updatedBy: 'admin-1',
      updatedByProfile: { username: 'admin', displayName: 'admin' },
    });
    expect(listed.find((plugin) => plugin.id === 'invitation-code')).toMatchObject({
      enabled: true, updatedAt: null, updatedBy: null,
    });
  });

  it('fails with 500 instead of falling back to every plugin enabled when the state store cannot be read', async () => {
    const unavailable = new Error('admission plugin state store is unavailable');
    const failing: AdmissionPluginStateRepository = {
      async list() { throw unavailable; },
      async set() { throw unavailable; },
    };
    const server = await startServer({}, { admissionPlugins: instrument([]), admissionPluginStateRepository: failing });

    const listed = await request(server, '/api/admin/admission-plugins', { cookie: server.adminCookie });
    expect(listed.status).toBe(500);
    expect(await errorCode(listed)).toBe('internal-error');

    const config = await request(server, '/api/config');
    expect(config.status).toBe(500);
    expect(await errorCode(config)).toBe('internal-error');

    // 状态读不到时绝不能把 open 当成启用，否则一次存储故障就等于重新开放注册。
    const registered = await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, { pluginId: 'open', credentials: {} }),
    });
    expect(registered.status).toBe(500);
    expect(await errorCode(registered)).toBe('internal-error');

    const patched = await setEnabled(server, 'open', false);
    expect(patched.status).toBe(500);
    expect(await errorCode(patched)).toBe('internal-error');
  });

  it('preserves invalid-configuration as a 500 code instead of internal-error', async () => {
    const server = await startServer({}, {
      admissionPlugins: () => [{
        descriptor: createOpenAdmissionPlugin().descriptor,
        async admit() { throw new AccountError('invalid-configuration', 'unsafe clock configuration'); },
      }],
    });
    const response = await request(server, '/api/auth/register', {
      method: 'POST', body: registration(server, { pluginId: 'open', credentials: {} }),
    });
    expect(response.status).toBe(500);
    expect(await errorCode(response)).toBe('invalid-configuration');
  });

  it('rejects a body that is not exactly { enabled: boolean }', async () => {
    const server = await startServer({}, { admissionPlugins: instrument([]) });
    const wrongType = await request(server, '/api/admin/admission-plugins/open', {
      method: 'PATCH', cookie: server.adminCookie, body: { enabled: 'true' },
    });
    expect(wrongType.status).toBe(400);
    expect(await errorCode(wrongType)).toBe('invalid-request');

    const unknownField = await request(server, '/api/admin/admission-plugins/open', {
      method: 'PATCH', cookie: server.adminCookie, body: { enabled: false, pluginId: 'invitation-code' },
    });
    expect(unknownField.status).toBe(400);
    expect(await errorCode(unknownField)).toBe('invalid-request');

    // 校验失败的请求不能写出状态行。
    expect((await listPlugins(server)).map((plugin) => [plugin.id, plugin.enabled, plugin.updatedAt]))
      .toEqual([['invitation-code', true, null], ['open', true, null]]);
  });

  it('rejects a malformed plugin id before reaching the settings', async () => {
    const server = await startServer({}, { admissionPlugins: instrument([]) });
    const spy = vi.spyOn(server.services.admissions, 'setEnabled');
    // 大写、下划线与超长都过了通用路径 id 校验，但都不是合法的插件 id。
    for (const id of ['Open', 'open_plugin', 'a'.repeat(65)]) {
      const response = await setEnabled(server, id, false);
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe('invalid-request');
    }
    expect(spy).not.toHaveBeenCalled();
    expect((await listPlugins(server)).map((plugin) => [plugin.id, plugin.enabled]))
      .toEqual([['invitation-code', true], ['open', true]]);
  });

  it('warns exactly once when the open plugin is enabled', async () => {
    const kit = await startServer({}, { admissionPlugins: instrument([]) });
    const warn = vi.fn();
    const logging = await startLoggingServer(kit, { info() {}, warn, error() {} });
    try {
      expect((await setEnabled(logging.server, 'open', false)).status).toBe(200);
      expect(warn).not.toHaveBeenCalled();

      expect((await setEnabled(logging.server, 'open', true)).status).toBe(200);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledWith('admission plugin "open" is enabled: public registration is available');

      // 其他插件的启用不能触发公开注册告警。
      expect((await setEnabled(logging.server, 'invitation-code', true)).status).toBe(200);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      await logging.close();
    }
  });
});
