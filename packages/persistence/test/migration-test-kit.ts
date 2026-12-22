import type { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

type Entry = { idx: number; tag: string };

// 同一套件只共享只读的迁移清单和 SQL，数据库及其数据由每个场景单独管理。
const journal = readFile(new URL('../migrations/meta/_journal.json', import.meta.url), 'utf8')
  .then(text => (JSON.parse(text) as { entries: readonly Entry[] }).entries);
const statements = new Map<string, Promise<string>>();

function readSql(tag: string): Promise<string> {
  let sql = statements.get(tag);
  if (!sql) {
    sql = readFile(new URL(`../migrations/${tag}.sql`, import.meta.url), 'utf8')
      .then(text => text.replaceAll('--> statement-breakpoint', ''));
    statements.set(tag, sql);
  }
  return sql;
}

export async function applyMigration(client: PGlite, migration: string | number): Promise<void> {
  const tag = typeof migration === 'string' ? migration : (await journal).find(entry => entry.idx === migration)?.tag;
  if (!tag) throw new Error(`迁移清单缺少版本 ${migration}`);
  await client.exec(await readSql(tag));
}

async function replay(client: PGlite, entries: readonly Entry[]): Promise<void> {
  const sql = await Promise.all(entries.map(entry => readSql(entry.tag)));
  // 保留每个版本的执行边界和原始顺序。
  for (const statement of sql) await client.exec(statement);
}

export async function migrateBefore(client: PGlite, index: number): Promise<void> {
  await replay(client, (await journal).filter(entry => entry.idx < index));
}

export async function migrateAfter(client: PGlite, index: number): Promise<void> {
  await replay(client, (await journal).filter(entry => entry.idx > index));
}
