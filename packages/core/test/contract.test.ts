import { describe, expect, it } from 'vitest';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import {
  CharacterContractError,
  assertCharacterContract,
  assertCharacterContracts,
  assertPluginState,
  validateCharacterContract,
  validateCharacterContracts,
  validatePluginState,
  validateUsesRemaining,
} from '../src/plugin/contract.js';

const soldier: CharacterPlugin = {
  id: 'soldier',
  team: 'townsfolk',
  hooks: {
    passive: {
      deathImmunity: () => true,
    },
  },
};

const washerwoman: CharacterPlugin = {
  id: 'washerwoman',
  team: 'townsfolk',
  firstNightOrder: 126,
  hooks: {
    onFirstNight: async () => {},
  },
};

function codes(result: ReturnType<typeof validateCharacterContract>): string[] {
  return result.issues.map((issue) => issue.code);
}

describe('validateCharacterContract', () => {
  it('accepts the generic team-concealment declaration and rejects malformed values', () => {
    const plugin = { id: 'custom-concealer', team: 'townsfolk', hooks: {},
      recognition: { concealsTeam: true, project: (_ctx: unknown, plan: unknown) => plan } };
    expect(validateCharacterContract(plugin).ok).toBe(true);
    for (const value of [false, 'true', null]) {
      expect(validateCharacterContract({ ...plugin, recognition: { ...plugin.recognition, concealsTeam: value } }).ok).toBe(false);
    }
  });
  it('accepts valid declarations, including order-only roles', () => {
    expect(validateCharacterContract(soldier).ok).toBe(true);
    expect(validateCharacterContract(washerwoman).ok).toBe(true);

    const recluse: CharacterPlugin = {
      id: 'recluse',
      team: 'outsider',
      firstNightOrder: 1,
      order: 1,
      hooks: {},
    };
    expect(validateCharacterContract(recluse).ok).toBe(true);

    // 醉汉的时段只是个占位符；宿主会照他冒充的那个角色的行动值重新插一遍。
    const drunk: CharacterPlugin = {
      id: 'drunk',
      team: 'outsider',
      firstNightOrder: 0,
      hooks: {},
    };
    expect(validateCharacterContract(drunk).ok).toBe(true);

    const zeroOrderActor: CharacterPlugin = {
      id: 'custom-zero',
      team: 'townsfolk',
      order: 0,
      hooks: { onNight: async () => {} },
    };
    expect(validateCharacterContract(zeroOrderActor).ok).toBe(true);

    const revenant: CharacterPlugin = {
      id: 'revenant',
      team: 'townsfolk',
      order: 40,
      actsWhileDead: true,
      hooks: { onNight: async () => {} },
    };
    expect(validateCharacterContract(revenant).ok).toBe(true);
  });

  it('rejects a non-boolean actsWhileDead', () => {
    for (const actsWhileDead of [0, 'true', null, {}]) {
      const result = validateCharacterContract({ ...washerwoman, actsWhileDead });
      expect(codes(result)).toEqual(['invalid-acts-while-dead']);
    }
  });

  it('rejects non-objects, empty ids and invalid teams', () => {
    expect(codes(validateCharacterContract(null))).toEqual(['invalid-value']);

    const result = validateCharacterContract({
      id: '  ',
      team: 'villager',
      hooks: {},
    });

    expect(result.ok).toBe(false);
    expect(codes(result)).toEqual(['invalid-id', 'invalid-team']);
  });

  it('rejects orders that are not non-negative safe integers', () => {
    for (const firstNightOrder of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = validateCharacterContract({
        ...washerwoman,
        firstNightOrder,
      });
      expect(codes(result)).toContain('invalid-order');
    }
  });

  it('rejects night hooks without a matching night slot', () => {
    const noFirstNightOrder = validateCharacterContract({
      id: 'washerwoman',
      team: 'townsfolk',
      hooks: { onFirstNight: async () => {} },
    });
    expect(codes(noFirstNightOrder)).toEqual(['unscheduled-hook']);

    const noNightOrder = validateCharacterContract({
      id: 'empath',
      team: 'townsfolk',
      hooks: { onNight: async () => {} },
    });
    expect(codes(noNightOrder)).toEqual(['unscheduled-hook']);
  });

  it('accepts dawn and dusk hooks without any night slot', () => {
    // 黎明/黄昏钩子不是夜晚动作，不需要 order/firstNightOrder。
    const sailor: CharacterPlugin = {
      id: 'sailor',
      team: 'townsfolk',
      hooks: {
        onDawn: async () => {},
        onDusk: async () => {},
      },
    };
    expect(validateCharacterContract(sailor).ok).toBe(true);
    expect(codes(validateCharacterContract(sailor))).toEqual([]);
  });

  it('requires a night slot for resolve-only hooks and validates status observers', () => {
    const resolver = { id: 'delayed', team: 'demon', hooks: { onNightResolve: async () => {} } };
    expect(codes(validateCharacterContract(resolver))).toEqual(['unscheduled-hook']);
    expect(validateCharacterContract({ ...resolver, firstNightOrder: 0 }).ok).toBe(true);
    expect(validateCharacterContract({ ...resolver, order: 1 }).ok).toBe(true);
    expect(codes(validateCharacterContract({ ...resolver, hooks: { onNightResolve: 'yes' } }))).toEqual(['invalid-hook']);
    expect(validateCharacterContract({ ...resolver, hooks: { onStatusChanged: () => {} } }).ok).toBe(true);
    expect(codes(validateCharacterContract({ ...resolver, hooks: { onStatusChanged: 'yes' } }))).toEqual(['invalid-hook']);
  });

  it('accepts onAbilityLost without a night slot and rejects non-functions', () => {
    const cleaner: CharacterPlugin = {
      id: 'cleaner',
      team: 'townsfolk',
      hooks: { onAbilityLost: async () => {} },
    };
    expect(validateCharacterContract(cleaner).ok).toBe(true);

    const bad = validateCharacterContract({
      ...cleaner,
      hooks: { onAbilityLost: 'yes' },
    });
    expect(codes(bad)).toEqual(['invalid-hook']);
  });

  it('accepts onIdentityRegistration without a night slot and rejects non-functions', () => {
    const recluse: CharacterPlugin = {
      id: 'recluse',
      team: 'outsider',
      hooks: {
        onIdentityRegistration: async () => {
          throw new Error('not used in the contract test');
        },
      },
    };
    expect(validateCharacterContract(recluse).ok).toBe(true);

    const bad = validateCharacterContract({
      ...recluse,
      hooks: { onIdentityRegistration: 'yes' },
    });
    expect(codes(bad)).toEqual(['invalid-hook']);
  });

  it('accepts winCondition without a night slot and rejects non-functions', () => {
    const saint: CharacterPlugin = {
      id: 'saint',
      team: 'outsider',
      hooks: {
        winCondition: () => ({ winner: 'evil', reason: 'saint-executed' }),
      },
    };
    expect(validateCharacterContract(saint).ok).toBe(true);

    const bad = validateCharacterContract({
      ...saint,
      hooks: { winCondition: 'yes' },
    });
    expect(codes(bad)).toEqual(['invalid-hook']);
  });

  it('accepts onNightSchedule without a night slot and rejects non-functions', () => {
    // 排期钩子只回答"本夜补插什么"，自己的时段不是必需的。
    const drunk: CharacterPlugin = {
      id: 'drunk',
      team: 'outsider',
      firstNightOrder: 0,
      hooks: { onNightSchedule: () => [] },
    };
    expect(validateCharacterContract(drunk).ok).toBe(true);
    expect(codes(validateCharacterContract(drunk))).toEqual([]);

    const bad = validateCharacterContract({
      ...drunk,
      hooks: { onNightSchedule: 'yes' },
    });
    expect(codes(bad)).toEqual(['invalid-hook']);
  });

  it('accepts onSetup without a night slot and rejects non-function values', () => {
    const customized = validateCharacterContract({
      ...washerwoman,
      firstNightOrder: undefined,
      hooks: { onSetup: async () => ({ role: 'monk', alignment: 'good' }) },
    });
    expect(customized.ok).toBe(true);

    const notAFunction = validateCharacterContract({
      ...washerwoman,
      hooks: { onSetup: 'yes' },
    });
    expect(codes(notAFunction)).toContain('invalid-hook');
  });

  it('rejects misspelled hooks and non-function hook values', () => {
    const typo = validateCharacterContract({
      ...washerwoman,
      hooks: { onNihgt: async () => {} },
    });
    expect(codes(typo)).toContain('unexpected-hook');

    const notAFunction = validateCharacterContract({
      ...washerwoman,
      hooks: { onFirstNight: 'yes' },
    });
    expect(codes(notAFunction)).toContain('invalid-hook');

    const badPassive = validateCharacterContract({
      id: 'soldier',
      team: 'townsfolk',
      hooks: { passive: { deathImmunty: () => true } },
    });
    expect(codes(badPassive)).toContain('unexpected-passive-hook');
  });

  it('validates setup deltas and extra roles', () => {
    const valid = validateCharacterContract({
      ...washerwoman,
      setup: {
        outsiderDelta: 1,
        minionDelta: -1,
        extraRoles: ['damsel', 'king'],
      },
    });
    expect(valid.ok).toBe(true);

    const badDelta = validateCharacterContract({
      ...washerwoman,
      setup: { outsiderDelta: 1.5, minionDelta: 99 },
    });
    expect(codes(badDelta)).toEqual([
      'invalid-setup-delta',
      'invalid-setup-delta',
    ]);

    const badExtraRoles = validateCharacterContract({
      ...washerwoman,
      setup: { extraRoles: ['', 'washerwoman', 'damsel', 'damsel'] },
    });
    expect(codes(badExtraRoles)).toEqual([
      'invalid-extra-roles',
      'self-extra-role',
      'duplicate-extra-role',
    ]);

    const typo = validateCharacterContract({
      ...washerwoman,
      setup: { outsidersDelta: 1 },
    });
    expect(codes(typo)).toContain('unexpected-setup-field');
  });

  it('validates setup requirements', () => {
    const valid = validateCharacterContract({
      ...washerwoman,
      setup: {
        requirements: [
          { id: 'disguise', kind: 'role', prompt: '选择伪装', candidates: () => ['monk'] },
        ],
      },
    });
    expect(valid.ok).toBe(true);

    const repeated = validateCharacterContract({
      ...washerwoman,
      setup: {
        requirements: [
          { id: 'disguise', kind: 'role', prompt: '选择伪装', candidates: () => ['monk'] },
          { id: 'disguise', kind: 'role', prompt: '重复', candidates: () => ['monk'] },
        ],
      },
    });
    expect(codes(repeated)).toEqual(['invalid-setup-requirement']);

    const invalid = validateCharacterContract({
      ...washerwoman,
      setup: {
        requirements: [
          { id: ' ', kind: 'team', prompt: '', candidates: 'monk' },
        ],
      },
    });
    expect(codes(invalid)).toEqual([
      'invalid-setup-requirement',
      'invalid-setup-requirement',
      'invalid-setup-requirement',
      'invalid-setup-requirement',
    ]);

    const notArray = validateCharacterContract({
      ...washerwoman,
      setup: { requirements: 'disguise' },
    });
    expect(codes(notArray)).toEqual(['invalid-setup-requirement']);

    const notAnObject = validateCharacterContract({
      ...washerwoman,
      setup: { requirements: ['disguise'] },
    });
    expect(codes(notAnObject)).toEqual(['invalid-setup-requirement']);

    const unknownField = validateCharacterContract({
      ...washerwoman,
      setup: {
        requirements: [
          {
            id: 'disguise', kind: 'role', prompt: '选择伪装',
            candidates: () => ['monk'], candiate: () => ['monk'],
          },
        ],
      },
    });
    expect(codes(unknownField)).toEqual(['invalid-setup-requirement']);
  });

  it('validates usesRemaining in plugin state', () => {
    expect(validateUsesRemaining({ slayer: 1, professor: 0 }).ok).toBe(true);
    expect(validatePluginState({ usesRemaining: { slayer: 1 } }).ok).toBe(true);
    expect(validatePluginState({}).ok).toBe(true);

    expect(codes(validateUsesRemaining({ slayer: -1 }))).toEqual([
      'invalid-uses-remaining',
    ]);
    expect(codes(validateUsesRemaining({ slayer: 0.5 }))).toEqual([
      'invalid-uses-remaining',
    ]);
    expect(codes(validateUsesRemaining({ ' ': 1 }))).toEqual([
      'invalid-uses-remaining',
    ]);
    expect(codes(validateUsesRemaining([]))).toEqual(['invalid-uses-remaining']);
  });

  it('detects duplicate ids and night-slot conflicts across declarations', () => {
    const result = validateCharacterContracts([
      washerwoman,
      { ...washerwoman, hooks: {} },
      { ...soldier, firstNightOrder: 126 },
    ]);

    expect(codes(result)).toContain('duplicate-id');
    expect(codes(result)).toContain('order-conflict');
  });
});

describe('assert helpers', () => {
  it('narrow types when valid and throw contract errors when invalid', () => {
    const plugin: unknown = soldier;
    assertCharacterContract(plugin);
    expect(plugin.id).toBe('soldier');

    const plugins: readonly unknown[] = [soldier, washerwoman];
    assertCharacterContracts(plugins);
    expect(plugins).toHaveLength(2);

    const state: unknown = { usesRemaining: { slayer: 1 } };
    assertPluginState(state);
    expect(state.usesRemaining).toEqual({ slayer: 1 });

    expect(() => assertCharacterContract({ ...soldier, hooks: {} })).not.toThrow();
    expect(() => assertCharacterContract({ id: '', team: 'townsfolk', hooks: {} })).toThrow(
      CharacterContractError,
    );
    expect(() => assertCharacterContracts([soldier, soldier])).toThrow(
      CharacterContractError,
    );
    expect(() => assertPluginState({ usesRemaining: { slayer: -1 } })).toThrow(
      CharacterContractError,
    );
  });
});
