import { and, desc, eq } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from './postgres/schema/index.js';
import { noticeRevisions as table } from './postgres/schema/notices.js';

type Entry = Pick<typeof table.$inferInsert, 'id' | 'revision' | 'releaseVersion' | 'document'>;
type Result = 'saved' | 'conflict' | 'duplicate-version';
/** 文档由服务层按公告类型校验。存储只负责当前修订、历史与已发布版本号的唯一性。 */
export interface NoticeStore {
  current(): Promise<unknown[]>;
  history(id: string): Promise<unknown[]>;
  append(entry: Entry): Promise<Result>;
}

export function createMemoryNotices(): NoticeStore {
  const revisions = new Map<string, Entry[]>();
  const current = () => [...revisions.values()].map(rows => rows[0]!);
  return {
    async current() { return current().map(row => structuredClone(row.document)); },
    async history(id) { return (revisions.get(id) ?? []).map(row => structuredClone(row.document)); },
    async append(entry) {
      const rows = revisions.get(entry.id) ?? [];
      if (rows.length + 1 !== entry.revision) return 'conflict';
      if (entry.releaseVersion && current().some(other => other.id !== entry.id && other.releaseVersion === entry.releaseVersion))
        return 'duplicate-version';
      rows.unshift(structuredClone(entry));
      revisions.set(entry.id, rows);
      return 'saved';
    },
  };
}

class DuplicateVersion extends Error {}

export function createPostgresNotices<TResult extends PgQueryResultHKT>(db: PgDatabase<TResult, typeof schema>): NoticeStore {
  const fields = { document: table.document };
  return {
    async current() {
      return (await db.select(fields).from(table).where(eq(table.current, true))).map(row => row.document);
    },
    async history(id) {
      return (await db.select(fields).from(table).where(eq(table.id, id)).orderBy(desc(table.revision))).map(row => row.document);
    },
    async append(entry) {
      try {
        return await db.transaction<Result>(async tx => {
          if (entry.revision > 1) {
            const previous = await tx.update(table).set({ current: false }).where(and(
              eq(table.id, entry.id), eq(table.current, true), eq(table.revision, entry.revision - 1),
            )).returning({ id: table.id });
            if (!previous.length) return 'conflict';
          }
          // 撞上另一条日志的版本号时必须回滚，保留上一修订的可见性。
          const saved = await tx.insert(table).values({ ...entry, current: true }).onConflictDoNothing().returning({ id: table.id });
          if (!saved.length) throw new DuplicateVersion();
          return 'saved';
        });
      } catch (error) {
        if (error instanceof DuplicateVersion) return 'duplicate-version';
        throw error;
      }
    },
  };
}
