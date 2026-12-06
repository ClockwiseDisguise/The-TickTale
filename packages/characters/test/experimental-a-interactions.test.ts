import { expect, it } from 'vitest';
import { createGameEngine, type GameId, type RandomSource, type Team } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { interactionDescriptions } from '@ticktale/content/interaction-rules';
import { officialInteractions } from '../src/interactions/index.js';
import { createOfficialRegistry } from '../src/registry.js';

const aRoles = ['noble', 'steward', 'knight', 'shugenja', 'general', 'highpriestess',
  'nightwatchman', 'fisherman', 'acrobat', 'farmer', 'snitch', 'fearmonger', 'xaan', 'ojo'];
const pending = [
  { id: 'plague-doctor-fearmonger', owner: 'plaguedoctor', role: 'fearmonger', team: 'outsider' },
  { id: 'vizier-fearmonger', owner: 'vizier', role: 'fearmonger', team: 'minion' },
  { id: 'leviathan-farmer', owner: 'leviathan', role: 'farmer', team: 'demon' },
  { id: 'riot-farmer', owner: 'riot', role: 'farmer', team: 'demon' },
] as const;
const baseRoles = ['monk', 'chef', 'soldier', 'poisoner', 'imp'];
const random: RandomSource = { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items };

function engineFor(extra?: { owner: string; team: Team }) {
  const registry = createOfficialRegistry();
  // Simulate a future counterpart plugin: its registration alone must not enable a pending jinx.
  if (extra) registry.register({ id: extra.owner, team: extra.team, hooks: {} });
  return createGameEngine({ registry, gateway: createStubDecisionGateway([]), random, deferFirstNight: true });
}

const request = (roles: string[]) => ({
  gameId: 'a-jinx' as GameId,
  script: { roles: [...baseRoles, ...roles], minPlayers: 5, maxPlayers: 5 },
  seats: baseRoles.map((role, index) => ({ seat: index + 1, role })),
  options: { spectatorVisibility: 'public' as const },
});

it('keeps the public catalogue and official registry synchronized, including all four A-group jinxes', () => {
  expect(officialInteractions.forScript(interactionDescriptions.flatMap(rule => rule.participants)))
    .toEqual(interactionDescriptions);
  const related = interactionDescriptions.filter(rule => rule.participants.some(role => aRoles.includes(role)));
  expect(related.map(rule => rule.id)).toEqual(pending.map(rule => rule.id));
  expect(related.every(rule => rule.support === 'unsupported')).toBe(true);
});

it.each(pending)('blocks $id from the complete script even when neither participant is in play', async pair => {
  const engine = engineFor(pair);
  await expect(engine.start(request([pair.owner, pair.role])))
    .rejects.toThrow('Unsupported interaction rules: ' + pair.id);
  expect(engine.initialized).toBe(false);
});

it.each(pending)('does not block a script containing only one participant of $id', async pair => {
  for (const role of [pair.owner, pair.role]) {
    const engine = engineFor(pair);
    await engine.start(request([role]));
    expect(engine.initialized).toBe(true);
    expect(engine.state.setup.interactionRules?.rules).toEqual([]);
  }
});

it('keeps all fourteen implemented A-group roles usable without unavailable counterparts', async () => {
  const engine = engineFor();
  await engine.start(request(aRoles));
  expect(engine.initialized).toBe(true);
  expect(engine.state.setup.interactionRules?.rules).toEqual([]);
});
