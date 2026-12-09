import { describe, expect, it } from 'vitest';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import {
  assertValidSetup,
  baseSetupComposition,
  expectedSetupComposition,
  SetupError,
  validateSetup,
} from '../src/rules/setup.js';
import type { SetupIssueCode, SetupRequest, SetupScript } from '../src/rules/setup.js';
import { makeRegistry } from './night-test-kit.js';

function character(
  id: string,
  team: CharacterPlugin['team'] = 'townsfolk',
  setup?: CharacterPlugin['setup'],
): CharacterPlugin {
  return { id, team, hooks: {}, ...(setup ? { setup } : {}) };
}

function codes(result: ReturnType<typeof validateSetup>): SetupIssueCode[] {
  return result.issues.map((issue) => issue.code);
}

function seats(...roles: string[]): SetupRequest['seats'] {
  return roles.map((role, index) => ({ seat: index + 1, role }));
}

function script(
  roles: readonly string[],
  minPlayers = 5,
  maxPlayers = 15,
): SetupScript {
  return { roles, minPlayers, maxPlayers };
}

function check(
  definition: SetupScript,
  assignments: SetupRequest['seats'],
  plugins: readonly CharacterPlugin[],
): ReturnType<typeof validateSetup> {
  return validateSetup(
    { script: definition, seats: assignments },
    { registry: makeRegistry(plugins) },
  );
}

const standard = [
  character('washerwoman'),
  character('chef'),
  character('librarian'),
  character('poisoner', 'minion'),
  character('imp', 'demon'),
];
const standardIds = standard.map((plugin) => plugin.id);

describe('baseSetupComposition', () => {

  it('returns null outside the official range', () => {
    expect(baseSetupComposition(4)).toBeNull();
    expect(baseSetupComposition(16)).toBeNull();
  });
});

describe('expectedSetupComposition', () => {
  it('applies outsider and minion deltas from in-play characters', () => {
    const baron = character('baron', 'minion', { outsiderDelta: 2 });
    const plugins = [baron, character('imp', 'demon')];
    expect(
      expectedSetupComposition(7, ['baron', 'imp'], makeRegistry(plugins)),
    ).toEqual({ townsfolk: 3, outsider: 2, minion: 1, demon: 1 });
  });

  it('counts extra roles in their own team and removes a townsfolk slot', () => {
    const huntsman = character('huntsman', 'townsfolk', { extraRoles: ['damsel'] });
    const damsel = character('damsel', 'outsider');
    const registry = makeRegistry([huntsman, damsel]);
    expect(expectedSetupComposition(7, ['huntsman'], registry)).toEqual({
      townsfolk: 4,
      outsider: 1,
      minion: 1,
      demon: 1,
    });
    // 额外角色在场时只算一次。
    expect(expectedSetupComposition(7, ['huntsman', 'damsel'], registry)).toEqual({
      townsfolk: 4,
      outsider: 1,
      minion: 1,
      demon: 1,
    });
  });

  it('returns null when the player count has no base row', () => {
    expect(expectedSetupComposition(4, [], makeRegistry([]))).toBeNull();
  });
});

describe('validateSetup', () => {
  it('accepts a standard five-player setup', () => {
    const result = check(script(standardIds), seats(...standardIds), standard);
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.expected).toEqual({
      townsfolk: 3,
      outsider: 0,
      minion: 1,
      demon: 1,
    });
    expect(result.actual).toEqual(result.expected);
  });

  it('rejects a player count outside the script range', () => {
    const plugins = [
      character('washerwoman'),
      character('chef'),
      character('librarian'),
      character('soldier'),
    ];
    const ids = plugins.map((plugin) => plugin.id);
    const result = check(script(ids), seats(...ids), plugins);
    expect(codes(result)).toEqual(['player-count-out-of-range']);
    expect(result.expected).toBeNull();
  });

  it('rejects a player count that has no base composition row', () => {
    const plugins = Array.from({ length: 16 }, (_, index) =>
      character(`townsfolk-${index + 1}`),
    );
    const ids = plugins.map((plugin) => plugin.id);
    const result = check(script(ids, 5, 20), seats(...ids), plugins);
    expect(codes(result)).toContain('unsupported-player-count');
  });

  it('rejects travelers in a setup seat', () => {
    const plugins = [...standard, character('traveller', 'traveler')];
    const result = check(
      script([...standardIds, 'traveller']),
      seats('washerwoman', 'chef', 'librarian', 'poisoner', 'traveller'),
      plugins,
    );
    expect(codes(result)).toContain('unsupported-role-team');
  });

  it('rejects a malformed script', () => {
    const result = check(script(['washerwoman', 'washerwoman'], 7, 5), seats(), standard);
    expect(codes(result).filter((code) => code === 'invalid-script')).toHaveLength(2);
  });

  it('rejects setup modifiers that produce a negative count', () => {
    // 外来者有零下限；这里增加五名外来者，让镇民名额真正变为负数。
    const glutton = character('glutton', 'townsfolk', { outsiderDelta: 5 });
    const plugins = [
      glutton,
      character('washerwoman'),
      character('chef'),
      character('poisoner', 'minion'),
      character('imp', 'demon'),
    ];
    const result = check(
      script(plugins.map((plugin) => plugin.id)),
      seats(...plugins.map((plugin) => plugin.id)),
      plugins,
    );
    expect(codes(result)).toContain('invalid-composition');
    expect(codes(result)).not.toContain('team-count-mismatch');
  });
});

describe('assertValidSetup', () => {
  it('returns the validation for a valid setup', () => {
    const validation = assertValidSetup(
      { script: script(standardIds), seats: seats(...standardIds) },
      { registry: makeRegistry(standard) },
    );
    expect(validation.ok).toBe(true);
  });

  it('throws SetupError carrying every issue', () => {
    expect(() =>
      assertValidSetup(
        { script: script(standardIds), seats: seats('washerwoman', 'chef') },
        { registry: makeRegistry(standard) },
      ),
    ).toThrow(SetupError);

    try {
      assertValidSetup(
        { script: script(standardIds), seats: seats('washerwoman', 'chef') },
        { registry: makeRegistry(standard) },
      );
    } catch (error) {
      expect(error).toBeInstanceOf(SetupError);
      expect((error as SetupError).issues.map((issue) => issue.code)).toContain(
        'player-count-out-of-range',
      );
    }
  });
});
