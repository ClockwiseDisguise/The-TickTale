import type { DeathIntent, ExecutionEvent, GameVerdict, Phase, PluginContext, WinCheckEvent, } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { countLivingPlayers } from '../ability/living-players.js';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
interface MayorRecord {
  readonly executedToday: boolean;
}
function mayorRecord(ctx: PluginContext): MayorRecord | undefined {
  return ctx.state.mayor as MayorRecord | undefined;
}
async function markExecution(ctx: PluginContext, _event: ExecutionEvent): Promise<void> {
  await ctx.update(draft => {
    draft.state.mayor = {
      executedToday: true
    } satisfies MayorRecord;
  });
}
/**
* 处决记录只对"当天"有效：黎明清一次，能力失效（死亡或换角色）时再清掉
* 自己的键。两种入口都可能先后到达，清理幂等。
*/
async function clearRecord(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => {
    delete draft.state.mayor;
  });
}
/**
* 夜间即将死亡才可能代死，处决与白天的公开能力死亡都不走。`pierce` 由死亡
* 管道在询问本钩子之前跳过（"即使有任何原因不死也照样死"），这里不判标签。
*
* 代死不是保护：死亡仍归因于原来源，替死者照原标签走一遍管道 ——
* 僧侣保护替死者、士兵免疫恶魔能力等都在新意图里重新仲裁。保护类判词
* （阶段 1/2）先于本钩子生效，所以被保护时不会再触发代死。
*/
async function redirectDeath(ctx: PluginContext, intent: DeathIntent, phase: Phase): Promise<boolean> {
  if (phase !== 'night' || impaired(ctx))
    return false;
  const candidates = ctx.players.filter((player) => player.alive && player.seat !== ctx.self.seat);
  if (candidates.length === 0)
    return false;
  const [replacement] = await ctx.storyteller.decide({
    type: 'choosePlayer',
    prompt: '镇长将在夜晚死亡：选择一名其他存活玩家代替他死亡（可不选）',
    candidates: candidates.map(playerRef),
    count: {
      min: 0, max: 1
    },
  });
  if (!replacement)
    return false;
  return ctx.action.run('redirect', async () => {
    ctx.action.rule({
      type: 'rule.applied', rule: 'redirect', targetSeat: replacement.seat
    });
    await ctx.kill(replacement, {
      tags: intent.tags,
      ...(intent.sourceSeat !== null ? {
        sourceSeat: intent.sourceSeat,
        onDeathCommitted: intent.onDeathCommitted,
      } : {}),
    });
    ctx.action.resolve({
      outcome: 'effective', targetSeat: replacement.seat
    });
    return true;
  });
}
/**
* 触发时机是黄昏：白天已经收尾，存活人数与"今天有没有处决"都尘埃落定。
* 死者不满足"你的阵营获胜"的前提，能力已随死亡失效，直接不表态。
* 条件满足后先请求说书人确认，再返回胜利判词。
*/
async function mayorWin(ctx: PluginContext, event: WinCheckEvent): Promise<GameVerdict | null> {
  const special = await ctx.interactions.winCondition(event);
  if (special && special !== 'defer') return special;
  if (event.trigger !== 'dusk' || !ctx.self.alive || impaired(ctx))
    return null;
  if (mayorRecord(ctx)?.executedToday)
    return null;
  // 旅行者不占人头：官方只数非旅行者。
  if (countLivingPlayers(ctx) !== 3)
    return null;
  await confirmAction(ctx, { action: 'mayor-victory', targets: [ctx.self.seat], winner: ctx.self.alignment }, '镇长获胜条件已触发，请确认宣布游戏胜利');
  return {
    winner: ctx.self.alignment, reason: 'mayor-three-alive'
  };
}
/**
* 镇长：如果只有三名玩家存活且白天没有人被处决，你的阵营获胜；如果你在
* 夜晚即将死亡，可能会有一名其他玩家代替你死亡。
*/
export const mayor = defineCharacter('mayor', '镇长', {
  team: 'townsfolk',
  hooks: {
    onExecution: markExecution,
    onDawn: clearRecord,
    onAbilityLost: clearRecord,
    winClaim: mayorWin,
    onWillDeath: redirectDeath,
  },
});
