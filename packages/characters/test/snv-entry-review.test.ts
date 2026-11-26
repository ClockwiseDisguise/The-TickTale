import { expect, it } from 'vitest';
import { createGameLoop } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';

it('独立审查：今天已有一次标准处决后，疯狂裁定不能再进行第二次处决', async () => {
  const registry = createOfficialRegistry();
  const state = testState('day', 1, ['artist', 'savant', 'mutant', 'imp', 'poisoner'].map((role, index) => testPlayer(index + 1, { role, alignment: index >= 3 ? 'evil' : 'good' })));
  const gateway = createStubDecisionGateway([{ execute: true }], { autoConfirm: true });
  const host = createTestHost(state, registry, gateway);
  const loop = createGameLoop({ state, registry, gateway, contexts: host.factory, deathResolver: host.deathResolver });
  state.dayState.nominations = [{ nominator: 1, nominee: 2, votes: 3, result: 'passed' }];
  state.dayState.pendingExecution = 2;
  await loop.execute();
  await loop.judgeMadness(3, '坚持证明自己是外来者', 'after-daily-execution').catch(() => {});
  expect(state.journal.entries.filter(entry => entry.event.type === 'execution.resolved')).toHaveLength(1);
  expect(state.players[2]!.alive).toBe(true);
});
