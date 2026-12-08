import type { InteractionRule } from '@ticktale/core';
import { getInteractionDescription } from '@ticktale/content/interaction-rules';
import { bountyHunterPhilosopher } from './philosopher.js';
const bountyHunterKazali: InteractionRule = { ...getInteractionDescription('bounty-hunter-kazali'), hooks: {
  onAbilityAcquired: async ctx => {
    if (ctx.ability.role !== 'bountyhunter' || ctx.ability.mode !== 'actual' || ctx.self.role !== 'bountyhunter' || ctx.state.kazaliBountyHunterApplied) return;
    const original = ctx.gameFlags.get('interaction.kazali.initialParticipants') as unknown as {seat: number; role: string; instance: string}[] | undefined;
    if (!original?.some(player => player.seat === ctx.self.seat && player.role === 'bountyhunter' && player.instance === ctx.ability.instanceId)) return;
    const candidates = ctx.players.filter(player => player.team === 'townsfolk' && player.alignment === 'good');
    if (!candidates.length) throw new Error('赏金猎人：没有可成为邪恶的镇民');
    const [target] = await ctx.storyteller.decide({type: 'choosePlayer', prompt: '卡扎力完成分配且赏金猎人仍在场：选择一名镇民变邪恶', candidates, count: {min: 1, max: 1}});
    if (!target) throw new Error('赏金猎人：必须选出一名邪恶镇民');
    await ctx.update(draft => {draft.state.kazaliBountyHunterApplied = true;});
    await ctx.changeAlignment(target, 'evil');
  },
} };
export const bountyHunterInteractions = Object.freeze([bountyHunterPhilosopher, bountyHunterKazali]);
