import { describe, expect, it } from 'vitest';
import { createStubDecisionGateway } from '../src/testing/stub-decision-gateway.js';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

function harness() {
  const registry = makeRegistry([
    { id: 'source', team: 'demon', hooks: {} },
    { id: 'restriction', team: 'townsfolk', hooks: { passive: {
      suppressDeath: (ctx, intent, phase) => ctx.ability.active && phase === 'night' && intent.tags.includes('demon-ability'),
    } } },
    { id: 'target', team: 'townsfolk', hooks: {} },
  ]);
  const state = testState('night', 1, [testPlayer(1, { role: 'source' }), testPlayer(2, { role: 'restriction' }), testPlayer(3, { role: 'target' })]);
  const host = createTestHost(state, registry, createStubDecisionGateway([], { autoConfirm: true }));
  const ctx = (seat: number) => host.factory.buildContext(state.players.find(player => player.seat === seat)!);
  return { ...host, state, ctx };
}

describe('generic lethal restrictions', () => {
  it('suppresses piercing demon deaths in preview and settlement alike', async () => {
    const h = harness();
    const target = { seat: 3, alive: true };
    expect(await h.ctx(1).preview.death(target, { tags: ['demon-ability', 'pierce'] })).toEqual({
      state: 'knownProtected', reasons: [{ sourceSeat: 2, roleId: 'restriction' }], protected: true,
    });
    const outcome = await h.ctx(1).kill(target, { tags: ['demon-ability', 'pierce'] });
    expect(outcome.actuallyDied).toEqual([]);
    expect(outcome.preventedBy).toEqual([{ player: { seat: 2, alive: true }, plugin: 'restriction' }]);
    expect(h.state.players[2]!.alive).toBe(true);
  });

  it('leaves unrelated lethal effects and ordinary protection piercing unchanged', async () => {
    const h = harness();
    const target = { seat: 3, alive: true };
    expect(await h.ctx(2).preview.death(target, { tags: ['pierce'] })).toEqual({ state: 'knownUnprotected', reasons: [], protected: false });
    expect((await h.ctx(2).kill(target, { tags: ['pierce'] })).actuallyDied).toEqual([{ seat: 3, alive: false }]);
  });

  it('stops consulting a source whose ability is no longer present', async () => {
    const h = harness();
    h.state.players[1]!.alive = false;
    expect(await h.ctx(1).preview.death({ seat: 3, alive: true })).toEqual({ state: 'knownUnprotected', reasons: [], protected: false });
    expect((await h.ctx(1).kill({ seat: 3, alive: true })).actuallyDied).toEqual([{ seat: 3, alive: false }]);
  });
});
