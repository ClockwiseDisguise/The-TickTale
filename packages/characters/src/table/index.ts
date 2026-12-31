import { tableRoles, type CharacterPlugin } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { troubleBrewingTravelers } from './trouble-brewing.js';
import { dayTravelers } from './day.js';
import { nightTravelers } from './night.js';
import { fabledAbilities } from './fabled.js';
import { fabledRules } from './rules.js';
import type { TableAbility } from './support.js';

const abilities: Readonly<Record<string, TableAbility>> = {
  ...troubleBrewingTravelers,
  ...dayTravelers,
  ...nightTravelers,
  ...fabledAbilities,
  ...fabledRules,
  // The exile, setup and information pipelines own these decisions.
  deviant: { hooks: {} },
  sentinel: { hooks: {} },
  fibbin: { hooks: {} },
};

function plugins(team: 'traveler' | 'fabled'): readonly CharacterPlugin[] {
  return Object.freeze(tableRoles.filter(role => role.category === team).map(({ id, name }) => {
    const ability = abilities[id];
    if (!ability) throw new Error('扩展角色缺少能力定义 ' + id);
    return defineCharacter(id, name, { team, ...ability });
  }));
}

export const officialTravelers = plugins('traveler');
export const officialFabled = plugins('fabled');
