import {expect, it} from 'vitest';
import {createGameEngine} from '../src/engine/game-engine.js';
import {createStubDecisionGateway} from '../src/testing/stub-decision-gateway.js';
import {makeRegistry} from './night-test-kit.js';
import type {GameId} from '../src/domain/ids.js';

it('an explicit effect checkpoint ends the game and stops later night actions', async () => {
  let laterRan = false;
  const registry = makeRegistry([
    {id: 'demon', team: 'demon', firstNightOrder: 10, hooks: {onFirstNight: async ctx => {
      for (const seat of [2, 3, 4]) { await ctx.kill({seat, alive: true}); if (await ctx.checkWin()) return; }
    }}},
    {id: 'minion', team: 'minion', hooks: {}},
    {id: 'town-a', team: 'townsfolk', hooks: {}},
    {id: 'town-b', team: 'townsfolk', hooks: {}},
    {id: 'town-c', team: 'townsfolk', firstNightOrder: 20, hooks: {onFirstNight: async () => {laterRan = true;}}},
  ]);
  const engine = createGameEngine({registry, gateway: createStubDecisionGateway([], {autoConfirm: true}),
    random: {next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values}});
  const result = await engine.start({gameId: 'explicit-win' as GameId,
    script: {roles: registry.all().map(role => role.id), minPlayers: 5, maxPlayers: 5},
    seats: ['demon', 'town-a', 'town-b', 'minion', 'town-c'].map((role, i) => ({seat: i + 1, role})),
    options: {spectatorVisibility: 'public'}});
  expect(result).toMatchObject({ended: true, verdict: {winner: 'evil', reason: 'two-players-left'}});
  expect(laterRan).toBe(false);
  expect(engine.state.journal.revealed).toBe(true);
  expect(engine.state.journal.entries.filter(entry => entry.event.type === 'game.ended')).toHaveLength(1);
});
