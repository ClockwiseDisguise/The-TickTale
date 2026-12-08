import { expect, it } from 'vitest';
import { createContextFactory, createDeathResolver, runNight, type ContextFactory, type PluginState } from '../src/index.js';
import { createStubDecisionGateway } from '../src/testing/index.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

function harness() {
  let lost = 0;
  const registry = makeRegistry([
    { id: 'owner', team: 'townsfolk', hooks: {} },
    { id: 'borrowed', team: 'townsfolk', hooks: {} },
    { id: 'controller', team: 'demon', hooks: {} },
    { id: 'minion', team: 'minion', order: 100, hooks: {
      onNight: async ctx => { await ctx.update(draft => { draft.state.acted = true; }); },
      onAbilityLost: async () => { lost++; },
    } },
    { id: 'protected', team: 'townsfolk', hooks: { passive: { deathImmunity: (_ctx, intent) => intent.target.seat === 4 } } },
  ]);
  const state = testState('night', 1, ['owner', 'controller', 'minion', 'protected'].map((role, i) => testPlayer(i + 1, { role })));
  let factory!: ContextFactory;
  const death = createDeathResolver(state, { registry, buildContext: player => factory.buildContext(player) });
  factory = createContextFactory({ state, registry, deathResolver: death, gateway: createStubDecisionGateway([], { autoConfirm: true }),
    pluginStates: new Map<number, PluginState>(state.players.map(player => [player.seat, {}])),
    random: { next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values } });
  return { state, factory, registry, ctx: (seat = 1) => factory.buildContext(state.players[seat - 1]!), lost: () => lost };
}

it('真实继承能力有独立记忆、效果与来源，换角后旧上下文失效', async () => {
  const h = harness(); const original = h.ctx();
  expect(typeof original.grantAbility).toBe('function');
  const grant = await original.grantAbility!({ role: 'borrowed', statePath: ['gain'] });
  const gained = h.factory.buildGrantedContext!(grant);
  expect(gained.ability.mode).toBe('actual');
  expect(gained.self.role).toBe('owner');
  await gained.update(draft => { draft.state.count = 1; });
  expect(original.state.gain).toEqual({ count: 1 });
  await gained.kill({ seat: 3, alive: true });
  expect(h.state.players[2]!.alive).toBe(false);
  await original.changeRole({ seat: 1, alive: true }, 'borrowed');
  expect(gained.ability.active).toBe(false);
});

it('游戏级标志在不同座位间共享，返回值不允许外部改写', async () => {
  const h = harness();
  expect(h.ctx().gameFlags).toBeDefined();
  await h.ctx().gameFlags.set('jump-used', { used: true });
  expect(h.ctx(2).gameFlags.get('jump-used')).toEqual({ used: true });
  expect(Object.isFrozen(h.ctx(2).gameFlags.get('jump-used'))).toBe(true);
});

it('保留死亡能力不会清理爪牙能力且仍真实执行后续夜间行动', async () => {
  const h = harness();
  expect(typeof h.ctx(2).retainAbility).toBe('function');
  await h.ctx(2).retainAbility({ seat: 3, alive: true }, ['minion']);
  await h.ctx(2).kill({ seat: 3, alive: true });
  expect(h.lost()).toBe(0);
  await runNight(h.state, { registry: h.registry, buildContext: request => h.factory.buildNightContext(request) });
  expect(h.ctx(3).state.acted).toBe(true);
  await h.ctx().kill({ seat: 2, alive: true });
  expect(h.ctx(3).ability.active).toBe(false);
});

it('致死替换只在普通死亡所有保护通过后执行', async () => {
  const h = harness(); let replacements = 0;
  await h.ctx().kill({ seat: 4, alive: true }, { replaceLethal: async () => { replacements++; } });
  expect(replacements).toBe(0);
  await h.ctx().kill({ seat: 3, alive: true }, { replaceLethal: async () => { replacements++; } });
  expect(replacements).toBe(1);
  expect(h.state.players[2]!.alive).toBe(true);
});
