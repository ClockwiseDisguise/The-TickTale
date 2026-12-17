import type { EffectId, NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { viewGrimoire } from '../ability/view-grimoire.js';

interface WidowPoison { readonly target: number; readonly effectId: EffectId }
const poison = (ctx: PluginContext) => ctx.state.widowPoison as WidowPoison | undefined;

async function releasePoison(ctx: PluginContext): Promise<void> {
  const previous = poison(ctx);
  await ctx.update(draft => {
    if (previous) draft.effects.end(previous.effectId);
    delete draft.state.widowPoison;
    delete draft.state.widowCallPending;
  });
}

async function refreshPoison(ctx: PluginContext): Promise<void> {
  const previous = poison(ctx);
  if (!previous) return;
  const effect = ctx.effects.get(previous.effectId);
  if (!effect || effect.state === 'ended') return;
  // Self-poison anchors itself; suspending that layer would cause endless recovery/poison oscillation.
  const disabled = !ctx.self.alive || !ctx.ability.active || (previous.target !== ctx.self.seat && impaired(ctx));
  const suspended = effect.suspensions.some(reason => reason.by === ctx.ability.instanceId && reason.reason === 'source-impaired');
  if (disabled === suspended) return;
  await ctx.update(draft => {
    if (disabled) draft.effects.suspend(previous.effectId, { reason: 'source-impaired' });
    else draft.effects.resume(previous.effectId, { reason: 'source-impaired' });
  });
}

async function firstNight(ctx: NightContext): Promise<void> {
  if (!ctx.self.alive || !ctx.ability.active || ctx.state.widowStarted && !ctx.state.widowCallPending) return;
  if (!ctx.state.widowStarted) await viewGrimoire(ctx);
  await ctx.action.run('poison', async () => {
    if (!ctx.state.widowStarted) {
      if (!ctx.self.alive || !ctx.ability.active) { ctx.action.resolve({ outcome: 'ineffective', reason: 'abilityLost' }); return; }
      const target = await ctx.choose.player({ prompt: '寡妇：选择一名玩家，他持续中毒', candidates: ctx.players.map(playerRef) });
      if (!ctx.self.alive || !ctx.ability.active) { ctx.action.resolve({ outcome: 'ineffective', reason: 'abilityLost' }); return; }
      await confirmAction(ctx, { action: 'poison', targets: [target.seat], impaired: impaired(ctx), ...ctx.preview.effect(target, 'poisoned') });
      if (!ctx.self.alive || !ctx.ability.active) { ctx.action.resolve({ outcome: 'ineffective', reason: 'abilityLost' }); return; }
      const effective = ctx.self.alive && ctx.ability.active && !impaired(ctx);
      await ctx.update(draft => {
        draft.state.widowStarted = true;
        if (effective) {
          const effectId = draft.effects.create({ target, kind: 'poisoned', key: 'widow-poison' });
          draft.state.widowPoison = { target: target.seat, effectId } satisfies WidowPoison;
          draft.state.widowCallPending = true;
        }
      });
      ctx.action.resolve({ outcome: effective ? 'effective' : 'ineffective', targetSeat: target.seat,
        ...(!effective ? { reason: 'impaired' } : {}) });
    }
    // The poison has already resolved: choosing self immediately disables the Widow's call.
    if (ctx.state.widowCallPending && ctx.self.alive && ctx.ability.active && !impaired(ctx)) {
      const candidates = ctx.players.filter(player => player.alignment === 'good');
      if (candidates.length) {
        const [recipient] = await ctx.storyteller.decide({ type: 'choosePlayer', choiceContext: '通知寡妇在场', prompt: '寡妇：选择一名善良玩家得知寡妇在场',
          candidates: candidates.map(playerRef), count: { min: 1, max: 1 } });
        if (recipient && ctx.self.alive && ctx.ability.active && !impaired(ctx)
          && ctx.players.some(player => player.seat === recipient.seat && player.alignment === 'good')) {
          await ctx.informAbilityPlayer(recipient, { type: 'roleInPlay', role: 'widow' });
        }
      }
    }
    if (ctx.self.alive && ctx.ability.active) await ctx.update(draft => { delete draft.state.widowCallPending; });
  });
}

export const widow = defineCharacter('widow', '寡妇', {
  team: 'minion', firstNightOrder: 62, grimoire: { access: true },
  hooks: {
    onFirstNight: firstNight,
    onNightSchedule: view => view.state.widowStarted || view.nightNumber === 1 && !view.revived ? []
      : [{ order: 62, onRevival: 'immediate', action: firstNight }],
    onStatusChanged: async (ctx, event) => { if (event.player.seat === ctx.self.seat) await refreshPoison(ctx); },
    onDeath: releasePoison,
    onRevived: async ctx => { await ctx.update(draft => { delete draft.state.widowStarted; }); },
    onAbilityLost: async (ctx, event) => {
      await releasePoison(ctx);
      if (event.reason === 'roleChange') await ctx.update(draft => { delete draft.state.widowStarted; });
    },
  },
});
