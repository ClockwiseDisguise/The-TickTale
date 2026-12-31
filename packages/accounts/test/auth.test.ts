import { describe, expect, it, vi } from 'vitest';
import { AccountError, createAccountService } from '@ticktale/accounts';
import type { AdmissionPlugin } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { createAccountTestKit, password } from './account-test-kit.js';

const registration = { username: ' Alice ', email: ' Alice@Gmail.com ', displayName: ' 爱丽丝 ', password, admission: { pluginId: 'open', credentials: {} } };

describe('account service', () => {
  it('registers a normalized identity while keeping credentials out of the profile', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    expect(profile).toEqual({
      id: 'account-1', username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null, loadingAnimation: 'book', createdAt: 1000,
      recordsVisibility: 'public', role: 'user', tutorialSeen: false,
    });
    const stored = kit.accountRows.get(profile.id)!;
    expect(stored.status).toBe('active');
    expect(stored.passwordHash).not.toContain(password);
    expect(await kit.passwords.verify(password, stored.passwordHash)).toBe(true);
    expect(kit.sessionRows.size).toBe(0);
  });

  it.each([
    [{ username: 'ab' }, 'invalid-username'],
    [{ email: 'alice@example.com' }, 'invalid-email'],
    [{ email: 'not-an-email' }, 'invalid-email'],
    [{ displayName: '  ' }, 'invalid-display-name'],
    [{ password: 'short' }, 'invalid-password'],
  ] as const)('rejects invalid registration before hashing or storing: %j', async (input, code) => {
    const kit = createAccountTestKit();
    const hash = vi.spyOn(kit.passwords, 'hash');
    await expect(kit.accounts.register({ ...registration, ...input })).rejects.toMatchObject({ code });
    expect(kit.accountRows.size).toBe(0);
    expect(hash).not.toHaveBeenCalled();
  });

  it('rejects a duplicate normalized username without changing the existing account', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    const before = { ...kit.accountRows.get(profile.id)! };
    await expect(kit.accounts.register({ ...registration, username: 'ALICE', password: 'a different passphrase' }))
      .rejects.toMatchObject({ code: 'username-taken' });
    expect([...kit.accountRows.values()]).toEqual([before]);
  });

  it('rejects a duplicate normalized email even under a different username', async () => {
    const kit = createAccountTestKit();
    await kit.accounts.register(registration);
    await expect(kit.accounts.register({ ...registration, username: 'bob', email: 'ALICE@gmail.com' }))
      .rejects.toMatchObject({ code: 'email-taken' });
    expect(kit.accountRows.size).toBe(1);
  });

  it('lets exactly one concurrent registration claim a username', async () => {
    const kit = createAccountTestKit();
    const results = await Promise.allSettled([
      kit.accounts.register(registration),
      kit.accounts.register({ ...registration, username: 'ALICE' }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      status: 'rejected', reason: { code: 'username-taken' },
    });
    expect(kit.accountRows.size).toBe(1);
  });

  it('lets exactly one concurrent registration claim an email', async () => {
    const kit = createAccountTestKit();
    const results = await Promise.allSettled([
      kit.accounts.register(registration),
      kit.accounts.register({ ...registration, username: 'bob', email: 'ALICE@GMAIL.COM' }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      status: 'rejected', reason: { code: 'email-taken' },
    });
    expect(kit.accountRows.size).toBe(1);
  });

  it('logs in through the same canonical username and creates a resolvable session', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    const grant = await kit.accounts.login({ username: ' ALICE ', password });
    expect(grant.profile).toEqual(profile);
    expect(grant.expiresAt).toBe(6000);
    expect(await kit.sessions.resolve(grant.token)).toEqual(profile);
    expect(JSON.stringify([...kit.sessionRows.values()])).not.toContain(grant.token);
  });

  it('gives unknown usernames and wrong passwords the same error and creates no sessions', async () => {
    const kit = createAccountTestKit();
    await kit.accounts.register(registration);
    const verify = vi.spyOn(kit.passwords, 'verify');
    const unknown = await kit.accounts.login({ username: 'nobody', password }).catch((error: unknown) => error);
    const wrong = await kit.accounts.login({ username: 'alice', password: 'wrong passphrase' }).catch((error: unknown) => error);
    expect(unknown).toMatchObject({ code: 'invalid-credentials', message: 'invalid credentials' });
    expect(wrong).toMatchObject({ code: 'invalid-credentials', message: 'invalid credentials' });
    expect(verify).toHaveBeenCalledWith(password, undefined);
    expect(kit.sessionRows.size).toBe(0);
  });

  it('rejects disabled accounts without exposing their status', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    kit.accountRows.set(profile.id, { ...kit.accountRows.get(profile.id)!, status: 'disabled' });
    await expect(kit.accounts.login({ username: 'alice', password })).rejects.toMatchObject({
      code: 'invalid-credentials', message: 'invalid credentials',
    });
    expect(kit.sessionRows.size).toBe(0);
  });

  it.each([
    { username: '!', password },
    { username: 'alice', password: '' },
    { username: 'alice', password: 'a'.repeat(129) },
    { username: 'alice', password: 'bad\ud800' },
  ])('rejects malformed login without including submitted secrets: %j', async (input) => {
    const kit = createAccountTestKit();
    await expect(kit.accounts.login(input)).rejects.toMatchObject({
      code: 'invalid-credentials', message: 'invalid credentials',
    });
    expect(kit.sessionRows.size).toBe(0);
  });

  it('does not apply the registration minimum to an existing password', async () => {
    const kit = createAccountTestKit();
    kit.seedAccount({ passwordHash: await kit.passwords.hash('legacy') });
    const grant = await kit.accounts.login({ username: 'alice', password: 'legacy' });
    expect(await kit.sessions.resolve(grant.token)).toMatchObject({ username: 'alice' });
  });

  it('reads and edits profile snapshots without exposing or overwriting credentials', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    const before = kit.accountRows.get(profile.id)!;
    expect(await kit.accounts.getProfile(profile.id)).toEqual(profile);
    const updated = await kit.accounts.updateDisplayName(profile.id, ' 新昵称 ');
    expect(updated).toEqual({ ...profile, displayName: '新昵称' });
    expect(kit.accountRows.get(profile.id)).toEqual({ ...before, displayName: '新昵称' });
    await expect(kit.accounts.updateDisplayName(profile.id, '\u202e')).rejects.toMatchObject({ code: 'invalid-display-name' });
    expect((await kit.accounts.getProfile(profile.id))?.displayName).toBe('新昵称');
  });

  it('scopes match records to everyone, friends or self without hiding the public profile', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    const publicView = {
      profile: { id: profile.id, username: 'alice', displayName: '爱丽丝', avatar: null, avatarFrameId: null, bubbleThemeId: null, createdAt: 1000 },
      recordsVisibility: 'public',
    };
    expect(await kit.accounts.getPublicProfile(profile.id)).toEqual(publicView);
    expect(await kit.accounts.getPublicProfileByUsername(' ALICE ')).toEqual(publicView);
    expect(await kit.accounts.getPublicProfileByUsername('missing')).toBeUndefined();
    await expect(kit.accounts.getPublicProfileByUsername('no!')).rejects.toMatchObject({ code: 'invalid-username' });
    const friendsOnly = await kit.accounts.updateRecordsVisibility(profile.id, 'friends');
    expect(friendsOnly).toMatchObject({ displayName: '爱丽丝', avatar: null, recordsVisibility: 'friends' });
    expect(await kit.accounts.getProfile(profile.id)).toMatchObject({ displayName: '爱丽丝', recordsVisibility: 'friends' });
    expect(await kit.accounts.getPublicProfile(profile.id)).toMatchObject({
      profile: { id: profile.id, displayName: '爱丽丝', avatar: null },
      recordsVisibility: 'friends',
    });
    expect((await kit.accounts.getPublicProfileByUsername('alice'))?.recordsVisibility).toBe('friends');
    const privateView = await kit.accounts.updateRecordsVisibility(profile.id, 'private');
    expect(privateView.recordsVisibility).toBe('private');
    expect(await kit.accounts.getPublicProfile(profile.id)).toMatchObject({ recordsVisibility: 'private' });
    await expect(kit.accounts.updateRecordsVisibility('missing' as AccountId, 'public'))
      .rejects.toMatchObject({ code: 'account-unavailable' });
  });

  it('starts the tutorial unseen and marks it seen only through the explicit call', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    expect(profile.tutorialSeen).toBe(false);
    expect((await kit.accounts.getPublicProfile(profile.id))?.profile).not.toHaveProperty('tutorialSeen');
    expect((await kit.accounts.markTutorialSeen(profile.id)).tutorialSeen).toBe(true);
    expect(await kit.accounts.getProfile(profile.id)).toMatchObject({ tutorialSeen: true });
    expect((await kit.accounts.markTutorialSeen(profile.id)).tutorialSeen).toBe(true);
    await expect(kit.accounts.markTutorialSeen('missing' as AccountId))
      .rejects.toMatchObject({ code: 'account-unavailable' });
  });

  it('does not expose or edit a deleted or disabled account', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    kit.accountRows.set(profile.id, { ...kit.accountRows.get(profile.id)!, status: 'disabled' });
    expect(await kit.accounts.getProfile(profile.id)).toBeUndefined();
    await expect(kit.accounts.updateDisplayName(profile.id, '新昵称')).rejects.toMatchObject({ code: 'account-unavailable' });
    kit.accountRows.delete(profile.id);
    expect(await kit.accounts.getProfile(profile.id)).toBeUndefined();
    await expect(kit.accounts.updateDisplayName(profile.id, '新昵称')).rejects.toMatchObject({ code: 'account-unavailable' });
  });

  it('propagates repository failures rather than calling them duplicates or bad credentials', async () => {
    const kit = createAccountTestKit();
    const failure = new Error('database unavailable');
    kit.repository.insert = async () => { throw failure; };
    await expect(kit.accounts.register(registration)).rejects.toBe(failure);
    kit.repository.findByUsername = async () => { throw failure; };
    await expect(kit.accounts.login({ username: 'alice', password })).rejects.toBe(failure);
    expect(kit.sessionRows.size).toBe(0);
  });

  it('does not persist an account when the password provider fails', async () => {
    const kit = createAccountTestKit();
    const failure = new Error('hashing unavailable');
    kit.passwords.hash = async () => { throw failure; };
    await expect(kit.accounts.register(registration)).rejects.toBe(failure);
    expect(kit.accountRows.size).toBe(0);
  });

  it('releases the admission grant when the account id provider fails', async () => {
    const kit = createAccountTestKit();
    const release = vi.fn();
    const insert = vi.spyOn(kit.repository, 'insert');
    const plugin: AdmissionPlugin = {
      descriptor: { id: 'open', title: '公开注册', version: '1.0.0', fields: [] },
      async admit() {
        return {
          status: 'admitted',
          grant: { async bind() {}, async confirm() {}, async release() { release(); } },
        };
      },
    };
    const accounts = createAccountService({
      ...kit.accountDeps,
      admissions: kit.admissionSettings([plugin]),
      accountId: () => { throw new AccountError('invalid-configuration', 'clock is unavailable'); },
    });
    await expect(accounts.register(registration)).rejects.toMatchObject({ code: 'invalid-configuration' });
    // 占位已发放但账号还没写入：必须 release，且不能走到 insert。
    expect(release).toHaveBeenCalledTimes(1);
    expect(insert).not.toHaveBeenCalled();
    expect(kit.accountRows.size).toBe(0);
  });

  it('translates concurrent account disablement during login into the same credential error', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register(registration);
    const passwords = {
      ...kit.passwords,
      async verify(candidate: string, encoded: string | undefined) {
        const accepted = await kit.passwords.verify(candidate, encoded);
        kit.accountRows.set(profile.id, { ...kit.accountRows.get(profile.id)!, status: 'disabled' });
        return accepted;
      },
    };
    const accounts = createAccountService({ ...kit.accountDeps, passwords });
    await expect(accounts.login({ username: 'alice', password })).rejects.toMatchObject({ code: 'invalid-credentials' });
    expect(kit.sessionRows.size).toBe(0);
  });
});
