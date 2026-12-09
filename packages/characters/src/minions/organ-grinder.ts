import type {EffectId, NightContext, PluginContext} from '@ticktale/core';
import {defineCharacter} from '../define-character.js';
import {confirmAction, impaired, playerRef} from '../ability/ability.js';

async function clear(ctx: PluginContext): Promise<void> {
  const id = ctx.state.organGrinderSelfEffect as EffectId | undefined;
  await ctx.update(draft => {if (id) draft.effects.end(id); delete draft.state.organGrinderSelfEffect; delete draft.state.organGrinderSelfDrunk;});
}
async function choose(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active) return;
  await ctx.action.run('selfDrunk', async () => {
    const drunk = ctx.self.seat > 0 ? !!await ctx.choose.player({prompt: '街头风琴手：选择自己表示醉酒至黄昏，或放弃保持清醒', candidates: [playerRef(ctx.self)], optional: true})
      : await ctx.storyteller.decide({type: 'freeform', prompt: '说书人持有街头风琴手能力：是否自醉至黄昏？回答true或false', schema: {parse(value: unknown) {if (typeof value !== 'boolean') throw new Error('需要明确的布尔选择'); return value;}}});
    if (ctx.self.seat > 0) await confirmAction(ctx, {action: 'selfDrunk', targets: [ctx.self.seat], drunk, impaired: impaired(ctx)});
    if (impaired(ctx) || !ctx.ability.active) {ctx.action.resolve({outcome: 'ineffective', reason: 'impaired'}); return;}
    await clear(ctx);
    if (drunk) await ctx.update(draft => {
      draft.state.organGrinderSelfDrunk = true;
      if (ctx.self.seat > 0) draft.state.organGrinderSelfEffect = draft.effects.create({target: ctx.self.seat, kind: 'drunk', key: 'organ-grinder-self'});
    });
    ctx.action.resolve({outcome: 'effective'});
  });
}
export const organGrinder = defineCharacter('organgrinder', '街头风琴手', {team: 'minion', firstNightOrder: 94, order: 94,
  hooks: {
    onSetup: async ctx => {await ctx.interactions.onAbilityAcquired();},
    onFirstNight: choose, onNight: choose, onDusk: clear,
    onStatusChanged: async (ctx, event) => {await ctx.interactions.emit({type: 'statusChanged', event});},
    onRoleChanged: async (ctx, event) => {await ctx.interactions.emit({type: 'roleChanged', event});},
    onOtherDeath: async (ctx, event) => {await ctx.interactions.emit({type: 'otherDeath', event});},
    onRevived: async ctx => {await ctx.interactions.emit({type: 'reconcile'});},
    onAbilityTriggered: async (ctx, event) => {if (event.kind === 'reconcile') await ctx.interactions.emit({type: 'reconcile'});},
    onAbilityLost: async (ctx, event) => {await clear(ctx); await ctx.interactions.emit({type: 'abilityLost', event});},
    passive: {voteVisibility: ctx => ctx.ability.mode === 'actual' && ctx.ability.active && ctx.self.alive && !impaired(ctx)
      && ctx.state.organGrinderSelfDrunk !== true && ctx.state.alchemistOrganGrinderDrunk !== true ? 'blind' : 'public'},
  },
});
