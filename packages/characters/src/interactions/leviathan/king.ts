import type {InteractionRule} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
import {inPlay} from './common.js';
export const leviathanKing: InteractionRule = {...getInteractionDescription('leviathan-king'), hooks: {
  informationPrerequisite: (ctx, kind) => ctx.ability.role === 'king' && kind === 'aliveCharacter' && inPlay(ctx, 'leviathan') && ctx.players.some(player => !player.alive) ? true : undefined,
}};
