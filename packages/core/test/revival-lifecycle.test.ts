import { expect, it } from 'vitest';
import { runNight } from '../src/night/night-pipeline.js';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { createStubDecisionGateway } from '../src/testing/index.js';

it('复活恢复限次但保留配置，并补首夜专属信息及尚未到达的常规能力', async () => {
  const calls: string[] = [];
  const registry = makeRegistry([
    { id: 'reviver', team: 'townsfolk', order: 244, hooks: { onNight: async ctx => {
      calls.push('reviver');
      for (const seat of [2, 3, 4]) await ctx.revive({ seat, alive: false });
    } } },
    { id: 'first', team: 'townsfolk', firstNightOrder: 128, order: 128, hooks: { onFirstNight: async () => { calls.push('first'); } } },
    { id: 'early', team: 'townsfolk', order: 100, hooks: { onNight: async () => { calls.push('early'); } } },
    { id: 'late', team: 'townsfolk', order: 248, hooks: { onNight: async () => { calls.push('late'); } } },
  ]);
  const state = testState('night', 1, ['reviver', 'first', 'early', 'late'].map((role, index) => testPlayer(index + 1, { role, alive: index === 0 })));
  const host = createTestHost(state, registry);
  host.pluginStates.set(2, { usesRemaining: { shot: 0 }, configuration: 'retained' });
  await runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request) });
  expect(calls).toEqual(['reviver', 'first', 'late']);
  expect(host.pluginStates.get(2)).toEqual({ configuration: 'retained' });
  expect(state.players.every(player => player.alive)).toBe(true);
});

it('复活同时恢复模拟能力次数并保留认知配置', async () => {
  const state = testState('night', 1, [testPlayer(1), testPlayer(2, { alive: false })]);
  const host = createTestHost(state, makeRegistry([]));
  host.pluginStates.set(2, { drunk: { disguise: 'professor', simulatedState: { usesRemaining: { professor: 0 }, memo: 'retained' } } });
  await host.factory.buildContext(state.players[0]!).revive({ seat: 2, alive: false });
  expect(host.pluginStates.get(2)).toEqual({ drunk: { disguise: 'professor', simulatedState: { memo: 'retained' } } });
});

it('对活人的复活空操作不恢复已经使用的能力', async () => {
  const state = testState('night', 1, [testPlayer(1), testPlayer(2)]);
  const host = createTestHost(state, makeRegistry([]));
  host.pluginStates.set(2, { usesRemaining: { shot: 0 } });
  await host.factory.buildContext(state.players[0]!).revive({ seat: 2, alive: false });
  expect(host.pluginStates.get(2)?.usesRemaining?.shot).toBe(0);
});

it('夜初已死的玩家复活后重新派生未过时段的模拟行动', async () => {
  const calls: string[] = [];
  const registry = makeRegistry([
    { id: 'reviver', team: 'demon', order: 159, hooks: { onNight: async ctx => { await ctx.revive({ seat: 2, alive: false }); } } },
    { id: 'simulator', team: 'outsider', firstNightOrder: 0, hooks: {
      onFirstNight: async () => {},
      onNightSchedule: () => [{ order: 312, action: async ctx => { calls.push('simulated'); await ctx.choose.player({ prompt: 'simulated', candidates: [{ seat: 1, alive: true }] }); } }],
    } },
  ]);
  const state = testState('night', 2, [testPlayer(1, { role: 'reviver' }), testPlayer(2, { role: 'simulator', alive: false })]);
  const host = createTestHost(state, registry, createStubDecisionGateway([[1]]));
  await runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request) });
  expect(calls).toEqual(['simulated']);
  expect(state.nightAwakened).toContain(2);
});
