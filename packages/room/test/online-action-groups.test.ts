import { expect, it } from 'vitest';
import type { GameId, RoomId } from '@ticktale/core';
import { createOfficialRegistry } from '../../characters/src/index.js';
import { createGameSession } from '../src/game-session.js';
import { createTestRandom } from './test-kit.js';
import { nominateForTest } from './day-test-helpers.js';

it('普通房间的炸弹人爆炸与倒数指认分属两个行动组，倒数由房间自动开始', async () => {
  const host = { kind: 'storyteller' } as const;
  const roles = ['slayer', 'soldier', 'mayor', 'boomdandy', 'imp'];
  const game = createGameSession({
    roomId: '100001' as RoomId, gameId: 'online-boom' as GameId, registry: createOfficialRegistry(),
    random: createTestRandom(), deliveryDelay: { minSeconds: 0, maxSeconds: 0 },
  });
  try {
    await game.start({ gameId: game.gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
      seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
    await game.dispatch({ type: 'enterNight' }, host);
    await game.dispatch({ type: 'enterDay' }, host);
    await game.dispatch({ type: 'nominations' }, host);
    await nominateForTest(game, { type: 'nominate', nominee: 4 }, { kind: 'player', seat: 1 });
    const voting = game.dispatch({ type: 'startVote' }, host);
    await expect.poll(() => game.snapshot(host).voting?.id).toBeTruthy();
    const ballot = game.snapshot(host).voting!;
    for (const seat of [1, 2, 3]) game.setVote(seat, ballot.id, true, false);
    for (const _ of ballot.order) game.advanceVote(ballot.id);
    await voting;
    await game.dispatch({ type: 'endNominations' }, host);
    const execution = game.dispatch({ type: 'execute' }, host);
    void execution.catch(() => {});
    await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
    game.answer(game.pending[0]!.id, [1, 2], true);
    await expect.poll(() => game.pending.length).toBe(5);
    const snapshot = game.snapshot(host);
    const question = snapshot.decisions[0]!;
    expect(question.deadline).toBeDefined();
    expect(question.canAnswer).toBe(false);
    const { presentation } = question.decision.question as { presentation: { actionId: string; stepIndex: number } };
    const pointer = snapshot.actionCards?.find(card => card.actionId === presentation.actionId && card.stepIndex === presentation.stepIndex);
    const explosion = snapshot.actionCards?.find(card => {
      if (card.viewer !== 'storyteller') return false;
      const event = card.storytellerDetails.actualResult as { type?: string; sourceSeat?: number } | undefined;
      return event?.type === 'death.resolved' && event.sourceSeat === 4;
    });
    expect(pointer?.groupId).toBeTruthy();
    expect(explosion?.groupId).toBeTruthy();
    expect(explosion!.groupId).not.toBe(pointer!.groupId);
  } finally {
    game.close();
  }
});
