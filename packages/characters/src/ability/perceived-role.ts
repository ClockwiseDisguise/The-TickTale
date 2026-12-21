import type { CharacterHooks, CharacterPlugin, NightContext, PluginContext, RoleId } from '@ticktale/core';

export interface PerceivedRole { disguise: RoleId; firstNightOrder?: number; order?: number; actsWhileDead?: boolean }

/** Forward only simulated decisions and observations. Never borrow a passive rule or a victory. */
export function perceivedRole(keyName: string): Pick<CharacterPlugin,'dayAbilities'|'hooks'> {
  const record = (ctx: Pick<PluginContext,'state'>) => ctx.state[keyName] as PerceivedRole | undefined;
  async function forward(ctx: PluginContext, key: keyof CharacterHooks, event?: unknown): Promise<void> {
    const current = record(ctx); if (!current) return;
    const plugin = ctx.character(current.disguise);
    if (!ctx.self.alive && !plugin?.actsWhileDead && !['onDeath', 'onAbilityLost'].includes(key)) return;
    const hook = plugin?.hooks[key];
    if (typeof hook === 'function') await (hook as (ctx: PluginContext, event: unknown) => unknown)(ctx.simulate(current.disguise, [keyName, 'simulatedState']), event);
  }
  return {
    dayAbilities: {
      actual: (ctx, id) => { const current = record(ctx); return current ? ctx.character(current.disguise)?.dayAbilities?.actual?.(ctx.simulate(current.disguise, [keyName, 'simulatedState']), id) : undefined; },
      nominationReference: (ctx, event) => { const current = record(ctx); return current ? ctx.character(current.disguise)?.dayAbilities?.nominationReference?.(ctx.simulate(current.disguise, [keyName, 'simulatedState']), event) ?? {} : {}; },
      preview: ctx => { const current = record(ctx); return current ? ctx.character(current.disguise)?.dayAbilities?.preview?.(ctx.simulate(current.disguise, [keyName, 'simulatedState'])) ?? [] : []; },
    },
    hooks: {
      onNightSchedule: view => {
        const current = record(view); if (!current || !view.self.alive && !current.actsWhileDead) return [];
        const first = view.nightNumber === 1 || !!view.revived && current.order === undefined;
        return [{ order: (first ? current.firstNightOrder : current.order) ?? 34, ...(view.revived ? { onRevival: 'immediate' as const } : {}), action: async ctx => {
          if (!ctx.ability.active) return;
          const plugin = ctx.character(current.disguise); if (!plugin) return;
          const simulated = Object.assign(ctx.simulate(current.disguise, [keyName, 'simulatedState']), { nightNumber: ctx.nightNumber }) as NightContext;
          const action = first ? plugin.hooks.onFirstNight : plugin.hooks.onNight;
          const plans = plugin.hooks.onNightSchedule?.({ character: ctx.character, self: simulated.self, players: simulated.players, state: simulated.state, ability: simulated.ability, nightNumber: ctx.nightNumber, revived: view.revived });
          for (const plan of plans ?? []) if (plan.action !== action) ctx.night.insert(async () => {
            if (!ctx.ability.active || !ctx.self.alive && !plugin.actsWhileDead) return;
            await plan.action(Object.assign(ctx.simulate(current.disguise, [keyName, 'simulatedState']), { nightNumber: ctx.nightNumber }) as NightContext);
          }, { order: plan.order });
          await action?.(simulated);
        } }];
      },
      onDeath: (ctx, event) => forward(ctx, 'onDeath', event), onOtherDeath: (ctx, event) => forward(ctx, 'onOtherDeath', event),
      onPrivateVisit: (ctx, event) => forward(ctx, 'onPrivateVisit', event), onPublicClaim: (ctx, event) => forward(ctx, 'onPublicClaim', event),
      onNomination: (ctx, event) => forward(ctx, 'onNomination', event), onExecution: (ctx, event) => forward(ctx, 'onExecution', event),
      onExecutionCommitted: (ctx, event) => forward(ctx, 'onExecutionCommitted', event), onVoteResult: (ctx, event) => forward(ctx, 'onVoteResult', event),
      onDawn: (ctx, event) => forward(ctx, 'onDawn', event), onDusk: (ctx, event) => forward(ctx, 'onDusk', event),
      onStatusChanged: (ctx, event) => forward(ctx, 'onStatusChanged', event), onRoleChanged: (ctx, event) => forward(ctx, 'onRoleChanged', event),
      onAlignmentChanged: (ctx, event) => forward(ctx, 'onAlignmentChanged', event), onChosen: (ctx, event) => forward(ctx, 'onChosen', event),
      onMadness: async (ctx, event) => { await forward(ctx, 'onMadness', event); }, onRevived: ctx => forward(ctx, 'onRevived'),
      onAbilityLost: async (ctx, event) => { await forward(ctx, 'onAbilityLost', event); if (event.reason === 'roleChange') await ctx.update(d => { delete d.state[keyName]; }); },
      passive: { expectedNightWake: ctx => { const current = record(ctx); return !!current && !!ctx.character(current.disguise)?.hooks.passive?.expectedNightWake?.(ctx.simulate(current.disguise, [keyName, 'simulatedState'])); } },
    },
  };
}
