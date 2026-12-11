import type { AdmissionPluginState, AdmissionPluginStateRepository } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createInMemoryAdmissionPluginStateRepository, createPostgresAdmissionPluginStateRepository,
} from '../src/index.js';
import { createPgliteDatabase, migratePgliteDatabase } from '../src/pglite.js';
import { createPgliteTestDatabase, migratePgliteTestDatabase } from '../src/testing/index.js';

const admin = 'admin-1' as AccountId;
const other = 'admin-2' as AccountId;

/** 列表顺序不是契约，按 id 归并后比较才能同时锁住「一行不多」与各行的字段。 */
const byPluginId = (rows: readonly AdmissionPluginState[]) =>
  Object.fromEntries(rows.map((row) => [row.pluginId, row]));

function sharedCases(name: string, create: () => AdmissionPluginStateRepository): void {
  describe(name, () => {
    it('lists nothing until an administrator acts', async () => {
      expect(await create().list()).toEqual([]);
    });

    it('records a disable and clears it on re-enable without leaving a second row', async () => {
      const repository = create();
      expect(await repository.set('invitation-code', false, admin, 1_000))
        .toEqual({ pluginId: 'invitation-code', disabledAt: 1_000, updatedAt: 1_000, updatedBy: admin });

      expect(await repository.set('invitation-code', true, other, 2_000))
        .toEqual({ pluginId: 'invitation-code', disabledAt: null, updatedAt: 2_000, updatedBy: other });
      expect(await repository.list())
        .toEqual([{ pluginId: 'invitation-code', disabledAt: null, updatedAt: 2_000, updatedBy: other }]);
    });

    it('keeps a single row when the same state is set repeatedly', async () => {
      const repository = create();
      await repository.set('open', false, admin, 1_000);
      await repository.set('open', false, other, 1_500);
      expect(await repository.set('open', false, admin, 2_000))
        .toEqual({ pluginId: 'open', disabledAt: 2_000, updatedAt: 2_000, updatedBy: admin });
      expect(await repository.list()).toHaveLength(1);
    });

    it('tracks every plugin independently', async () => {
      const repository = create();
      await repository.set('invitation-code', false, admin, 1_000);
      await repository.set('open', false, other, 2_000);
      await repository.set('ustc-qq-proof', true, admin, 3_000);
      expect(await repository.list()).toHaveLength(3);
      expect(byPluginId(await repository.list())).toEqual({
        'invitation-code': { pluginId: 'invitation-code', disabledAt: 1_000, updatedAt: 1_000, updatedBy: admin },
        'open': { pluginId: 'open', disabledAt: 2_000, updatedAt: 2_000, updatedBy: other },
        'ustc-qq-proof': { pluginId: 'ustc-qq-proof', disabledAt: null, updatedAt: 3_000, updatedBy: admin },
      });

      await repository.set('open', true, admin, 4_000);
      expect(await repository.list()).toHaveLength(3);
      expect(byPluginId(await repository.list())).toEqual({
        'invitation-code': { pluginId: 'invitation-code', disabledAt: 1_000, updatedAt: 1_000, updatedBy: admin },
        'open': { pluginId: 'open', disabledAt: null, updatedAt: 4_000, updatedBy: admin },
        'ustc-qq-proof': { pluginId: 'ustc-qq-proof', disabledAt: null, updatedAt: 3_000, updatedBy: admin },
      });
    });
  });
}

describe('admission plugin state repository', () => {
  describe('in-memory adapter', () => {
    sharedCases('shared behaviour', () => createInMemoryAdmissionPluginStateRepository());

    it('rejects malformed plugin ids and unsafe timestamps on writes', async () => {
      const repository = createInMemoryAdmissionPluginStateRepository();
      for (const pluginId of ['Invitation-Code', 'a', '-invite']) {
        await expect(repository.set(pluginId, false, admin, 1_000)).rejects.toThrow();
      }
      // enabled = true 只写 updated_at，但两个时间列共用同一条边界，因此两种开关都必须拒绝越界值。
      for (const enabled of [true, false]) {
        for (const now of [-1, 1.5, 9_007_199_254_740_992]) {
          await expect(repository.set('invitation-code', enabled, admin, now)).rejects.toThrow();
        }
      }
      // 被拒绝的写入不能留下半行状态。
      expect(await repository.list()).toEqual([]);
    });
  });

  describe('PostgreSQL adapter', () => {
    let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
    beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
    beforeEach(async () => { await database.client.exec('TRUNCATE TABLE admission_plugin_states'); });
    afterAll(async () => { await database?.client.close(); });

    sharedCases('shared behaviour', () => createPostgresAdmissionPluginStateRepository(database.db));

    it('rejects malformed plugin ids and unsafe timestamps on direct writes', async () => {
      const insert = (pluginId: string, disabledAt: number | null, updatedAt: number, updatedBy: string | null) =>
        database.client.query(
          'INSERT INTO admission_plugin_states (plugin_id, disabled_at, updated_at, updated_by) VALUES ($1,$2,$3,$4)',
          [pluginId, disabledAt, updatedAt, updatedBy],
        );
      const invalid: readonly (readonly [string, number | null, number])[] = [
        ['Invitation-Code', null, 1_000], ['a', null, 1_000], ['-invite', null, 1_000],
        ['invitation-code', -1, 1_000], ['invitation-code', 9_007_199_254_740_992, 1_000],
        ['invitation-code', null, -1], ['invitation-code', null, 9_007_199_254_740_992],
      ];
      for (const [pluginId, disabledAt, updatedAt] of invalid) {
        await expect(insert(pluginId, disabledAt, updatedAt, 'ghost')).rejects.toMatchObject({ code: '23514' });
      }

      // updated_by 只作审计：不设外键，账号不存在也能写入，行内允许为空。
      await insert('invitation-code', null, 1_000, 'ghost');
      await insert('open', 2_000, 2_000, null);
      expect(byPluginId(await createPostgresAdmissionPluginStateRepository(database.db).list())).toEqual({
        'invitation-code': { pluginId: 'invitation-code', disabledAt: null, updatedAt: 1_000, updatedBy: 'ghost' },
        'open': { pluginId: 'open', disabledAt: 2_000, updatedAt: 2_000, updatedBy: null },
      });
    });

    it('applies the migration again on the same instance', async () => {
      const repository = createPostgresAdmissionPluginStateRepository(database.db);
      await repository.set('invitation-code', false, admin, 1_000);
      await migratePgliteTestDatabase(database.db);
      expect(await repository.list())
        .toEqual([{ pluginId: 'invitation-code', disabledAt: 1_000, updatedAt: 1_000, updatedBy: admin }]);
    });
  });

  describe('PGlite data directory', () => {
    const dirs: string[] = [];
    afterEach(async () => {
      await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
    });

    it('keeps states across restarts when a data directory is set', async () => {
      const dataDir = await mkdtemp(join(tmpdir(), 'ticktale-admission-'));
      dirs.push(dataDir);

      const first = createPgliteDatabase({ dataDir });
      try {
        await migratePgliteDatabase(first.db);
        await createPostgresAdmissionPluginStateRepository(first.db).set('open', false, admin, 1_000);
      } finally {
        await first.client.close();
      }

      const second = createPgliteDatabase({ dataDir });
      try {
        await migratePgliteDatabase(second.db);
        expect(await createPostgresAdmissionPluginStateRepository(second.db).list())
          .toEqual([{ pluginId: 'open', disabledAt: 1_000, updatedAt: 1_000, updatedBy: admin }]);
      } finally {
        await second.client.close();
      }
    }, 30_000);
  });
});
