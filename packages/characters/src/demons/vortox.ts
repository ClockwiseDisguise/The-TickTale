import { impaired } from '../ability/ability.js';
import { snvDemonKill, sourceActive } from '../ability/snv-conditions.js';
import { defineCharacter } from '../define-character.js';
import { learnDemonSetup } from './first-night.js';

export const vortox = defineCharacter('vortox', '涡流', {
  team: 'demon', order: 168,
  hooks: {
    onNight: ctx => snvDemonKill(ctx, '涡流'),
    onNightSchedule: view => view.nightNumber === 1 ? [{ order: 14, action: learnDemonSetup }] : [],
    passive: {
      informationPolicy: ctx => sourceActive(ctx) && !impaired(ctx) ? { falseTownsfolk: true } : undefined,
    },
    winCondition: (ctx, event) => {
      if (event.trigger !== 'dusk' || ctx.clock.dayNumber < 1 || !sourceActive(ctx) || impaired(ctx)) return null;
      return ctx.history.executions.some(execution => execution.day === ctx.clock.dayNumber && execution.phase === 'day')
        ? null : { winner: 'evil', reason: 'vortox-no-execution' };
    },
  },
});
