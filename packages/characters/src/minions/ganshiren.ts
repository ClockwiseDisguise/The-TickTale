import { defineCharacter } from '../define-character.js';
import { characterSetupModifiers } from '../setup-modifiers.js';
import { impaired } from '../ability/ability.js';
import { adjacentTownsfolk } from '../ability/snv-conditions.js';

export const ganshiren = defineCharacter('ganshiren','赶尸人',{
  team:'minion', setup:characterSetupModifiers.ganshiren,
  hooks:{
    onConcealDeath: (ctx,{target}) => ctx.ability.active && !impaired(ctx)
      && !ctx.history.deaths.some(entry => entry.seat === target.seat)
      && ([1,-1] as const).some(direction => adjacentTownsfolk(ctx,ctx.self.seat,direction)?.seat === target.seat),
  },
});
