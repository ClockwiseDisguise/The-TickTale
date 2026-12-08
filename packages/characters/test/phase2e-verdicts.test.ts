import { expect, it } from 'vitest';
import { makeRegistry, testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createTestHost } from '../../core/test/production-test-host.js';
import { evaluateWinCondition } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { heretic } from '../src/outsiders/heretic.js';
import { politician } from '../src/outsiders/politician.js';

it('inverts the final team result once even with two healthy Heretic instances', async () => {
  const registry = makeRegistry([heretic]);
  const state = testState('day', 1, [testPlayer(1, { role: 'heretic' }), testPlayer(2, { role: 'heretic', alive: false })]);
  const host = createTestHost(state, registry);
  expect((await evaluateWinCondition(state, { registry, buildContext: host.factory.buildContext }, {
    trigger: 'death', base: { winner: 'good', reason: 'all-demons-dead' },
  })).verdict).toMatchObject({ winner: 'evil', reason: 'heretic-inverted' });
});

it.each([true, false])('resolves a dead losing Politician by an explicit responsibility ruling (%s)', async responsible => {
  const registry = makeRegistry([politician]);
  const state = testState('day', 1, [testPlayer(1, { role: 'politician', alive: false })]);
  const host = createTestHost(state, registry, createStubDecisionGateway([responsible]));
  const result = await evaluateWinCondition(state, { registry, buildContext: host.factory.buildContext }, {
    trigger: 'death', base: { winner: 'evil', reason: 'two-players-left' },
  });
  expect(result.verdict?.playerVerdicts?.[1]).toBe(responsible ? 'win' : 'lose');
  expect(state.players[0]?.alignment).toBe(responsible ? 'evil' : 'good');
});

it('applies Heretic before asking a Politician who loses under the transformed result', async () => {
  const registry = makeRegistry([heretic, politician]);
  const state = testState('day', 1, [testPlayer(1, { role: 'politician' }), testPlayer(2, { role: 'heretic' })]);
  const host = createTestHost(state, registry, createStubDecisionGateway([true]));
  const result = await evaluateWinCondition(state, { registry, buildContext: host.factory.buildContext }, {
    trigger: 'death', base: { winner: 'good', reason: 'all-demons-dead' },
  });
  expect(result.verdict).toMatchObject({ winner: 'evil', playerVerdicts: { 1: 'win' } });
});
