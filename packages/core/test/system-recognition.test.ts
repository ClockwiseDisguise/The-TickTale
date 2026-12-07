import { expect, it } from 'vitest';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { SystemAbility } from '../src/system/system-ability.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { createTestHost } from './production-test-host.js';

function setup(plugin: CharacterPlugin = { id: 'test-observer', team: 'townsfolk', hooks: {} }) {
  const systems: SystemAbility[] = ['test-system-a', 'test-system-b'].map(id => ({ id, plan: () => [] }));
  const registry = { ...makeRegistry([plugin, { id: 'test-replacement', team: 'townsfolk', hooks: {} }]), systemAbilities: systems };
  const state = testState('night', 0, [1, 2, 3].map(seat => testPlayer(seat, { role: plugin.id })));
  return { state, ...createTestHost(state, registry) };
}

it('deduplicates requests within one system without dropping an independent system request', () => {
  const { state, factory } = setup();
  const ctx = factory.buildContext(state.players[0]!);
  ctx.systems.request('test-system-a', 'information', 1);
  ctx.systems.request('test-system-a', 'information', 1);
  ctx.systems.request('test-system-b', 'information', 1);
  expect(state.systemRequests?.map(request => request.systemId)).toEqual(['test-system-a', 'test-system-b']);
});

it('keeps original delivery recipients when a modifier changes candidate and recipient lists', async () => {
  const { state, factory } = setup({
    id: 'test-observer', team: 'townsfolk', hooks: {},
    recognition: { project: (_ctx, plan) => ({ ...plan, demons: [2, 3], recipientSeats: [3] }) },
  });
  await factory.runSystemAction('test-system-a', {
    key: 'recognition', actorSeat: 1, order: 1,
    run: async ctx => {
      const plan = ctx.recognition({ audience: 'minions', recipientSeats: [1], demons: [2], minions: [1], nightNumber: 1 });
      expect(plan).toBeDefined();
      await ctx.inform(plan!.recipientSeats, {
        type: 'teamRecognition', audience: plan!.audience,
        demons: plan!.demons.map(seat => ({ seat })), minions: plan!.minions.map(seat => ({ seat })),
      });
    },
  }, 'test-group');
  const receipts = state.journal.entries.filter(entry => entry.event.type === 'information.received');
  expect(receipts).toHaveLength(1);
  expect(receipts[0]?.audience).toEqual({ kind: 'seat', seat: 1 });
});

it('does not accept requests from simulated or replaced ability instances', async () => {
  const { state, factory } = setup();
  const old = factory.buildContext(state.players[0]!);
  old.simulate('test-observer', ['simulated']).systems.request('test-system-a', 'information', 1);
  expect(state.systemRequests ?? []).toEqual([]);
  await old.changeRole({ seat: 1, alive: true }, 'test-replacement');
  old.systems.request('test-system-a', 'information', 1);
  expect(state.systemRequests ?? []).toEqual([]);
});
