import { expect, it } from 'vitest';
import type { GameId, RoomId } from '@ticktale/core';
import { butler, cannibal, createCharacterRegistry } from '../../characters/src/index.js';
import { createGameSession } from '../src/game-session.js';
import { nominateForTest } from './day-test-helpers.js';
import { createTestRandom, createTestRegistry } from './test-kit.js';

const host = { kind: 'storyteller' } as const;
const player = (seat: number) => ({ kind: 'player' as const, seat });

it('食人族继承管家后按管家记录主人选择，投票限制只对本人可见，下一次处决致死后解除', async () => {
  const registry = createCharacterRegistry(createTestRegistry().all());
  registry.register(butler);
  registry.register(cannibal);
  const roles = ['cannibal', 'butler', 'monk', 'investigator', 'poisoner', 'imp'];
  const game = createGameSession({ roomId: '100001' as RoomId, gameId: 'cannibal-butler' as GameId,
    registry, random: createTestRandom(), deliveryDelay: { minSeconds: 0, maxSeconds: 0 } });
  const journal = (seat: number) => game.journalPage(player(seat), { afterOffset: 0, epoch: 'initial', limit: 100 }).entries;

  async function startDay(chooser?: number) {
    const night = game.dispatch({ type: 'enterNight' }, host);
    if (chooser) {
      await expect.poll(() => game.pending[0]?.ownerSeat).toBe(chooser);
      game.answer(game.pending[0]!.id, [4]);
      await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
      game.answer(game.pending[0]!.id, { confirmed: true }, true);
    }
    await night;
    await game.dispatch({ type: 'enterDay' }, host);
    await game.dispatch({ type: 'nominations' }, host);
  }
  async function vote(nominee: number, raise: (id: string) => void) {
    await nominateForTest(game, { type: 'nominate', nominee }, player(5));
    const work = game.dispatch({ type: 'startVote' }, host);
    await expect.poll(() => game.snapshot(host).voting?.id).toBeTruthy();
    const ballot = game.snapshot(host).voting!;
    try {
      raise(ballot.id);
    } finally {
      for (const _seat of ballot.order) game.advanceVote(ballot.id);
      await work;
    }
  }
  async function execute() {
    await game.dispatch({ type: 'endNominations' }, host);
    await game.dispatch({ type: 'execute' }, host);
  }

  try {
    await game.start({ gameId: game.gameId, script: { roles, minPlayers: 6, maxPlayers: 6 },
      seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
    await startDay(2);
    await vote(2, id => {
      expect(game.snapshot(player(1)).butlerVote).toBeUndefined();
      for (const seat of [1, 3, 4]) game.setVote(seat, id, true, false);
    });
    await execute();
    await startDay(1);
    expect(game.knownIdentity(1)?.role).toBe('cannibal');
    const choice = journal(1).find(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 1);
    expect(choice?.event).toMatchObject({ displayRole: 'butler', selection: { seats: [4] } });
    expect(journal(4).some(entry => entry.event.type === 'choice.made' && entry.event.chooserSeat === 1)).toBe(false);
    await vote(3, id => {
      expect(game.snapshot(player(1)).butlerVote).toEqual({ master: 4, unlocked: false });
      for (const viewer of [host, player(2), player(4), { kind: 'spectator' } as const]) {
        expect(game.snapshot(viewer).butlerVote).toBeUndefined();
      }
      game.setVote(5, id, true, false);
      expect(() => game.setVote(1, id, true, false)).toThrow();
      game.setVote(4, id, true, false);
      expect(game.snapshot(player(1)).butlerVote).toEqual({ master: 4, unlocked: true });
      game.setVote(1, id, true, false);
    });
    await execute();
    await startDay();
    await vote(6, id => {
      expect(game.snapshot(player(1)).butlerVote).toBeUndefined();
      game.setVote(1, id, true, false);
    });
  } finally { game.close(); }
});
