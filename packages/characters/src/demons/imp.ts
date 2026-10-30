import { defineCharacter } from '../define-character.js';

/**
 * 小恶魔：每个夜晚（除首夜）选一名玩家，他死亡。
 *
 * 自杀接任尚未接线：`changePlayerRole` 只存在于 core 内部，插件面既没有
 * 换角动词、夜晚调度器也没把换角重排交出来。当前实现下自杀会直接让小恶魔
 * 死亡（Architecture.md §11-12 记录了这一缺口）。
 */
export const imp = defineCharacter('imp', '小恶魔', {
  team: 'demon',
  order: 154,
  hooks: {
    onNight: async (ctx) => {
      const target = await ctx.choose.player({
        prompt: '小恶魔：选择一名玩家，他死亡',
        candidates: ctx.players,
      });
      await ctx.kill(target);
    },
  },
});
