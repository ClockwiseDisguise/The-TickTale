import { describe, expect, it } from 'vitest';
import { baseSetupComposition, expectedSetupComposition, expectedSetupCompositionForSeats, validateSetup } from '../src/rules/setup.js';
import { validateGameSetup } from '../src/rules/game-setup.js';
import { feasibleSetupRoles, randomSetupPresets } from '../src/rules/random-setup.js';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import { makeRegistry } from './night-test-kit.js';

function standard() {
  const roles: CharacterPlugin[] = [
    { id: 'town-1', team: 'townsfolk', hooks: {} },
    { id: 'town-2', team: 'townsfolk', hooks: {} },
    { id: 'town-3', team: 'townsfolk', hooks: {} },
    { id: 'minion', team: 'minion', hooks: {} },
    { id: 'demon', team: 'demon', hooks: {} },
  ];
  const registry = makeRegistry(roles);
  const request = {
    script: { roles: roles.map((role) => role.id), minPlayers: 5, maxPlayers: 15 },
    seats: roles.map((role, index) => ({ seat: index + 1, role: role.id })),
  };
  return { registry, request };
}

describe('integrated setup API', () => {
  it('哨兵使手动候选、配比预览、随机分配和开局校验都允许额外一名外来者', () => {
    const { registry, request } = standard();
    registry.register({ id: 'wanderer', team: 'outsider', hooks: {} });
    const { script, seats } = request;
    script.roles[0] = 'wanderer';
    seats[0]!.role = 'wanderer';
    const fabled = ['sentinel'];
    const edit = { seat: 1, presets: seats.slice(1) };
    expect(feasibleSetupRoles(script, 5, registry, edit)).not.toContain('wanderer');
    expect(feasibleSetupRoles(script, 5, registry, { ...edit, fabled })).toContain('wanderer');
    expect(expectedSetupCompositionForSeats(5, seats, registry, script.roles, undefined, fabled))
      .toEqual({ townsfolk: 2, outsider: 1, minion: 1, demon: 1 });
    expect(validateSetup(request, { registry }).ok).toBe(false);
    const drawn = randomSetupPresets(script, 5, registry, {
      next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => [...items],
    }, undefined, fabled);
    expect(drawn).toHaveLength(5);
    expect(validateSetup({ script, seats: drawn!, fabled }, { registry }).ok).toBe(true);
  });

  it('preserves script bounds and permits an unassigned not-yet-implemented script candidate', () => {
    const { registry, request } = standard();
    request.script.roles.push('future-role');
    expect(validateSetup(request, { registry }).ok).toBe(true);
    request.script.minPlayers = 6;
    expect(validateSetup(request, { registry }).issues.map((issue) => issue.code)).toContain('player-count-out-of-range');
  });

  it('does not expose mutable shared base table entries', () => {
    const base = baseSetupComposition(5)!;
    try {
      Object.assign(base, { townsfolk: 99 });
      expect(baseSetupComposition(5)).toEqual({ townsfolk: 3, outsider: 0, minion: 1, demon: 1 });
    } finally {
      Object.assign(base, { townsfolk: 3 });
    }
  });

  it('reuses an existing outsider slot for a required damsel across both query and validation', () => {
    const { registry, request } = standard();
    registry.register({ id: 'town-1', team: 'townsfolk', hooks: {}, setup: { extraRoles: ['damsel'] } });
    registry.register({ id: 'damsel', team: 'outsider', hooks: {} });
    request.seats.push({ seat: 6, role: 'damsel' });
    const expected = { townsfolk: 3, outsider: 1, minion: 1, demon: 1 };
    expect(expectedSetupComposition(6, request.seats.map((seat) => seat.role), registry)).toEqual(expected);
    expect(validateSetup(request, { registry })).toMatchObject({ ok: true, expected });
  });

  it('accepts a negative outsider adjustment at the zero lower bound', () => {
    const { registry, request } = standard();
    registry.register({ id: 'demon', team: 'demon', hooks: {}, setup: { outsiderDelta: -1 } });
    expect(validateSetup(request, { registry }).ok).toBe(true);
    expect(expectedSetupComposition(5, ['demon'], registry)).toEqual({ townsfolk: 3, outsider: 0, minion: 1, demon: 1 });
  });

  it('rejects two off-script roles mutually claiming each other as required extras', () => {
    const { registry, request } = standard();
    request.script.roles = ['town-3', 'minion', 'demon'];
    registry.register({ id: 'town-1', team: 'townsfolk', hooks: {}, setup: { extraRoles: ['town-2'] } });
    registry.register({ id: 'town-2', team: 'townsfolk', hooks: {}, setup: { extraRoles: ['town-1'] } });
    expect(validateSetup(request, { registry }).issues.filter((issue) => issue.code === 'role-not-in-script')).toHaveLength(2);
  });

  it('validates active plugin contracts before interpreting setup', () => {
    const { registry, request } = standard();
    registry.register({ id: 'town-1', team: 'townsfolk', hooks: { onFirstNight: true } } as unknown as CharacterPlugin);
    expect(validateSetup(request, { registry }).issues.map((issue) => issue.code)).toContain('invalid-character-contract');
  });

  it('preserves required-role diagnostics with the required role type rather than the owner type', () => {
    const { registry, request } = standard();
    registry.register({ id: 'town-1', team: 'townsfolk', hooks: {}, setup: { extraRoles: ['damsel'] } });
    registry.register({ id: 'damsel', team: 'outsider', hooks: {} });
    expect(validateSetup(request, { registry }).issues.find((issue) => issue.code === 'missing-extra-role')).toMatchObject({
      role: 'damsel', requiredBy: 'town-1', team: 'outsider',
    });
  });

  it('requires explicit variable choices and gives no unique preview when a choice is missing', () => {
    const { registry, request } = standard();
    registry.register({ id: 'minion', team: 'minion', hooks: {}, setup: { outsiderDelta: [-1, 1] } });
    const result = validateSetup(request, { registry });
    expect(result.issues.map((issue) => issue.code)).toContain('setup-choice-required');
    expect(expectedSetupComposition(5, ['minion'], registry)).toBeNull();
    expect(validateSetup({ ...request, outsiderChoices: new Map([[4, -1]]) }, { registry }).ok).toBe(true);
  });

  it.each([0, 1])('generates the explicit variable outsider adjustment %i when its plan is selected', adjustment => {
    const { registry, request } = standard();
    registry.register({ id: 'town-1', team: 'townsfolk', hooks: {}, setup: { outsiderDelta: [0, 1] } });
    registry.register({ id: 'outsider', team: 'outsider', hooks: {} });
    request.script.roles.push('outsider');
    expect(feasibleSetupRoles(request.script, 5, registry)).toContain('town-1');
    const presets = randomSetupPresets(request.script, 5, registry, {
      next: () => 0, int: min => min, pick: items => items[0]!,
      shuffle: items => adjustment === 0 ? items : [...items].reverse(),
    });
    expect(presets?.find(preset => preset.role === 'town-1')).toMatchObject({ outsiderAdjustment: adjustment });
    expect(presets?.filter(preset => preset.role === 'outsider')).toHaveLength(adjustment);
  });

  it('does not guess a single composition for arbitrary outsiders or majority roles', () => {
    const { registry } = standard();
    registry.register({ id: 'minion', team: 'minion', hooks: {}, setup: { outsiderDelta: 'any' } });
    expect(expectedSetupComposition(7, ['minion'], registry)).toBeNull();
    registry.register({ id: 'demon', team: 'demon', hooks: {}, setup: { rules: ['majority-self'] } });
    expect(expectedSetupComposition(7, ['demon'], registry)).toBeNull();
  });

  it('keeps structural validation distinct from strict final alignment validation', () => {
    const { registry, request } = standard();
    registry.register({ id: 'town-1', team: 'townsfolk', hooks: {}, setup: { rules: ['one-evil-townsfolk'] } });
    expect(validateSetup(request, { registry }).ok).toBe(true);
    const players = request.seats.map((seat) => ({
      ...seat, alignment: registry.get(seat.role)!.team === 'townsfolk' ? 'good' as const : 'evil' as const,
    }));
    expect(validateGameSetup({ players, scriptRoles: request.script.roles }, registry).issues.map((issue) => issue.code)).toContain('evil-townsfolk-count');
  });
});
