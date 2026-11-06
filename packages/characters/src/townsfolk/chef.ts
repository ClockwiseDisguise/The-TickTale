import type { Alignment, LearnQuery, NightContext } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';

/** 厨师看到的信息：相邻邪恶玩家有多少对。 */
export interface EvilNeighborPairsInfo extends LearnQuery {
  readonly type: 'evilNeighborPairs';
  readonly count: number;
}

/**
 * 按座位环数相邻的邪恶对数。每对只数一次；只有两名玩家时环上只有一个
 * 相邻对，不做两次计数。邻居关系包含死者——首夜通常全员存活，这里按
 * 座位表直接数，不额外过滤生死。
 */
export function countAdjacentEvilPairs(
  alignments: readonly Alignment[],
): number {
  const count = alignments.length;
  if (count < 2) return 0;

  let pairs = 0;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    // 两人局的首尾相邻与末尾回绕是同一条边，只数一次。
    if (count === 2 && index === 1) continue;
    if (alignments[index] === 'evil' && alignments[next] === 'evil') {
      pairs += 1;
    }
  }
  return pairs;
}

async function learnEvilNeighborPairs(ctx: NightContext): Promise<void> {
  const alignments: Alignment[] = [];
  for (const player of ctx.players) {
    alignments.push((await ctx.query.perceive(player)).alignment);
  }
  await ctx.learn({
    type: 'evilNeighborPairs',
    count: countAdjacentEvilPairs(alignments),
  });
}

/** 厨师：首夜得知相邻邪恶玩家的对数，按登记阵营计数。 */
export const chef = defineCharacter('chef', '厨师', {
  team: 'townsfolk',
  firstNightOrder: 132,
  hooks: {
    onFirstNight: learnEvilNeighborPairs,
  },
});
