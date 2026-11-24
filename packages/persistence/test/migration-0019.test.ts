import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const IMAGE = 'data:image/png;base64,iVBORw0KGgo=';

describe('0019 bubble theme migration', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
  afterAll(async () => { await database?.client.close(); });

  it('creates the theme table and the nullable account reference', async () => {
    const columns = await database.client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'bubble_themes' ORDER BY column_name",
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'created_at', 'disabled_at', 'height', 'id', 'image', 'name', 'scale_bp',
      'slice_bottom', 'slice_left', 'slice_right', 'slice_top', 'text_color', 'updated_at', 'version', 'width',
    ]);
    const accountColumns = await database.client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'accounts' AND column_name = 'bubble_theme_id'",
    );
    expect(accountColumns.rows).toEqual([{ column_name: 'bubble_theme_id' }]);
  });

  it('clears the account reference when the selected theme is deleted', async () => {
    await database.client.exec(`
      INSERT INTO bubble_themes (id, name, image, version, width, height, slice_top, slice_right, slice_bottom, slice_left,
        scale_bp, text_color, created_at, updated_at, disabled_at)
        VALUES ('warm', '暖白', '${IMAGE}', '0123456789abcdef', 325, 150, 50, 62, 40, 112, 620, '#1f2933', 1000, 1000, NULL);
      INSERT INTO accounts (id, username, email, display_name, avatar, avatar_version, avatar_frame_id,
        bubble_theme_id, records_visibility, password_hash, status, role, created_at)
        VALUES ('alice', 'alice', 'alice@gmail.com', '爱丽丝', NULL, NULL, NULL, 'warm', 'public', 'hash', 'active', 'user', 1000);
    `);
    await database.client.exec("DELETE FROM bubble_themes WHERE id = 'warm'");
    const row = await database.client.query<{ bubble_theme_id: string | null }>(
      "SELECT bubble_theme_id FROM accounts WHERE id = 'alice'",
    );
    expect(row.rows).toEqual([{ bubble_theme_id: null }]);
  });

  it('rejects invalid account reference formats', async () => {
    await database.client.exec(`
      INSERT INTO bubble_themes (id, name, image, version, width, height, slice_top, slice_right, slice_bottom, slice_left,
        scale_bp, text_color, created_at, updated_at, disabled_at)
        VALUES ('warm-ref', '暖白', '${IMAGE}', '0123456789abcdef', 325, 150, 50, 62, 40, 112, 620, '#1f2933', 1000, 1000, NULL);
    `);
    await expect(database.client.exec(`
      INSERT INTO accounts (id, username, email, display_name, avatar, avatar_version, avatar_frame_id,
        bubble_theme_id, records_visibility, password_hash, status, role, created_at)
        VALUES ('bob', 'bob', 'bob@gmail.com', '鲍勃', NULL, NULL, NULL, 'bad id!', 'public', 'hash', 'active', 'user', 1000)
    `)).rejects.toThrow();
    await expect(database.client.exec(`
      INSERT INTO accounts (id, username, email, display_name, avatar, avatar_version, avatar_frame_id,
        bubble_theme_id, records_visibility, password_hash, status, role, created_at)
        VALUES ('carol', 'carol', 'carol@gmail.com', '卡罗', NULL, NULL, NULL, 'missing', 'public', 'hash', 'active', 'user', 1000)
    `)).rejects.toThrow();
  });
});