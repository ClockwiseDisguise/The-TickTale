import { expect, it } from 'vitest';
import type { DecisionId, GameId, RoomId } from '@ticktale/core';
import { officialInteractions } from '@ticktale/characters';
import { decisionSchema } from '@ticktale/protocol';
import { createGameSession } from '@ticktale/room';
import { alchemistForcedChoiceKey } from '../../../../packages/characters/src/interactions/alchemist/ability-policy.js';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';

it('keeps an incompatible or delegated choice playable and requires the seat on the next eligible Demon question', async () => {
  const registry = Object.assign(createTestRegistry(), { interactions: officialInteractions });
  registry.register({ id: 'imp', team: 'demon', firstNightOrder: 50, hooks: { onFirstNight: async ctx => {
    await ctx.gameFlags.set(alchemistForcedChoiceKey, { role: 'spy', target: 4, night: ctx.clock.nightNumber });
    await ctx.choose.player({ prompt: '请选择一名玩家。', candidates: ctx.players.filter(p => p.seat !== 4) });
    await ctx.chooseFor(ctx.players[1]!).player({ prompt: '请选择一名玩家。', candidates: ctx.players });
    await ctx.choose.players({ prompt: '请选择三名玩家。', candidates: ctx.players, count: 3, optional: true });
  } } });
  const session = createGameSession({ roomId: '100001' as RoomId, gameId: 'required-seats' as GameId,
    registry, random: createTestRandom(), deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  const roles = ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'];
  const player = (seat: number) => ({ kind: 'player' as const, seat });
  const next = async (seat: number) => {
    await expect.poll(() => session.pending.find(d => d.ownerSeat === seat)?.id).toBeTruthy();
    return mapGameSnapshot(session.snapshot(player(seat)))!.decisions[0]!;
  };
  await session.start({ gameId: session.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  const work = session.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
  void work.catch(() => {});
  try {
    const restricted = await next(5);
    expect(restricted.candidates).toEqual([1, 2, 3, 5]);
    expect(restricted.requiredSeats).toBeUndefined();
    session.answer(restricted.id as DecisionId, [1]);
    const other = await next(2);
    expect(other.candidates).toEqual([1, 2, 3, 4, 5]);
    expect(other.requiredSeats).toBeUndefined();
    session.answer(other.id as DecisionId, [3]);
    const decision = await next(5);
    expect(decision).toMatchObject({ type: 'choosePlayer', requiredSeats: [4], min: 3, max: 3,
      candidates: [1, 2, 3, 4, 5], canAnswer: true });
    expect(JSON.stringify(decision)).not.toMatch(/alchemist|spy|widow|炼金术士|间谍|寡妇/i);
    for (const viewer of [player(2), player(4), { kind: 'spectator' } as const]) {
      expect(JSON.stringify(mapGameSnapshot(session.snapshot(viewer)))).not.toContain('requiredSeats');
    }
    for (const patch of [{ min: 0 }, { requiredSeats: [4, 4] }, { requiredSeats: [6] }, { type: 'chooseRole' }]) {
      expect(decisionSchema.safeParse({ ...decision, ...patch }).success).toBe(false);
    }
    expect(() => session.answer(decision.id as DecisionId, [2, 1, 3])).toThrow();
    session.answer(decision.id as DecisionId, [2, 1, 4]);
    await work;
  } finally { session.close(); await work.catch(() => {}); }
});
