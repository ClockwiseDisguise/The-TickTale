import { describe, expect, it } from 'vitest';
import { validateCharacterContract, validateGameSetup } from '@ticktale/core';
import type { Alignment, CharacterPlugin, SetupDistribution, Team } from '@ticktale/core';
import { characterSetupModifiers, createCharacterRegistry } from '../src/index.js';
interface Case {
  readonly id: keyof typeof characterSetupModifiers;
  readonly team: Team;
  readonly counts: SetupDistribution;
}
const cases: readonly Case[] = [
  {
    id: 'baron', team: 'minion', counts: {
      townsfolk: 3, outsider: 2, minion: 1, demon: 1
    }
  },
  {
    id: 'balloonist', team: 'townsfolk', counts: {
      townsfolk: 4, outsider: 1, minion: 1, demon: 1
    }
  },
  {
    id: 'fanggu', team: 'demon', counts: {
      townsfolk: 4, outsider: 1, minion: 1, demon: 1
    }
  },
  {
    id: 'vigormortis', team: 'demon', counts: {
      townsfolk: 6, outsider: 0, minion: 1, demon: 1
    }
  },
  {
    id: 'godfather', team: 'minion', counts: {
      townsfolk: 4, outsider: 1, minion: 1, demon: 1
    }
  },
  {
    id: 'xaan', team: 'minion', counts: {
      townsfolk: 1, outsider: 4, minion: 1, demon: 1
    }
  },
  {
    id: 'huntsman', team: 'townsfolk', counts: {
      townsfolk: 2, outsider: 1, minion: 1, demon: 1
    }
  },
  {
    id: 'choirboy', team: 'townsfolk', counts: {
      townsfolk: 3, outsider: 0, minion: 1, demon: 1
    }
  },
  {
    id: 'bountyhunter', team: 'townsfolk', counts: {
      townsfolk: 3, outsider: 0, minion: 1, demon: 1
    }
  },
  {
    id: 'marionette', team: 'minion', counts: {
      townsfolk: 3, outsider: 0, minion: 1, demon: 1
    }
  },
  {
    id: 'atheist', team: 'townsfolk', counts: {
      townsfolk: 5, outsider: 0, minion: 0, demon: 0
    }
  },
  {
    id: 'riot', team: 'demon', counts: {
      townsfolk: 3, outsider: 0, minion: 0, demon: 2
    }
  },
  {
    id: 'lilmonsta', team: 'demon', counts: {
      townsfolk: 2, outsider: 0, minion: 2, demon: 1
    }
  },
  {
    id: 'legion', team: 'demon', counts: {
      townsfolk: 2, outsider: 0, minion: 0, demon: 3
    }
  },
];
function scenario(spec: Case) {
  const players: {
    seat: number;
    role: string;
    alignment: Alignment;
  }[] = [];
  const plugins = new Map<string, CharacterPlugin>();
  for (const team of ['townsfolk', 'outsider', 'minion', 'demon'] as const) {
    for (let index = 0; index < spec.counts[team]; index++) {
      let id = team === spec.team && (index === 0 || spec.id === 'riot' || spec.id === 'legion') ? spec.id : `${team}-${index}`;
      if (spec.id === 'huntsman' && team === 'outsider' && index === 0)
        id = 'damsel';
      if (spec.id === 'choirboy' && team === 'townsfolk' && index === 1)
        id = 'king';
      const alignment = team === 'minion' || team === 'demon' ? 'evil' : 'good';
      players.push({
        seat: players.length + 1, role: id, alignment
      });
      plugins.set(id, {
        id, team, hooks: {}, ...(id === spec.id ? {
          setup: characterSetupModifiers[spec.id]
        } : {})
      });
    }
  }
  if (spec.id === 'bountyhunter')
    players[1]!.alignment = 'evil';
  const registry = createCharacterRegistry([...plugins.values()]);
  const owner = players.find((player) => player.role === spec.id)!;
  const input = {
    players,
    scriptRoles: [...plugins.keys()],
    ...(spec.id === 'godfather' || spec.id === 'balloonist' ? {
      outsiderChoices: new Map([[owner.seat, 1]])
    } : {}),
  };
  return {
    input, registry
  };
}
describe('documented character setup modifiers', () => {
  it.each(cases)('enforces the documented $id setup through core', (spec) => {
    const { input, registry } = scenario(spec);
    expect(validateCharacterContract(registry.get(spec.id)).issues).toEqual([]);
    expect(validateGameSetup(input, registry).issues).toEqual([]);
  });
  it('does not accept a huntsman setup without a real damsel', () => {
    const { input, registry } = scenario(cases.find((spec) => spec.id === 'huntsman')!);
    input.players.find((player) => player.role === 'damsel')!.role = 'outsider-fake';
    registry.register({
      id: 'outsider-fake', team: 'outsider', hooks: {}
    });
    input.scriptRoles.push('outsider-fake');
    expect(validateGameSetup(input, registry).issues.map((issue) => issue.code)).toContain('missing-extra-role');
  });
  it('requires the choirboy king rather than another townsfolk', () => {
    const { input, registry } = scenario(cases.find((spec) => spec.id === 'choirboy')!);
    input.players.find((player) => player.role === 'king')!.role = 'townsfolk-fake';
    registry.register({
      id: 'townsfolk-fake', team: 'townsfolk', hooks: {}
    });
    input.scriptRoles.push('townsfolk-fake');
    expect(validateGameSetup(input, registry).issues.map((issue) => issue.code)).toContain('missing-extra-role');
  });
});
