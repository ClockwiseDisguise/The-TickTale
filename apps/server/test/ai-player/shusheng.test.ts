import { expect, it } from 'vitest';
import { imp, shusheng } from '@ticktale/characters';
import type { AccountId, GameId, RoomId } from '@ticktale/core';
import type { SnapshotDto } from '@ticktale/protocol';
import { createGameSession } from '@ticktale/room';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit.js';
import { actionCommand, planPlayerActions } from '../../src/application/ai-player/runtime/room-ai-actions.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';

it('书生只向恶魔开放私下猜测，重连后在小恶魔自己的行动结束后额外选人', async () => {
  const registry = createTestRegistry();
  registry.register(shusheng);
  registry.register(imp);
  const roles = ['shusheng', 'slayer', 'monk', 'investigator', 'poisoner', 'imp'];
  const gameId = 'shusheng-room' as GameId;
  const host = { kind: 'storyteller' } as const;
  const player = (seat: number) => ({ kind: 'player' as const, seat });
  const members = roles.map((_, i) => ({ seat: i + 1, accountId: ('p' + (i + 1)) as AccountId }));
  const game = createGameSession({ roomId: '100008' as RoomId, gameId, registry, members, random: createTestRandom(),
    confirmRoutineActions: false, manualProgression: true });
  const read = (seat: number) => mapGameSnapshot(game.snapshot(player(seat), members[seat - 1]!.accountId))!;
  const plans = (seat: number) => planPlayerActions({
    room: { status: 'playing' }, setup: {}, game: read(seat),
  } as SnapshotDto, false, 0);
  await game.start({ gameId, script: { roles, minPlayers: 6, maxPlayers: 6 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  await game.dispatch({ type: 'enterNight' }, host);
  await game.dispatch({ type: 'enterDay' }, host);
  const plan = plans(6).find(p => p.ability === 'shusheng');
  expect(plan?.task).toMatchObject({ kind: 'ability', allowSkip: true, prompt: expect.stringContaining('书生') });
  const guess = actionCommand(plan!, { kind: 'ability', optionId: '1' }, 'guess');
  expect(guess).toEqual({ type: 'privateVisit', request: { type: 'shusheng', question: '1' }, intentId: 'guess' });
  if (guess.type !== 'privateVisit') throw new Error('应当使用私访入口');
  await expect(game.dispatch(guess, player(5))).rejects.toThrow();
  await game.dispatch(guess, player(6));
  await game.dispatch(guess, player(6));
  game.syncMembers(members.filter(m => m.seat !== 6));
  game.syncMembers(members);
  expect(plans(6).some(p => p.ability === 'shusheng')).toBe(false);
  for (const { seat, accountId } of members.slice(0, -1)) {
    expect(plans(seat).some(p => p.ability === 'shusheng')).toBe(false);
    expect(JSON.stringify(game.seatHistory(seat, accountId))).not.toMatch(/roleInPlay|choice\.made/);
  }
  const night = game.dispatch({ type: 'enterNight' }, host);
  try {
    await expect.poll(() => game.pending[0]?.ownerSeat).toBe(6);
    expect(read(6).decisions[0]?.grantedByOther).toBeUndefined();
    game.answer(game.pending[0]!.id, [2]);
    await expect.poll(() => read(6).decisions[0]?.grantedByOther).toBe(true);
    expect(plans(6)[0]?.task).toMatchObject({ kind: 'choosePlayers', prompt: expect.stringContaining('书生'), grantedByOther: true });
    expect(read(1).decisions).toEqual([]);
    expect(read(6).decisions[0]?.choiceContext).toBe('书生');
    game.answer(game.pending[0]!.id, [5]);
    await night;
    await game.dispatch({ type: 'enterDay' }, host);
    expect(read(6).players.filter(p => !p.alive).map(p => p.seat)).toEqual([2, 5]);
  } finally { game.close(); await night.catch(() => {}); }
});
