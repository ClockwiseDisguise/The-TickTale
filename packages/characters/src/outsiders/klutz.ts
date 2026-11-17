import { impaired, playerRef } from '../ability/ability.js';
import type { DeathEvent, GameVerdict, PluginContext, WinCheckEvent } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';

const KLUTZ_FAILED = 'klutzFailed';

/**
* “得知自己死亡”没有单独的钩子：死亡管道先跑 `onDeath`，随后宿主在
* 处决、黎明、公开声明或说书人下刀等检查点做胜负判定。因此这里只落旗，
* 判词本身不对检查点挑拣 —— 第一次判定就会读到它。
*/
async function chooseAtDeath(ctx: PluginContext, _event: DeathEvent): Promise<void> {
  if (impaired(ctx))
    return;
  return ctx.action.run('deathChoice', async () => {
    const candidates = ctx.players.filter((player) => player.alive).map(playerRef);
    if (candidates.length === 0) {
      ctx.action.resolve({ outcome: 'noChange' });
      return;
    }
    const target = await ctx.choose.player({
      prompt: '呆瓜：公开选择一名存活玩家；如果他是邪恶的，你的阵营落败',
      candidates,
    });
    if ((await ctx.registration.identity(target, 'alignment')).alignment !== 'evil') {
      ctx.action.resolve({ outcome: 'noChange', targetSeat: target.seat });
      return;
    }
    await ctx.update(draft => {
      draft.state[KLUTZ_FAILED] = true;
    });
    ctx.action.resolve({ outcome: 'effective', targetSeat: target.seat });
  });
}

function klutzVerdict(ctx: PluginContext, _event: WinCheckEvent): GameVerdict | null {
  if (impaired(ctx) || ctx.state[KLUTZ_FAILED] !== true)
    return null;
  return {
    winner: ctx.self.alignment === 'good' ? 'evil' : 'good',
    reason: 'klutz-evil-choice',
  };
}

/** 呆瓜：当你得知自己死亡时，公开选择一名存活玩家；如果他是邪恶的，你的阵营落败。 */
export const klutz = defineCharacter('klutz', '呆瓜', {
  team: 'outsider',
  hooks: {
    onDeath: chooseAtDeath,
    onAbilityLost: async (ctx, event) => {
      // 死亡时必须留着给胜负判定读；换掉角色才不该继承这面旗。
      if (event.reason === 'roleChange') {
        await ctx.update(draft => {
          delete draft.state[KLUTZ_FAILED];
        });
      }
    },
    winCondition: klutzVerdict,
  },
});
