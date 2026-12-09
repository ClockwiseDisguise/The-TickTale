import { expect, it } from 'vitest';
import { createDecisionGateway, type DecisionId, type GameId, type RoomId } from '@ticktale/core';
import { createRoutineConfirmationControl } from '../src/routine-confirmation.js';
import { createGameSession } from '../src/game-session.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

it('automates only newly opened confirmations and leaves existing or non-confirmation questions pending', async () => {
  const gateway = createDecisionGateway();
  const control = createRoutineConfirmationControl(gateway, () => {});
  const open = (id: string, form = 'confirmation') => {
    const promise = gateway.open({ id: id as DecisionId, kind: 'storyteller', question: { form: { type: form } }, parse: answer => answer });
    control.opened(gateway.pending().find(decision => decision.id === id)!);
    return promise;
  };
  const old = open('old');
  control.set(false);
  const information = open('information', 'information');
  const automated = open('automated');
  expect(await automated).toEqual({ confirmed: true });
  expect(gateway.pending().map(decision => decision.id)).toEqual(['old', 'information']);
  for (const decision of gateway.pending()) gateway.answer(decision.id, { confirmed: true });
  await Promise.all([old, information]);
  control.dispose(); gateway.close();
});

it('keeps an explicitly manual notice pending when routine confirmations are disabled', async () => {
  const gateway = createDecisionGateway();
  const control = createRoutineConfirmationControl(gateway, () => {}, false);
  const id = 'poppy-notice' as DecisionId;
  const work = gateway.open({ id, kind: 'storyteller', question: { form: { type: 'confirmation' }, reference: { manualConfirmation: true } }, parse: answer => answer });
  control.opened(gateway.pending()[0]!);
  await Promise.resolve();
  expect(gateway.pending().map(decision => decision.id)).toContain(id);
  gateway.answer(id, { confirmed: true });
  await expect(work).resolves.toEqual({ confirmed: true });
  control.dispose(); gateway.close();
});

it('records one accepted choice and effect when a request is replayed after automatic settlement', async () => {
  const registry = createTestRegistry();
  registry.register({ id: 'imp', team: 'demon', firstNightOrder: 1, hooks: { onFirstNight: async ctx => {
    await ctx.action.run('test', async () => {
      await ctx.choose.player({ prompt: 'Choose', candidates: [{ seat: 2, alive: true }] });
      await ctx.storyteller.decide({ type: 'freeform', prompt: 'Routine',
        form: { type: 'confirmation' }, schema: { parse: value => value } });
      ctx.action.resolve({ outcome: 'effective' });
    });
  } } });
  const game = createGameSession({ roomId: 'routine-room' as RoomId, gameId: 'routine-game' as GameId,
    registry, random: createTestRandom(), confirmRoutineActions: false });
  const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
  const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
  try {
    await expect.poll(() => game.pending.find(decision => decision.kind === 'choose')?.id).toBeTruthy();
    const id = game.pending.find(decision => decision.kind === 'choose')!.id;
    game.answer(id, [2]);
    await night;
    game.answer(id, [2]);
    expect(() => game.answer(id, [3])).toThrow('其他答案');
    expect(game.state.journal.entries.filter(entry => entry.event.type === 'choice.made')).toHaveLength(1);
    expect(game.snapshot({ kind: 'player', seat: 5 }).actionCards?.filter(card => card.content.type === 'selection')).toMatchObject([{ stage: 'completed' }]);
    expect(game.snapshot({ kind: 'player', seat: 5 })).not.toHaveProperty('confirmRoutineActions');
  } finally { game.close(); await night.catch(() => {}); }
});
