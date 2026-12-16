import { expect, it } from 'vitest';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

it.each([false, true])('allows explicitly persistent immunity from a disabled binding (granted=%s)', async granted => {
  const guard: CharacterPlugin = { id: 'guard', team: 'minion', hooks: { passive: {
    persistentDeathImmunity: (ctx, intent) => !ctx.ability.active && intent.target.seat === ctx.self.seat,
  } } };
  const registry = makeRegistry([guard, { id: 'controller', team: 'townsfolk', hooks: {} }, { id: 'carrier', team: 'townsfolk', hooks: {} }]);
  const state = testState('day', 1, [testPlayer(1, { role: 'controller' }), testPlayer(2, { role: granted ? 'carrier' : 'guard' })]);
  const host = createTestHost(state, registry);
  const source = host.factory.buildContext(state.players[0]!);
  if (granted) await source.grantAbility!({ seat: 2, role: 'guard' });
  await source.silenceAbility(state.players[1]!);
  await source.kill(state.players[1]!);
  expect(state.players[1]!.alive).toBe(true);
});

it('exposes the actual borrowed suppressor identity without treating silence as poisoning', async () => {
  const registry = makeRegistry(['source', 'borrowed', 'target'].map(id => ({ id, team: 'townsfolk', hooks: {} })));
  const state = testState('night', 0, [testPlayer(1, { role: 'source' }), testPlayer(2, { role: 'target' })]);
  const host = createTestHost(state, registry);
  const grant = await host.factory.buildContext(state.players[0]!).grantAbility!({ role: 'borrowed', statePath: ['borrowed'] });
  await host.factory.buildGrantedContext!(grant).silenceAbility(state.players[1]!);
  const target = host.factory.buildContext(state.players[1]!);
  expect(target.ability.disabledBy).toEqual([expect.objectContaining({ seat: 1, role: 'borrowed' })]);
  expect(target.self.status.poisoned).toBe(false);
});

it('public life announcements use rule-visible life and never resurrect a registered-dead living seat', async () => {
  const registry = makeRegistry([{id: 'carrier', team: 'townsfolk', hooks: {}}]);
  const state = testState('night', 0, [testPlayer(1, {role: 'carrier', registeredDead: true})]);
  const host = createTestHost(state, registry);
  const ctx = host.factory.buildContext(state.players[0]!);
  await ctx.announceLife(state.players[0]!); await ctx.announceLife(state.players[0]!);
  expect(state.journal.entries.filter(entry => entry.event.type === 'life.announced').map(entry => entry.event)).toEqual([{type: 'life.announced', seat: 1, alive: false, atDawn: false}]);
});
