import { confirmAction, impaired, playerRef } from '../ability/ability.js';
import { characterName, defineCharacter } from '../define-character.js';

/** New roles retain the player's alignment; dead characters are still in play. */
export const pitHag = defineCharacter('pithag', '麻脸巫婆', {
  team: 'minion', order: 48,
  hooks: {
    onNight: async ctx => {
      await ctx.action.run('transform', async () => {
        const target = await ctx.choose.player({ prompt: '麻脸巫婆：选择一名玩家', candidates: ctx.players.map(playerRef) });
        const role = await ctx.choose.role({ prompt: '麻脸巫婆：选择一个角色，若它不在场，目标变成该角色', candidates: ctx.scriptRoles.map(role => ({ ...role, name: characterName(role.id) ?? role.id })) });
        await confirmAction(ctx, { action: 'transform', targets: [target.seat], role: role.id, impaired: impaired(ctx) });
        if (impaired(ctx) || !ctx.ability.active) {
          ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
          return;
        }
        if (ctx.players.some(player => player.role === role.id) && !ctx.interactions.allowsDuplicateRole({ target, role: role.id })) {
          ctx.action.resolve({ outcome: 'noChange', targetSeat: target.seat });
          return;
        }
        const transformed = await ctx.interactions.roleChangeTarget({ target, role: role.id });
        const known = await ctx.changeRole(transformed, role.id);
        const current = ctx.players.find(player => player.seat === transformed.seat)!;
        await ctx.informPlayer(current, { type: 'identity', ...(known ?? { role: current.role, alignment: current.alignment }) });
        // The night's policy is owned by the host once activated, including if
        // this change removed the Pit Hag itself or it dies before Demon wakes.
        if (role.team === 'demon') await ctx.nightDeathPolicy.activate();
        ctx.action.resolve({ outcome: 'effective', targetSeat: transformed.seat });
      });
    },
  },
});
