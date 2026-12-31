import { choosePlayerAndRole, confirmAction, impaired, playerRef } from '../ability/ability.js';
import { characterName, defineCharacter } from '../define-character.js';
import { creationCandidates } from '../interactions/leviathan/creation.js';
import { roleChangePlayers } from '../ability/role-mutation.js';

/** New roles retain the player's alignment; dead characters are still in play. */
export const pitHag = defineCharacter('pithag', '麻脸巫婆', {
  team: 'minion', order: 48,
  hooks: {
    onNight: async ctx => {
      await ctx.action.run('transform', async () => {
        const roles = creationCandidates(ctx);
        const players = roleChangePlayers(ctx);
        if (!roles.length || !players.length) return;
        const { target, role } = await choosePlayerAndRole(ctx.choose,
          { prompt: '请选择一名玩家和要变成的角色。', candidates: players.map(playerRef) },
          { prompt: '请选择希望对方变成的角色。', candidates: roles.map(role => ({ ...role, name: characterName(role.id) ?? role.id })) });
        const duplicate = ctx.players.some(player => player.role === role.id)
          && !ctx.interactions.allowsDuplicateRole({ target, role: role.id });
        const redirect = !duplicate && ctx.ability.active && !impaired(ctx);
        const transformed = redirect ? await ctx.interactions.roleChangeTarget({ target, role: role.id }) : target;
        await confirmAction(ctx, { action: 'transform', targets: [transformed.seat], role: role.id, impaired: impaired(ctx),
          ...(redirect && role.id === 'damsel' ? { originalTarget: target.seat } : {}) });
        if (impaired(ctx) || !ctx.ability.active) {
          ctx.action.resolve({ outcome: 'ineffective', reason: 'impaired', targetSeat: target.seat });
          return;
        }
        if (duplicate || ctx.players.some(player => player.seat === transformed.seat && player.role === role.id)) {
          ctx.action.resolve({ outcome: 'noChange', targetSeat: target.seat });
          return;
        }
        // 真实在场角色或授予能力造成的互斥，和已在场一样静默结算，不能靠候选或重选泄密。
        if (!ctx.interactions.allowsRoleChange(transformed, role.id)) {
          ctx.action.resolve({ outcome: 'noChange', targetSeat: transformed.seat });
          return;
        }
        const known = await ctx.changeRoles([{seat: transformed.seat, nextRole: role.id}]);
        const identity = known.get(transformed.seat);
        if (identity) await ctx.informPlayer(transformed, { type: 'identity', ...identity });
        // The night's policy is owned by the host once activated, including if
        // this change removed the Pit Hag itself or it dies before Demon wakes.
        if (role.team === 'demon') await ctx.nightDeathPolicy.activate();
        ctx.action.resolve({ outcome: 'effective', targetSeat: transformed.seat });
      });
    },
  },
});
