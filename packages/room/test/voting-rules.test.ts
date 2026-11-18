import { type GameId, type RoomId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { createGameSession, type GameSession } from '../src/index.js';
import { nominateForTest } from './day-test-helpers.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

const storyteller = { kind: 'storyteller' } as const;
const roles = ['washerwoman', 'librarian', 'investigator', 'monk', 'chef', 'poisoner', 'imp'];

async function setup() {
  const registry = createTestRegistry();
  registry.register({ id: 'chef', team: 'townsfolk', hooks: {} });
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'voting-rules' as GameId,
    registry, random: createTestRandom(), now: () => 1000 });
  await game.start({ gameId: game.gameId, script: { roles, minPlayers: 7, maxPlayers: 7 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  await nextDay(game);
  return game;
}

async function nextDay(game: GameSession) {
  await game.dispatch({ type: 'enterNight' }, storyteller);
  await game.dispatch({ type: 'enterDay' }, storyteller);
  await game.dispatch({ type: 'nominations' }, storyteller);
}

async function startVote(game: GameSession, nominator: number, nominee: number) {
  await nominateForTest(game, { type: 'nominate', nominee }, { kind: 'player', seat: nominator });
  const operation = game.dispatch({ type: 'startVote' }, storyteller);
  await expect.poll(() => game.snapshot(storyteller).voting?.order.length).toBeGreaterThan(0);
  return { ...game.snapshot(storyteller).voting!, operation };
}

async function finishVote(game: GameSession, vote: Awaited<ReturnType<typeof startVote>>, yes: readonly number[]) {
  for (const seat of yes) game.setVote(seat, vote.id, true, !game.state.players.find(player => player.seat === seat)!.alive);
  for (const _ of vote.order) game.advanceVote(vote.id);
  await vote.operation;
}

it('lets living players vote on every nomination while retaining daily nomination limits and the unique highest tally', async () => {
  const game = await setup();
  try {
    const first = await startVote(game, 1, 7);
    expect(first.threshold).toBe(4);
    await finishVote(game, first, [1, 2, 3, 4]);
    expect(game.state.dayState.pendingExecution).toBe(7);

    const second = await startVote(game, 2, 6);
    expect(second.id).not.toBe(first.id);
    expect(second.ballots.every(ballot => !ballot.raised && ballot.counted === undefined)).toBe(true);
    expect(() => game.setVote(1, first.id, true, false)).toThrow();
    await finishVote(game, second, [1, 2, 3, 4]);
    expect(game.state.dayState.pendingExecution).toBeNull();

    const third = await startVote(game, 3, 5);
    await finishVote(game, third, [1, 2, 3, 4, 5]);
    expect(game.state.dayState.pendingExecution).toBe(5);
    expect(game.state.dayState.nominations).toEqual([
      { nominator: 1, nominee: 7, votes: 4, result: 'passed' },
      { nominator: 2, nominee: 6, votes: 4, result: 'rejected' },
      { nominator: 3, nominee: 5, votes: 5, result: 'passed' },
    ]);
    const ballots = game.state.journal.entries.flatMap(entry => entry.event.type === 'vote.cast' ? [entry.event] : []);
    expect(ballots.map(event => event.casts.find(cast => cast.voter === 1))).toEqual([
      { voter: 1, inFavor: true, deadVoteConsumed: false },
      { voter: 1, inFavor: true, deadVoteConsumed: false },
      { voter: 1, inFavor: true, deadVoteConsumed: false },
    ]);
    await expect(game.dispatch({ type: 'nominate', nominee: 4 }, { kind: 'player', seat: 1 })).rejects.toThrow(/already nominated/);
    await expect(game.dispatch({ type: 'nominate', nominee: 7 }, { kind: 'player', seat: 4 })).rejects.toThrow(/already been nominated/);
    expect(game.snapshot(storyteller).dayStage).toBe('nominations');
  } finally { game.close(); }
});

it('preserves a withdrawn ghost vote, consumes it once when counted, and never refreshes it on later nominations or days', async () => {
  const game = await setup();
  const ghost = { kind: 'player', seat: 4 } as const;
  try {
    await game.dispatch({ type: 'storytellerKill', target: 4 }, storyteller);
    const first = await startVote(game, 1, 7);
    expect(first.threshold).toBe(3); // Six living players; the available ghost vote does not raise the threshold.
    game.setVote(4, first.id, true, true);
    game.setVote(4, first.id, false, false);
    await finishVote(game, first, [1, 2, 3]);
    expect(game.snapshot(ghost).deadVoteAvailable).toBe(true);

    const second = await startVote(game, 2, 6);
    expect(() => game.setVote(4, second.id, true, false)).toThrow();
    await finishVote(game, second, [1, 2, 4]);
    expect(game.snapshot(ghost).deadVoteAvailable).toBe(false);
    expect(game.state.dayState.pendingExecution).toBeNull();

    const third = await startVote(game, 3, 4); // Dead players may still be nominated.
    expect(third.order).toEqual([5, 6, 7, 1, 2, 3]);
    expect(() => game.setVote(4, third.id, true, true)).toThrow();
    await finishVote(game, third, []);
    await game.dispatch({ type: 'endNominations' }, storyteller);
    await game.dispatch({ type: 'execute' }, storyteller);
    await nextDay(game);

    const tomorrow = await startVote(game, 1, 7);
    expect(game.state.dayNumber).toBe(2);
    expect(tomorrow.order).not.toContain(4);
    expect(game.snapshot(ghost).deadVoteAvailable).toBe(false);
    await finishVote(game, tomorrow, [1, 2, 3]);
    expect(game.state.dayState.nominations).toEqual([{ nominator: 1, nominee: 7, votes: 3, result: 'passed' }]);
    const casts = game.state.journal.entries.flatMap(entry => entry.event.type === 'vote.cast' ? entry.event.casts : []);
    expect(casts.filter(cast => cast.deadVoteConsumed)).toEqual([{ voter: 4, inFavor: true, deadVoteConsumed: true }]);
  } finally { game.close(); }
});
