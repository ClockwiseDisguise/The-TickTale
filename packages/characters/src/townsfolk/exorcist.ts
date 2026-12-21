import type { NightContext, PluginContext } from '@ticktale/core';
import { confirmAction, originalChoice, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

interface ExorcistRecord {
  readonly lastTarget: number;
}

function record(ctx: PluginContext): ExorcistRecord | undefined {
  return ctx.state.exorcist as ExorcistRecord | undefined;
}

async function exorcise(ctx: NightContext): Promise<void> {
  return ctx.action.run('exorcise', async () => {
    const lastTarget = record(ctx)?.lastTarget;
    const target = await ctx.choose.player({
      prompt: '驱魔人：选择一名与上个夜晚不同的玩家，若他是恶魔，他今晚不会因自身能力被唤醒',
      candidates: ctx.players.filter(player => player.seat !== lastTarget).map(playerRef),
    });
    await confirmAction(ctx, { action: 'exorcise', targets: [target.seat], impaired: impaired(ctx) });
    // 即使醉毒也移动“被选择”标记，限制下一夜的目标。
    await ctx.update(draft => { draft.state.exorcist = { lastTarget: originalChoice(ctx, target).seat } satisfies ExorcistRecord; });
    if (impaired(ctx) || !ctx.self.alive || !Boolean(ctx.ability.active ?? true)) {
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
      return;
    }
    await ctx.interactions.onTargetsChosen([target]);
    const identity = await ctx.registration.identity(target, 'team', 'selectedRole');
    if (identity.team !== 'demon') {
      ctx.action.resolve({ outcome: 'noChange', targetSeat: target.seat });
      return;
    }
    if (impaired(ctx) || !ctx.self.alive || !Boolean(ctx.ability.active ?? true)) {
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
      return;
    }
    await ctx.informPlayer(target, { type: 'playerRole', player: { seat: ctx.self.seat }, role: 'exorcist' });
    // 只压制主动夜醒，保留普卡旧毒等独立延迟结算。
    if (identity.role === 'guhuoniao' && ctx.interactions.informationPrerequisite('guhuoniao.exorcist')) ctx.night.suppressWake(target,'guhuoniao');
    else ctx.night.suppressWake(target);
    ctx.action.resolve({ outcome: 'effective', targetSeat: target.seat });
  });
}

export const exorcist = defineCharacter('exorcist', '驱魔人', {
  team: 'townsfolk',
  order: 144,
  hooks: {
    onNight: exorcise,
    onAbilityLost: async ctx => { await ctx.update(draft => { delete draft.state.exorcist; }); },
  },
});
