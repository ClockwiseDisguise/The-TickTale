import { impaired, playerRef } from '../ability/ability.js';
import type { DeathEvent, NightContext, PluginContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';

interface MoonchildRecord {
  /** 死者公开选中的座位；只有目标登记为善良时才落记录。 */
  readonly targetSeat: number;
}

function moonchildRecord(ctx: PluginContext): MoonchildRecord | undefined {
  return ctx.state.moonchild as MoonchildRecord | undefined;
}

/**
* 死亡时立刻公开选择；目标的实际死亡留到夜晚时段结算。夜死发生在 218 之前
* 时当夜补刀，白天死亡或 218 已过则靠 `actsWhileDead` 在下一夜补上。
*/
async function chooseTarget(ctx: PluginContext, _event: DeathEvent): Promise<void> {
  if (impaired(ctx))
    return;
  return ctx.action.run('deathChoice', async () => {
    const candidates = ctx.players.filter((player) => player.alive).map(playerRef);
    if (candidates.length === 0) {
      ctx.action.resolve({ outcome: 'noChange' });
      return;
    }
    const target = await ctx.choose.player({
      prompt: '月之子：公开选择一名存活玩家；如果他是善良的，他会在当晚死亡',
      candidates,
    });
    if ((await ctx.registration.identity(target, 'alignment')).alignment !== 'good') {
      ctx.action.resolve({ outcome: 'noChange', targetSeat: target.seat });
      return;
    }
    await ctx.update(draft => {
      draft.state.moonchild = { targetSeat: target.seat } satisfies MoonchildRecord;
    });
    ctx.action.resolve({ outcome: 'effective', targetSeat: target.seat });
  });
}

async function killChosen(ctx: NightContext): Promise<void> {
  const record = moonchildRecord(ctx);
  if (!record)
    return;
  const target = ctx.players.find((player) => player.seat === record.targetSeat);
  await ctx.update(draft => {
    delete draft.state.moonchild;
  });
  if (!target?.alive)
    return;
  return ctx.action.run('deathKill', async () => {
    const result = await ctx.kill(playerRef(target));
    ctx.action.resolve({
      outcome: result.actuallyDied.some((player) => player.seat === target.seat) ? 'effective' : 'noChange',
      targetSeat: target.seat,
    });
  });
}

/** 月之子：当你知道自己死亡时，公开选择一名存活玩家；如果他是善良的，他在当晚死亡。 */
export const moonchild = defineCharacter('moonchild', '月之子', {
  team: 'outsider',
  order: 218,
  actsWhileDead: true,
  hooks: {
    onDeath: chooseTarget,
    onNight: killChosen,
    onAbilityLost: async (ctx, event) => {
      // 死亡不是失效：待结算的刀要留给夜晚。换掉角色才不该继续带着它。
      if (event.reason === 'roleChange') {
        await ctx.update(draft => {
          delete draft.state.moonchild;
        });
      }
    },
  },
});
