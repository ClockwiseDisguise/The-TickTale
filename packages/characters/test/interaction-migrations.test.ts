import { expect, it } from 'vitest';
import { createInteractionRegistry, emptyInteractionRegistry, type CharacterRegistry, type InteractionRule } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { createOfficialRegistry } from '../src/registry.js';

const noNight = { insert() {}, suppress() {}, suppressWake() {}, awaken() {} };
const testRule = (hooks: InteractionRule['hooks']): InteractionRule => ({
  id: 'test-policy', participants: ['goon', 'imp'], revision: '1',
  source: { url: 'https://example.com/policy', checkedAt: '2026-12-06' },
  publicText: '测试策略', support: 'automatic', hooks,
});

function harness(roles: string[], answers: unknown[] = [], registry: CharacterRegistry = createOfficialRegistry()) {
  const state = testState('night', 1, roles.map((role, index) => testPlayer(index + 1, {
    role, alignment: ['minion', 'demon'].includes(registry.get(role)!.team) ? 'evil' : 'good',
  })));
  const host = createTestHost(state, registry, createStubDecisionGateway(answers, { autoConfirm: true }));
  const player = (seat: number) => state.players[seat - 1]!;
  const ctx = (seat = 1) => host.factory.buildContext(player(seat));
  const act = (seat = 1) => registry.get(player(seat).role)!.hooks.onNight!(host.factory.buildNightContext({
    owner: player(seat), role: player(seat).role, nightNumber: 2, night: noNight,
  }));
  const messages = (seat: number) => state.journal.entries.flatMap(entry =>
    entry.event.type === 'information.received' && entry.event.recipientSeat === seat ? [entry.event.actualMessage] : []);
  return { state, host, registry, player, ctx, act, messages };
}

it('Pit Hag creation policy follows the source ability at the real role-change boundary', async () => {
  const h = harness(['pithag', 'assassin', 'monk', 'imp'], [[2]]);
  await h.ctx().changeRole(h.player(2), 'goon');
  await h.ctx(3).choose.player({ prompt: '选择目标', candidates: [h.player(2)] });
  expect(h.player(2).alignment).toBe('evil');
  expect(h.ctx(3).self.status.drunk).toBe(true);
  expect(h.messages(2)).not.toContainEqual(expect.objectContaining({ alignment: 'good' }));
});

it('borrowed Pit Hag creation retains an evil Goon restriction after the source changes role', async () => {
  const h = harness(['philosopher', 'assassin', 'monk', 'imp'], [[2]]);
  const grant = await h.ctx().grantAbility!({ role: 'pithag', statePath: ['borrowed'] });
  await h.host.factory.buildGrantedContext!(grant).changeRole(h.player(2), 'goon');
  await h.ctx(4).changeRole(h.player(1), 'soldier');
  await h.ctx(3).choose.player({ prompt: '选择目标', candidates: [h.player(2)] });
  expect(h.player(2).alignment).toBe('evil');
  expect(h.ctx(3).self.status.drunk).toBe(true);
});

it('an evil Goon creation constraint survives the Pit Hag death', async () => {
  const h = harness(['pithag', 'assassin', 'monk', 'imp', 'soldier'], [[2]]);
  await h.ctx().changeRole(h.player(2), 'goon');
  await h.ctx(4).kill(h.player(1));
  await h.ctx(3).choose.player({prompt: '选择目标', candidates: [h.player(2)]});
  expect(h.player(2).alignment).toBe('evil');
  expect(h.ctx(3).self.status.drunk).toBe(true);
});

it('leaving Goon clears the old instance constraint before an unrelated later Goon ability', async () => {
  const h = harness(['pithag', 'assassin', 'monk', 'imp', 'soldier'], [[2]]);
  await h.ctx().changeRole(h.player(2), 'goon');
  await h.ctx(4).changeRole(h.player(2), 'soldier');
  await h.ctx(4).changeRole(h.player(2), 'goon');
  await h.ctx(3).choose.player({prompt: '选择目标', candidates: [h.player(2)]});
  expect(h.player(2).alignment).toBe('good');
  const audit = h.state.journal.entries.filter(entry => entry.event.type === 'interaction.applied'
    && entry.event.ruleId === 'pit-hag-goon' && entry.event.stage === 'roleChange');
  expect(audit).toHaveLength(2);
  expect(audit.every(entry => entry.audience.kind === 'truth')).toBe(true);
});

it('Chambermaid only consumes future wake predictions authorized by the interaction registry', async () => {
  const registry = { ...createOfficialRegistry(), interactions: emptyInteractionRegistry };
  const h = harness(['chambermaid', 'mathematician', 'soldier', 'imp'], [[2, 3]], registry);
  await h.act();
  expect(h.messages(1)).toContainEqual({ type: 'wokeCount', count: 0 });
});

it('Mastermind retention ends with the Vigormortis when its lifetime exception is absent', async () => {
  const registry = { ...createOfficialRegistry(), interactions: emptyInteractionRegistry };
  const h = harness(['vigormortis', 'mastermind', 'chef', 'soldier', 'monk', 'recluse'], [[2], [3]], registry);
  await h.act();
  expect(h.ctx(2).ability.active).toBe(true);
  h.state.phase = 'day';
  await h.ctx(6).kill(h.player(1), { tags: ['execution'] });
  expect(h.ctx(2).ability.active).toBe(false);
  expect(h.ctx(3).self.status.poisoned).toBe(false);
});

it('Scarlet Woman consults succession policy before changing into a single dead Demon', async () => {
  const interactions = createInteractionRegistry([testRule({ allowsSuccession: () => false })], 'test');
  const h = harness(['scarlet-woman', 'imp', 'chef', 'soldier', 'monk'], [], { ...createOfficialRegistry(), interactions });
  await h.ctx(3).kill(h.player(2));
  expect(h.player(1).role).toBe('scarlet-woman');
  expect(h.messages(1)).toEqual([]);
});

it('Goon still makes its chooser drunk when policy denies the alignment change and sends no false identity', async () => {
  const interactions = createInteractionRegistry([testRule({ allowsAlignmentChange: () => false })], 'test');
  const h = harness(['goon', 'imp', 'soldier'], [[1]], { ...createOfficialRegistry(), interactions });
  await h.ctx(2).choose.player({ prompt: '选择目标', candidates: [h.player(1)] });
  expect(h.player(1).alignment).toBe('good');
  expect(h.ctx(2).self.status.drunk).toBe(true);
  expect(h.messages(1)).toEqual([]);
});
