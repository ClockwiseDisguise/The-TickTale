import { expect, it } from 'vitest';
import { createInteractionRegistry } from '@ticktale/core';
import { makeRegistry, testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { heretic } from '../src/outsiders/heretic.js';
import { hereticExclusionInteractions } from '../src/interactions/heretic/rules.js';

it.each(['baron','godfather','lleech','pithag','spy','widow','humeiniang'])('a Hermit inherits the Heretic / %s setup restriction', partner => {
  const rule = hereticExclusionInteractions.find(r => r.participants.includes(partner))!;
  const registry = makeRegistry([heretic, { id: 'hermit', team: 'outsider', hooks: {} }, { id: partner, team: 'minion', hooks: {} }]);
  expect(rule.hooks.setupAllowed!({ scriptRoles: ['hermit','heretic',partner], registry, seats: [{ seat: 1, role: 'hermit' }, { seat: 2, role: partner }] })).toBe(false);
  expect(rule.hooks.setupAllowed!({ scriptRoles: ['hermit',partner], registry, seats: [{ seat: 1, role: 'hermit' }, { seat: 2, role: partner }] })).toBe(true);
});

it('blocks creating a forbidden counterpart while a Hermit holds the Heretic ability', async () => {
  const registry = makeRegistry([heretic, { id: 'hermit', team: 'outsider', hooks: {} }, { id: 'other', team: 'townsfolk', hooks: {} }, { id: 'spy', team: 'minion', hooks: {} }]);
  Object.assign(registry, { interactions: createInteractionRegistry(hereticExclusionInteractions, 'hermit-review') });
  const state = testState('night', 0, [testPlayer(1, { role:'hermit' }), testPlayer(2, { role:'other' })]);
  const host = createTestHost(state, registry);
  const ctx = host.factory.buildContext(state.players[0]!);
  await ctx.grantAbility!({ role:'heretic' });
  await expect(ctx.changeRole({seat:2,alive:true}, 'spy')).rejects.toThrow();
  expect(state.players[1]?.role).toBe('other');
});

it('rejects and removes a direct Heretic grant when a forbidden counterpart is already in play', async () => {
  const registry = makeRegistry([heretic, { id:'other',team:'townsfolk',hooks:{} }, {id:'spy',team:'minion',hooks:{}}]);
  Object.assign(registry, { interactions:createInteractionRegistry(hereticExclusionInteractions,'hermit-review') });
  const state = testState('night',0,[testPlayer(1,{role:'other'}),testPlayer(2,{role:'spy'})]);
  const host = createTestHost(state,registry);
  await expect(host.factory.buildContext(state.players[0]!).grantAbility!({role:'heretic'})).rejects.toThrow();
  expect(state.grantedAbilities ?? []).toEqual([]);
});
