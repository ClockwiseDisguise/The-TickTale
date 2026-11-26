import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

interface AdvocateRecord {
  readonly lastTarget: number;
  readonly protectedTarget?: number;
}

function record(ctx: PluginContext): AdvocateRecord | undefined {
  return ctx.state.devilsAdvocate as AdvocateRecord | undefined;
}

async function endProtection(ctx: PluginContext): Promise<void> {
  const previous = record(ctx);
  if (previous?.protectedTarget === undefined) return;
  await ctx.update(draft => {
    draft.state.devilsAdvocate = { lastTarget: previous.lastTarget } satisfies AdvocateRecord;
  });
  ctx.action.state({ key: 'protection', targetSeat: previous.protectedTarget, state: 'ended' });
}

async function protect(ctx: NightContext): Promise<void> {
  return ctx.action.run('protection', async () => {
    const lastTarget = record(ctx)?.lastTarget;
    const target = await ctx.choose.player({
      prompt: '魔鬼代言人：选择一名与上个夜晚不同的存活玩家，他明天白天不会死于处决',
      candidates: ctx.players.filter(player => player.alive && player.seat !== lastTarget).map(playerRef),
    });
    await confirmAction(ctx, { action: 'protect-execution', targets: [target.seat], impaired: impaired(ctx) });
    await endProtection(ctx);
    const effective = !impaired(ctx) && ctx.self.alive && ctx.self.role === ctx.ability.role;
    // 醉毒下仍记住所选玩家，但不建立恢复后才突然出现的真实保护。
    await ctx.update(draft => {
      draft.state.devilsAdvocate = {
        lastTarget: target.seat, ...(effective ? { protectedTarget: target.seat } : {}),
      } satisfies AdvocateRecord;
    });
    if (effective) ctx.action.state({ key: 'protection', targetSeat: target.seat, state: 'active' });
    ctx.action.resolve({ outcome: effective ? 'effective' : 'ineffective', ...(!effective ? { reason: 'impaired' as const } : {}), targetSeat: target.seat });
  });
}

export const devilsAdvocate = defineCharacter('devilsadvocate', '魔鬼代言人', {
  team: 'minion',
  firstNightOrder: 96,
  order: 96,
  hooks: {
    onFirstNight: protect,
    onNight: protect,
    onDusk: endProtection,
    onAbilityLost: async ctx => {
      await endProtection(ctx);
      await ctx.update(draft => { delete draft.state.devilsAdvocate; });
    },
    passive: {
      deathImmunity: (ctx, intent) => ctx.self.alive && ctx.self.role === ctx.ability.role && !impaired(ctx)
        && record(ctx)?.protectedTarget === intent.target.seat && intent.tags.includes('execution'),
    },
  },
});
