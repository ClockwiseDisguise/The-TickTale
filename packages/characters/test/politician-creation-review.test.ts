import { expect, it } from 'vitest';
import { createInteractionRegistry, evaluateWinCondition } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { makeRegistry, testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { politician } from '../src/outsiders/politician.js';
import { pitHagPolitician } from '../src/interactions/pit-hag/politician.js';

async function fixture(createdByPitHag: boolean) {
  const registry = makeRegistry([politician, { id: 'pithag', team: 'minion', hooks: {} }, { id: 'other', team: 'townsfolk', hooks: {} }]);
  Object.assign(registry, { interactions: createInteractionRegistry([pitHagPolitician], 'review') });
  const state = testState('day', 1, [testPlayer(1, { role: 'pithag', alignment: 'evil' }), testPlayer(2, { role: createdByPitHag ? 'other' : 'politician', alignment: 'evil' })]);
  // 不能转善时不应弹出改变不了胜负的责任裁定。
  const host = createTestHost(state, registry, createStubDecisionGateway(createdByPitHag ? [] : [true]));
  const source = host.factory.buildContext(state.players[0]!);
  if (createdByPitHag) await source.changeRole({ seat: 2, alive: true }, 'politician');
  const outcome = await evaluateWinCondition(state, { registry, buildContext: host.factory.buildContext }, { trigger: 'death', base: { winner: 'good', reason: 'all-demons-dead' } });
  return { state, source, outcome };
}

it('lets an ordinary evil Politician turn good and win when most responsible for evil losing', async () => {
  const h = await fixture(false);
  expect(h.state.players[1]?.alignment).toBe('good');
  expect(h.outcome.verdict?.playerVerdicts?.[2]).toBe('win');
});

it('a Pit-Hag-created evil Politician cannot turn good or obtain a personal win through that blocked change', async () => {
  const h = await fixture(true);
  expect(h.state.players[1]?.alignment).toBe('evil');
  expect(h.outcome.verdict?.playerVerdicts?.[2]).toBe('lose');
  await h.source.changeAlignment({ seat: 2, alive: true }, 'good');
  expect(h.state.players[1]?.alignment).toBe('good');
});
