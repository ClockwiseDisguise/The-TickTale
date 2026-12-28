import type { AccountId } from '@ticktale/core';
import { and, count, desc, eq, getTableColumns, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from './postgres/schema/index.js';
import { accounts, feedback as posts, feedbackBans as bans, feedbackLikes as likes } from './postgres/schema/index.js';

type Post = typeof posts.$inferSelect;
type Author = { userId: string; displayName: string };
type Item = Post & Author & { likes: number; liked: boolean };
type Result = 'ok' | 'missing' | 'full' | 'blocked';
export interface FeedbackStore {
  list(user: string, offset: number, mine: boolean, admin: boolean): Promise<{
    pageSize: number; items: Item[]; pending: number; blocked: boolean; bans: Author[]; more: boolean;
  }>;
  add(post: Post & Author): Promise<Result>;
  mark(id: string, status: Post['status']): Promise<Result>;
  remove(id: string): Promise<Result>;
  like(id: string, user: string, liked: boolean): Promise<Result>;
  block(user: string, blocked: boolean): Promise<Result>;
}

export const feedbackLimit = 3;
const pageSize = 15;
const open = (status: Post['status']) => status === 'pending' || status === 'working';

export function createMemoryFeedback(): FeedbackStore {
  const rows = new Map<string, Post & Author>();
  const votes = new Map<string, Set<string>>();
  const blocked = new Map<string, string>();
  const pending = (user: string) => [...rows.values()].filter(p => p.userId === user && open(p.status)).length;
  return {
    async list(user, offset, mine, admin) {
      const page = [...rows.values()].reverse().filter(p => !mine || p.userId === user).slice(offset, offset + pageSize + 1);
      return {
        pageSize, items: page.slice(0, pageSize).map(p => ({ ...p, likes: votes.get(p.id)!.size, liked: votes.get(p.id)!.has(user) })),
        more: page.length > pageSize, pending: pending(user), blocked: blocked.has(user),
        bans: admin ? [...blocked].map(([userId, displayName]) => ({ userId, displayName })) : [],
      };
    },
    async add(post) {
      if (blocked.has(post.userId)) return 'blocked';
      if (pending(post.userId) >= feedbackLimit) return 'full';
      rows.set(post.id, { ...post });
      votes.set(post.id, new Set());
      return 'ok';
    },
    async mark(id, status) {
      const post = rows.get(id);
      if (!post) return 'missing';
      if (!open(post.status) && open(status) && pending(post.userId) >= feedbackLimit) return 'full';
      post.status = status;
      return 'ok';
    },
    async remove(id) {
      votes.delete(id);
      return rows.delete(id) ? 'ok' : 'missing';
    },
    async like(id, user, liked) {
      const set = votes.get(id);
      if (!set) return 'missing';
      if (liked) set.add(user);
      else set.delete(user);
      return 'ok';
    },
    async block(user, value) {
      if (value) {
        const post = [...rows.values()].find(p => p.userId === user);
        if (!post) return 'missing';
        blocked.set(user, post.displayName);
      } else blocked.delete(user);
      return 'ok';
    },
  };
}

export function createPostgresFeedback<T extends PgQueryResultHKT>(db: PgDatabase<T, typeof schema>): FeedbackStore {
  const pending = (conn: typeof db, user: string) => conn.$count(posts,
    and(eq(posts.userId, user), inArray(posts.status, ['pending', 'working'])));
  const blocked = (conn: typeof db, user: string) => conn.$count(bans, eq(bans.userId, user));
  // 新增、重新打开和禁发按作者串行，避免并发请求同时占用最后一个名额。
  const lock = (conn: typeof db, user: string) => conn.select({ id: accounts.id }).from(accounts)
    .where(eq(accounts.id, user as AccountId)).for('update');
  return {
    async list(user, offset, mine, admin) {
      const page = await db.select({
        ...getTableColumns(posts), displayName: accounts.displayName, likes: count(likes.userId),
        liked: sql<boolean>`coalesce(bool_or(${likes.userId} = ${user}), false)`,
      }).from(posts).innerJoin(accounts, eq(accounts.id, posts.userId))
        .leftJoin(likes, eq(likes.feedbackId, posts.id)).where(mine ? eq(posts.userId, user) : undefined)
        .groupBy(posts.id, accounts.displayName).orderBy(desc(posts.createdAt), desc(posts.id)).offset(offset).limit(pageSize + 1);
      return {
        pageSize, items: page.slice(0, pageSize), more: page.length > pageSize,
        pending: await pending(db, user), blocked: !!await blocked(db, user),
        bans: admin ? await db.select({ userId: bans.userId, displayName: accounts.displayName })
          .from(bans).innerJoin(accounts, eq(accounts.id, bans.userId)) : [],
      };
    },
    add({ displayName: _name, ...post }) {
      return db.transaction<Result>(async tx => {
        await lock(tx, post.userId);
        if (await blocked(tx, post.userId)) return 'blocked';
        if (await pending(tx, post.userId) >= feedbackLimit) return 'full';
        await tx.insert(posts).values(post);
        return 'ok';
      });
    },
    mark(id, status) {
      return db.transaction<Result>(async tx => {
        const [post] = await tx.select().from(posts).where(eq(posts.id, id)).for('update');
        if (!post) return 'missing';
        if (!open(post.status) && open(status)) {
          await lock(tx, post.userId);
          if (await pending(tx, post.userId) >= feedbackLimit) return 'full';
        }
        await tx.update(posts).set({ status }).where(eq(posts.id, id));
        return 'ok';
      });
    },
    async remove(id) {
      return (await db.delete(posts).where(eq(posts.id, id)).returning()).length ? 'ok' : 'missing';
    },
    like(id, userId, liked) {
      return db.transaction<Result>(async tx => {
        if (!(await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).for('key share')).length) return 'missing';
        if (liked) await tx.insert(likes).values({ feedbackId: id, userId }).onConflictDoNothing();
        else await tx.delete(likes).where(and(eq(likes.feedbackId, id), eq(likes.userId, userId)));
        return 'ok';
      });
    },
    block(userId, value) {
      return db.transaction<Result>(async tx => {
        if (!(await lock(tx, userId)).length) return 'missing';
        if (value) await tx.insert(bans).values({ userId }).onConflictDoNothing();
        else await tx.delete(bans).where(eq(bans.userId, userId));
        return 'ok';
      });
    },
  };
}
