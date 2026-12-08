import { expect, it } from 'vitest';
import { poisoner } from '@ticktale/characters';
import { STORYTELLER_SEAT, type GameId, type RoomId } from '@ticktale/core';
import { createGameSession } from '@ticktale/room';
import { snapshotSchema } from '@ticktale/protocol';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';

it('projects a real storyteller-held Poisoner choice through the complete snapshot schema without player seat zero or player disclosure', async () => {
  const registry = createTestRegistry();
  registry.register(poisoner);
  registry.register({ id: 'minion', team: 'minion', hooks: {} });
  registry.register({ id: 'granter', team: 'townsfolk', hooks: { onSetup: async ctx => {
    await ctx.grantAbility!({ seat: STORYTELLER_SEAT, role: 'poisoner', impairmentMode: 'none', persistAfterGranterDeath: true });
  } } });
  const roles = ['granter', 'librarian', 'investigator', 'minion', 'imp'];
  const script = { id: 'virtual-choice', name: 'Virtual choice', roles: [...roles, 'poisoner'], minPlayers: 5, maxPlayers: 5 };
  const game = createGameSession({ roomId: '123456' as RoomId, gameId: 'virtual-poisoner' as GameId, registry, random: createTestRandom() });
  const host = { kind: 'storyteller' } as const;
  const spectators = [{ kind: 'player', seat: 1 }, { kind: 'player', seat: 2 }, { kind: 'spectator' }] as const;
  const transport = (view: Parameters<typeof game.snapshot>[0]) => ({
    room: { id: '123456', title: 'Virtual choice', status: 'playing', hostId: 'host', storyteller: { kind: 'human', accountId: 'host' },
      seatCount: 5, memberLimit: 10, spectatorVisibility: 'public', version: 1, createdAt: 1, updatedAt: 1,
      members: [{ accountId: 'host', displayName: 'Host', seat: null, joinedAt: 1 }, ...roles.map((_role, i) => ({ accountId: `p${i + 1}`, displayName: `Player ${i + 1}`, seat: i + 1, joinedAt: 1 }))] },
    setup: { script, seatCount: 5, deliveryDelay: { minSeconds: 0, maxSeconds: 0 },
      readiness: { scriptSelected: true, seatCountInRange: true, allSeatsOccupied: true, allSeatsPreset: true, assignmentValid: true, canStart: true } },
    roles: [], personas: [], game: mapGameSnapshot(game.snapshot(view)), serverTime: 1,
  });
  let night: Promise<unknown> | undefined;
  try {
    await game.start({ gameId: game.gameId, script, seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
    night = game.dispatch({ type: 'enterNight' }, host); void night.catch(() => {});
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    const mapped = snapshotSchema.safeParse(transport(host));
    expect(mapped.success).toBe(true);
    if (!mapped.success || !mapped.data.game) throw new Error('missing valid snapshot');
    expect(mapped.data.game.decisions).toHaveLength(1);
    expect(mapped.data.game.decisions[0]).toMatchObject({ kind: 'storyteller', type: 'choosePlayer', roleId: 'poisoner', candidates: [1, 2, 3, 4, 5] });
    expect(mapped.data.game.decisions[0]).not.toHaveProperty('actorSeat');
    expect(mapped.data.game.actions.every(action => action.actorSeat > 0)).toBe(true);
    expect(mapped.data.game.players.map(player => player.seat)).toEqual([1, 2, 3, 4, 5]);
    for (const viewer of spectators) {
      const projected = snapshotSchema.parse(transport(viewer));
      expect(projected.game!.decisions).toEqual([]);
      expect((projected.game!.actionCards ?? []).some(card => card.displayRoleId === 'poisoner')).toBe(false);
    }
    game.answer(game.pending[0]!.id, [2], true);
    await expect.poll(() => game.pending.length).toBe(1);
    expect(snapshotSchema.safeParse(transport(host)).success).toBe(true);
    game.answer(game.pending[0]!.id, { confirmed: true }, true);
    await night;
    expect(snapshotSchema.safeParse(transport(host)).success).toBe(true);
    expect(game.state.players[1]!.status.effects.some(effect => effect.kind === 'poisoned' && effect.state === 'active')).toBe(true);
    expect(game.state.nightAwakened).not.toContain(0);
    for (const viewer of spectators) expect(snapshotSchema.parse(transport(viewer)).game!.decisions).toEqual([]);
  } finally { game.close(); await night?.catch(() => {}); }
});
