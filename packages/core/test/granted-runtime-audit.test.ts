import { expect, it } from 'vitest';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';
import { createStubDecisionGateway } from '../src/testing/stub-decision-gateway.js';
import { createInteractionRegistry } from '../src/interactions/registry.js';
import { activeGrantedAbilities } from '../src/plugin/ability-presence.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { DecisionGateway, DecisionRequest } from '../src/ports/decision-gateway.js';

function fixture(extras: CharacterPlugin[] = [], answers: unknown[] = []) {
  const registry = makeRegistry([{ id: 'source', team: 'minion', hooks: {} }, { id: 'carrier', team: 'demon', hooks: {} },
    { id: 'parent', team: 'townsfolk', hooks: {} }, { id: 'child', team: 'outsider', hooks: {} }, ...extras]);
  const state = testState('night', 0, [testPlayer(1, { role: 'source' }), testPlayer(2, { role: 'carrier' })]);
  const requests: DecisionRequest<unknown>[] = [];
  const stub = createStubDecisionGateway(answers);
  const gateway: DecisionGateway = { ...stub, open: req => { requests.push(req as DecisionRequest<unknown>); return stub.open(req); } };
  const host = createTestHost(state, registry, gateway);
  return { state, registry, host, requests, source: host.factory.buildContext(state.players[0]!), carrier: host.factory.buildContext(state.players[1]!) };
}

it('links a nested grant to the granting ability instance and cascades revocation through persistent children', async () => {
  const lost: string[] = [];
  const h = fixture([{ id: 'child', team: 'outsider', hooks: { onAbilityLost: async ctx => { lost.push(ctx.ability.role); } } }]);
  const parent = await h.source.grantAbility!({ seat: 2, role: 'parent', impairmentMode: 'granter' });
  const child = await h.host.factory.buildGrantedContext!(parent).grantAbility!({ role: 'child', persistAfterGranterDeath: true });
  expect(child.granter).toEqual({ seat: 2, role: 'parent', instanceId: parent.id });
  await h.source.revokeAbility!(parent.id);
  expect(h.state.grantedAbilities).toEqual([]);
  expect(lost).toEqual(['child']);
});

it('cleans effects owned by revoked grants even if a plugin has no cleanup hook', async () => {
  const h = fixture();
  const parent = await h.source.grantAbility!({ seat: 2, role: 'parent' });
  const context = h.host.factory.buildGrantedContext!(parent);
  await context.update(d => { d.effects.create({ target: 1, kind: 'poisoned' }); });
  await h.source.revokeAbility!(parent.id);
  expect(h.source.self.status.poisoned).toBe(false);
});

it('evaluates a nested granter using its own impairment policy', async () => {
  const h = fixture();
  const parent = await h.source.grantAbility!({ seat: 2, role: 'parent', impairmentMode: 'granter' });
  const child = await h.host.factory.buildGrantedContext!(parent).grantAbility!({ role: 'child', impairmentMode: 'granter' });
  await h.source.update(d => { d.effects.create({ target: 2, kind: 'poisoned' }); });
  expect(h.host.factory.buildGrantedContext!(child).ability.impaired).toBe(false);
  await h.source.update(d => { d.effects.create({ target: 1, kind: 'poisoned' }); });
  expect(h.host.factory.buildGrantedContext!(child).ability.impaired).toBe(true);
});

it('keeps hidden ability names out of owner choices and receipts, including chooseFor(self)', async () => {
  const h = fixture([], [[1], [1]]);
  await h.carrier.informPlayer(h.carrier.self, { type: 'identity', role: 'known-disguise', alignment: 'good' });
  const grant = await h.source.grantAbility!({ seat: 2, role: 'parent', hiddenFromOwner: true });
  const context = h.host.factory.buildGrantedContext!(grant);
  await context.choose.player({ prompt: 'SECRET PARENT: choose its target', candidates: h.state.players });
  await context.chooseFor(context.self).player({ prompt: 'SECRET PARENT self choice', candidates: h.state.players });
  expect(h.requests.map(r => r.question)).toEqual([expect.objectContaining({ roleId: 'known-disguise' }), expect.objectContaining({ roleId: 'known-disguise' })]);
  expect(JSON.stringify(h.requests.map(r => r.question))).not.toContain('SECRET');
  const choices = h.state.journal.entries.filter(e => e.audience.kind === 'seat' && e.event.type === 'choice.made');
  expect(choices.every(e => e.event.type === 'choice.made' && e.event.displayRole === 'known-disguise')).toBe(true);
});

it('applies interaction candidate constraints before both single and multiple player questions', async () => {
  const h = fixture([], [[2], [2]]);
  Object.assign(h.registry, { interactions: createInteractionRegistry([{ id: 'filter-test', participants: ['source', 'carrier'], revision: 'test', source: { url: 'https://example.com', checkedAt: '2026-12-08' }, publicText: 'test', support: 'automatic',
    hooks: { playerChoiceCandidates: (_ctx, query) => query.candidates.filter(p => p.seat === 2) } }], 'test') });
  const source = createTestHost(h.state, h.registry, h.host.gateway).factory.buildContext(h.state.players[0]!);
  await source.choose.player({ prompt: 'one', candidates: h.state.players });
  await source.choose.players({ prompt: 'many', count: 1, candidates: h.state.players });
  expect(h.requests.map(r => (r.question as any).candidates)).toEqual([[{ seat: 2, alive: true }], [{ seat: 2, alive: true }]]);
});

it('does not trigger a silenced primary death ability and still runs cleanup', async () => {
  const calls: string[] = [];
  const h = fixture([{ id: 'carrier', team: 'demon', hooks: { onDeath: async () => { calls.push('death'); }, onAbilityLost: async () => { calls.push('cleanup'); } } }]);
  await h.source.silenceAbility!({ seat: 2, alive: true });
  await h.source.kill({ seat: 2, alive: true });
  expect(calls).toEqual(['cleanup']);
});

it('does not leave a nested storyteller grant active after its parent is revoked', async () => {
  const h = fixture();
  const parent = await h.source.grantAbility!({ seat: 0, role: 'parent', persistAfterGranterDeath: true });
  const child = await h.host.factory.buildGrantedContext!(parent).grantAbility!({ seat: 2, role: 'child' });
  expect(child.granter?.instanceId).toBe(parent.id);
  expect(activeGrantedAbilities(h.state, h.registry).map(g => g.id)).toContain(child.id);
  await h.source.revokeAbility!(parent.id);
  expect(activeGrantedAbilities(h.state, h.registry)).toEqual([]);
});

it('rejects recursive ability acquisition before an onSetup grant chain can overflow', async () => {
  const h = fixture();
  const parent = await h.source.grantAbility!({ seat: 2, role: 'parent' });
  const context = h.host.factory.buildGrantedContext!(parent);
  await expect(context.grantAbility!({ role: 'parent' })).rejects.toThrow('recursive');
});

it('keeps nested granted contexts active and inherits simulation impairment', async () => {
  const h = fixture();
  const grant = await h.source.grantAbility!({ seat: 2, role: 'parent', impairmentMode: 'none' });
  const extra = h.host.factory.buildGrantedContext!(grant);
  const child = await extra.grantAbility!({ role: 'child', statePath: ['borrowed'] });
  expect(h.host.factory.buildGrantedContext!(child).ability.active).toBe(true);
  expect(extra.simulate('child', ['simulated']).ability.impaired).toBe(true);
});

it('revokes a dying grant source subtree but preserves a death-triggered persistent grandchild', async () => {
  const h = fixture();
  const parent = await h.source.grantAbility!({ seat: 2, role: 'parent' });
  const extra = h.host.factory.buildGrantedContext!(parent);
  const child = await extra.grantAbility!({ seat: 0, role: 'child', persistAfterGranterDeath: true });
  await h.source.kill({ seat: 2, alive: true });
  expect(activeGrantedAbilities(h.state, h.registry).map(g => g.id)).toEqual([child.id]);
  await h.source.revokeAbility!(parent.id, 'roleChange');
  expect(activeGrantedAbilities(h.state, h.registry)).toEqual([]);
});

it('suspends an already-created effect while its source ability is silenced and restores it when silence is impaired', async () => {
  const h = fixture();
  await h.carrier.update(d => { d.effects.create({ target: 2, kind: 'poisoned', key: 'lasting' }); });
  expect(h.carrier.self.status.poisoned).toBe(true);
  await h.source.silenceAbility!({ seat: 2, alive: true });
  expect(h.carrier.self.status.poisoned).toBe(false);
  await h.source.releaseSilencedAbilities!();
  expect(h.carrier.self.status.poisoned).toBe(true);
});
