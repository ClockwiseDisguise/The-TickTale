import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { impaired } from '../../ability/ability.js';
export const pitHagDamsel: InteractionRule = { ...getInteractionDescription('pit-hag-damsel'), hooks: {
  roleChangeTarget: async (ctx, query) => {
    if (ctx.ability.role !== 'pithag' || ctx.ability.mode !== 'actual' || impaired(ctx) || query.role !== 'damsel') return;
    const [picked] = await ctx.storyteller.decide({ type: 'choosePlayer', choiceContext: '说书人指定成为落难少女的玩家', prompt: `麻脸巫婆原选了${query.target.seat}号。请选择实际成为落难少女的玩家。`, candidates: ctx.players.map(p => ({ seat: p.seat, alive: p.alive })), count: { min: 1, max: 1 } });
    if (!picked || !ctx.players.some(p => p.seat === picked.seat)) throw new Error('无效的落难少女人选');
    return picked;
  },
} };
