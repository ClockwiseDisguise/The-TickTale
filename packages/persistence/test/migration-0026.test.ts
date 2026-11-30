import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { createPostgresAiPresetRepository } from '../src/index.js';
import { createPgliteDatabase } from '../src/pglite.js';

const migration = (name: string) => readFile(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');

it('keeps historical presets undeclared and permits normal capability queries after upgrading', async () => {
  const { client, db } = createPgliteDatabase();
  try {
    const journal = JSON.parse(await readFile(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as {
      entries: { idx: number; tag: string }[];
    };
    for (const { tag } of journal.entries.filter(entry => entry.idx < 26)) await client.exec(await migration(tag));
    await client.exec(`INSERT INTO ai_presets
      (id, name, base_url, revision, created_at, updated_at, disabled_at) VALUES
      ('official', 'Official', 'https://api.deepseek.com/v1', 3, 1000, 2000, NULL),
      ('proxy', 'Proxy', 'https://proxy.example.com/v1', 5, 1500, 2500, 2500)`);

    for (const { tag } of journal.entries.filter(entry => entry.idx === 26)) await client.exec(await migration(tag));
    const columns = await client.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'ai_presets' AND column_name = 'capabilities'",
    );
    expect(columns.rows).toEqual([{ column_name: 'capabilities' }]);

    const historical = await client.query(
      'SELECT id, name, base_url, revision::int, created_at::int, updated_at::int, disabled_at::int, capabilities FROM ai_presets ORDER BY id',
    );
    expect(historical.rows).toEqual([
      { id: 'official', name: 'Official', base_url: 'https://api.deepseek.com/v1', revision: 3,
        created_at: 1000, updated_at: 2000, disabled_at: null, capabilities: null },
      { id: 'proxy', name: 'Proxy', base_url: 'https://proxy.example.com/v1', revision: 5,
        created_at: 1500, updated_at: 2500, disabled_at: 2500, capabilities: null },
    ]);

    const repository = createPostgresAiPresetRepository(db);
    expect(await repository.list(false)).toEqual([{
      id: 'official', name: 'Official', baseUrl: 'https://api.deepseek.com/v1', revision: 3,
      createdAt: 1000, updatedAt: 2000, disabledAt: null,
    }]);
    expect(await repository.find('proxy')).not.toHaveProperty('capabilities');

    const configured = {
      id: 'configured', name: 'Configured', baseUrl: 'https://other.example.com/v1', revision: 1,
      createdAt: 3000, updatedAt: 3000, disabledAt: null,
      capabilities: { thinking: true, reasoningEfforts: ['max'] as 'max'[], maxOutputTokens: 32768 },
    };
    await repository.insert(configured);
    expect(await repository.find('configured')).toEqual(configured);
    await repository.update({
      ...configured, updatedAt: 4000, capabilities: { thinking: false, reasoningEfforts: [] },
    });
    expect(await repository.find('configured')).toMatchObject({
      revision: 1, capabilities: { thinking: false, reasoningEfforts: [] },
    });
  } finally {
    await client.close();
  }
}, 30_000);
