import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { applyMigration, migrateBefore } from './migration-test-kit.js';

describe('0015 AI preset disable/delete migration', () => {
  it('preserves active, archived and invalidated preset data when upgrading an existing 0014 database', async () => {
    const legacy = new PGlite();
    try {
      await migrateBefore(legacy, 15);
      await legacy.query(
        `INSERT INTO ai_presets (id, name, base_url, revision, created_at, updated_at, archived_at, invalidated_at) VALUES
          ('active','Active','http://127.0.0.1:11434/v1',3,500,1500,NULL,NULL),
          ('kept','Kept','https://api.example.com/v1',1,1000,1000,2000,NULL),
          ('dead','Dead','https://dead.example.com/v1',1,1000,1000,2000,3000)`,
      );
      await applyMigration(legacy, '0015_deep_magneto');
      const rows = await legacy.query(
        'SELECT id, name, base_url, revision::int, created_at::int, updated_at::int, disabled_at::int FROM ai_presets ORDER BY id',
      );
      expect(rows.rows).toEqual([
        { id: 'active', name: 'Active', base_url: 'http://127.0.0.1:11434/v1', revision: 3, created_at: 500, updated_at: 1500, disabled_at: null },
        { id: 'dead', name: 'Dead', base_url: 'https://dead.example.com/v1', revision: 1, created_at: 1000, updated_at: 1000, disabled_at: 2000 },
        { id: 'kept', name: 'Kept', base_url: 'https://api.example.com/v1', revision: 1, created_at: 1000, updated_at: 1000, disabled_at: 2000 },
      ]);
    } finally {
      await legacy.close();
    }
  }, 30_000);
});
