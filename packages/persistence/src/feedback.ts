import type { AccountId } from '@ticktale/core';
import { and, asc, desc, getTableColumns, eq, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from './postgres/schema/index.js';
import { accounts, feedback as posts, feedbackBans as bans, feedbackLikes as likes } from './postgres/schema/index.js';

type ListKey = { createdAt: number; id: string; likes: number };
type ListOptions = {
  mine: boolean; admin: boolean; offset?: number;
  before?: ListKey | undefined;
  kind?: Post['kind'] | undefined;
  status?: Post['status'] | undefined;
  sort?: 'newest' | 'oldest' | 'likes' | undefined;
};
type Post = typeof posts.$inferSelect;
type Author = { userId: string; displayName: string };
type Item = Post & Author & { likes: number; liked: boolean };
type Result = 'ok' | 'missing' | 'full' | 'blocked' | 'forbidden';
type Actor = { id: string; admin: boolean };
export interface FeedbackStore {
  list(user: string, options: ListOptions): Promise<{
    pageSize: number; items: Item[]; pending: number; blocked: boolean; bans: Author[]; more: boolean;
  }>;
  add(post: Post & Author): Promise<Result>;
  mark(id: string, status: Post['status']): Promise<Result>;
  edit(id: string, actor: Actor, fields: Pick<Post, 'kind' | 'content'>): Promise<Result>;
  remove(id: string, actor: Actor): Promise<Result>;
  like(id: string, user: string, liked: boolean): Promise<'missing' | { liked: boolean; likes: number }>;
  block(user: string, blocked: boolean): Promise<Result>;
}

export const feedbackLimit = 3;
const pageSize = 15;
const openStatuses: Post['status'][] = ['pending', 'working', 'needsInfo'];
const open = (status: Post['status']) => openStatuses.includes(status);

export function createMemoryFeedback(): FeedbackStore {
  const rows = new Map<string, Post & Author>();
  const votes = new Map<string, Set<string>>();
  const blocked = new Map<string, string>();
  const pending = (user: string) => [...rows.values()].filter(p => p.userId === user && open(p.status)).length;
  return {
    async list(user, { before, mine, admin, offset = 0, kind, status, sort }) {
      const compare = (a: ListKey, b: ListKey) => {
        if (sort === 'likes' && a.likes !== b.likes) return b.likes - a.likes;
        const order = a.createdAt - b.createdAt || (a.id < b.id ? -1 : Number(a.id > b.id));
        return sort === 'oldest' ? order : -order;
      };
      const page = [...rows.values()]
        .filter(p => (!mine || p.userId === user) && (!kind || p.kind === kind) && (!status || p.status === status))
        .map(p => ({ ...p, likes: votes.get(p.id)!.size, liked: votes.get(p.id)!.has(user) }))
        .filter(p => !before || compare(p, before) > 0)
        .sort(compare)
        .slice(offset, offset + pageSize + 1);
      return {
        pageSize, items: page.slice(0, pageSize),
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
    async edit(id, actor, { kind, content }) {
      const post = rows.get(id);
      if (!post) return 'missing';
      if (!actor.admin && post.userId !== actor.id) return 'forbidden';
      if (!actor.admin && blocked.has(actor.id)) return 'blocked';
      Object.assign(post, { kind, content });
      return 'ok';
    },
    async remove(id, actor) {
      const post = rows.get(id);
      if (!post) return 'missing';
      if (!actor.admin && post.userId !== actor.id) return 'forbidden';
      votes.delete(id);
      rows.delete(id);
      return 'ok';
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
    and(eq(posts.userId, user), inArray(posts.status, openStatuses)));
  const blocked = (conn: typeof db, user: string) => conn.$count(bans, eq(bans.userId, user));
  // 新增、重新打开和禁发按作者串行，避免并发请求同时占用最后一个名额。
  const lock = (conn: typeof db, user: string) => conn.select({ id: accounts.id }).from(accounts)
    .where(eq(accounts.id, user as AccountId)).for('update');
  return {
    async list(user, { before, mine, admin, offset = 0, kind, status, sort }) {
      const count = db.$count(likes, eq(likes.feedbackId, posts.id));
      const direction = sort === 'oldest' ? asc : desc;
      const order = [direction(posts.createdAt), direction(posts.id)];
      if (sort === 'likes') order.unshift(desc(count));
      let after;
      if (before) {
        after = sort === 'likes'
          ? sql`(${count}, ${posts.createdAt}, ${posts.id}) < (${before.likes}, ${before.createdAt}, ${before.id})`
          : sort === 'oldest'
            ? sql`(${posts.createdAt}, ${posts.id}) > (${before.createdAt}, ${before.id})`
            : sql`(${posts.createdAt}, ${posts.id}) < (${before.createdAt}, ${before.id})`;
      }
      const pageQuery = db.select({
        ...getTableColumns(posts), displayName: accounts.displayName, likes: count,
        liked: sql<boolean>`exists (select 1 from ${likes} where ${likes.feedbackId} = ${posts.id} and ${likes.userId} = ${user})`,
      }).from(posts).innerJoin(accounts, eq(accounts.id, posts.userId))
        .where(and(mine ? eq(posts.userId, user) : undefined, kind ? eq(posts.kind, kind) : undefined,
          status ? eq(posts.status, status) : undefined, after))
        .orderBy(...order).limit(pageSize + 1).offset(offset);
      const [page, pendingCount, blockedCount, bannedUsers] = await Promise.all([
        pageQuery, pending(db, user), blocked(db, user),
        admin ? db.select({ userId: bans.userId, displayName: accounts.displayName })
          .from(bans).innerJoin(accounts, eq(accounts.id, bans.userId)) : [],
      ]);
      return {
        pageSize, items: page.slice(0, pageSize), more: page.length > pageSize,
        pending: pendingCount, blocked: blockedCount > 0, bans: bannedUsers,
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
    edit(id, actor, { kind, content }) {
      return db.transaction<Result>(async tx => {
        const [post] = await tx.select().from(posts).where(eq(posts.id, id)).for('update');
        if (!post) return 'missing';
        if (!actor.admin) {
          if (post.userId !== actor.id) return 'forbidden';
          await lock(tx, actor.id);
          if (await blocked(tx, actor.id)) return 'blocked';
        }
        await tx.update(posts).set({ kind, content }).where(eq(posts.id, id));
        return 'ok';
      });
    },
    remove(id, actor) {
      return db.transaction<Result>(async tx => {
        const [post] = await tx.select().from(posts).where(eq(posts.id, id)).for('update');
        if (!post) return 'missing';
        if (!actor.admin && post.userId !== actor.id) return 'forbidden';
        await tx.delete(posts).where(eq(posts.id, id));
        return 'ok';
      });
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
