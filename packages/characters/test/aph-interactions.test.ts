import { expect, it } from 'vitest';
import { createGameEngine, type GameId, type RandomSource, type Team } from '@ticktale/core';
import { createStubDecisionGateway } from '@ticktale/core/testing';
import { interactionDescriptions } from '@ticktale/content/interaction-rules';
import { officialInteractions } from '../src/interactions/index.js';
import { createOfficialRegistry } from '../src/registry.js';

const pending = [
  { id: 'al-hadikhia-princess', owner: 'alhadikhia', role: 'princess', team: 'demon' },
] as const;
const baseRoles = ['monk', 'chef', 'soldier', 'poisoner', 'imp'];
const random: RandomSource = { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items };

function engineFor(extra?: { owner: string; team: Team }) {
  const registry = createOfficialRegistry();
  if (extra) registry.register({ id: extra.owner, team: extra.team, hooks: {} });
  return createGameEngine({ registry, gateway: createStubDecisionGateway([]), random, deferFirstNight: true });
}

const request = (roles: string[]) => ({
  gameId: 'aph-jinx' as GameId,
  script: { roles: [...baseRoles, ...roles], minPlayers: 5, maxPlayers: 5 },
  seats: baseRoles.map((role, index) => ({ seat: index + 1, role })),
  options: { spectatorVisibility: 'public' as const },
});

it('publishes the remaining pending pairs and the implemented Cannibal rule without an invented Harpy rule', () => {
  const related = interactionDescriptions.filter(rule => rule.participants.some(role => ['alsaahir', 'princess', 'harpy'].includes(role)));
  expect(related.filter(rule => rule.support === 'unsupported').map(rule => rule.id)).toEqual(pending.map(rule => rule.id));
  expect(officialInteractions.get('cannibal-princess')?.support).toBe('automatic');
  expect(officialInteractions.get('vizier-alsaahir')?.support).toBe('automatic');
  for (const pair of pending) {
    expect(officialInteractions.get(pair.id)).toMatchObject({
      participants: [pair.owner, pair.role], support: 'unsupported', revision: 'djinn-3669',
      source: { url: 'https://wiki.bloodontheclocktower.com/index.php?title=Djinn&oldid=3669', checkedAt: '2026-12-06' },
    });
    expect(officialInteractions.get(pair.id)?.hooks).toEqual({});
  }
  expect(officialInteractions.forScript(interactionDescriptions.flatMap(rule => rule.participants))).toEqual(interactionDescriptions);
});

it.each(pending)('rejects $id after a future counterpart is registered, even with neither role in play', async pair => {
  const engine = engineFor(pair);
  await expect(engine.start(request([pair.owner, pair.role])))
    .rejects.toThrow('Unsupported interaction rules: ' + pair.id);
  expect(engine.initialized).toBe(false);
});

it.each(pending)('allows either participant of $id without its counterpart', async pair => {
  for (const role of [pair.owner, pair.role]) {
    const engine = engineFor(pair);
    await engine.start(request([role]));
    expect(engine.initialized).toBe(true);
    expect(engine.state.setup.interactionRules?.rules).toEqual([]);
  }
});

it('allows all three implemented roles together without their pending counterparts', async () => {
  const engine = engineFor();
  await engine.start(request(['alsaahir', 'princess', 'harpy']));
  expect(engine.initialized).toBe(true);
  expect(engine.state.setup.interactionRules?.rules).toEqual([]);
});
