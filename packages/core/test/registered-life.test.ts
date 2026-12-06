import { expect, it } from 'vitest';
import { assertCanNominate } from '../src/day/nomination.js';
import { testPlayer, testState } from './night-test-kit.js';
import { createTestHost } from './production-test-host.js';
import { makeRegistry } from './night-test-kit.js';
import { submitPublicClaim } from '../src/day/public-claim.js';
import { createDayBus } from '../src/day/day-bus.js';
import { recordGameEvent } from '../src/journal/index.js';

it('规则已死但真实活着的玩家不可提名，插件仍能区分真实生死', () => {
  const state = testState('day', 1, [testPlayer(1, { registeredDead: true, votes: 1 }), testPlayer(2)]);
  expect(() => assertCanNominate(state, { nominator: 1, nominee: 2 })).toThrow('dead');
  const host = createTestHost(state, makeRegistry([]));
  const ctx = host.factory.buildContext(state.players[0]!);
  expect(ctx.self.alive).toBe(true);
  expect(ctx.players[0]).toMatchObject({ alive: false, actualAlive: true });
});

it('规则已死者不能通过普通声明受理探测真实生死', async () => {
  const state = testState('day', 1, [testPlayer(1, { registeredDead: true, votes: 1 }), testPlayer(2)]);
  recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 1, alive: false } });
  const registry = makeRegistry([]);
  const host = createTestHost(state, registry);
  const bus = createDayBus(state, { registry, buildContext: player => host.factory.buildContext(player) });
  await expect(submitPublicClaim(state, { player: 1, claim: { type: 'custom', tag: 'gossip', text: 'test' } }, { bus })).rejects.toThrow('dead');
});
