import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migration = (name: string) => readFile(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');

describe('0024 tutorial seen migration', () => {
  let client: PGlite;

  const apply = async (name: string): Promise<void> => {
    await client.exec((await migration(name)).replaceAll('--> statement-breakpoint', ''));
  };

  beforeAll(async () => {
    client = new PGlite();
    const journal = JSON.parse(await readFile(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as {
      entries: { idx: number; tag: string }[];
    };
    for (const { tag } of journal.entries.filter((entry) => entry.idx < 24)) await apply(tag);
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, password_hash, status, created_at) VALUES
      ('alice','alice','alice@example.com','爱丽丝','$argon2id$fixture','active',1000)`);
    const upgrade = journal.entries.find((entry) => entry.idx === 24);
    expect(upgrade).toBeDefined();
    await apply(upgrade!.tag);
  }, 60_000);

  afterAll(async () => { await client?.close(); });

  it('marks existing accounts unseen so each sees the tutorial once', async () => {
    const rows = await client.query<{ tutorial_seen: boolean }>(
      "SELECT tutorial_seen FROM accounts WHERE id = 'alice'",
    );
    expect(rows.rows).toEqual([{ tutorial_seen: false }]);
  });

  it('defaults new accounts to unseen and rejects NULL', async () => {
    await client.exec(`INSERT INTO accounts
      (id, username, email, display_name, password_hash, status, created_at)
      VALUES ('bob','bob','bob@example.com','鲍勃','$argon2id$fixture','active',1000)`);
    const rows = await client.query<{ tutorial_seen: boolean }>(
      "SELECT tutorial_seen FROM accounts WHERE id = 'bob'",
    );
    expect(rows.rows).toEqual([{ tutorial_seen: false }]);
    await expect(client.query(`INSERT INTO accounts
      (id, username, email, display_name, tutorial_seen, password_hash, status, created_at)
      VALUES ('carol','carol','carol@example.com','卡罗尔',NULL,'$argon2id$fixture','active',1000)`)).rejects.toThrow();
  });
});