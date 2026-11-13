import { describe, expect, it } from 'vitest';
import { hasAnyMalady, hasMalady, statusOf } from '../src/domain/status.js';
import { abilityIdentityFor, createEffectRuntime } from '../src/status/effect-runtime.js';
import { testPlayer, testState } from './night-test-kit.js';
import { impair } from './effect-fixture.js';
import type { EffectId } from '../src/status/status-effects.js';
describe('explicit domain status', () => {
  it('reports healthy and dead truth independently of effects', () => {
    const player = testPlayer(1);
    expect(statusOf(player)).toEqual({ alive: true, drunk: false, poisoned: false });
    expect(hasAnyMalady(player)).toBe(false);
    player.alive = false;
    expect(statusOf(player)).toEqual({ alive: false, drunk: false, poisoned: false });
  });
  it('uses explicit kind independently of source alignment and counts overlapping active effects', async () => {
    const player = testPlayer(1, { alignment: 'good' });
    const game = testState('night', 0, [player]);
    const runtime = createEffectRuntime(game, async () => {});
    const source = abilityIdentityFor(player);
    let first!: EffectId; let second!: EffectId;
    await runtime.update(source, {}, draft => { first = draft.effects.create({ target: 1, kind: 'poisoned' }); second = draft.effects.create({ target: 1, kind: 'poisoned' }); });
    expect(hasMalady(player, 'poisoned')).toBe(true);
    expect(hasMalady(player, 'drunk')).toBe(false);
    await runtime.update(source, {}, draft => draft.effects.end(first));
    expect(hasMalady(player, 'poisoned')).toBe(true);
    await runtime.update(source, {}, draft => draft.effects.suspend(second, { reason: 'test' }));
    expect(hasAnyMalady(player)).toBe(false);
    await runtime.update(source, {}, draft => draft.effects.resume(second, { reason: 'test' }));
    expect(hasAnyMalady(player)).toBe(true);
    await runtime.update(source, {}, draft => draft.effects.purify(1));
    expect(hasAnyMalady(player)).toBe(false);
  });
  it('retains both kinds when the player dies', () => {
    const player = testPlayer(1); impair(player, 'drunk'); impair(player, 'poisoned'); player.alive = false;
    expect(statusOf(player)).toEqual({ alive: false, drunk: true, poisoned: true });
  });
});
