import { expect, it } from 'vitest';
import { runNight } from '../src/night/night-pipeline.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import { createStubDecisionGateway } from '../src/testing/index.js';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { recordGameEvent } from '../src/journal/index.js';

it('事件回溯保留死亡时角色，不因后续换角重写历史', async () => {
  const registry = makeRegistry([{ id: 'outsider', team: 'outsider', hooks: {} }, { id: 'minion', team: 'minion', hooks: {} }]);
  const state = testState('day', 2, [testPlayer(1, { role: 'outsider' }), testPlayer(2)]);
  const host = createTestHost(state, registry, createStubDecisionGateway());
  await host.deathResolver.submit({ target: { seat: 1, alive: true }, source: 'test' as never, sourceSeat: null, tags: ['execution'] });
  await host.factory.buildContext(state.players[1]!).changeRole({ seat: 1, alive: false }, 'minion');
  recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'public.claim', seat: 2, claim: { type: 'custom', tag: 'gossip', text: 'test' } } });
  expect(host.factory.buildContext(state.players[1]!).history).toMatchObject({
    deaths: [{ day: 2, phase: 'day', seat: 1, role: 'outsider', team: 'outsider', tags: ['execution'] }],
    claims: [{ day: 2, phase: 'day', seat: 2, claim: { type: 'custom', tag: 'gossip', text: 'test' } }],
  });
});

it('只记录自身能力选择或获知信息，外部告知和说书人裁定不算夜醒', async () => {
  let observed: readonly number[] | undefined;
  const plugins: CharacterPlugin[] = [
    { id: 'chooser', team: 'townsfolk', order: 10, hooks: { onNight: async ctx => {
      await ctx.choose.player({ prompt: 'choose', candidates: [{ seat: 2, alive: true }] });
      await ctx.informPlayer({ seat: 4, alive: true }, { type: 'playerRole', player: { seat: 1 }, role: 'chooser' });
    } } },
    { id: 'silent', team: 'townsfolk', order: 20, hooks: { onNight: async ctx => {
      await ctx.storyteller.decide({ type: 'choosePlayer', prompt: 'adjudicate', candidates: [], count: { min: 0, max: 0 } });
    } } },
    { id: 'informer', team: 'townsfolk', order: 30, hooks: { onNight: async ctx => { await ctx.inform({ type: 'evilNeighborCount', count: 0 }); } } },
    { id: 'observer', team: 'townsfolk', order: 40, hooks: { onNight: async ctx => { observed = ctx.nightAwakened; } } },
  ];
  const registry = makeRegistry(plugins);
  const state = testState('night', 1, [testPlayer(1, { role: 'chooser' }), testPlayer(2, { role: 'silent' }), testPlayer(3, { role: 'informer' }), testPlayer(4), testPlayer(5, { role: 'observer' })]);
  const host = createTestHost(state, registry, createStubDecisionGateway([[2], []]));
  await runNight(state, { registry, buildContext: request => host.factory.buildNightContext(request) });
  expect(observed).toEqual([1, 3]);
  expect(host.factory.buildContext(state.players[0]!).clock).toEqual({ phase: 'night', dayNumber: 1, nightNumber: 2 });
});

it('压夜醒不计数，模拟选择计入真实拥有者，每夜重新开始观察', async () => {
  const observations: (readonly number[])[] = [];
  const registry = makeRegistry([
    { id: 'controller', team: 'townsfolk', order: 1, hooks: { onNight: async ctx => { ctx.night.suppressWake({ seat: 2, alive: true }); } } },
    { id: 'suppressed', team: 'townsfolk', order: 2, hooks: { onNight: async ctx => { await ctx.inform({ type: 'evilNeighborCount', count: 0 }); } } },
    { id: 'simulator', team: 'outsider', order: 3, hooks: { onNight: async ctx => {
      await ctx.simulate('suppressed', ['simulation']).choose.player({ prompt: 'simulated', candidates: [{ seat: 1, alive: true }] });
    } } },
    { id: 'observer', team: 'townsfolk', order: 4, hooks: { onNight: async ctx => { observations.push(ctx.nightAwakened); } } },
  ]);
  const state = testState('night', 1, ['controller', 'suppressed', 'simulator', 'observer'].map((role, i) => testPlayer(i + 1, { role })));
  const host = createTestHost(state, registry, createStubDecisionGateway([[1]]));
  const deps = { registry, buildContext: (request: Parameters<typeof host.factory.buildNightContext>[0]) => host.factory.buildNightContext(request) };
  await runNight(state, deps);
  registry.register({ id: 'simulator', team: 'outsider', hooks: {} });
  state.dayNumber++;
  await runNight(state, deps);
  expect(observations).toEqual([[3], []]);
});
