import { createDecisionGateway, type GameId, type RoomId } from '@ticktale/core';
import { expect, it } from 'vitest';
import { createGameSession } from '../src/index.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

it('runs nomination hooks during uniform acceptance before debate and never repeats them at ballot start', async () => {
  const registry = createTestRegistry();
  let hooks = 0;
  registry.register({ id: 'librarian', team: 'townsfolk', dayAbilities: { nominationReference: () => ({ remaining: 1 }) }, hooks: { onNomination: async ctx => {
    hooks++;
    await ctx.storyteller.decide({ type: 'freeform', prompt: 'accept', schema: { parse: value => value } });
  } } });
  const gateway = createDecisionGateway();
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'day' as GameId, registry, gateway, random: createTestRandom() });
  await game.start({ gameId: 'day' as GameId, script: { roles: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'], minPlayers: 5, maxPlayers: 5 },
    seats: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  await game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
  await game.dispatch({ type: 'enterDay' }, { kind: 'storyteller' });
  await game.dispatch({ type: 'nominations' }, { kind: 'storyteller' });
  const accepting = game.dispatch({ type: 'nominate', nominee: 2 }, { kind: 'player', seat: 1 });
  expect(game.snapshot({ kind: 'player', seat: 3 }).dayStage).toBe('accepting');
  await expect.poll(() => gateway.pending().length).toBe(1);
  expect((gateway.pending()[0]!.question as { prompt: string }).prompt).toBe('确认受理本次提名');
  expect(gateway.pending()[0]!.question).toMatchObject({
    reference: { action: 'accept-nomination', targets: [1, 2], nomineeRole: 'librarian', remaining: 1 },
  });
  expect(hooks).toBe(0);
  game.answer(gateway.pending()[0]!.id, { confirmed: true }, true);
  await expect.poll(() => (gateway.pending()[0]?.question as { prompt?: string })?.prompt).toBe('accept');
  game.answer(gateway.pending()[0]!.id, true, true);
  await accepting;
  expect(game.snapshot({ kind: 'player', seat: 3 }).dayStage).toBe('debate');
  const ballot = game.dispatch({ type: 'startVote' }, { kind: 'storyteller' });
  await expect.poll(() => gateway.pending().filter(p => p.kind === 'vote').length).toBe(5);
  const voteId = game.snapshot({ kind: 'storyteller' }).voting!.id;
  for (let i = 0; i < 5; i++) game.advanceVote(voteId);
  await ballot;
  expect(hooks).toBe(1);
  game.close();
});
