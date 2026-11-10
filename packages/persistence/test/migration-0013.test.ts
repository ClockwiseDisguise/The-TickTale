import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { createHash } from 'node:crypto';
import { createRegistrationInvitationService } from '@ticktale/accounts';
import { expect, it } from 'vitest';
import { createPgliteDatabase, migratePgliteDatabase } from '../src/pglite.js';
import { createPostgresAccountRepository, createPostgresInvitationCodeRepository, createPostgresRegistrationInvitationRepository } from '../src/index.js';
const registrationInvitationHash = (token: string) => createHash('sha256').update(token).digest('hex');

it('moves all single-use links into the unified invitation table without losing states or issued links', async () => {
  const directory = await mkdtemp(fileURLToPath(new URL('../.pglite-unify-', import.meta.url)));
  const source = fileURLToPath(new URL('../migrations/', import.meta.url));
  const database = createPgliteDatabase();
  try {
    const journal = JSON.parse(await readFile(join(source, 'meta/_journal.json'), 'utf8'));
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= 12);
    await mkdir(join(directory, 'meta'));
    await writeFile(join(directory, 'meta/_journal.json'), JSON.stringify(journal));
    await Promise.all(journal.entries.map((entry: { tag: string }) => cp(join(source, `${entry.tag}.sql`), join(directory, `${entry.tag}.sql`))));
    await migrate(database.db, { migrationsFolder: directory });
    await database.client.exec("INSERT INTO invitation_codes (id,code,kind,max_uses,used_count,created_by,created_at) VALUES ('active','ABCDEFGHJK','usage',3,0,'admin',1000)");
    const states = ['active', 'used', 'revoked', 'expired', 'redeemable'];
    for (let index = 0; index < states.length; index++) {
      const state = states[index]!;
      await database.client.query('INSERT INTO registration_invitations (id,token_hash,created_by,created_at,expires_at,used_at,used_by,revoked_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [state, registrationInvitationHash(String.fromCharCode(65 + index).repeat(43)), 'admin', 1000, state === 'expired' ? 2000 : 10000, state === 'used' ? 1500 : null, state === 'used' ? 'guest' : null, state === 'revoked' ? 1500 : null]);
    }
    await migratePgliteDatabase(database.db);
    expect((await database.client.query("SELECT to_regclass('public.registration_invitations') AS name")).rows).toEqual([{ name: null }]);
    const codes = createPostgresInvitationCodeRepository(database.db);
    const page = await codes.list({ offset: 0, limit: 20 });
    expect(page.total).toBe(6);
    expect(new Set(page.invitations.map(row => row.id)).size).toBe(6);
    const links = page.invitations.filter(row => row.code === null);
    expect(links).toHaveLength(5);
    expect(links.every(row => row.kind === 'usage' && row.maxUses === 1 && row.createdBy === 'admin' && row.createdAt === 1000)).toBe(true);
    expect(links.find(row => row.usedBy === 'guest')).toMatchObject({ usedAt: 1500, usedCount: 1, expiresAt: 10000 });
    expect(links.find(row => row.revokedAt === 1500)?.usedCount).toBe(0);
    expect(JSON.stringify(page)).not.toContain('tokenHash');
    expect(JSON.stringify(page)).not.toContain(registrationInvitationHash('A'.repeat(43)));
    const repository = createPostgresRegistrationInvitationRepository(database.db);
    const service = createRegistrationInvitationService({ accounts: createPostgresAccountRepository(database.db), repository, now: () => 3000 });
    expect(await service.inspect('A'.repeat(43))).toEqual({ expiresAt: 10000 });
    for (const token of ['B', 'C', 'D']) await expect(service.inspect(token.repeat(43))).rejects.toMatchObject({ code: 'registration-invitation-invalid' });
    const active = (await repository.findByTokenHash(registrationInvitationHash('A'.repeat(43))))!;
    await codes.revoke(links.find(row => row.id.startsWith('registration:active:'))!.id, 3000);
    expect((await repository.findByTokenHash(active.tokenHash))?.revokedAt).toBe(3000);
    const guest = { id: 'after-migration', username: 'migratedguest', email: 'migratedguest@qq.com', displayName: '新旅人', avatar: null, avatarVersion: null, passwordHash: 'fixture', status: 'active', role: 'user', recordsVisibility: 'public', createdAt: 3000 } as const;
    const migratedGuest = { ...guest, id: guest.id as import('@ticktale/core').AccountId };
    expect(await repository.redeem(registrationInvitationHash('E'.repeat(43)), migratedGuest, 3000)).toBe('inserted');
    expect(await repository.redeem(registrationInvitationHash('E'.repeat(43)), migratedGuest, 3000)).toBe('invitation-invalid');
    expect((await codes.list({ offset: 0, limit: 20 })).invitations.find(row => row.usedBy === guest.id)).toMatchObject({ usedCount: 1, usedAt: 3000 });
    await migratePgliteDatabase(database.db);
    expect((await codes.list({ offset: 0, limit: 20 })).total).toBe(6);
  } finally {
    await database.client.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);
