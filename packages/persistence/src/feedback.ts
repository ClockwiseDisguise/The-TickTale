import type { AccountId } from '@ticktale/core';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from './postgres/schema/index.js';
import { accounts, feedback as posts, feedbackBans as bans, feedbackLikes as likes } from './postgres/schema/index.js';

type Cursor = { createdAt: number; id: string };
type Post = typeof posts.$inferSelect;
type Author = { userId: string; displayName: string };
type Item = Post & Author & { likes: number; liked: boolean };
type Result = 'ok' | 'missing' | 'full' | 'blocked';
export interface FeedbackStore {
  list(user: string, before: Cursor | undefined, mine: boolean, admin: boolean, legacyOffset?: number): Promise<{
    pageSize: number; items: Item[]; pending: number; blocked: boolean; bans: Author[]; more: boolean;
  }>;
  add(post: Post & Author): Promise<Result>;
  mark(id: string, status: Post['status']): Promise<Result>;
  remove(id: string): Promise<Result>;
  like(id: string, user: string, liked: boolean): Promise<'missing' | { liked: boolean; likes: number }>;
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
    async list(user, before, mine, admin, legacyOffset = 0) {
      const page = [...rows.values()]
        .filter(p => (!mine || p.userId === user) && (!before || p.createdAt < before.createdAt ||
          (p.createdAt === before.createdAt && p.id < before.id)))
        .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
        .slice(legacyOffset, legacyOffset + pageSize + 1);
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
      return { liked, likes: set.size };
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
    async list(user, before, mine, admin, legacyOffset = 0) {
      // 先按时间索引截取一页，再按点赞表的复合主键查询每条反馈。
      const window = db.select().from(posts).where(and(
        mine ? eq(posts.userId, user) : undefined,
        before ? sql`(${posts.createdAt}, ${posts.id}) < (${before.createdAt}, ${before.id})` : undefined,
      )).orderBy(desc(posts.createdAt), desc(posts.id)).limit(pageSize + 1).offset(legacyOffset).as('recent');
      const page = await db.select({
        id: window.id, userId: window.userId, createdAt: window.createdAt,
        status: window.status, kind: window.kind, content: window.content, displayName: accounts.displayName,
        likes: db.$count(likes, eq(likes.feedbackId, window.id)),
        liked: sql<boolean>`exists (select 1 from ${likes} where ${likes.feedbackId} = ${window.id} and ${likes.userId} = ${user})`,
      }).from(window).innerJoin(accounts, eq(accounts.id, window.userId))
        .orderBy(desc(window.createdAt), desc(window.id));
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
      return db.transaction<'missing' | { liked: boolean; likes: number }>(async tx => {
        if (!(await tx.select({ id: posts.id }).from(posts).where(eq(posts.id, id)).for('key share')).length) return 'missing';
        if (liked) await tx.insert(likes).values({ feedbackId: id, userId }).onConflictDoNothing();
        else await tx.delete(likes).where(and(eq(likes.feedbackId, id), eq(likes.userId, userId)));
        return { liked, likes: await tx.$count(likes, eq(likes.feedbackId, id)) };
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
