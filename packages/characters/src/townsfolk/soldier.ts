import { impaired } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

/**
 * 士兵：恶魔的负面能力对你无效。
 *
 * 恶魔死亡意图和负面状态效果都使用 `demon-ability` 来源标签。处决与
 * 说书人下刀不带这个标签，照常生效；刺客式的 `pierce` 仍由死亡管道在
 * 仲裁阶段无视本免疫（Architecture.md §6）。
 */
export const soldier = defineCharacter('soldier', '士兵', {
  team: 'townsfolk',
  hooks: {
    passive: {
      deathPreview: (ctx, intent) => !impaired(ctx) && intent.target.seat === ctx.self.seat && intent.tags.includes('demon-ability'),
      effectImmunity: (ctx, intent) =>
        !impaired(ctx) &&
        intent.target.seat === ctx.self.seat &&
        intent.tags.includes('demon-ability'),
      deathImmunity: (ctx, intent) =>
        !impaired(ctx) &&
        intent.target.seat === ctx.self.seat &&
        intent.tags.includes('demon-ability'),
    },
  },
});
