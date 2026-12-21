import { findPrince } from '../../ability/limao.js';
import type {InteractionRule, PluginContext} from '@ticktale/core';
import {getInteractionDescription} from '@ticktale/content/interaction-rules';
import {confirmAction, impaired, playerRef} from '../../ability/ability.js';
import {inScriptOrPlay} from './common.js';
import {characterName} from '../../define-character.js';

interface Memory {night: number; seen: number[]}
const memoryKey = (ctx: PluginContext) => ctx.ability.role + 'Interactions';
function memory(ctx: PluginContext, role: string): Memory | undefined {
  return (ctx.state[memoryKey(ctx)] as Record<string, Memory> | undefined)?.[role];
}
function relevant(ctx: PluginContext, role: string, demon: string): boolean {
  return ctx.ability.role === demon && ctx.self.alive && ctx.ability.active
    && ctx.clock.nightNumber > 1 && inScriptOrPlay(ctx, role);
}

export function demonNightBenefit(id: string, role: string, anyAlignment = false): InteractionRule {
  const rule = getInteractionDescription(id);
  const demon = rule.participants.find(participant => participant !== role)!;
  return {...rule, hooks: {
    forecastWakes: ctx => relevant(ctx, role, demon) ? [ctx.self.seat] : [],
    onEvent: async (ctx, event) => {
      if (event.type !== 'night' || !relevant(ctx, role, demon) || memory(ctx, role)?.night === ctx.clock.nightNumber) return;
      await ctx.action.run('nightBenefit-' + role, async () => {
        // Each clause retains its own attempts. Hidden deaths, alignment and actual role
        // must never narrow the public candidates or cause a second attempt.
        const seen = memory(ctx, role)?.seen ?? [];
        const candidates = ctx.publiclyAlive.filter(seat => !seen.includes(seat)).map(seat => ({seat, alive: true}));
        if (!candidates.length) {ctx.action.resolve({outcome: 'noChange'}); return;}
        const choiceContext = ctx.scriptRoles.some(item => item.id === role) ? characterName(role) : undefined;
        const scope = choiceContext ? `${choiceContext} · ` : '';
        const condition = anyAlignment ? '存活玩家' : '存活的善良玩家';
        let eligible = false;
        const target = await ctx.choose.player({
          choiceContext,
          prompt: `${scope}请选择一名${condition}。${seen.length ? '之前为此选过的玩家不能再选。' : ''}`,
          candidates,
          onChosenWhen: async ([picked]) => {
            if (!picked || !ctx.ability.active) return false;
            const current = ctx.players.find(player => player.seat === picked.seat);
            eligible = current?.alive === true && (anyAlignment || (await ctx.registration.identity(picked, 'alignment', 'selectedRole')).alignment === 'good');
            return eligible;
          },
        });
        // Keep the chosen reading across confirmation. Reading it twice could ask
        // the storyteller to make two different rulings about the same selection.
        const applies = () => role === 'limao' ? !!findPrince(ctx,target) : ctx.abilityProviders(role).some(player => player.seat === target.seat);
        const matched = applies();
        const lethal = role === 'banshee';
        const preview = matched && eligible && !impaired(ctx);
        await confirmAction(ctx, {
          action: 'nightBenefit', targets: [target.seat], role, matched, eligible,
          impaired: impaired(ctx), lethal,
          ...(preview ? {targetEffective: ctx.abilityIsEffective(target, role)} : {}),
          ...(preview && lethal ? await ctx.preview.death(target, {tags: ['demon-ability']}) : {}),
        });
        if (!relevant(ctx, role, demon) || memory(ctx, role)?.night === ctx.clock.nightNumber) return;
        await ctx.update(draft => {
          draft.state[memoryKey(ctx)] = {
            ...(ctx.state[memoryKey(ctx)] as Record<string, Memory> | undefined),
            [role]: {night: ctx.clock.nightNumber, seen: [...seen, target.seat]},
          };
        });
        if (impaired(ctx) || !ctx.ability.active) {ctx.action.resolve({outcome: 'ineffective', reason: 'impaired'}); return;}
        if (!eligible || !ctx.players.some(player => player.seat === target.seat && player.alive)) {
          ctx.action.resolve({outcome: 'ineffective', reason: 'targetIneligible'}); return;
        }
        if (applies()) {
          if (lethal) await ctx.kill(target, {tags: ['demon-ability']});
          else if (role === 'limao') {
            const prince = findPrince(ctx,target);
            if (prince) await ctx.triggerAbility({seat:prince.source,alive:true},role,{kind:'nightBenefit',target,source:playerRef(ctx.self)},prince.instance);
          } else await ctx.triggerAbility(target, role, {kind: 'nightBenefit', source: playerRef(ctx.self)});
        }
        ctx.action.resolve({outcome: 'effective', targetSeat: target.seat});
      });
    },
  }};
}
