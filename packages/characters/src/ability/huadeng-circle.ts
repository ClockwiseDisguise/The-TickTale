import type { PluginContext } from '@ticktale/core';

export function neighbours(ctx: PluginContext, origin: number, living = true) {
  const circle = [...ctx.players].sort((a, b) => a.seat - b.seat);
  const index = circle.findIndex(p => p.seat === origin);
  if (index < 0) return [];
  const others = [...circle.slice(index + 1), ...circle.slice(0, index)].filter(p => !living || p.alive);
  return others.length <= 2 ? others : [others[0]!, others.at(-1)!];
}

interface Guard { source: number; instance: string; night: number; targets: number[] }
export async function rememberGuard(ctx: PluginContext, targets: number[]) {
  const key = 'huadeng.guard.' + ctx.ability.role;
  const instance = ctx.ability.rootInstanceId ?? ctx.ability.instanceId;
  const night = ctx.clock.nightNumber;
  const previous = (ctx.gameFlags.get(key) as unknown as Guard[] | undefined) ?? [];
  await ctx.gameFlags.set(key, [...previous.filter(g => g.night === night && g.instance !== instance).map(g => ({...g})),
    { source: ctx.self.seat, instance, night, targets }]);
}

export function guardedYesterday(ctx: PluginContext, role: string, seat: number) {
  const guards = (ctx.gameFlags.get('huadeng.guard.' + role) as unknown as Guard[] | undefined) ?? [];
  return guards.some(g => g.night === ctx.clock.dayNumber && g.targets.includes(seat)
    && ctx.abilityIsEffective({ seat: g.source, alive: true }, role, g.instance));
}
