import { impaired } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

/**
 * 士兵：恶魔的负面能力对你无效。
 *
 * 当前引擎把恶魔的负面能力表达为带 `demon-ability` 标签的死亡意图（小恶魔
 * 的夜杀由引擎补标签）；这里只判目标是自己、且意图来自恶魔能力。处决与
 * 说书人下刀不带这个标签，照常生效；刺客式的 `pierce` 仍由死亡管道在
 * 仲裁阶段无视本免疫（Architecture.md §6）。
 */
export const soldier = defineCharacter('soldier', '士兵', {
  team: 'townsfolk',
  hooks: {
    passive: {
      deathImmunity: (ctx, intent) =>
        !impaired(ctx) &&
        intent.target.seat === ctx.self.seat &&
        intent.tags.includes('demon-ability'),
    },
  },
});
