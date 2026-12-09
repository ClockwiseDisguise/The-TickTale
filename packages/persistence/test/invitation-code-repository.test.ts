import type { AccountId } from '@ticktale/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPostgresInvitationCodeRepository } from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

describe('PostgreSQL invitation code repository', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
  beforeEach(async () => { await database.client.exec('TRUNCATE TABLE invitation_codes'); });
  afterAll(async () => { await database?.client.close(); });

  it('atomically consumes at most the configured number of uses', async () => {
    const repository = createPostgresInvitationCodeRepository(database.db);
    expect(await repository.insert({
      id: 'invitation-1', code: 'ABCDEFGHJK', kind: 'usage', maxUses: 3, usedCount: 0,
      expiresAt: null, createdBy: 'admin-1' as AccountId, createdAt: 1_000, revokedAt: null,
    })).toBe(true);
    expect(await repository.insert({
      id: 'invitation-2', code: 'ABCDEFGHJK', kind: 'permanent', maxUses: null, usedCount: 0,
      expiresAt: null, createdBy: 'admin-1' as AccountId, createdAt: 1_000, revokedAt: null,
    })).toBe(false);

    const results = await Promise.all(
      Array.from({ length: 10 }, () => repository.consume('ABCDEFGHJK', 1_000)),
    );
    expect(results.filter(Boolean)).toHaveLength(3);
    expect((await repository.list({ offset: 0, limit: 10 })).invitations[0]?.usedCount).toBe(3);
    expect(await repository.consume('ABCDEFGHJK', 1_000)).toBeUndefined();
  });

  it('rejects expired and revoked codes and rolls back released uses', async () => {
    const repository = createPostgresInvitationCodeRepository(database.db);
    await repository.insert({
      id: 'timed', code: 'ABCDEFGHJK', kind: 'time', maxUses: null, usedCount: 0,
      expiresAt: 2_000, createdBy: 'admin-1' as AccountId, createdAt: 1_000, revokedAt: null,
    });
    await repository.insert({
      id: 'usage', code: 'BCDEFGHJKM', kind: 'usage', maxUses: 2, usedCount: 0,
      expiresAt: null, createdBy: 'admin-1' as AccountId, createdAt: 1_000, revokedAt: null,
    });

    expect(await repository.consume('ABCDEFGHJK', 2_000)).toBeUndefined();
    expect((await repository.consume('ABCDEFGHJK', 1_999))?.usedCount).toBe(1);

    expect((await repository.consume('BCDEFGHJKM', 1_000))?.usedCount).toBe(1);
    await repository.release('BCDEFGHJKM');
    expect((await repository.consume('BCDEFGHJKM', 1_000))?.usedCount).toBe(1);

    expect((await repository.revoke('usage', 3_000))?.revokedAt).toBe(3_000);
    expect(await repository.consume('BCDEFGHJKM', 3_001)).toBeUndefined();
    expect((await repository.revoke('usage', 4_000))?.revokedAt).toBe(3_000);
    expect(await repository.revoke('missing', 4_000)).toBeUndefined();
  });

  it('enforces kind, counter and code constraints on direct database writes', async () => {
    const base: { kind: string; maxUses: number | null; usedCount: number; expiresAt: number | null; code: string } = {
      kind: 'usage', maxUses: 2, usedCount: 0, expiresAt: null, code: 'ABCDEFGHJK',
    };
    const insert = (change: Partial<typeof base>) => {
      const row = { ...base, ...change };
      return database.client.query(
        'INSERT INTO invitation_codes (id, code, kind, max_uses, used_count, expires_at, created_by, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        ['invalid', row.code, row.kind, row.maxUses, row.usedCount, row.expiresAt, 'admin', 1000],
      );
    };
    for (const change of [
      { maxUses: null }, { maxUses: 0 },
      { kind: 'time', maxUses: null }, { kind: 'time', expiresAt: 2000 },
      { kind: 'permanent' }, { kind: 'permanent', maxUses: null, expiresAt: 2000 },
      { kind: 'forever', maxUses: null }, { usedCount: 3 }, { usedCount: -1 },
      { code: 'ABCDEFGH0K' }, { code: 'ABCDEFGHI' },
    ]) await expect(insert(change)).rejects.toMatchObject({ code: '23514' });

    const repository = createPostgresInvitationCodeRepository(database.db);
    expect(await repository.insert({
      id: 'permanent', code: 'CDEFGHJKMN', kind: 'permanent', maxUses: null, usedCount: 0,
      expiresAt: null, createdBy: 'admin' as AccountId, createdAt: 1000, revokedAt: null,
    })).toBe(true);
    expect((await repository.consume('CDEFGHJKMN', 2000))?.usedCount).toBe(1);
  });

  it('keeps a deadline on a single-use code and preserves its usage audit', async () => {
    const repository = createPostgresInvitationCodeRepository(database.db);
    const base = { kind: 'usage' as const, maxUses: 1, expiresAt: 2_000,
      createdBy: 'admin-1' as AccountId, createdAt: 1_000, revokedAt: null };
    expect(await repository.insert({ ...base, id: 'bounded', code: 'ABCDEFGHJK', usedCount: 0 })).toBe(true);
    expect(await repository.consume('ABCDEFGHJK', 2_000)).toBeUndefined();
    expect((await repository.consume('ABCDEFGHJK', 1_999))?.usedCount).toBe(1);
    expect(await repository.consume('ABCDEFGHJK', 1_999)).toBeUndefined();
    expect(await repository.insert({ ...base, id: 'audited', code: 'BCDEFGHJKM', usedCount: 1,
      usedAt: 1_500, usedBy: 'guest-1' as AccountId })).toBe(true);
    expect((await repository.list({ offset: 0, limit: 10 })).invitations.find(row => row.id === 'audited'))
      .toMatchObject({ code: 'BCDEFGHJKM', usedAt: 1_500, usedBy: 'guest-1', usedCount: 1, expiresAt: 2_000 });
    expect(await repository.consume('BCDEFGHJKM', 1_999)).toBeUndefined();
  });
});
