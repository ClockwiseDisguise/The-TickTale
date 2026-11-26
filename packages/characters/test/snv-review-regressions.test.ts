import { describe, expect, it } from 'vitest';
import { createContextFactory, createDeathResolver, createNightScheduler, runNight, type ContextFactory, type NightScheduler, type PluginState } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';
import { juggler } from '../src/townsfolk/juggler.js';

function harness(roles: string[], answers: unknown[] = []) {
  const registry = createOfficialRegistry();
  registry.register({ id: 'review-quiet', team: 'townsfolk', hooks: {} });
  const state = testState('night', 1, roles.map((role, index) => testPlayer(index + 1, { role, alignment: registry.get(role)!.team === 'minion' || registry.get(role)!.team === 'demon' ? 'evil' : 'good' })));
  const pluginStates = new Map<number, PluginState>(state.players.map(player => [player.seat, {}]));
  let scheduler: NightScheduler | undefined;
  let factory!: ContextFactory;
  const deathResolver = createDeathResolver(state, { registry, buildContext: player => factory.buildContext(player) });
  factory = createContextFactory({ state, registry, pluginStates, deathResolver, gateway: createStubDecisionGateway(answers, { autoConfirm: true }), random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items }, onRoleChanged: seat => scheduler?.rescheduleAfterRoleChange(seat) });
  const ctx = (seat = 1) => factory.buildContext(state.players[seat - 1]!);
  const night = (seat = 1) => factory.buildNightContext({ owner: state.players[seat - 1]!, role: state.players[seat - 1]!.role, nightNumber: state.dayNumber + 1, night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} } });
  const messages = (seat: number) => state.journal.entries.flatMap(entry => entry.event.type === 'information.received' && entry.event.recipientSeat === seat ? [entry.event.actualMessage] : []);
  return { registry, state, ctx, night, messages, run: async () => { scheduler = createNightScheduler(state, registry); scheduler.controlFor(4, 'imp').suppress({ seat: 4, alive: true }); await runNight(state, { registry, scheduler, buildContext: request => factory.buildNightContext(request) }); } };
}

describe('独立审查：换角色生命周期', () => {
  it('麻脸巫婆在第二夜创造厨师后，厨师会在其首夜获得信息', async () => {
    const h = harness(['pithag', 'recluse', 'review-quiet', 'imp', 'review-quiet'], [[2], 'chef']);
    await h.run();
    expect(h.state.players[1]!.role).toBe('chef');
    expect(h.messages(2)).toContainEqual({ type: 'evilNeighborPairs', count: 0 });
  });

  it('已使用的杂耍艺人失去角色后再次获得角色，拥有新的首日猜测机会', async () => {
    const h = harness(['juggler', 'review-quiet', 'review-quiet', 'imp', 'review-quiet']);
    const claim = { player: { seat: 1, alive: true }, claim: { type: 'roleGuess' as const, guesses: [{ target: { seat: 1, alive: true }, role: 'juggler' }] } };
    h.state.phase = 'day';
    await juggler.hooks.onDawn!(h.ctx(), {});
    await juggler.hooks.onPublicClaim!(h.ctx(), claim);
    h.state.phase = 'night'; await juggler.hooks.onNight!(h.night());
    h.state.dayNumber = 2; h.state.phase = 'day';
    await h.ctx(5).changeRole({ seat: 1, alive: true }, 'review-quiet');
    await h.ctx(5).changeRole({ seat: 1, alive: true }, 'juggler');
    await juggler.hooks.onPublicClaim!(h.ctx(), claim);
    h.state.phase = 'night'; await juggler.hooks.onNight!(h.night());
    expect(h.messages(1).filter(message => message.type === 'jugglerCount')).toHaveLength(2);
  });
});
