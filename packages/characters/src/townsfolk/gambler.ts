import type { NightContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { characterName, defineCharacter } from '../define-character.js';

async function gamble(ctx: NightContext): Promise<void> {
  return ctx.action.run('gamble', async () => {
    const target = await ctx.choose.player({
      prompt: '赌徒：选择一名玩家，然后猜测他的角色；猜错时你会死亡',
      candidates: ctx.players.map(playerRef),
    });
    const guess = await ctx.choose.role({
      prompt: '赌徒：猜测该玩家的角色',
      candidates: ctx.scriptRoles.map(role => ({ ...role, name: characterName(role.id) ?? role.id })),
    });
    await confirmAction(ctx, {
      action: 'guess-role', targets: [target.seat], guessedRole: guess.id, impaired: impaired(ctx),
    }, { confirmationPolicy: 'routine' });
    if (impaired(ctx) || !ctx.self.alive || !Boolean(ctx.ability.active ?? true)) {
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
      return;
    }
    const identity = await ctx.registration.identity(target, 'role', 'selectedRole');
    if (identity.role === guess.id) {
      ctx.action.resolve({ outcome: 'noChange', targetSeat: target.seat });
      return;
    }
    if (impaired(ctx) || !ctx.self.alive || !Boolean(ctx.ability.active ?? true)) {
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
      return;
    }
    // 不告知猜测结果。猜错走普通死亡，因此仍接受茶艺师等全来源保护。
    const result = await ctx.kill(playerRef(ctx.self));
    ctx.action.resolve({
      outcome: result.actuallyDied.some(player => player.seat === ctx.self.seat) ? 'effective' : 'noChange',
      targetSeat: target.seat,
    });
  });
}

export const gambler = defineCharacter('gambler', '赌徒', {
  team: 'townsfolk',
  order: 80,
  hooks: { onNight: gamble },
});
