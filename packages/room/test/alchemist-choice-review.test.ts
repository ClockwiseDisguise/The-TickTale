import { expect, it } from 'vitest';
import type { GameId, RoomId } from '@ticktale/core';
import { alchemist } from '../../characters/src/townsfolk/alchemist.js';
import { createGameSession } from '../src/game-session.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

it('keeps Alchemist choices with the player after timeout and requires explicit host review', async () => {
  let now = 1000;
  const applied: number[] = [];
  const registry = createTestRegistry();
  registry.register(alchemist);
  registry.register({ id: 'test-minion', team: 'minion', firstNightOrder: 50, hooks: { onFirstNight: async ctx => {
    await ctx.action.run('mark', async () => {
      const target = await ctx.choose.player({ prompt: '请选择一名玩家', candidates: ctx.players });
      await ctx.storyteller.decide({ type: 'freeform', form: { type: 'confirmation' }, prompt: '确认生效',
        reference: { action: 'poison', targets: [target.seat] }, schema: { parse: value => value } });
      applied.push(target.seat);
      ctx.action.resolve({ outcome: 'effective', targetSeat: target.seat });
    });
  } } });
  const roles = ['alchemist', 'washerwoman', 'librarian', 'poisoner', 'imp'];
  const game = createGameSession({ roomId: 'alchemist-room' as RoomId, gameId: 'alchemist-game' as GameId,
    registry, random: createTestRandom(), now: () => now, confirmRoutineActions: false,
    deliveryDelay: { minSeconds: 0, maxSeconds: 0 }, times: { night: 1, chat: 90, nomination: 20, debate: 25, vote: 10 } });
  await game.start({ gameId: game.gameId, script: { roles: [...roles, 'test-minion'], minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), setupChoices: new Map([[1, { ability: 'test-minion' }]]),
    options: { spectatorVisibility: 'public' } });
  const work = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
  try {
    await expect.poll(() => game.pending.find(decision => decision.kind === 'choose')?.id).toBeTruthy();
    const initial = game.pending.find(decision => decision.kind === 'choose')!;
    now += 10000; game.tick();
    expect(game.snapshot({ kind: 'storyteller' }).decisions.find(item => item.decision.id === initial.id)?.canAnswer).toBe(false);
    expect(game.snapshot({ kind: 'player', seat: 1 }).decisions.find(item => item.decision.id === initial.id)?.canAnswer).toBe(true);
    expect(() => game.answer(initial.id, [2], true)).toThrow();
    game.answer(initial.id, [2], false);
    await expect.poll(() => game.pending.find(decision => decision.kind === 'storyteller')?.id).toBeTruthy();
    const review = game.pending.find(decision => decision.kind === 'storyteller')!;
    expect(review.question).toMatchObject({ form: { type: 'confirmation' }, reference: { action: 'reviewChoice', targets: [2] } });
    expect(applied).toEqual([]);
    expect(() => game.answer(review.id, [3], true)).toThrow();
    game.answer(review.id, { confirmed: false }, true);
    await expect.poll(() => game.pending.find(decision => decision.kind === 'choose')?.id).toBeTruthy();
    const repeated = game.pending.find(decision => decision.kind === 'choose')!;
    expect(repeated.id).not.toBe(initial.id);
    expect(repeated.question).toMatchObject({ reselect: true, playerOnly: true });
    const initialCard = game.snapshot({ kind: 'player', seat: 1 }).actionCards?.find(card =>
      card.content.type === 'selection' && card.stage === 'skipped');
    expect(initialCard).toMatchObject({ stage: 'skipped', content: { type: 'selection', seats: [2] } });
    game.answer(repeated.id, [3], false);
    await expect.poll(() => game.pending.find(decision => decision.kind === 'storyteller')?.id).toBeTruthy();
    game.answer(game.pending.find(decision => decision.kind === 'storyteller')!.id, { confirmed: true }, true);
    await work;
    expect(applied).toEqual([3]);
    expect(game.snapshot({ kind: 'storyteller' }).actionCards?.find(card =>
      card.content.type === 'selection' && card.content.seats[0] === 2)).toMatchObject({ stage: 'skipped' });
    expect(game.snapshot({ kind: 'player', seat: 1 }).actionCards?.every(card =>
      ['completed', 'delivered', 'settled', 'skipped'].includes(card.stage))).toBe(true);
  } finally { game.close(); await work.catch(() => {}); }
});
