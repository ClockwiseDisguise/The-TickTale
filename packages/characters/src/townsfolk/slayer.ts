import type { PluginContext, PublicClaimEvent } from '@ticktale/core';
import { defineCharacter } from '../define-character.js';
import { impaired } from '../ability/ability.js';
const ABILITY = 'slayer';
function isSpent(ctx: PluginContext): boolean {
  return (ctx.state.usesRemaining?.[ABILITY] ?? 1) <= 0;
}
async function spend(ctx: PluginContext): Promise<void> {
  await ctx.update(draft => {
    draft.state.usesRemaining = {
      ...draft.state.usesRemaining, [ABILITY]: 0
    };
  });
}
/**
* 只认本人发出的明确猎手声明；一局一次，无论目标是不是恶魔都消耗。目标按
* 登记结果判断 —— 被当成恶魔的陌客会挨枪，被当成好人的间谍不会。
*/
async function shootOnClaim(ctx: PluginContext, event: PublicClaimEvent): Promise<void> {
  if (event.player.seat !== ctx.self.seat)
    return;
  if (event.claim.type !== 'slayer' || !ctx.self.alive)
    return;
  if (isSpent(ctx))
    return;
  const target = ctx.players.find(player => player.seat === (event.claim.type === 'slayer' ? event.claim.target : -1));
  const guess = target ? { target: { seat: target.seat, alive: target.alive } } : undefined;
  if (!guess)
    return;
  return ctx.action.run('shot', async () => {
    await spend(ctx);
    ctx.action.rule({
      type: 'rule.applied', rule: 'abilityConsumed'
    });
    if (impaired(ctx)) {
      ctx.action.resolve({
        outcome: 'ineffective', reason: 'impaired', targetSeat: guess.target.seat
      });
      return;
    }
    const target = await ctx.registration.identity(guess.target, 'role', 'slayerShot');
    if (target.team === 'demon') {
      const result = await ctx.kill(guess.target);
      ctx.action.resolve({
        outcome: result.actuallyDied.some(p => p.seat === guess.target.seat) ? 'effective' : 'noChange', targetSeat: guess.target.seat
      });
    }
    else {
      ctx.action.resolve({
        outcome: 'noChange', reason: 'notDemon', targetSeat: guess.target.seat
      });
    }
  });
}
/** 猎手：每局一次，白天公开选择一名玩家，如果他是恶魔，他死亡。 */
export const slayer = defineCharacter('slayer', '猎手', {
  team: 'townsfolk',
  hooks: {
    onPublicClaim: shootOnClaim,
  },
});
