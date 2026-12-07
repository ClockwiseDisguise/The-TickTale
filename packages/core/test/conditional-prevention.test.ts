import { expect, it } from 'vitest';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

it('结算裁定只在实际非穿透死亡中运行，预览不询问', async () => {
  let decisions = 0;
  const registry = makeRegistry([{ id: 'guard', team: 'townsfolk', hooks: { onPreventDeath: async () => { decisions++; return true; } } }]);
  const state = testState('day', 1, [testPlayer(1), testPlayer(2, { role: 'guard' })]);
  const host = createTestHost(state, registry);
  expect(await host.factory.buildContext(state.players[1]!).preview.death({ seat: 1, alive: true }, { tags: ['execution'] })).toMatchObject({ protected: false, state: 'needsRuling' });
  expect(decisions).toBe(0);
  await host.deathResolver.submit({ target: { seat: 1, alive: true }, source: 'test' as never, sourceSeat: null, tags: ['execution'] });
  expect(state.players[0]!.alive).toBe(true);
  expect(decisions).toBe(1);
  await host.deathResolver.submit({ target: { seat: 1, alive: true }, source: 'test' as never, sourceSeat: null, tags: ['pierce'] });
  expect(state.players[0]!.alive).toBe(false);
  expect(decisions).toBe(1);
});

it('已有确定保护时不再请求条件裁定，也不触发自身免死', async () => {
  let decisions = 0;
  let own = 0;
  const registry = makeRegistry([
    { id: 'guard', team: 'townsfolk', hooks: { passive: { deathImmunity: () => true }, onPreventDeath: async () => { decisions++; return true; } } },
    { id: 'victim', team: 'townsfolk', hooks: { onWillDeath: async () => { own++; return true; } } },
  ]);
  const state = testState('day', 1, [testPlayer(1, { role: 'victim' }), testPlayer(2, { role: 'guard' })]);
  const host = createTestHost(state, registry);
  await host.deathResolver.submit({ target: { seat: 1, alive: true }, source: 'test' as never, sourceSeat: null, tags: ['execution'] });
  expect(state.players[0]!.alive).toBe(true);
  expect(decisions).toBe(0);
  expect(own).toBe(0);
});
