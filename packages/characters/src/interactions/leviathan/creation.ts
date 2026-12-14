import type {InteractionRule, PluginContext} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';

// 夜晚的 dayNumber 仍是刚结束的白天。候选只应用公开的日序限制。
function afterFifthDay(clock: PluginContext['clock']): boolean {
  return clock.dayNumber + (clock.phase === 'night' ? 1 : 0) > 5;
}

export function creationCandidates(ctx: PluginContext) {
  return ctx.scriptRoles.filter(role => role.id !== 'leviathan' || !afterFifthDay(ctx.clock));
}

export const leviathanCreationInteractions: readonly InteractionRule[] = [['leviathan-hatter', 'hatter'], ['leviathan-pit-hag', 'pithag']].map(([id, source]) => ({
  ...getInteractionDescription(id!), hooks: {
    allowsRoleChange: (ctx, _target, role) => ctx.ability.role === source && role === 'leviathan'
      && afterFifthDay(ctx.clock) ? false : undefined,
  },
}));
