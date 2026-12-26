import type {
  CreateFriendRequestResult, CreateFriendshipResult, FriendRepository,
  FriendRequest, FriendRequestLimits, Friendship, FriendshipView,
} from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { and, desc, eq, inArray, or, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index.js';

const pairOf = (left: AccountId, right: AccountId): readonly [AccountId, AccountId] =>
  left < right ? [left, right] : [right, left];

/**
 * 好友仓库的 PostgreSQL 实现。上限与“接受申请 + 建立关系”都在事务内完成，
 * 并对涉及的两个账号取事务级 advisory lock；唯一约束仍是判重的最终防线。
 */
export function createPostgresFriendRepository<TResult extends PgQueryResultHKT>(
  database: PgDatabase<TResult, typeof schema>,
): FriendRepository {
  const friendshipTable = schema.friendships;
  const requestTable = schema.friendRequests;

  const friendshipPair = (left: AccountId, right: AccountId) => {
    const [low, high] = pairOf(left, right);
    return and(eq(friendshipTable.accountLow, low), eq(friendshipTable.accountHigh, high));
  };
  const toRequest = (row: typeof requestTable.$inferSelect): FriendRequest => ({
    id: row.id, fromId: row.fromId, toId: row.toId, message: row.message, createdAt: row.createdAt,
  });
  const toFriendship = (row: typeof friendshipTable.$inferSelect): Friendship => ({
    accountId: row.accountLow, friendId: row.accountHigh, createdAt: row.createdAt,
  });
  const toView = (row: typeof friendshipTable.$inferSelect, viewerId: AccountId): FriendshipView => ({
    ...toFriendship(row),
    remark: row.accountLow === viewerId ? row.remarkLow : row.remarkHigh,
  });

  async function lockPair(tx: typeof database, low: AccountId, high: AccountId) {
    for (const id of [low, high]) await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${id}))`);
  }

  async function createLocked(tx: typeof database, low: AccountId, high: AccountId, createdAt: number, limit: number):
  Promise<CreateFriendshipResult> {
    const existing = await tx.select({ createdAt: friendshipTable.createdAt }).from(friendshipTable)
      .where(and(eq(friendshipTable.accountLow, low), eq(friendshipTable.accountHigh, high))).limit(1);
    if (existing.length) return 'exists';
    for (const id of [low, high]) {
      const counts = await tx.select({ value: sql<number>`count(*)::int` }).from(friendshipTable)
        .where(or(eq(friendshipTable.accountLow, id), eq(friendshipTable.accountHigh, id)));
      if ((counts[0]?.value ?? 0) >= limit) return 'limit-reached';
    }
    const inserted = await tx.insert(friendshipTable)
      .values({ accountLow: low, accountHigh: high, createdAt })
      .onConflictDoNothing().returning({ accountLow: friendshipTable.accountLow });
    return inserted.length ? 'created' : 'exists';
  }

  return {
    async listFriends(accountId) {
      const rows = await database.select().from(friendshipTable)
        .where(or(eq(friendshipTable.accountLow, accountId), eq(friendshipTable.accountHigh, accountId)))
        .orderBy(desc(friendshipTable.createdAt));
      return rows.map((row) => toView(row, accountId));
    },
    async countFriends(accountId) {
      const rows = await database.select({ value: sql<number>`count(*)::int` }).from(friendshipTable)
        .where(or(eq(friendshipTable.accountLow, accountId), eq(friendshipTable.accountHigh, accountId)));
      return rows[0]?.value ?? 0;
    },
    async findFriendship(left, right) {
      const rows = await database.select().from(friendshipTable).where(friendshipPair(left, right)).limit(1);
      return rows[0] && toFriendship(rows[0]);
    },
    async createFriendship(left, right, createdAt, limit): Promise<CreateFriendshipResult> {
      const [low, high] = pairOf(left, right);
      return database.transaction(async (tx) => {
        await lockPair(tx, low, high);
        return createLocked(tx, low, high, createdAt, limit);
      });
    },
    async deleteFriendship(left, right) {
      const rows = await database.delete(friendshipTable).where(friendshipPair(left, right)).returning({ createdAt: friendshipTable.createdAt });
      return rows.length > 0;
    },
    async setRemark(ownerId, friendId, remark) {
      const [low] = pairOf(ownerId, friendId);
      const rows = await database.update(friendshipTable)
        .set(ownerId === low ? { remarkLow: remark } : { remarkHigh: remark })
        .where(friendshipPair(ownerId, friendId)).returning({ accountLow: friendshipTable.accountLow });
      return rows.length > 0;
    },

    async relations(accountId, otherIds) {
      const result = new Map<AccountId, 'friend' | 'incoming' | 'outgoing'>();
      if (otherIds.length === 0) return result;
      const friendships = await database.select({ low: friendshipTable.accountLow, high: friendshipTable.accountHigh })
        .from(friendshipTable).where(or(
          and(eq(friendshipTable.accountLow, accountId), inArray(friendshipTable.accountHigh, otherIds)),
          and(eq(friendshipTable.accountHigh, accountId), inArray(friendshipTable.accountLow, otherIds)),
        ));
      for (const row of friendships) result.set(row.low === accountId ? row.high : row.low, 'friend');
      const requests = await database.select({ fromId: requestTable.fromId, toId: requestTable.toId })
        .from(requestTable).where(or(
          and(eq(requestTable.fromId, accountId), inArray(requestTable.toId, otherIds)),
          and(eq(requestTable.toId, accountId), inArray(requestTable.fromId, otherIds)),
        ));
      for (const row of requests) {
        const otherId = row.fromId === accountId ? row.toId : row.fromId;
        if (!result.has(otherId)) result.set(otherId, row.fromId === accountId ? 'outgoing' : 'incoming');
      }
      return result;
    },

    async listIncoming(accountId) {
      const rows = await database.select().from(requestTable)
        .where(eq(requestTable.toId, accountId)).orderBy(desc(requestTable.createdAt));
      return rows.map(toRequest);
    },
    async listOutgoing(accountId) {
      const rows = await database.select().from(requestTable)
        .where(eq(requestTable.fromId, accountId)).orderBy(desc(requestTable.createdAt));
      return rows.map(toRequest);
    },
    async deleteRequestsFor(accountId) {
      const rows = await database.delete(requestTable)
        .where(or(eq(requestTable.fromId, accountId), eq(requestTable.toId, accountId)))
        .returning({ id: requestTable.id });
      return rows.length;
    },
    async findRequest(id) {
      const rows = await database.select().from(requestTable).where(eq(requestTable.id, id)).limit(1);
      return rows[0] && toRequest(rows[0]);
    },
    async createRequest(request, limits: FriendRequestLimits): Promise<CreateFriendRequestResult> {
      const [low, high] = pairOf(request.fromId, request.toId);
      return database.transaction(async (tx) => {
        await lockPair(tx, low, high);
        const existingFriendship = await tx.select({ createdAt: friendshipTable.createdAt }).from(friendshipTable)
          .where(and(eq(friendshipTable.accountLow, low), eq(friendshipTable.accountHigh, high))).limit(1);
        if (existingFriendship.length) return 'already-friends';
        const existingRequest = await tx.select({ id: requestTable.id }).from(requestTable)
          .where(and(eq(requestTable.accountLow, low), eq(requestTable.accountHigh, high))).limit(1);
        if (existingRequest.length) return 'exists';
        const outgoing = await tx.select({ value: sql<number>`count(*)::int` }).from(requestTable)
          .where(eq(requestTable.fromId, request.fromId));
        if ((outgoing[0]?.value ?? 0) >= limits.outgoing) return 'outgoing-limit-reached';
        const incoming = await tx.select({ value: sql<number>`count(*)::int` }).from(requestTable)
          .where(eq(requestTable.toId, request.toId));
        if ((incoming[0]?.value ?? 0) >= limits.incoming) return 'incoming-limit-reached';
        const inserted = await tx.insert(requestTable).values({
          id: request.id, accountLow: low, accountHigh: high,
          fromId: request.fromId, toId: request.toId, message: request.message, createdAt: request.createdAt,
        }).onConflictDoNothing().returning({ id: requestTable.id });
        if (inserted.length) return 'created';
        const probe = await tx.select({ id: requestTable.id }).from(requestTable)
          .where(and(eq(requestTable.accountLow, low), eq(requestTable.accountHigh, high))).limit(1);
        if (probe.length) return 'exists';
        throw new Error('friend request id collision');
      });
    },
    async acceptRequest(requestId, toId, at, limit) {
      return database.transaction(async tx => {
        const match = and(eq(requestTable.id, requestId), eq(requestTable.toId, toId));
        // 首次查询只用于确定锁顺序，锁定后再次核验申请方向及归属。
        const [hint] = await tx.select({ fromId: requestTable.fromId }).from(requestTable).where(match);
        if (!hint) return { status: 'not-found' as const };
        const [low, high] = pairOf(hint.fromId, toId);
        await lockPair(tx, low, high);
        const accounts = await tx.select().from(schema.accounts).where(inArray(schema.accounts.id, [low, high]))
          .orderBy(schema.accounts.id).for('update');
        const requester = accounts.find(a => a.id === hint.fromId);
        if (requester?.status !== 'active' || accounts.find(a => a.id === toId)?.status !== 'active') {
          return { status: 'account-not-found' as const };
        }
        const owned = and(match, eq(requestTable.fromId, hint.fromId));
        const [pending] = await tx.select().from(requestTable).where(owned).for('update');
        if (!pending) return { status: 'not-found' as const };
        const status = await createLocked(tx, low, high, at, limit);
        if (status === 'limit-reached') return { status };
        const consumed = await tx.delete(requestTable).where(owned).returning({ id: requestTable.id });
        if (consumed.length !== 1) throw new Error('friend request consumption failed');
        return status === 'created' ? { status, requester } : { status };
      });
    },
    async declineRequest(requestId, acceptorId) {
      const rows = await database.delete(requestTable)
        .where(and(eq(requestTable.id, requestId), eq(requestTable.toId, acceptorId))).returning();
      return rows[0] && toRequest(rows[0]);
    },
    async cancelRequest(requestId, requesterId) {
      const rows = await database.delete(requestTable)
        .where(and(eq(requestTable.id, requestId), eq(requestTable.fromId, requesterId))).returning();
      return rows[0] && toRequest(rows[0]);
    },
  };
}
