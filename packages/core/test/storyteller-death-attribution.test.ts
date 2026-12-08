import { describe, expect, it } from 'vitest';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { STORYTELLER_SEAT } from '../src/plugin/granted-ability.js';
import { journalEntrySchema } from '../src/journal/index.js';

describe('storyteller granted passive death attribution', () => {
  it.each(['protection', 'piercing', 'restriction'] as const)('serializes %s with no fictitious player seat', async mode => {
    const registry = makeRegistry([
      { id: 'source', team: 'townsfolk', hooks: {} }, { id: 'target', team: 'townsfolk', hooks: {} },
      { id: 'passive', team: 'minion', hooks: { passive: mode === 'restriction' ? { suppressDeath: () => true } : { deathImmunity: () => true } } },
    ]);
    const state = testState('night', 0, [testPlayer(1, { role: 'source' }), testPlayer(2, { role: 'target' })]);
    const host = createTestHost(state, registry);
    await host.factory.buildContext(state.players[0]!).grantAbility!({ seat: STORYTELLER_SEAT, role: 'passive', impairmentMode: 'none' });
    await host.deathResolver.submit({ target: state.players[1]!, source: 'test' as never, sourceSeat: null, tags: mode === 'piercing' ? ['pierce'] : [] });
    expect(state.players.map(p => p.seat)).toEqual([1, 2]);
    expect(state.players[1]!.alive).toBe(mode !== 'piercing');
    const receipt = state.journal.entries.findLast(e => e.event.type === 'death.resolved');
    expect(journalEntrySchema.safeParse(receipt).success).toBe(true);
    if (receipt?.event.type !== 'death.resolved') throw new Error('missing death settlement');
    expect(mode === 'piercing' ? receipt.event.bypassedPreventions : receipt.event.preventedBy).toEqual([{ seat: null, role: 'passive' }]);
  });
});
