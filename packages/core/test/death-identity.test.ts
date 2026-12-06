import { expect, it } from 'vitest';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

it('preserves the deceased identity for later listeners when the deceased changes role in its own death hook', async () => {
  let observed: unknown;
  const registry = makeRegistry([
    { id: 'victim', team: 'townsfolk', hooks: { onDeath: async ctx => { await ctx.changeRole(ctx.self, 'replacement'); } } },
    { id: 'replacement', team: 'outsider', hooks: {} },
    { id: 'observer', team: 'townsfolk', hooks: { onOtherDeath: async (_ctx, event) => { observed = event.deceasedIdentity; } } },
    { id: 'attacker', team: 'demon', hooks: {} },
  ]);
  const state = testState('night', 1, [testPlayer(1, { role: 'victim' }), testPlayer(2, { role: 'observer' }), testPlayer(3, { role: 'attacker' })]);
  const host = createTestHost(state, registry);
  await host.factory.buildContext(state.players[2]!).kill(state.players[0]!);
  expect(state.players[0]!.role).toBe('replacement');
  expect(observed).toEqual({ role: 'victim', team: 'townsfolk' });
  expect(Object.isFrozen(observed)).toBe(true);
});
