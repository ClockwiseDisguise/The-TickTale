import type { PluginContext, PublicClaimEvent } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';

const ABILITY = 'slayer';

function isSpent(ctx: PluginContext): boolean {
  return (ctx.state.usesRemaining?.[ABILITY] ?? 1) <= 0;
}

function spend(ctx: PluginContext): void {
  ctx.state.usesRemaining = {
    ...ctx.state.usesRemaining,
    [ABILITY]: 0,
  };
}

/**
 * 只认本人发出的角色猜测；一局一次，无论目标是不是恶魔都消耗。目标按
 * 登记结果判断 —— 被当成恶魔的陌客会挨枪，被当成好人的间谍不会。
 */
async function shootOnClaim(
  ctx: PluginContext,
  event: PublicClaimEvent,
): Promise<void> {
  if (event.player.seat !== ctx.self.seat) return;
  if (event.claim.type !== 'roleGuess') return;
  if (isSpent(ctx)) return;

  const guess = event.claim.guesses[0];
  if (!guess) return;

  spend(ctx);
  const target = await ctx.query.perceive(guess.target, 'role');
  if (target.team === 'demon') {
    await ctx.kill(guess.target);
  }
}

/** 猎手：每局一次，白天公开选择一名玩家，如果他是恶魔，他死亡。 */
export const slayer = defineCharacter('slayer', '猎手', {
  team: 'townsfolk',
  hooks: {
    onPublicClaim: shootOnClaim,
  },
});
