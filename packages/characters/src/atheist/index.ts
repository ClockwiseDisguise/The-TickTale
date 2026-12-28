import type { CharacterPlugin } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { characterSetupModifiers } from '../setup-modifiers.js';
import { atheistId, startAtheistGame } from './presence.js';
import { chooseAbilities, storytellerGrants } from './storyteller.js';
import { storytellerExecution } from './nomination.js';

export const atheist: CharacterPlugin = defineCharacter(atheistId, '无神论者', {
  team: 'townsfolk',
  actsWhileDead: true,
  setup: characterSetupModifiers.atheist,
  dayAbilities: { storytellerExecution },
  storytellerGrants,
  hooks: {
    onSetup: startAtheistGame,
    onNightSchedule: view => view.self.role === atheistId && view.ability.mode === 'actual'
      ? [{ order: 0, action: chooseAbilities }] : [],
  },
});
