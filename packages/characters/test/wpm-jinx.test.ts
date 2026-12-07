import { describe, expect, it } from 'vitest';
import { createGameEngine, type GameId, type GrimoireSeat, type RandomSource, type Team } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { interactionDescriptions } from '@ticktale/content/interaction-rules';
import { createTestHost } from '../../core/test/production-test-host.js';
import { testPlayer, testState } from '../../core/test/night-test-kit.js';
import { officialInteractions } from '../src/interactions/index.js';
import { createCharacterRegistry, createOfficialRegistry } from '../src/registry.js';

const automatic = ['magician-spy', 'magician-widow', 'spy-poppy-grower', 'widow-poppy-grower'];
const pending = [
  { id: 'alchemist-widow', roles: ['alchemist', 'widow'], teams: ['townsfolk', 'minion'] },
  { id: 'heretic-widow', roles: ['heretic', 'widow'], teams: ['outsider', 'minion'] },
  { id: 'magician-legion', roles: ['magician', 'legion'], teams: ['townsfolk', 'demon'] },
  { id: 'magician-marionette', roles: ['magician', 'marionette'], teams: ['townsfolk', 'minion'] },
  { id: 'magician-vizier', roles: ['magician', 'vizier'], teams: ['townsfolk', 'minion'] },
  { id: 'magician-wraith', roles: ['magician', 'wraith'], teams: ['townsfolk', 'minion'] },
  { id: 'lil-monsta-magician', roles: ['lilmonsta', 'magician'], teams: ['demon', 'townsfolk'] },
  { id: 'lil-monsta-poppy-grower', roles: ['lilmonsta', 'poppygrower'], teams: ['demon', 'townsfolk'] },
  { id: 'summoner-poppy-grower', roles: ['summoner', 'poppygrower'], teams: ['minion', 'townsfolk'] },
  { id: 'widow-damsel', roles: ['widow', 'damsel'], teams: ['minion', 'outsider'] },
] as const;
const teams: Record<string, Team> = { spy: 'minion', widow: 'minion', imp: 'demon', vortox: 'demon' };

function harness(roles: string[], interactions = officialInteractions, options: { official?: boolean; answers?: unknown[] } = {}) {
  const registry = options.official ? createOfficialRegistry() : createCharacterRegistry(
    [...new Set([...roles, 'spy', 'widow'])].map(id => ({ id, team: teams[id] ?? 'townsfolk', hooks: {} })), interactions);
  const state = testState('night', 1, roles.map((role, index) => testPlayer(index + 1, {
    role, alignment: teams[role] ? 'evil' : 'good',
  })));
  const host = createTestHost(state, registry, createStubDecisionGateway(options.answers ?? [], { autoConfirm: true }));
  const ctx = (seat = 1) => host.factory.buildContext(state.players[seat - 1]!);
  const rows = (): GrimoireSeat[] => ctx().players.map(player => ({
    seat: player.seat, role: player.role, alignment: player.alignment, alive: player.alive,
    drunk: player.status.drunk, poisoned: player.status.poisoned,
    perceivedRole: player.role, deadVoteAvailable: true,
  }));
  const project = (abilityRole = roles[0]!, viewer = ctx()) => {
    const players = rows();
    return viewer.interactions.projectGrimoire?.({ observer: viewer.self.seat, abilityRole, players });
  };
  const acquire = () => registry.get('philosopher')!.hooks.onFirstNight!(host.factory.buildNightContext({
    owner: state.players[1]!, role: 'philosopher', nightNumber: 1,
    night: { insert() {}, suppress() {}, suppressWake() {}, awaken() {} },
  }));
  return { state, ctx, rows, project, acquire };
}

describe('Widow / Poppy Grower / Magician official jinxes', () => {
  it('registers all fourteen official pairs with executable support only for four grimoire rules', () => {
    const related = officialInteractions.all().filter(rule => rule.participants.some(role => ['widow', 'poppygrower', 'magician'].includes(role)));
    expect(related.map(rule => rule.id).sort()).toEqual([...automatic, ...pending.map(pair => pair.id)].sort());
    expect(related.filter(rule => rule.support === 'automatic').map(rule => rule.id).sort()).toEqual([...automatic].sort());
    expect(officialInteractions.forScript(interactionDescriptions.flatMap(rule => rule.participants))).toEqual(interactionDescriptions);
  });

  it.each(['spy', 'widow'])('removes every Demon and Magician token, perception and alignment from the %s grimoire', observer => {
    const h = harness([observer, 'magician', 'imp', 'soldier', 'vortox']);
    const original = h.rows();
    const projected = h.project();
    expect(projected).toEqual([
      original[0], { ...original[1], role: null, alignment: null, perceivedRole: null },
      { ...original[2], role: null, alignment: null, perceivedRole: null }, original[3],
      { ...original[4], role: null, alignment: null, perceivedRole: null },
    ]);
    expect(h.rows()).toEqual(original);
  });

  it.each(['spy', 'widow'])('denies the %s grimoire while a Poppy Grower has their ability', observer => {
    const h = harness([observer, 'poppygrower', 'imp', 'soldier']);
    expect(officialInteractions.get(observer === 'spy' ? 'spy-poppy-grower' : 'widow-poppy-grower')?.hooks.grimoireProjection?.(
      h.ctx(), { observer: 1, abilityRole: observer, players: h.rows() },
    )).toEqual({ denied: true });
    expect(h.project()).toBeUndefined();
  });

  it.each(['magician', 'poppygrower'])('does not apply %s protection to unrelated grimoire abilities', source => {
    const h = harness(['soldier', source, 'imp']);
    expect(h.project('soldier')).toEqual(h.rows());
  });

  it.each(['spy', 'widow'])('uses the borrowed %s ability instead of the observer true role', abilityRole => {
    const hidden = harness(['philosopher', 'magician', 'imp']);
    const borrowed = hidden.ctx().borrow(abilityRole, ['borrowed']);
    expect(hidden.project(abilityRole, borrowed)?.map(row => row.role)).toEqual(['philosopher', null, null]);
    const denied = harness(['philosopher', 'poppygrower', 'imp']);
    expect(denied.project(abilityRole, denied.ctx().borrow(abilityRole, ['borrowed']))).toBeUndefined();
  });

  it.each(['magician', 'poppygrower'])('restores the full grimoire when the %s is dead, drunk, or poisoned', async source => {
    for (const condition of ['dead', 'drunk', 'poisoned'] as const) {
      const h = harness(['spy', source, 'imp']);
      if (condition === 'dead') h.state.players[1]!.alive = false;
      else await h.ctx().update(draft => { draft.effects.create({ target: 2, kind: condition }); });
      expect(h.project()).toEqual(h.rows());
    }
  });

  it('denies access before exposing any partially masked rows when both protections apply', () => {
    const h = harness(['spy', 'magician', 'poppygrower', 'imp']);
    expect(h.project()).toBeUndefined();
  });

  it('a Philosopher with the Magician ability hides both their own seat and the drunk real Magician token', async () => {
    const h = harness(['spy', 'philosopher', 'imp', 'magician'], officialInteractions, { official: true, answers: ['magician'] });
    expect(h.project()).toBeDefined();
    await h.acquire();
    expect(h.ctx(4).self.status.drunk).toBe(true);
    expect(h.project()?.map(row => ({ role: row.role, alignment: row.alignment, perceivedRole: row.perceivedRole }))).toEqual([
      { role: 'spy', alignment: 'evil', perceivedRole: 'spy' },
      { role: null, alignment: null, perceivedRole: null },
      { role: null, alignment: null, perceivedRole: null },
      { role: null, alignment: null, perceivedRole: null },
    ]);
  });

  it('a Philosopher with the Poppy Grower ability denies the grimoire until their impairment', async () => {
    const h = harness(['spy', 'philosopher', 'imp', 'soldier'], officialInteractions, { official: true, answers: ['poppygrower'] });
    expect(h.project()).toEqual(h.rows());
    await h.acquire();
    expect(h.project()).toBeUndefined();
    await h.ctx().update(draft => { draft.effects.create({ target: 2, kind: 'poisoned' }); });
    expect(h.project()).toEqual(h.rows());
  });

  it.each(pending)('blocks $id even when neither character is in play and both plugins are registered', async pair => {
    const registry = createOfficialRegistry();
    pair.roles.forEach((id, index) => { if (!registry.has(id)) registry.register({ id, team: pair.teams[index]!, hooks: {} }); });
    const random: RandomSource = { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items };
    const engine = createGameEngine({ registry, gateway: createStubDecisionGateway([]), random, deferFirstNight: true });
    const base = ['monk', 'chef', 'soldier', 'poisoner', 'imp'];
    await expect(engine.start({ gameId: 'wpm-jinx' as GameId,
      script: { roles: [...base, ...pair.roles], minPlayers: 5, maxPlayers: 5 },
      seats: base.map((role, index) => ({ seat: index + 1, role })),
      options: { spectatorVisibility: 'public' },
    })).rejects.toThrow('Unsupported interaction rules: ' + pair.id);
    expect(engine.initialized).toBe(false);
  });
});
