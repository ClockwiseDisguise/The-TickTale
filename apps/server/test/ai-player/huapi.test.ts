import { expect, it } from 'vitest';
import { courtier, huapi } from '@ticktale/characters';
import type { AccountId, GameId, RoomId } from '@ticktale/core';
import type { SnapshotDto } from '@ticktale/protocol';
import { createGameSession } from '@ticktale/room';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit.js';
import { planPlayerActions } from '../../src/application/ai-player/runtime/room-ai-actions.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';

it('画皮真值只给主持，重连后的受害者 AI 仍能答题、提名和投活人票', async () => {
  const registry = createTestRegistry();
  registry.register(huapi);
  registry.register(courtier);
  const roles = ['huapi', 'courtier', 'slayer', 'monk', 'imp'];
  const gameId = 'huapi-room' as GameId;
  const host = { kind: 'storyteller' } as const;
  const player = (seat: number) => ({ kind: 'player' as const, seat });
  const members = roles.map((_, i) => ({ seat: i + 1, accountId: ('p' + (i + 1)) as AccountId }));
  const game = createGameSession({ roomId: '100007' as RoomId, gameId, registry, members, random: createTestRandom(),
    confirmRoutineActions: false, manualProgression: true });
  const read = (seat: number) => mapGameSnapshot(game.snapshot(player(seat), members[seat - 1]!.accountId))!;
  const plans = (seat: number) => planPlayerActions({
    room: { status: 'playing' }, setup: {}, game: read(seat),
  } as SnapshotDto, false, 0).map(plan => plan.task);
  await game.start({ gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  const night = game.dispatch({ type: 'enterNight' }, host);
  try {
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(1);
    expect(plans(1)).toMatchObject([{ kind: 'choosePlayers', min: 1, max: 1, candidates: [1, 2, 3, 4, 5] }]);
    game.answer(game.pending[0]!.id, [2]);
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(2);
    expect(game.getStorytellerContext().players[1]).toMatchObject({ alive: false, publicAlive: true });
    game.syncMembers(members.filter(m => m.seat !== 2));
    game.syncMembers(members);
    expect(plans(2)).toMatchObject([{ kind: 'chooseRole' }]);
    expect(read(1).decisions).toEqual([]);
    game.answer(game.pending[0]!.id, 'imp');
    await night;
    await game.dispatch({ type: 'enterDay' }, host);
    expect(mapGameSnapshot(game.snapshot(host))!.players[1]!.alive).toBe(false);
    for (const { seat, accountId } of members) {
      expect(read(seat).players[1]).toEqual({ seat: 2, alive: true });
      expect(read(seat).dawn?.deaths ?? []).toEqual([]);
      expect(JSON.stringify([read(seat).actionCards, game.seatHistory(seat, accountId)]))
        .not.toMatch(/life\.changed|life\.announced|death\.resolved|registeredAlive|simulated/);
    }
    await game.dispatch({ type: 'nominations' }, host);
    expect(read(2).self?.nominationCandidates).toContain(3);
    await game.dispatch({ type: 'nominate', nominee: 3 }, player(2));
    const voting = game.dispatch({ type: 'startVote' }, host);
    try {
      await expect.poll(() => read(2).voting).toBeTruthy();
      const ballot = read(2).voting!;
      expect(ballot.threshold).toBe(3);
      expect(plans(2)).toContainEqual(expect.objectContaining({ kind: 'vote', isDead: false, canRaise: true }));
      game.setVote(2, ballot.id, true, false);
      for (const _seat of ballot.order) game.advanceVote(ballot.id);
      await voting;
      expect(game.state.dayState.nominations[0]!.votes).toBe(1);
    } finally { game.close(); await voting.catch(() => {}); }
  } finally { game.close(); await night.catch(() => {}); }
});
