import type { InteractionRule, PluginContext } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { characterName } from '../../define-character.js';
import { informChangedRoles } from '../../ability/role-mutation.js';
import { pendingMarionette } from '../marionette/deferred.js';

function neighbors(ctx: Pick<PluginContext, 'players'>, seat: number) {
  const table = [...ctx.players].sort((a, b) => a.seat - b.seat);
  const index = table.findIndex(player => player.seat === seat);
  if (index < 0 || table.length < 3) return [];
  return [table[(index + table.length - 1) % table.length]!, table[(index + 1) % table.length]!];
}

function spareMinions(ctx: Pick<PluginContext, 'players' | 'scriptRoles'>, demon: number) {
  return ctx.scriptRoles.filter(role => role.team === 'minion'
    && !ctx.players.some(player => player.seat !== demon && player.role === role.id));
}

const lordOfTyphonSummoner: InteractionRule = {
  ...getInteractionDescription('lord-of-typhon-summoner'), support: 'automatic', hooks: {
    allowsRoleChange: (ctx, target, role) => {
      if (ctx.ability.role !== 'summoner' || role !== 'lordoftyphon') return;
      const sides = neighbors(ctx, target.seat);
      if (!sides.some(player => player.team === 'minion')) return false;
      const other = sides.find(player => player.team !== 'minion');
      if (target.alive && pendingMarionette(ctx)) {
        return !!other && other.alignment === 'good' && (other.team === 'townsfolk' || other.team === 'outsider');
      }
      return !other || spareMinions(ctx, target.seat).length > 0;
    },
    onRoleChanged: async (ctx, event) => {
      if (ctx.ability.role !== 'summoner' || ctx.ability.mode !== 'actual' || event.after !== 'lordoftyphon') return;
      const other = neighbors(ctx, event.target.seat).find(player => player.team !== 'minion');
      // When the remaining seat is reserved, the deferred assignment supplies the second Minion.
      if (!other || event.target.alive && pendingMarionette(ctx)) return;
      const candidates = spareMinions(ctx, event.target.seat)
        .filter(role => ctx.interactions.allowsRoleChange(other, role.id))
        .map(role => ({ ...role, name: characterName(role.id) ?? role.id }));
      if (!candidates.length) return;
      const role = await ctx.storyteller.decide({type: 'chooseRole', choiceContext: `为堤丰之首的邻座${other.seat}号指定的邪恶爪牙`,
        prompt: `请为堤丰之首${event.target.seat}号的邻座${other.seat}号选择一个邪恶爪牙角色。`, candidates});
      const known = await ctx.changeRoles([{seat: other.seat, nextRole: role.id, alignment: 'evil'}], {enforceRoleLimits: true});
      await informChangedRoles(ctx, known);
      return true;
    },
  },
};
export const lordOfTyphonInteractions = Object.freeze([lordOfTyphonSummoner]);
