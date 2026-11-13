import { nominateForTest } from './day-test-helpers.js';
import { type GameId, type RoomId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { createGameSession } from '../src/index.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

async function day() {
  let now = 1000;
  const registry = createTestRegistry();
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'day' as GameId, registry, random: createTestRandom(), now: () => now });
  await game.start({ gameId: 'day' as GameId, script: { roles: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 5 },
    seats: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  await game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
  await game.dispatch({ type: 'enterDay' }, { kind: 'storyteller' });
  return { game, elapse: (ms: number) => { now += ms; } };
}
const claim = { type: 'publicClaim' as const, claim: { type: 'slayer' as const, target: 5, intentId: 'intent-one' } };
const actor = { kind: 'player' as const, seat: 1 };

it('gives a fake/dead declaration the same private confirmation and public ceremony, replaying one intent once', async () => {
  const { game } = await day();
  game.state.players[0]!.alive = false;
  const pending = game.dispatch(claim, actor);
  await expect.poll(() => game.pending.length).toBe(1);
  expect(game.snapshot({ kind: 'player', seat: 2 }).pendingDeclaration).toEqual({ actor: 1, ability: 'slayer', target: 5, intentId: 'intent-one' });
  expect(game.snapshot({ kind: 'player', seat: 2 }).decisions).toEqual([]);
  game.answer(game.pending[0]!.id, { confirmed: true }, true);
  await pending;
  await game.dispatch(claim, actor);
  expect(game.state.journal.entries.filter(e => e.event.type === 'public.claim')).toHaveLength(1);
  expect(game.snapshot({ kind: 'player', seat: 2 }).declarationResult).toMatchObject({ text: '没有发生任何事' });
  expect(game.snapshot({ kind: 'storyteller' }).actions).toEqual([]);
  game.close();
});

it('interrupts the original voting owner and resumes its cursor, deadline and ballot exactly once', async () => {
  const { game, elapse } = await day();
  await game.dispatch({ type: 'nominations' }, { kind: 'storyteller' });
  await nominateForTest(game, { type: 'nominate', nominee: 2 }, actor);
  const ballot = game.dispatch({ type: 'startVote' }, { kind: 'storyteller' });
  await expect.poll(() => game.snapshot({ kind: 'storyteller' }).voting?.order.length).toBe(5);
  const before = game.snapshot({ kind: 'storyteller' }).voting!;
  game.setVote(before.order[0]!, before.id, true, false);
  const declaration = game.interruptDeclaration(claim, actor);
  await expect.poll(() => game.pending.some(p => p.kind === 'storyteller')).toBe(true);
  elapse(60000); game.tick();
  expect(game.snapshot({ kind: 'storyteller' }).voting!.cursor).toBe(0);
  expect(() => game.advanceVote(before.id)).toThrow();
  game.answer(game.pending.find(p => p.kind === 'storyteller')!.id, { confirmed: true }, true);
  await declaration;
  expect(game.snapshot({ kind: 'storyteller' }).voting).toMatchObject({ cursor: 0, deadline: before.deadline + 60000 });
  for (let i = 0; i < 5; i++) game.advanceVote(before.id);
  await ballot;
  expect(game.state.dayState.nominations[0]!.votes).toBe(1);
  expect(game.state.journal.entries.filter(e => e.event.type === 'vote.cast' && e.event.inFavor)).toHaveLength(1);
  game.close();
});

it('preserves debate remaining time while a declaration waits', async () => {
  const { game, elapse } = await day();
  await game.dispatch({ type: 'nominations' }, { kind: 'storyteller' });
  await nominateForTest(game, { type: 'nominate', nominee: 2 }, actor);
  const before = game.snapshot({ kind: 'storyteller' }).phaseDeadline!;
  const ceremony = game.dispatch(claim, actor);
  await expect.poll(() => game.pending.length).toBe(1);
  elapse(50000); game.tick();
  expect(game.snapshot({ kind: 'storyteller' }).dayStage).toBe('debate');
  expect(game.snapshot({ kind: 'storyteller' }).phaseDeadline).toBeUndefined();
  game.answer(game.pending[0]!.id, { confirmed: true }, true); await ceremony;
  expect(game.snapshot({ kind: 'storyteller' }).phaseDeadline).toBe(before + 50000); game.close();
});
it('releases every ballot and intent if an interrupted confirmation is abandoned', async () => {
  const { game } = await day();
  await game.dispatch({ type: 'nominations' }, { kind: 'storyteller' });
  await nominateForTest(game, { type: 'nominate', nominee: 2 }, actor);
  const ballot = game.dispatch({ type: 'startVote' }, { kind: 'storyteller' });
  const ballotFailure = expect(ballot).rejects.toThrow();
  await expect.poll(() => game.snapshot({ kind: 'storyteller' }).voting?.order.length).toBe(5);
  const ceremony = game.interruptDeclaration(claim, actor);
  const ceremonyFailure = expect(ceremony).rejects.toThrow();
  await expect.poll(() => game.pending.some(p => p.kind === 'storyteller')).toBe(true);
  game.abandon(game.pending.find(p => p.kind === 'storyteller')!.id, true);
  await ceremonyFailure; await ballotFailure;
  expect(game.pending).toEqual([]);
  expect(game.snapshot({ kind: 'storyteller' })).toMatchObject({ voting: null, lifecycle: 'failed' });
  game.close();
});
