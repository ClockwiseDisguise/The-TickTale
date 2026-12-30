import { png } from '../support/image-fixtures.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createGameArchiveRecorder } from '../../src/application/records/game-archive-recorder.js';
import type { AccountId, RoomId, GameId } from '@ticktale/core';
import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createServer as createApplicationServer } from '../../src/server.js';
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
  it('interrupts abandoned games once when reopening durable storage', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ticktale-archive-'));
    const cfg = { ...readServerConfig({ TICKTALE_STORAGE: 'pglite' }), dataDir: dir };
    const id = 'abandoned' as GameId;
    try {
      const first = await createAccountContainer(cfg, silentLogger);
      try {
        const recorder = createGameArchiveRecorder(first.gameArchive, () => 2, silentLogger);
        const accountId = 'archivist' as AccountId, roomId = '111111' as RoomId;
        await recorder.start({ id: roomId, title: 'fixture', status: 'playing', hostId: accountId,
          createdAt: 1, updatedAt: 1, version: 1, seatCount: 5, memberLimit: 6, storyteller: { kind: 'ai' }, spectatorVisibility: 'public',
          members: [{ accountId, displayName: 'A', seat: 1, joinedAt: 1 }] }, id, { accountId, displayName: 'A' });
        const entry = { at: 2, seq: 1, sender: { accountId, displayName: 'A' }, body: 'before\0after' };
        recorder.chat({ gameId: id, roomId, channel: 'public', recipients: [accountId], seatRecipients: [{ accountId, seat: 1 }],
          entry, publication: { kind: 'chat', entry, id: 'chat:1', publishOrder: 1, day: 1, phase: 'day', from: 1 } });
        await recorder.flush();
        expect((await first.gameArchive.events({ kind: 'participant', accountId }, id, { limit: 1 }))?.items[0]?.payload).toEqual({ kind: 'chat', entry });
        for (const attemptId of ['interrupted-attempt', 'unconfirmed-parse']) {
          await first.llmRequests.start({ attemptId, requestId: 'op', gameId: id, roomId, kind: 'initial',
            actorKind: 'storyteller', actorId: 'storyteller', seat: null, startedAt: 2, day: 0, task: 'storyteller', model: 'test', requestBody: 'sent' });
        }
        await first.llmRequests.complete('unconfirmed-parse', { status: 'succeeded', completedAt: 3, responseBody: 'received' });
        // Simulate abrupt process loss after a successful event flush, before orderly recorder disposal.
      } finally { await first.close(); }
      const next = await createAccountContainer(cfg, silentLogger, { now: () => 1000 });
      try {
        // Account maintenance opens the same container without owning any running rooms.
        expect(await next.gameArchive.detail({ kind: 'admin' }, id)).toMatchObject({ status: 'running', starterDisplayName: 'A' });
        expect(await next.llmRequests.detail('interrupted-attempt')).toMatchObject({ status: 'pending' });
        expect(await next.llmRequests.detail('unconfirmed-parse')).toMatchObject({ status: 'succeeded', parseStatus: 'pending' });
        const runtime = await createApplicationServer({ config: cfg, container: next, now: () => 1000, logger: silentLogger });
        try {
          expect(await next.llmRequests.detail('interrupted-attempt')).toMatchObject({ status: 'cancelled', parseStatus: 'skipped',
            executionStatus: 'unknown', responseBody: null, error: { code: 'process-interrupted' } });
          expect(await next.llmRequests.detail('unconfirmed-parse')).toMatchObject({ status: 'succeeded', parseStatus: 'interrupted',
            executionStatus: 'unknown', responseBody: 'received', completedAt: 3 });
          expect(await next.gameArchive.detail({ kind: 'admin' }, id)).toMatchObject({ status: 'interrupted', startedAt: 2, endedAt: 1000, revealed: false });
        } finally { await runtime.shutdown(); }
      } finally { await next.close(); }
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, 30_000);
  it('enforces feedback limits and unique likes in PostgreSQL storage', async () => {
    const cfg = { ...readServerConfig({ TICKTALE_STORAGE: 'pglite', TICKTALE_REGISTRATION_PLUGINS: 'open' }), dataDir: undefined };
    const container = await createAccountContainer(cfg, silentLogger);
    try {
      const { id: userId, displayName } = await container.accounts.register({
        username: 'poster', email: 'poster@qq.com', displayName: 'Poster', password: PASSWORD,
        admission: { pluginId: 'open', credentials: {} },
      });
      const store = container.feedback;
      const add = (id: string) => store.add({ userId, displayName, id, content: id, kind: 'role', status: 'pending', createdAt: 1 });
      expect((await Promise.all(['a', 'b', 'c', 'd'].map(add))).sort()).toEqual(['full', 'ok', 'ok', 'ok']);
      const [item] = (await store.list(userId, { mine: true, admin: false })).items;
      const id = item!.id;
      await Promise.all([store.like(id, userId, true), store.like(id, userId, true)]);
      expect((await store.list(userId, { mine: false, admin: false })).items[0]).toMatchObject({ likes: 1, liked: true });
      const owner = { id: userId, admin: false };
      const other = { id: 'other', admin: false };
      const fields = { kind: 'bug', content: 'edited' } as const;
      expect(await store.edit(id, other, fields)).toBe('forbidden');
      expect(await store.remove(id, other)).toBe('forbidden');
      expect(await store.mark(id, 'needsInfo')).toBe('ok');
      expect(await store.edit(id, owner, fields)).toBe('ok');
      expect(await store.list(userId, { mine: true, admin: false, status: 'needsInfo' }))
        .toMatchObject({ pending: 3, items: [{ ...fields, likes: 1 }] });
      expect(await store.mark(id, 'duplicate')).toBe('ok');
      expect(await add('extra')).toBe('ok');
      expect(await store.mark(id, 'pending')).toBe('full');
      expect(await store.block(userId, true)).toBe('ok');
      expect(await store.edit(id, owner, fields)).toBe('blocked');
      expect(await store.edit(id, { ...other, admin: true }, fields)).toBe('ok');
      expect(await store.remove(id, owner)).toBe('ok');
      expect((await store.list(userId, { mine: false, admin: true })).bans).toEqual([{ userId, displayName }]);
      expect(await add('blocked')).toBe('blocked');
      await store.block(userId, false);
      await store.mark('extra', 'done');
      for (let i = 0; i < 16; i++) {
        expect(await add('old-' + i)).toBe('ok');
        await store.mark('old-' + i, 'done');
      }
      const filters = { mine: true, admin: false, kind: 'role', status: 'done' } as const;
      await store.like('extra', userId, true);
      for (const sort of ['likes', 'oldest'] as const) {
        const page = await store.list(userId, { ...filters, sort });
        expect(page.items[0]?.id).toBe('extra');
        const next = await store.list(userId, { ...filters, sort, before: page.items.at(-1) });
        expect(next.items).toHaveLength(2);
        expect(new Set([...page.items, ...next.items].map(row => row.id)).size).toBe(17);
      }
      const first = await store.list(userId, { mine: false, admin: false });
      expect(first.more).toBe(true);
      const anchor = first.items.at(-1)!;
      const remaining = (await store.list(userId, { before: anchor, mine: false, admin: false })).items;
      expect(remaining).toHaveLength(4);
      await store.remove(anchor.id, owner);
      await store.remove(first.items[0]!.id, owner);
      expect(await store.add({ userId, displayName, id: 'new', content: 'new', kind: 'bug', status: 'pending', createdAt: 2 })).toBe('ok');
      expect((await store.list(userId, { before: anchor, mine: false, admin: false })).items).toEqual(remaining);
    } finally { await container.close(); }
  }, 30_000);
  it('uses the injected clock for durable account services and session expiration', async () => {
    let now = 1_000;
    const config = { ...readServerConfig({ TICKTALE_STORAGE: 'pglite', TICKTALE_SESSION_TTL_MS: '1000', TICKTALE_REGISTRATION_PLUGINS: 'open' }), dataDir: undefined };
    const container = await createAccountContainer(config, silentLogger, { now: () => now });
    try {
      const profile = await container.accounts.register({ username: 'clock', email: 'clock@qq.com', displayName: 'Clock', password: PASSWORD, admission: { pluginId: 'open', credentials: {} } });
      expect(profile.createdAt).toBe(1_000);
      const grant = await container.accounts.login({ username: 'clock', password: PASSWORD });
      expect(grant.expiresAt).toBe(2_000);
      expect(await container.sessions.resolve(grant.token)).toMatchObject({ id: profile.id });
      now = 2_000;
      expect(await container.sessions.resolve(grant.token)).toBeUndefined();
    } finally { await container.close(); }
  }, 30_000);
  it('keeps independent captcha and admission plugin toggles after reopening durable storage', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ticktale-admission-'));
    const cfg = { ...readServerConfig({ TICKTALE_STORAGE: 'pglite', TICKTALE_REGISTRATION_PLUGINS: 'open' }), dataDir: dir };
    try {
      const first = await createAccountContainer(cfg, silentLogger);
      try {
        // A second server or account CLI must fail before it can touch the live WAL.
        await expect(createAccountContainer(cfg, silentLogger)).rejects.toThrow('PGlite 数据目录已被占用');
        const entry = { id: 'notice', revision: 1, document: { summary: '维护提醒' }, releaseVersion: null };
        expect(await first.notices.append(entry)).toBe('saved');
        expect(await first.notices.append({ ...entry, id: 'release', releaseVersion: '0.1.0' })).toBe('saved');
        expect(await first.notices.append({ ...entry, revision: 2, releaseVersion: '0.1.0' })).toBe('duplicate-version');
        expect(await first.notices.append({ ...entry, revision: 2, document: { summary: '已延期' } })).toBe('saved');
        expect(await first.notices.append({ ...entry, revision: 2 })).toBe('conflict');
        expect(first.captchaSettings.enabled).toBe(true);
        await first.captchaSettings.setEnabled(false, 'admin-1' as AccountId);
        await first.admissions.setEnabled('open', false, 'admin-1' as AccountId);
        expect(await first.admissions.effective()).toEqual([]);
      } finally { await first.close(); }
      const next = await createAccountContainer(cfg, silentLogger);
      try {
        // 白名单没变，重建后仍是禁用：状态行在库里，而不是随进程消失。
        expect((await next.admissions.list()).map((status) => [status.descriptor.id, status.enabled, status.updatedBy]))
          .toEqual([['open', false, 'admin-1']]);
        expect(await next.admissions.resolve('open')).toBeUndefined();
        await next.admissions.setEnabled('open', true, 'admin-2' as AccountId);
        expect((await next.admissions.effective()).map((plugin) => plugin.descriptor.id)).toEqual(['open']);
        expect(await next.notices.history('notice')).toEqual([{ summary: '已延期' }, { summary: '维护提醒' }]);
        expect(await next.notices.current()).toContainEqual({ summary: '已延期' });
        expect(next.captchaSettings.enabled).toBe(false);
        await next.captchaSettings.setEnabled(true, 'admin-2' as AccountId);
        expect(next.captchaSettings.enabled).toBe(true);
      } finally { await next.close(); }
    } finally { await rm(dir, { recursive: true, force: true }); }
  }, 30_000);
  it('stores bubble themes through real SQL within the int4 bound', async () => {
    const config = { ...readServerConfig({ TICKTALE_STORAGE: 'pglite', TICKTALE_REGISTRATION_PLUGINS: 'open' }), dataDir: undefined };
    const container = await createAccountContainer(config, silentLogger);
    try {
      const input = {
        name: '暖白', image: png(325, 150),
        slice: { top: 50, right: 62, bottom: 40, left: 112 }, scaleBp: 2_147_483_647, textColor: '#1f2933',
      };
      const theme = await container.bubbleThemes.create(input);
      expect(theme).toMatchObject({ width: 325, height: 150, scaleBp: 2_147_483_647 });
      expect((await container.bubbleThemes.list())[0]).toMatchObject({ id: theme.id, scaleBp: 2_147_483_647 });
      const profile = await container.accounts.register({ username: 'bubble', email: 'bubble@qq.com', displayName: 'Bubble', password: PASSWORD, admission: { pluginId: 'open', credentials: {} } });
      expect((await container.accounts.updateBubbleTheme(profile.id, theme.id)).bubbleThemeId).toBe(theme.id);
      await expect(container.bubbleThemes.create({ ...input, scaleBp: 2_147_483_648 }))
        .rejects.toMatchObject({ code: 'invalid-bubble-theme' });
      await container.bubbleThemes.delete(theme.id);
      expect((await container.accounts.getProfile(profile.id))?.bubbleThemeId).toBeNull();
    } finally { await container.close(); }
  }, 30_000);
  it('registers and logs in through real SQL without external services', async () => {
    const config = { ...readServerConfig({ TICKTALE_STORAGE: 'pglite', TICKTALE_AUTH_RATE_LIMIT: '1000', TICKTALE_REGISTRATION_PLUGINS: 'open' }), dataDir: undefined };
    const container = await createAccountContainer(config, silentLogger);
    const captcha = createCaptchaService();
    const server = createServer(createHttpHandler({
    storage: container.storage,
      cookieName: config.cookieName,
      secureCookies: config.secureCookies,
      corsOrigins: config.corsOrigins,
      bodyLimitBytes: config.bodyLimitBytes,
      avatarBodyLimitBytes: config.avatarBodyLimitBytes,
      authRateLimit: config.authRateLimit,
      admissionRateLimit: config.admissionRateLimit,
      friendsRateLimit: config.friendsRateLimit,
      adminRateLimit: config.adminRateLimit,
      aiSettingsRateLimit: config.aiSettingsRateLimit,
      recordsRateLimit: config.recordsRateLimit,
      scriptsRateLimit: config.scriptsRateLimit,
      aiSettingsBodyLimitBytes: config.aiSettingsBodyLimitBytes,
      accounts: container.accounts,
      sessions: container.sessions,
      friends: container.friends,
      gameStats: container.gameStats, gameArchive: container.gameArchive, llmRequests: container.llmRequests,
      administration: container.administration,
      invitationCodes: container.invitationCodes,
      admissions: container.admissions,
      feedback: container.feedback,
      notices: container.notices,
      captchaSettings: container.captchaSettings,
      aiPresets: container.aiPresets,
      aiSettings: container.aiSettings,
      aiTrial: container.aiTrial,
      avatarFrames: container.avatarFrames,
      bubbleThemes: container.bubbleThemes,
      cardBacks: container.cardBacks,
      customScripts: container.customScripts,
      scriptPool: container.scriptPool,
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
        admission: { pluginId: 'open', credentials: {} },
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
