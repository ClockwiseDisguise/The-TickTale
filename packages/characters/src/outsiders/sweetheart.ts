import { impaired, playerRef } from '../ability/ability.js';
import type { DeathEvent, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';

/**
* 目标由说书人选择；死者自己不做选择。醉酒层没有时限，也不随角色变更回收 ——
* 它是死亡能力已经落下的结果，应该留到游戏结束。
*
* 行动值 228 只用于对齐文档里“其他夜晚”的时段：死亡发生在白天时立即生效，
* 夜里则由死亡管道在事件现场生效。与守鸦人一样，有槽位但没有 `onNight`。
*/
async function makeSomeoneDrunk(ctx: PluginContext, _event: DeathEvent): Promise<void> {
  if (impaired(ctx))
    return;
  return ctx.action.run('drunk', async () => {
    const [target] = await ctx.storyteller.decide({
      type: 'choosePlayer',
      prompt: '心上人：选择一名玩家，他从此醉酒',
      candidates: ctx.players.map(playerRef),
      count: { min: 1, max: 1 },
    });
    if (!target)
      throw new Error('心上人：说书人没有选出玩家');
    await ctx.update(draft => {
      draft.effects.create({
        target: target.seat, kind: 'drunk', key: 'sweetheart'
      });
    });
    ctx.action.resolve({ outcome: 'effective', targetSeat: target.seat });
  });
}

/** 心上人：当你死亡时，会有一名玩家开始醉酒。 */
export const sweetheart = defineCharacter('sweetheart', '心上人', {
  team: 'outsider',
  order: 228,
  hooks: {
    onDeath: makeSomeoneDrunk,
  },
});
