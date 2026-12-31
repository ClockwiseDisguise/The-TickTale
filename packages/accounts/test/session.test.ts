import type { AccountId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { ACTIVITY_WRITE_INTERVAL_MS, createSessionService } from '../src/session/session-service.js';
import { accountId, createAccountTestKit } from './account-test-kit.js';

describe('session service', () => {
  it('stores only a token digest and returns a fresh profile projection on resolve', async () => {
    const kit = createAccountTestKit();
    const record = kit.seedAccount();
    const grant = await kit.sessions.create(accountId);
    expect([...kit.sessionRows.values()]).toEqual([{
      tokenHash: kit.tokens.digest(grant.token), accountId, createdAt: 1000, expiresAt: 6000,
      sessionEpoch: 0, browserEpoch: null, browserId: null,
    }]);
    expect(grant.profile).toEqual({
      id: accountId, username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, loadingAnimation: 'book', recordsVisibility: 'public', createdAt: 1000, role: 'user', tutorialSeen: false,
    });
    kit.accountRows.set(accountId, { ...record, displayName: '新昵称' });
    expect(await kit.sessions.resolve(grant.token)).toEqual({ ...grant.profile, displayName: '新昵称' });
  });

  it('expires at the exact deadline without extending the session on reads', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    const grant = await kit.sessions.create(accountId);
    kit.clock.time = 5999;
    expect(await kit.sessions.resolve(grant.token)).toEqual(grant.profile);
    expect(kit.sessionRows.get(kit.tokens.digest(grant.token))?.expiresAt).toBe(6000);
    kit.clock.time = 6000;
    expect(await kit.sessions.resolve(grant.token)).toBeUndefined();
    expect(kit.sessionRows.size).toBe(0);
  });

  it('checks the deadline after repository I/O as well', async () => {
    const kit = createAccountTestKit();
    const record = kit.seedAccount();
    const grant = await kit.sessions.create(accountId);
    kit.repository.findById = async () => {
      kit.clock.time = 6000;
      return record;
    };
    expect(await kit.sessions.resolve(grant.token)).toBeUndefined();
  });

  it('revokes only the presented session, with repeated logout remaining harmless', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    const first = await kit.sessions.create(accountId);
    const second = await kit.sessions.create(accountId);
    await kit.sessions.revoke(first.token);
    await kit.sessions.revoke(first.token);
    expect(await kit.sessions.resolve(first.token)).toBeUndefined();
    expect(await kit.sessions.resolve(second.token)).toEqual(second.profile);
  });

  it('revokes every session of one account and leaves other accounts alone', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    const bob = kit.seedAccount({ id: 'account-2' as AccountId, username: 'bob', email: 'bob@gmail.com' });
    const first = await kit.sessions.create(accountId);
    const second = await kit.sessions.create(accountId, { browserId: 'browser-a-0000000000' });
    const other = await kit.sessions.create(bob.id);

    await kit.sessions.revokeAll(accountId);
    expect(await kit.sessions.resolve(first.token)).toBeUndefined();
    expect(await kit.sessions.resolve(second.token)).toBeUndefined();
    expect(kit.sessionRows.size).toBe(1);
    expect(await kit.sessions.resolve(other.token)).toEqual(other.profile);
    // 账号级撤销不是“被其他浏览器顶替”，不应再给出替换提示。
    expect(await kit.sessions.wasReplaced(first.token)).toBe(false);

    await kit.sessions.revokeAll(accountId);
    expect(kit.sessionRows.size).toBe(1);
  });

  it('清理旧会话失败后，已递增的代次仍阻止旧令牌', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();

    const old = await kit.sessions.create(accountId);

    const remove = kit.store.deleteByAccount;
    kit.store.deleteByAccount = async () => {
      throw new Error('cleanup unavailable');
    };

    try {
      await expect(
        kit.sessions.revokeAll(accountId),
      ).rejects.toThrow('cleanup unavailable');
    } finally {
      kit.store.deleteByAccount = remove;
    }

    const restarted = createSessionService(kit.sessionDeps);

    expect(await restarted.resolve(old.token)).toBeUndefined();

    const fresh = await restarted.create(accountId);
    expect(await restarted.resolve(fresh.token)).toEqual(fresh.profile);
  });

  it('跨服务重建后 A → B → A 不恢复旧标签', async () => {
    const k = createAccountTestKit();
    k.seedAccount();

    const login = (browserId?: string) =>
      k.sessions.create(accountId, { browserId });

    const a = 'browser-a-0000000000';
    const b = 'browser-b-0000000000';

    const plain = await login();
    const first = await login(a);
    const other = await login(b);

    const fresh = () => createSessionService(k.sessionDeps);

    expect(await fresh().resolve(first.token)).toBeUndefined();
    expect(await fresh().wasReplaced(first.token)).toBe(true);

    const tab1 = await fresh().create(accountId, {
      browserId: a,
    });

    const tab2 = await login(a);

    for (const s of [first, other]) {
      expect(await fresh().resolve(s.token)).toBeUndefined();
    }

    for (const s of [tab1, tab2, plain]) {
      expect(await fresh().resolve(s.token)).toEqual(s.profile);
    }
  });

  it('同时登录同一浏览器共享代次，插入失败和过期清理均不顶替新标签', async () => {
    const k = createAccountTestKit();
    k.seedAccount();
    const login = () => k.sessions.create(accountId, { browserId: 'browser-a-0000000000' });
    const stale = await login();
    await k.repository.disable(accountId);
    await k.repository.enable(accountId);
    const tabs = await Promise.all([login(), login()]);
    await k.store.deleteByAccount(accountId, 1);
    k.store.insert = async () => false;
    await expect(k.sessions.create(accountId, { browserId: 'browser-b-0000000000' }))
      .rejects.toMatchObject({ code: 'session-conflict' });
    expect(await k.sessions.resolve(stale.token)).toBeUndefined();
    for (const tab of tabs) expect(await k.sessions.resolve(tab.token)).toEqual(tab.profile);
  });

  it('停用再启用不能让旧密码验证快照继续签发', async () => {
    const k = createAccountTestKit();
    const before = k.seedAccount();
    await k.repository.disable(accountId);
    await k.repository.enable(accountId);
    await expect(k.sessions.create(accountId, { expectedSessionEpoch: before.sessionEpoch }))
      .rejects.toMatchObject({ code: 'account-unavailable' });
  });

  it('keeps sessions from the same browser and lets a newer browser replace older ones', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    const browserA = 'browser-a-0000000000';
    const browserB = 'browser-b-0000000000';
    const firstTab = await kit.sessions.create(accountId, { browserId: browserA });
    const secondTab = await kit.sessions.create(accountId, { browserId: browserA });
    expect(await kit.sessions.resolve(firstTab.token)).toEqual(firstTab.profile);
    expect(await kit.sessions.resolve(secondTab.token)).toEqual(secondTab.profile);

    const otherBrowser = await kit.sessions.create(accountId, { browserId: browserB });
    expect(await kit.sessions.resolve(firstTab.token)).toBeUndefined();
    expect(await kit.sessions.resolve(secondTab.token)).toBeUndefined();
    expect(await kit.sessions.wasReplaced(firstTab.token)).toBe(true);
    expect(await kit.sessions.wasReplaced(secondTab.token)).toBe(true);
    expect(await kit.sessions.resolve(otherBrowser.token)).toEqual(otherBrowser.profile);
    expect(await kit.sessions.wasReplaced(otherBrowser.token)).toBe(false);
  });

  it('keeps unscoped sessions valid and rejects malformed browser identifiers', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    const legacy = await kit.sessions.create(accountId);
    const scoped = await kit.sessions.create(accountId, { browserId: 'browser-a-0000000000' });
    expect(await kit.sessions.resolve(legacy.token)).toEqual(legacy.profile);
    expect(await kit.sessions.resolve(scoped.token)).toEqual(scoped.profile);
    expect(await kit.sessions.wasReplaced(legacy.token)).toBe(false);
    expect(await kit.sessions.wasReplaced('bad token')).toBe(false);
    await expect(kit.sessions.create(accountId, { browserId: 'short' })).rejects.toMatchObject({ code: 'invalid-configuration' });
  });

  it.each(['disabled', 'deleted'] as const)('invalidates an existing session when its account is %s', async (state) => {
    const kit = createAccountTestKit();
    const record = kit.seedAccount();
    const grant = await kit.sessions.create(accountId);
    if (state === 'deleted') kit.accountRows.delete(accountId);
    else kit.accountRows.set(accountId, { ...record, status: state });
    expect(await kit.sessions.resolve(grant.token)).toBeUndefined();
    expect(kit.sessionRows.size).toBe(0);
  });

  it('cannot issue a session for an unknown or disabled account', async () => {
    const kit = createAccountTestKit();
    await expect(kit.sessions.create(accountId)).rejects.toMatchObject({ code: 'account-unavailable' });
    kit.seedAccount({ status: 'disabled' });
    await expect(kit.sessions.create(accountId)).rejects.toMatchObject({ code: 'account-unavailable' });
    expect(kit.sessionRows.size).toBe(0);
  });

  it('records the last active time on resolve and throttles repeated writes', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    const sessions = createSessionService({ ...kit.sessionDeps, lifetimeMs: 10 * 60_000 });
    const grant = await sessions.create(accountId);

    await sessions.resolve(grant.token);
    expect(await kit.accounts.getLastActive(accountId)).toBe(1000);

    kit.clock.time = 1000 + ACTIVITY_WRITE_INTERVAL_MS - 1;
    await sessions.resolve(grant.token);
    expect(await kit.accounts.getLastActive(accountId)).toBe(1000);

    kit.clock.time = 1000 + ACTIVITY_WRITE_INTERVAL_MS;
    await sessions.resolve(grant.token);
    expect(await kit.accounts.getLastActive(accountId)).toBe(kit.clock.time);
  });

  it('rejects malformed and unknown tokens without touching another session', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    const grant = await kit.sessions.create(accountId);
    for (const token of ['', 'short', `${grant.token}=`, 'a'.repeat(44), '!'.repeat(43), 'b'.repeat(43)]) {
      expect(await kit.sessions.resolve(token)).toBeUndefined();
      await kit.sessions.revoke(token);
    }
    expect(await kit.sessions.resolve(grant.token)).toEqual(grant.profile);
  });

  it('does not overwrite an existing session when the generator repeats a token', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    const sessions = createSessionService({ ...kit.sessionDeps, tokens: { ...kit.tokens, create: () => 'a'.repeat(43) } });
    const first = await sessions.create(accountId);
    kit.clock.time = 2000;
    await expect(sessions.create(accountId)).rejects.toMatchObject({ code: 'session-conflict' });
    expect(kit.sessionRows.get(kit.tokens.digest(first.token))?.expiresAt).toBe(6000);
    expect(await sessions.resolve(first.token)).toEqual(first.profile);
  });

  it('keeps a browser session valid for exactly 30 days by default without renewing it', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    const sessions = createSessionService({ ...kit.sessionDeps, lifetimeMs: undefined });
    const deadline = kit.clock.time + 30 * 86_400_000;
    const grant = await sessions.create(accountId, { browserId: 'browser-a-0000000000' });
    expect(grant.expiresAt).toBe(deadline);
    kit.clock.time = deadline - 1;
    expect(await sessions.resolve(grant.token)).toEqual(grant.profile);
    kit.clock.time = deadline;
    expect(await sessions.resolve(grant.token)).toBeUndefined();
  });

  it.each([0, -1, 1.5, NaN, Infinity])('rejects an invalid lifetime: %j', (lifetimeMs) => {
    const kit = createAccountTestKit();
    expect(() => createSessionService({ ...kit.sessionDeps, lifetimeMs })).toThrow();
  });

  it('rejects invalid clocks and overflowing expiry values before writing a session', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    for (const time of [NaN, Infinity, -1, Number.MAX_SAFE_INTEGER]) {
      kit.clock.time = time;
      await expect(kit.sessions.create(accountId)).rejects.toMatchObject({ code: 'invalid-configuration' });
    }
    expect(kit.sessionRows.size).toBe(0);
  });

  it('does not return a grant when persistence fails and surfaces logout failures', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    const failure = new Error('session store unavailable');
    kit.store.insert = async () => { throw failure; };
    await expect(kit.sessions.create(accountId)).rejects.toBe(failure);
    kit.store.find = async () => { throw failure; };
    await expect(kit.sessions.resolve('a'.repeat(43))).rejects.toBe(failure);
    kit.store.delete = async () => { throw failure; };
    await expect(kit.sessions.revoke('a'.repeat(43))).rejects.toBe(failure);
    kit.store.deleteByAccount = async () => { throw failure; };
    await expect(kit.sessions.revokeAll(accountId)).rejects.toBe(failure);
  });

  it('fails closed when stored session timestamps are corrupt', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    for (const expiresAt of [NaN, Infinity, -1, 1000]) {
      const grant = await kit.sessions.create(accountId);
      const tokenHash = kit.tokens.digest(grant.token);
      kit.sessionRows.set(tokenHash, { sessionEpoch: 0, browserEpoch: null, browserId: null, tokenHash, accountId, createdAt: 1000, expiresAt });
      expect(await kit.sessions.resolve(grant.token)).toBeUndefined();
      expect(kit.sessionRows.has(tokenHash)).toBe(false);
    }
  });

  it.each(['short', `${'a'.repeat(43)}\n`])('rejects a broken token generator before writing: %j', async (token) => {
    const kit = createAccountTestKit();
    kit.seedAccount();
    const sessions = createSessionService({ ...kit.sessionDeps, tokens: { ...kit.tokens, create: () => token } });
    await expect(sessions.create(accountId)).rejects.toMatchObject({ code: 'invalid-configuration' });
    expect(kit.sessionRows.size).toBe(0);
  });
});
