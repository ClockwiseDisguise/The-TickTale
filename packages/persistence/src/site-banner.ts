import type { AccountId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './postgres/schema/index.js';

type Banner = { content: string; updatedAt: number };
export interface SiteBannerStore {
  read(): Promise<Banner>;
  update(content: string, updatedBy: AccountId): Promise<Banner>;
}

const empty = { content: '', updatedAt: 0 };

export function createMemorySiteBanner(now: () => number): SiteBannerStore {
  let current = empty;
  return {
    async read() { return current; },
    async update(content) {
      if (current.content !== content) current = { content, updatedAt: Math.max(now(), current.updatedAt + 1) };
      return current;
    },
  };
}

export function createPostgresSiteBanner<TResult extends PgQueryResultHKT>(
  db: PgDatabase<TResult, typeof schema>, now: () => number,
): SiteBannerStore {
  const table = schema.siteBanner;
  const fields = { content: table.content, updatedAt: table.updatedAt };
  async function read() {
    const [row] = await db.select(fields).from(table).limit(1);
    return row ?? empty;
  }
  return {
    read,
    async update(content, updatedBy) {
      const updatedAt = Math.max(1, now());
      const [row] = await db.insert(table).values({ id: 'default', content, updatedAt, updatedBy })
        .onConflictDoUpdate({
          target: table.id,
          set: { content, updatedBy, updatedAt: sql`greatest(${table.updatedAt} + 1, ${updatedAt})` },
          setWhere: sql`${table.content} <> ${content}`,
        }).returning(fields);
      return row ?? read();
    },
  };
}
