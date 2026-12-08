import type { InteractionRule, PlayerRef, PluginContext } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
function neighbor(ctx: Pick<PluginContext, 'players' | 'self'>, target: PlayerRef): boolean {
  const seats = ctx.players.map(player => player.seat).sort((a, b) => a - b);
  const index = seats.indexOf(ctx.self.seat);
  return index >= 0 && (seats[(index + seats.length - 1) % seats.length] === target.seat || seats[(index + 1) % seats.length] === target.seat);
}
export function kazaliMinionChoices<T extends {id: string}>(ctx: PluginContext, target: PlayerRef, roles: readonly T[]): readonly T[] {
  return roles.filter(role => role.id !== 'marionette' || neighbor(ctx, target));
}
export function kazaliFeasibleMinionChoices<T extends {id: string}>(ctx: PluginContext, targets: readonly PlayerRef[], roles: readonly T[]): readonly T[] {
  const possible = (remaining: readonly PlayerRef[], pool: readonly T[]): boolean => {
    const first = remaining[0];
    return !first || kazaliMinionChoices(ctx, first, pool).some(role => possible(remaining.slice(1), pool.filter(candidate => candidate.id !== role.id)));
  };
  const first = targets[0];
  return first ? kazaliMinionChoices(ctx, first, roles).filter(role => possible(targets.slice(1), roles.filter(candidate => candidate.id !== role.id))) : [];
}
export const kazaliMarionette: InteractionRule = { ...getInteractionDescription('kazali-marionette'), hooks: {
  allowsRoleChange: (ctx, target, nextRole) => ctx.ability.role === 'kazali' && ctx.inPreSetup && nextRole === 'marionette' && !neighbor(ctx, target) ? false : undefined,
} };
