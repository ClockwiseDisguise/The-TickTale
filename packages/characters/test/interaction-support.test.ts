import { expect, it } from 'vitest';
import { createGameEngine, type GameId } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { interactionDescriptions } from '@ticktale/content/interaction-rules';
import { officialInteractions } from '../src/interactions/index.js';
import { createOfficialRegistry } from '../src/registry.js';

const baseRoles = ['monk', 'chef', 'soldier', 'poisoner', 'imp'];
const unsupported = interactionDescriptions.filter(rule => rule.support === 'unsupported');

function engineFor(participants: readonly string[]) {
  const registry = createOfficialRegistry();
  for (const id of participants) {
    if (!registry.has(id)) registry.register({ id, team: 'townsfolk', hooks: {} });
  }
  return createGameEngine({ registry, gateway: createStubDecisionGateway([]), deferFirstNight: true,
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items } });
}

const request = (roles: readonly string[]) => ({ gameId: 'interaction-admission' as GameId,
  script: { roles: [...new Set([...baseRoles, ...roles])], minPlayers: 5, maxPlayers: 5 },
  seats: baseRoles.map((role, index) => ({ seat: index + 1, role })),
  options: { spectatorVisibility: 'public' as const },
});

it('keeps the complete public interaction catalogue synchronized with the executable registry', () => {
  const registry = createOfficialRegistry();
  expect(unsupported).toEqual([]);
  expect(officialInteractions.forScript(registry.all().map(role => role.id)))
    .toEqual(interactionDescriptions);
});

it.each(unsupported)('blocks unsupported $id even when its participants are registered but not seated', async rule => {
  const engine = engineFor(rule.participants);
  await expect(engine.start(request(rule.participants))).rejects.toThrow('Unsupported interaction rules: ' + rule.id);
  expect(engine.initialized).toBe(false);
});

it.each(unsupported)('allows either participant of unsupported $id when its counterpart is absent from the script', async rule => {
  for (const participant of rule.participants) {
    const engine = engineFor(rule.participants);
    await engine.start(request([participant]));
    expect(engine.initialized).toBe(true);
    expect(engine.state.setup.interactionRules?.rules).toEqual([]);
  }
});
