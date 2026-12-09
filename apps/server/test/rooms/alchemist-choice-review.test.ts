import { expect, it } from 'vitest';
import type { DecisionId, GameId, RoomId } from '@ticktale/core';
import { createGameSession } from '@ticktale/room';
import { alchemist } from '@ticktale/characters';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';

it('transports the Alchemist reselect instruction without exposing a host target picker', async () => {
  const registry = createTestRegistry();
  registry.register(alchemist);
  registry.register({ id: 'test-minion', team: 'minion', firstNightOrder: 50, hooks: { onFirstNight: async ctx => {
    await ctx.choose.player({ prompt: '请选择一名玩家', candidates: ctx.players });
  } } });
  const roles = ['alchemist', 'washerwoman', 'librarian', 'poisoner', 'imp'];
  const session = createGameSession({ roomId: '100001' as RoomId, gameId: 'reselect' as GameId, registry,
    random: createTestRandom(), confirmRoutineActions: false, deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  await session.start({ gameId: session.gameId, script: { roles: [...roles, 'test-minion'], minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), setupChoices: new Map([[1, { ability: 'test-minion' }]]),
    options: { spectatorVisibility: 'public' } });
  const work = session.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
  const owner = { kind: 'player', seat: 1 } as const;
  const host = { kind: 'storyteller' } as const;
  try {
    await expect.poll(() => session.pending.find(decision => decision.kind === 'choose')?.id).toBeTruthy();
    session.answer(session.pending.find(decision => decision.kind === 'choose')!.id, [2], false);
    await expect.poll(() => session.pending.find(decision => decision.kind === 'storyteller')?.id).toBeTruthy();
    const review = mapGameSnapshot(session.snapshot(host))!.decisions.find(decision => decision.type === 'confirmation')!;
    expect(review).toMatchObject({ kind: 'storyteller', type: 'confirmation', candidates: [], roles: [],
      reference: { action: 'reviewChoice', targets: [2] } });
    session.answer(review.id as DecisionId, { confirmed: false }, true);
    await expect.poll(() => session.pending.find(decision => decision.kind === 'choose')?.id).toBeTruthy();
    const repeated = mapGameSnapshot(session.snapshot(owner))!.decisions.find(decision => decision.kind === 'choose')!;
    expect(repeated).toMatchObject({ reselect: true, canAnswer: true });
    expect(repeated.prompt).toMatch(/^请重新进行选择。/);
    expect(repeated).not.toHaveProperty('playerOnly');
    expect(mapGameSnapshot(session.snapshot({ kind: 'player', seat: 2 }))!.decisions).toEqual([]);
    session.answer(repeated.id as DecisionId, [3], false);
    await expect.poll(() => session.pending.find(decision => decision.kind === 'storyteller')?.id).toBeTruthy();
    session.answer(session.pending.find(decision => decision.kind === 'storyteller')!.id, { confirmed: true }, true);
    await work;
  } finally { session.close(); await work.catch(() => {}); }
});
