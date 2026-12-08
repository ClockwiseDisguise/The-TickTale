import { expect, it } from 'vitest';
import type { AccountId, GameId } from '@ticktale/core';
import type { GameStatsRepository } from '@ticktale/accounts';
import { createInMemoryGameStatsRepository, createPostgresGameStatsRepository } from '../src/index.js';
import { createPgliteTestDatabase } from '../src/testing/index.js';

async function check(repository: GameStatsRepository) {
  const winner = 'personal-winner' as AccountId;
  const loser = 'personal-loser' as AccountId;
  const gameId = 'personal-verdict-reviewed' as GameId;
  await repository.record({ gameId, winner: 'good', endedAt: 1000, journal: [], players: [
    { accountId: winner, seat: 1, displayName: '个人赢家', role: 'politician', alignment: 'evil', won: true, alive: false },
    { accountId: loser, seat: 2, displayName: '个人输家', role: 'hermit', alignment: 'good', won: false, alive: true },
  ] });
  expect((await repository.summary(winner)).total).toEqual({ games: 1, wins: 1 });
  expect((await repository.summary(loser)).total).toEqual({ games: 1, wins: 0 });
  expect((await repository.detail(winner, gameId))?.players.find(p => p.seat === 1)).toMatchObject({ alignment: 'evil', won: true });
  expect((await repository.detail(loser, gameId))?.players.find(p => p.seat === 2)).toMatchObject({ alignment: 'good', won: false });
}

it('keeps personal results in memory history and statistics without deriving them again from the team winner', async () => {
  await check(createInMemoryGameStatsRepository());
});

it('keeps personal results in PostgreSQL history and statistics without deriving them again from the team winner', async () => {
  const database = await createPgliteTestDatabase();
  try { await check(createPostgresGameStatsRepository(database.db)); }
  finally { await database.client.close(); }
}, 30_000);
