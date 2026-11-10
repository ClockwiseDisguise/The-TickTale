import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { AccountId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { createPgliteDatabase, migratePgliteDatabase } from '../src/pglite.js';
import { createPostgresAccountRepository, createPostgresInvitationCodeRepository, createPostgresRegistrationInvitationRepository } from '../src/index.js';
import { createRegistrationInvitationService } from '@ticktale/accounts';

it('upgrades an existing 0011 database while preserving accounts and invitation codes', async () => {
  const directory = await mkdtemp(fileURLToPath(new URL('../.pglite-migrations-', import.meta.url)));
  const source = fileURLToPath(new URL('../migrations/', import.meta.url));
  const database = createPgliteDatabase();
  try {
    const journal = JSON.parse(await readFile(join(source, 'meta/_journal.json'), 'utf8'));
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= 11);
    expect(journal.entries.at(-1).tag).toBe('0011_workable_midnight');
    await mkdir(join(directory, 'meta'));
    await writeFile(join(directory, 'meta/_journal.json'), JSON.stringify(journal));
    await Promise.all(journal.entries.map((entry: { tag: string }) => cp(join(source, `${entry.tag}.sql`), join(directory, `${entry.tag}.sql`))));
    await migrate(database.db, { migrationsFolder: directory });
    const accounts = createPostgresAccountRepository(database.db);
    await accounts.insert({
      id: 'legacy-admin' as AccountId, username: 'legacyadmin', email: 'legacyadmin@qq.com', displayName: '管理员',
      avatar: null, avatarVersion: null, recordsVisibility: 'public', passwordHash: 'fixture',
      status: 'active', role: 'admin', createdAt: 1000,
    });
    const codes = createPostgresInvitationCodeRepository(database.db);
    // 升级前按当时的列写入，不能用已包含后续迁移列的当前仓库。
    await database.client.exec("INSERT INTO invitation_codes (id,code,kind,max_uses,used_count,created_by,created_at) VALUES ('legacy-code','ABCDEFGHJK','usage',3,1,'legacy-admin',1000)");
    expect((await database.client.query('SELECT to_regclass(\'public.registration_invitations\') AS name')).rows).toEqual([{ name: null }]);

    await migratePgliteDatabase(database.db);
    expect(await accounts.findById('legacy-admin' as AccountId)).toMatchObject({ username: 'legacyadmin', role: 'admin' });
    expect((await codes.list({ offset: 0, limit: 20 })).invitations).toMatchObject([{ id: 'legacy-code', usedCount: 1, maxUses: 3 }]);
    const links = createRegistrationInvitationService({ accounts, repository: createPostgresRegistrationInvitationRepository(database.db), now: () => 2000 });
    const created = await links.create('legacy-admin' as AccountId);
    expect(await links.inspect(created.token)).toEqual({ expiresAt: 604802000 });
    await migratePgliteDatabase(database.db);
    expect((await links.list({ offset: 0, limit: 20 })).total).toBe(1);
    expect((await codes.list({ offset: 0, limit: 20 })).invitations.find(row => row.id === 'legacy-code')?.usedCount).toBe(1);
  } finally {
    await database.client.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);
