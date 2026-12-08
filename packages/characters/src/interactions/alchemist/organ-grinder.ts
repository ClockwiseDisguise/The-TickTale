import type {EffectId, InteractionHooks, PluginContext} from '@ticktale/core';
import {comesFromGrantedRole} from '../granted-source.js';

const key = 'interaction.alchemist-organ-grinder';
const lock = `${key}.reconciling`;
interface Link {effects: EffectId[]; targets: number[]}
function externalDrunk(ctx: PluginContext, seat: number): boolean {
  return ctx.effectsFor({seat, alive: true}).some(effect => effect.kind === 'drunk' && effect.state === 'active' && effect.source.key !== key && !effect.abilityScope);
}
async function release(ctx: PluginContext): Promise<void> {
  const link = ctx.state.organGrinderLink as unknown as Link | undefined;
  await ctx.update(draft => {
    for (const id of link?.effects ?? []) draft.effects.end(id);
    delete draft.state.organGrinderLink; delete draft.state.alchemistOrganGrinderDrunk;
  });
}
async function reconcile(ctx: PluginContext, lost = false): Promise<void> {
  if (ctx.ability.role !== 'organgrinder' || ctx.ability.mode !== 'actual') return;
  if (ctx.gameFlags.get(lock) === true) return;
  if (!comesFromGrantedRole(ctx, 'alchemist')) {
    if (!lost && ctx.ability.active) for (const gift of ctx.grantedAbilities ?? []) {
      if (gift.role === 'organgrinder' && gift.mode === 'actual' && comesFromGrantedRole({grantedAbilities: ctx.grantedAbilities, ability: {...ctx.ability, instanceId: gift.id}}, 'alchemist')) {
        await ctx.triggerAbility({seat: gift.seat, alive: true}, gift.role, {kind: 'reconcile', source: {seat: ctx.self.seat, alive: ctx.self.alive}}, gift.id);
      }
    }
    return;
  }
  await ctx.gameFlags.set(lock, true);
  try {
    const actual = ctx.players.filter(player => player.role === 'organgrinder' && (player.actualAlive ?? player.alive));
    const shouldApply = !lost && ctx.ability.active && (ctx.self.actualAlive ?? ctx.self.alive) && actual.length > 0
      && !externalDrunk(ctx, ctx.self.seat) && actual.every(player => !externalDrunk(ctx, player.seat));
    const targets = shouldApply ? [...new Set([ctx.self.seat, ...actual.map(player => player.seat)])].filter(seat => seat > 0) : [];
    const previous = ctx.state.organGrinderLink as unknown as Link | undefined;
    if (shouldApply && previous && JSON.stringify(previous.targets) === JSON.stringify(targets)
      && previous.effects.every(id => ctx.effectsFor({seat: targets[previous.effects.indexOf(id)]!, alive: true}).some(effect => effect.id === id && effect.state === 'active'))) return;
    await release(ctx);
    if (shouldApply) await ctx.update(draft => {
      draft.state.alchemistOrganGrinderDrunk = true;
      draft.state.organGrinderLink = {targets, effects: targets.map(target => draft.effects.create({target, kind: 'drunk', key}))};
    });
  } finally {await ctx.gameFlags.set(lock, false);}
  if (!lost && ctx.ability.active && !ctx.players.some(player => player.role === 'organgrinder')) {
    const gift = ctx.grantedAbilities?.find(grant => grant.id === ctx.ability.instanceId);
    if (gift?.granter) await ctx.triggerAbility({seat: gift.granter.seat, alive: true}, 'alchemist',
      {kind: 'refreshGift', source: {seat: ctx.self.seat, alive: ctx.self.alive}}, gift.granter.instanceId);
  }
}
export const alchemistOrganGrinder: InteractionHooks = {
  onAbilityAcquired: reconcile,
  onEvent: async (ctx, event) => {if (['statusChanged', 'roleChanged', 'reconcile', 'abilityLost', 'otherDeath'].includes(event.type)) await reconcile(ctx, event.type === 'abilityLost');},
};
