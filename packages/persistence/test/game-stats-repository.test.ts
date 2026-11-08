import { createGameStatsService } from '@ticktale/accounts';
import type { GamePlayerResult, GameResult, GameStatsRepository } from '@ticktale/accounts';
import type { AccountId, Alignment, GameId, RoleId } from '@ticktale/core';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createInMemoryGameStatsRepository, createPostgresGameStatsRepository } from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

const player = (
  accountId: string, role: string, alignment: Alignment, won: boolean,
): GamePlayerResult => ({ accountId: accountId as AccountId, role: role as RoleId, alignment, won });

const game = (gameId: string, players: readonly GamePlayerResult[]): GameResult => ({
  gameId: gameId as GameId,
  winner: 'good',
  endedAt: 1_000,
  players,
});

const alice = 'account-1' as AccountId;
const bob = 'account-2' as AccountId;
const first = game('game-1', [
  player(alice, 'washerwoman', 'good', true),
  player(bob, 'imp', 'evil', false),
]);
const second = game('game-2', [
  player(alice, 'poisoner', 'evil', false),
  player(bob, 'librarian', 'good', true),
]);

async function expectAggregates(repository: GameStatsRepository) {
  await repository.record(first);
  await repository.record(second);
  // 同一局重复落库不改变身份与计数。
  await repository.record(game('game-1', [player(alice, 'imp', 'evil', false)]));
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
}

describe('in-memory game stats repository', () => {
  it('aggregates wins by alignment and role with idempotent game keys', async () => {
    await expectAggregates(createInMemoryGameStatsRepository());
  });
});

describe('PostgreSQL game stats repository', () => {
  let database: Awaited<ReturnType<typeof createPgliteTestDatabase>>;
  beforeAll(async () => { database = await createPgliteTestDatabase(); }, 30000);
  beforeEach(async () => { await database.client.exec('TRUNCATE TABLE account_game_results'); });
  afterAll(async () => { await database?.client.close(); });

  it('aggregates wins by alignment and role with idempotent game keys', async () => {
    await expectAggregates(createPostgresGameStatsRepository(database.db));
  });
});
