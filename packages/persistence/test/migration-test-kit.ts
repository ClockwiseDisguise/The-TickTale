import type { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

export async function applyMigration(client: PGlite, name: string): Promise<void> {
  const sql = await readFile(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8');
  await client.exec(sql.replaceAll('--> statement-breakpoint', ''));
}

export async function migrateBefore(client: PGlite, index: number): Promise<void> {
  const journal = JSON.parse(await readFile(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')) as {
    entries: { idx: number; tag: string }[];
  };
  for (const entry of journal.entries) {
    if (entry.idx < index) await applyMigration(client, entry.tag);
  }
}
