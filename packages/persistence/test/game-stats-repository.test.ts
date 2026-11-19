import { AccountError, createGameStatsService } from '@ticktale/accounts';
import type { GamePlayerResult, GameResult, GameStatsRepository } from '@ticktale/accounts';
import type { AccountId, Alignment, GameId, RoleId } from '@ticktale/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryGameStatsRepository, createPostgresGameStatsRepository } from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const player = (
  accountId: string, role: string, alignment: Alignment, won: boolean,
  { seat = 1, displayName = accountId, alive = true }: { seat?: number; displayName?: string; alive?: boolean } = {},
): GamePlayerResult => ({
  accountId: accountId as AccountId, seat, displayName, role: role as RoleId, alignment, won, alive,
});

const game = (gameId: string, endedAt: number, players: readonly GamePlayerResult[]): GameResult => ({
  gameId: gameId as GameId,
  winner: 'good',
  endedAt,
  players,
});

const alice = 'account-1' as AccountId;
const bob = 'account-2' as AccountId;
const first = game('game-1', 1_001, [
  player(alice, 'washerwoman', 'good', true, { seat: 1, displayName: '爱丽丝' }),
  player(bob, 'imp', 'evil', false, { seat: 2, displayName: '鲍勃', alive: false }),
]);
const second = game('game-2', 1_002, [
  player(alice, 'poisoner', 'evil', false, { seat: 1, displayName: '爱丽丝' }),
  player(bob, 'librarian', 'good', true, { seat: 2, displayName: '鲍勃' }),
]);

async function expectAggregates(repository: GameStatsRepository) {
  await repository.record(first);
  await repository.record(second);
  // 同一局重复落库不改变身份、计数或引用。
  await repository.record(game('game-1', 1_001, [player(alice, 'imp', 'evil', false)]));
  const stats = createGameStatsService(repository);
  expect((await stats.getStats(alice))).toEqual({
    total: { games: 2, wins: 1 },
    byAlignment: {
      good: { games: 1, wins: 1 },
      evil: { games: 1, wins: 0 },
    },
    byRole: [
      { role: 'poisoner', games: 1, wins: 0 },
      { role: 'washerwoman', games: 1, wins: 1 },
    ],
  });
  expect((await stats.getStats('missing' as AccountId))).toEqual({
    total: { games: 0, wins: 0 },
    byAlignment: {
      good: { games: 0, wins: 0 },
      evil: { games: 0, wins: 0 },
    },
    byRole: [],
  });
  // 详情按座位返回终局快照；重复落库不覆盖第一次的人员与存活状态。
  expect(await stats.getDetail(alice, 'game-1' as GameId)).toEqual({
    gameId: 'game-1',
    winner: 'good',
    endedAt: 1_001,
    players: [
      { seat: 1, displayName: '爱丽丝', role: 'washerwoman', alignment: 'good', won: true, alive: true },
      { seat: 2, displayName: '鲍勃', role: 'imp', alignment: 'evil', won: false, alive: false },
    ],
  });
  await expect(stats.getDetail('missing' as AccountId, 'game-1' as GameId))
    .rejects.toMatchObject({ code: 'game-record-not-found' } satisfies Partial<AccountError>);
  await expect(stats.getDetail(alice, 'missing' as GameId))
    .rejects.toMatchObject({ code: 'game-record-not-found' } satisfies Partial<AccountError>);
}

/** 记录 21 局；账号的第一局应滑出最近窗口，但累计统计不回退。 */
async function expectWindow(repository: GameStatsRepository) {
  for (let index = 1; index <= 21; index += 1) {
    await repository.record(game(`recent-${index}`, 2_000 + index, [
      player(alice, 'washerwoman', 'good', index % 2 === 1),
    ]));
  }
  const history = await repository.history(alice);
  expect(history.recent).toHaveLength(20);
  expect(history.recent[0]!.gameId).toBe('recent-21');
  expect(history.recent.some(entry => entry.gameId === 'recent-1')).toBe(false);
  expect(history.favorites).toEqual([]);
  const stats = createGameStatsService(repository);
  expect((await stats.getStats(alice)).total).toEqual({ games: 21, wins: 11 });
  // 引用滑出窗口后详情不可读，仍在窗口内的对局保留完整快照。
  expect(await repository.detail(alice, 'recent-1' as GameId)).toBeUndefined();
  expect(await repository.detail(alice, 'recent-21' as GameId)).toMatchObject({
    players: [{ seat: 1, displayName: alice, role: 'washerwoman' }],
  });
}

/** 收藏的旧局可以落在最近窗口之外；取消收藏后立即按窗口回收。 */
async function expectFavorites(repository: GameStatsRepository) {
  await repository.record(game('kept', 1_001, [player(alice, 'imp', 'evil', true)]));
  expect(await repository.setFavorite(alice, 'kept' as GameId, true)).toBe('updated');
  expect(await repository.setFavorite(alice, 'kept' as GameId, true)).toBe('unchanged');
  for (let index = 1; index <= 20; index += 1) {
    await repository.record(game(`fresh-${index}`, 2_000 + index, [
      player(alice, 'washerwoman', 'good', false),
    ]));
  }
  const kept = await repository.history(alice);
  expect(kept.recent).toHaveLength(20);
  expect(kept.recent.some(entry => entry.gameId === 'kept')).toBe(false);
  expect(kept.favorites.map(entry => entry.gameId)).toEqual(['kept']);

  expect(await repository.setFavorite(alice, 'kept' as GameId, false)).toBe('updated');
  const gone = await repository.history(alice);
  expect(gone.favorites).toEqual([]);
  expect(await repository.setFavorite(alice, 'kept' as GameId, true)).toBe('not-found');
  expect(await repository.setFavorite(alice, 'missing' as GameId, true)).toBe('not-found');
}

/** 收藏上限 20；满额后拒绝新的收藏，服务层映射为稳定错误码。 */
async function expectFavoriteLimit(repository: GameStatsRepository) {
  for (let index = 1; index <= 20; index += 1) {
    await repository.record(game(`favorite-${index}`, 1_000 + index, [
      player(alice, 'washerwoman', 'good', true),
    ]));
    expect(await repository.setFavorite(alice, `favorite-${index}` as GameId, true)).toBe('updated');
  }
  await repository.record(game('overflow', 2_000, [player(alice, 'washerwoman', 'good', true)]));
  expect(await repository.setFavorite(alice, 'overflow' as GameId, true)).toBe('limit-reached');
  const stats = createGameStatsService(repository);
  await expect(stats.setFavorite(alice, 'overflow' as GameId, true))
    .rejects.toMatchObject({ code: 'favorite-limit-reached' } satisfies Partial<AccountError>);
  expect((await repository.history(alice)).favorites).toHaveLength(20);
}

describe('in-memory game stats repository', () => {
  it('aggregates wins by alignment and role with idempotent game keys', async () => {
    await expectAggregates(createInMemoryGameStatsRepository());
  });

  it('keeps the latest 20 references while cumulative stats keep growing', async () => {
    await expectWindow(createInMemoryGameStatsRepository());
  });

  it('keeps favorites outside the recent window and releases them on unfavorite', async () => {
    await expectFavorites(createInMemoryGameStatsRepository());
  });

  it('rejects the 21st favorite', async () => {
    await expectFavoriteLimit(createInMemoryGameStatsRepository());
  });
});

describe('PostgreSQL game stats repository', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30_000);
  beforeEach(async () => {
    await database.client.exec('TRUNCATE TABLE game_participants, account_game_results, game_records, account_stats, account_role_stats');
  });
  afterAll(async () => { await database?.client.close(); });

  const countRecords = async (gameId: string): Promise<number> => {
    const result = await database.client.query<{ count: number }>(
      'SELECT count(*)::int AS count FROM game_records WHERE game_id = $1', [gameId],
    );
    return result.rows[0]!.count;
  };

  it('aggregates wins by alignment and role with idempotent game keys', async () => {
    await expectAggregates(createPostgresGameStatsRepository(database.db));
  });

  it('keeps the latest 20 references while cumulative stats keep growing', async () => {
    await expectWindow(createPostgresGameStatsRepository(database.db));
  });

  it('keeps favorites outside the recent window and releases them on unfavorite', async () => {
    await expectFavorites(createPostgresGameStatsRepository(database.db));
  });

  it('rejects the 21st favorite', async () => {
    await expectFavoriteLimit(createPostgresGameStatsRepository(database.db));
  });

  it('keeps the favorite cap when two toggles race at the limit', async () => {
    const repository = createPostgresGameStatsRepository(database.db);
    for (let index = 1; index <= 19; index += 1) {
      await repository.record(game(`race-${index}`, 1_000 + index, [
        player(alice, 'washerwoman', 'good', true),
      ]));
      expect(await repository.setFavorite(alice, `race-${index}` as GameId, true)).toBe('updated');
    }
    await repository.record(game('race-a', 2_100, [player(alice, 'washerwoman', 'good', true)]));
    await repository.record(game('race-b', 2_101, [player(alice, 'washerwoman', 'good', true)]));
    // PGlite 的事务是全局串行的，这里断言“同一账号的收藏切换只能有一条越过上限”的契约；
    // 真实多连接竞态由 setFavorite 内的行锁保证。
    const results = await Promise.all([
      repository.setFavorite(alice, 'race-a' as GameId, true),
      repository.setFavorite(alice, 'race-b' as GameId, true),
    ]);
    expect([...results].sort()).toEqual(['limit-reached', 'updated']);
    expect((await repository.history(alice)).favorites).toHaveLength(20);
  });

  it('deletes a shared game record only after its last reference is pruned', async () => {
    const repository = createPostgresGameStatsRepository(database.db);
    await repository.record(first);
    expect(await countRecords('game-1')).toBe(1);

    // Alice 的引用先被窗口挤出，Bob 仍持有同一局。
    for (let index = 1; index <= 20; index += 1) {
      await repository.record(game(`alice-${index}`, 2_000 + index, [
        player(alice, 'washerwoman', 'good', true),
      ]));
    }
    expect(await countRecords('game-1')).toBe(1);
    // Alice 的引用被裁掉后名单仍完整：详情由共享快照提供，不依赖她的引用。
    expect(await repository.detail(bob, 'game-1' as GameId)).toMatchObject({
      players: [
        { seat: 1, displayName: '爱丽丝' },
        { seat: 2, displayName: '鲍勃' },
      ],
    });
    expect(await repository.detail(alice, 'game-1' as GameId)).toBeUndefined();

    // Bob 的引用也被挤出后，共享记录与参与者快照一起删除。
    for (let index = 1; index <= 20; index += 1) {
      await repository.record(game(`bob-${index}`, 3_000 + index, [
        player(bob, 'washerwoman', 'good', true),
      ]));
    }
    expect(await countRecords('game-1')).toBe(0);
    expect(await repository.detail(bob, 'game-1' as GameId)).toBeUndefined();
  });

  it('keeps a shared game record while any account still favorites it', async () => {
    const repository = createPostgresGameStatsRepository(database.db);
    await repository.record(first);
    expect(await repository.setFavorite(alice, 'game-1' as GameId, true)).toBe('updated');
    for (let index = 1; index <= 20; index += 1) {
      await repository.record(game(`alice-${index}`, 2_000 + index, [player(alice, 'washerwoman', 'good', true)]));
      await repository.record(game(`bob-${index}`, 2_000 + index, [player(bob, 'washerwoman', 'good', true)]));
    }
    expect(await countRecords('game-1')).toBe(1);
    expect(await repository.setFavorite(alice, 'game-1' as GameId, false)).toBe('updated');
    expect(await countRecords('game-1')).toBe(0);
  });
});
