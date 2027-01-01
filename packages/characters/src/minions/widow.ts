import type { NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { synchronizeMinionPoison, type BmrMaladyRecord } from '../ability/bmr-malady.js';
import { viewGrimoire } from '../ability/view-grimoire.js';

const poison = (ctx: PluginContext) => ctx.state.widowPoison as BmrMaladyRecord | undefined;

async function releasePoison(ctx: PluginContext, resetFirstNight: boolean): Promise<void> {
  const previous = poison(ctx);
  await ctx.update(draft => {
    if (previous) draft.effects.end(previous.effectId);
    delete draft.state.widowPoison;
    delete draft.state.widowCallPending;
    if (resetFirstNight) delete draft.state.widowStarted;
  });
}

async function firstNight(ctx: NightContext): Promise<void> {
  if (!ctx.ability.active || ctx.state.widowStarted && !ctx.state.widowCallPending) return;
  // 被保留的死爪牙可以新获得寡妇能力，但生死变化前打开的旧行动不能继续。
  const aliveAtStart = ctx.self.alive;
  const current = () => ctx.ability.active && ctx.self.alive === aliveAtStart;
  if (!ctx.state.widowStarted) await viewGrimoire(ctx);
  await ctx.action.run('poison', async () => {
    if (!ctx.state.widowStarted) {
      if (!current()) { ctx.action.resolve({ outcome: 'ineffective', reason: 'abilityLost' }); return; }
      const target = await ctx.choose.player({ prompt: '寡妇：选择一名玩家，他持续中毒', candidates: ctx.players.map(playerRef) });
      if (!current()) { ctx.action.resolve({ outcome: 'ineffective', reason: 'abilityLost' }); return; }
      await confirmAction(ctx, { action: 'poison', targets: [target.seat], impaired: impaired(ctx), ...ctx.preview.effect(target, 'poisoned') });
      if (!current()) { ctx.action.resolve({ outcome: 'ineffective', reason: 'abilityLost' }); return; }
      const effective = !impaired(ctx);
      await ctx.update(draft => {
        draft.state.widowStarted = true;
        if (effective) {
          const effectId = draft.effects.create({ target, kind: 'poisoned', key: 'widow-poison' });
          draft.state.widowPoison = { target: target.seat, effectId } satisfies BmrMaladyRecord;
          draft.state.widowCallPending = true;
        }
      });
      ctx.action.resolve({ outcome: effective ? 'effective' : 'ineffective', targetSeat: target.seat,
        ...(!effective ? { reason: 'impaired' } : {}) });
    }
    // The poison has already resolved: choosing self immediately disables the Widow's call.
    if (ctx.state.widowCallPending && current() && !impaired(ctx)) {
      const candidates = ctx.players.filter(player => player.alignment === 'good');
      if (candidates.length) {
        const [recipient] = await ctx.storyteller.decide({ type: 'choosePlayer', choiceContext: '通知寡妇在场', prompt: '寡妇：选择一名善良玩家得知寡妇在场',
          candidates: candidates.map(playerRef), count: { min: 1, max: 1 } });
        if (recipient && current() && !impaired(ctx)
          && ctx.players.some(player => player.seat === recipient.seat && player.alignment === 'good')) {
          await ctx.informAbilityPlayer(recipient, { type: 'roleInPlay', role: 'widow' });
        }
      }
    }
    if (current()) await ctx.update(draft => { delete draft.state.widowCallPending; });
  });
}

export const widow = defineCharacter('widow', '寡妇', {
  team: 'minion', firstNightOrder: 62, grimoire: { access: true },
  hooks: {
    onFirstNight: firstNight,
    onNightSchedule: view => view.state.widowStarted || view.nightNumber === 1 && !view.revived ? []
      : [{ order: 62, onRevival: 'immediate', action: firstNight }],
    onStatusChanged: ctx => synchronizeMinionPoison(ctx, poison(ctx)),
    onRevived: ctx => releasePoison(ctx, true),
    onAbilityLost: (ctx, event) => releasePoison(ctx, event.reason === 'roleChange'),
  },
});
