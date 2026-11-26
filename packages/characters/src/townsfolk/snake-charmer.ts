import type { NightContext } from '@ticktale/core';
import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { defineCharacter } from '../define-character.js';

async function charm(ctx: NightContext): Promise<void> {
  await ctx.action.run('charm', async () => {
    const target = await ctx.choose.player({
      prompt: '舞蛇人：选择一名存活玩家，如果他是恶魔，你们交换角色和阵营，然后他永久中毒',
      candidates: ctx.players.filter(player => player.alive).map(playerRef),
    });
    await confirmAction(ctx, { action: 'charm', targets: [target.seat], impaired: impaired(ctx) });
    if (impaired(ctx) || !ctx.self.alive || !ctx.ability.active) {
      ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
      return;
    }
    const identity = await ctx.registration.identity(target, 'role', 'selectedRole');
    const chosen = ctx.players.find(player => player.seat === target.seat)!;
    if (!chosen.alive || identity.team !== 'demon') {
      ctx.action.resolve({ outcome: 'noChange', targetSeat: target.seat });
      return;
    }
    const original = ctx.self;
    // Exchange actual character tokens. A Philosopher with this ability gives
    // the old Demon the Philosopher token, rather than a Snake Charmer token.
    await ctx.changeAlignment(original, chosen.alignment);
    await ctx.changeAlignment(chosen, original.alignment);
    const known = [await ctx.changeRole(original, chosen.role), await ctx.changeRole(chosen, original.role)];
    await ctx.update(draft => {
      draft.effects.create({ target: chosen.seat, kind: 'poisoned', key: 'snakecharmer-permanent-poison' });
    });
    for (const [index, seat] of [original.seat, chosen.seat].entries()) {
      const current = ctx.players.find(player => player.seat === seat)!;
      await ctx.informPlayer(current, { type: 'identity', ...(known[index] ?? { role: current.role, alignment: current.alignment }) });
    }
    // No loss/death cleanup: this poison survives the source losing its ability.
    ctx.action.resolve({ outcome: 'effective', targetSeat: chosen.seat });
  });
}

export const snakeCharmer = defineCharacter('snakecharmer', '舞蛇人', {
  team: 'townsfolk', firstNightOrder: 84, order: 84,
  hooks: { onFirstNight: charm, onNight: charm },
});
