import { describe, expect, it } from 'vitest';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import type { RandomSource } from '../src/ports/random-source.js';
import { randomSetupPresets } from '../src/rules/random-setup.js';
import {
  canReserveMinion, expectedSetupCompositionForSeats, feasibleSetupRoles, poolPlans, scriptPlayerLimit, validateGameSetup, validateSetup,
} from '../src/rules/setup.js';
import { makeRegistry } from './night-test-kit.js';

const random: RandomSource = { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items };
const towns = Array.from({ length: 10 }, (_, i) => 'town-' + i);
const seats = (roles: string[]) => roles.map((role, i) => ({ seat: i + 1, role }));
const reservedMinion = 'neighbor';
const plugins: CharacterPlugin[] = [
  ...towns.map(id => ({ id, team: 'townsfolk' as const, hooks: {} })),
  { id: 'neighbor', team: 'minion', setup: { rules: ['demon-neighbor'] }, hooks: {} },
  { id: 'minion', team: 'minion', hooks: {} },
  { id: 'summon', team: 'minion', setup: { noStartingDemon: true, deferDemonNeighbor: true }, hooks: {} },
  { id: 'token', team: 'demon', setup: { virtual: true, noStartingDemon: true, deferDemonNeighbor: true, minionDelta: 1 }, hooks: {} },
  { id: 'demon', team: 'demon', hooks: {} },
  { id: 'collective', team: 'townsfolk', setup: { rules: ['replace-good-with-self'] }, hooks: {} },
];
const registry = makeRegistry(plugins);
const script = { roles: plugins.map(p => p.id), minPlayers: 5, maxPlayers: 15 };
const without = (...excluded: string[]) => ({ ...script, roles: script.roles.filter(id => !excluded.includes(id)) });

describe('reserved Demon-neighbor Minion', () => {
  it.each([
    { source: 'token', count: 5, minion: 'minion', omitted: 'summon' },
    { source: 'summon', count: 10, minion: 'summon', omitted: 'token' },
  ])('previews, draws and validates the $source bag with no placeholder', ({ source, count, minion, omitted }) => {
    const selected = without(omitted);
    const expected = { townsfolk: count - 1, outsider: 0, minion: 1, demon: 0 };
    expect(canReserveMinion(selected, count, [], registry, reservedMinion)).toBe(true);
    expect(expectedSetupCompositionForSeats(count, [], registry, selected.roles, reservedMinion)).toEqual(expected);
    const candidates = feasibleSetupRoles(selected, count, registry, { seat: 1, presets: [], reservedMinion });
    expect(candidates.has(minion)).toBe(true);
    for (const role of ['neighbor', 'demon', 'collective']) expect(candidates.has(role)).toBe(false);
    const drawn = randomSetupPresets(selected, count, registry, random, reservedMinion)!;
    expect(drawn.map(p => p.role)).toContain(minion);
    expect(drawn.map(p => p.role)).not.toContain(reservedMinion);
    const request = { script: selected, seats: drawn, reservedMinion, setupChoices: new Map() };
    const result = validateSetup(request, { registry });
    expect(result).toMatchObject({ ok: true, actual: expected, expected });
    expect(result.virtualRoles).toEqual(source === 'token' ? ['token'] : undefined);
    const players = drawn.map(p => ({ ...p, alignment: p.role === minion ? 'evil' as const : 'good' as const }));
    expect(validateGameSetup({ players, scriptRoles: selected.roles, reservedMinion }, registry).ok).toBe(true);
    expect(validateSetup({ ...request, reservedMinion: undefined }, { registry }).ok).toBe(false);
  });

  it('distinguishes an actual Summoner from the virtual fallback and limits the last Minion slot', () => {
    const presets = seats(['summon']);
    expect(canReserveMinion(without('token'), 9, [], registry, reservedMinion)).toBe(false);
    expect(canReserveMinion(script, 5, presets, registry, reservedMinion)).toBe(false);
    expect(canReserveMinion(script, 10, seats(['demon']), registry, reservedMinion)).toBe(false);
    expect(canReserveMinion(script, 10, seats(['neighbor']), registry, reservedMinion)).toBe(false);
    expect(expectedSetupCompositionForSeats(10, presets, registry, script.roles, reservedMinion)?.minion).toBe(1);
    const candidates = feasibleSetupRoles(script, 10, registry, { seat: 2, presets, reservedMinion });
    expect(candidates.has('minion')).toBe(false);
    expect(candidates.has(towns[0]!)).toBe(true);
    expect(poolPlans(without('token'), 9, registry, reservedMinion)).toEqual([]);
  });

  it('rejects missing, invalid, duplicate and incompatible reservations, and never infers a seated Summoner', () => {
    const good = towns.slice(0, 4);
    const check = (roles: string[], selected = script, role = reservedMinion) =>
      validateSetup({ script: selected, seats: seats(roles), reservedMinion: role }, { registry }).ok;
    expect(check([...good, 'minion'], without('neighbor'))).toBe(false);
    expect(check([...good, 'minion'], script, 'minion')).toBe(false);
    expect(check([...good, 'neighbor'])).toBe(false);
    expect(check([...good.slice(0, 3), 'collective', 'minion'])).toBe(false);
    expect(check([...good.slice(0, 3), 'minion', 'demon'])).toBe(false);
    expect(check([...towns.slice(0, 9), 'minion'], without('token'))).toBe(false);
    expect(check([...good.slice(0, 3), 'minion', 'summon'])).toBe(false);
  });

  it('accepts old positional inputs while new manual and random deals do not propose a placeholder', () => {
    const selected = without('demon', 'token', 'collective');
    const presets = seats(['summon', 'neighbor', ...towns.slice(0, 8)]);
    expect(validateSetup({ script: selected, seats: presets }, { registry }).ok).toBe(true);
    expect(feasibleSetupRoles(script, 10, registry, { seat: 2, presets }).has('neighbor')).toBe(false);
    expect(feasibleSetupRoles(script, 10, registry, { seat: 2, presets: seats(['demon']) }).has('neighbor')).toBe(true);
    expect(feasibleSetupRoles(script, 5, registry, { seat: 5, presets: seats([...towns.slice(0, 3), 'minion']) }).has('neighbor')).toBe(false);
    expect(feasibleSetupRoles(selected, 10, registry).has('neighbor')).toBe(false);
    expect(randomSetupPresets(selected, 10, registry, random)?.map(p => p.role)).not.toContain('neighbor');
  });

  it('allows a script that only works with a reservation, without enabling it for ordinary random draws', () => {
    const selected = { ...without('demon', 'token', 'collective', 'minion'), minPlayers: 10, maxPlayers: 10 };
    expect(scriptPlayerLimit(selected, registry)).toBe(10);
    expect(randomSetupPresets(selected, 10, registry, random)).toBeNull();
    expect(randomSetupPresets(selected, 10, registry, random, reservedMinion)).toHaveLength(10);
    expect(poolPlans(without('minion'), 5, registry, reservedMinion)).toEqual([]);
  });
});
