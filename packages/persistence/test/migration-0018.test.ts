import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const IMAGE = 'data:image/png;base64,iVBORw0KGgo=';

describe('0018 avatar frame migration', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
  afterAll(async () => { await database?.client.close(); });

  it('creates the frame table and clears account references when a frame is deleted', async () => {
    const columns = await database.client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'avatar_frames' ORDER BY column_name",
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'created_at', 'disabled_at', 'id', 'image', 'name', 'updated_at', 'version',
    ]);
    const accountColumns = await database.client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'accounts' AND column_name = 'avatar_frame_id'",
    );
    expect(accountColumns.rows).toEqual([{ column_name: 'avatar_frame_id' }]);

    await database.client.exec(`
      INSERT INTO avatar_frames (id, name, image, version, created_at, updated_at, disabled_at)
        VALUES ('golden', '金边', '${IMAGE}', '0123456789abcdef', 1000, 1000, NULL);
      INSERT INTO accounts (id, username, email, display_name, avatar, avatar_version, avatar_frame_id,
        records_visibility, password_hash, status, role, created_at)
        VALUES ('alice', 'alice', 'alice@gmail.com', '爱丽丝', NULL, NULL, 'golden', 'public', 'hash', 'active', 'user', 1000);
    `);
    await database.client.exec("DELETE FROM avatar_frames WHERE id = 'golden'");
    const row = await database.client.query<{ avatar_frame_id: string | null }>(
      "SELECT avatar_frame_id FROM accounts WHERE id = 'alice'",
    );
    expect(row.rows).toEqual([{ avatar_frame_id: null }]);
  });

  it('still enforces frame and reference format checks', async () => {
    const insertFrame = (id: string) => database.client.exec(`
      INSERT INTO avatar_frames (id, name, image, version, created_at, updated_at, disabled_at)
        VALUES ('${id}', '金边', '${IMAGE}', '0123456789abcdef', 1000, 1000, NULL)
    `);
    await expect(insertFrame('bad id')).rejects.toThrow();
    await expect(database.client.exec(`
      INSERT INTO accounts (id, username, email, display_name, avatar, avatar_version, avatar_frame_id,
        records_visibility, password_hash, status, role, created_at)
        VALUES ('bob', 'bob', 'bob@gmail.com', '鲍勃', NULL, NULL, 'bad id!', 'public', 'hash', 'active', 'user', 1000)
    `)).rejects.toThrow();
  });
});
