import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import type { NightContext, PlayerRef } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';

interface ButlerRecord {
  /** 实际生效的主人；玩家已知选择另存于房间行动记录。 */
  readonly master: PlayerRef;
}

/**
 * 每夜（含首夜）选择除自己以外的主人，也可选死亡玩家。
 * 房间按玩家已知选择执行每轮首次有效举手门槛，和这里的实际生效记录分离。
 */
async function chooseMaster(ctx: NightContext): Promise<void> {
  const master = await ctx.choose.player({
    prompt: '管家：选择一名除你以外的玩家，明天每轮投票等他首次有效举手后，你才能举手',
    candidates: ctx.players.filter((player) => player.seat !== ctx.self.seat).map(playerRef),
  });
  await confirmAction(ctx, { action: 'master', targets: [master.seat], impaired: impaired(ctx) });
  await ctx.update(draft => { delete draft.state.butler; });
  if (impaired(ctx) || !ctx.self.alive || ctx.self.role !== ctx.ability.role) return;
  await ctx.update(draft => { draft.state.butler = { master } satisfies ButlerRecord; });
}

/** 管家：每夜选主人；房间投票策略在主人首次有效举手后锁存本轮解锁。 */
export const butler = defineCharacter('butler', '管家', {
  team: 'outsider',
  firstNightOrder: 252,
  order: 252,
  hooks: {
    onFirstNight: chooseMaster,
    onNight: chooseMaster,
    onAbilityLost: async (ctx, event) => {
      // 死亡不摘记录：复活后能力仍在，原主人限制继续有效；换掉角色才不该
      // 把旧主人的记录留给下一次当上管家的时候。
      if (event.reason === 'roleChange') {
        await ctx.update(draft => { delete draft.state.butler; });
      }
    },
  },
});
