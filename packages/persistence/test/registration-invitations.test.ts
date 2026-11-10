import { mkdtemp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  createAccountService, createInvitationCodeService, createPasswordHasher, createRegistrationInvitationService, createSessionService, createSessionTokens,
} from '@ticktale/accounts';
import type { Account, AccountRepository, RegistrationInvitationRepository } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as persistence from '../src/index.js';
import { createPgliteDatabase, migratePgliteDatabase } from '../src/pglite.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const admin: Account = {
  id: 'admin' as AccountId, username: 'admin', email: 'admin@gmail.com', displayName: 'Admin',
  avatar: null, avatarVersion: null, recordsVisibility: 'public', passwordHash: 'fixture',
  status: 'active', role: 'admin', createdAt: 1000,
};
const input = { username: 'alice', email: 'alice@gmail.com', displayName: 'Alice', password: 'long passphrase 12345' };

function services(repository: AccountRepository, invitations: RegistrationInvitationRepository) {
  let sequence = 0;
  const clock = { time: 1000 };
  const now = () => clock.time;
  const sessions = createSessionService({
    accounts: repository, store: persistence.createInMemorySessionStore(), tokens: createSessionTokens(), now, lifetimeMs: 5000,
  });
  return {
    clock, repository, invitations,
    accounts: createAccountService({
      repository, registrationInvitations: invitations, passwords: createPasswordHasher(), sessions, now,
      invitationCodes: createInvitationCodeService({ repository: persistence.createInMemoryInvitationCodeRepository(), now }),
      accountId: () => `new-${++sequence}` as AccountId,
    }),
    service: createRegistrationInvitationService({ accounts: repository, repository: invitations, now }),
  };
}

describe.each(['memory', 'postgres'] as const)('%s invitation registration', (kind) => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>> | undefined;
  let kit: ReturnType<typeof services>;
  beforeAll(async () => {
    if (kind === 'postgres') database = await createPgliteTestDatabase();
  }, 30000);
  afterAll(async () => { await database?.client.close(); });
  beforeEach(async () => {
    if (database) await database.client.exec('TRUNCATE TABLE registration_invitations, accounts');
    const repository = database ? persistence.createPostgresAccountRepository(database.db) : persistence.createInMemoryAccountRepository();
    const invitations = database
      ? persistence.createPostgresRegistrationInvitationRepository(database.db)
      : persistence.createInMemoryRegistrationInvitationRepository(repository);
    await repository.insert(admin);
    kit = services(repository, invitations);
  });

  it('creates a 7-day invitation whose public view never contains its secret or digest', async () => {
    const result = await kit.service.create(admin.id);
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(result.invitation).toEqual({
      id: expect.any(String), createdBy: admin.id, createdAt: 1000, expiresAt: 604801000,
      usedAt: null, usedBy: null, revokedAt: null, status: 'active',
    });
    expect(await kit.service.inspect(result.token)).toEqual({ expiresAt: 604801000 });
    const page = await kit.service.list({ offset: 0, limit: 10 });
    expect(page).toEqual({ invitations: [result.invitation], total: 1 });
    const stored = (await kit.invitations.list({ offset: 0, limit: 10 })).invitations[0]!;
    expect(stored.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(result.token);
    expect((await kit.service.create(admin.id)).token).not.toBe(result.token);
  });

  it.each(['user', 'disabled', 'missing'])('rejects an invitation creator who is %s', async (state) => {
    if (state === 'user') await kit.repository.setRole(admin.id, 'user');
    if (state === 'disabled') await kit.repository.disable(admin.id);
    await expect(kit.service.create((state === 'missing' ? 'missing' : admin.id) as AccountId))
      .rejects.toMatchObject({ code: 'account-unavailable' });
    expect((await kit.service.list({ offset: 0, limit: 10 })).total).toBe(0);
  });

  it('creates only a user account and consumes its invitation exactly once', async () => {
    const { token, invitation } = await kit.service.create(admin.id);
    const account = await kit.accounts.register({ ...input, invitationToken: token });
    expect(account.role).toBe('user');
    expect(await kit.repository.findById(account.id)).toMatchObject({ username: 'alice', role: 'user' });
    expect((await kit.service.list({ offset: 0, limit: 10 })).invitations[0])
      .toMatchObject({ id: invitation.id, status: 'used', usedAt: 1000, usedBy: account.id });
    await expect(kit.service.inspect(token)).rejects.toMatchObject({ code: 'registration-invitation-invalid' });
    await expect(kit.accounts.register({ ...input, username: 'bobby', email: 'bob@gmail.com', invitationToken: token }))
      .rejects.toMatchObject({ code: 'registration-invitation-invalid' });
    expect(await kit.repository.findByUsername('bobby')).toBeUndefined();
    expect((await kit.service.revoke(invitation.id)).status).toBe('used');
  });

  it.each([
    { change: { username: 'admin' }, code: 'username-taken' },
    { change: { email: 'admin@gmail.com' }, code: 'email-taken' },
    { change: { password: 'short' }, code: 'invalid-password' },
    { change: { email: 'invalid' }, code: 'invalid-email' },
  ])('keeps an invitation active after $code', async ({ change, code }) => {
    const { token } = await kit.service.create(admin.id);
    await expect(kit.accounts.register({ ...input, ...change, invitationToken: token })).rejects.toMatchObject({ code });
    expect(await kit.service.inspect(token)).toEqual({ expiresAt: 604801000 });
    expect((await kit.accounts.register({ ...input, invitationToken: token })).username).toBe('alice');
  });

  it('rejects expiration at the exact boundary without creating an account', async () => {
    const { token, invitation } = await kit.service.create(admin.id);
    kit.clock.time = invitation.expiresAt - 1;
    await expect(kit.service.inspect(token)).resolves.toEqual({ expiresAt: invitation.expiresAt });
    kit.clock.time += 1;
    await expect(kit.service.inspect(token)).rejects.toMatchObject({ code: 'registration-invitation-invalid' });
    await expect(kit.accounts.register({ ...input, invitationToken: token })).rejects.toMatchObject({ code: 'registration-invitation-invalid' });
    expect(await kit.repository.findByUsername('alice')).toBeUndefined();
    expect((await kit.service.list({ offset: 0, limit: 10 })).invitations[0]?.status).toBe('expired');
    expect((await kit.service.revoke(invitation.id)).status).toBe('expired');
  });

  it('revokes idempotently and rejects registration with the revoked token', async () => {
    const { token, invitation } = await kit.service.create(admin.id);
    kit.clock.time = 2000;
    expect(await kit.service.revoke(invitation.id)).toMatchObject({ status: 'revoked', revokedAt: 2000 });
    kit.clock.time = 3000;
    expect(await kit.service.revoke(invitation.id)).toMatchObject({ status: 'revoked', revokedAt: 2000 });
    await expect(kit.service.inspect(token)).rejects.toMatchObject({ code: 'registration-invitation-invalid' });
    await expect(kit.accounts.register({ ...input, invitationToken: token })).rejects.toMatchObject({ code: 'registration-invitation-invalid' });
    expect(await kit.repository.findByUsername('alice')).toBeUndefined();
    await expect(kit.service.revoke('missing')).rejects.toMatchObject({ code: 'registration-invitation-not-found' });
  });

  it.each(['', 'short', 'a'.repeat(44), '!'.repeat(43), 'a'.repeat(43)])('rejects an invalid or unknown token %s', async (token) => {
    await expect(kit.service.inspect(token)).rejects.toMatchObject({ code: 'registration-invitation-invalid' });
    await expect(kit.accounts.register({ ...input, invitationToken: token })).rejects.toMatchObject({ code: 'registration-invitation-invalid' });
    expect(await kit.repository.findByUsername('alice')).toBeUndefined();
  });

  it('serializes simultaneous redemption so only one account exists', async () => {
    const { token } = await kit.service.create(admin.id);
    const results = await Promise.allSettled([
      kit.accounts.register({ ...input, invitationToken: token }),
      kit.accounts.register({ ...input, username: 'bobby', email: 'bob@gmail.com', invitationToken: token }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({ reason: { code: 'registration-invitation-invalid' } });
    expect((await kit.repository.list({ offset: 0, limit: 10 })).total).toBe(2);
  });

  it('keeps the invitation active when account storage throws on an id collision', async () => {
    const { token } = await kit.service.create(admin.id);
    await kit.repository.insert({ ...admin, id: 'new-1' as AccountId, username: 'taken', email: 'taken@gmail.com' });
    await expect(kit.accounts.register({ ...input, invitationToken: token })).rejects.toThrow('account id collision');
    expect(await kit.repository.findByUsername('alice')).toBeUndefined();
    expect(await kit.service.inspect(token)).toEqual({ expiresAt: 604801000 });
    expect((await kit.accounts.register({ ...input, invitationToken: token })).username).toBe('alice');
  });

  it('serializes revocation against redemption without leaving a revoked invitation and a new account', async () => {
    const { invitation } = await kit.service.create(admin.id);
    const stored = (await kit.invitations.list({ offset: 0, limit: 1 })).invitations[0]!;
    const candidate: Account = { ...admin, id: 'candidate' as AccountId, username: 'alice', email: 'alice@gmail.com', role: 'user' };
    await Promise.all([
      kit.invitations.redeem(stored.tokenHash, candidate, 1000),
      kit.service.revoke(invitation.id),
    ]);
    const view = (await kit.service.list({ offset: 0, limit: 1 })).invitations[0]!;
    const account = await kit.repository.findById(candidate.id);
    expect(['used', 'revoked']).toContain(view.status);
    expect(Boolean(account)).toBe(view.status === 'used');
    expect(view.usedAt === null || view.revokedAt === null).toBe(true);
  });

  if (kind === 'postgres') {
    it('rolls back account creation when writing the invitation usage fails', async () => {
      const { token } = await kit.service.create(admin.id);
      await database!.client.exec('ALTER TABLE registration_invitations ADD CONSTRAINT reject_test_redemption CHECK (used_at IS NULL)');
      try {
        await expect(kit.accounts.register({ ...input, invitationToken: token })).rejects.toThrow();
        expect(await kit.repository.findByUsername('alice')).toBeUndefined();
        expect(await kit.service.inspect(token)).toEqual({ expiresAt: 604801000 });
      } finally {
        await database!.client.exec('ALTER TABLE registration_invitations DROP CONSTRAINT reject_test_redemption');
      }
      expect((await kit.accounts.register({ ...input, invitationToken: token })).username).toBe('alice');
    });
  }

  it('lists newest first with stable pagination and rejects invalid ranges', async () => {
    const first = await kit.service.create(admin.id);
    kit.clock.time = 2000;
    const second = await kit.service.create(admin.id);
    expect(await kit.service.list({ offset: 0, limit: 1 })).toEqual({ invitations: [second.invitation], total: 2 });
    expect(await kit.service.list({ offset: 1, limit: 1 })).toEqual({ invitations: [first.invitation], total: 2 });
    await expect(kit.service.list({ offset: -1, limit: 1 })).rejects.toMatchObject({ code: 'invalid-configuration' });
    await expect(kit.service.list({ offset: 0, limit: 101 })).rejects.toMatchObject({ code: 'invalid-configuration' });
  });
});

it('persists invitation redemption across a PGlite close and reopen', async () => {
  // PGlite 在 Windows 沙箱重定向的系统临时目录中无法 reopen；用可写工作区真实路径。
  const dataDir = await mkdtemp(fileURLToPath(new URL('../.pglite-invitations-', import.meta.url)));
  let database = createPgliteDatabase({ dataDir });
  try {
    await migratePgliteDatabase(database.db);
    let repository = persistence.createPostgresAccountRepository(database.db);
    await repository.insert(admin);
    let kit = services(repository, persistence.createPostgresRegistrationInvitationRepository(database.db));
    const { token } = await kit.service.create(admin.id);
    await database.client.close();
    database = createPgliteDatabase({ dataDir });
    repository = persistence.createPostgresAccountRepository(database.db);
    kit = services(repository, persistence.createPostgresRegistrationInvitationRepository(database.db));
    expect(await kit.service.inspect(token)).toEqual({ expiresAt: 604801000 });
    await kit.accounts.register({ ...input, invitationToken: token });
    await database.client.close();
    database = createPgliteDatabase({ dataDir });
    repository = persistence.createPostgresAccountRepository(database.db);
    kit = services(repository, persistence.createPostgresRegistrationInvitationRepository(database.db));
    await expect(kit.service.inspect(token)).rejects.toMatchObject({ code: 'registration-invitation-invalid' });
    expect(await repository.findByUsername('alice')).toMatchObject({ role: 'user' });
  } finally {
    await database.client.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}, 30000);
