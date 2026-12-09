import type {InteractionRule, PluginContext} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
import {confirmAction, impaired, playerRef} from '../../ability/ability.js';
import {inScriptOrPlay} from './common.js';
interface Memory {night: number; seen: number[]}
function memory(ctx: PluginContext, role: string): Memory | undefined {return (ctx.state.leviathanInteractions as Record<string, Memory> | undefined)?.[role];}
function relevant(ctx: PluginContext, role: string): boolean {return ctx.ability.role === 'leviathan' && ctx.self.alive && ctx.ability.active && ctx.clock.nightNumber > 1 && inScriptOrPlay(ctx, role);}
export function leviathanNightBenefit(id: string, role: string, anyAlignment = false): InteractionRule {
  return {...getInteractionDescription(id), hooks: {
    forecastWakes: ctx => relevant(ctx, role) ? [ctx.self.seat] : [],
    onEvent: async (ctx, event) => {
      if (event.type !== 'night' || !relevant(ctx, role) || memory(ctx, role)?.night === ctx.clock.nightNumber) return;
      await ctx.action.run('nightBenefit-' + role, async () => {
        const seen = memory(ctx, role)?.seen ?? [];
          // Public attempts have identical completion; hidden eligibility never drives a retry.
          const candidates = ctx.publiclyAlive.filter(seat => !seen.includes(seat)).map(seat => ({seat, alive: true}));
          if (!candidates.length) {ctx.action.resolve({outcome: 'noChange'}); return;}
          let eligible = false;
          const target = await ctx.choose.player({prompt: '利维坦相克：选择与此前不同的存活' + (anyAlignment ? '玩家' : '善良玩家'), candidates,
            onChosenWhen: async ([picked]) => {
              if (!picked || !ctx.ability.active) return false;
              const current = ctx.players.find(player => player.seat === picked.seat);
              eligible = current?.alive === true && (anyAlignment || (await ctx.registration.identity(picked, 'alignment', 'selectedRole')).alignment === 'good');
              return eligible;
            },
          });
          await confirmAction(ctx,{action:'nightBenefit',targets:[target.seat],role,impaired:impaired(ctx)});
          if(!relevant(ctx,role)||memory(ctx,role)?.night===ctx.clock.nightNumber) return;
          const current=ctx.players.find(player=>player.seat===target.seat);
          eligible=eligible&&current?.alive===true&&(anyAlignment||(await ctx.registration.identity(target,'alignment','selectedRole')).alignment==='good');
          await ctx.update(draft => {draft.state.leviathanInteractions = {...(ctx.state.leviathanInteractions as Record<string, Memory> | undefined), [role]: {night: ctx.clock.nightNumber, seen: [...seen, target.seat]}};});
          if (impaired(ctx) || !ctx.ability.active) {ctx.action.resolve({outcome: 'ineffective', reason: 'impaired'}); return;}
          if (!eligible) {ctx.action.resolve({outcome: 'ineffective', reason: 'targetIneligible'}); return;}
          if (ctx.abilityProviders(role).some(player => player.seat === target.seat)) {
            if (role === 'banshee') await ctx.kill(target, {tags: ['demon-ability']});
            else await ctx.triggerAbility(target, role, {kind: 'nightBenefit', source: playerRef(ctx.self)});
          }
          ctx.action.resolve({outcome: 'effective', targetSeat: target.seat}); return;
      });
    },
  }};
}
