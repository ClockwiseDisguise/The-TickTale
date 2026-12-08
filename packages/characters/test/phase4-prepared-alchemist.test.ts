import {expect, it} from 'vitest';
import {createGameEngine, validateSetup, type CharacterPlugin, type GameId} from '@ticktale/core';
import {createStubDecisionGateway} from '@ticktale/core/testing';
import {officialInteractions} from '../src/interactions/index.js';
import {makeRegistry} from '../../core/test/night-test-kit.js';
import {alchemist} from '../src/townsfolk/alchemist.js';
import {summoner} from '../src/minions/summoner.js';
const roles: CharacterPlugin[] = [alchemist, summoner, {id: 'demon', team: 'demon', hooks: {}}, {id: 'minion', team: 'minion', hooks: {}},
  ...Array.from({length: 3}, (_, i) => ({id: `town-${i}`, team: 'townsfolk' as const, hooks: {}}))];
const registry = makeRegistry(roles);
it('an explicit Alchemist ability preparation declares the no-Demon bag before initialization', () => {
  const result = validateSetup({script: {roles: roles.map(p => p.id), minPlayers: 5, maxPlayers: 5},
    seats: ['alchemist', 'town-0', 'town-1', 'town-2', 'minion'].map((role, i) => ({seat: i + 1, role})),
    setupChoices: new Map([[1, {ability: 'summoner'}]])}, {registry});
  expect(result.issues).toEqual([]);
});
it('ordinary Alchemist setup keeps its previous composition without requiring a new preparation answer', () => {
  const result = validateSetup({script: {roles: roles.map(p => p.id), minPlayers: 5, maxPlayers: 5},
    seats: ['alchemist', 'town-0', 'town-1', 'minion', 'demon'].map((role, i) => ({seat: i + 1, role})), setupChoices: new Map()}, {registry});
  expect(result.issues).toEqual([]);
});
it('the engine initializes a prepared Alchemist Summoner without a Demon or Summoner bluffs', async () => {
  Object.assign(registry, {interactions: officialInteractions});
  const engine = createGameEngine({registry, gateway: createStubDecisionGateway([], {autoConfirm: true}),
    random: {next: () => 0, int: min => min, pick: values => values[0]!, shuffle: values => values}});
  await engine.start({gameId: 'prepared-alchemist' as GameId, script: {roles: roles.map(p => p.id), minPlayers: 5, maxPlayers: 5},
    seats: ['alchemist', 'town-0', 'town-1', 'town-2', 'minion'].map((role, i) => ({seat: i + 1, role})),
    setupChoices: new Map([[1, {ability: 'summoner'}]]), options: {spectatorVisibility: 'public'}});
  expect(engine.state.status).toBe('running');
  expect(engine.state.grantedAbilities).toEqual(expect.arrayContaining([expect.objectContaining({seat: 1, role: 'summoner'})]));
  expect(engine.state.journal.entries.some(entry => entry.event.type === 'information.received' && entry.event.actualMessage.type === 'demonBluffs')).toBe(false);
});
